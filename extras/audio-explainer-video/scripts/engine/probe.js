// Layout probe: records every visible fillText box (device px) plus card containers while active,
// so validate.mjs --layout-check can flag Thai clipping, text-text overlap and card overflow.
// Zero cost when inactive (one null check per fillText). Never changes pixels.

let ACTIVE = null;

export function probeStart() {
  ACTIVE = { items: [], containers: [], obstacles: [], group: null, gid: 0 };
}

export function probeStop() {
  const r = ACTIVE;
  ACTIVE = null;
  return r || { items: [], containers: [], obstacles: [] };
}

export function probeActive() {
  return ACTIVE !== null;
}

// Treat every glyph drawn inside fn as one logical element (math formulas, code tokens on one line).
export function probeGroup(name, fn) {
  if (!ACTIVE) return fn();
  const prev = ACTIVE.group;
  ACTIVE.group = prev || `${name}#${++ACTIVE.gid}`;
  try { return fn(); } finally { ACTIVE.group = prev; }
}

function devRect(ctx, x, y, w, h) {
  const m = ctx.getTransform();
  const pts = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([px, py]) => [
    m.a * px + m.c * py + m.e,
    m.b * px + m.d * py + m.f,
  ]);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs); const y0 = Math.min(...ys);
  return { x: x0, y: y0, w: Math.max(...xs) - x0, h: Math.max(...ys) - y0, scale: Math.hypot(m.a, m.b) };
}

// Register a card / panel whose interior must contain the text centred inside it.
export function probeRect(ctx, x, y, w, h, tag = 'card') {
  if (!ACTIVE || ctx.globalAlpha < 0.35) return;
  const r = devRect(ctx, x, y, w, h);
  ACTIVE.containers.push({ ...r, tag });
}

// Register a diagram / visual obstacle that text should not overlap.
export function probeObstacle(ctx, x, y, w, h, tag = 'diagram') {
  if (!ACTIVE || ctx.globalAlpha < 0.35) return;
  const r = devRect(ctx, x, y, w, h);
  ACTIVE.obstacles.push({ ...r, tag });
}

export function installProbe(ctx) {
  if (ctx.__probeInstalled) return;
  ctx.__probeInstalled = true;
  const orig = ctx.fillText.bind(ctx);
  ctx.fillText = function fillTextProbed(text, x, y, maxWidth) {
    if (ACTIVE && text && String(text).trim() && ctx.globalAlpha > 0.3) {
      const m = ctx.measureText(text);
      const left = x - (m.actualBoundingBoxLeft || 0);
      const right = x + (m.actualBoundingBoxRight || m.width);
      const top = y - (m.actualBoundingBoxAscent || 0);
      const bot = y + (m.actualBoundingBoxDescent || 0);
      const r = devRect(ctx, left, top, right - left, bot - top);
      const px = Number((/(\d+(?:\.\d+)?)px/.exec(ctx.font) || [0, 0])[1]) * r.scale;
      ACTIVE.items.push({
        x: r.x, y: r.y, w: r.w, h: r.h,
        text: String(text).slice(0, 60),
        px: Math.round(px * 10) / 10,
        group: ACTIVE.group || `t#${++ACTIVE.gid}`,
        alpha: Math.round(ctx.globalAlpha * 100) / 100,
      });
    }
    return orig(text, x, y, maxWidth);
  };
}

function inter(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? { w, h } : null;
}

// Pure analysis (runs in browser or Node). Returns { overlaps, clipped, overflow, tiny, subtitleOverlap, obstacleOverlap }.
export function analyzeProbe(report, { W = 1920, H = 1080, safe = 6, minPx = 17, tol = 2.5, subtitleSafeY = H, obstacleThreshold = 0.25 } = {}) {
  const items = (report.items || []).slice();
  const containers = report.containers || [];
  const obstacles = report.obstacles || [];
  const overlaps = [];
  const clipped = [];
  const overflow = [];
  const tiny = [];
  const subtitleOverlap = [];
  const obstacleOverlap = [];

  // Text drawn fully off-canvas is invisible (camera pans): ignore it entirely.
  const visible = (it) => it.x + it.w > 0 && it.y + it.h > 0 && it.x < W && it.y < H;
  for (let k = items.length - 1; k >= 0; k--) if (!visible(items[k])) items.splice(k, 1);
  
  // Items in the 'subtitle' group are part of the subtitle bar itself, not scene content
  const isSubtitleItem = (it) => it.group && it.group.startsWith('subtitle');
  
  for (const it of items) {
    // Skip clipping checks for subtitle bar content
    if (!isSubtitleItem(it)) {
      if (it.x < safe || it.y < safe || it.x + it.w > W - safe || it.y + it.h > H - safe) clipped.push(it);
    }
    if (it.px && it.px < minPx) tiny.push(it);
    
    // Check if content overlaps subtitle safe zone (when subtitles are enabled)
    // Skip subtitle bar items - they're supposed to be in the subtitle zone
    if (subtitleSafeY < H && !isSubtitleItem(it) && it.y + it.h > subtitleSafeY) {
      subtitleOverlap.push({
        ...it,
        overlap: Math.round(it.y + it.h - subtitleSafeY),
      });
    }
    
    const cx = it.x + it.w / 2; const cy = it.y + it.h / 2;
    let best = null;
    for (const c of containers) {
      if (cx >= c.x && cx <= c.x + c.w && cy >= c.y && cy <= c.y + c.h) {
        if (!best || c.w * c.h < best.w * best.h) best = c;
      }
    }
    if (best) {
      const over = Math.max(best.x - it.x, best.y - it.y, it.x + it.w - (best.x + best.w), it.y + it.h - (best.y + best.h));
      if (over > tol) overflow.push({ ...it, container: best.tag, by: Math.round(over) });
    }

    if (!isSubtitleItem(it) && !(it.group && it.group.startsWith('obstacle:'))) {
      for (const ob of obstacles) {
        const o = inter(it, ob);
        if (o && o.w > tol && o.h > tol) {
          const ratio = (o.w * o.h) / Math.max(1, it.w * it.h);
          if (ratio > obstacleThreshold) {
            obstacleOverlap.push({ text: it.text, obstacle: ob.tag, pct: Math.round(ratio * 100), y: Math.round(it.y) });
          }
        }
      }
    }
  }
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i]; const b = items[j];
      if (a.group === b.group) continue;
      // Skip overlap checks between subtitle items and scene content
      if (isSubtitleItem(a) || isSubtitleItem(b)) continue;
      const o = inter(a, b);
      if (o && o.w > tol && o.h > tol) overlaps.push({ a: a.text, b: b.text, w: Math.round(o.w), h: Math.round(o.h), y: Math.round(Math.max(a.y, b.y)) });
    }
  }
  return { overlaps, clipped, overflow, tiny, subtitleOverlap, obstacleOverlap };
}
