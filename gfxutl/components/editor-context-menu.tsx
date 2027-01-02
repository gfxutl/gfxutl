import {
  AlignCenterHorizontal16Regular as AlignCenterHorizontal,
  AlignCenterVertical16Regular as AlignCenterVertical,
  ArrowDown16Regular as ArrowDown,
  ArrowRedo16Regular as Redo2,
  ArrowUndo16Regular as Undo2,
  ArrowUp16Regular as ArrowUp,
  ChevronDoubleDown16Regular as ChevronDoubleDown,
  ChevronDoubleUp16Regular as ChevronDoubleUp,
  ClipboardPaste16Regular as ClipboardPaste,
  Copy16Regular as Copy,
  Crop16Regular as Crop,
  Cube16Regular as Box,
  Cut16Regular as Scissors,
  Delete16Regular as Trash2,
  Flag16Regular as Flag,
  Filter16Regular as Filter,
  FolderList16Regular as FolderTree,
  LayerDiagonal16Regular as Layers,
  Sparkle16Regular as Sparkles,
  Target16Regular as Magnet,
  TextFont16Regular as Type,
} from "@fluentui/react-icons";
import {
  Menu,
  MenuDivider,
  MenuGroup,
  MenuGroupHeader,
  MenuItem,
  MenuItemCheckbox,
  MenuList,
  MenuPopover,
  MenuTrigger,
} from "@fluentui/react-components";

import { useEffect, type MouseEvent } from "react";

import { shallowEqual, useEditor } from "../core/interface";
import { useI18n } from "../core/i18n";
import { THREE_GEOMETRY_CATALOG } from "../core/protocol/three-geometry-catalog";

