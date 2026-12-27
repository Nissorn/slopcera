# Custom Scene Module Contract (`"type": "custom"`)

Load this reference only when authoring a custom hero scene (`~20%` of beats). Keep the other `~80%` on the 15 declarative JSON archetypes.

## File Layout & Storyboard Entry

Place one flat ES module per scene under `episodes/<slug>/scenes/<name>.js`:

```json
{
  "s": 5,
  "e": 10,
  "theme": "clean-whiteboard",
  "type": "custom",
  "module": "scenes/vector_field.js",
  "transition": "crossdissolve",
  "title": "Gradient Descent บนสนามเวกเตอร์",
  "sub": "ไหลตามความชันลบสู่จุดต่ำสุด",
  "steps": [5.8, 7.8]
}
```

During rendering and layout checks, the local HTTP server mounts:
- Engine modules at root: `/primitives.js`, `/probe.js`, `/mathtype.js`, `/archetypes.js`, `/technical.js`
- Episode files at `/episode/...` (including `scenes/<name>.js`)
- Optional Three.js directory (`THREE_DIR` env var) at `/vendor/three/*`

Always import engine helpers via **root-relative** URLs (not relative `../../../` paths):

```js
import {
  W, FONT, MONO, clamp01, lerp, spring, easeOutCubic,
  roundRectPath, drawRoundedCard, drawFitText, drawGlowDot,
  probeObstacle, isLightPalette,
} from '/primitives.js';
```

## Module Contract

```js
// Optional one-time async setup (called once before first render).
export async function init(env) {
  // env = { W, H, getGLCanvas, storyboard }
}

// Required synchronous pure frame function.
export function render(ctx, scene, localT, sceneDur, palette, env = {}) {
  // localT: seconds since scene.s (0 <= localT <= sceneDur)
  // env.subtitleSafeY: 955 when subtitles are enabled, else 1080
}
```

- **Pure & deterministic:** no `requestAnimationFrame`, no `Date.now()`, no `Math.random()` without a fixed seed, and no frame-to-frame mutable state. Chunks render out of order across parallel workers.
- **Precompute simulations:** integrate physics/ODE/GD trajectories from `t = 0` once and cache results in a `WeakMap` keyed by `scene`.

```js
const cache = new WeakMap();
function getTrajectory(scene) {
  if (cache.has(scene)) return cache.get(scene);
  const pts = []; // integrate deterministically from step 0
  cache.set(scene, pts);
  return pts;
}
```

## Performance & Layout Rules

- **Frame budget:** target `< 15 ms/frame`. Frames over `40 ms` fail `validate.mjs --layout-check`.
- **Forbidden hot-path APIs:** zero `ctx.shadowBlur`, zero `getImageData` on `ctx.canvas`. Use crisp flat offset fills (`drawRoundedCard`) and layered alpha circles (`drawGlowDot`).
- **Subtitle safe zone:** keep all content strictly above `const BOT = Math.min(925, (env.subtitleSafeY || 1080) - 25);`.
- **Text fitting:** use `drawFitText(ctx, text, x, y, maxWidth, { weight, size, minSize, family, align, baseline, color })` so Thai labels never overflow their cards or clip at 1:1.
- **Collision probing:** register dense diagram/plot interiors with `probeObstacle(ctx, x, y, w, h, 'tag')` **strictly around the visual plot area** with no floating text inside that box (prevents both real collisions and false positives).

## Optional 2.5D / 3D WebGL / Three.js Blit Recipe

Set `THREE_DIR=/path/to/three` when running `render.mjs` or `validate.mjs`, then import from `/vendor/three/...`:

```js
import * as THREE from '/vendor/three/build/three.module.js';

const glState = new WeakMap();

export async function init(env) {
  // Optional one-time async preload; leave omitted if lazy-initializing per scene.
}

export function render(ctx, scene, localT, sceneDur, palette, env = {}) {
  const x = 96, y = 168, w = 1160, h = 720;
  let s = glState.get(scene);
  if (!s) {
    const glCanvas = env.getGLCanvas(w, h);
    const renderer = new THREE.WebGLRenderer({ canvas: glCanvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(w, h, false);
    const threeScene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, w / h, 0.1, 100);
    camera.position.set(0, 1.8, 5);
    // add meshes & lights...
    s = { glCanvas, renderer, threeScene, camera };
    glState.set(scene, s);
  }
  s.camera.position.x = Math.sin(localT * 0.6) * 1.4;
  s.camera.lookAt(0, 0, 0);
  s.renderer.render(s.threeScene, s.camera);

  // 1) Blit WebGL output onto the 2D stage canvas
  ctx.drawImage(s.glCanvas, x, y, w, h);
  probeObstacle(ctx, x, y, w, h, 'webgl-3d');
  // 2) Draw crisp Thai labels & math overlays on #c afterward (never in WebGL textures)
  drawFitText(ctx, scene.title, x, 112, 1600, { size: 42, color: palette.ink });
}
```

## Avoid → Prefer

| Avoid | Prefer |
|---|---|
| `import ... from '../../../.agents/.../primitives.js'` | `import ... from '/primitives.js'` |
| `requestAnimationFrame` or `let frameCount++` | Pure `render(ctx, scene, localT, ...)` + `WeakMap` cache |
| `ctx.shadowBlur` / `getImageData` | Offset alpha fill (`drawRoundedCard`) / layered circles (`drawGlowDot`) |
| Baking Thai text into WebGL textures | Blit WebGL first, draw Thai/math overlays via `drawFitText` on `#c` |
| Wrapping an entire card + title in `probeObstacle` | Wrap only the plotted vector/diagram interior (no text inside) |
| Filling the canvas edge-to-edge | Leave generous focal air around one clear active element |
| Unbounded `scene.steps` checks | Read relative offsets: `(scene.steps?.[i] ?? fallback) - scene.s` |
