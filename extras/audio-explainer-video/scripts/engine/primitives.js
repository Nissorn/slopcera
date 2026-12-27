// Calm Flat-Vector Living Stage primitives (Canvas 2D, pure function of t, zero shadowBlur).
import { probeRect, probeGroup, probeObstacle } from './probe.js';
export { probeObstacle };

export const W = 1920;
export const H = 1080;

export const FONT = '"Sarabun", "Thonburi", "Sukhumvit Set", sans-serif';
export const MONO = '"SFMono-Regular", "Menlo", monospace';

export const ACT_PALETTES = {
  // ─── Clean Whiteboard (E+A hybrid): bright warm-white with focused visual intuition ───
  'clean-whiteboard': {
    isLight: true,
    bgTop: '#FAFAF8',
    bgBot: '#F5F3F0',
    floor: '#E8E6E3',
    card: '#FFFFFF',
    cardBorder: '#E2E8F0',
    primary: '#1E40AF',      // deep blue for active terms
    secondary: '#0D9488',    // teal for secondary emphasis
    warn: '#D97706',         // amber for highlights
    danger: '#DC2626',       // crimson for traps/warnings
    ink: '#1E293B',          // dark slate for body text
    muted: '#64748B',        // slate gray for dimmed/inactive
    gear: 'rgba(30, 41, 59, 0.03)',
    // A-style focused visual intuition extras
    dimmed: '#94A3B8',       // color for inactive/dimmed terms
    activeBg: 'rgba(30, 64, 175, 0.08)',  // subtle highlight for active term
    trapBg: '#FEF2F2',       // light red background for trap boxes
    trapBorder: '#DC2626',   // crimson border for trap callouts
    trapText: '#7F1D1D',     // dark red text in traps
    areaShade: 'rgba(30, 64, 175, 0.12)', // area-under-curve fill
  },
  navy: {
    bgTop: '#0D2238',
    bgBot: '#153654',
    floor: '#0A1929',
    card: '#122940',
    cardBorder: 'rgba(125, 211, 252, 0.28)',
    primary: '#38BDF8',
    secondary: '#2DD4BF',
    warn: '#FBBF24',
    danger: '#FB7185',
    ink: '#F8FAFC',
    muted: '#94A3B8',
    gear: 'rgba(125, 211, 252, 0.055)',
  },
  teal: {
    bgTop: '#0B303C',
    bgBot: '#0F4C54',
    floor: '#07222B',
    card: '#0E3A47',
    cardBorder: 'rgba(45, 212, 191, 0.3)',
    primary: '#2DD4BF',
    secondary: '#38BDF8',
    warn: '#FCD34D',
    danger: '#FB7185',
    ink: '#F0FDFA',
    muted: '#99D5CE',
    gear: 'rgba(94, 234, 212, 0.055)',
  },
  indigo: {
    bgTop: '#1A1B41',
    bgBot: '#29295D',
    floor: '#12122E',
    card: '#232352',
    cardBorder: 'rgba(165, 180, 252, 0.3)',
    primary: '#818CF8',
    secondary: '#34D399',
    warn: '#FBBF24',
    danger: '#FB7185',
    ink: '#F8FAFC',
    muted: '#A5B4FC',
    gear: 'rgba(199, 210, 254, 0.055)',
  },
  emerald: {
    bgTop: '#0C2D28',
    bgBot: '#134A40',
    floor: '#071E1B',
    card: '#113C35',
    cardBorder: 'rgba(52, 211, 153, 0.3)',
    primary: '#34D399',
    secondary: '#38BDF8',
    warn: '#FCD34D',
    danger: '#FB7185',
    ink: '#ECFDF5',
    muted: '#86EFAC',
    gear: 'rgba(110, 231, 183, 0.055)',
  },
  amber: {
    bgTop: '#2E1F14',
    bgBot: '#462C1A',
    floor: '#1E140D',
    card: '#3B2618',
    cardBorder: 'rgba(251, 191, 36, 0.32)',
    primary: '#FBBF24',
    secondary: '#38BDF8',
    warn: '#FB923C',
    danger: '#FB7185',
    ink: '#FFFBEB',
    muted: '#FDE68A',
    gear: 'rgba(253, 224, 71, 0.05)',
  },
  plum: {
    bgTop: '#241638',
    bgBot: '#3C1E4D',
    floor: '#180E27',
    card: '#2F1B44',
    cardBorder: 'rgba(244, 114, 182, 0.28)',
    primary: '#F472B6',
    secondary: '#38BDF8',
    warn: '#FBBF24',
    danger: '#FB7185',
    ink: '#FDF2F8',
    muted: '#F9A8D4',
    gear: 'rgba(244, 114, 182, 0.05)',
  },
};

