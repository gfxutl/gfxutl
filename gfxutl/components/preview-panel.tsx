import {
  PreviewObjectBounds,
  PreviewPointerStart,
  animatedClip,
  previewBounds,
  filterOverlayStyle,
  THREE_DEGREES,
  previewWorldPoint,
  previewNdc,
  previewCursorClass,
} from "./preview/preview-geometry";
import { usePreviewPopout } from "./preview/use-preview-popout";

import { Tab, TabList } from "@fluentui/react-components";
import { Button } from "./ui/button";
import {
  Camera16Regular as Camera,
  Crop16Regular as Crop,
  Dismiss16Regular as X,
  Eye16Regular as Inspector,
  Open16Regular as ExternalLink,
  TextFont16Regular as TextFont,
} from "@fluentui/react-icons";
import { Suspense } from "react";
import { AudioWaveformEditor } from "./audio-waveform-editor";
import { PreviewTextEditor } from "./preview-text-editor";

import {
  lazy,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import { shallowEqual, useEditor } from "../core/interface";
import type { CameraHandleKind, TimelineClip, TransformHandleKind } from "../core/interface";
import type { MediaAsset } from "../core/interface";
import { isPreviewPointerDrag } from "../core/interface/preview-pointer";
import { resolvePreviewResize } from "../core/interface/preview-resize";

import { useI18n } from "../core/i18n";
import { OPEN_GFX_TEXT_EVENT, type GfxTextEditorEntry } from "../core/interface/gfxtext-document";
import { clampCropInsets, resolveCropDrag, type CropHandle } from "../core/protocol/preview-crop";
import { OBJECT_PREVIEW_WORLD_HEIGHT } from "../core/protocol/object-preview-camera";
import { PANEL_RESIZE_END_EVENT } from "../core/interface/panel-resize-session";
import { observePreviewViewport } from "../core/interface/preview-viewport";
import type { PreviewScreenBounds } from "../core/protocol/engine-protocol";

const GfxTextEditor = lazy(() => import("./gfxtext-editor").then((module) => ({ default: module.GfxTextEditor })));

export function PreviewPanel() {
  const { state, controller } = useEditor(
    (value) => ({
      activeImageObjects: value.activeImageObjects,
      activePreviewClipId: value.activePreviewClipId,
      activePreviewView: value.activePreviewView,
      activeSceneObjects: value.activeSceneObjects,
      assets: value.assets,
      background: value.background,
      cachedFramesDisplayed: value.cachedFramesDisplayed,
      cameraProjection: value.cameraProjection,
      clips: value.clips,
      currentTime: value.playing ? -1 : value.currentTime,
      fps: value.fps,
      geometryObjectsReady: value.geometryObjectsReady,
      playing: value.playing,
      playingAudioObjects: value.playingAudioObjects,
      previewClipTabs: value.previewClipTabs,
      previewFramesRendered: value.previewFramesRendered,
      previewCropClipId: value.previewCropClipId,
      previewSource: value.previewSource,
      selectedClipIds: value.selectedClipIds,
      videoFramesRendered: value.videoFramesRendered,
    }),
    shallowEqual,
  );
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const { poppedOut, surfaceKey, closePopout } = usePreviewPopout(
    controller,
    panelRef,
    state.background.width / state.background.height,
  );
  const pickFrameRef = useRef<number | null>(null);
  const pickSequenceRef = useRef(0);
  const pendingPickRef = useRef<{ x: number; y: number } | null>(null);
  const inspectorNavigationClickRef = useRef(false);
  const inspectorNavigationActiveRef = useRef(false);
  const previewClickStartRef = useRef<{ x: number; y: number } | null>(null);
  const hoveredCameraHandleRef = useRef<CameraHandleKind | null>(null);
  const draggingCameraHandleRef = useRef<CameraHandleKind | null>(null);
  const [hoveredClipId, setHoveredClipId] = useState<string | null>(null);
  const [hoveredHandle, setHoveredHandle] = useState<TransformHandleKind | null>(null);
  const [hoveredCamera, setHoveredCamera] = useState(false);
  const [hoveredCameraHandle, setHoveredCameraHandle] = useState<CameraHandleKind | null>(null);
  const [draggingCameraHandle, setDraggingCameraHandle] = useState<CameraHandleKind | null>(null);
  const [draggingClipId, setDraggingClipId] = useState<string | null>(null);
  const [inspectorNavigation, setInspectorNavigation] = useState<"orbit" | "pan" | "walk" | null>(null);
  const [gfxTextTabs, setGfxTextTabs] = useState<GfxTextEditorEntry[]>([]);
  const [activeGfxTextId, setActiveGfxTextId] = useState<string | null>(null);
  const [textEdit, setTextEdit] = useState<{
    clipId: string;
    originalText: string;
    context: string;
    bounds?: PreviewScreenBounds;
    offset?: number;
  } | null>(null);
  const textEditRequestRef = useRef(0);
  const textEditContext = JSON.stringify([
    state.activePreviewClipId,
    state.activePreviewView,
    state.currentTime,
    activeGfxTextId,
    poppedOut,
  ]);
  const canEditText = !state.playing && !state.previewCropClipId && !activeGfxTextId && !poppedOut;
  const editingTextClip =
    canEditText && textEdit?.context === textEditContext
      ? state.clips.find(
          (clip) =>
            clip.id === textEdit.clipId &&
            clip.kind === "title" &&
            clip.textMode === "2d" &&
            !clip.locked &&
            clip.visible !== false &&
            (clip.text ?? clip.name) === textEdit.originalText,
        )
      : undefined;
  const selectedTextClip = canEditText
    ? state.clips.find(
        (clip) =>
          clip.kind === "title" &&
          clip.textMode === "2d" &&
          !clip.locked &&
          clip.visible !== false &&
          state.selectedClipIds.includes(clip.id) &&
          (state.activePreviewClipId
            ? state.activePreviewClipId === clip.id
            : state.currentTime >= clip.start && state.currentTime < clip.start + clip.duration),
      )
    : undefined;
  useEffect(() => {
    textEditRequestRef.current++;
    return () => {
      textEditRequestRef.current++;
    };
  }, [textEditContext, canEditText]);
  useEffect(() => {
    if (textEdit && !editingTextClip) {
      controller.finishPreviewTextEdit(textEdit.clipId, true);
      setTextEdit(null);
    }
  }, [controller, textEdit, editingTextClip]);
  useEffect(
    () => () => {
      if (textEdit) controller.finishPreviewTextEdit(textEdit.clipId, true);
    },
    [controller, textEdit],
  );
  const previewTabs = useMemo(
    () =>
      state.previewClipTabs
        .map((id) => state.clips.find((clip) => clip.id === id))
        .filter((clip): clip is TimelineClip => Boolean(clip)),
    [state.clips, state.previewClipTabs],
  );
  const activePreviewClip = state.clips.find((clip) => clip.id === state.activePreviewClipId);
  const activeAudioClip = activePreviewClip?.kind === "audio" ? activePreviewClip : undefined;
  const inspectorView =
    !activeGfxTextId && state.activePreviewClipId === null && state.activePreviewView === "inspector";
  const cameraName = state.background.scene.camera.name;
  const compositionAspect = state.background.width / state.background.height;
  const previewWorldHeight = OBJECT_PREVIEW_WORLD_HEIGHT;
  const previewWorldWidth = previewWorldHeight * compositionAspect;
  const previewStyle = {
    "--preview-aspect": `${state.background.width} / ${state.background.height}`,
    "--preview-aspect-ratio": compositionAspect,
  } as CSSProperties;

  useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage || poppedOut || activeAudioClip || activeGfxTextId) return;
    let resizeFrame = 0;
    const resize = () => {
      if (resizeFrame || document.body.classList.contains("is-resizing")) return;
      resizeFrame = window.requestAnimationFrame(() => {
        resizeFrame = 0;
        if (document.body.classList.contains("is-resizing")) return;
        const next = viewport.measure();
        controller.resizePreview(next.width, next.height, next.dpr);
      });
    };
    const viewport = observePreviewViewport(stage, window, resize);
    const initial = viewport.measure();
    controller.connectPreview(canvas, initial.width, initial.height, initial.dpr);
    window.addEventListener(PANEL_RESIZE_END_EVENT, resize);
    return () => {
      viewport.disconnect();
      window.removeEventListener(PANEL_RESIZE_END_EVENT, resize);
      if (resizeFrame) window.cancelAnimationFrame(resizeFrame);
    };
  }, [controller, poppedOut, surfaceKey, activeAudioClip?.id, activeGfxTextId]);

  useEffect(() => {
    const openTextEditor = (event: Event) => {
      const entry = (event as CustomEvent<GfxTextEditorEntry>).detail;
      setGfxTextTabs((current) =>
        current.some((item) => item.id === entry.id)
          ? current.map((item) => (item.id === entry.id ? entry : item))
          : [...current, entry],
      );
      setActiveGfxTextId(entry.id);
    };
    window.addEventListener(OPEN_GFX_TEXT_EVENT, openTextEditor);
    return () => window.removeEventListener(OPEN_GFX_TEXT_EVENT, openTextEditor);
  }, []);

  useEffect(
    () => () => {
      if (pickFrameRef.current !== null) cancelAnimationFrame(pickFrameRef.current);
    },
    [],
  );

  useEffect(() => {
    if (!state.playing) return;
    setHoveredClipId(null);
    setHoveredHandle(null);
    setHoveredCamera(false);
    setHoveredCameraHandle(null);
    hoveredCameraHandleRef.current = null;
  }, [state.playing]);

  useEffect(() => {
    if (!inspectorView) {
      setHoveredCamera(false);
      setHoveredCameraHandle(null);
      hoveredCameraHandleRef.current = null;
    }
  }, [inspectorView]);

  const previewObjects = useMemo(
    () =>
      inspectorView
        ? []
        : state.clips
            .filter((clip) => !state.activePreviewClipId || clip.id === state.activePreviewClipId)
            .filter(
              (clip) =>
                clip.kind !== "audio" &&
                clip.kind !== "group" &&
                (state.activePreviewClipId === clip.id ||
                  (state.currentTime >= clip.start && state.currentTime < clip.start + clip.duration)),
            )
            .map((clip) =>
              previewBounds(
                animatedClip(
                  clip,
                  state.activePreviewClipId === clip.id
                    ? Math.max(clip.start, Math.min(state.currentTime, clip.start + clip.duration - 1 / state.fps))
                    : state.currentTime,
                ),
                state.assets.find((asset) => asset.id === clip.assetId),
                { width: previewWorldWidth, height: previewWorldHeight },
              ),
            )
            .sort((a, b) => (b.clip.positionZ ?? 0) - (a.clip.positionZ ?? 0)),
    [
      inspectorView,
      previewWorldHeight,
      previewWorldWidth,
      state.clips,
      state.assets,
      state.currentTime,
      state.activePreviewClipId,
      state.fps,
    ],
  );
  const hoveredObject = previewObjects.find((object) => object.clip.id === hoveredClipId);
  const selectedFilterObject = previewObjects.find(
    (object) => object.clip.kind === "filter" && state.selectedClipIds.includes(object.clip.id),
  );
  const cropEditingObject = previewObjects.find((object) => object.clip.id === state.previewCropClipId);
  const cropEditingAsset = cropEditingObject?.clip.assetId
    ? state.assets.find((asset) => asset.id === cropEditingObject.clip.assetId)
    : undefined;
  const cropEditingInsets =
    cropEditingObject && cropEditingAsset?.width && cropEditingAsset.height
      ? clampCropInsets(cropEditingAsset.width, cropEditingAsset.height, {
          left: cropEditingObject.clip.cropLeft ?? 0,
          right: cropEditingObject.clip.cropRight ?? 0,
          top: cropEditingObject.clip.cropTop ?? 0,
          bottom: cropEditingObject.clip.cropBottom ?? 0,
        })
      : null;

  useEffect(() => {
    controller.setPreviewTransformHandles(
      !editingTextClip && !inspectorView && !state.playing && !poppedOut && !state.previewCropClipId
        ? hoveredObject?.clip.id
        : undefined,
    );
  }, [
    controller,
    editingTextClip,
    hoveredObject?.clip.id,
    inspectorView,
    poppedOut,
    state.playing,
    state.previewCropClipId,
  ]);

  useEffect(() => {
    if (!state.previewCropClipId) return;
    const valid =
      cropEditingObject?.clip.kind === "video" &&
      state.selectedClipIds.includes(state.previewCropClipId) &&
      Boolean(cropEditingAsset?.width && cropEditingAsset.height) &&
      (cropEditingAsset?.kind === "video" || cropEditingAsset?.kind === "image");
    if (!valid) controller.finishPreviewCrop();
  }, [
    controller,
    cropEditingAsset?.height,
    cropEditingAsset?.kind,
    cropEditingAsset?.width,
    cropEditingObject?.clip.kind,
    state.previewCropClipId,
    state.selectedClipIds,
  ]);

  useEffect(() => {
    if (!state.previewCropClipId) return;
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape" || event.key === "Enter") {
        event.preventDefault();
        controller.finishPreviewCrop();
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [controller, state.previewCropClipId]);

  useEffect(() => {
    controller.setCameraHandles(
      !editingTextClip && inspectorView && (hoveredCamera || Boolean(draggingCameraHandle)) && !poppedOut,
    );
  }, [controller, editingTextClip, draggingCameraHandle, hoveredCamera, inspectorView, poppedOut]);

  useEffect(
    () => () => {
      controller.setPreviewTransformHandles(undefined);
      controller.setCameraHandles(false);
    },
    [controller],
  );

  const pickPoint = async (element: HTMLElement, clientX: number, clientY: number, coalesce = false) => {
    const rect = element.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = 1 - ((clientY - rect.top) / rect.height) * 2;
    return controller.pickPreview(ndcX, ndcY, coalesce);
  };

  const pickTarget = async (element: HTMLElement, clientX: number, clientY: number, coalesce = false) => {
    const rect = element.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = 1 - ((clientY - rect.top) / rect.height) * 2;
    return controller.pickPreviewTarget(ndcX, ndcY, coalesce);
  };

  const openTextEditor = (clip: TimelineClip, bounds?: PreviewScreenBounds, offset?: number) => {
    pickSequenceRef.current++;
    pendingPickRef.current = null;
    setTextEdit({ clipId: clip.id, originalText: clip.text ?? clip.name, context: textEditContext, bounds, offset });
  };

  const editTextAtPointer = async (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!canEditText || editingTextClip) return;
    const request = ++textEditRequestRef.current;
    const target = await pickTarget(event.currentTarget, event.clientX, event.clientY);
    const snapshot = controller.getSnapshot();
    if (
      request !== textEditRequestRef.current ||
      snapshot.playing ||
      snapshot.previewCropClipId ||
      snapshot.activePreviewClipId !== state.activePreviewClipId ||
      snapshot.activePreviewView !== state.activePreviewView ||
      snapshot.currentTime !== state.currentTime
    )
      return;
    const clip = snapshot.clips.find((item) => item.id === target.clipId);
    if (
      !clip ||
      clip.kind !== "title" ||
      clip.textMode !== "2d" ||
      clip.locked ||
      clip.visible === false ||
      target.handle
    )
      return;
    openTextEditor(clip, target.textBounds, target.textCaretOffset);
  };

  const hoverObject = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (
      editingTextClip ||
      (state.playing && !inspectorView) ||
      state.previewCropClipId ||
      draggingClipId ||
      draggingCameraHandleRef.current ||
      inspectorNavigationActiveRef.current
    )
      return;
    pendingPickRef.current = { x: event.clientX, y: event.clientY };
    if (pickFrameRef.current !== null) return;
    const element = event.currentTarget;
    pickFrameRef.current = requestAnimationFrame(async () => {
      pickFrameRef.current = null;
      const point = pendingPickRef.current;
      if (!point) return;
      const sequence = ++pickSequenceRef.current;
      const target = await pickTarget(element, point.x, point.y, true);
      if (sequence === pickSequenceRef.current) {
        setHoveredClipId(target.clipId ?? null);
        setHoveredHandle(target.handle ?? null);
        setHoveredCamera(Boolean(inspectorView && target.camera));
        const cameraHandle = inspectorView ? (target.cameraHandle ?? null) : null;
        hoveredCameraHandleRef.current = cameraHandle;
        setHoveredCameraHandle(cameraHandle);
      }
    });
  };

  const selectObjectAtPointer = async (event: ReactMouseEvent<HTMLDivElement>) => {
    if (state.previewCropClipId) return;
    const pointerStart = previewClickStartRef.current;
    previewClickStartRef.current = null;
    if (pointerStart && isPreviewPointerDrag(pointerStart.x, pointerStart.y, event.clientX, event.clientY)) return;
    if (inspectorNavigationClickRef.current) {
      inspectorNavigationClickRef.current = false;
      return;
    }
    const clipId = await pickPoint(event.currentTarget, event.clientX, event.clientY);
    if (clipId) controller.selectClip(clipId);
    else controller.selectBackground();
  };

  const beginResize = (event: PreviewPointerStart, object: PreviewObjectBounds, handle: string) => {
    if (event.button !== 0 || state.playing) return;
    const stage = stageRef.current;
    if (!stage) return;
    const pointerId = event.pointerId;
    const startScaleX = Math.max(1, object.clip.scaleX ?? 100);
    const startScaleY = Math.max(1, object.clip.scaleY ?? 100);
    const startWidth = Math.max(0.04, object.width);
    const startHeight = Math.max(0.04, object.height);
    const startPositionX = object.clip.positionX ?? 0;
    const startPositionY = object.clip.positionY ?? 0;
    const directionX = handle.includes("e") ? 1 : handle.includes("w") ? -1 : 0;
    const directionY = handle.includes("n") ? 1 : handle.includes("s") ? -1 : 0;
    const radians = THREE_DEGREES * object.rotation;
    const cosine = Math.cos(radians);
    const sine = Math.sin(radians);
    const startPoint = previewWorldPoint(stage, event.clientX, event.clientY, previewWorldWidth, previewWorldHeight);
    const startDx = startPoint.x - object.x;
    const startDy = startPoint.y - object.y;
    const grabOffsetX = cosine * startDx - sine * startDy - (directionX * startWidth) / 2;
    const grabOffsetY = sine * startDx + cosine * startDy - (directionY * startHeight) / 2;
    const move = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      const point = previewWorldPoint(stage, pointer.clientX, pointer.clientY, previewWorldWidth, previewWorldHeight);
      const dx = point.x - object.x;
      const dy = point.y - object.y;
      const localX = cosine * dx - sine * dy - grabOffsetX;
      const localY = sine * dx + cosine * dy - grabOffsetY;
      const { scaleX, scaleY, centerOffsetX, centerOffsetY } = resolvePreviewResize({
        startWidth,
        startHeight,
        startScaleX,
        startScaleY,
        localX,
        localY,
        directionX,
        directionY,
        preserveAspect: pointer.shiftKey,
        fromCenter: pointer.ctrlKey || pointer.metaKey,
      });
      const worldOffsetX = cosine * centerOffsetX + sine * centerOffsetY;
      const worldOffsetY = -sine * centerOffsetX + cosine * centerOffsetY;
      controller.updateClip(object.clip.id, {
        scaleX,
        scaleY,
        positionX: startPositionX + worldOffsetX * 100,
        positionY: startPositionY - worldOffsetY * 100,
      });
    };
    const end = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end, { once: true });
    window.addEventListener("pointercancel", end, { once: true });
  };

  const beginCrop = (
    event: ReactPointerEvent<HTMLElement>,
    object: PreviewObjectBounds,
    asset: MediaAsset,
    handle: CropHandle,
  ) => {
    if (event.button !== 0 || state.playing || !asset.width || !asset.height) return;
    event.preventDefault();
    event.stopPropagation();
    const stage = stageRef.current;
    if (!stage || object.fullWidth <= 0 || object.fullHeight <= 0) return;
    const pointerId = event.pointerId;
    const startPoint = previewWorldPoint(stage, event.clientX, event.clientY, previewWorldWidth, previewWorldHeight);
    const startCrop = {
      left: object.clip.cropLeft ?? 0,
      right: object.clip.cropRight ?? 0,
      top: object.clip.cropTop ?? 0,
      bottom: object.clip.cropBottom ?? 0,
    };
    const radians = THREE_DEGREES * object.rotation;
    const cosine = Math.cos(radians);
    const sine = Math.sin(radians);
    const move = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      const point = previewWorldPoint(stage, pointer.clientX, pointer.clientY, previewWorldWidth, previewWorldHeight);
      const deltaX = point.x - startPoint.x;
      const deltaY = point.y - startPoint.y;
      const crop = resolveCropDrag({
        sourceWidth: asset.width!,
        sourceHeight: asset.height!,
        start: startCrop,
        handle,
        localDeltaX: cosine * deltaX - sine * deltaY,
        localDeltaY: sine * deltaX + cosine * deltaY,
        pixelsPerWorldX: asset.width! / object.fullWidth,
        pixelsPerWorldY: asset.height! / object.fullHeight,
      });
      controller.updateClip(object.clip.id, {
        cropLeft: crop.left,
        cropRight: crop.right,
        cropTop: crop.top,
        cropBottom: crop.bottom,
      });
    };
    const end = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      controller.finishPreviewInteraction();
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  const beginMove = (event: PreviewPointerStart, object: PreviewObjectBounds) => {
    if (event.button !== 0 || state.playing) return;
    const stage = stageRef.current;
    if (!stage) return;
    const pointerId = event.pointerId;
    let previous = previewWorldPoint(stage, event.clientX, event.clientY, previewWorldWidth, previewWorldHeight);
    let deltaX = 0;
    let deltaY = 0;
    let moveFrame = 0;
    setDraggingClipId(object.clip.id);
    const flushMove = () => {
      moveFrame = 0;
      if (!deltaX && !deltaY) return;
      controller.translatePreviewClip(object.clip.id, deltaX, deltaY, true);
      deltaX = 0;
      deltaY = 0;
    };
    const move = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      const point = previewWorldPoint(stage, pointer.clientX, pointer.clientY, previewWorldWidth, previewWorldHeight);
      deltaX += (point.x - previous.x) * 100;
      deltaY -= (point.y - previous.y) * 100;
      previous = point;
      if (!moveFrame) moveFrame = requestAnimationFrame(flushMove);
    };
    const end = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      if (moveFrame) cancelAnimationFrame(moveFrame);
      flushMove();
      controller.finishPreviewInteraction();
      setDraggingClipId(null);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  const beginRotate = (event: PreviewPointerStart, object: PreviewObjectBounds) => {
    if (event.button !== 0 || state.playing) return;
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const centerX = rect.left + (0.5 + object.x / previewWorldWidth) * rect.width;
    const centerY = rect.top + (0.5 - object.y / previewWorldHeight) * rect.height;
    const startAngle = Math.atan2(event.clientY - centerY, event.clientX - centerX);
    const startRotation = object.rotation;
    const move = (pointer: PointerEvent) => {
      if (pointer.pointerId !== event.pointerId) return;
      const angle = Math.atan2(pointer.clientY - centerY, pointer.clientX - centerX);
      controller.updateClip(object.clip.id, { rotation: startRotation + (angle - startAngle) / THREE_DEGREES });
    };
    const end = (pointer: PointerEvent) => {
      if (pointer.pointerId !== event.pointerId) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end, { once: true });
    window.addEventListener("pointercancel", end, { once: true });
  };

  const beginCameraHandleDrag = (event: ReactPointerEvent<HTMLDivElement>, handle: CameraHandleKind) => {
    if (!inspectorView || poppedOut || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    inspectorNavigationClickRef.current = true;
    pickSequenceRef.current += 1;
    const stage = event.currentTarget;
    const pointerId = event.pointerId;
    stage.setPointerCapture(pointerId);
    draggingCameraHandleRef.current = handle;
    setDraggingCameraHandle(handle);
    const start = previewNdc(stage, event.clientX, event.clientY);
    controller.beginCameraHandleInteraction(handle, start.x, start.y);
    let latestX = event.clientX;
    let latestY = event.clientY;
    let moveFrame = 0;
    let moved = false;
    const flushMove = () => {
      moveFrame = 0;
      const point = previewNdc(stage, latestX, latestY);
      controller.moveCameraHandleInteraction(point.x, point.y);
    };
    const move = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      if (pointer.clientX === latestX && pointer.clientY === latestY) return;
      latestX = pointer.clientX;
      latestY = pointer.clientY;
      moved = true;
      if (!moveFrame) moveFrame = requestAnimationFrame(flushMove);
    };
    const end = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      if (moveFrame) cancelAnimationFrame(moveFrame);
      const point = previewNdc(stage, pointer.clientX, pointer.clientY);
      controller.finishCameraHandleInteraction(point.x, point.y, moved);
      draggingCameraHandleRef.current = null;
      setDraggingCameraHandle(null);
      if (pointer.type === "pointercancel") inspectorNavigationClickRef.current = false;
      else
        window.setTimeout(() => {
          inspectorNavigationClickRef.current = false;
        }, 0);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  const beginInspectorNavigation = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!inspectorView || poppedOut || event.button !== 0) return;
    const operation = event.ctrlKey || event.metaKey ? "pan" : event.shiftKey ? "walk" : "orbit";
    event.preventDefault();
    event.stopPropagation();
    pickSequenceRef.current += 1;
    pendingPickRef.current = null;
    hoveredCameraHandleRef.current = null;
    setHoveredCameraHandle(null);
    inspectorNavigationActiveRef.current = true;
    setInspectorNavigation(operation);
    const stage = event.currentTarget;
    const pointerId = event.pointerId;
    stage.setPointerCapture(pointerId);
    const startX = event.clientX;
    const startY = event.clientY;
    let previousX = event.clientX;
    let previousY = event.clientY;
    let deltaX = 0;
    let deltaY = 0;
    let moveFrame = 0;
    let moved = false;
    const flushMove = () => {
      moveFrame = 0;
      if (!deltaX && !deltaY) return;
      controller.moveInspectorCamera(operation, deltaX, deltaY);
      deltaX = 0;
      deltaY = 0;
    };
    const move = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      const movementX = pointer.clientX - previousX;
      const movementY = pointer.clientY - previousY;
      if (!movementX && !movementY) return;
      deltaX += movementX;
      deltaY += movementY;
      previousX = pointer.clientX;
      previousY = pointer.clientY;
      moved ||= isPreviewPointerDrag(startX, startY, pointer.clientX, pointer.clientY);
      if (!moveFrame) moveFrame = requestAnimationFrame(flushMove);
    };
    const end = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      if (moveFrame) cancelAnimationFrame(moveFrame);
      flushMove();
      inspectorNavigationActiveRef.current = false;
      inspectorNavigationClickRef.current = moved && pointer.type !== "pointercancel";
      if (stage.hasPointerCapture(pointerId)) stage.releasePointerCapture(pointerId);
      setInspectorNavigation(null);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (inspectorNavigationClickRef.current)
        window.setTimeout(() => {
          inspectorNavigationClickRef.current = false;
        }, 0);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  const zoomInspectorCamera = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (!inspectorView || poppedOut) return;
    event.preventDefault();
    event.stopPropagation();
    const delta = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY;
    if (!delta) return;
    controller.moveInspectorCamera("dolly", 0, delta);
  };

  const beginStageInteraction = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (inspectorView) {
      const cameraHandle = hoveredCameraHandleRef.current;
      if (cameraHandle && !event.ctrlKey && !event.metaKey) beginCameraHandleDrag(event, cameraHandle);
      else beginInspectorNavigation(event);
      return;
    }
    if (state.playing || event.button !== 0 || state.previewCropClipId) return;
    event.preventDefault();
    const element = event.currentTarget;
    const pointer: PreviewPointerStart = {
      button: event.button,
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
    };
    element.setPointerCapture(event.pointerId);
    void pickTarget(element, event.clientX, event.clientY).then((target) => {
      if (!target.clipId) return;
      const objectAtPointer = previewObjects.find((object) => object.clip.id === target.clipId);
      if (!objectAtPointer) return;
      setHoveredClipId(target.clipId);
      setHoveredHandle(target.handle ?? null);
      // A fast click may finish before the worker answers. Selection still
      // applies, but starting a drag after pointerup would leave stale listeners.
      if (!element.hasPointerCapture(pointer.pointerId)) return;
      if (target.handle === "rotation") beginRotate(pointer, objectAtPointer);
      else if (target.handle) beginResize(pointer, objectAtPointer, target.handle);
      else beginMove(pointer, objectAtPointer);
    });
  };

  return (
    <section className="preview-panel panel" ref={panelRef}>
      <TabList
        className="preview-tabs"
        size="small"
        aria-label={t("プレビュータブ")}
        selectedValue={
          activeGfxTextId
            ? `gfxtext:${activeGfxTextId}`
            : state.activePreviewClipId
              ? `clip:${state.activePreviewClipId}`
              : state.activePreviewView
        }
        onTabSelect={(_, data) => {
          const value = String(data.value);
          setActiveGfxTextId(value.startsWith("gfxtext:") ? value.slice(8) : null);
          if (value === "inspector" || value === "camera") controller.setPreviewView(value);
          else if (value.startsWith("clip:")) controller.setPreviewTab(value.slice(5));
        }}
      >
        <div className="preview-tab-object preview-tab-composite">
          <Tab
            value="inspector"
            className="preview-tab"
            icon={<Inspector />}
            aria-label={t("インスペクター視点")}
            aria-keyshortcuts="Control+Meta+1"
            title={`${t("カメラを含むシーン全体を俯瞰")} (Ctrl+Meta+1)`}
          >
            {t("Inspector")}
          </Tab>
        </div>
        <div className="preview-tab-object preview-tab-camera">
          <Tab
            value="camera"
            className="preview-tab"
            icon={<Camera />}
            aria-keyshortcuts="Control+Meta+2"
            title={`${t("{name}の視点をプレビュー", { name: cameraName })} (Ctrl+Meta+2)`}
          >
            {t("Camera")}
          </Tab>
        </div>
        {gfxTextTabs.map((entry) => (
          <div key={entry.id} className="preview-tab-object preview-tab-gfxtext">
            <Tab value={`gfxtext:${entry.id}`} className="preview-tab" icon={<TextFont />} title={entry.path}>
              {entry.name}
            </Tab>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("{name}の編集を閉じる", { name: entry.name })}
              onClick={() => {
                setGfxTextTabs((current) => current.filter((item) => item.id !== entry.id));
                if (activeGfxTextId === entry.id) setActiveGfxTextId(null);
              }}
            >
              <X />
            </Button>
          </div>
        ))}
        {previewTabs.map((clip, index) => (
          <div key={clip.id} className="preview-tab-object">
            <Tab
              value={`clip:${clip.id}`}
              className="preview-tab"
              aria-keyshortcuts={index < 7 ? `Control+Meta+${index + 3}` : undefined}
              title={`${t("{name}のみをプレビュー", { name: clip.name })}${index < 7 ? ` (Ctrl+Meta+${index + 3})` : ""}`}
            >
              {clip.name}
            </Tab>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("{name}のプレビューを閉じる", { name: clip.name })}
              onClick={() => controller.closePreviewTab(clip.id)}
            >
              <X />
            </Button>
          </div>
        ))}
      </TabList>
      {activeAudioClip && !activeGfxTextId && (
        <AudioWaveformEditor
          clip={activeAudioClip}
          asset={state.assets.find((asset) => asset.id === activeAudioClip.assetId)}
        />
      )}
      <Suspense fallback={<div className="preview-editor-loading" />}>
        {gfxTextTabs.map((entry) => (
          <GfxTextEditor key={entry.id} entry={entry} active={activeGfxTextId === entry.id} />
        ))}
      </Suspense>
      <div className={`preview-viewport ${activeAudioClip || activeGfxTextId ? "preview-content-hidden" : ""}`}>
        <div
          className={`preview-stage ${inspectorView ? "inspector-view" : ""} ${inspectorNavigation ? `inspector-${inspectorNavigation}` : ""} ${hoveredCameraHandle ? "camera-handle-hover" : ""} ${draggingCameraHandle ? "camera-handle-dragging" : ""} ${poppedOut ? "preview-popped-out" : ""} ${draggingClipId ? "object-dragging" : ""} ${state.previewCropClipId ? "preview-cropping" : ""} ${previewCursorClass(hoveredHandle, hoveredObject)}`}
          ref={stageRef}
          style={previewStyle}
          tabIndex={0}
          aria-label={t("プレビュー")}
          onDoubleClick={editTextAtPointer}
          onKeyDown={(event) => {
            if (event.target === event.currentTarget && event.key === "F2" && selectedTextClip) {
              event.preventDefault();
              openTextEditor(selectedTextClip);
            }
          }}
          title={
            inspectorView
              ? t(
                  "ギズモ: 軸操作 / ドラッグ: 周回 / Ctrl+ドラッグ: 上下左右 / Shift+ドラッグ: 前後左右 / ホイール: カメラズーム",
                )
              : undefined
          }
          onPointerDownCapture={(event) => {
            if (event.button === 0) previewClickStartRef.current = { x: event.clientX, y: event.clientY };
          }}
          onPointerUpCapture={() => {
            window.setTimeout(() => {
              previewClickStartRef.current = null;
            }, 0);
          }}
          onPointerCancelCapture={() => {
            previewClickStartRef.current = null;
          }}
          onPointerDown={beginStageInteraction}
          onWheel={zoomInspectorCamera}
          onMouseMove={hoverObject}
          onMouseLeave={() => {
            pickSequenceRef.current += 1;
            setHoveredCamera(false);
            hoveredCameraHandleRef.current = null;
            setHoveredCameraHandle(null);
            if (!draggingClipId) {
              setHoveredClipId(null);
              setHoveredHandle(null);
            }
          }}
          onClick={selectObjectAtPointer}
          onContextMenu={(event) => {
            event.preventDefault();
            const element = event.currentTarget;
            const rect = element.getBoundingClientRect();
            const x = event.clientX;
            const y = event.clientY;
            void pickPoint(element, x, y).then((clipId) => {
              if (clipId) controller.selectClip(clipId);
              controller.openContextMenu({
                x,
                y,
                clipId,
                scope: "preview",
                time: controller.getSnapshot().currentTime,
                timelineY: 32,
                positionX: ((x - rect.left) / rect.width - 0.5) * previewWorldWidth * 100,
                positionY: ((y - rect.top) / rect.height - 0.5) * previewWorldHeight * 100,
              });
            });
          }}
        >
          {!poppedOut ? (
            <canvas
              key={surfaceKey}
              ref={canvasRef}
              data-preview-tab={state.activePreviewClipId ?? state.activePreviewView}
              data-camera-projection={state.cameraProjection}
              data-video-frames={state.videoFramesRendered}
              data-geometry-objects={state.geometryObjectsReady}
              data-active-scene-objects={state.activeSceneObjects}
              data-active-image-objects={state.activeImageObjects}
              data-playing-audio-objects={state.playingAudioObjects}
              data-preview-source={state.previewSource}
              data-cache-frames={state.cachedFramesDisplayed}
              data-preview-frames={state.previewFramesRendered}
            />
          ) : (
            <div className="preview-popout-placeholder">
              <ExternalLink />
              <span>{t("プレビューは別ウィンドウで表示中です")}</span>
              <Button
                variant="ghost"
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  closePopout();
                }}
              >
                {t("この画面に戻す")}
              </Button>
            </div>
          )}
          {cropEditingObject &&
            cropEditingAsset?.width &&
            cropEditingAsset.height &&
            cropEditingInsets &&
            !state.playing &&
            !poppedOut && (
              <>
                <div
                  className="preview-crop-toolbar"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => event.stopPropagation()}
                >
                  <Crop />
                  <span>{t("サイズをトリミング")}</span>
                  <small>
                    {Math.max(1, Math.round(cropEditingAsset.width - cropEditingInsets.left - cropEditingInsets.right))}{" "}
                    ×{" "}
                    {Math.max(
                      1,
                      Math.round(cropEditingAsset.height - cropEditingInsets.top - cropEditingInsets.bottom),
                    )}
                  </small>
                  <Button
                    variant="ghost"
                    type="button"
                    onClick={() => controller.resetPreviewCrop(cropEditingObject.clip.id)}
                  >
                    {t("リセット")}
                  </Button>
                  <Button variant="ghost" type="button" onClick={controller.finishPreviewCrop}>
                    {t("完了")}
                  </Button>
                </div>
                <div
                  className="preview-crop-overlay"
                  role="group"
                  aria-label={t("トリミング範囲")}
                  title={t("ドラッグして表示範囲を調整")}
                  style={filterOverlayStyle(cropEditingObject, previewWorldWidth, previewWorldHeight)}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onClick={(event) => event.stopPropagation()}
                  onDoubleClick={controller.finishPreviewCrop}
                >
                  {(["nw", "n", "ne", "e", "se", "s", "sw", "w"] as CropHandle[]).map((handle) => (
                    <i
                      className={`preview-crop-handle preview-crop-${handle}`}
                      data-crop-handle={handle}
                      key={handle}
                      onPointerDown={(event) => beginCrop(event, cropEditingObject, cropEditingAsset, handle)}
                    />
                  ))}
                </div>
              </>
            )}
          {selectedFilterObject && !state.playing && !poppedOut && (
            <div
              className="filter-transform-overlay"
              style={filterOverlayStyle(selectedFilterObject, previewWorldWidth, previewWorldHeight)}
              title={t("フィルター作用領域")}
              onPointerDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
                beginMove(event, selectedFilterObject);
              }}
            >
              {(["nw", "n", "ne", "e", "se", "s", "sw", "w"] as TransformHandleKind[]).map((handle) => (
                <i
                  className={`filter-resize-handle filter-resize-${handle}`}
                  data-handle={handle}
                  key={handle}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    beginResize(event, selectedFilterObject, handle);
                  }}
                />
              ))}
              <i
                className="filter-rotation-handle"
                data-handle="rotation"
                onPointerDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  beginRotate(event, selectedFilterObject);
                }}
              />
              <span>{selectedFilterObject.clip.name}</span>
            </div>
          )}
          {editingTextClip && textEdit ? (
            <PreviewTextEditor
              key={editingTextClip.id}
              clip={editingTextClip}
              bounds={textEdit.bounds}
              initialOffset={textEdit.offset}
              onChange={(text) => controller.previewText(editingTextClip.id, text)}
              onCaretChange={(offset, visible) => controller.previewTextCaret(editingTextClip.id, offset, visible)}
              subscribeCaretPosition={controller.subscribePreviewTextCaret}
              onPickCaret={async (clientX, clientY) => {
                const stage = stageRef.current;
                if (!stage) return undefined;
                const target = await pickTarget(stage, clientX, clientY);
                return target.clipId === editingTextClip.id ? target.textCaretOffset : undefined;
              }}
              onCommit={() => {
                controller.finishPreviewTextEdit(editingTextClip.id, true);
                setTextEdit(null);
              }}
              onCancel={() => {
                controller.finishPreviewTextEdit(editingTextClip.id, false);
                setTextEdit(null);
              }}
            />
          ) : (
            selectedTextClip && (
              <Button
                className="preview-text-edit-button"
                size="sm"
                aria-keyshortcuts="F2"
                title={t("ダブルクリックで2D Textを編集")}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  openTextEditor(selectedTextClip);
                }}
              >
                <TextFont />
                {t("2D Textを編集")}
              </Button>
            )
          )}
          {!inspectorView && <div className="safe-area" />}
        </div>
      </div>
    </section>
  );
}
