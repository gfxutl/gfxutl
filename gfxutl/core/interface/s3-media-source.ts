import { AwsClient } from "aws4fetch";
import { normalizeS3Endpoint, normalizeS3Prefix, s3ObjectUrl } from "./s3-address";

export interface S3ConnectionSettings {
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  pathStyle: boolean;
}

export interface S3ListedObject {
  key: string;
  size: number;
  lastModified: number;
}

export interface S3DirectoryListing {
  prefixes: string[];
  objects: S3ListedObject[];
}

type CachedS3File = { file: File; name?: string; refs: number; bytes: number };
const remoteFiles = new WeakMap<File, { retain(): () => void }>();

export function retainRemoteFile(file: File): () => void {
  return remoteFiles.get(file)?.retain() ?? (() => {});
}

export class S3MediaSource {
  readonly endpoint: URL;
  readonly region: string;
  readonly bucket: string;
  readonly prefix: string;
  readonly pathStyle: boolean;
  private readonly client: AwsClient;
  private readonly files = new Map<string, Promise<File>>();
  private readonly cachedFiles = new Map<string, CachedS3File>();
  private readonly abort = new AbortController();
  private diskRoot?: FileSystemDirectoryHandle;
  private diskRootLoad?: Promise<FileSystemDirectoryHandle | undefined>;
  private disposed = false;
  private readonly cacheDirectory = `gfxutl-s3-${crypto.randomUUID()}`;

  constructor(settings: S3ConnectionSettings) {
    this.endpoint = normalizeS3Endpoint(settings.endpoint);
    this.region = settings.region.trim();
    this.bucket = settings.bucket.trim();
    this.prefix = normalizeS3Prefix(settings.prefix);
    this.pathStyle = settings.pathStyle;
    if (!this.region) throw new Error("リージョンを入力してください");
    if (!this.bucket) throw new Error("バケット名を入力してください");
    if (!settings.accessKeyId.trim() || !settings.secretAccessKey)
      throw new Error("Access Key IDとSecret Access Keyを入力してください");
    this.client = new AwsClient({
      accessKeyId: settings.accessKeyId.trim(),
      secretAccessKey: settings.secretAccessKey,
      sessionToken: settings.sessionToken?.trim() || undefined,
      service: "s3",
      region: this.region,
      retries: 2,
    });
  }

  async list(prefix = this.prefix): Promise<S3DirectoryListing> {
    const normalizedPrefix = normalizeS3Prefix(prefix);
    const prefixes: string[] = [];
    const objects: S3ListedObject[] = [];
    let continuationToken = "";
    const seenTokens = new Set<string>();
    do {
      const url = this.objectUrl("");
      url.searchParams.set("list-type", "2");
      url.searchParams.set("delimiter", "/");
      if (normalizedPrefix) url.searchParams.set("prefix", normalizedPrefix);
      if (continuationToken) url.searchParams.set("continuation-token", continuationToken);
      const document = await this.requestXml(url);
      for (const element of document.getElementsByTagName("CommonPrefixes")) {
        const value = xmlText(element, "Prefix");
        if (value && !prefixes.includes(value)) prefixes.push(value);
      }
      for (const element of document.getElementsByTagName("Contents")) {
        const key = xmlText(element, "Key");
        if (!key || key === normalizedPrefix) continue;
        objects.push({
          key,
          size: Number(xmlText(element, "Size")) || 0,
          lastModified: Date.parse(xmlText(element, "LastModified")) || 0,
        });
      }
      const nextToken = xmlText(document, "NextContinuationToken");
      if (nextToken && seenTokens.has(nextToken)) throw new Error("S3の一覧取得で同じ継続トークンが繰り返されました");
      if (nextToken) seenTokens.add(nextToken);
      continuationToken = nextToken;
    } while (continuationToken);
    return { prefixes, objects };
  }

  getFile(key: string, lastModified = 0) {
    if (this.disposed) return Promise.reject(new DOMException("Storage closed", "AbortError"));
    const cacheKey = `${key}\0${lastModified}`;
    const cached = this.cachedFiles.get(cacheKey);
    if (cached) {
      this.cachedFiles.delete(cacheKey);
      this.cachedFiles.set(cacheKey, cached);
      return Promise.resolve(cached.file);
    }
    const pending = this.files.get(cacheKey);
    if (pending) return pending;
    const request = this.download(key, lastModified, cacheKey).finally(() => {
      this.files.delete(cacheKey);
      if (this.disposed) this.trimCache();
    });
    this.files.set(cacheKey, request);
    return request;
  }

  dispose() {
    this.disposed = true;
    this.abort.abort();
    this.trimCache();
  }

  private async getDiskRoot() {
    this.diskRootLoad ??= (async () => {
      if (typeof navigator === "undefined" || !navigator.storage?.getDirectory) return undefined;
      const root = await navigator.storage.getDirectory();
      this.diskRoot = await root.getDirectoryHandle(this.cacheDirectory, { create: true });
      return this.diskRoot;
    })().catch(() => undefined);
    return this.diskRootLoad;
  }

