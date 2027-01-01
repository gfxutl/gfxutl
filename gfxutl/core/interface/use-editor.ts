import { useCallback, useRef, useSyncExternalStore } from "react";
import { useEditorController } from "./editor-provider";
import type { EditorController } from "./editor-controller";
import type { EditorState } from "../domain/editor-types";

export function useEditor(): { state: EditorState; controller: EditorController };
export function useEditor<T>(
  selector: (state: EditorState) => T,
  isEqual?: (left: T, right: T) => boolean,
): { state: T; controller: EditorController };
export function useEditor<T = EditorState>(
  selector?: (state: EditorState) => T,
  isEqual: (left: T, right: T) => boolean = Object.is,
) {
  const controller = useEditorController();
  const selectorRef = useRef(selector ?? ((state: EditorState) => state as T));
  const equalityRef = useRef(isEqual);
  const cacheRef = useRef<{ source: EditorState; value: T; selector: (state: EditorState) => T } | undefined>(
    undefined,
  );
  selectorRef.current = selector ?? ((state: EditorState) => state as T);
  equalityRef.current = isEqual;
  const getSelectedSnapshot = useCallback(() => {
    const source = controller.getSnapshot();
    const cache = cacheRef.current;
    if (cache?.source === source && cache.selector === selectorRef.current) return cache.value;
    const next = selectorRef.current(source);
    if (cache && equalityRef.current(cache.value, next)) {
      cache.source = source;
      cache.selector = selectorRef.current;
      return cache.value;
    }
    cacheRef.current = { source, value: next, selector: selectorRef.current };
    return next;
  }, [controller]);
  const state = useSyncExternalStore(controller.subscribe, getSelectedSnapshot, getSelectedSnapshot);
  return { state, controller };
}

export function shallowEqual<T extends Record<string, unknown>>(left: T, right: T) {
  if (Object.is(left, right)) return true;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => Object.is(left[key], right[key]));
}
