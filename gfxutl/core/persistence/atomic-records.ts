import { createStore, promisifyRequest, type UseStore } from "idb-keyval";

// Keep the existing database and keys so installed projects need no migration.
export const projectStore = createStore("keyval-store", "keyval");

/** Mutate a record and its discovery index in one read/write transaction. */
export function writeIndexedRecord(
  indexKey: string,
  recordKey: string,
  id: string,
  value: unknown,
  remove = false,
  useStore: UseStore = projectStore,
) {
  return useStore("readwrite", (store) => {
    const completed = promisifyRequest(store.transaction);
    const request = store.get(indexKey);
    request.onsuccess = () => {
      const ids = Array.isArray(request.result) ? (request.result as string[]) : [];
      if (remove) store.delete(recordKey);
      else store.put(value, recordKey);
      store.put(remove ? ids.filter((item) => item !== id) : [...new Set([...ids, id])], indexKey);
    };
    return completed;
  });
}

/** Update the current document and bounded recovery history atomically. */
export function writeAutosave<T extends { savedAt: string }>(
  documentKey: string,
  historyKey: string,
  document: T,
  useStore: UseStore = projectStore,
) {
  return useStore("readwrite", (store) => {
    const completed = promisifyRequest(store.transaction);
    const request = store.get(historyKey);
    request.onsuccess = () => {
      const history: T[] = Array.isArray(request.result) ? request.result : [];
      const signature = (value?: T) => (value ? JSON.stringify({ ...value, savedAt: undefined }) : "");
      store.put(document, documentKey);
      if (signature(history[0]) !== signature(document)) store.put([document, ...history].slice(0, 10), historyKey);
    };
    return completed;
  });
}
