// Custom demo scene: Gradient Descent on quadratic loss L(x, y) = 0.6 x^2 + 1.4 y^2.
// Pure synchronous function of localT; zero shadowBlur, zero requestAnimationFrame, WeakMap cached.
import {
  W, FONT, MONO, clamp01, lerp, spring, easeOutCubic,
  roundRectPath, drawRoundedCard, drawFitText, drawGlowDot,
  probeObstacle, isLightPalette,
} from '/primitives.js';

const A = 0.6;
const B = 1.4;
const LR = 0.24;
const START = [-2.55, 1.55];
const TOTAL_STEPS = 16;

const trajCache = new WeakMap();

function loss(x, y) {
  return A * x * x + B * y * y;
}

function grad(x, y) {
  return [2 * A * x, 2 * B * y];
}

function getTrajectory(scene) {
  if (trajCache.has(scene)) return trajCache.get(scene);
  const pts = [{ x: START[0], y: START[1], l: loss(START[0], START[1]) }];
  let x = START[0];
  let y = START[1];
  for (let i = 0; i < TOTAL_STEPS; i++) {
    const [gx, gy] = grad(x, y);
    x -= LR * gx;
    y -= LR * gy;
    pts.push({ x, y, l: loss(x, y) });
  }
  trajCache.set(scene, pts);
  return pts;
}

function drawArrow(ctx, x1, y1, x2, y2, headLen = 8) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1) return;
  const ux = dx / len;
  const uy = dy / len;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - ux * headLen - uy * headLen * 0.55, y2 - uy * headLen + ux * headLen * 0.55);
  ctx.lineTo(x2 - ux * headLen + uy * headLen * 0.55, y2 - uy * headLen - ux * headLen * 0.55);
  ctx.closePath();
  ctx.fill();
}

