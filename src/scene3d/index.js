// The 3D board's lazy chunk. This module must only ever be imported through
// `$scene3d` (see boot/globalComponents.js), so that three.js is fetched only
// when the 3D view is used.
export { REVISION as THREE_REVISION } from "three";
export * as dimensions from "./dimensions";
export * as layout from "./layout";
export * as camera from "./camera";
export * as theme from "./theme";
export * as marks from "./marks";
export * as motion from "./motion";
export { createScene } from "./scene";
export { default as BoardScene } from "../components/board/BoardScene.vue";
export { default as SceneOverlay } from "../components/board/SceneOverlay.vue";
