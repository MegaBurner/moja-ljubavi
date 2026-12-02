import * as THREE from "./vendor/three.module.min.js";
import { GLTFLoader } from "./vendor/GLTFLoader.js";
import { OrbitControls } from "./vendor/OrbitControls.js";

// ---------------------------------------------------------------------------
// Configuration & Curated Botanical ASCII Palette
// ---------------------------------------------------------------------------
const FPS = 24;
const FRAME_LOOP_START = 165;
const FRAME_TOTAL = 204;
const MIN_ANIM_SEC = 1 / FPS;       // Blender frame 1 starts at 0.0417s
const LOOP_START_SEC = FRAME_LOOP_START / FPS; // 6.875s (fully bloomed!)
let maxClipSec = 8.4583;            // Updated dynamically from loaded GLB clips
let loopEndSec = 8.38;              // Strictly < maxClipSec (zero wrap-around!)
const BREATH_PERIOD_SEC = 3.6;      // Slow dreamy cosine breath cycle once bloomed

const COLS = 96;
const ROWS = 54;
const RAMP = " .,:;-~=+*ox#%W@";
const NUM_LEVELS = RAMP.length;

// 24-color hue-pure botanical palette (Rose 0..10, Emerald 11..17, Gold 18..23)
const PALETTE = [
  "#3d0c1f", "#5c1530", "#7c1f43", "#9c2c56", "#b93d6c",
  "#d45585", "#e6749f", "#f296b9", "#f9b7d0", "#fdd6e5", "#fff0f6",
  "#0f2915", "#194222", "#255e30", "#367d41", "#4e9e56", "#74bd76", "#a8dba6",
  "#7a4808", "#b06e10", "#de981f", "#f7bd38", "#ffdb70", "#fff3b8",
];

const MONO_PALETTE = [
  "#3d2a33", "#523845", "#694758", "#82596d", "#9b6d83",
  "#b4829a", "#cc98b1", "#dfaec6", "#efc4d8", "#f9dae9", "#fff2f8",
  "#3a3a3d", "#4f4f54", "#66666d", "#7d7d86", "#9898a3", "#b4b4c0", "#d4d4df",
  "#70624c", "#948163", "#b8a07a", "#d9be94", "#f0dbb4", "#fff4dc",
];

const MOTE_GLYPHS = [".", "·", "°", "*", "+"];
const MOTES = Array.from({ length: 22 }, (_, i) => ({
  x: ((i * 37.3 + 11) % 100) / 100,
  y: ((i * 53.7 + 7) % 100) / 100,
  vy: 0.012 + (i % 5) * 0.0045,
  vx: ((i % 7) - 3) * 0.003,
  phase: i * 1.4,
  glyph: MOTE_GLYPHS[i % MOTE_GLYPHS.length],
  warm: i % 3 === 0,
}));

