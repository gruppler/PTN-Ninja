// three.js: the scene, which owns the renderer, the scene graph and when a
// frame is drawn. There is no frame loop: a frame is drawn only when a setter
// or `invalidate` asks for one, or by `render`. The shadow maps are redrawn
// only when a piece, the layout or the theme changes.
//
// With a front canvas (`setFront`), each frame is drawn twice: first only the
// pieces and what lies on them, on a transparent clear, copied to the front
// canvas, which lies above the DOM over the board; then the whole scene.
// The surfaces still write depth in the first pass, so they hide what they
// would hide, and the contact shades on the board, which multiply the colour
// beneath them, leave the transparent clear as it is.
import {
  Color,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  NoToneMapping,
  OrthographicCamera,
  PMREMGenerator,
  PerspectiveCamera,
  Quaternion,
  Scene,
  Vector3,
  VSMShadowMap,
  WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { createContactShade } from "./contact";
import { COUNT_LIFT, createCounts } from "./counts";
import {
  FLAT_SIZE,
  FLAT_THICKNESS,
  FRAME_DEPTH,
  INSET_LIFT,
  LIP,
  PIECE_HEIGHT,
} from "./dimensions";
import {
  capGeometry,
  flatGeometry,
  flatPlane,
  frameGeometry,
  insetGeometry,
} from "./geometry";
import { createLabels } from "./labels";
import { contactShades } from "./layout";
import { createLights, disposeLights, updateLights } from "./lights";
import { pieceMaterial, setPieceColors, surfaceMaterial } from "./materials";

const TABLE_SIZE = 400;
const KINDS = ["flat", "wall", "cap"];
const PLACEHOLDER = "#808080";
// A flat and a wall are the same piece, lying or standing: both have the
// player's flat color on their broad faces and the wall color on their edges
// (so from above a flat shows the flat color and a wall its edge in the wall
// color, as the 2D board draws them). A capstone is the wall color all over.

export function createScene(
  canvas,
  {
    pixelRatio = Math.min(window.devicePixelRatio, 1.5),
    shadowSize = 1024,
    rig = "soft",
    onContextLost,
    onContextRestored,
  } = {}
) {
  // With alpha, for the front pass's transparent clear; the whole frame clears
  // opaque and stays so
  const context = canvas.getContext("webgl2", {
    antialias: true,
    alpha: true,
    powerPreference: "high-performance",
  });
  if (!context) {
    return null;
  }

  const renderer = new WebGLRenderer({
    canvas,
    context,
    antialias: true,
    alpha: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(pixelRatio);
  renderer.toneMapping = NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = VSMShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const scene = new Scene();
  scene.environmentIntensity = 0.3;
  let environment = null;
  const makeEnvironment = () => {
    if (environment) {
      environment.dispose();
    }
    const generator = new PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    environment = generator.fromScene(room, 0.04);
    scene.environment = environment.texture;
    room.dispose();
    generator.dispose();
  };
  makeEnvironment();

  const perspectiveCamera = new PerspectiveCamera(30, 1, 0.5, 200);
  const orthographicCamera = new OrthographicCamera(-1, 1, 1, -1, 1, 400);
  let camera = perspectiveCamera;

  // Surfaces
  const tableMaterial = surfaceMaterial(PLACEHOLDER, 0.9);
  const frameMaterial = surfaceMaterial(PLACEHOLDER, 0.6);
  const panelMaterial = surfaceMaterial(PLACEHOLDER, 0.8);
  // The squares take their colors from instance colors: the ground from
  // `grounds`, and the board style's shape on it from `squares`
  const boardMaterial = surfaceMaterial("#ffffff", 0.8);
  const insetMaterial = surfaceMaterial("#ffffff", 0.8);
  // What the front pass draws in depth only
  const surfaces = [
    tableMaterial,
    frameMaterial,
    panelMaterial,
    boardMaterial,
    insetMaterial,
  ];
  const clearColor = new Color(PLACEHOLDER);

  const table = new Mesh(flatPlane(TABLE_SIZE, TABLE_SIZE), tableMaterial);
  table.position.y = LIP - FRAME_DEPTH;
  table.receiveShadow = true;
  scene.add(table);

  let frame = null;
  let panel = null;
  let lights = null;
  let board = null;
  // The board style's shapes, one per square, or null for a blank style
  let insets = null;
  let squareShape = null;
  let squareList = [];
  let squareColors = [PLACEHOLDER, PLACEHOLDER];
  let groundColors = [PLACEHOLDER, PLACEHOLDER];
  let layout = null;

  // The pieces as last given, sorted by id
  let placed = [];
  // The stack counts as last given, and where each piece's top face is
  let countList = [];
  let tops = new Map();
  // Pieces: one instanced mesh per player and kind
  const flat = flatGeometry();
  const cap = capGeometry();
  const materials = {};
  const meshes = {};
  [1, 2].forEach((color) => {
    KINDS.forEach((kind) => {
      materials[color + kind] = pieceMaterial({
        color: PLACEHOLDER,
        rim: PLACEHOLDER,
        rimWidth: 0,
        shape: kind === "cap" ? "cylinder" : "box",
      });
    });
  });

  // The front canvas and its 2D context, or null
  let front = null;
  let frontContext = null;

  // Frames
  let pending = null;
  let paused = false;
  let lost = false;
  let disposed = false;
  let shadowsDirty = true;
  const counts = {
    frames: 0,
    shadowFrames: 0,
    calls: 0,
    triangles: 0,
    layouts: 0,
    lampsBuilt: 0,
    // The pieces in the last frame drawn
    pieces: 0,
    // The contact shades in the last frame drawn
    contacts: 0,
    // The stack counts in the last frame drawn
    counts: 0,
    // The frames drawn with a front pass
    frontFrames: 0,
    // The draw calls of the last front pass, 0 without one
    frontCalls: 0,
  };

  const clearFront = () => {
    if (frontContext) {
      frontContext.clearRect(0, 0, front.width, front.height);
    }
  };

  // The front canvas has the drawing buffer's size
  const sizeFront = () => {
    if (!front) {
      return;
    }
    if (front.width !== canvas.width || front.height !== canvas.height) {
      front.width = canvas.width;
      front.height = canvas.height;
    }
  };

  // Only the pieces and what lies on them, copied to the front canvas
  const drawFront = () => {
    renderer.setClearColor(clearColor, 0);
    surfaces.forEach((material) => (material.colorWrite = false));
    labelGroup.visible = false;
    try {
      renderer.render(scene, camera);
      counts.frontCalls = renderer.info.render.calls;
    } finally {
      // Whatever happens, the whole frame keeps its board
      surfaces.forEach((material) => (material.colorWrite = true));
      labelGroup.visible = true;
      renderer.setClearColor(clearColor, 1);
    }
    frontContext.globalCompositeOperation = "copy";
    frontContext.drawImage(canvas, 0, 0);
    counts.frontFrames++;
  };

  const draw = () => {
    if (lost || disposed) {
      return;
    }
    if (shadowsDirty) {
      renderer.shadowMap.needsUpdate = true;
      shadowsDirty = false;
      counts.shadowFrames++;
    }
    // The first render updates the shadow maps, if they need it
    if (frontContext) {
      drawFront();
    } else {
      counts.frontCalls = 0;
    }
    renderer.render(scene, camera);
    counts.frames++;
    counts.pieces = Object.values(meshes).reduce(
      (sum, mesh) => sum + (mesh.visible ? mesh.count : 0),
      0
    );
    counts.contacts = contact.count();
    counts.counts = stackCounts.count();
    counts.calls = renderer.info.render.calls;
    counts.triangles = renderer.info.render.triangles;
  };

  const cancel = () => {
    if (pending !== null) {
      cancelAnimationFrame(pending);
      pending = null;
    }
  };

  const invalidate = () => {
    if (paused || disposed || pending !== null) {
      return;
    }
    pending = requestAnimationFrame(() => {
      pending = null;
      draw();
    });
  };

  const render = () => {
    cancel();
    draw();
  };

  // Context loss
  const contextLost = (event) => {
    if (disposed) {
      return;
    }
    event.preventDefault();
    lost = true;
    cancel();
    clearFront();
    if (onContextLost) {
      onContextLost();
    }
  };
  const contextRestored = () => {
    if (disposed) {
      return;
    }
    lost = false;
    makeEnvironment();
    shadowsDirty = true;
    if (onContextRestored) {
      onContextRestored();
    }
    invalidate();
  };
  canvas.addEventListener("webglcontextlost", contextLost);
  canvas.addEventListener("webglcontextrestored", contextRestored);

  // The coordinates on the frame, which the front pass hides
  const labelGroup = new Group();
  scene.add(labelGroup);
  const labels = createLabels(labelGroup, invalidate);
  const contact = createContactShade(scene);
  const stackCounts = createCounts(scene, invalidate);

  const removeMesh = (mesh) => {
    if (mesh) {
      scene.remove(mesh);
      mesh.geometry.dispose();
    }
    return null;
  };

  const tint = new Color();
  const colorLayer = (mesh, colors) => {
    if (!mesh) {
      return;
    }
    squareList.forEach((square, i) => {
      mesh.setColorAt(i, tint.set(colors[square.dark ? 1 : 0]));
    });
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
  };
  const colorSquares = () => {
    colorLayer(board, groundColors);
    colorLayer(insets, squareColors);
  };

  const removeInsets = () => {
    if (insets) {
      scene.remove(insets);
      insets.dispose();
      insets.geometry.dispose();
    }
    return null;
  };

  const matrix = new Matrix4();
  const position = new Vector3();
  const quaternion = new Quaternion();
  const turn = new Quaternion();
  const one = new Vector3(1, 1, 1);
  const Y = new Vector3(0, 1, 0);
  const Z = new Vector3(0, 0, 1);
  const onEdge = new Quaternion().setFromAxisAngle(Z, Math.PI / 2);

  // Lays the board style's shapes on squareList, one above each square's
  // ground, making their mesh anew when the number of squares changes; with a
  // blank style there are none
  const placeInsets = () => {
    if (!squareShape || !squareList.length) {
      insets = removeInsets();
      return;
    }
    if (!insets || insets.instanceMatrix.count !== squareList.length) {
      insets = removeInsets();
      insets = new InstancedMesh(
        insetGeometry(squareShape),
        insetMaterial,
        squareList.length
      );
      insets.frustumCulled = false;
      insets.receiveShadow = true;
      scene.add(insets);
    }
    squareList.forEach((square, i) => {
      position.set(square.x, INSET_LIFT, square.z);
      insets.setMatrixAt(i, matrix.makeTranslation(position));
    });
    insets.instanceMatrix.needsUpdate = true;
  };

  const pieceMatrix = ({ kind, x, y, z, yaw }) => {
    quaternion.setFromAxisAngle(Y, yaw || 0);
    if (kind === "flat") {
      position.set(x, y + FLAT_THICKNESS / 2, z);
    } else if (kind === "wall") {
      position.set(x, y + FLAT_SIZE / 2, z);
      quaternion.multiply(turn.copy(onEdge));
    } else {
      position.set(x, y, z);
    }
    return matrix.compose(position, quaternion, one);
  };

  return {
    // Sizes the drawing buffer for a canvas of this CSS size, but leaves the
    // canvas's style alone: its owner sizes it. readPixel takes CSS px, so it
    // relies on the canvas really being this size.
    setSize(width, height) {
      if (disposed) {
        return;
      }
      renderer.setSize(width, height, false);
      sizeFront();
      invalidate();
    },

    setLayout(next) {
      if (disposed) {
        return;
      }
      if (!next) {
        return;
      }
      layout = next;
      counts.layouts++;
      frame = removeMesh(frame);
      frame = new Mesh(frameGeometry(layout), frameMaterial);
      frame.castShadow = true;
      frame.receiveShadow = true;
      scene.add(frame);

      panel = removeMesh(panel);
      if (layout.panel) {
        const { x0, z0, x1, z1 } = layout.panel;
        panel = new Mesh(flatPlane(x1 - x0, z1 - z0), panelMaterial);
        panel.position.set((x0 + x1) / 2, 0, (z0 + z1) / 2);
        panel.receiveShadow = true;
        scene.add(panel);
      }

      table.position.x = layout.center.x;
      table.position.z = layout.center.z;

      // The lamps and their shadow maps are made once, then only moved
      if (lights) {
        updateLights(lights, layout);
      } else {
        lights = createLights(layout, { rig, shadowSize });
        counts.lampsBuilt++;
        scene.add(lights);
      }

      // The coordinates wait for setLabels: the list they have was made for
      // the last layout
      shadowsDirty = true;
      invalidate();
    },

    // The coordinates on the frame: `list` from layout.frameLabels (or []) for
    // the layout last given, `font` a CSS font-family, `em` in squares. A new
    // layout leaves them for this to draw, with a list made for it. They cast
    // no shadow, so the shadow maps are left alone.
    setLabels(list, { color, font, em }) {
      if (disposed) {
        return;
      }
      labels.set(layout, list || [], { color, font, em });
    },

    // The stack counts that lie on their stacks: `list` is [{ pieceId, text,
    // dark }]; `font` a CSS font-family; `light` and `dark` the text on a
    // dark piece and on a light one; `size` the text's height in squares.
    // They cast no shadow, so the shadow maps are left alone, and nothing is
    // drawn if nothing changed.
    setCounts(list, style) {
      if (disposed) {
        return;
      }
      countList = (list || []).map(({ pieceId, text, dark }) => ({
        pieceId,
        text,
        dark,
      }));
      const { font, light, dark, size } = style;
      stackCounts.set(countList, { font, light, dark, size });
    },

    setTheme(theme) {
      if (disposed) {
        return;
      }
      clearColor.set(theme.table);
      renderer.setClearColor(clearColor, 1);
      tableMaterial.color.set(theme.table);
      frameMaterial.color.set(theme.frame);
      panelMaterial.color.set(theme.panel);
      [1, 2].forEach((color) => {
        const colors = theme.pieces[color];
        KINDS.forEach((kind) => {
          const flats = { color: colors.flat, rim: colors.flatRim };
          const walls = { color: colors.special, rim: colors.specialRim };
          const [faces, edges] =
            kind === "cap" ? [walls, walls] : [flats, walls];
          setPieceColors(materials[color + kind], {
            color: faces.color,
            rim: faces.rim,
            edge: edges.color,
            edgeRim: edges.rim,
            rimWidth: theme.rimWidth,
          });
        });
      });
      squareColors = theme.squares;
      groundColors = theme.grounds;
      const shape = theme.squareShape;
      if (
        !shape ||
        !squareShape ||
        shape.inset !== squareShape.inset ||
        shape.radius !== squareShape.radius
      ) {
        insets = removeInsets();
      }
      squareShape = shape ? { ...shape } : null;
      placeInsets();
      colorSquares();
      shadowsDirty = true;
      invalidate();
    },

    setSquares(squares) {
      if (disposed) {
        return;
      }
      if (!board || board.instanceMatrix.count !== squares.length) {
        if (board) {
          scene.remove(board);
          board.dispose();
          board.geometry.dispose();
        }
        board = new InstancedMesh(
          flatPlane(1, 1),
          boardMaterial,
          squares.length
        );
        board.frustumCulled = false;
        board.receiveShadow = true;
        scene.add(board);
      }
      squareList = squares;
      squares.forEach((square, i) => {
        position.set(square.x, 0, square.z);
        board.setMatrixAt(i, matrix.makeTranslation(position));
      });
      board.instanceMatrix.needsUpdate = true;
      placeInsets();
      colorSquares();
      invalidate();
    },

    setPieces(pieces, pieceCounts) {
      if (disposed) {
        return;
      }
      const groups = {};
      pieces.forEach((piece) => {
        const key = piece.color + piece.kind;
        (groups[key] = groups[key] || []).push(piece);
      });
      Object.keys(materials).forEach((key) => {
        const color = Number(key[0]);
        const kind = key.slice(1);
        const list = groups[key] || [];
        const counts = (pieceCounts && pieceCounts[color]) || {};
        const capacity = Math.max(
          (kind === "cap" ? counts.cap : counts.flat) || 0,
          list.length
        );
        let mesh = meshes[key];
        if (!mesh || mesh.userData.capacity !== capacity) {
          if (mesh) {
            scene.remove(mesh);
            mesh.dispose();
          }
          mesh = new InstancedMesh(
            kind === "cap" ? cap : flat,
            materials[key],
            capacity
          );
          mesh.userData.capacity = capacity;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.frustumCulled = false;
          meshes[key] = mesh;
          scene.add(mesh);
        }
        list.forEach((piece, i) => mesh.setMatrixAt(i, pieceMatrix(piece)));
        mesh.count = list.length;
        mesh.visible = list.length > 0;
        mesh.instanceMatrix.needsUpdate = true;
      });
      contact.set(contactShades(pieces));
      tops = new Map(
        pieces.map(({ id, kind, x, y, z }) => [
          id,
          { x, top: y + PIECE_HEIGHT[kind], z, scale: 1 },
        ])
      );
      stackCounts.place(tops);
      placed = pieces
        .map((piece) => ({ ...piece }))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      shadowsDirty = true;
      invalidate();
    },

    setCamera(view) {
      if (disposed) {
        return;
      }
      if (view.orthographic) {
        const h = view.halfHeight;
        const w = h * view.aspect;
        Object.assign(orthographicCamera, {
          left: -w,
          right: w,
          top: h,
          bottom: -h,
        });
        camera = orthographicCamera;
      } else {
        perspectiveCamera.fov = view.fov;
        perspectiveCamera.aspect = view.aspect;
        camera = perspectiveCamera;
      }
      camera.near = view.near;
      camera.far = view.far;
      camera.position.fromArray(view.position);
      camera.quaternion.fromArray(view.quaternion);
      camera.updateProjectionMatrix();
      invalidate();
    },

    setPaused(value) {
      if (disposed) {
        return;
      }
      paused = Boolean(value);
      if (paused) {
        cancel();
        clearFront();
      } else {
        invalidate();
      }
    },

    // A 2D canvas above the DOM over the board, for the pieces to be drawn
    // on too, or null for none. The scene sizes its drawing buffer; its CSS
    // size is its owner's.
    setFront(canvas2d) {
      if (disposed) {
        return;
      }
      if (canvas2d === front) {
        return;
      }
      clearFront();
      front = canvas2d || null;
      frontContext = front ? front.getContext("2d") : null;
      sizeFront();
      invalidate();
    },

    invalidate,
    render,

    // The pieces as drawn now, sorted by id: every field each placement was
    // given, and its scale; the number of contact shades; and the stack
    // counts on the pieces, where each lies
    snapshot() {
      return {
        pieces: placed.map((piece) => ({ ...piece, scale: 1 })),
        contacts: contact.count(),
        counts: countList
          .filter(({ pieceId }) => tops.has(pieceId))
          .map(({ pieceId, text }) => {
            const { x, top, z } = tops.get(pieceId);
            return { pieceId, text, x, y: top + COUNT_LIFT, z };
          }),
      };
    },

    stats() {
      return {
        ...counts,
        labels: labels.count(),
        labelBuilds: labels.builds(),
        insets: insets ? insets.count : 0,
      };
    },

    // [r, g, b] at CSS px (x, y), drawn afresh; null while the context is lost
    readPixel(x, y) {
      if (disposed || lost) {
        return null;
      }
      render();
      const gl = renderer.getContext();
      const ratio = renderer.getPixelRatio();
      const pixel = new Uint8Array(4);
      renderer.setRenderTarget(null);
      gl.readPixels(
        Math.floor(x * ratio),
        gl.drawingBufferHeight - 1 - Math.floor(y * ratio),
        1,
        1,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        pixel
      );
      return [pixel[0], pixel[1], pixel[2]];
    },

    // Frees everything and cancels a pending frame. After this every setter
    // does nothing. The WebGL context lives as long as the canvas does, unless
    // `releaseContext` lets it go now, for a canvas that is going away.
    dispose({ releaseContext = false } = {}) {
      if (disposed) {
        return;
      }
      cancel();
      clearFront();
      front = null;
      frontContext = null;
      disposed = true;
      canvas.removeEventListener("webglcontextlost", contextLost);
      canvas.removeEventListener("webglcontextrestored", contextRestored);
      labels.dispose();
      contact.dispose();
      stackCounts.dispose();
      Object.values(meshes).forEach((mesh) => mesh.dispose());
      if (board) {
        board.dispose();
        board.geometry.dispose();
      }
      insets = removeInsets();
      [frame, panel, table].forEach((mesh) => mesh && mesh.geometry.dispose());
      if (lights) {
        disposeLights(lights);
      }
      flat.dispose();
      cap.dispose();
      [...Object.values(materials), ...surfaces].forEach((material) =>
        material.dispose()
      );
      if (environment) {
        environment.dispose();
      }
      renderer.dispose();
      // The listeners are gone, so the loss this causes reaches no one
      if (releaseContext) {
        renderer.forceContextLoss();
      }
    },
  };
}
