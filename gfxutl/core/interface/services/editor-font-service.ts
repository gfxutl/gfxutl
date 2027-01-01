import { mergeFontCatalog, timelineFontId } from "../../fonts/font-catalog";
import { ByteLru } from "../../byte-lru";

import type { EditorState, FontFaceInfo, TimelineClip } from "../../domain/editor-types";

import { estimateRetainedBytes } from "../history-memory";
import { EngineClient } from "../engine-client";

import {
  loadLocalFontCatalog,
  loadLocalFontData,
  saveLocalFontCatalog,
  saveLocalFontData,
} from "../../persistence/local-font-store";

import { translateCurrent as t } from "../../i18n/locale";

import { convertLocalFontWithFacetype, facetypeCharacterSet, readFontVariationAxes } from "../../fonts/facetype";
import { loadGoogleFontCatalog, loadGoogleFontData, clearGoogleFontData } from "../../fonts/google-fonts";
import {
  fontVariationCss,
  fontVariationId,
  fontVariationKey,
  normalizeFontVariations,
  type FontVariationAxis,
  type FontVariationSettings,
} from "../../fonts/font-variation";

import type { FontData } from "three/addons/loaders/FontLoader.js";

const MiB = 1024 * 1024;
interface Host {
  getState(): EditorState;
  getGeneration(): number;
  engine: EngineClient;
  update(patch: Partial<EditorState>): void;
  updateRuntime(patch: Partial<EditorState>): void;
  updateClip(id: string, patch: Partial<TimelineClip>): void;
  renderPreview(cache: boolean): void;
  notify(message: string): void;
}
type FontEntry = {
  postscriptName: string;
  fullName: string;
  family: string;
  style: string;
  source: "local" | "google";
  blob(): Promise<Blob>;
};

export class EditorFontService {
  private disposed = false;
  constructor(private host: Host) {}
  fontEntries = new Map<string, FontEntry>();

  fontCatalogRevision = 0;

  googleFontCatalogLoad?: Promise<void>;

  registeredFonts = new Set<string>();

  fontPreviewLoads = new Map<string, Promise<string | undefined>>();

  fontPreviewBytes = new Map<string, number>();

  fontPreviewFaces = new Map<string, FontFace>();

  facetypeFonts = new ByteLru<string, FontData>(16 * MiB, 64);

  facetypeFontLoads = new Map<string, Promise<FontData | undefined>>();

  fontVariationAxisLoads = new Map<string, Promise<FontVariationAxis[]>>();

  fontVariationUpdates = new Map<string, number>();

  registeredFontVariations = new Map<string, string>();

  setTextFont = async (clipId: string, fontId: string) => {
    this.fontVariationUpdates.set(clipId, (this.fontVariationUpdates.get(clipId) ?? 0) + 1);
    const entry = this.fontEntries.get(fontId);
    const clip = this.host.getState().clips.find((item) => item.id === clipId);
    if (entry) {
      try {
        await this.registerFontVariant(fontId);
      } catch {
        this.host.notify(t("フォントデータを読み込めませんでした"));
        return;
      }
    }
    this.host.updateClip(clipId, {
      fontId: entry ? fontId : undefined,
      fontFamily: entry?.family ?? (clip?.textMode === "2d" ? "sans-serif" : "Helvetiker"),
      fontVariations: undefined,
    });
  };

  setTextFontVariations = async (clipId: string, variations: FontVariationSettings) => {
    const clip = this.host.getState().clips.find((item) => item.id === clipId);
    if (!clip?.fontId) return;
    const normalized = normalizeFontVariations(variations);
    const revision = (this.fontVariationUpdates.get(clipId) ?? 0) + 1;
    this.fontVariationUpdates.set(clipId, revision);
    try {
      const isText2D = clip.textMode === "2d";
      await this.registerFontVariant(
        clip.fontId,
        isText2D ? normalized : undefined,
        isText2D ? timelineFontId({ ...clip, fontVariations: normalized }) : clip.fontId,
      );
      if (this.fontVariationUpdates.get(clipId) === revision)
        this.host.updateClip(clipId, { fontVariations: normalized });
    } catch {
      if (this.fontVariationUpdates.get(clipId) === revision)
        this.host.notify(t("フォントデータを読み込めませんでした"));
    }
  };