function smootherstep(e0, e1, x) {
  if (e1 <= e0) return x >= e1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

// ---------------------------------------------------------------------------
// DOM References
// ---------------------------------------------------------------------------
const stageWrap = document.getElementById("stageWrap");
const glCanvas = document.getElementById("glCanvas");
const asciiCanvas = document.getElementById("asciiCanvas");
const asciiCtx = asciiCanvas.getContext("2d", { alpha: true });
const topTitle = document.getElementById("topTitle");
const dedication = document.getElementById("dedication");
const loadingPill = document.getElementById("loadingPill");
const orbitHint = document.getElementById("orbitHint");
const replayBtn = document.getElementById("replayBtn");
const viewBtn = document.getElementById("viewBtn");
const viewLabel = document.getElementById("viewLabel");
const monoBtn = document.getElementById("monoBtn");
const monoLabel = document.getElementById("monoLabel");

// Optional URL params for testing/direct mode (?mode=3d&frame=175)
const params = new URLSearchParams(window.location.search);
const initialModeParam = params.get("mode");
const forcedFrameParam = params.get("frame");
const forcedFrame = forcedFrameParam !== null ? Math.max(0, Math.min(FRAME_TOTAL - 1, parseInt(forcedFrameParam, 10) || 0)) : null;

// App State
let viewMode = initialModeParam === "3d" ? "3d" : "ascii"; // "ascii" (default) | "3d"
let colorMode = true; // true = botanical color ASCII, false = soft monochrome ASCII
let userTookControl = false;
let hintShown = false;
let dedicationShown = false;
let startTimeMs = null;
let modelReady = false;

// ---------------------------------------------------------------------------
// Three.js Scene, Lighting, Controls & Offscreen ASCII Target
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({
  canvas: glCanvas,
  antialias: true,
  alpha: true,
  powerPreference: "high-performance",
});
renderer.setClearColor(0x000000, 0);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.18;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(39, 1, 0.1, 60);
camera.position.set(-0.75, 0.9, 3.2);

// OrbitControls attached to stageWrap so dragging works identically in BOTH ASCII and 3D!
const controls = new OrbitControls(camera, stageWrap);
controls.enableDamping = true;
controls.dampingFactor = 0.065;
controls.enablePan = false;
controls.minDistance = 1.6;
controls.maxDistance = 7.5;
controls.maxPolarAngle = Math.PI * 0.88;
controls.minPolarAngle = 0.08;
controls.target.set(0, 0.75, 0);

controls.addEventListener("start", () => {
  userTookControl = true;
  orbitHint.classList.remove("visible");
});

// Botanical Studio Lighting (velvety smooth for BOTH lush 3D & crisp real-time ASCII!)
const hemi = new THREE.HemisphereLight(0xfff2f7, 0x3b1224, 1.05);
scene.add(hemi);

const keyLight = new THREE.DirectionalLight(0xfff4f8, 1.85);
keyLight.position.set(-2.6, 5.6, 3.6);
scene.add(keyLight);

// Soft front-camera blush fill so outward-curling lower petals stay velvety rose (no harsh dark undersides!)
const frontFill = new THREE.DirectionalLight(0xffdce9, 1.05);
frontFill.position.set(0.4, 1.4, 4.8);
scene.add(frontFill);

const rimLight = new THREE.DirectionalLight(0xffd4e5, 1.55);
rimLight.position.set(2.6, 5.0, -3.4);
scene.add(rimLight);

const sideFill = new THREE.DirectionalLight(0xffbfd6, 0.62);
sideFill.position.set(3.6, 2.8, 2.2);
scene.add(sideFill);

const leafLight = new THREE.DirectionalLight(0xd8ffe0, 0.95);
leafLight.position.set(-2.2, 1.4, 2.8);
scene.add(leafLight);

// Tight warm golden heart light localized right inside the golden stamens!
const heartGlow = new THREE.PointLight(0xffc038, 0.0, 1.35, 2.0);
heartGlow.position.set(0, 2.95, 0.05);
scene.add(heartGlow);

// Soft circular glowing stardust sprite texture (no square pixels!)
function makeSoftGlowTexture() {
  const c = document.createElement("canvas");
  c.width = 32;
  c.height = 32;
  const g = c.getContext("2d");
  const rg = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  rg.addColorStop(0, "rgba(255,255,255,1)");
  rg.addColorStop(0.35, "rgba(255,240,248,0.65)");
  rg.addColorStop(1, "rgba(255,240,248,0)");
  g.fillStyle = rg;
  g.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(c);
  return tex;
}

// Subtle 3D floating golden/blush stardust particles visible in 3D mode!
const particleCount = 64;
const pPos = new Float32Array(particleCount * 3);
const pCol = new Float32Array(particleCount * 3);
const cRose = new THREE.Color(0xf9b7d0);
const cGold = new THREE.Color(0xffdb70);
for (let i = 0; i < particleCount; i++) {
  const ang = i * 2.39996;
  const r = 1.45 + (i % 9) * 0.28;
  pPos[i * 3] = Math.cos(ang) * r;
  pPos[i * 3 + 1] = -0.1 + ((i * 0.43) % 4.5);
  pPos[i * 3 + 2] = Math.sin(ang) * r;
  const col = i % 3 === 0 ? cGold : cRose;
  pCol[i * 3] = col.r;
  pCol[i * 3 + 1] = col.g;
  pCol[i * 3 + 2] = col.b;
}
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
pGeo.setAttribute("color", new THREE.BufferAttribute(pCol, 3));
const pMat = new THREE.PointsMaterial({
  size: 0.085,
  map: makeSoftGlowTexture(),
  vertexColors: true,
  transparent: true,
  opacity: 0.55,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
});
const starField = new THREE.Points(pGeo, pMat);
scene.add(starField);

// Offscreen 96x54 render target for real-time 3D-to-ASCII conversion!
const asciiRT = new THREE.WebGLRenderTarget(COLS, ROWS, {
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  format: THREE.RGBAFormat,
  type: THREE.UnsignedByteType,
  depthBuffer: true,
});
const pixelBuf = new Uint8Array(COLS * ROWS * 4);
const lumGrid = new Float32Array(COLS * ROWS);

// Separate square camera cloned from main camera for clean 1:1 ASCII sampling!
const asciiCam = new THREE.PerspectiveCamera(39, 1.0, 0.1, 60);

// ---------------------------------------------------------------------------
// Load Animated Blender 5.2 Peony GLB
// ---------------------------------------------------------------------------
let mixer = null;
let peonyRoot = null;
let peonyHeadNode = null;
const headWorldPos = new THREE.Vector3(0, 2.7, 0);

const loader = new GLTFLoader();
loader.load(
  "./peony.glb",
  (gltf) => {
    peonyRoot = gltf.scene;
    peonyRoot.traverse((obj) => {
      if (obj.isMesh && obj.material) {
        // Ensure vertex colors shine smoothly & petals have silky velvety shading
        obj.material.vertexColors = true;
        if (obj.name.startsWith("Petal_")) {
          obj.material.side = THREE.DoubleSide;
          obj.material.roughness = 0.58;
          obj.material.metalness = 0.0;
        } else if (obj.name.startsWith("Sepal_") || obj.name.startsWith("LeafSpray_")) {
          obj.material.side = THREE.DoubleSide;
          obj.material.roughness = 0.52;
        }
        obj.material.needsUpdate = true;
      }
      if (obj.name === "Peony_Head") {
        peonyHeadNode = obj;
      }
    });

    scene.add(peonyRoot);

    mixer = new THREE.AnimationMixer(peonyRoot);
    let maxDur = 0;
    for (const clip of gltf.animations) {
      if (clip.duration > maxDur) maxDur = clip.duration;
      const action = mixer.clipAction(clip);
      // LoopOnce + clampWhenFinished guarantees an action can NEVER wrap back to frame 0!
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      action.play();
    }
    if (maxDur > LOOP_START_SEC + 0.2) {
      maxClipSec = maxDur;
      loopEndSec = maxDur - 0.06; // generous safety margin below clip end
    }

    modelReady = true;
    loadingPill.classList.add("hidden");
    startTimeMs = null;

    if (forcedFrame !== null) {
      applyStaticForcedFrame(forcedFrame);
    }
  },
  undefined,
  (err) => {
    console.error("Failed to load peony.glb:", err);
    loadingPill.textContent = "Greška pri učitavanju";
  }
);

// ---------------------------------------------------------------------------
// Responsive Canvas Sizing (Mobile & Desktop Safe!)
// ---------------------------------------------------------------------------
let asciiCssW = 500;
let asciiCssH = 500;
let cellW = 5;
let cellH = 9;
let fontSize = 9;
let offsetX = 0;
let offsetY = 0;

function resizeAll() {
  const rect = stageWrap.getBoundingClientRect();
  const vpW = document.documentElement.clientWidth || window.innerWidth;
  const stageW = Math.max(200, Math.min(rect.width, vpW));
  const stageH = Math.max(200, rect.height);

  // 1. Full-stage WebGL 3D canvas
  const dpr3d = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr3d);
  renderer.setSize(stageW, stageH, false);
  camera.aspect = stageW / stageH;
  // Slightly widen FOV on narrow portrait phones so the full lush peony fits with breathing room!
  camera.fov = stageW < stageH ? Math.min(50, 39 * Math.sqrt(stageH / stageW) * 0.96) : 39;
  camera.updateProjectionMatrix();

  // 2. Crisp 1:1 Retina 2D ASCII overlay canvas
  const availW = Math.max(200, Math.min(rect.width, vpW - 14));
  const availH = Math.max(200, rect.height - 6);
  const side = Math.floor(Math.min(availW, availH, 740));

  asciiCssW = side;
  asciiCssH = side;
  const dpr2d = Math.min(window.devicePixelRatio || 1, 3);
  asciiCanvas.width = Math.round(asciiCssW * dpr2d);
  asciiCanvas.height = Math.round(asciiCssH * dpr2d);
  asciiCanvas.style.width = `${asciiCssW}px`;
  asciiCanvas.style.height = `${asciiCssH}px`;
  asciiCtx.setTransform(dpr2d, 0, 0, dpr2d, 0, 0);

  cellW = asciiCssW / COLS;
  cellH = asciiCssH / ROWS;
  fontSize = Math.max(5.5, Math.min(cellH * 1.04, cellW * 1.72));
  offsetX = cellW * 0.5;
  offsetY = cellH * 0.52;
}

