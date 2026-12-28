// The 3D board's lazy chunk. This module must only ever be imported through
// `$scene3d` (see boot/globalComponents.js), so that three.js is fetched only
// when the 3D view is used.
export { REVISION as THREE_REVISION } from "three";
export * as dimensions from "./dimensions";
export * as geometry from "./geometry";
export * as labels from "./labels";
export * as layout from "./layout";
export * as camera from "./camera";
export * as lights from "./lights";
export * as looks from "./looks";
export * as theme from "./theme";
export * as marks from "./marks";
// ANALYSIS-3D: the rules shared with the 2D overlay, here for the specs
export * as suggestions from "../utils/suggestions";
export * as suggestionShapes from "./suggestionShapes";
export * as motion from "./motion";
export * as outline from "./outline";
export * as pick from "./pick";
export * as slowMotion from "./slowMotion";
export * as stacking from "./stacking";
export * as textures from "./textures";
export { createScene } from "./scene";
export { default as BoardScene } from "../components/board/BoardScene.vue";
