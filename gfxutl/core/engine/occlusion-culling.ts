import * as THREE from "three/webgpu";
import { INSPECTOR_HELPERS_LAYER, TRANSFORM_HANDLES_LAYER } from "./editor-layers";

type Point = { x: number; y: number; z: number };
type Candidate = { mesh: THREE.Mesh; left: number; right: number; bottom: number; top: number; near: number };
const EPSILON = 1e-5;
const EDITOR_LAYERS = (1 << INSPECTOR_HELPERS_LAYER) | (1 << TRANSFORM_HANDLES_LAYER);

/** A conservative, bounded software depth buffer. No previous-camera/GPU-query results are reused. */
export class OcclusionCuller {
  private readonly columns = 64;
  private readonly rows = 36;
  private readonly depth = new Float64Array(this.columns * this.rows);
  private readonly projection = new THREE.Matrix4();
  private readonly matrix = new THREE.Matrix4();
  private readonly corner = new THREE.Vector4();
  private readonly bounds = new WeakMap<
    THREE.BufferGeometry,
    { attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute; version: number; box: THREE.Box3 }
  >();
  private cellBudget = 0;
  private triangleBudget = 0;

  collect(scene: THREE.Scene, camera: THREE.Camera): Set<THREE.Object3D> {
    const hidden = new Set<THREE.Object3D>();
    if (
      scene.overrideMaterial ||
      scene.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender ||
      camera instanceof THREE.ArrayCamera ||
      camera.reversedDepth
    )
      return hidden;
    scene.updateMatrixWorld();
    camera.updateWorldMatrix(true, false);
    this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.depth.fill(Infinity);
    this.cellBudget = 32_768;
    this.triangleBudget = 4_096;
    const candidates: Candidate[] = [];
    scene.traverseVisible((object) => {
      if (!(object instanceof THREE.Mesh) || !this.supported(object, camera)) return;
      const candidate = this.projectBounds(object, camera);
      if (candidate) candidates.push(candidate);
    });
    candidates.sort((a, b) => a.near - b.near);
    for (const candidate of candidates) {
      if (this.covered(candidate)) {
        hidden.add(candidate.mesh);
        continue;
      }
      if (this.cellBudget <= 0 || !this.opaque(candidate.mesh.material) || clippedByAncestor(candidate.mesh)) continue;
      this.rasterize(candidate.mesh, camera);
    }
    return hidden;
  }

  private supported(mesh: THREE.Mesh, camera: THREE.Camera) {
    if (!mesh.layers.test(camera.layers) || (mesh.layers.mask & EDITOR_LAYERS) !== 0 || !mesh.frustumCulled)
      return false;
    // These objects can move vertices outside their CPU bounds or inside callbacks.
    if (
      mesh instanceof THREE.SkinnedMesh ||
      mesh instanceof THREE.InstancedMesh ||
      mesh instanceof THREE.BatchedMesh ||
      mesh.morphTargetInfluences?.length
    )
      return false;
    if (mesh.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender) return false;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    return (
      materials.length > 0 &&
      materials.every((material) => {
        const node = material as THREE.NodeMaterial;
        return (
          material.visible &&
          material.depthTest &&
          !material.polygonOffset &&
          (material.depthFunc === THREE.LessDepth || material.depthFunc === THREE.LessEqualDepth) &&
          !(material instanceof THREE.ShaderMaterial) &&
          !node.positionNode &&
          !node.vertexNode &&
          !node.depthNode &&
          !(material as THREE.MeshStandardMaterial).displacementMap
        );
      })
    );
  }

  private opaque(material: THREE.Material | THREE.Material[]) {
    if (Array.isArray(material)) return false;
    const surface = material as THREE.MeshPhysicalNodeMaterial;
    const opacity = material.userData.gfxOpacityNode;
    const solidOpacity = !surface.opacityNode || (opacity === surface.opacityNode && opacity.value === 1);
    // Alpha textures, shader masks, clipping and transmission cannot be trusted as solid occluders.
    return (
      material.depthWrite &&
      material.colorWrite &&
      !material.transparent &&
      material.opacity === 1 &&
      !material.alphaTest &&
      !material.alphaHash &&
      !material.alphaToCoverage &&
      !material.stencilWrite &&
      !material.clippingPlanes?.length &&
      (material.blending === THREE.NormalBlending || material.blending === THREE.NoBlending) &&
      !surface.map &&
      !surface.alphaMap &&
      !surface.colorNode &&
      !surface.fragmentNode &&
      !surface.outputNode &&
      !surface.maskNode &&
      solidOpacity &&
      !surface.transmission &&
      !surface.transmissionNode &&
      !surface.backdropNode &&
      !surface.wireframe
    );
  }