// ---------------------------------------------------------------------------
// Cinematic Auto-Camera (matches Blender V3 framing in Three.js Y-up space!)
// ---------------------------------------------------------------------------
function updateCinematicCamera(frameFloat, elapsedSec = 0) {
  const f = frameFloat;
  let breathSin = 0;
  let breathCos = 1;
  if (elapsedSec > LOOP_START_SEC) {
    const phase = ((elapsedSec - LOOP_START_SEC) / BREATH_PERIOD_SEC) * Math.PI * 2;
    breathSin = Math.sin(phase);
    breathCos = Math.cos(phase);
  }

  const tGrow = smootherstep(1, 76, f);
  const tBloom = smootherstep(62, 165, f);
  const tBreath = smootherstep(150, 165, f);

  const azDeg = -14.0 + 18.0 * tBloom + 4.5 * breathSin * tBreath;
  const az = THREE.MathUtils.degToRad(azDeg);

  const horizDist = 3.25 + 1.35 * Math.sin(tGrow * Math.PI * 0.68) - 0.72 * tBloom + 0.06 * (breathCos - 1) * tBreath;
  const camY = 0.85 + 1.55 * tGrow + 2.95 * tBloom + 0.06 * breathSin * tBreath;

  const tgtY = 0.74 + 1.42 * tGrow + 0.56 * tBloom + 0.14 * Math.sin(tGrow * Math.PI);
  const tgtX = headWorldPos.x * 0.72;
  const tgtZ = headWorldPos.z * 0.5 + 0.14 * tBloom;

  camera.position.set(
    tgtX + Math.sin(az) * horizDist,
    camY,
    tgtZ + Math.cos(az) * horizDist
  );
  controls.target.set(tgtX, tgtY, tgtZ);
}

