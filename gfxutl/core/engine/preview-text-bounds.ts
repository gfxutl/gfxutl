import * as THREE from "three/webgpu";
import type { PreviewScreenBounds } from "../protocol/engine-protocol";

/** Use the rendered geometry and camera so editing also works with transformed text. */
export function previewTextBounds(root: THREE.Object3D, camera: THREE.Camera): PreviewScreenBounds | undefined {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  const point = new THREE.Vector3();
  root.updateWorldMatrix(true, false);
  camera.updateWorldMatrix(true, false);
  const visit = (object: THREE.Object3D) => {
    // Child timeline objects have their own editing bounds.
    if (!object.visible || (object !== root && object.name.startsWith("timeline:"))) return;
    if (object.userData.gfxTextMode !== "2d") {
      object.children.forEach(visit);
      return;
    }
    object.updateWorldMatrix(true, false);
    const geometry = (object as THREE.Mesh).geometry;
    if (!geometry) return;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    if (!box || box.isEmpty()) return;
    for (const x of [box.min.x, box.max.x])
      for (const y of [box.min.y, box.max.y])
        for (const z of [box.min.z, box.max.z]) {
          point.set(x, y, z).applyMatrix4(object.matrixWorld).project(camera);
          if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || point.z < -1 || point.z > 1) continue;
          left = Math.min(left, (point.x + 1) / 2);
          right = Math.max(right, (point.x + 1) / 2);
          top = Math.min(top, (1 - point.y) / 2);
          bottom = Math.max(bottom, (1 - point.y) / 2);
        }
  };
  visit(root);
  left = Math.max(0, left);
  top = Math.max(0, top);
  right = Math.min(1, right);
  bottom = Math.min(1, bottom);
  if (right <= left || bottom <= top) return undefined;
  return { left, top, width: right - left, height: bottom - top };
}