  private project(x: number, y: number, z: number, camera: THREE.Camera): Point | undefined {
    this.corner.set(x, y, z, 1).applyMatrix4(this.matrix);
    if (this.corner.w <= EPSILON) return undefined;
    const depth = this.corner.z / this.corner.w;
    const near = camera.coordinateSystem === THREE.WebGPUCoordinateSystem ? 0 : -1;
    // Skip near/far-plane intersections rather than constructing an unsafe clipped occluder.
    if (!Number.isFinite(depth) || depth <= near + EPSILON || depth >= 1 - EPSILON) return undefined;
    return {
      x: ((this.corner.x / this.corner.w + 1) * this.columns) / 2,
      y: ((this.corner.y / this.corner.w + 1) * this.rows) / 2,
      z: depth,
    };
  }

  private projectBounds(mesh: THREE.Mesh, camera: THREE.Camera): Candidate | undefined {
    const position = mesh.geometry.getAttribute("position");
    if (!position || !position.count) return;
    const version = position instanceof THREE.InterleavedBufferAttribute ? position.data.version : position.version;
    let cached = this.bounds.get(mesh.geometry);
    if (!cached || cached.attribute !== position || cached.version !== version) {
      const box = new THREE.Box3().setFromBufferAttribute(position as THREE.BufferAttribute);
      cached = { attribute: position, version, box };
      this.bounds.set(mesh.geometry, cached);
    }
    const { min, max } = cached.box;
    this.matrix.multiplyMatrices(this.projection, mesh.matrixWorld);
    let left = Infinity,
      right = -Infinity,
      bottom = Infinity,
      top = -Infinity,
      near = Infinity;
    for (let i = 0; i < 8; i++) {
      const point = this.project(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z, camera);
      if (!point) return;
      left = Math.min(left, point.x);
      right = Math.max(right, point.x);
      bottom = Math.min(bottom, point.y);
      top = Math.max(top, point.y);
      near = Math.min(near, point.z);
    }
    if (right <= 0 || left >= this.columns || top <= 0 || bottom >= this.rows) return;
    return {
      mesh,
      left: Math.max(0, left - EPSILON),
      right: Math.min(this.columns, right + EPSILON),
      bottom: Math.max(0, bottom - EPSILON),
      top: Math.min(this.rows, top + EPSILON),
      near,
    };
  }

  private covered(candidate: Candidate) {
    for (let y = Math.floor(candidate.bottom); y < Math.ceil(candidate.top); y++) {
      for (let x = Math.floor(candidate.left); x < Math.ceil(candidate.right); x++) {
        if (this.depth[y * this.columns + x] >= candidate.near - EPSILON) return false;
      }
    }
    return true;
  }