// Precomputed Linear -> Filmic sRGB LUT (0..255 -> 0..1) because WebGLRenderTarget stores linear RGB!
const SRGB_LUT = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const lin = i / 255.0;
  // Gentle exposure + sRGB gamma lift matching our screen ACESFilmic presentation!
  const exposed = 1.0 - Math.exp(-lin * 1.65);
  SRGB_LUT[i] = Math.min(1.0, Math.pow(exposed, 1.0 / 2.2));
}

// ---------------------------------------------------------------------------
// Real-Time WebGL -> Hue-Pure 24-Color Botanical ASCII Renderer!
// ---------------------------------------------------------------------------
function renderLiveAscii(frameFloat, elapsedSec) {
  // Sync square ASCII camera to the exact interactive 3D camera pose (so OrbitControls rotates ASCII!)
  asciiCam.position.copy(camera.position);
  asciiCam.quaternion.copy(camera.quaternion);
  asciiCam.fov = 39;
  asciiCam.aspect = 1.0;
  asciiCam.updateProjectionMatrix();

  // Temporarily hide 3D stardust points during ASCII render so ASCII uses its own crisp text motes
  starField.visible = false;
  renderer.setRenderTarget(asciiRT);
  renderer.clear();
  renderer.render(scene, asciiCam);
  renderer.readRenderTargetPixels(asciiRT, 0, 0, COLS, ROWS, pixelBuf);
  renderer.setRenderTarget(null);
  starField.visible = true;

  // Compute perceptual sRGB luminance grid (flip Y because WebGL origin is bottom-left!)
  for (let r = 0; r < ROWS; r++) {
    const srcRow = ROWS - 1 - r;
    const dstBase = r * COLS;
    const srcBase = srcRow * COLS * 4;
    for (let c = 0; c < COLS; c++) {
      const p = srcBase + c * 4;
      const a = pixelBuf[p + 3];
      if (a < 18) {
        lumGrid[dstBase + c] = 0;
      } else {
        const sr = SRGB_LUT[pixelBuf[p]];
        const sg = SRGB_LUT[pixelBuf[p + 1]];
        const sb = SRGB_LUT[pixelBuf[p + 2]];
        lumGrid[dstBase + c] = 0.299 * sr + 0.587 * sg + 0.114 * sb;
      }
    }
  }

  asciiCtx.clearRect(0, 0, asciiCssW, asciiCssH);

  // 1. Soft breathing rose aura behind the opening bloom
  const bloomProg = Math.max(0, Math.min(1, (frameFloat - 60) / 100));
  const pulse = 0.92 + 0.08 * Math.sin(elapsedSec * 1.5);
  const auraR = asciiCssW * (0.28 + 0.18 * bloomProg) * pulse;
  const auraY = asciiCssH * (0.64 - 0.18 * Math.min(1, frameFloat / 120));
  const grad = asciiCtx.createRadialGradient(asciiCssW * 0.5, auraY, 0, asciiCssW * 0.5, auraY, auraR);
  if (colorMode) {
    grad.addColorStop(0, `rgba(212, 85, 133, ${(0.13 * bloomProg).toFixed(3)})`);
    grad.addColorStop(0.55, `rgba(124, 31, 67, ${(0.06 * bloomProg).toFixed(3)})`);
    grad.addColorStop(1, "rgba(7, 4, 8, 0)");
  } else {
    grad.addColorStop(0, `rgba(249, 218, 233, ${(0.09 * bloomProg).toFixed(3)})`);
    grad.addColorStop(1, "rgba(7, 4, 8, 0)");
  }
  asciiCtx.fillStyle = grad;
  asciiCtx.fillRect(0, 0, asciiCssW, asciiCssH);

  // 2. Ambient floating ASCII light motes
  asciiCtx.textAlign = "center";
  asciiCtx.textBaseline = "middle";
  asciiCtx.font = `500 ${Math.max(8, fontSize * 0.95).toFixed(2)}px ui-monospace, "Cascadia Mono", Consolas, monospace`;

  const moteVis = Math.max(0.18, bloomProg);
  for (let i = 0; i < MOTES.length; i++) {
    const m = MOTES[i];
    const y = ((m.y - elapsedSec * m.vy) % 1 + 1) % 1;
    const x = ((m.x + Math.sin(elapsedSec * 0.65 + m.phase) * 0.025 + elapsedSec * m.vx) % 1 + 1) % 1;
    const twinkle = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(elapsedSec * 1.9 + m.phase * 2.1));
    const alpha = twinkle * 0.34 * moteVis;
    asciiCtx.fillStyle = colorMode
      ? (m.warm ? `rgba(255, 219, 112, ${alpha.toFixed(3)})` : `rgba(249, 183, 208, ${alpha.toFixed(3)})`)
      : `rgba(249, 218, 233, ${(alpha * 0.85).toFixed(3)})`;
    asciiCtx.fillText(m.glyph, x * asciiCssW, y * asciiCssH);
  }

  // 3. Draw Hue-Pure 24-Color Botanical ASCII Characters!
  const activePalette = colorMode ? PALETTE : MONO_PALETTE;
  asciiCtx.font = `600 ${fontSize.toFixed(2)}px ui-monospace, "Cascadia Mono", "SFMono-Regular", Menlo, Consolas, monospace`;

  let lastStyle = -1;
  for (let r = 0; r < ROWS; r++) {
    const py = r * cellH + offsetY;
    const srcRow = ROWS - 1 - r;
    const rowBase = r * COLS;
    const srcBase = srcRow * COLS * 4;

    for (let c = 0; c < COLS; c++) {
      const lum = lumGrid[rowBase + c];
      if (lum < 0.026) continue;

      const p = srcBase + c * 4;
      const rv = SRGB_LUT[pixelBuf[p]];
      const gv = SRGB_LUT[pixelBuf[p + 1]];
      const bv = SRGB_LUT[pixelBuf[p + 2]];
      const maxCh = Math.max(rv, gv, bv);
      if (maxCh < 0.055) continue;

      // Hue-pure botanical classification in sRGB (zero speckle artifacts!)
      const isGreen = gv > rv * 1.05 && gv > bv * 1.06;
      const isGold = !isGreen && rv > bv * 1.24 && gv > bv * 1.12 && gv > rv * 0.66;

      let colIdx;
      if (isGreen) {
        const gt = Math.max(0, Math.min(1, (lum - 0.06) / 0.68));
        colIdx = 11 + Math.round(gt * 6);
      } else if (isGold) {
        const yt = Math.max(0, Math.min(1, (lum - 0.16) / 0.78));
        colIdx = 18 + Math.round(yt * 5);
      } else {
        const rt = Math.max(0, Math.min(1, (lum - 0.08) / 0.84));
        colIdx = Math.round(rt * 10);
      }

      // Calibrated non-clipping luminance + crisp ruffled petal edge boost!
      const lumNorm = Math.max(0, Math.min(1, (lum - 0.05) / 0.90));
      const tone = isGreen
        ? Math.pow(lumNorm, 0.92) * 0.86
        : Math.pow(lumNorm, 1.32) * 0.92;

      const lumL = c > 0 ? lumGrid[rowBase + c - 1] : lum;
      const lumU = r > 0 ? lumGrid[rowBase - COLS + c] : lum;
      const gradMag = Math.abs(lum - lumL) + Math.abs(lum - lumU);
      const edge = Math.max(0, Math.min(0.28, gradMag - 0.05)) * 0.75;
      const toneFinal = Math.max(0, Math.min(1, tone + edge));

      const charIdx = Math.max(1, Math.min(NUM_LEVELS - 1, Math.round(1 + toneFinal * (NUM_LEVELS - 2))));
      if (colIdx !== lastStyle) {
        asciiCtx.fillStyle = activePalette[colIdx];
        lastStyle = colIdx;
      }
      asciiCtx.fillText(RAMP[charIdx], c * cellW + offsetX, py);
    }
  }
}

