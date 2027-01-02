import {
  ArrowDownload16Regular,
  ArrowSync16Regular,
  CheckmarkCircle16Regular,
  ChevronRight16Regular,
  Code16Regular,
  Delete16Regular,
  ErrorCircle16Regular,
  FolderOpen16Regular,
  PlugConnected16Regular,
} from "@fluentui/react-icons";
import { Button } from "./ui/button";
import { Input } from "./ui/fields";

import { useId, useMemo, useState } from "react";
import { shallowEqual, useEditor } from "../core/interface";

import { useI18n } from "../core/i18n";

import { githubPluginBaseUrl, githubPluginId, resolveGitHubPluginSource } from "../core/plugins/plugin-cdn";

function formatBytes(bytes?: number) {
  if (bytes === undefined) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
  return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KiB`;
}

export function ModulePanel() {
  const { state, controller } = useEditor(
    (value) => ({ fileSystemAccess: value.fileSystemAccess, plugins: value.plugins }),
    shallowEqual,
  );
  const { t } = useI18n();
  const id = useId();
  const [repository, setRepository] = useState("");
  const [ref, setRef] = useState("");
  const [path, setPath] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const source = useMemo(() => {
    try {
      return resolveGitHubPluginSource(repository, ref, path);
    } catch {
      return undefined;
    }
  }, [repository, ref, path]);
  const clearFeedback = () => {
    setError("");
    setNotice("");
  };
  const sourceUrl = source ? `${githubPluginBaseUrl(source)}package.json` : undefined;

  return (
    <div className="plugin-panel" onContextMenu={(event) => event.stopPropagation()}>
      <header className="plugin-panel-heading">
        <PlugConnected16Regular />
        <h2>{t("モジュール")}</h2>
      </header>
      <section className="plugin-panel-intro" aria-labelledby={`${id}-add`}>
        <div className="plugin-section-heading">
          <Code16Regular />
          <h3 id={`${id}-add`}>{t("GitHubから追加")}</h3>
          <span className="plugin-provider">jsDelivr</span>
        </div>
        <p>{t("公開GitHubリポジトリからjsDelivr経由でモジュールを読み込めます。")}</p>
        <form
          className="plugin-github-form"
          aria-label={t("GitHubからモジュールを追加")}
          aria-busy={loading}
          aria-describedby={error ? `${id}-error` : undefined}
          onSubmit={async (event) => {
            event.preventDefault();
            if (loading) return;
            clearFeedback();
            try {
              const requested = resolveGitHubPluginSource(repository, ref, path);
              setLoading(true);
              const loaded = await controller.loadGitHubRendererPlugin(repository, ref, path);
              const plugin = controller.getSnapshot().plugins.find((item) => item.id === githubPluginId(requested));
              if (loaded) setNotice(t("モジュールを追加しました"));
              else if (plugin?.error) setError(t(plugin.error));
            } catch (cause) {
              setError(cause instanceof Error ? t(cause.message) : t("モジュールを読み込めませんでした"));
            } finally {
              setLoading(false);
            }
          }}
        >
          <div className="plugin-field">
            <label htmlFor={`${id}-repository`}>{t("GitHubリポジトリ")}</label>
            <Input
              id={`${id}-repository`}
              placeholder="owner/repository"
              value={repository}
              disabled={loading}
              autoComplete="off"
              spellCheck={false}
              aria-describedby={`${id}-repository-help`}
              onChange={(event) => {
                setRepository(event.target.value);
                clearFeedback();
              }}
            />
            <p id={`${id}-repository-help`}>{t("owner/repository または GitHub URL")}</p>
          </div>
          <details className="plugin-options">
            <summary>
              <ChevronRight16Regular />
              <span>{t("詳細設定")}</span>
              <small>{t("任意")}</small>
            </summary>
            <div className="plugin-options-fields">
              <div className="plugin-field">
                <label htmlFor={`${id}-ref`}>{t("ブランチ・タグ・コミット")}</label>
                <Input
                  id={`${id}-ref`}
                  placeholder="latest"
                  value={ref}
                  disabled={loading}
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby={`${id}-ref-help`}
                  onChange={(event) => {
                    setRef(event.target.value);
                    clearFeedback();
                  }}
                />
                <p id={`${id}-ref-help`}>{t("リビジョン省略時は最新リリース、なければ既定ブランチを使用します。")}</p>
              </div>
              <div className="plugin-field">
                <label htmlFor={`${id}-path`}>{t("モジュールのディレクトリ")}</label>
                <Input
                  id={`${id}-path`}
                  placeholder={t("リポジトリのルート")}
                  value={path}
                  disabled={loading}
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby={`${id}-path-help`}
                  onChange={(event) => {
                    setPath(event.target.value);
                    clearFeedback();
                  }}
                />
                <p id={`${id}-path-help`}>{t("package.jsonのある場所を指定（例：packages/my-plugin）")}</p>
              </div>
            </div>
          </details>
          {sourceUrl && (
            <div className="plugin-url-preview">
              <span>{t("読み込み元")}</span>
              <a href={sourceUrl} target="_blank" rel="noreferrer" title={sourceUrl}>
                {sourceUrl}
              </a>
            </div>
          )}
          {error && (
            <p className="plugin-error plugin-form-feedback" role="alert" id={`${id}-error`}>
              <ErrorCircle16Regular />
              <span>{error}</span>
            </p>
          )}
          {notice && (
            <p className="plugin-success plugin-form-feedback" role="status">
              <CheckmarkCircle16Regular />
              <span>{notice}</span>
            </p>
          )}
          <Button className="plugin-submit" size="sm" type="submit" disabled={loading || !repository.trim()}>
            {loading ? <ArrowSync16Regular className="plugin-spinner" /> : <ArrowDownload16Regular />}
            {t(loading ? "読み込み中…" : "GitHubから追加")}
          </Button>
        </form>
        <div className="plugin-local-source">
          <Button
            size="sm"
            variant="outline"
            onClick={() => void controller.loadRendererPlugin()}
            disabled={!state.fileSystemAccess}
            aria-describedby={!state.fileSystemAccess ? `${id}-local-help` : undefined}
          >
            <FolderOpen16Regular /> {t("ディレクトリを選択")}
          </Button>
          <p id={`${id}-local-help`}>
            {t(
              state.fileSystemAccess
                ? "端末上のモジュールも追加できます。"
                : "この環境ではローカルディレクトリの選択に対応していません。",
            )}
          </p>
        </div>
      </section>
      <section className="plugin-installed" aria-labelledby={`${id}-installed`}>
        <div className="plugin-section-heading">
          <h3 id={`${id}-installed`}>{t("追加済み")}</h3>
          <span className="plugin-count" aria-label={t("{count} 個のモジュール", { count: state.plugins.length })}>
            {state.plugins.length}
          </span>
        </div>
        {!state.plugins.length && (
          <div className="plugin-empty">
            <PlugConnected16Regular />
            <strong>{t("モジュールはまだありません")}</strong>
            <p>{t("GitHubリポジトリを指定するか、モジュールのディレクトリを選択してください")}</p>
          </div>
        )}
        <div className="plugin-list">
          {state.plugins.map((plugin) => {
            const busy = plugin.status === "loading" || plugin.status === "bundling";
            const label = t(
              plugin.status === "active"
                ? "実行中"
                : plugin.status === "loading"
                  ? "取得中"
                  : plugin.status === "bundling"
                    ? "バンドル中"
                    : "エラー",
            );
            const sourceLabel = plugin.source
              ? `${plugin.source.repository}@${plugin.source.ref}${plugin.source.path ? `/${plugin.source.path}` : ""}`
              : t("ローカルディレクトリ");
            return (
              <article className="plugin-card" key={plugin.id} aria-label={plugin.name} aria-busy={busy}>
                <div className="plugin-card-heading">
                  <div>
                    <strong title={plugin.name}>{plugin.name}</strong>
                    {plugin.version && <small title={plugin.version}>{plugin.version}</small>}
                  </div>
                </div>
                {plugin.status === "active" &&
                  (plugin.objects ?? []).map((object) => (
                    <Button key={object.id} onClick={() => controller.addModuleObject(plugin.id, object.id)}>
                      {object.name} {t("を追加")}
                    </Button>
                  ))}
                <div className="plugin-card-origin">
                  <span className="plugin-origin-kind">{plugin.source ? "GitHub" : t("ローカルディレクトリ")}</span>
                  <span className={`plugin-status ${plugin.status}`} role="status">
                    {busy ? (
                      <ArrowSync16Regular className="plugin-spinner" />
                    ) : plugin.status === "active" ? (
                      <CheckmarkCircle16Regular />
                    ) : (
                      <ErrorCircle16Regular />
                    )}
                    {label}
                  </span>
                </div>
                {plugin.source && (
                  <a
                    className="plugin-source"
                    href={`https://github.com/${plugin.source.repository}`}
                    target="_blank"
                    rel="noreferrer"
                    title={sourceLabel}
                  >
                    {sourceLabel}
                  </a>
                )}
                {busy ? (
                  <p className="plugin-loading-hint">
                    {t(
                      plugin.status === "loading"
                        ? "ソースと依存パッケージを取得しています…"
                        : "モジュールを準備しています…",
                    )}
                  </p>
                ) : (
                  <div className="plugin-card-details">
                    <code title={plugin.entry}>{plugin.entry}</code>
                    <div className="plugin-card-meta">
                      <span>{t("{count} モジュール", { count: plugin.moduleCount })}</span>
                      <span>{formatBytes(plugin.bundleBytes)}</span>
                    </div>
                  </div>
                )}
                {plugin.error && (
                  <p className="plugin-error" role="alert">
                    {t(plugin.error)}
                  </p>
                )}
                <div className="plugin-card-actions">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    aria-label={t("{name} を再読込", { name: plugin.name })}
                    onClick={() => void controller.reloadRendererPlugin(plugin.id)}
                  >
                    <ArrowSync16Regular /> {t(plugin.status === "error" ? "再試行" : "再読込")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={t(busy ? "{name} の読み込みをキャンセル" : "{name} を削除", { name: plugin.name })}
                    onClick={() => controller.removeRendererPlugin(plugin.id)}
                  >
                    <Delete16Regular /> {t(busy ? "キャンセル" : "削除")}
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}

export { ModulePanel as PluginPanel };
