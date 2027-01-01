export interface ExportDestination {
  write(data: Uint8Array<ArrayBuffer>, position: number): Promise<void>;
  finish(mimeType: string): Promise<Blob | undefined>;
  abort(): Promise<void>;
}

const MEMORY_EXPORT_LIMIT = 64 * 1024 * 1024;

/** Seekable output; large exports go to the selected file or an OPFS staging file. */
export async function createExportDestination(handle?: FileSystemFileHandle): Promise<ExportDestination> {
  let temporaryRoot: FileSystemDirectoryHandle | undefined;
  let temporaryName: string | undefined;
  if (!handle && typeof navigator !== "undefined" && navigator.storage?.getDirectory) {
    try {
      temporaryRoot = await navigator.storage.getDirectory();
      temporaryName = `gfxutl-export-${crypto.randomUUID()}`;
      handle = await temporaryRoot.getFileHandle(temporaryName, { create: true });
    } catch {
      temporaryRoot = undefined;
      temporaryName = undefined;
    }
  }
  if (handle) {
    let writable: FileSystemWritableFileStream;
    try {
      writable = await handle.createWritable();
    } catch (error) {
      if (temporaryName) {
        await temporaryRoot?.removeEntry(temporaryName).catch(() => undefined);
        return createMemoryExportDestination();
      }
      throw error;
    }
    let finished = false;
    const remove = () => (temporaryName ? temporaryRoot?.removeEntry(temporaryName).catch(() => undefined) : undefined);
    return {
      write: (data, position) => writable.write({ type: "write", data, position }),
      async finish() {
        await writable.close();
        finished = true;
        if (!temporaryName) return undefined;
        const file = await handle!.getFile();
        // Keep the staging file alive while the download consumes its snapshot.
        setTimeout(() => {
          void remove();
        }, 60_000);
        return file;
      },
      async abort() {
        if (!finished) await writable.abort().catch(() => undefined);
        await remove();
      },
    };
  }
  return createMemoryExportDestination();
}

function createMemoryExportDestination(): ExportDestination {
  // Environments without file APIs retain a strictly bounded fallback.
  const pages = new Map<number, Uint8Array<ArrayBuffer>>();
  const pageSize = 64 * 1024;
  let length = 0;
  return {
    async write(data, position) {
      const end = position + data.byteLength;
      if (!Number.isSafeInteger(position) || position < 0 || end > MEMORY_EXPORT_LIMIT)
        throw new Error("保存用ストレージを利用できないため、書き出しは64 MiBまでです");
      length = Math.max(length, end);
      for (let offset = 0; offset < data.length;) {
        const pageIndex = Math.floor((position + offset) / pageSize);
        const pageOffset = (position + offset) % pageSize;
        let page = pages.get(pageIndex);
        if (!page) {
          page = new Uint8Array(pageSize);
          pages.set(pageIndex, page);
        }
        const count = Math.min(data.length - offset, pageSize - pageOffset);
        page.set(data.subarray(offset, offset + count), pageOffset);
        offset += count;
      }
    },
    async finish(mimeType) {
      const parts = Array.from({ length: Math.ceil(length / pageSize) }, (_, index) =>
        (pages.get(index) ?? new Uint8Array(pageSize)).subarray(0, Math.min(pageSize, length - index * pageSize)),
      );
      const blob = new Blob(parts, { type: mimeType });
      pages.clear();
      return blob;
    },
    async abort() {
      pages.clear();
      length = 0;
    },
  };
}