// ---------------------------------------------------------------------------
// Animation Sync & Main Loop
// ---------------------------------------------------------------------------
function evaluateSceneAtElapsed(elapsedSec) {
  if (!mixer) return 0;

  let animSec;
  if (elapsedSec < LOOP_START_SEC) {
    animSec = Math.max(MIN_ANIM_SEC, elapsedSec);
  } else {
    // Seamless cosine ping-pong strictly inside [LOOP_START_SEC, loopEndSec] (< maxClipSec):
    // zero loop seam jump and mathematically impossible to ever flash back to the small bud!
    const phase = ((elapsedSec - LOOP_START_SEC) / BREATH_PERIOD_SEC) * Math.PI * 2;
    const pingPong = 0.5 - 0.5 * Math.cos(phase);
    animSec = LOOP_START_SEC + pingPong * (loopEndSec - LOOP_START_SEC);
  }
  animSec = Math.min(maxClipSec - 0.02, Math.max(MIN_ANIM_SEC, animSec));
  const frameFloat = animSec * FPS;

  mixer.setTime(animSec);
  peonyRoot.updateMatrixWorld(true);

  if (peonyHeadNode) {
    peonyHeadNode.getWorldPosition(headWorldPos);
    heartGlow.position.set(headWorldPos.x, headWorldPos.y + 0.34, headWorldPos.z + 0.06);
  }

  // Ramp localized golden heart glow as inner petals reveal stamens
  const stT = smootherstep(110, 162, frameFloat);
  const pulse = 1.0 + 0.08 * Math.sin(elapsedSec * 2.2);
  heartGlow.intensity = 1.35 * stT * pulse;

  // Gentle stardust drift in 3D mode
  starField.rotation.y = elapsedSec * 0.06;
  pMat.opacity = 0.18 + 0.35 * smootherstep(50, 155, frameFloat);

  if (!userTookControl) {
    updateCinematicCamera(frameFloat, elapsedSec);
  }
  controls.update();

  return frameFloat;
}

