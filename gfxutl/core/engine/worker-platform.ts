/** WebIDL methods must retain their WorkerGlobalScope receiver after dependency injection. */
export function bindWorkerImageBitmap(scope: Pick<DedicatedWorkerGlobalScope, "createImageBitmap">) {
  return scope.createImageBitmap.bind(scope);
}