export function clamp01(x) {
  return x <= 0 ? 0 : x >= 1 ? 1 : x;
}

export function lerp(a, b, p) {
  return a + (b - a) * p;
}

export function seg(t, a, b) {
  if (b <= a) return t >= b ? 1 : 0;
  return clamp01((t - a) / (b - a));
}

export function easeOutCubic(p) {
  const x = clamp01(p);
  return 1 - Math.pow(1 - x, 3);
}

export function easeInOutCubic(p) {
  const x = clamp01(p);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

// Gentle damped spring for calm, polished arrivals (no jittery bounce)
export function springEase(elapsedSec, stiffness = 150, damping = 20, mass = 1) {
  if (elapsedSec <= 0) return 0;
  const w0 = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    const env = Math.exp(-zeta * w0 * elapsedSec);
    return 1 - env * (Math.cos(wd * elapsedSec) + ((zeta * w0) / wd) * Math.sin(wd * elapsedSec));
  }
  const env = Math.exp(-w0 * elapsedSec);
  return 1 - env * (1 + w0 * elapsedSec);
}

// Closed-form analytical damped harmonic oscillator: x(0) = -1, x'(0) = velocity, returns 1 + x(dt)
export function spring(dt, { stiffness = 170, damping = 22, mass = 1, velocity = 0 } = {}) {
  if (dt <= 0) return 0;
  const w0 = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  const x0 = -1;
  if (zeta < 1 - 1e-4) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    const env = Math.exp(-zeta * w0 * dt);
    return 1 + env * (x0 * Math.cos(wd * dt) + ((velocity + zeta * w0 * x0) / wd) * Math.sin(wd * dt));
  }
  if (Math.abs(zeta - 1) <= 1e-4) {
    const env = Math.exp(-w0 * dt);
    return 1 + env * (x0 + (velocity + w0 * x0) * dt);
  }
  const sq = Math.sqrt(zeta * zeta - 1);
  const r1 = -w0 * (zeta - sq);
  const r2 = -w0 * (zeta + sq);
  const c2 = (velocity - r1 * x0) / (r2 - r1);
  const c1 = x0 - c2;
  return 1 + c1 * Math.exp(r1 * dt) + c2 * Math.exp(r2 * dt);
}

export function springStagger(t, start, index, delay = 0.08, opts = {}) {
  return spring(t - (start + index * delay), opts);
}

export function toneColor(palette, tone) {
  if (tone === 'secondary' || tone === 'good') return palette.secondary;
  if (tone === 'warn') return palette.warn;
  if (tone === 'danger' || tone === 'bad') return palette.danger;
  if (tone === 'muted' || tone === 'neutral') return palette.muted;
  return palette.primary;
}

export function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export function isLightPalette(palette) {
  return Boolean(palette && (palette.isLight || palette.bgTop === '#FAFAF8'));
}

export function drawRoundedCard(ctx, x, y, w, h, r, fill, stroke, lineWidth = 2.5) {
  ctx.save();
  // Crisp hard offset ground shadow (softer on light cards so it never muddies highlights)
  const isLightFill = typeof fill === 'string' && /^#(f|e|d)/i.test(fill.trim());
  ctx.fillStyle = isLightFill ? 'rgba(15, 23, 42, 0.08)' : 'rgba(0, 0, 0, 0.24)';
  roundRectPath(ctx, x, y + (isLightFill ? 5 : 8), w, h, r);
  ctx.fill();
  ctx.fillStyle = fill;
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
  probeRect(ctx, x, y, w, h, 'card');
  ctx.restore();
}

export function drawBadge(ctx, cx, cy, text, bg, fg = '#0F172A', fontSize = 26, padX = 28, h = 54) {
  ctx.save();
  ctx.font = `700 ${fontSize}px ${FONT}`;
  const tw = ctx.measureText(text).width;
  const bw = tw + padX * 2;
  ctx.fillStyle = bg;
  roundRectPath(ctx, cx - bw / 2, cy - h / 2, bw, h, h / 2);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, cy + 1);
  ctx.restore();
}

