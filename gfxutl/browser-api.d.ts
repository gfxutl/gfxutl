export {};
declare global {
  interface Window {
    showDirectoryPicker?: (options?: { mode?: "read" | "readwrite" }) => Promise<FileSystemDirectoryHandle>;
    showOpenFilePicker?: (options?: {
      multiple?: boolean;
      types?: Array<{ description: string; accept: Record<string, string[]> }>;
    }) => Promise<FileSystemFileHandle[]>;
    showSaveFilePicker?: (options?: {
      suggestedName?: string;
      types?: Array<{ description: string; accept: Record<string, string[]> }>;
    }) => Promise<FileSystemFileHandle>;
    queryLocalFonts?: (options?: { postscriptNames?: string[] }) => Promise<
      Array<{
        postscriptName: string;
        fullName: string;
        family: string;
        style: string;
        blob(): Promise<Blob>;
      }>
    >;
  }
}
