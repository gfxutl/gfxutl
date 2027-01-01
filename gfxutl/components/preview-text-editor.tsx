import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import type { TimelineClip } from "../core/domain/editor-types";
import type { PreviewScreenBounds, PreviewTextCaretLocation } from "../core/protocol/engine-protocol";
import { useI18n } from "../core/i18n";

interface PreviewTextEditorProps {
  clip: TimelineClip;
  bounds?: PreviewScreenBounds;
  initialOffset?: number;
  onChange: (text: string) => void;
  onCaretChange: (offset: number, visible: boolean) => void;
  onPickCaret: (clientX: number, clientY: number) => Promise<number | undefined>;
  subscribeCaretPosition: (listener: (location: PreviewTextCaretLocation) => void) => () => void;
  onCommit: () => void;
  onCancel: () => void;
}

export function PreviewTextEditor({
  clip,
  bounds,
  initialOffset,
  onChange,
  onCaretChange,
  onPickCaret,
  subscribeCaretPosition,
  onCommit,
  onCancel,
}: PreviewTextEditorProps) {
  const { t } = useI18n();
  const hintId = useId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const finishedRef = useRef(false);
  const composingRef = useRef(false);
  const caretCallbackRef = useRef(onCaretChange);
  caretCallbackRef.current = onCaretChange;
  const caretRef = useRef({ offset: 0, visible: true });
  const caretPickRef = useRef(0);
  const [caretPosition, setCaretPosition] = useState<PreviewTextCaretLocation["position"]>();
  const [text, setText] = useState(clip.text ?? clip.name);
  const syncCaret = () => {
    const textarea = textareaRef.current;
    if (!textarea || finishedRef.current) return;
    const offset = textarea.selectionDirection === "backward" ? textarea.selectionStart : textarea.selectionEnd;
    if (!composingRef.current && textarea.selectionStart !== textarea.selectionEnd)
      textarea.setSelectionRange(offset, offset);
    caretRef.current = { offset, visible: true };
    caretCallbackRef.current(offset, true);
  };
  const changeText = (value: string) => {
    caretPickRef.current++;
    setText(value);
    onChange(value);
    syncCaret();
  };
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const unsubscribe = subscribeCaretPosition((location) => {
      if (
        finishedRef.current ||
        location.clipId !== clip.id ||
        location.offset !== caretRef.current.offset ||
        !location.position
      )
        return;
      if (Number.isFinite(location.position.x) && Number.isFinite(location.position.y))
        setCaretPosition(location.position);
    });
    textarea.focus({ preventScroll: true });
    const offset = Math.max(0, Math.min(textarea.value.length, initialOffset ?? textarea.value.length));
    textarea.setSelectionRange(offset, offset);
    syncCaret();
    const preventSelection = (event: Event) => event.preventDefault();
    textarea.addEventListener("selectstart", preventSelection);
    textarea.addEventListener("select", syncCaret);
    const blink = window.setInterval(() => {
      if (finishedRef.current) return;
      caretRef.current.visible = !caretRef.current.visible;
      caretCallbackRef.current(caretRef.current.offset, caretRef.current.visible);
    }, 500);
    return () => {
      unsubscribe();
      caretPickRef.current++;
      window.clearInterval(blink);
      textarea.removeEventListener("selectstart", preventSelection);
      textarea.removeEventListener("select", syncCaret);
    };
  }, [clip.id, subscribeCaretPosition]);

  const finish = (commit: boolean, restoreFocus = false) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    const stage = textareaRef.current?.closest<HTMLElement>(".preview-stage");
    if (commit) {
      onChange(textareaRef.current?.value ?? text);
      onCommit();
    } else onCancel();
    if (restoreFocus) stage?.focus({ preventScroll: true });
  };
  const pickCaret = async (clientX: number, clientY: number) => {
    const request = ++caretPickRef.current;
    const offset = await onPickCaret(clientX, clientY);
    const textarea = textareaRef.current;
    if (!textarea || finishedRef.current || request !== caretPickRef.current) return;
    if (offset === undefined) {
      finish(true, true);
      return;
    }
    const next = Math.max(0, Math.min(textarea.value.length, offset));
    textarea.setSelectionRange(next, next);
    textarea.focus({ preventScroll: true });
    syncCaret();
  };
  const fallback = bounds ? { x: bounds.left + bounds.width, y: bounds.top + bounds.height } : { x: 0.5, y: 0.5 };
  const position = caretPosition ?? fallback;
  const style: CSSProperties = {
    width: 1,
    height: 1,
    left: `${position.x * 100}%`,
    top: `${position.y * 100}%`,
  };

  return (
    <div
      className="preview-text-editor"
      onPointerDown={(event) => {
        event.stopPropagation();
        if (event.button !== 0) return;
        event.preventDefault();
        if (!composingRef.current) void pickCaret(event.clientX, event.clientY);
      }}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onMouseMove={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) finish(true);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
          event.preventDefault();
          syncCaret();
        } else if (event.key === "Escape") {
          event.preventDefault();
          finish(false, true);
        } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          finish(true, true);
        }
      }}
    >
      <textarea
        ref={textareaRef}
        className="preview-text-input"
        style={style}
        aria-label={t("2D Textを編集")}
        aria-describedby={hintId}
        value={text}
        wrap="off"
        spellCheck={false}
        onChange={(event) => changeText(event.target.value)}
        onSelect={syncCaret}
        onKeyUp={syncCaret}
        onClick={syncCaret}
        onCompositionStart={() => {
          caretPickRef.current++;
          composingRef.current = true;
        }}
        onCompositionEnd={(event) => {
          composingRef.current = false;
          changeText(event.currentTarget.value);
        }}
      />
      <span id={hintId} className="preview-text-hint">
        {t("Ctrl/⌘+Enterで確定・Escでキャンセル")}
      </span>
    </div>
  );
}