// Thai-aware word wrapper using native Chromium Intl.Segmenter
const thSeg = typeof Intl !== 'undefined' && Intl.Segmenter
  ? new Intl.Segmenter('th', { granularity: 'word' })
  : null;

export function wrapText(ctx, text, maxWidth) {
  const s = String(text || '').trim();
  if (!s) return [];
  if (ctx.measureText(s).width <= maxWidth) return [s];

  const tokens = thSeg
    ? Array.from(thSeg.segment(s), (x) => x.segment)
    : s.split(/(\s+)/);

  const lines = [];
  let line = '';
  for (const tok of tokens) {
    const test = line + tok;
    if (line && ctx.measureText(test).width > maxWidth) {
      lines.push(line.trim());
      line = tok.trimStart();
    } else {
      line = test;
    }
  }
  if (line.trim()) lines.push(line.trim());
  return lines;
}

export function drawAutoWrapText(ctx, text, x, y, maxWidth, lineHeight, maxLines = 3) {
  const lines = wrapText(ctx, text, maxWidth).slice(0, maxLines);
  const startY = y;
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], x, startY + i * lineHeight);
  }
  return lines.length;
}

export function drawFitText(
  ctx,
  text,
  x,
  y,
  maxWidth,
  { weight = 700, size = 32, minSize = 16, family = FONT, align = 'left', baseline = 'middle', color = null } = {},
) {
  const s = String(text ?? '');
  ctx.save();
  let effectiveSize = size;
  ctx.font = `${weight} ${effectiveSize}px ${family}`;
  const measured = ctx.measureText(s).width;
  if (maxWidth > 0 && measured > maxWidth) {
    effectiveSize = Math.max(minSize, Math.floor(size * (maxWidth / measured)));
    ctx.font = `${weight} ${effectiveSize}px ${family}`;
  }
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  if (color !== null) ctx.fillStyle = color;
  ctx.fillText(s, x, y);
  const width = ctx.measureText(s).width;
  ctx.restore();
  return { size: effectiveSize, width };
}

export function drawHighlighter(ctx, x, y, w, h, progress, color = 'rgba(251, 191, 36, 0.30)') {
  const p = easeOutCubic(clamp01(progress));
  if (p <= 0.005 || w <= 0 || h <= 0) return;
  ctx.save();
  ctx.fillStyle = color;
  roundRectPath(ctx, x, y, w * p, h, Math.min(8, h / 2));
  ctx.fill();
  ctx.restore();
}

export function drawGear(ctx, x, y, r, teeth, angle, fill) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = fill;
  ctx.beginPath();
  const outer = r * 1.18;
  const step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a0 = i * step;
    const a1 = a0 + step * 0.22;
    const a2 = a0 + step * 0.5;
    const a3 = a0 + step * 0.72;
    if (i === 0) ctx.moveTo(Math.cos(a0) * r, Math.sin(a0) * r);
    ctx.lineTo(Math.cos(a1) * outer, Math.sin(a1) * outer);
    ctx.lineTo(Math.cos(a2) * outer, Math.sin(a2) * outer);
    ctx.lineTo(Math.cos(a3) * r, Math.sin(a3) * r);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let _paperTex = null;

function getPaperTexture() {
  if (typeof document === 'undefined') return null;
  if (_paperTex) return _paperTex;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  if (!g) return null;

  // Faint 48px whiteboard grid
  g.strokeStyle = 'rgba(30,41,59,0.035)';
  g.lineWidth = 1;
  g.beginPath();
  for (let x = 0; x <= W; x += 48) {
    g.moveTo(x + 0.5, 0);
    g.lineTo(x + 0.5, H);
  }
  for (let y = 0; y <= H; y += 48) {
    g.moveTo(0, y + 0.5);
    g.lineTo(W, y + 0.5);
  }
  g.stroke();

  // Deterministic subtle paper specks
  const rng = mulberry32(0x5A17E1);
  g.fillStyle = 'rgba(30,41,59,0.028)';
  for (let i = 0; i < 600; i++) {
    const px = rng() * W;
    const py = rng() * H;
    const r = 0.8 + rng() * 1.4;
    g.fillRect(px, py, r, r);
  }

  _paperTex = c;
  return _paperTex;
}

