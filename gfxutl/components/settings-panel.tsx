import { Radio, RadioGroup, Switch } from "@fluentui/react-components";
import { Input, Select } from "./ui/fields";
import {
  Database16Regular as Database,
  Delete16Regular as Trash2,
  DocumentAdd16Regular as FilePlus2,
  DocumentArrowDown16Regular as FileDown,
  FolderOpen16Regular as FolderOpen,
  Save16Regular as Save,
  Settings16Regular as Settings2,
  SoundWaveCircle16Regular as AudioLines,
} from "@fluentui/react-icons";
import { Button } from "./ui/button";
import { Slider } from "./ui/slider";

import { shallowEqual, useEditor } from "../core/interface";

import { useI18n } from "../core/i18n";

const MiB = 1024 * 1024;

export function SettingsPanel() {
  const { state, controller } = useEditor(
    (value) => ({
      cache: value.cache,
      duration: value.duration,
      fps: value.fps,
      projectName: value.projectName,
      settings: value.settings,
      renderer: value.background.scene.renderer,
    }),
    shallowEqual,
  );
  const { locale, setLocale, t } = useI18n();
  const settings = state.settings;
  const maxMb = Math.round(settings.ramPreviewMaxBytes / MiB);
  const usedMb = state.cache.usedBytes / MiB;

  return (
    <div className="settings-panel">
      <section className="settings-group" aria-labelledby="language-settings">
        <div className="settings-group-title" id="language-settings">
          <Settings2 /> {t("言語")}
        </div>
        <label className="settings-field">
          <span>{t("表示言語")}</span>
          <Select
            aria-label={t("表示言語")}
            value={locale}
            onChange={(event) => setLocale(event.target.value as "ja" | "en")}
          >
            <option value="ja">{t("日本語")}</option>
            <option value="en">{t("英語")}</option>
          </Select>
        </label>
      </section>

      <section className="settings-group project-settings" aria-labelledby="project-settings">
        <div className="settings-group-title" id="project-settings">
          <FileDown /> {t("プロジェクト")}
        </div>
        <label className="settings-field">
          <span>{t("名前")}</span>
          <Input
            aria-label={t("プロジェクト名")}
            value={state.projectName}
            onChange={(event) => controller.renameProject(event.target.value)}
          />
        </label>
        <label className="settings-field">
          <span>{t("長さ")}</span>
          <div className="settings-number">
            <Input
              aria-label={t("シーケンス長")}
              type="number"
              min={1 / state.fps}
              step={1 / state.fps}
              value={Number(state.duration.toFixed(3))}
              onChange={(event) => controller.updateSequenceSettings({ duration: Number(event.target.value) })}
            />
            <small>s</small>
          </div>
        </label>
        <label className="settings-field">
          <span>{t("フレームレート")}</span>
          <div className="settings-number">
            <Input
              aria-label={t("シーケンスのフレームレート")}
              type="number"
              min={1}
              max={240}
              step={1}
              value={state.fps}
              onChange={(event) => controller.updateSequenceSettings({ fps: Number(event.target.value) })}
            />
            <small>fps</small>
          </div>
        </label>
        <div className="project-actions">
          <Button size="sm" variant="ghost" onClick={controller.newProject}>
            <FilePlus2 />
            {t("新規")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void controller.openProject()}>
            <FolderOpen />
            {t("開く")}
          </Button>
          <Button size="sm" onClick={() => void controller.saveProject()}>
            <Save />
            {t("保存")}
          </Button>
        </div>
        <Button
          variant="ghost"
          className="project-save-as"
          type="button"
          onClick={() => void controller.saveProjectAs()}
        >
          {t("別名で保存")}
        </Button>
      </section>

      <section className="settings-group" aria-labelledby="ram-preview-settings">
        <div className="settings-group-title" id="ram-preview-settings">
          <Database /> {t("RAMプレビュー")}
        </div>
        <label className="settings-switch">
          <span>
            <strong>{t("RAMプレビューを使用")}</strong>
          </span>
          <Switch
            aria-label={t("RAMプレビューを有効化")}
            checked={settings.ramPreviewEnabled}
            onChange={(event) => controller.updateSettings({ ramPreviewEnabled: event.target.checked })}
          />
        </label>
        <label className="settings-field">
          <span>{t("容量上限")}</span>
          <div className="settings-number">
            <Input
              aria-label={t("RAMプレビュー容量")}
              type="number"
              min={32}
              max={2048}
              step={32}
              value={maxMb}
              onChange={(event) => controller.updateSettings({ ramPreviewMaxBytes: Number(event.target.value) * MiB })}
            />
            <small>MB</small>
          </div>
        </label>
        <Slider
          className="settings-range"
          aria-label={t("RAMプレビュー容量スライダー")}
          min={32}
          max={2048}
          step={32}
          value={maxMb}
          onChange={(event) => controller.updateSettings({ ramPreviewMaxBytes: Number(event.target.value) * MiB })}
        />
        <div className={`settings-cache-state ${settings.ramPreviewEnabled ? "" : "disabled"}`}>
          <span>
            {settings.ramPreviewEnabled
              ? t("{value} MB 使用中", { value: usedMb.toFixed(1) })
              : t("RAMプレビューは無効です")}
          </span>
          <strong>{t("{count} フレーム", { count: state.cache.entries })}</strong>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("RAMプレビューを消去")}
            disabled={!state.cache.entries}
            onClick={controller.clearCache}
          >
            <Trash2 />
          </Button>
        </div>
      </section>

      <section className="settings-group" aria-labelledby="rendering-settings">
        <div className="settings-group-title" id="rendering-settings">
          <Settings2 /> {t("描画")}
        </div>
        <label className="settings-switch">
          <span>
            <strong>{t("再生中の解像度を自動調整")}</strong>
            <small>{t("負荷が高いときにプレビュー解像度を下げます。停止時と書き出しは元の解像度です。")}</small>
          </span>
          <Switch
            aria-label={t("再生中の解像度を自動調整")}
            checked={state.renderer.adaptivePreview === true}
            onChange={(_, data) =>
              controller.updateSceneSettings({ renderer: { ...state.renderer, adaptivePreview: data.checked } })
            }
          />
        </label>
        <label className="settings-switch">
          <span>
            <strong>{t("オクルージョンカリング")}</strong>
            <small id="occlusion-culling-description">
              {t("他の物体に完全に隠れたメッシュの描画を省略します。インスペクタのマスターカメラにも適用されます。")}
            </small>
          </span>
          <Switch
            aria-label={t("オクルージョンカリングを有効化")}
            aria-describedby="occlusion-culling-description"
            checked={state.renderer.occlusionCulling === true}
            onChange={(_, data) =>
              controller.updateSceneSettings({ renderer: { ...state.renderer, occlusionCulling: data.checked } })
            }
          />
        </label>
      </section>

      <section className="settings-group" aria-labelledby="editing-settings">
        <div className="settings-group-title" id="editing-settings">
          <Settings2 /> {t("編集")}
        </div>
        <label className="settings-switch">
          <span>
            <strong>{t("オートキー")}</strong>
            <small>{t("変更した値を現在位置へ記録")}</small>
          </span>
          <Switch
            aria-label={t("オートキーを有効化")}
            checked={settings.autoKeyEnabled}
            onChange={(event) => controller.updateSettings({ autoKeyEnabled: event.target.checked })}
          />
        </label>
      </section>

      <section className="settings-group" aria-labelledby="audio-channel-settings">
        <div className="settings-group-title" id="audio-channel-settings">
          <AudioLines /> {t("オーディオ")}
        </div>
        <RadioGroup
          aria-label={t("チャンネル")}
          value={settings.audioChannels}
          onChange={(_, data) => controller.updateSettings({ audioChannels: data.value as "stereo" | "mono" })}
        >
          <Radio value="stereo" label={t("ステレオ")} />
          <Radio value="mono" label={t("モノラル")} />
        </RadioGroup>
      </section>
    </div>
  );
}
