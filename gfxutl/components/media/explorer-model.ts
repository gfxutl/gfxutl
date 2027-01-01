import { S3MediaSource } from "../../core/interface/s3-media-source";
import {
  isBrowserPreviewImageName,
  isImportVideoName,
  SUPPORTED_MEDIA_EXTENSIONS,
} from "../../core/interface/media-format";

export type ExplorerNode = {
  id: string;
  name: string;
  path: string;
  kind: "directory" | "file";
  handle?: FileSystemDirectoryHandle | FileSystemFileHandle;
  file?: File;
  loadFile?: () => Promise<File>;
  loadChildren?: () => Promise<ExplorerNode[]>;
  source?: S3MediaSource;
  children?: ExplorerNode[];
  expanded?: boolean;
  loading?: boolean;
  accessRequired?: boolean;
};

export async function readDirectory(
  handle: FileSystemDirectoryHandle,
  parentPath: string,
  onBatch?: (entries: ExplorerNode[]) => void,
) {
  const entries: ExplorerNode[] = [];
  for await (const entry of handle.values()) {
    const path = `${parentPath}/${entry.name}`;
    entries.push({ id: path, name: entry.name, path, kind: entry.kind, handle: entry, expanded: false });
    if (onBatch && entries.length % 100 === 0) onBatch(sortNodes([...entries]));
  }
  return sortNodes(entries);
}

export async function readExplorerFile(node: ExplorerNode) {
  if (node.file) return node.file;
  if (node.handle?.kind === "file") return node.handle.getFile();
  return node.loadFile?.();
}

export function canLoadDirectory(node: ExplorerNode) {
  return node.kind === "directory" && (node.handle?.kind === "directory" || Boolean(node.loadChildren));
}

export function readExplorerDirectory(node: ExplorerNode) {
  if (node.handle?.kind === "directory") return readDirectory(node.handle, node.path);
  if (node.loadChildren) return node.loadChildren();
  return Promise.resolve(node.children ?? []);
}

export function createS3RootNode(source: S3MediaSource): ExplorerNode {
  const prefixName = source.prefix.split("/").filter(Boolean).at(-1);
  const path = source.sourcePath(source.prefix);
  return {
    id: `root:${path}`,
    name: prefixName ?? source.bucket,
    path,
    kind: "directory",
    expanded: true,
    loadChildren: () => readS3Directory(source, source.prefix),
  };
}

export async function readS3Directory(source: S3MediaSource, prefix: string): Promise<ExplorerNode[]> {
  const listing = await source.list(prefix);
  const directories = listing.prefixes.map((childPrefix): ExplorerNode => {
    const path = source.sourcePath(childPrefix);
    return {
      id: path,
      name:
        childPrefix.slice(prefix.length).replace(/\/$/, "") ||
        childPrefix.replace(/\/$/, "").split("/").at(-1) ||
        source.bucket,
      path,
      kind: "directory",
      expanded: false,
      loadChildren: () => readS3Directory(source, childPrefix),
    };
  });
  const objects = listing.objects.map((object): ExplorerNode => {
    const path = source.sourcePath(object.key);
    return {
      id: path,
      name: object.key.split("/").at(-1) || object.key,
      path,
      kind: "file",
      loadFile: () => source.getFile(object.key, object.lastModified),
    };
  });
  return sortNodes([...directories, ...objects]);
}

export function createRootNode(handle: FileSystemDirectoryHandle, accessRequired: boolean): ExplorerNode {
  return {
    id: `root:${handle.name}`,
    name: handle.name,
    path: handle.name,
    kind: "directory",
    handle,
    expanded: true,
    accessRequired,
  };
}

export function updateNode(
  node: ExplorerNode,
  id: string,
  updater: (node: ExplorerNode) => ExplorerNode,
): ExplorerNode {
  if (node.id === id) return updater(node);
  if (!node.children) return node;
  const children = node.children.map((child) => updateNode(child, id, updater));
  return children.some((child, index) => child !== node.children![index]) ? { ...node, children } : node;
}

export function findNode(node: ExplorerNode, id: string | null): ExplorerNode | undefined {
  if (!id) return undefined;
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return undefined;
}

export function findNodeTrail(node: ExplorerNode, id: string): ExplorerNode[] {
  if (node.id === id) return [node];
  for (const child of node.children ?? []) {
    const trail = findNodeTrail(child, id);
    if (trail.length) return [node, ...trail];
  }
  return [];
}

export function filterTree(node: ExplorerNode, query: string): ExplorerNode | null {
  if (!query) return node;
  const children = node.children
    ?.map((child) => filterTree(child, query))
    .filter((child): child is ExplorerNode => Boolean(child));
  if (node.name.toLowerCase().includes(query) || children?.length)
    return { ...node, children: children ?? node.children, expanded: true };
  return null;
}