export function drawCalmStage(ctx, palette, t, chapterLabel, progressRatio, hasSubtitles = false) {
  // Detect if this is a light theme (clean-whiteboard)
  const isLight = isLightPalette(palette);
  
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, palette.bgTop);
  bg.addColorStop(1, palette.bgBot);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  if (isLight) {
    const tex = getPaperTexture();
    if (tex) ctx.drawImage(tex, 0, 0);
  }

  // Subtle slow ambient geometry (very calm, low opacity)
  drawGear(ctx, 1680, 220, 175, 12, t * 0.08, palette.gear);
  drawGear(ctx, 210, 860, 145, 10, -t * 0.06, palette.gear);

  // Soft horizon floor band (adjusted for light themes)
  // Move floor up when subtitles are enabled to leave room
  const floorY = hasSubtitles ? 920 : 956;
  ctx.fillStyle = palette.floor;
  ctx.fillRect(0, floorY, W, H - floorY);
  ctx.fillStyle = isLight ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.06)';
  ctx.fillRect(0, floorY, W, 2);

  // Tiny unobtrusive chapter breadcrumb bottom-left
  // Move up when subtitles are enabled
  if (chapterLabel) {
    ctx.save();
    ctx.font = `600 22px ${FONT}`;
    ctx.fillStyle = isLight ? 'rgba(0,0,0,0.5)' : 'rgba(255,255,255,0.58)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const chapterY = hasSubtitles ? 940 : 1014;
    ctx.fillText(chapterLabel, 58, chapterY);
    ctx.restore();
  }

  // Hairline bottom progress track
  ctx.fillStyle = isLight ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.12)';
  ctx.fillRect(0, H - 5, W, 5);
  ctx.fillStyle = palette.primary;
  ctx.fillRect(0, H - 5, W * clamp01(progressRatio), 5);
}

