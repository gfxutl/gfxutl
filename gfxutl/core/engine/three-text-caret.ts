import * as THREE from "three/webgpu";
import type { TextCaretPosition } from "./text-caret-layout";

/** A preview-only insertion caret drawn by the same renderer as the text. */
export class ThreeTextCaret {
  readonly line = new THREE.Line(
    new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 0, 1, 0], 3)),
    new THREE.LineBasicMaterial({ depthTest: false, depthWrite: false, toneMapped: false }),
  );

  constructor() {
    this.line.name = "editor:text-caret";
    this.line.renderOrder = 1_000_000;
    this.line.frustumCulled = false;
    this.line.raycast = () => {};
  }

  sync(root?: THREE.Object3D, offset = 0, visible = false) {
    this.line.visible = false;
    if (!root) {
      this.line.removeFromParent();
      return;
    }
    let text: THREE.Mesh | undefined;
    root.traverseVisible((object) => {
      if (!text && object.userData.gfxTextMode === "2d") text = object as THREE.Mesh;
    });
    if (!text) {
      this.line.removeFromParent();
      return;
    }
    const layout = text.geometry.userData.gfxCanvasText as
      { caretPositions?: TextCaretPosition[]; caretHeight?: number; caretColor?: number } | undefined;
    const positions = layout?.caretPositions;
    if (!positions?.length) return;
    let caret = positions[0];
    for (const position of positions) {
      if (position.offset > offset) break;
      caret = position;
    }
    const halfHeight = (layout?.caretHeight ?? 1.2) / 2;
    const points = this.line.geometry.getAttribute("position") as THREE.BufferAttribute;
    points.setXYZ(0, caret.x, caret.y - halfHeight, 0.001);
    points.setXYZ(1, caret.x, caret.y + halfHeight, 0.001);
    points.needsUpdate = true;
    this.line.material.color.setHex(text.userData.gfxTextCaretColor ?? layout?.caretColor ?? 0x202020);
    this.line.layers.mask = text.layers.mask;
    if (this.line.parent !== text) text.add(this.line);
    this.line.visible = visible;
  }

  /** Anchor native text input at the caret's foot, independent of blink visibility. */
  screenPosition(camera: THREE.Camera) {
    if (!this.line.parent) return undefined;
    this.line.updateWorldMatrix(true, false);
    camera.updateWorldMatrix(true, false);
    const point = new THREE.Vector3()
      .fromBufferAttribute(this.line.geometry.getAttribute("position"), 0)
      .applyMatrix4(this.line.matrixWorld)
      .project(camera);
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || point.z < -1 || point.z > 1) return undefined;
    return { x: (point.x + 1) / 2, y: (1 - point.y) / 2 };
  }

  dispose() {
    this.line.removeFromParent();
    this.line.geometry.dispose();
    this.line.material.dispose();
  }
}
