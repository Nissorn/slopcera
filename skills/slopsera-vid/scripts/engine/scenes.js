// The two scene types of a lesson video: a title, and a card that reveals sentences and equations as they are said.
import {
  W, FONT, PALETTE, SUBTITLE_SAFE_BOTTOM, H,
  seg, easeOutCubic, roundRectPath, drawRoundedCard, drawCalmStage, layoutText, drawTextBlock, renderSubtitle,
} from './primitives.js';
import { drawMath, mathBox } from './mathtype.js';
import { probeGroup, probeIssue } from './probe.js';

const PANEL = { x: 72, y: 156, w: 1776, bottom: H - SUBTITLE_SAFE_BOTTOM - 25 };
const TEXT_W = PANEL.w - 130;
const ITEM_GAP = 30;

function renderTitle(ctx, scene, localT) {
  ctx.save();
  ctx.globalAlpha *= easeOutCubic(seg(localT, 0, 0.6));
  const title = layoutText(ctx, scene.title, { maxW: 1500, size: 72, minSize: 40, maxLines: 4, weight: 700 });
  const top = 470 - title.h / 2;
  drawTextBlock(ctx, title, W / 2, top, PALETTE.ink, 'center');
  ctx.fillStyle = PALETTE.primary;
  roundRectPath(ctx, W / 2 - 60, top + title.h + 34, 120, 8, 4);
  ctx.fill();
  if (scene.sub) {
    const sub = layoutText(ctx, scene.sub, { maxW: 1500, size: 32, minSize: 24, maxLines: 2, weight: 500 });
    drawTextBlock(ctx, sub, W / 2, top + title.h + 74, PALETTE.muted, 'center');
  }
  ctx.restore();
}

/** Wraps runs of text and inline math into lines. A word and the math glued to it stay together. */
function layoutRuns(ctx, runs, size) {
  const font = `500 ${size}px ${FONT}`;
  const words = [];
  let word = [];
  const end = () => {
    if (word.length) words.push(word);
    word = [];
  };
  for (const run of runs) {
    if (run.math) {
      const box = mathBox(ctx, run.s, { size });
      word.push({ ...run, w: box.w, asc: box.asc, desc: box.desc });
      continue;
    }
    for (const piece of run.s.split(/(\s+)/)) {
      if (/^\s+$/.test(piece)) end();
      else if (piece) {
        ctx.font = font;
        word.push({ math: false, s: piece, w: ctx.measureText(piece).width, asc: size * 0.95, desc: size * 0.35 });
      }
    }
  }
  end();

  ctx.font = font;
  const space = ctx.measureText(' ').width;
  const lines = [];
  let line = null;
  for (const parts of words) {
    const w = parts.reduce((sum, p) => sum + p.w, 0);
    if (!line || line.w + space + w > TEXT_W) {
      line = { words: [], w: -space, asc: size * 0.95, desc: size * 0.35 };
      lines.push(line);
    }
    line.words.push(parts);
    line.w += space + w;
    for (const p of parts) {
      line.asc = Math.max(line.asc, p.asc);
      line.desc = Math.max(line.desc, p.desc);
    }
  }
  return {
    font,
    space,
    lines,
    w: Math.max(0, ...lines.map((l) => l.w)),
    h: lines.reduce((sum, l) => sum + l.asc + l.desc + 6, 0),
  };
}

function layoutItem(ctx, item, size) {
  if (item.equation !== undefined) {
    const box = mathBox(ctx, item.equation, { size: Math.round(size * 1.25) });
    return { equation: item.equation, size: Math.round(size * 1.25), box, w: box.w, h: box.asc + box.desc };
  }
  return layoutRuns(ctx, item.runs, size);
}

function drawItem(ctx, lay, x, y) {
  if (lay.equation !== undefined) {
    drawMath(ctx, lay.equation, W / 2, y + lay.box.asc, { size: lay.size, color: PALETTE.ink, align: 'center' });
    return;
  }
  let baseline = y;
  for (const line of lay.lines) {
    baseline += line.asc;
    probeGroup('line', () => {
      let at = x;
      for (const parts of line.words) {
        for (const p of parts) {
          if (p.math) drawMath(ctx, p.s, at, baseline, { size: parseInt(lay.font.split(' ')[1], 10), color: PALETTE.ink });
          else {
            ctx.font = lay.font;
            ctx.fillStyle = PALETTE.ink;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'alphabetic';
            ctx.fillText(p.s, at, baseline);
          }
          at += p.w;
        }
        at += lay.space;
      }
    });
    baseline += line.desc + 6;
  }
}

function renderCard(ctx, scene, localT) {
  const title = layoutText(ctx, scene.title, { maxW: 1740, size: 46, minSize: 30, maxLines: 1, weight: 700 });
  ctx.fillStyle = PALETTE.primary;
  roundRectPath(ctx, 72, 64, 8, 60, 4);
  ctx.fill();
  drawTextBlock(ctx, title, 100, 94 - title.h / 2, PALETTE.ink);

  const height = PANEL.bottom - PANEL.y;
  drawRoundedCard(ctx, PANEL.x, PANEL.y, PANEL.w, height, 24, PALETTE.card, PALETTE.cardBorder);

  let items;
  let total;
  for (let size = 46; ; size -= 2) {
    items = scene.items.map((item) => layoutItem(ctx, item, size));
    total = items.reduce((sum, i) => sum + i.h, 0) + ITEM_GAP * (items.length - 1);
    const fits = total <= height - 60 && items.every((i) => i.w <= TEXT_W);
    if (fits) break;
    if (size <= 28) {
      probeIssue(`${scene.items.map((i) => i.id).join(', ')}: does not fit on screen`);
      break;
    }
  }

  const at = scene.s + localT;
  const shown = scene.steps.filter((s) => s <= at).length - 1;
  let y = PANEL.y + (height - total) / 2;
  items.forEach((lay, i) => {
    const p = easeOutCubic(seg(at, scene.steps[i], scene.steps[i] + 0.4));
    if (p > 0.01) {
      ctx.save();
      ctx.globalAlpha *= p * (i === shown ? 1 : 0.55);
      if (i === shown) {
        ctx.fillStyle = PALETTE.primary;
        roundRectPath(ctx, PANEL.x + 34, y, 8, lay.h, 4);
        ctx.fill();
      }
      drawItem(ctx, lay, PANEL.x + 68, y);
      ctx.restore();
    }
    y += lay.h + ITEM_GAP;
  });
}

const SCENES = { title: renderTitle, card: renderCard };

export function renderFrame(ctx, storyboard, t) {
  const { scenes } = storyboard;
  const scene = scenes.findLast((s) => t >= s.s) ?? scenes[0];
  const localT = Math.min(Math.max(t - scene.s, 0), scene.e - scene.s);
  drawCalmStage(ctx, t, t / storyboard.duration);
  ctx.save();
  ctx.globalAlpha = easeOutCubic(seg(localT, 0, 0.28));
  SCENES[scene.type](ctx, scene, localT);
  ctx.restore();
  renderSubtitle(ctx, storyboard.subtitles ?? [], t);
}