  private trimCache(protectedKey?: string) {
    let diskBytes = 0,
      memoryBytes = 0;
    for (const entry of this.cachedFiles.values()) {
      if (entry.name) diskBytes += entry.bytes;
      else memoryBytes += entry.bytes;
    }
    for (const [key, entry] of this.cachedFiles) {
      if (entry.refs || key === protectedKey) continue;
      if (!this.disposed && (entry.name ? diskBytes <= 512 * 1024 * 1024 : memoryBytes <= 64 * 1024 * 1024)) continue;
      this.cachedFiles.delete(key);
      if (entry.name) {
        diskBytes -= entry.bytes;
        void this.diskRoot?.removeEntry(entry.name).catch(() => undefined);
      } else memoryBytes -= entry.bytes;
    }
    if (this.disposed && !this.cachedFiles.size && !this.files.size) {
      void this.diskRootLoad
        ?.then(async () => {
          if (!navigator.storage?.getDirectory) return;
          const root = await navigator.storage.getDirectory();
          await root.removeEntry(this.cacheDirectory, { recursive: true }).catch(() => undefined);
        })
        .catch(() => undefined);
    }
  }

  sourcePath(key: string) {
    const endpointKey = `${this.endpoint.host}${this.endpoint.pathname === "/" ? "" : this.endpoint.pathname.replace(/\/$/, "")}`;
    return `s3://${endpointKey}/${this.bucket}/${key}`;
  }

  private async download(key: string, lastModified: number, cacheKey: string) {
    const response = await this.request(this.objectUrl(key));
    const root = await this.getDiskRoot();
    const name = root ? crypto.randomUUID() : undefined;
    let file: File;
    if (root && name) {
      const handle = await root.getFileHandle(name, { create: true });
      const writable = await handle.createWritable();
      try {
        if (!response.body) throw new Error("S3の応答本文がありません");
        await response.body.pipeTo(writable, { signal: this.abort.signal });
        const stored = await handle.getFile();
        file = new File([stored], s3BaseName(key), {
          type: response.headers.get("content-type") || stored.type,
          lastModified: lastModified || Date.now(),
        });
      } catch (error) {
        await writable.abort().catch(() => undefined);
        await root.removeEntry(name).catch(() => undefined);
        throw error;
      }
    } else {
      if (!response.body) throw new Error("S3の応答本文がありません");
      const reader = response.body.getReader();
      const parts: Uint8Array<ArrayBuffer>[] = [];
      let bytes = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > 64 * 1024 * 1024)
            throw new Error("大きいS3素材の読み込みにはブラウザーの保存用ストレージが必要です");
          parts.push(new Uint8Array(value));
        }
      } catch (error) {
        await reader.cancel().catch(() => undefined);
        throw error;
      } finally {
        reader.releaseLock();
      }
      const pinnedBytes = [...this.cachedFiles.values()]
        .filter((entry) => !entry.name && entry.refs)
        .reduce((total, entry) => total + entry.bytes, 0);
      if (pinnedBytes + bytes > 64 * 1024 * 1024)
        throw new Error("S3素材の保持量が64 MiBを超えるため、ブラウザーの保存用ストレージが必要です");
      file = new File(parts, s3BaseName(key), {
        type: response.headers.get("content-type") || "application/octet-stream",
        lastModified: lastModified || Date.now(),
      });
    }
    if (this.disposed) {
      if (name) await root?.removeEntry(name).catch(() => undefined);
      throw new DOMException("Storage closed", "AbortError");
    }
    const entry: CachedS3File = { file, name, refs: 0, bytes: file.size };
    this.cachedFiles.set(cacheKey, entry);
    remoteFiles.set(file, {
      retain: () => {
        entry.refs++;
        let released = false;
        return () => {
          if (released) return;
          released = true;
          entry.refs--;
          this.trimCache();
        };
      },
    });
    this.trimCache(cacheKey);
    return file;
  }

  private objectUrl(key: string) {
    return s3ObjectUrl(this.endpoint, this.bucket, key, this.pathStyle);
  }

  private async requestXml(url: URL) {
    const response = await this.request(url);
    const document = new DOMParser().parseFromString(await response.text(), "application/xml");
    if (document.querySelector("parsererror")) throw new Error("S3から不正なXMLレスポンスを受信しました");
    return document;
  }

  private async request(url: URL) {
    let response: Response;
    try {
      response = await this.client.fetch(url, { method: "GET", credentials: "omit", signal: this.abort.signal });
    } catch (cause) {
      throw new Error("S3エンドポイントへ接続できません。URL、CORS、ネットワーク設定を確認してください", { cause });
    }
    if (response.ok) return response;
    const body = await response.text().catch(() => "");
    const message = s3ErrorMessage(body);
    throw new Error(`S3 ${response.status} ${response.statusText}${message ? `: ${message}` : ""}`);
  }
}

function xmlText(parent: ParentNode, tagName: string) {
  return parent.querySelector(tagName)?.textContent?.trim() ?? "";
}

function s3ErrorMessage(xml: string) {
  if (!xml) return "";
  const document = new DOMParser().parseFromString(xml, "application/xml");
  const code = xmlText(document, "Code");
  const message = xmlText(document, "Message");
  return [code, message].filter(Boolean).join(" — ").slice(0, 500);
}

function s3BaseName(key: string) {
  return key.split("/").filter(Boolean).at(-1) || "object";
}