export function render(ctx, scene, localT, sceneDur, palette, env = {}) {
  const light = isLightPalette(palette);
  const safeBottom = Math.min(925, (env.subtitleSafeY || 1080) - 25);
  const step0 = (scene.steps?.[0] ?? scene.s + 0.8) - scene.s;
  const step1 = (scene.steps?.[1] ?? scene.s + 2.8) - scene.s;

  // Header (clean air above cards)
  const titleIn = clamp01(spring(localT, { stiffness: 180, damping: 24 }));
  ctx.save();
  ctx.globalAlpha = easeOutCubic(clamp01(localT / 0.25));
  drawFitText(ctx, scene.title || 'Gradient Descent', 96, 86 - (1 - titleIn) * 14, W - 192, {
    weight: 700,
    size: 46,
    minSize: 28,
    family: FONT,
    color: palette.ink,
  });
  if (scene.sub) {
    drawFitText(ctx, scene.sub, 96, 132 - (1 - titleIn) * 10, W - 192, {
      weight: 500,
      size: 26,
      minSize: 18,
      family: FONT,
      color: palette.muted,
    });
  }
  ctx.restore();

  // Left/center vector field card
  const cardX = 96;
  const cardY = 168;
  const cardW = 1160;
  const cardH = safeBottom - 186;
  drawRoundedCard(ctx, cardX, cardY, cardW, cardH, 22, palette.card, palette.cardBorder, 2);

  // Strict interior obstacle box (zero floating text inside so layout probe stays clean)
  const pad = 34;
  const plotX = cardX + pad;
  const plotY = cardY + pad;
  const plotW = cardW - pad * 2;
  const plotH = cardH - pad * 2;
  probeObstacle(ctx, plotX, plotY, plotW, plotH, 'vector-field');

  const xMin = -3.1;
  const xMax = 3.1;
  const yMin = -2.0;
  const yMax = 2.0;
  const toSX = (vx) => plotX + ((vx - xMin) / (xMax - xMin)) * plotW;
  const toSY = (vy) => plotY + ((yMax - vy) / (yMax - yMin)) * plotH;
  const scaleX = plotW / (xMax - xMin);
  const scaleY = plotH / (yMax - yMin);

  ctx.save();
  roundRectPath(ctx, plotX, plotY, plotW, plotH, 12);
  ctx.clip();

  // Subtle backdrop axes
  const cx = toSX(0);
  const cy = toSY(0);
  ctx.strokeStyle = light ? 'rgba(30, 41, 59, 0.10)' : 'rgba(248, 250, 252, 0.10)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(plotX, cy);
  ctx.lineTo(plotX + plotW, cy);
  ctx.moveTo(cx, plotY);
  ctx.lineTo(cx, plotY + plotH);
  ctx.stroke();

  // Quadratic loss contour ellipses: A x^2 + B y^2 = c
  const levels = [0.25, 0.75, 1.5, 2.6, 4.0, 5.8, 7.8];
  const contourReveal = easeOutCubic(clamp01(localT / 0.5));
  levels.forEach((c, idx) => {
    const rx = Math.sqrt(c / A) * scaleX;
    const ry = Math.sqrt(c / B) * scaleY;
    ctx.strokeStyle = palette.primary;
    ctx.globalAlpha = contourReveal * (light ? 0.16 - idx * 0.014 : 0.22 - idx * 0.018);
    ctx.lineWidth = idx === 0 ? 2.2 : 1.5;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
  });

  // Negative-gradient vector arrows (-∇L)
  ctx.globalAlpha = contourReveal * (light ? 0.55 : 0.65);
  ctx.strokeStyle = light ? '#475569' : '#94A3B8';
  ctx.fillStyle = light ? '#475569' : '#94A3B8';
  ctx.lineWidth = 2;
  const cols = 11;
  const rows = 7;
  for (let i = 0; i < cols; i++) {
    const vx = lerp(-2.75, 2.75, i / (cols - 1));
    for (let j = 0; j < rows; j++) {
      const vy = lerp(-1.72, 1.72, j / (rows - 1));
      const [gx, gy] = grad(vx, vy);
      const mag = Math.hypot(gx, gy);
      if (mag < 0.35) continue;
      const dirX = -gx / mag;
      const dirY = gy / mag; // screen Y is inverted
      const arrowLen = lerp(16, 40, clamp01(mag / 6.2));
      const sx = toSX(vx);
      const sy = toSY(vy);
      drawArrow(ctx, sx - dirX * arrowLen * 0.45, sy - dirY * arrowLen * 0.45, sx + dirX * arrowLen * 0.55, sy + dirY * arrowLen * 0.55, 7);
    }
  }

  // Minimum target ring at (0, 0)
  ctx.globalAlpha = 1;
  ctx.strokeStyle = palette.secondary;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, 13 + Math.sin(localT * 3.0) * 1.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = palette.secondary;
  ctx.beginPath();
  ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
  ctx.fill();

  // Trajectory animation: starts gently at step0 (0.8s), converges by step1 (2.8s)
  const pts = getTrajectory(scene);
  const progressSpan = Math.max(0.4, step1 - step0);
  const rawP = clamp01((localT - step0) / progressSpan);
  const fIdx = easeOutCubic(rawP) * (pts.length - 1);
  const whole = Math.floor(fIdx);
  const frac = fIdx - whole;
  const curPt = whole >= pts.length - 1
    ? pts[pts.length - 1]
    : {
        x: lerp(pts[whole].x, pts[whole + 1].x, frac),
        y: lerp(pts[whole].y, pts[whole + 1].y, frac),
        l: lerp(pts[whole].l, pts[whole + 1].l, frac),
      };

  // Path polyline
  if (localT >= step0) {
    ctx.strokeStyle = palette.warn;
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(toSX(pts[0].x), toSY(pts[0].y));
    for (let i = 1; i <= whole; i++) {
      ctx.lineTo(toSX(pts[i].x), toSY(pts[i].y));
    }
    ctx.lineTo(toSX(curPt.x), toSY(curPt.y));
    ctx.stroke();

    // Small visited waypoints
    ctx.fillStyle = palette.warn;
    for (let i = 0; i <= Math.min(whole, 10); i++) {
      ctx.beginPath();
      ctx.arc(toSX(pts[i].x), toSY(pts[i].y), i === 0 ? 6 : 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Glowing current ball
  const ballColor = rawP >= 0.99 ? palette.secondary : palette.primary;
  drawGlowDot(ctx, toSX(curPt.x), toSY(curPt.y), 11, ballColor);
  ctx.restore();

  // Right summary card
  const rX = 1296;
  const rY = 168;
  const rW = 528;
  const rH = 360;
  drawRoundedCard(ctx, rX, rY, rW, rH, 22, palette.card, palette.cardBorder, 2);

  const rxPad = 32;
  drawFitText(ctx, 'L(x, y) = 0.6x² + 1.4y²', rX + rxPad, rY + 52, rW - rxPad * 2, {
    weight: 700,
    size: 27,
    minSize: 18,
    family: MONO,
    color: palette.primary,
  });

  // Live numeric readout
  const shownStep = Math.min(TOTAL_STEPS, Math.round(fIdx));
  const rowFill = light ? '#F8FAFC' : 'rgba(255,255,255,0.06)';
  ctx.save();
  ctx.fillStyle = rowFill;
  roundRectPath(ctx, rX + rxPad, rY + 88, rW - rxPad * 2, 104, 14);
  ctx.fill();
  ctx.strokeStyle = palette.cardBorder;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  drawFitText(ctx, `step ${String(shownStep).padStart(2, '0')} / ${TOTAL_STEPS}`, rX + rxPad + 20, rY + 122, rW - rxPad * 2 - 40, {
    weight: 700,
    size: 24,
    minSize: 16,
    family: MONO,
    color: palette.ink,
  });
  drawFitText(
    ctx,
    `(${curPt.x.toFixed(2)}, ${curPt.y.toFixed(2)})  →  L = ${curPt.l.toFixed(2)}`,
    rX + rxPad + 20,
    rY + 162,
    rW - rxPad * 2 - 40,
    {
      weight: 600,
      size: 22,
      minSize: 16,
      family: MONO,
      color: palette.secondary,
    },
  );

  // Calm 2-step legend synced with steps[0] and steps[1]
  const leg1 = clamp01(spring(localT - (step0 - 0.15), { stiffness: 170, damping: 22 }));
  const leg2 = clamp01(spring(localT - (step1 - 0.25), { stiffness: 170, damping: 22 }));

  const items = [
    { a: leg1, dot: palette.warn, label: '1. ก้าวตาม -∇L ลดค่า Loss ทีละขั้น' },
    { a: leg2, dot: palette.secondary, label: '2. ลู่เข้าจุดต่ำสุดใกล้ (0, 0)' },
  ];
  items.forEach((it, idx) => {
    const iy = rY + 238 + idx * 58;
    const alpha = Math.max(0.28, easeOutCubic(it.a));
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = it.dot;
    ctx.beginPath();
    ctx.arc(rX + rxPad + 12, iy, 8, 0, Math.PI * 2);
    ctx.fill();
    drawFitText(ctx, it.label, rX + rxPad + 34, iy, rW - rxPad * 2 - 38, {
      weight: 600,
      size: 23,
      minSize: 16,
      family: FONT,
      color: palette.ink,
    });
    ctx.restore();
  });
}