function tick(nowMs) {
  requestAnimationFrame(tick);
  if (!modelReady || forcedFrame !== null) return;

  if (startTimeMs === null) {
    startTimeMs = nowMs;
  }
  const elapsedSec = (nowMs - startTimeMs) / 1000;
  const frameFloat = evaluateSceneAtElapsed(elapsedSec);

  if (viewMode === "3d") {
    renderer.render(scene, camera);
  } else {
    renderLiveAscii(frameFloat, elapsedSec);
  }

  // Reveal Serbian dedication as peony blossoms!
  if (!dedicationShown && frameFloat >= 92) {
    dedicationShown = true;
    dedication.classList.add("visible");
  }

  // Gently invite 3D orbiting once full bloom opens (if user hasn't dragged yet)
  if (!hintShown && !userTookControl && frameFloat >= 158) {
    hintShown = true;
    orbitHint.classList.add("visible");
  }
}

function applyStaticForcedFrame(fIdx) {
  resizeAll();
  topTitle.style.transition = "none";
  topTitle.classList.add("visible");
  if (fIdx >= 92) {
    dedication.style.transition = "none";
    dedication.classList.add("visible");
  }
  const sec = fIdx / FPS;
  const fFloat = evaluateSceneAtElapsed(sec);
  if (viewMode === "3d") {
    renderer.render(scene, camera);
  } else {
    renderLiveAscii(fFloat, sec);
  }
}