export function EditorContextMenu() {
  const { state, controller } = useEditor(
    (value) => ({
      assets: value.assets,
      canRedo: value.canRedo,
      canUndo: value.canUndo,
      clips: value.clips,
      contextMenu: value.contextMenu,
      markers: value.markers,
      playing: value.playing,
      selectedCameraKeyframeIds: value.selectedCameraKeyframeIds,
      selectedClipId: value.selectedClipId,
      selectedClipIds: value.selectedClipIds,
      snapEnabled: value.snapEnabled,
    }),
    shallowEqual,
  );
  const { t } = useI18n();
  const menu = state.contextMenu;

  useEffect(() => {
    const close = () => controller.closeContextMenu();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
      const target = event.target as HTMLElement | null;
      if (target?.matches("input, textarea, select, [contenteditable=true]")) return;
      if (!(event.ctrlKey || event.metaKey)) return;
      if (event.key.toLowerCase() === "c") {
        event.preventDefault();
        void controller.copySelection();
      }
      if (event.key.toLowerCase() === "x") {
        event.preventDefault();
        void controller.cutSelection();
      }
      if (event.key.toLowerCase() === "v") {
        event.preventDefault();
        void controller.pasteFromClipboard();
      }
    };
    window.addEventListener("blur", close);
    window.addEventListener("keydown", keydown);
    return () => {
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", keydown);
    };
  }, [controller]);

  if (!menu) return null;
  const targetMarker = menu.markerId ? state.markers.find((marker) => marker.id === menu.markerId) : undefined;
  const previewTarget =
    menu.scope === "preview"
      ? state.clips.find((clip) => clip.id === (menu.clipId ?? state.selectedClipId))
      : undefined;
  const previewTargetAsset = previewTarget?.assetId
    ? state.assets.find((asset) => asset.id === previewTarget.assetId)
    : undefined;
  const canCropPreviewTarget =
    previewTarget?.kind === "video" &&
    !previewTarget.locked &&
    !state.playing &&
    Boolean(previewTargetAsset?.width && previewTargetAsset.height) &&
    (previewTargetAsset?.kind === "video" || previewTargetAsset?.kind === "image");
  const placement = {
    time: menu.time,
    timelineY: menu.timelineY,
    positionX: menu.positionX,
    positionY: menu.positionY,
  };
  const hasPreviewSelection = state.clips.some(
    (clip) =>
      state.selectedClipIds.includes(clip.id) &&
      clip.kind !== "audio" &&
      clip.kind !== "filter" &&
      clip.kind !== "group",
  );
  const run = (event: MouseEvent, action: () => void | Promise<unknown>) => {
    event.stopPropagation();
    void action();
  };
  return (
    <Menu
      open
      positioning={{
        target: { getBoundingClientRect: () => new DOMRect(menu.x, menu.y, 0, 0) },
        position: "below",
        align: "start",
      }}
      onOpenChange={(_, data) => {
        if (!data.open) controller.closeContextMenu();
      }}
    >
      <MenuPopover onContextMenu={(event) => event.preventDefault()}>
        <MenuList aria-label={t("編集メニュー")} checkedValues={{ snap: state.snapEnabled ? ["enabled"] : [] }}>
          <MenuGroup>
            <MenuGroupHeader>{t("編集")}</MenuGroupHeader>
            <MenuItem
              icon={<Undo2 />}
              secondaryContent="⌘Z"
              aria-keyshortcuts="Meta+Z Control+Z"
              disabled={!state.canUndo}
              onClick={(event) =>
                run(event, () => {
                  controller.undo();
                  controller.closeContextMenu();
                })
              }
            >
              {t("元に戻す")}
            </MenuItem>
            <MenuItem
              icon={<Redo2 />}
              secondaryContent="⇧⌘Z"
              aria-keyshortcuts="Meta+Shift+Z Control+Shift+Z"
              disabled={!state.canRedo}
              onClick={(event) =>
                run(event, () => {
                  controller.redo();
                  controller.closeContextMenu();
                })
              }
            >
              {t("やり直す")}
            </MenuItem>
            <MenuItem
              icon={<Scissors />}
              aria-keyshortcuts="Meta+X Control+X"
              disabled={!state.selectedClipId}
              onClick={(event) =>
                run(event, async () => {
                  await controller.cutSelection();
                  controller.closeContextMenu();
                })
              }
            >
              {t("切り取り")}
            </MenuItem>
            <MenuItem
              icon={<Copy />}
              aria-keyshortcuts="Meta+C Control+C"
              disabled={!state.selectedClipId}
              onClick={(event) =>
                run(event, async () => {
                  await controller.copySelection();
                  controller.closeContextMenu();
                })
              }
            >
              {t("コピー")}
            </MenuItem>
            <MenuItem
              icon={<ClipboardPaste />}
              aria-keyshortcuts="Meta+V Control+V"
              onClick={(event) => run(event, () => controller.pasteFromClipboard())}
            >
              {t("貼り付け")}
            </MenuItem>
            <MenuItem
              icon={<Copy />}
              aria-keyshortcuts="Meta+D Control+D"
              disabled={!state.selectedClipId}
              onClick={(event) =>
                run(event, () => {
                  controller.duplicateSelection();
                  controller.closeContextMenu();
                })
              }
            >
              {t("複製")}
            </MenuItem>
            <MenuItem
              icon={<Trash2 />}
              aria-keyshortcuts="Delete Backspace"
              disabled={!state.selectedClipId && !state.selectedCameraKeyframeIds.length}
              onClick={(event) =>
                run(event, () => {
                  if (state.selectedCameraKeyframeIds.length)
                    controller.removeCameraKeyframes(state.selectedCameraKeyframeIds);
                  else controller.removeSelection();
                  controller.closeContextMenu();
                })
              }
            >
              {t("削除")}
            </MenuItem>
          </MenuGroup>
          {(menu.scope === "timeline" || menu.scope === "clip") && (
            <>
              <MenuDivider />
              <MenuGroupHeader>{t("タイムライン")}</MenuGroupHeader>
              <MenuItem
                icon={<Scissors />}
                secondaryContent={`${menu.time.toFixed(2)}s`}
                disabled={!state.selectedClipIds.length}
                onClick={(event) =>
                  run(event, () => {
                    controller.splitSelectionAt(menu.time);
                    controller.closeContextMenu();
                  })
                }
              >
                {t("カット")}
              </MenuItem>
              {targetMarker ? (
                <MenuItem
                  icon={<Trash2 />}
                  onClick={(event) =>
                    run(event, () => {
                      controller.removeMarker(targetMarker.id);
                      controller.closeContextMenu();
                    })
                  }
                >
                  {t("このマーカーを削除")}
                </MenuItem>
              ) : (
                <MenuItem
                  icon={<Flag />}
                  secondaryContent="M"
                  onClick={(event) =>
                    run(event, () => {
                      controller.addMarker(menu.time);
                      controller.closeContextMenu();
                    })
                  }
                >
                  {t("マーカーを追加")}
                </MenuItem>
              )}
              <MenuItemCheckbox
                name="snap"
                value="enabled"
                icon={<Magnet />}
                onClick={(event) =>
                  run(event, () => {
                    controller.toggleSnap();
                    controller.closeContextMenu();
                  })
                }
              >
                {t("マグネット")}
              </MenuItemCheckbox>
            </>
          )}
          {menu.scope !== "media" && (
            <>
              <MenuDivider />
              <Menu>
                <MenuTrigger disableButtonEnhancement>
                  <MenuItem icon={<Sparkles />}>{t("新規")}</MenuItem>
                </MenuTrigger>
                <MenuPopover>
                  <MenuList aria-label={t("新規オブジェクト")}>
                    <MenuItem
                      icon={<FolderTree />}
                      onClick={(event) => run(event, () => controller.addGroupObject(placement))}
                    >
                      {t("グループ")}
                    </MenuItem>
                    <MenuItem
                      icon={<Filter />}
                      onClick={(event) => run(event, () => controller.addFilterObject(placement))}
                    >
                      {t("フィルター")}
                    </MenuItem>
                    <Menu>
                      <MenuTrigger disableButtonEnhancement>
                        <MenuItem icon={<Type />}>Text</MenuItem>
                      </MenuTrigger>
                      <MenuPopover>
                        <MenuList aria-label="Text">
                          <MenuItem
                            icon={<Type />}
                            onClick={(event) => run(event, () => controller.addText2DObject(placement))}
                          >
                            2D
                          </MenuItem>
                          <MenuItem
                            icon={<Type />}
                            onClick={(event) => run(event, () => controller.addText3DObject(placement))}
                          >
                            3D
                          </MenuItem>
                        </MenuList>
                      </MenuPopover>
                    </Menu>
                    <Menu>
                      <MenuTrigger disableButtonEnhancement>
                        <MenuItem icon={<Box />}>{t("3Dオブジェクト")}</MenuItem>
                      </MenuTrigger>
                      <MenuPopover className="geometry-menu">
                        <MenuList aria-label={t("Three.jsジオメトリ")}>
                          {THREE_GEOMETRY_CATALOG.map(({ kind, className }) => (
                            <MenuItem
                              icon={<Box />}
                              key={kind}
                              onClick={(event) => run(event, () => controller.addGeometryObject(kind, placement))}
                            >
                              {className}
                            </MenuItem>
                          ))}
                        </MenuList>
                      </MenuPopover>
                    </Menu>
                    <MenuItem
                      icon={<Sparkles />}
                      onClick={(event) => run(event, () => controller.addParticleObject(placement))}
                    >
                      {t("GPUパーティクル")}
                    </MenuItem>
                  </MenuList>
                </MenuPopover>
              </Menu>
            </>
          )}
          {menu.scope === "preview" && previewTarget && (
            <MenuItem
              icon={<Crop />}
              disabled={!canCropPreviewTarget}
              onClick={(event) => run(event, () => controller.startPreviewCrop(previewTarget.id))}
            >
              {t("サイズをトリミング")}
            </MenuItem>
          )}
          {menu.scope === "preview" && (
            <Menu>
              <MenuTrigger disableButtonEnhancement>
                <MenuItem icon={<Layers />} disabled={!hasPreviewSelection}>
                  {t("配置")}
                </MenuItem>
              </MenuTrigger>
              <MenuPopover>
                <MenuList aria-label={t("配置")}>
                  <MenuItem
                    icon={<ChevronDoubleUp />}
                    onClick={(event) => run(event, () => controller.arrangePreviewSelection("front"))}
                  >
                    {t("最前面に配置")}
                  </MenuItem>
                  <MenuItem
                    icon={<ArrowUp />}
                    onClick={(event) => run(event, () => controller.arrangePreviewSelection("forward"))}
                  >
                    {t("前面に配置")}
                  </MenuItem>
                  <MenuItem
                    icon={<ArrowDown />}
                    onClick={(event) => run(event, () => controller.arrangePreviewSelection("backward"))}
                  >
                    {t("後面に配置")}
                  </MenuItem>
                  <MenuItem
                    icon={<ChevronDoubleDown />}
                    onClick={(event) => run(event, () => controller.arrangePreviewSelection("back"))}
                  >
                    {t("最後面に配置")}
                  </MenuItem>
                  <MenuDivider />
                  <MenuItem
                    icon={<AlignCenterHorizontal />}
                    onClick={(event) => run(event, () => controller.centerPreviewSelection("both"))}
                  >
                    {t("上下左右中央に配置")}
                  </MenuItem>
                  <MenuItem
                    icon={<AlignCenterHorizontal />}
                    onClick={(event) => run(event, () => controller.centerPreviewSelection("horizontal"))}
                  >
                    {t("左右中央に配置")}
                  </MenuItem>
                  <MenuItem
                    icon={<AlignCenterVertical />}
                    onClick={(event) => run(event, () => controller.centerPreviewSelection("vertical"))}
                  >
                    {t("上下中央に配置")}
                  </MenuItem>
                </MenuList>
              </MenuPopover>
            </Menu>
          )}
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}
