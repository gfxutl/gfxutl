import * as THREE from "three/webgpu";
import { textCaretOffsetAtPoint, type TextCaretPosition } from "./text-caret-layout";

/** Resolve the pointer on the text plane, including picks intercepted by transform bounds. */
export function previewTextCaretOffset(root: THREE.Object3D, ray: THREE.Ray): number | undefined {
  root.updateWorldMatrix(true, true);
  const visit = (object: THREE.Object3D): number | undefined => {
    if (!object.visible || (object !== root && object.name.startsWith("timeline:"))) return undefined;
    if (object.userData.gfxTextMode === "2d") {
      const positions = (object as THREE.Mesh).geometry.userData.gfxCanvasText?.caretPositions as
        TextCaretPosition[] | undefined;
      if (!positions?.length || object.matrixWorld.determinant() === 0) return undefined;
      const localRay = ray.clone().applyMatrix4(new THREE.Matrix4().copy(object.matrixWorld).invert());
      const point = localRay.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), new THREE.Vector3());
      return point ? textCaretOffsetAtPoint(positions, point.x, point.y) : undefined;
    }
    for (const child of object.children) {
      const offset = visit(child);
      if (offset !== undefined) return offset;
    }
    return undefined;
  };
  return visit(root);
}
