// Ten reusable Calm Flat-Vector archetypes + five technical/formula archetypes (technical.js), driven by storyboard.json.
import {
  W, H, FONT, MONO, ACT_PALETTES, SUBTITLE_SAFE_BOTTOM,
  clamp01, lerp, seg, easeOutCubic, easeInOutCubic, spring, springEase,
  toneColor, roundRectPath, drawRoundedCard, drawBadge, isLightPalette, drawAutoWrapText,
  drawCalmStage, drawGlowDot, drawFlatActor, drawIcon, drawGear,
  renderSubtitle,
} from './primitives.js';
import { TECH_ARCHETYPES } from './technical.js';

function getStepProgress(scene, localT, sceneDur, idx, total) {
  if (Array.isArray(scene.steps) && scene.steps.length > 0) {
    const absStart = scene.steps[Math.min(idx, scene.steps.length - 1)];
    const rel = absStart - scene.s;
    if (rel >= 0 && rel <= sceneDur + 0.5) {
      return springEase(localT - rel, 150, 20);
    }
  }
  // Even calm stagger across first 55% of scene so viewers can read the settled picture
  const span = Math.min(sceneDur * 0.55, total * 2.2);
  const start = (idx / Math.max(1, total)) * span + 0.2;
  return springEase(localT - start, 150, 20);
}

function drawHeader(ctx, scene, palette, localT) {
  const p = easeOutCubic(seg(localT, 0, 0.55));
  ctx.save();
  ctx.globalAlpha = p;
  ctx.translate(0, (1 - p) * 16);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = palette.ink;
  ctx.font = `700 54px ${FONT}`;
  ctx.fillText(scene.title || '', W / 2, 118);

  if (scene.sub) {
    ctx.fillStyle = palette.muted;
    ctx.font = `500 28px ${FONT}`;
    ctx.fillText(scene.sub, W / 2, 174);
  }
  ctx.restore();
}