  private rasterize(mesh: THREE.Mesh, camera: THREE.Camera) {
    const geometry = mesh.geometry;
    const position = geometry.getAttribute("position");
    const index = geometry.index;
    const count = index?.count ?? position.count;
    const start = Math.max(0, geometry.drawRange.start);
    const end = Math.min(count, start + geometry.drawRange.count);
    this.matrix.multiplyMatrices(this.projection, mesh.matrixWorld);
    const vertex = (offset: number) => {
      const i = index ? index.getX(offset) : offset;
      return this.project(position.getX(i), position.getY(i), position.getZ(i), camera);
    };
    const material = mesh.material as THREE.Material;
    const flipped = mesh.matrixWorld.determinant() < 0 ? -1 : 1;
    const facing = (a: Point, b: Point, c: Point) => {
      const area = cross(a, b, c) * flipped;
      return (
        Math.abs(area) > EPSILON &&
        (material.side === THREE.DoubleSide || (material.side === THREE.BackSide ? area < 0 : area > 0))
      );
    };
    // Intact box/plane primitives have convex, fully covered silhouettes. Rasterizing
    // that silhouette avoids cracks at the shared edge of their coplanar triangles.
    if (
      (geometry instanceof THREE.BoxGeometry || geometry instanceof THREE.PlaneGeometry) &&
      position instanceof THREE.BufferAttribute &&
      position.version === 0 &&
      (!index || index.version === 0) &&
      start === 0 &&
      end === count &&
      position.count <= 256
    ) {
      const points: Point[] = [];
      for (let i = 0; i < position.count; i++) {
        const point = this.project(position.getX(i), position.getY(i), position.getZ(i), camera);
        if (!point) return;
        points.push(point);
      }
      if (geometry instanceof THREE.PlaneGeometry && !facing(vertex(0)!, vertex(1)!, vertex(2)!)) return;
      this.fill(convexHull(points), Math.max(...points.map((point) => point.z)));
      return;
    }
    for (let i = start; i + 2 < end && this.triangleBudget > 0 && this.cellBudget > 0; i += 3) {
      this.triangleBudget--;
      const a = vertex(i),
        b = vertex(i + 1),
        c = vertex(i + 2);
      if (!a || !b || !c || !facing(a, b, c)) continue;
      this.fill(cross(a, b, c) > 0 ? [a, b, c] : [c, b, a], Math.max(a.z, b.z, c.z));
    }
  }

  private fill(polygon: Point[], far: number) {
    if (polygon.length < 3) return;
    const left = Math.max(0, Math.floor(Math.min(...polygon.map((point) => point.x))));
    const right = Math.min(this.columns, Math.ceil(Math.max(...polygon.map((point) => point.x))));
    const bottom = Math.max(0, Math.floor(Math.min(...polygon.map((point) => point.y))));
    const top = Math.min(this.rows, Math.ceil(Math.max(...polygon.map((point) => point.y))));
    for (let y = bottom; y < top; y++) {
      for (let x = left; x < right; x++) {
        if (--this.cellBudget < 0) return;
        let full = true;
        for (let edge = 0; edge < polygon.length; edge++) {
          const a = polygon[edge],
            b = polygon[(edge + 1) % polygon.length];
          // The minimum of a linear edge equation over a cell occurs at a corner.
          const dx = b.x - a.x,
            dy = b.y - a.y;
          const minimum = dx * (y - a.y) - dy * (x - a.x) + Math.min(0, dx) - Math.max(0, dy);
          if (minimum < EPSILON) {
            full = false;
            break;
          }
        }
        if (full) this.depth[y * this.columns + x] = Math.min(this.depth[y * this.columns + x], far + EPSILON);
      }
    }
  }
}

function cross(a: Point, b: Point, c: Point) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function clippedByAncestor(object: THREE.Object3D) {
  for (let parent = object.parent; parent; parent = parent.parent) {
    if (parent instanceof THREE.ClippingGroup && parent.enabled) return true;
    if (parent instanceof THREE.LOD && parent.autoUpdate) return true;
  }
  return false;
}

function convexHull(points: Point[]) {
  const sorted = points.sort((a, b) => a.x - b.x || a.y - b.y);
  const half = (source: Point[]) => {
    const hull: Point[] = [];
    for (const point of source) {
      while (hull.length > 1 && cross(hull[hull.length - 2], hull[hull.length - 1], point) <= 0) hull.pop();
      hull.push(point);
    }
    return hull.slice(0, -1);
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}

/** Cull only this view's color/normal passes; picking, shadows and other cameras retain the scene. */
export function renderWithOcclusion(
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  culler: OcclusionCuller,
  render: () => void,
) {
  const hidden = culler.collect(scene, camera);
  if (!hidden.size) {
    render();
    return;
  }
  const previous = renderer.getRenderObjectFunction();
  const draw = previous ?? renderer.renderObject;
  renderer.setRenderObjectFunction((object, passScene, passCamera, ...args) => {
    if (passScene === scene && passCamera === camera && hidden.has(object)) return;
    draw.call(renderer, object, passScene, passCamera, ...args);
  });
  try {
    render();
  } finally {
    renderer.setRenderObjectFunction(previous);
  }
}