export function drawGlowDot(ctx, x, y, r, color) {
  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(x, y, r * 2.5, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 0.32;
  ctx.beginPath(); ctx.arc(x, y, r * 1.6, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath(); ctx.arc(x, y, r * 0.45, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

export function drawFlatActor(ctx, x, y, scale, t, { armAngle = -0.25, bodyColor = '#38BDF8', skin = '#FCD34D' } = {}) {
  const bob = Math.sin(t * 1.9) * 2.2;
  const blink = (t % 4.0) < 0.12;
  ctx.save();
  ctx.translate(x, y + bob);
  ctx.scale(scale, scale);

  // Shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.beginPath(); ctx.ellipse(0, 148, 56, 12, 0, 0, Math.PI * 2); ctx.fill();

  // Legs
  ctx.fillStyle = '#0F172A';
  roundRectPath(ctx, -28, 74, 22, 72, 11); ctx.fill();
  roundRectPath(ctx, 6, 74, 22, 72, 11); ctx.fill();

  // Body
  ctx.fillStyle = bodyColor;
  roundRectPath(ctx, -44, -22, 88, 112, 40); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  roundRectPath(ctx, -32, -12, 20, 82, 10); ctx.fill();

  // Arm
  ctx.save();
  ctx.translate(30, -4);
  ctx.rotate(armAngle);
  ctx.fillStyle = bodyColor;
  roundRectPath(ctx, -10, -10, 72, 22, 11); ctx.fill();
  ctx.fillStyle = skin;
  ctx.beginPath(); ctx.arc(62, 1, 13, 0, Math.PI * 2); ctx.fill();
  ctx.restore();

  // Head
  ctx.fillStyle = skin;
  ctx.beginPath(); ctx.arc(0, -66, 40, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#0F172A';
  ctx.beginPath(); ctx.arc(0, -74, 41, Math.PI * 0.95, Math.PI * 2.08); ctx.fill();

  ctx.fillStyle = '#0F172A';
  if (blink) {
    ctx.fillRect(-18, -66, 12, 4);
    ctx.fillRect(6, -66, 12, 4);
  } else {
    ctx.beginPath(); ctx.arc(-12, -66, 5.5, 0, Math.PI * 2); ctx.arc(12, -66, 5.5, 0, Math.PI * 2); ctx.fill();
  }
  ctx.strokeStyle = '#0F172A'; ctx.lineWidth = 4; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(0, -54, 9, 0.25, Math.PI - 0.25); ctx.stroke();
  ctx.restore();
}

// Clean geometric flat-vector icon set
export function drawIcon(ctx, kind, x, y, size, color = '#38BDF8', accent = '#FBBF24') {
  ctx.save();
  ctx.translate(x, y);
  const s = size / 100;
  ctx.scale(s, s);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (kind) {
    case 'phone':
      roundRectPath(ctx, -28, -44, 56, 88, 11); ctx.stroke();
      ctx.fillStyle = accent;
      roundRectPath(ctx, -18, -28, 36, 44, 5); ctx.fill();
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(0, 30, 5, 0, Math.PI * 2); ctx.fill();
      break;
    case 'bank':
    case 'exchange':
      ctx.beginPath(); ctx.moveTo(-44, -14); ctx.lineTo(0, -42); ctx.lineTo(44, -14); ctx.closePath(); ctx.fill();
      ctx.fillRect(-34, -8, 12, 40);
      ctx.fillRect(-6, -8, 12, 40);
      ctx.fillRect(22, -8, 12, 40);
      ctx.fillRect(-44, 34, 88, 10);
      break;
    case 'shield':
      ctx.beginPath();
      ctx.moveTo(0, -44); ctx.lineTo(38, -28); ctx.lineTo(34, 10); ctx.lineTo(0, 44); ctx.lineTo(-34, 10); ctx.lineTo(-38, -28);
      ctx.closePath(); ctx.stroke();
      ctx.strokeStyle = accent;
      ctx.beginPath(); ctx.moveTo(-14, 0); ctx.lineTo(-4, 12); ctx.lineTo(18, -12); ctx.stroke();
      break;
    case 'ledger':
      roundRectPath(ctx, -34, -40, 68, 80, 10); ctx.stroke();
      ctx.strokeStyle = accent;
      ctx.beginPath(); ctx.moveTo(-18, -16); ctx.lineTo(18, -16); ctx.moveTo(-18, 2); ctx.lineTo(18, 2); ctx.moveTo(-18, 20); ctx.lineTo(8, 20); ctx.stroke();
      break;
    case 'coin':
      ctx.beginPath(); ctx.arc(0, 0, 38, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#0F172A';
      ctx.font = `700 44px ${MONO}`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('฿', 0, 2);
      break;
    case 'clock':
      ctx.beginPath(); ctx.arc(0, 0, 38, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = accent;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -22); ctx.moveTo(0, 0); ctx.lineTo(18, 10); ctx.stroke();
      break;
    case 'calendar':
      roundRectPath(ctx, -38, -32, 76, 70, 10); ctx.stroke();
      ctx.fillStyle = accent;
      roundRectPath(ctx, -38, -32, 76, 22, 10); ctx.fill();
      ctx.fillRect(-38, -20, 76, 10);
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(-14, 12, 6, 0, Math.PI * 2); ctx.arc(14, 12, 6, 0, Math.PI * 2); ctx.fill();
      break;
    case 'chart':
      ctx.beginPath(); ctx.moveTo(-38, 34); ctx.lineTo(-38, -36); ctx.moveTo(-38, 34); ctx.lineTo(40, 34); ctx.stroke();
      ctx.strokeStyle = accent;
      ctx.beginPath(); ctx.moveTo(-28, 18); ctx.lineTo(-6, -4); ctx.lineTo(12, 10); ctx.lineTo(34, -22); ctx.stroke();
      break;
    case 'scale':
      ctx.beginPath(); ctx.moveTo(0, -34); ctx.lineTo(0, 34); ctx.moveTo(-38, -20); ctx.lineTo(38, -20); ctx.moveTo(-24, 34); ctx.lineTo(24, 34); ctx.stroke();
      ctx.fillStyle = accent;
      ctx.beginPath(); ctx.arc(-32, 6, 14, 0, Math.PI * 2); ctx.arc(32, -4, 14, 0, Math.PI * 2); ctx.fill();
      break;
    case 'trap':
      ctx.beginPath(); ctx.moveTo(0, -40); ctx.lineTo(42, 34); ctx.lineTo(-42, 34); ctx.closePath(); ctx.stroke();
      ctx.fillStyle = accent;
      ctx.fillRect(-5, -14, 10, 26);
      ctx.beginPath(); ctx.arc(0, 22, 6, 0, Math.PI * 2); ctx.fill();
      break;
    case 'basket':
    case 'etf':
      ctx.beginPath(); ctx.moveTo(-38, -8); ctx.lineTo(-26, 36); ctx.lineTo(26, 36); ctx.lineTo(38, -8); ctx.closePath(); ctx.stroke();
      ctx.fillStyle = accent;
      ctx.beginPath(); ctx.arc(-12, -20, 10, 0, Math.PI * 2); ctx.arc(12, -18, 12, 0, Math.PI * 2); ctx.fill();
      break;
    case 'globe':
      ctx.beginPath(); ctx.arc(0, 0, 38, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(0, 0, 18, 38, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-38, 0); ctx.lineTo(38, 0); ctx.stroke();
      break;
    case 'split':
      ctx.beginPath(); ctx.moveTo(-34, 0); ctx.lineTo(-4, 0); ctx.lineTo(28, -28); ctx.moveTo(-4, 0); ctx.lineTo(28, 28); ctx.stroke();
      ctx.fillStyle = accent;
      ctx.beginPath(); ctx.arc(28, -28, 8, 0, Math.PI * 2); ctx.arc(28, 28, 8, 0, Math.PI * 2); ctx.fill();
      break;
    case 'check':
      ctx.beginPath(); ctx.arc(0, 0, 38, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = accent; ctx.lineWidth = 9;
      ctx.beginPath(); ctx.moveTo(-18, 2); ctx.lineTo(-4, 16); ctx.lineTo(20, -14); ctx.stroke();
      break;
    case 'lock':
      roundRectPath(ctx, -28, -4, 56, 44, 10); ctx.fill();
      ctx.strokeStyle = accent;
      ctx.beginPath(); ctx.arc(0, -8, 18, Math.PI, 0); ctx.stroke();
      break;
    case 'bolt':
      ctx.fillStyle = accent;
      ctx.beginPath(); ctx.moveTo(8, -42); ctx.lineTo(-22, 4); ctx.lineTo(2, 4); ctx.lineTo(-8, 42); ctx.lineTo(24, -6); ctx.lineTo(0, -6); ctx.closePath(); ctx.fill();
      break;
    case 'user':
      ctx.beginPath(); ctx.arc(0, -18, 18, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(0, 34, 34, Math.PI, 0); ctx.fill();
      break;
    default: // stock
      roundRectPath(ctx, -34, -34, 68, 68, 14); ctx.stroke();
      ctx.fillStyle = accent;
      ctx.fillRect(-18, 4, 10, 18);
      ctx.fillRect(-4, -10, 10, 32);
      ctx.fillRect(10, -22, 10, 44);
      break;
  }
  ctx.restore();
}

// ── Subtitle rendering system ─────────────────────────────────────────────
// Subtitle safe zone: ~125px from bottom (progress bar 5px + margin + subtitle bar ~90px + padding)
export const SUBTITLE_SAFE_BOTTOM = 125;
export const SUBTITLE_BAR_Y = H - 70;  // center Y of subtitle bar
export const SUBTITLE_BAR_MAX_WIDTH = 1600;
export const SUBTITLE_FONT_SIZE = 29;
export const SUBTITLE_LINE_HEIGHT = 38;
export const SUBTITLE_MAX_LINES = 2;

// Thai-aware word segmenter for proper subtitle line breaks
const thaiSegmenter = typeof Intl !== 'undefined' && Intl.Segmenter
  ? new Intl.Segmenter('th', { granularity: 'word' })
  : null;

/**
 * Wrap subtitle text using Thai-aware segmentation (never splits mid-word or combining marks).
 * Returns array of lines fitting within maxWidth.
 */
export function wrapSubtitleText(ctx, text, maxWidth, maxLines = SUBTITLE_MAX_LINES) {
  const s = String(text || '').trim();
  if (!s) return [];
  if (ctx.measureText(s).width <= maxWidth) return [s];

  // Use Intl.Segmenter for Thai, fallback to space-based for other languages
  const tokens = thaiSegmenter
    ? Array.from(thaiSegmenter.segment(s), (x) => x.segment)
    : s.split(/(\s+)/);

  if (maxLines === 2) {
    let bestDiff = Infinity;
    let bestLeft = '';
    let bestRight = '';
    for (let k = 1; k < tokens.length; k++) {
      const left = tokens.slice(0, k).join('').trim();
      const right = tokens.slice(k).join('').trim();
      if (!left || !right) continue;
      const wl = ctx.measureText(left).width;
      if (wl > maxWidth) break;
      const wr = ctx.measureText(right).width;
      if (wr <= maxWidth) {
        const diff = Math.abs(wl - wr);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestLeft = left;
          bestRight = right;
        }
      }
    }
    if (bestLeft && bestRight) return [bestLeft, bestRight];
  }

  const lines = [];
  let line = '';
  for (const tok of tokens) {
    const test = line + tok;
    if (line && ctx.measureText(test).width > maxWidth) {
      lines.push(line.trim());
      if (lines.length >= maxLines) break;
      line = tok.trimStart();
    } else {
      line = test;
    }
  }
  if (line.trim() && lines.length < maxLines) lines.push(line.trim());
  return lines;
}

/**
 * Find the active subtitle at time t from a subtitles array.
 * @param {Array} subtitles - Array of {start, end, text}
 * @param {number} t - Current time in seconds
 * @returns {object|null} Active subtitle or null
 */
export function findActiveSubtitle(subtitles, t) {
  if (!Array.isArray(subtitles) || !subtitles.length) return null;
  for (const sub of subtitles) {
    if (t >= sub.start && t < sub.end) return sub;
  }
  return null;
}

/**
 * Draw a subtitle bar at the bottom of the canvas.
 * Clean, readable: dark translucent pill with crisp white Thai font, gentle fade.
 * Uses probeGroup('subtitle') to mark content as exempt from subtitle safe zone check.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} text - Subtitle text
 * @param {number} fadeAlpha - Opacity for fade in/out (0-1)
 */
export function drawSubtitleBar(ctx, text, fadeAlpha = 1) {
  if (!text || fadeAlpha <= 0.01) return;
  
  // Wrap in probeGroup so analyzer knows this is subtitle content (exempt from safe zone)
  probeGroup('subtitle', () => {
    ctx.save();
    ctx.globalAlpha = clamp01(fadeAlpha);
    
    // Set up font for measurement
    ctx.font = `600 ${SUBTITLE_FONT_SIZE}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    
    // Wrap text to fit within max width
    const lines = wrapSubtitleText(ctx, text, SUBTITLE_BAR_MAX_WIDTH - 80, SUBTITLE_MAX_LINES);
    if (!lines.length) {
      ctx.restore();
      return;
    }
    
    // Calculate bar dimensions
    const maxLineW = Math.max(...lines.map(l => ctx.measureText(l).width));
    const padX = 42;
    const padY = 16;
    const barW = Math.min(SUBTITLE_BAR_MAX_WIDTH, maxLineW + padX * 2);
    const barH = lines.length * SUBTITLE_LINE_HEIGHT + padY * 2;
    const barX = (W - barW) / 2;
    const barY = SUBTITLE_BAR_Y - barH / 2;
    
    // Draw dark translucent pill background
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';  // slate-900 with 88% opacity
    roundRectPath(ctx, barX, barY, barW, barH, barH / 2);
    ctx.fill();
    
    // Draw subtitle text (crisp white)
    ctx.fillStyle = '#FFFFFF';
    const textStartY = SUBTITLE_BAR_Y - ((lines.length - 1) * SUBTITLE_LINE_HEIGHT) / 2;
    lines.forEach((line, i) => {
      ctx.fillText(line, W / 2, textStartY + i * SUBTITLE_LINE_HEIGHT);
    });
    
    ctx.restore();
  });
}

/**
 * Render subtitle for the current time with gentle fade in/out.
 * @param {CanvasRenderingContext2D} ctx
 * @param {Array} subtitles - Array of {start, end, text}
 * @param {number} t - Current time in seconds
 * @param {number} fadeDur - Fade duration in seconds (default 0.15)
 */
export function renderSubtitle(ctx, subtitles, t, fadeDur = 0.15) {
  const sub = findActiveSubtitle(subtitles, t);
  if (!sub) return;
  
  // Calculate fade alpha (gentle fade in at start, fade out at end)
  let alpha = 1;
  const inT = t - sub.start;
  const outT = sub.end - t;
  if (inT < fadeDur) alpha = clamp01(inT / fadeDur);
  else if (outT < fadeDur) alpha = clamp01(outT / fadeDur);
  
  drawSubtitleBar(ctx, sub.text, alpha);
}