// ---------------------------------------------------------------------------
// UI Controls (100% Serbian)
// ---------------------------------------------------------------------------
function applyViewModeUI() {
  if (viewMode === "3d") {
    stageWrap.classList.add("mode-3d");
    viewLabel.textContent = "ASCII";
    monoBtn.classList.add("hidden-soft");
  } else {
    stageWrap.classList.remove("mode-3d");
    viewLabel.textContent = "3D";
    monoBtn.classList.remove("hidden-soft");
  }
}

function toggleViewMode() {
  viewMode = viewMode === "ascii" ? "3d" : "ascii";
  applyViewModeUI();
  if (modelReady) {
    const elapsedSec = startTimeMs !== null ? (performance.now() - startTimeMs) / 1000 : MIN_ANIM_SEC;
    const frameFloat = evaluateSceneAtElapsed(elapsedSec);
    if (viewMode === "3d") {
      renderer.render(scene, camera);
    } else {
      renderLiveAscii(frameFloat, elapsedSec);
    }
  }
}

function toggleMonoMode() {
  colorMode = !colorMode;
  monoLabel.textContent = colorMode ? "Mono" : "Boja";
}

function replay() {
  userTookControl = false;
  hintShown = false;
  dedicationShown = false;
  dedication.classList.remove("visible");
  orbitHint.classList.remove("visible");
  startTimeMs = performance.now();
}

window.addEventListener("resize", () => {
  resizeAll();
  if (forcedFrame !== null && modelReady) {
    applyStaticForcedFrame(forcedFrame);
  }
}, { passive: true });

replayBtn.addEventListener("click", replay);
viewBtn.addEventListener("click", toggleViewMode);
monoBtn.addEventListener("click", toggleMonoMode);

// Boot
applyViewModeUI();
resizeAll();
requestAnimationFrame(() => {
  topTitle.classList.add("visible");
  if (forcedFrame === null) {
    requestAnimationFrame(tick);
  }
});