// ── 1. hook_hero ──────────────────────────────────────────────────────────
function renderHookHero(ctx, scene, localT, sceneDur, palette) {
  const iconP = springEase(localT - 0.1, 130, 18);
  const cy = scene.pills?.length ? 360 : 415;

  // Calm breathing halo rings
  const pulse = 1 + Math.sin(localT * 1.4) * 0.04;
  ctx.save();
  ctx.globalAlpha = 0.12 * clamp01(iconP);
  ctx.strokeStyle = palette.primary;
  ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(W / 2, cy, 175 * pulse, 0, Math.PI * 2); ctx.stroke();
  ctx.globalAlpha = 0.22 * clamp01(iconP);
  ctx.beginPath(); ctx.arc(W / 2, cy, 128 * pulse, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.translate(W / 2, cy);
  ctx.scale(iconP, iconP);
  ctx.fillStyle = palette.card;
  ctx.beginPath(); ctx.arc(0, 0, 102, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = palette.primary; ctx.lineWidth = 6; ctx.stroke();
  drawIcon(ctx, scene.icon || 'stock', 0, 0, 104, palette.primary, palette.warn);
  ctx.restore();

  // Title & sub centered prominently below icon
  const tp = easeOutCubic(seg(localT, 0.25, 0.85));
  ctx.save();
  ctx.globalAlpha = tp;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = palette.ink;
  ctx.font = `700 66px ${FONT}`;
  drawAutoWrapText(ctx, scene.title || '', W / 2, cy + 195, 1460, 82, 2);
  if (scene.sub) {
    ctx.fillStyle = palette.warn;
    ctx.font = `600 34px ${FONT}`;
    ctx.fillText(scene.sub, W / 2, cy + 292);
  }
  ctx.restore();

  const pills = scene.pills || [];
  if (pills.length) {
    const gap = 26;
    ctx.font = `700 28px ${FONT}`;
    const widths = pills.map((p) => ctx.measureText(p).width + 64);
    const totalW = widths.reduce((a, b) => a + b, 0) + gap * (pills.length - 1);
    let cx = W / 2 - totalW / 2;
    pills.forEach((lbl, idx) => {
      const pp = getStepProgress(scene, localT, sceneDur, idx, pills.length);
      const bx = cx + widths[idx] / 2;
      cx += widths[idx] + gap;
      if (pp <= 0.01) return;
      ctx.save();
      ctx.translate(bx, 818);
      ctx.scale(pp, pp);
      drawRoundedCard(ctx, -widths[idx] / 2, -36, widths[idx], 72, 36, palette.card, idx === 0 ? palette.primary : palette.cardBorder, 3);
      ctx.fillStyle = palette.ink;
      ctx.font = `700 28px ${FONT}`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(lbl, 0, 2);
      ctx.restore();
    });
  }
}

// ── 2. story_action ───────────────────────────────────────────────────────
function renderStoryAction(ctx, scene, localT, sceneDur, palette) {
  drawHeader(ctx, scene, palette, localT);
  const mode = scene.mode || 'phone_buy';

  if (mode === 'phone_buy') {
    const actorP = easeOutCubic(seg(localT, 0.1, 0.7));
    drawFlatActor(ctx, 640, 625, 1.42 * actorP, localT, {
      armAngle: lerp(0.42, -0.32, easeOutCubic(seg(localT, 0.9, 1.9))),
      bodyColor: palette.primary,
    });
    const phoneP = springEase(localT - 0.35, 150, 20);
    ctx.save();
    ctx.translate(930, 565);
    ctx.scale(phoneP, phoneP);
    drawRoundedCard(ctx, -140, -230, 280, 460, 32, '#0F172A', palette.primary, 5);
    ctx.fillStyle = '#1E293B';
    roundRectPath(ctx, -114, -196, 228, 362, 20); ctx.fill();
    ctx.fillStyle = palette.warn;
    roundRectPath(ctx, -92, -166, 184, 60, 12); ctx.fill();
    ctx.fillStyle = '#0F172A'; ctx.font = `700 34px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(scene.ticker || 'CPALL', 0, -135);
    ctx.fillStyle = palette.secondary; ctx.font = `700 38px ${MONO}`;
    ctx.fillText(scene.price || '฿42.50', 0, -45);
    ctx.fillStyle = '#E2E8F0'; ctx.font = `600 28px ${FONT}`;
    ctx.fillText(scene.qty || '1,000 หุ้น', 0, 12);
    const press = Math.sin(clamp01(seg(localT, 2.0, 2.45)) * Math.PI);
    ctx.save();
    ctx.translate(0, 102); ctx.scale(1 - press * 0.1, 1 - press * 0.1);
    ctx.fillStyle = '#F97316';
    roundRectPath(ctx, -90, -36, 180, 72, 16); ctx.fill();
    ctx.fillStyle = '#FFFFFF'; ctx.font = `700 34px ${FONT}`;
    ctx.fillText('BUY', 0, 2);
    ctx.restore();
    ctx.restore();

    const pTotal = getStepProgress(scene, localT, sceneDur, 0, 2);
    if (pTotal > 0.01) {
      ctx.save();
      ctx.translate(1340, 560); ctx.scale(pTotal, pTotal);
      drawRoundedCard(ctx, -200, -125, 400, 250, 26, palette.card, palette.secondary, 4);
      ctx.fillStyle = palette.muted; ctx.font = `600 28px ${MONO}`; ctx.textAlign = 'center';
      ctx.fillText(scene.sub || '1,000 × 42.50', 0, -56);
      ctx.fillStyle = palette.secondary; ctx.font = `700 62px ${MONO}`;
      ctx.fillText(scene.total || '฿42,500', 0, 18);
      const pBadge = Array.isArray(scene.steps) && scene.steps.length > 1
        ? getStepProgress(scene, localT, sceneDur, 1, 2)
        : pTotal;
      if (scene.badge && pBadge > 0.05) {
        ctx.save();
        ctx.globalAlpha = clamp01(pBadge);
        drawBadge(ctx, 0, 88, scene.badge, palette.warn, '#0F172A', 24, 24, 46);
        ctx.restore();
      }
      ctx.restore();
    }
    return;
  }

  if (mode === 'balance_scale') {
    const tiltStart = Array.isArray(scene.steps) && scene.steps.length > 0
      ? Math.max(0.2, scene.steps[0] - scene.s)
      : 1.2;
    const tiltP = springEase(localT - tiltStart, 110, 14);
    const tilt = lerp(0, 0.2, tiltP);
    ctx.save();
    ctx.translate(W / 2, 620);
    ctx.fillStyle = palette.primary;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-56, 165); ctx.lineTo(56, 165); ctx.closePath(); ctx.fill();
    ctx.rotate(tilt);
    ctx.strokeStyle = palette.ink; ctx.lineWidth = 14; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-400, 0); ctx.lineTo(400, 0); ctx.stroke();

    ctx.save(); ctx.translate(-340, -14); ctx.rotate(-tilt);
    drawRoundedCard(ctx, -180, -145, 360, 130, 20, palette.card, palette.secondary, 4);
    ctx.fillStyle = palette.secondary; ctx.font = `700 42px ${MONO}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(scene.leftLabel || '฿42,500', 0, -80);
    ctx.restore();

    ctx.save(); ctx.translate(340, -14); ctx.rotate(-tilt);
    drawRoundedCard(ctx, -195, -165, 390, 150, 20, '#3B1424', palette.danger, 5);
    ctx.fillStyle = '#FFE4E6'; ctx.font = `700 44px ${MONO}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(scene.rightLabel || '> ฿42,500', 0, -108);
    if (scene.extraLabel) {
      ctx.fillStyle = palette.danger; ctx.font = `700 30px ${FONT}`;
      ctx.fillText(scene.extraLabel, 0, -56);
    }
    ctx.restore();
    ctx.restore();
    if (scene.badge) drawBadge(ctx, W / 2, 855, scene.badge, palette.danger, '#FFFFFF', 28, 34, 58);
    return;
  }

  // two_mysteries / receipt_overflow fallback -> clean 2-card reveal
  const leftP = getStepProgress(scene, localT, sceneDur, 0, 2);
  const rightP = getStepProgress(scene, localT, sceneDur, 1, 2);
  ctx.save();
  ctx.translate(640, 560); ctx.scale(leftP, leftP);
  drawRoundedCard(ctx, -280, -195, 560, 390, 28, palette.card, palette.warn, 4);
  drawIcon(ctx, 'calendar', 0, -70, 96, palette.warn, palette.primary);
  ctx.fillStyle = palette.ink; ctx.font = `700 48px ${FONT}`; ctx.textAlign = 'center';
  ctx.fillText(scene.leftLabel || '① วันพุธ (T+2)', 0, 58);
  ctx.fillStyle = palette.muted; ctx.font = `500 30px ${FONT}`;
  ctx.fillText(scene.leftSub || 'โอนเปลี่ยนมือจริง', 0, 118);
  ctx.restore();

  ctx.save();
  ctx.translate(1280, 560); ctx.scale(rightP, rightP);
  drawRoundedCard(ctx, -280, -195, 560, 390, 28, palette.card, palette.danger, 4);
  drawIcon(ctx, 'coin', 0, -70, 96, palette.danger, palette.warn);
  ctx.fillStyle = palette.ink; ctx.font = `700 48px ${FONT}`; ctx.textAlign = 'center';
  ctx.fillText(scene.rightLabel || '② > ฿42,500', 0, 58);
  ctx.fillStyle = palette.muted; ctx.font = `500 30px ${FONT}`;
  ctx.fillText(scene.rightSub || 'ต้นทุนแฝง', 0, 118);
  ctx.restore();
}

// ── 3. pipeline_flow ──────────────────────────────────────────────────────
function renderPipelineFlow(ctx, scene, localT, sceneDur, palette) {
  drawHeader(ctx, scene, palette, localT);
  const nodes = scene.nodes || [];
  const n = Math.max(2, nodes.length);
  const marginX = 110;
  const gap = n >= 5 ? 36 : n === 4 ? 54 : 84;
  const availW = W - marginX * 2 - gap * (n - 1);
  const cardW = Math.min(380, availW / n);
  const totalW = n * cardW + (n - 1) * gap;
  const startX = (W - totalW) / 2;
  const cy = 540;
  const cardH = 290;

  // Optional phase group brackets
  (scene.groups || []).forEach((g) => {
    const x1 = startX + g.from * (cardW + gap);
    const x2 = startX + g.to * (cardW + gap) + cardW;
    const gp = easeOutCubic(seg(localT, 0.3, 0.9));
    ctx.save();
    ctx.globalAlpha = gp;
    ctx.strokeStyle = palette.secondary;
    ctx.lineWidth = 3;
    ctx.setLineDash([8, 8]);
    roundRectPath(ctx, x1 - 16, cy - cardH / 2 - 78, x2 - x1 + 32, cardH + 110, 26);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = palette.secondary;
    ctx.font = `700 24px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(g.label, (x1 + x2) / 2, cy - cardH / 2 - 42);
    ctx.restore();
  });

  // Connecting tubes
  for (let i = 0; i < n - 1; i++) {
    const x1 = startX + i * (cardW + gap) + cardW;
    const x2 = x1 + gap;
    ctx.fillStyle = isLightPalette(palette) ? 'rgba(15,23,42,0.12)' : 'rgba(255,255,255,0.16)';
    roundRectPath(ctx, x1, cy - 10, gap, 20, 10);
    ctx.fill();
    // Moving capsule flowing calmly along the pipeline
    const segP = clamp01(getStepProgress(scene, localT, sceneDur, i + 1, n));
    if (segP > 0 && segP < 0.99) {
      drawGlowDot(ctx, lerp(x1, x2, segP), cy, 11, palette.warn);
    } else if (segP >= 0.99) {
      const loopU = ((localT * 0.45 + i * 0.25) % 1);
      ctx.fillStyle = palette.primary;
      ctx.globalAlpha = 0.65;
      ctx.beginPath(); ctx.arc(lerp(x1 + 8, x2 - 8, loopU), cy, 6, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  nodes.forEach((node, i) => {
    const p = getStepProgress(scene, localT, sceneDur, i, n);
    const nx = startX + i * (cardW + gap) + cardW / 2;
    const col = node.color ? toneColor(palette, node.color) : (i % 2 === 0 ? palette.primary : palette.secondary);
    if (p <= 0.01) return;
    ctx.save();
    ctx.translate(nx, cy);
    ctx.scale(lerp(0.88, 1, p), lerp(0.88, 1, p));
    ctx.globalAlpha = clamp01(p * 1.4);
    drawRoundedCard(ctx, -cardW / 2, -cardH / 2, cardW, cardH, 24, palette.card, col, 4);

    // Step number pill
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(-cardW / 2 + 34, -cardH / 2 + 34, 20, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#0F172A'; ctx.font = `700 22px ${MONO}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), -cardW / 2 + 34, -cardH / 2 + 35);

    drawIcon(ctx, node.icon || 'exchange', 0, -56, 76, col, palette.warn);
    ctx.fillStyle = palette.ink;
    ctx.font = `700 ${n >= 5 ? 28 : 34}px ${FONT}`;
    drawAutoWrapText(ctx, node.label || '', 0, 32, cardW - 40, 38, 2);

    if (node.sub) {
      ctx.fillStyle = palette.muted;
      ctx.font = `500 ${n >= 5 ? 20 : 23}px ${FONT}`;
      drawAutoWrapText(ctx, node.sub, 0, 92, cardW - 36, 28, 2);
    }
    ctx.restore();
  });

  if (scene.note) {
    const np = easeOutCubic(seg(localT, 0.8, 1.4));
    ctx.save(); ctx.globalAlpha = np;
    drawBadge(ctx, W / 2, 830, scene.note, 'rgba(255,255,255,0.1)', palette.warn, 28, 36, 58);
    ctx.restore();
  }
}

// ── 4. order_book ─────────────────────────────────────────────────────────
function renderOrderBook(ctx, scene, localT, sceneDur, palette) {
  drawHeader(ctx, scene, palette, localT);
  const asks = scene.asks || [];
  const bids = scene.bids || [];
  const rowH = 74;
  const gap = 10;
  const bookX = 330;
  const bookW = 1260;
  let y = 262;

  const drawRow = (r, side, idx, swept) => {
    const col = side === 'ask' ? palette.danger : palette.secondary;
    const bgBar = swept ? 'rgba(251, 191, 36, 0.35)' : (side === 'ask' ? 'rgba(251, 113, 133, 0.28)' : 'rgba(45, 212, 191, 0.28)');
    const p = clamp01(getStepProgress(scene, localT, sceneDur, idx, asks.length + bids.length));
    const yy = y;
    y += rowH + gap;
    ctx.save();
    ctx.globalAlpha = 0.25 + p * 0.75;
    drawRoundedCard(ctx, bookX, yy, bookW, rowH, 14, palette.card, swept ? palette.warn : col, swept ? 4 : 2);
    // Horizontal depth bar
    ctx.fillStyle = bgBar;
    roundRectPath(ctx, bookX + 3, yy + 3, (bookW - 6) * clamp01((r.pct || 50) / 100) * p, rowH - 6, 11);
    ctx.fill();
    ctx.fillStyle = col;
    ctx.font = `700 22px ${MONO}`;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(side === 'ask' ? 'ASK (ขาย)' : 'BID (ซื้อ)', bookX + 28, yy + rowH / 2);
    ctx.fillStyle = palette.ink;
    ctx.font = `700 36px ${MONO}`;
    ctx.fillText(r.price, bookX + 260, yy + rowH / 2);
    ctx.fillStyle = palette.muted;
    ctx.font = `600 30px ${MONO}`;
    ctx.textAlign = 'right';
    ctx.fillText(`${r.qty} หุ้น${swept ? '  ← กวาด!' : ''}`, bookX + bookW - 30, yy + rowH / 2);
    ctx.restore();
  };

  asks.forEach((r, i) => {
    const swept = scene.sweepLevels && (asks.length - 1 - i) < scene.sweepLevels && localT > sceneDur * 0.45;
    drawRow(r, 'ask', i, swept);
  });

  // Spread gap pill
  y += 6;
  drawBadge(ctx, W / 2, y + 26, `SPREAD  ${scene.spread || '0.25 บาท · 58.8 bps'}`, palette.warn, '#0F172A', 28, 38, 56);
  y += 66;

  bids.forEach((r, i) => drawRow(r, 'bid', asks.length + i, false));

  if (scene.modeLabel) {
    drawBadge(ctx, W / 2, 878, scene.modeLabel, palette.primary, isLightPalette(palette) ? '#FFFFFF' : '#0F172A', 26, 32, 50);
  }
}

// ── 5. price_chart ────────────────────────────────────────────────────────
function renderPriceChart(ctx, scene, localT, sceneDur, palette) {
  drawHeader(ctx, scene, palette, localT);
  const x0 = 260, y0 = 270, cw = 1400, ch = 480;
  drawRoundedCard(ctx, x0 - 40, y0 - 30, cw + 80, ch + 100, 24, palette.card, palette.cardBorder, 2.5);

  const pts1 = scene.points || [100, 102, 105, 104, 35, 36, 38];
  const pts2 = scene.points2 || null;
  const all = pts2 ? pts1.concat(pts2) : pts1;
  const minV = Math.min(...all) * 0.9;
  const maxV = Math.max(...all) * 1.08;
  const mapX = (i, len) => x0 + 60 + (i / Math.max(1, len - 1)) * (cw - 120);
  const mapY = (v) => y0 + ch - 40 - ((v - minV) / Math.max(0.001, maxV - minV)) * (ch - 80);

  // Horizontal grid lines
  ctx.strokeStyle = isLightPalette(palette) ? 'rgba(15,23,42,0.10)' : 'rgba(255,255,255,0.08)'; ctx.lineWidth = 2;
  for (let i = 0; i < 4; i++) {
    const gy = y0 + 40 + (i / 3) * (ch - 80);
    ctx.beginPath(); ctx.moveTo(x0 + 40, gy); ctx.lineTo(x0 + cw - 40, gy); ctx.stroke();
  }
  ctx.strokeStyle = isLightPalette(palette) ? 'rgba(15,23,42,0.35)' : 'rgba(255,255,255,0.32)'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(x0 + 40, y0 + ch - 40); ctx.lineTo(x0 + cw - 40, y0 + ch - 40); ctx.stroke();

  if (scene.yLabels && scene.yLabels.length >= 2) {
    ctx.fillStyle = palette.muted; ctx.font = `600 24px ${MONO}`; ctx.textAlign = 'right';
    ctx.fillText(scene.yLabels[1], x0 + 26, y0 + 48);
    ctx.fillText(scene.yLabels[0], x0 + 26, y0 + ch - 34);
  }

  // Event line
  if (typeof scene.eventIdx === 'number') {
    const ex = mapX(scene.eventIdx, pts1.length);
    const evStart = Array.isArray(scene.steps) && scene.steps.length > 0
      ? Math.max(0.1, scene.steps[0] - scene.s)
      : 0.5;
    const ep = easeOutCubic(seg(localT, evStart, evStart + 0.8));
    ctx.save();
    ctx.globalAlpha = ep;
    ctx.strokeStyle = palette.warn; ctx.lineWidth = 4; ctx.setLineDash([10, 8]);
    ctx.beginPath(); ctx.moveTo(ex, y0 + 18); ctx.lineTo(ex, y0 + ch - 40); ctx.stroke();
    ctx.setLineDash([]);
    if (scene.eventLabel) drawBadge(ctx, ex, y0 + 8, scene.eventLabel, palette.warn, '#0F172A', 24, 24, 46);
    ctx.restore();
  }

  const drawSeries = (arr, color, dashed, p) => {
    const count = Math.max(1, (arr.length - 1) * p);
    ctx.save();
    ctx.strokeStyle = color; ctx.lineWidth = dashed ? 6 : 8;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (dashed) ctx.setLineDash([14, 10]);
    ctx.beginPath();
    ctx.moveTo(mapX(0, arr.length), mapY(arr[0]));
    const full = Math.floor(count);
    for (let i = 1; i <= full && i < arr.length; i++) {
      ctx.lineTo(mapX(i, arr.length), mapY(arr[i]));
    }
    const frac = count - full;
    if (full < arr.length - 1 && frac > 0) {
      ctx.lineTo(
        lerp(mapX(full, arr.length), mapX(full + 1, arr.length), frac),
        lerp(mapY(arr[full]), mapY(arr[full + 1]), frac)
      );
    }
    ctx.stroke();
    ctx.restore();
  };

  const p1 = easeInOutCubic(seg(localT, 0.3, Math.min(3.2, sceneDur * 0.45)));
  drawSeries(pts1, pts2 ? palette.danger : palette.primary, Boolean(pts2), p1);

  if (pts2) {
    const s2Start = Array.isArray(scene.steps) && scene.steps.length > 1
      ? Math.max(0.2, scene.steps[1] - scene.s)
      : Math.min(1.6, sceneDur * 0.28);
    const p2 = easeInOutCubic(seg(localT, s2Start, Math.min(sceneDur - 0.5, s2Start + 2.8)));
    if (p2 > 0) drawSeries(pts2, palette.secondary, false, p2);
  }

  // Legend chips
  let lx = x0 + 60;
  if (scene.label1) {
    drawBadge(ctx, lx + 140, y0 + ch + 30, scene.label1, pts2 ? palette.danger : palette.primary, isLightPalette(palette) ? '#FFFFFF' : '#0F172A', 22, 24, 42);
    lx += 330;
  }
  if (pts2 && scene.label2) {
    drawBadge(ctx, lx + 160, y0 + ch + 30, scene.label2, palette.secondary, isLightPalette(palette) ? '#FFFFFF' : '#0F172A', 22, 24, 42);
  }

  if (scene.callout) {
    drawBadge(ctx, W / 2, 872, scene.callout, palette.warn, '#0F172A', 28, 34, 56);
  }
}

// ── 6. cost_bars ──────────────────────────────────────────────────────────
function renderCostBars(ctx, scene, localT, sceneDur, palette) {
  drawHeader(ctx, scene, palette, localT);
  const bars = scene.bars || [];
  const n = Math.max(1, bars.length);
  const startY = bars.length <= 3 ? 330 : 275;
  const rowStep = bars.length <= 3 ? 138 : bars.length === 4 ? 116 : 96;
  const barX = 560, barW = 940, barH = Math.min(58, rowStep - 40);

  bars.forEach((b, i) => {
    const p = clamp01(getStepProgress(scene, localT, sceneDur, i, n));
    const yy = startY + i * rowStep;
    const col = toneColor(palette, b.color || (i === 0 ? 'danger' : i === 1 ? 'warn' : 'primary'));
    ctx.save();
    ctx.globalAlpha = 0.2 + p * 0.8;

    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillStyle = palette.ink; ctx.font = `700 32px ${FONT}`;
    ctx.fillText(b.label, barX - 30, yy + barH / 2 - (b.sub ? 15 : 0));
    if (b.sub) {
      ctx.fillStyle = palette.muted; ctx.font = `500 22px ${FONT}`;
      ctx.fillText(b.sub, barX - 30, yy + barH / 2 + 23);
    }

    ctx.fillStyle = 'rgba(255,255,255,0.1)';
    roundRectPath(ctx, barX, yy, barW, barH, 14); ctx.fill();
    ctx.fillStyle = col;
    const fw = Math.max(18, (barW * clamp01((b.pct || 0) / 100)) * easeOutCubic(p));
    roundRectPath(ctx, barX, yy, fw, barH, 14); ctx.fill();

    ctx.textAlign = 'left';
    ctx.fillStyle = col; ctx.font = `700 34px ${MONO}`;
    ctx.fillText(b.valueText || '', barX + barW + 28, yy + barH / 2);
    ctx.restore();
  });

  if (scene.summary) {
    drawBadge(ctx, W / 2, 858, scene.summary, palette.secondary, isLightPalette(palette) ? '#FFFFFF' : '#0F172A', 30, 42, 62);
  }
}

// ── 7. compare_split ──────────────────────────────────────────────────────
function renderCompareSplit(ctx, scene, localT, sceneDur, palette) {
  drawHeader(ctx, scene, palette, localT);
  const drawSide = (side, cx, idx) => {
    if (!side) return;
    const p = getStepProgress(scene, localT, sceneDur, idx, 2);
    const col = toneColor(palette, side.tone || (idx === 0 ? 'primary' : 'secondary'));
    const cw = 680, ch = 560;
    ctx.save();
    ctx.translate(cx, 548);
    ctx.scale(lerp(0.92, 1, p), lerp(0.92, 1, p));
    ctx.globalAlpha = clamp01(p * 1.4);
    drawRoundedCard(ctx, -cw / 2, -ch / 2, cw, ch, 28, palette.card, col, 4);

    drawIcon(ctx, side.icon || (side.tone === 'bad' ? 'trap' : 'check'), -cw / 2 + 78, -ch / 2 + 78, 72, col, palette.warn);
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillStyle = palette.ink; ctx.font = `700 40px ${FONT}`;
    ctx.fillText(side.label || '', -cw / 2 + 136, -ch / 2 + 78);

    if (side.tag) {
      drawBadge(ctx, cw / 2 - 110, -ch / 2 + 78, side.tag, col, isLightPalette(palette) ? '#FFFFFF' : '#0F172A', 22, 22, 42);
    }

    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(-cw / 2 + 40, -ch / 2 + 140, cw - 80, 2);

    const list = (side.items || []).slice(0, 4);
    const bodyTop = -ch / 2 + 158;
    const bodyH = ch - 190;
    const rowH = Math.min(104, bodyH / Math.max(1, list.length));
    const listOffset = (bodyH - rowH * list.length) / 2;
    list.forEach((it, j) => {
      const iy = bodyTop + listOffset + j * rowH + rowH / 2;
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      roundRectPath(ctx, -cw / 2 + 40, iy - 36, cw - 80, 74, 16); ctx.fill();
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(-cw / 2 + 72, iy + 1, 9, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = palette.ink;
      ctx.font = `600 30px ${FONT}`;
      drawAutoWrapText(ctx, it, -cw / 2 + 98, iy + 2, cw - 156, 34, 2);
    });
    ctx.restore();
  };

  drawSide(scene.left, 560, 0);
  drawSide(scene.right, 1360, 1);

  const badgeP = easeOutCubic(seg(localT, 0.35, 0.9));
  ctx.save(); ctx.globalAlpha = badgeP;
  ctx.fillStyle = palette.warn;
  ctx.beginPath(); ctx.arc(W / 2, 548, 46, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#0F172A'; ctx.font = `700 30px ${MONO}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(scene.centerBadge || 'VS', W / 2, 550);
  ctx.restore();
}

// ── 8. formula_visual ─────────────────────────────────────────────────────
function renderFormulaVisual(ctx, scene, localT, sceneDur, palette) {
  drawHeader(ctx, scene, palette, localT);
  const terms = scene.terms || [];
  const cy = 415;
  ctx.font = `700 36px ${MONO}`;
  const gap = 22;
  const widths = terms.map((tm) => tm.tone === 'op' ? 54 : Math.max(120, ctx.measureText(tm.text).width + 54));
  const totalW = widths.reduce((a, b) => a + b, 0) + gap * Math.max(0, terms.length - 1);
  const scaleFit = totalW > 1720 ? 1720 / totalW : 1;

  ctx.save();
  ctx.translate(W / 2, cy);
  ctx.scale(scaleFit, scaleFit);
  let x = -totalW / 2;
  terms.forEach((tm, i) => {
    const p = getStepProgress(scene, localT, sceneDur, i, terms.length);
    const w = widths[i];
    const cx = x + w / 2;
    x += w + gap;
    if (p <= 0.01) return;
    ctx.save();
    ctx.translate(cx, 0); ctx.scale(p, p);
    if (tm.tone === 'op') {
      ctx.fillStyle = palette.muted;
      ctx.font = `700 44px ${MONO}`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(tm.text, 0, 2);
    } else {
      const col = toneColor(palette, tm.tone || 'primary');
      drawRoundedCard(ctx, -w / 2, -52, w, 104, 20, palette.card, col, 4);
      ctx.fillStyle = tm.tone === 'danger' ? '#FFE4E6' : palette.ink;
      ctx.font = `700 34px ${MONO}`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(tm.text, 0, 2);
    }
    ctx.restore();
  });
  ctx.restore();

  if (scene.result) {
    const resStart = Array.isArray(scene.steps) && scene.steps.length > terms.length
      ? Math.max(0.2, scene.steps[terms.length] - scene.s)
      : Math.min(1.4, sceneDur * 0.3);
    const rp = easeOutCubic(seg(localT, resStart, resStart + 0.7));
    ctx.save(); ctx.globalAlpha = rp;
    drawBadge(ctx, W / 2, 575, scene.result, palette.secondary, isLightPalette(palette) ? '#FFFFFF' : '#0F172A', 40, 48, 76);
    ctx.restore();
  }

  if (scene.example) {
    const exStart = Array.isArray(scene.steps) && scene.steps.length > terms.length + 1
      ? Math.max(0.3, scene.steps[terms.length + 1] - scene.s)
      : Math.min(2.0, sceneDur * 0.4);
    const ep = easeOutCubic(seg(localT, exStart, exStart + 0.7));
    ctx.save(); ctx.globalAlpha = ep;
    drawRoundedCard(ctx, W / 2 - 540, 662, 1080, 128, 22, palette.card, palette.warn, 3);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = palette.warn; ctx.font = `700 24px ${FONT}`;
    ctx.fillText(scene.example.label || 'ตัวอย่าง', W / 2, 700);
    ctx.fillStyle = palette.ink; ctx.font = `700 34px ${MONO}`;
    ctx.fillText(scene.example.text || '', W / 2, 750);
    ctx.restore();
  }

  if (scene.trapNote) {
    drawBadge(ctx, W / 2, 858, scene.trapNote, '#7F1D1D', '#FECACA', 26, 36, 54);
  }
}

// ── 9. timeline_jump ──────────────────────────────────────────────────────
function renderTimelineJump(ctx, scene, localT, sceneDur, palette) {
  drawHeader(ctx, scene, palette, localT);
  const items = scene.items || [];
  const n = Math.max(2, items.length);
  const xStart = 200, xEnd = W - 200;
  const cy = 540;
  const stepX = (xEnd - xStart) / (n - 1);

  // Track line — synced cleanly to explicit scene.steps timestamps when provided
  ctx.fillStyle = isLightPalette(palette) ? 'rgba(15,23,42,0.12)' : 'rgba(255,255,255,0.16)';
  roundRectPath(ctx, xStart, cy - 6, xEnd - xStart, 12, 6);
  ctx.fill();

  const stepRel = Array.from({ length: n }, (_, i) => {
    if (Array.isArray(scene.steps) && scene.steps.length > i) {
      return Math.max(0.1, scene.steps[i] - scene.s);
    }
    return (i / Math.max(1, n - 1)) * Math.max(2.0, sceneDur * 0.58) + 0.15;
  });

  let prog = 0;
  if (localT >= stepRel[n - 1]) prog = 1;
  else if (localT > stepRel[0]) {
    for (let i = 0; i < n - 1; i++) {
      if (localT >= stepRel[i] && localT <= stepRel[i + 1]) {
        const segP = easeInOutCubic(seg(localT, stepRel[i], stepRel[i + 1]));
        prog = (i + segP) / (n - 1);
        break;
      }
    }
  }
  const activePos = xStart + (xEnd - xStart) * prog;
  ctx.fillStyle = palette.primary;
  roundRectPath(ctx, xStart, cy - 6, Math.max(0, activePos - xStart), 12, 6);
  ctx.fill();

  items.forEach((it, i) => {
    const nx = xStart + i * stepX;
    const reached = localT >= stepRel[i];
    const isHi = scene.highlightIdx === i;
    const col = toneColor(palette, it.tone || (isHi ? 'danger' : reached ? 'primary' : 'muted'));

    ctx.save();
    ctx.fillStyle = reached ? col : palette.card;
    ctx.strokeStyle = isHi ? palette.warn : col;
    ctx.lineWidth = isHi ? 7 : 4;
    ctx.beginPath(); ctx.arc(nx, cy, isHi ? 42 : 30, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

    ctx.fillStyle = reached ? '#0F172A' : palette.muted;
    ctx.font = `700 ${isHi ? 28 : 22}px ${MONO}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), nx, cy + 1);

    // Label card above/below alternating for crisp zero-overlap breathing room
    const above = i % 2 === 0;
    const ly = above ? cy - 115 : cy + 115;
    drawRoundedCard(ctx, nx - 135, ly - 52, 270, 104, 18, palette.card, reached ? col : palette.cardBorder, isHi ? 4 : 2.5);
    ctx.fillStyle = palette.ink; ctx.font = `700 28px ${FONT}`;
    ctx.fillText(it.label || '', nx, ly - (it.sub ? 14 : 0));
    if (it.sub) {
      ctx.fillStyle = palette.muted; ctx.font = `500 22px ${FONT}`;
      ctx.fillText(it.sub, nx, ly + 22);
    }
    ctx.restore();
  });

  // Hopping glow dot
  const hopArc = Math.abs(Math.sin(prog * (n - 1) * Math.PI)) * 34;
  drawGlowDot(ctx, activePos, cy - hopArc, 14, palette.warn);

  if (scene.badge) {
    drawBadge(ctx, W / 2, 854, scene.badge, palette.warn, '#0F172A', 30, 40, 60);
  }
}

// ── 10. cycle_loop (loop | layers | trap) ─────────────────────────────────
function renderCycleLoop(ctx, scene, localT, sceneDur, palette) {
  drawHeader(ctx, scene, palette, localT);
  const v = scene.variant || 'loop';

  if (v === 'trap') {
    const items = scene.items || [];
    const startY = 300;
    const stepY = items.length <= 2 ? 175 : items.length === 3 ? 146 : 122;
    items.forEach((it, i) => {
      const p = clamp01(getStepProgress(scene, localT, sceneDur, i, items.length));
      const yy = startY + i * stepY;
      ctx.save();
      ctx.globalAlpha = p;
      ctx.translate((1 - p) * 24, 0);
      drawRoundedCard(ctx, 260, yy, 1400, stepY - 26, 22, '#2F1422', palette.danger, 4);
      drawIcon(ctx, 'trap', 345, yy + (stepY - 26) / 2, 62, palette.danger, palette.warn);
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#FFE4E6'; ctx.font = `700 34px ${FONT}`;
      ctx.fillText(it.label || '', 415, yy + (stepY - 26) / 2 - (it.fix ? 18 : 0));
      if (it.fix) {
        ctx.fillStyle = palette.secondary; ctx.font = `600 26px ${FONT}`;
        ctx.fillText(`→ ${it.fix}`, 415, yy + (stepY - 26) / 2 + 22);
      }
      ctx.restore();
    });
    return;
  }

  if (v === 'layers') {
    const layers = scene.layers || [];
    const n = Math.max(1, layers.length);
    layers.forEach((ly, i) => {
      const p = clamp01(getStepProgress(scene, localT, sceneDur, i, n));
      const lw = 1320 - i * 180;
      const lh = 104;
      const lx = (W - lw) / 2;
      const lyy = 290 + i * 134;
      const col = ly.color ? toneColor(palette, ly.color) : (i % 2 === 0 ? palette.primary : palette.secondary);
      ctx.save();
      ctx.globalAlpha = p;
      drawRoundedCard(ctx, lx, lyy, lw, lh, 22, palette.card, col, 4);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = palette.ink; ctx.font = `700 34px ${FONT}`;
      ctx.fillText(ly.label || '', W / 2, lyy + lh / 2 - (ly.sub ? 15 : 0));
      if (ly.sub) {
        ctx.fillStyle = palette.muted; ctx.font = `500 24px ${FONT}`;
        ctx.fillText(ly.sub, W / 2, lyy + lh / 2 + 22);
      }
      ctx.restore();
    });
    return;
  }

  // Default: orbital arbitrage loop
  const nodes = scene.nodes || [];
  const n = Math.max(2, nodes.length);
  const cx = W / 2, cy = 560, rx = 430, ry = 210;
  ctx.save();
  ctx.strokeStyle = isLightPalette(palette) ? 'rgba(15,23,42,0.16)' : 'rgba(255,255,255,0.22)'; ctx.lineWidth = 6; ctx.setLineDash([12, 12]);
  ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.setLineDash([]);
  // Calm orbiting glow orbs
  const ang1 = localT * 0.65;
  drawGlowDot(ctx, cx + Math.cos(ang1) * rx, cy + Math.sin(ang1) * ry, 12, palette.warn);
  drawGlowDot(ctx, cx + Math.cos(ang1 + Math.PI) * rx, cy + Math.sin(ang1 + Math.PI) * ry, 12, palette.secondary);
  ctx.restore();

  if (scene.centerText) {
    drawBadge(ctx, cx, cy, scene.centerText, palette.warn, '#0F172A', 30, 38, 60);
  }

  nodes.forEach((nd, i) => {
    const np = clamp01(getStepProgress(scene, localT, sceneDur, i, n));
    if (np <= 0.01) return;
    const ang = -Math.PI / 2 + (i / n) * Math.PI * 2;
    const nx = cx + Math.cos(ang) * rx;
    const ny = cy + Math.sin(ang) * ry;
    const col = i === 0 ? palette.primary : i === 1 ? palette.secondary : palette.warn;
    ctx.save();
    ctx.translate(nx, ny);
    ctx.scale(lerp(0.88, 1, np), lerp(0.88, 1, np));
    ctx.globalAlpha = np;
    drawRoundedCard(ctx, -165, -86, 330, 172, 24, palette.card, col, 4);
    drawIcon(ctx, nd.icon || 'etf', 0, -32, 56, col, palette.warn);
    ctx.fillStyle = palette.ink; ctx.font = `700 30px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(nd.label || '', 0, 26);
    if (nd.sub) {
      ctx.fillStyle = palette.muted; ctx.font = `500 22px ${FONT}`;
      ctx.fillText(nd.sub, 0, 60);
    }
    ctx.restore();
  });
}

const ARCHETYPES = {
  hook_hero: renderHookHero,
  story_action: renderStoryAction,
  pipeline_flow: renderPipelineFlow,
  order_book: renderOrderBook,
  price_chart: renderPriceChart,
  cost_bars: renderCostBars,
  compare_split: renderCompareSplit,
  formula_visual: renderFormulaVisual,
  timeline_jump: renderTimelineJump,
  cycle_loop: renderCycleLoop,
  ...TECH_ARCHETYPES,
};

// Resolve palette from scene.act or scene.theme / scene.stylePreset
function resolvePalette(scene) {
  // Support both "theme" and "stylePreset" for the new clean-whiteboard style
  const themeKey = scene.theme || scene.stylePreset || scene.act;
  return ACT_PALETTES[themeKey] || ACT_PALETTES.navy;
}

// Check if subtitles are enabled for the storyboard
export function hasSubtitles(storyboard) {
  return Boolean(
    (Array.isArray(storyboard.subtitles) && storyboard.subtitles.length > 0) ||
    storyboard.subtitlesFile
  );
}

// Get subtitle safe bottom margin (content should stay above this Y)
export function getSubtitleSafeY(storyboard) {
  return hasSubtitles(storyboard) ? (H - SUBTITLE_SAFE_BOTTOM) : H;
}

const CUSTOM_SCENES = new Map();
export function registerCustomScene(modPath, mod) { CUSTOM_SCENES.set(modPath, mod); }
export function clearCustomScenes() { CUSTOM_SCENES.clear(); }

function computeCamera(scene, localT) {
  if (!Array.isArray(scene.camera) || !scene.camera.length) {
    return { x: W / 2, y: H / 2, zoom: 1 };
  }
  const kfs = scene.camera
    .map((k) => ({
      at: k.at >= scene.s ? k.at - scene.s : k.at,
      x: k.x ?? W / 2,
      y: k.y ?? H / 2,
      zoom: k.zoom ?? 1,
      ease: k.ease || 'ease',
    }))
    .sort((a, b) => a.at - b.at);
  if (localT <= kfs[0].at) return kfs[0];
  if (localT >= kfs[kfs.length - 1].at) return kfs[kfs.length - 1];
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i];
    const b = kfs[i + 1];
    if (localT <= b.at) {
      const raw = seg(localT, a.at, b.at);
      const p = b.ease === 'spring'
        ? spring(localT - a.at, { stiffness: 120, damping: 20 })
        : easeInOutCubic(raw);
      return {
        x: lerp(a.x, b.x, p),
        y: lerp(a.y, b.y, p),
        zoom: lerp(a.zoom, b.zoom, p),
      };
    }
  }
  return kfs[kfs.length - 1];
}

function drawSceneBody(ctx, scene, localT, sceneDur, palette, env) {
  const cam = computeCamera(scene, localT);
  ctx.save();
  if (cam.zoom !== 1 || cam.x !== W / 2 || cam.y !== H / 2) {
    ctx.translate(W / 2, H / 2);
    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-cam.x, -cam.y);
  }
  if (scene.type === 'custom') {
    const mod = CUSTOM_SCENES.get(scene.module);
    if (!mod || typeof mod.render !== 'function') {
      throw new Error(`Custom scene module not loaded: ${scene.module}`);
    }
    mod.render(ctx, scene, localT, sceneDur, palette, env);
  } else {
    const fn = ARCHETYPES[scene.type] || renderHookHero;
    fn(ctx, scene, localT, sceneDur, palette, env);
  }
  ctx.restore();
}

export function renderFrame(ctx, storyboard, globalT, envExtras = {}) {
  const scenes = storyboard.scenes || [];
  if (!scenes.length) return;

  // Binary search active scene
  let lo = 0, hi = scenes.length - 1, idx = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (globalT >= scenes[mid].s) { idx = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  const scene = scenes[idx];
  const sceneDur = Math.max(0.1, scene.e - scene.s);
  const localT = clamp01((globalT - scene.s) / sceneDur) * sceneDur;
  const palette = resolvePalette(scene);
  const progressRatio = globalT / Math.max(1, storyboard.duration || scenes[scenes.length - 1].e);
  
  // Calculate subtitle safe zone
  const subtitlesEnabled = hasSubtitles(storyboard);
  const subtitleSafeY = getSubtitleSafeY(storyboard);
  const env = { subtitleSafeY, subtitlesEnabled, globalT, ...envExtras };

  drawCalmStage(ctx, palette, globalT, scene.chapter || '', progressRatio, subtitlesEnabled);

  const trans = scene.transition || 'fade';
  const transDur = 0.35;
  if (trans === 'cut') {
    drawSceneBody(ctx, scene, localT, sceneDur, palette, env);
  } else if (trans === 'crossdissolve' && idx > 0 && localT < transDur) {
    const prev = scenes[idx - 1];
    const prevDur = Math.max(0.1, prev.e - prev.s);
    const prevPalette = resolvePalette(prev);
    const p = easeInOutCubic(seg(localT, 0, transDur));
    ctx.save();
    ctx.globalAlpha = 1 - p;
    drawSceneBody(ctx, prev, prevDur, prevDur, prevPalette, env);
    ctx.restore();
    ctx.save();
    ctx.globalAlpha = p;
    drawSceneBody(ctx, scene, localT, sceneDur, palette, env);
    ctx.restore();
  } else if (trans === 'slide' && idx > 0 && localT < transDur) {
    const prev = scenes[idx - 1];
    const prevDur = Math.max(0.1, prev.e - prev.s);
    const prevPalette = resolvePalette(prev);
    const p = easeInOutCubic(seg(localT, 0, transDur));
    ctx.save();
    ctx.translate(-W * p, 0);
    drawSceneBody(ctx, prev, prevDur, prevDur, prevPalette, env);
    ctx.restore();
    ctx.save();
    ctx.translate(W * (1 - p), 0);
    drawSceneBody(ctx, scene, localT, sceneDur, palette, env);
    ctx.restore();
  } else {
    // Subtle calm crossfade on scene boundary (first 0.28s)
    const enterAlpha = trans === 'fade' ? easeOutCubic(seg(localT, 0, 0.28)) : 1;
    ctx.save();
    ctx.globalAlpha = enterAlpha;
    drawSceneBody(ctx, scene, localT, sceneDur, palette, env);
    ctx.restore();
  }
  
  // Render subtitles if enabled (always on top, after scene content)
  if (storyboard.subtitles && Array.isArray(storyboard.subtitles) && storyboard.subtitles.length > 0) {
    renderSubtitle(ctx, storyboard.subtitles, globalT);
  }
}
