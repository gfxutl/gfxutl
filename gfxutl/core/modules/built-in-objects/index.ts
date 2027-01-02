import box from "./box/properties";
import buffer from "./buffer/properties";
import capsule from "./capsule/properties";
import circle from "./circle/properties";
import cone from "./cone/properties";
import cylinder from "./cylinder/properties";
import dodecahedron from "./dodecahedron/properties";
import edges from "./edges/properties";
import extrude from "./extrude/properties";
import icosahedron from "./icosahedron/properties";
import instancedBuffer from "./instanced-buffer/properties";
import lathe from "./lathe/properties";
import octahedron from "./octahedron/properties";
import plane from "./plane/properties";
import polyhedron from "./polyhedron/properties";
import ring from "./ring/properties";
import shape from "./shape/properties";
import sphere from "./sphere/properties";
import tetrahedron from "./tetrahedron/properties";
import torus from "./torus/properties";
import torusKnot from "./torus-knot/properties";
import tube from "./tube/properties";
import wireframe from "./wireframe/properties";
import text from "./text/properties";
import text2d from "./text2d/properties";

export const BUILT_IN_OBJECT_PROPERTIES = {
  box,
  buffer,
  capsule,
  circle,
  cone,
  cylinder,
  dodecahedron,
  edges,
  extrude,
  icosahedron,
  instancedBuffer,
  lathe,
  octahedron,
  plane,
  polyhedron,
  ring,
  shape,
  sphere,
  tetrahedron,
  torus,
  torusKnot,
  tube,
  wireframe,
  text,
  text2d,
} as const;
