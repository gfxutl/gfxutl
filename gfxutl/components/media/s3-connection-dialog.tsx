import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
} from "@fluentui/react-components";
import { Checkbox, Input } from "../ui/fields";

import { Button } from "../ui/button";

import { useState, type FormEvent } from "react";

import { useI18n } from "../../core/i18n";

import { type S3ConnectionSettings } from "../../core/interface/s3-media-source";

export function S3ConnectionDialog({
  onCancel,
  onConnect,
}: {
  onCancel: () => void;
  onConnect: (settings: S3ConnectionSettings) => Promise<void>;
}) {
  const { t } = useI18n();
  const [endpoint, setEndpoint] = useState("");
  const [region, setRegion] = useState("us-east-1");
  const [bucket, setBucket] = useState("");
  const [prefix, setPrefix] = useState("");
  const [accessKeyId, setAccessKeyId] = useState("");
  const [secretAccessKey, setSecretAccessKey] = useState("");
  const [sessionToken, setSessionToken] = useState("");
  const [pathStyle, setPathStyle] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setConnecting(true);
    setError(null);
    try {
      await onConnect({
        endpoint,
        region,
        bucket,
        prefix,
        accessKeyId,
        secretAccessKey,
        sessionToken: sessionToken || undefined,
        pathStyle,
      });
      onCancel();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("S3互換ストレージへ接続できませんでした"));
    } finally {
      setConnecting(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(_, data) => {
        if (!data.open && !connecting) onCancel();
      }}
    >
      <DialogSurface className="s3-connection-dialog">
        <form onSubmit={(event) => void submit(event)}>
          <DialogBody>
            <DialogTitle>{t("S3互換ストレージへ接続")}</DialogTitle>
            <DialogContent className="s3-connection-fields">
              <label>
                <span>{t("エンドポイントURL")}</span>
                <Input
                  autoFocus
                  required
                  type="url"
                  inputMode="url"
                  placeholder="https://s3.example.com"
                  value={endpoint}
                  onChange={(event) => setEndpoint(event.target.value)}
                />
              </label>
              <div className="s3-field-grid">
                <label>
                  <span>{t("リージョン")}</span>
                  <Input
                    required
                    value={region}
                    placeholder="us-east-1"
                    onChange={(event) => setRegion(event.target.value)}
                  />
                </label>
                <label>
                  <span>{t("バケット")}</span>
                  <Input
                    required
                    value={bucket}
                    placeholder="media"
                    onChange={(event) => setBucket(event.target.value)}
                  />
                </label>
              </div>
              <label>
                <span>{t("プレフィックス（任意）")}</span>
                <Input
                  value={prefix}
                  placeholder="videos/project-a/"
                  onChange={(event) => setPrefix(event.target.value)}
                />
              </label>
              <label>
                <span>Access Key ID</span>
                <Input
                  required
                  autoComplete="off"
                  value={accessKeyId}
                  onChange={(event) => setAccessKeyId(event.target.value)}
                />
              </label>
              <label>
                <span>Secret Access Key</span>
                <Input
                  required
                  type="password"
                  autoComplete="new-password"
                  value={secretAccessKey}
                  onChange={(event) => setSecretAccessKey(event.target.value)}
                />
              </label>
              <label>
                <span>{t("Session Token（任意）")}</span>
                <Input
                  type="password"
                  autoComplete="off"
                  value={sessionToken}
                  onChange={(event) => setSessionToken(event.target.value)}
                />
              </label>
              <label className="s3-checkbox">
                <Checkbox checked={pathStyle} onChange={(event) => setPathStyle(event.target.checked)} />
                <span>{t("パス形式URLを使用")}</span>
              </label>
              <p className="s3-security-note">
                {t(
                  "認証情報はこのセッションのメモリ内だけで使用し、プロジェクトには保存しません。接続先でCORSの許可が必要です。",
                )}
              </p>
              {error && (
                <div className="s3-dialog-error" role="alert">
                  {error}
                </div>
              )}
            </DialogContent>
            <DialogActions>
              <Button size="sm" variant="ghost" disabled={connecting} onClick={onCancel}>
                {t("キャンセル")}
              </Button>
              <Button size="sm" type="submit" disabled={connecting}>
                {connecting ? t("接続中") : t("接続")}
              </Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}