export function buildFallbackTree(files: File[], fallbackName: string) {
  const firstPath = files[0]?.webkitRelativePath || files[0]?.name || fallbackName;
  const rootName = firstPath.split("/")[0] || fallbackName;
  const root: ExplorerNode = {
    id: `fallback:${rootName}`,
    name: rootName,
    path: rootName,
    kind: "directory",
    expanded: true,
    children: [],
  };
  for (const file of files) {
    const rawParts = (file.webkitRelativePath || `${rootName}/${file.name}`).split("/").filter(Boolean);
    const parts = rawParts[0] === rootName ? rawParts.slice(1) : rawParts;
    let parent = root;
    for (const part of parts.slice(0, -1)) {
      const path = `${parent.path}/${part}`;
      let directory = parent.children!.find((child) => child.kind === "directory" && child.name === part);
      if (!directory) {
        directory = { id: path, name: part, path, kind: "directory", expanded: false, children: [] };
        parent.children!.push(directory);
      }
      parent = directory;
    }
    const name = parts.at(-1) ?? file.name;
    const path = `${parent.path}/${name}`;
    parent.children!.push({ id: path, name, path, kind: "file", file });
  }
  sortTree(root);
  return root;
}

export function sortTree(node: ExplorerNode) {
  if (node.children) {
    node.children = sortNodes(node.children);
    node.children.forEach(sortTree);
  }
}

export function sortNodes(nodes: ExplorerNode[]) {
  return nodes.sort(
    (a, b) =>
      Number(b.kind === "directory") - Number(a.kind === "directory") ||
      a.name.localeCompare(b.name, "ja", { numeric: true }),
  );
}

export async function createUniqueFile(
  directory: FileSystemDirectoryHandle,
  children: ExplorerNode[],
  suggestedName: string,
) {
  const compoundExtension = suggestedName.toLowerCase().endsWith(".gfxtext.json") ? ".gfxtext.json" : null;
  const dot = compoundExtension ? suggestedName.length - compoundExtension.length : suggestedName.lastIndexOf(".");
  const stem = dot > 0 ? suggestedName.slice(0, dot) : suggestedName;
  const extension = compoundExtension ?? (dot > 0 ? suggestedName.slice(dot) : "");
  const knownNames = new Set(children.map((node) => node.name.toLowerCase()));
  let index = 1;
  let name = suggestedName;
  while (knownNames.has(name.toLowerCase()) || (await fileExists(directory, name)))
    name = `${stem}-${++index}${extension}`;
  return { name, handle: await directory.getFileHandle(name, { create: true }) };
}

export async function fileExists(directory: FileSystemDirectoryHandle, name: string) {
  try {
    await directory.getFileHandle(name);
    return true;
  } catch (error) {
    if ((error as DOMException).name === "NotFoundError") return false;
    throw error;
  }
}

export function pickDirectoryFiles() {
  return new Promise<File[]>((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.setAttribute("webkitdirectory", "");
    input.onchange = () =>
      input.files?.length ? resolve([...input.files]) : reject(new DOMException("No directory", "AbortError"));
    input.click();
  });
}

export async function queryDirectoryPermission(handle: FileSystemDirectoryHandle) {
  const permissionHandle = handle as FileSystemDirectoryHandle & {
    queryPermission?: (options: { mode: "readwrite" }) => Promise<PermissionState>;
  };
  return permissionHandle.queryPermission ? permissionHandle.queryPermission({ mode: "readwrite" }) : "prompt";
}

export async function requestDirectoryPermission(handle: FileSystemDirectoryHandle) {
  const permissionHandle = handle as FileSystemDirectoryHandle & {
    requestPermission?: (options: { mode: "readwrite" }) => Promise<PermissionState>;
  };
  return permissionHandle.requestPermission ? permissionHandle.requestPermission({ mode: "readwrite" }) : "prompt";
}

export function setAssetDragData(dataTransfer: DataTransfer, assetId: string) {
  dataTransfer.clearData();
  dataTransfer.effectAllowed = "copy";
  dataTransfer.setData("application/x-gfxutl-asset", assetId);
  dataTransfer.setData("text/plain", assetId);
}

export function setExplorerDragData(dataTransfer: DataTransfer, path: string) {
  dataTransfer.clearData();
  dataTransfer.effectAllowed = "copy";
  dataTransfer.setData("application/x-gfxutl-path", path);
  dataTransfer.setData("text/plain", path);
}

export function supportedExtension(extension: string) {
  return SUPPORTED_MEDIA_EXTENSIONS.has(extension);
}

export function isSupported(name: string) {
  return supportedExtension(extensionLabel(name).toLowerCase());
}

export function isGfxText(name: string) {
  return name.toLowerCase().endsWith(".gfxtext.json");
}

export function isBrowserPreviewImage(name: string) {
  return isBrowserPreviewImageName(name);
}

export function isBrowserPreviewVideo(name: string) {
  return isImportVideoName(name);
}

export function extensionLabel(name: string) {
  return name.includes(".") ? name.split(".").pop()!.toUpperCase() : "FILE";
}

export function formatDuration(value: number) {
  return `${Math.floor(value / 60)}:${Math.floor(value % 60)
    .toString()
    .padStart(2, "0")}`;
}