  loadFontPreview = (fontId: string, variations?: FontVariationSettings) => {
    const generation = this.host.getGeneration();
    const previewId = fontVariationId(fontId, variations);
    const cached = this.fontPreviewLoads.get(previewId);
    if (cached) {
      const face = this.fontPreviewFaces.get(previewId);
      if (face) {
        this.fontPreviewFaces.delete(previewId);
        this.fontPreviewFaces.set(previewId, face);
      }
      return cached;
    }
    const entry = this.fontEntries.get(fontId);
    if (!entry) return Promise.resolve(undefined);
    const family = `GfxUtl Preview ${previewId.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
    const pending = entry
      .blob()
      .then((blob) => blob.arrayBuffer())
      .then(async (buffer) => {
        const variationSettings = fontVariationCss(variations);
        const face = new FontFace(family, buffer, variationSettings ? { variationSettings } : undefined);
        await face.load();
        if (generation !== this.host.getGeneration()) return undefined;
        document.fonts.add(face);
        this.fontPreviewBytes.set(previewId, buffer.byteLength);
        {
          this.fontPreviewFaces.set(previewId, face);
          while (
            this.fontPreviewFaces.size > 64 ||
            [...this.fontPreviewBytes.values()].reduce((a, b) => a + b, 0) > 16 * MiB
          ) {
            const oldest = this.fontPreviewFaces.keys().next().value;
            if (oldest) {
              const staleFace = this.fontPreviewFaces.get(oldest);
              if (staleFace) document.fonts.delete(staleFace);
              this.fontPreviewFaces.delete(oldest);
              this.fontPreviewBytes.delete(oldest);
              this.fontPreviewLoads.delete(oldest);
            }
          }
        }
        return family;
      })
      .catch(() => {
        if (generation === this.host.getGeneration()) this.fontPreviewLoads.delete(previewId);
        return undefined;
      });
    this.fontPreviewLoads.set(previewId, pending);
    return pending;
  };

  loadFacetypeFont = (fontId: string, characters: string, variations?: FontVariationSettings) => {
    const generation = this.host.getGeneration();
    const characterSet = facetypeCharacterSet(characters);
    const cacheKey = `${fontId}\u0000${fontVariationKey(variations)}\u0000${characterSet}`;
    const cached = this.facetypeFonts.get(cacheKey);
    if (cached) return Promise.resolve(cached);
    const loading = this.facetypeFontLoads.get(cacheKey);
    if (loading) return loading;
    const entry = this.fontEntries.get(fontId);
    if (!entry) return Promise.resolve(undefined);
    const pending = entry
      .blob()
      .then((blob) => blob.arrayBuffer())
      .then((buffer) => convertLocalFontWithFacetype(buffer, characterSet, variations))
      .then((font) => {
        if (generation === this.host.getGeneration())
          this.facetypeFonts.set(cacheKey, font, estimateRetainedBytes([font]));
        return font;
      })
      .catch(() => undefined)
      .finally(() => {
        if (this.facetypeFontLoads.get(cacheKey) === pending) this.facetypeFontLoads.delete(cacheKey);
      });
    this.facetypeFontLoads.set(cacheKey, pending);
    return pending;
  };

  loadFontVariationAxes = (fontId: string) => {
    const cached = this.fontVariationAxisLoads.get(fontId);
    if (cached) return cached;
    const entry = this.fontEntries.get(fontId);
    if (!entry) return Promise.resolve([]);
    const pending = entry
      .blob()
      .then((blob) => blob.arrayBuffer())
      .then(readFontVariationAxes)
      .catch(() => {
        this.fontVariationAxisLoads.delete(fontId);
        return [];
      });
    this.fontVariationAxisLoads.set(fontId, pending);
    return pending;
  };

  loadFonts = async () => {
    void this.restoreGoogleFonts().catch(() => this.host.notify(t("Google Fontsの一覧を読み込めませんでした")));
    if (!window.queryLocalFonts) {
      this.host.notify(t("このブラウザはLocal Font Access APIに対応していません"));
      return;
    }
    try {
      const fonts = await window.queryLocalFonts();
      if (this.disposed) return;
      this.fontCatalogRevision += 1;
      this.facetypeFontLoads.clear();
      this.fontVariationAxisLoads.clear();
      const unique = new Map<string, { info: FontFaceInfo; entry: FontEntry }>();
      for (const [fontId, entry] of this.fontEntries) if (entry.source === "local") this.fontEntries.delete(fontId);
      fonts.forEach((font) => {
        const info: FontFaceInfo = {
          postscriptName: font.postscriptName,
          fullName: font.fullName,
          family: font.family,
          style: font.style,
          source: "local",
        };
        unique.set(font.postscriptName, {
          info,
          entry: {
            ...info,
            source: "local",
            blob: async () => {
              const blob = await font.blob();
              await saveLocalFontData(info.postscriptName, blob).catch(() => {
                /* Font use must not depend on persistent storage. */
              });
              return blob;
            },
          },
        });
      });
      const available = [...unique.values()].slice(0, 500);
      available.forEach(({ info, entry }) => this.fontEntries.set(info.postscriptName, entry));
      const catalog = available.map(({ info }) => info);
      await saveLocalFontCatalog(catalog).catch(() => {
        /* Fonts remain available for the current page session. */
      });
      if (this.disposed) return;
      this.host.update({ fonts: mergeFontCatalog(this.host.getState().fonts, catalog, "local") });
      await this.registerTimelineFonts();
      this.host.notify(t("{count} 個のローカルフォントを利用できます", { count: unique.size }));
    } catch (error) {
      if ((error as DOMException).name !== "AbortError")
        this.host.notify(t("ローカルフォントへのアクセスが拒否されました"));
    }
  };

  async restoreLocalFonts() {
    try {
      const revision = this.fontCatalogRevision;
      const fonts = (await loadLocalFontCatalog()).slice(0, 500).map((font) => ({ ...font, source: "local" as const }));
      if (this.disposed || !fonts.length || revision !== this.fontCatalogRevision) return;
      fonts.forEach((font) =>
        this.fontEntries.set(font.postscriptName, {
          ...font,
          source: "local",
          blob: async () => {
            const blob = await loadLocalFontData(font.postscriptName);
            if (!blob) throw new Error("Local font data is not cached");
            return blob;
          },
        }),
      );
      this.host.updateRuntime({ fonts: mergeFontCatalog(this.host.getState().fonts, fonts, "local") });
      await this.registerTimelineFonts();
    } catch {
      // IndexedDB may be unavailable in private browsing. Opening the font
      // picker can still load the catalog for the current session.
    }
  }

  restoreGoogleFonts() {
    if (this.googleFontCatalogLoad) return this.googleFontCatalogLoad;
    this.googleFontCatalogLoad = (async () => {
      const fonts = await loadGoogleFontCatalog();
      if (this.disposed) return;
      this.hydrateGoogleFontEntries(fonts);
      this.host.updateRuntime({ fonts: mergeFontCatalog(this.host.getState().fonts, fonts, "google") });
      await this.registerTimelineFonts();
    })().catch((error) => {
      this.googleFontCatalogLoad = undefined;
      throw error;
    });
    return this.googleFontCatalogLoad;
  }

  hydrateGoogleFontEntries(fonts: FontFaceInfo[]) {
    fonts.forEach((font) => {
      if (font.source !== "google" || !font.googleFontsPath) return;
      this.fontEntries.set(font.postscriptName, {
        ...font,
        source: "google",
        blob: () => loadGoogleFontData(font.googleFontsPath!, font.family),
      });
    });
  }

  async registerFontVariant(fontId: string, variations?: FontVariationSettings, requestedRuntimeId?: string) {
    const generation = this.host.getGeneration();
    const entry = this.fontEntries.get(fontId);
    if (!entry) return;
    if (!this.registeredFonts.has(fontId)) {
      const buffer = await (await entry.blob()).arrayBuffer();
      if (generation !== this.host.getGeneration()) throw new DOMException("Project changed", "AbortError");
      this.host.engine.registerFont(fontId, buffer);
      this.registeredFonts.add(fontId);
    }
    const normalized = normalizeFontVariations(variations);
    const runtimeId = requestedRuntimeId ?? fontVariationId(fontId, normalized);
    const variationKey = fontVariationKey(normalized);
    if (runtimeId === fontId || this.registeredFontVariations.get(runtimeId) === variationKey) return;
    this.host.engine.registerFontVariation(runtimeId, fontId, normalized);
    this.registeredFontVariations.set(runtimeId, variationKey);
  }

  async registerTimelineFonts() {
    const generation = this.host.getGeneration();
    const clipSource = this.host.getState().clips;
    const fonts = new Map(
      this.host
        .getState()
        .clips.filter((clip): clip is TimelineClip & { fontId: string } => Boolean(clip.fontId))
        .map((clip) =>
          clip.textMode === "2d"
            ? ([timelineFontId(clip)!, { fontId: clip.fontId, variations: clip.fontVariations }] as const)
            : ([clip.fontId, { fontId: clip.fontId, variations: undefined }] as const),
        ),
    );
    let registered = false;
    await Promise.all(
      [...fonts].map(async ([runtimeId, font]) => {
        if (
          runtimeId === font.fontId
            ? this.registeredFonts.has(runtimeId)
            : this.registeredFontVariations.get(runtimeId) === fontVariationKey(font.variations)
        )
          return;
        try {
          await this.registerFontVariant(font.fontId, font.variations, runtimeId);
          registered = true;
        } catch {
          // Catalog metadata can outlive lazily cached binary font data.
        }
      }),
    );
    if (generation !== this.host.getGeneration() || clipSource !== this.host.getState().clips) return;
    const protectedIds = new Set([...fonts.keys(), ...[...fonts.values()].map((font) => font.fontId)]);
    const released = [...this.registeredFonts, ...this.registeredFontVariations.keys()].filter(
      (id) => !protectedIds.has(id),
    );
    for (const id of released) {
      this.registeredFonts.delete(id);
      this.registeredFontVariations.delete(id);
    }
    this.host.engine.releaseFonts(released);
    if (registered) this.host.renderPreview(true);
  }
  reset() {
    this.registeredFonts.clear();
    this.registeredFontVariations.clear();
    this.fontVariationUpdates.clear();
    for (const face of this.fontPreviewFaces.values()) document.fonts.delete(face);
    this.fontPreviewFaces.clear();
    this.fontPreviewBytes.clear();
    this.fontPreviewLoads.clear();
    clearGoogleFontData();
    this.facetypeFontLoads.clear();
    this.facetypeFonts.clear();
    this.fontVariationAxisLoads.clear();
  }
  dispose() {
    this.disposed = true;
    this.reset();
    this.fontEntries.clear();
  }
}
