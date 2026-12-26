// Places the narration lines on a timeline and builds the storyboard from them, so nobody guesses times.
import { sentenceRuns } from './narration.mjs';

export const LEAD_SEC = 3.25;
export const GAP_SEC = 0.5;
export const SILENT_SEC = 3;
export const TAIL_SEC = 1.5;

const CARD_HEIGHT = 640;
const CARD_MAX_SEC = 40;
const CUE_CHARS = 140;
const THEME = 'clean-whiteboard';

const round = (sec) => Math.round(sec * 1000) / 1000;

function estimatedHeight(line) {
  if (line.equation !== undefined) return /frac|\\int|\\sum/.test(line.equation) ? 180 : 120;
  return Math.ceil(line.sentence.length / 80) * 58 + 30;
}

export function splitCue(text, max = CUE_CHARS) {
  const cues = [];
  let cue = '';
  for (const word of text.split(/\s+/).filter(Boolean).flatMap((w) => w.match(new RegExp(`.{1,${max}}`, 'g')))) {
    if (cue && cue.length + word.length + 1 > max) {
      cues.push(cue);
      cue = '';
    }
    cue = cue ? `${cue} ${word}` : word;
  }
  if (cue) cues.push(cue);
  return cues;
}

function subtitlesFor({ say, start, end }) {
  const cues = splitCue(say);
  const chars = cues.reduce((n, c) => n + c.length, 0);
  let at = start;
  return cues.map((text, i) => {
    const next = i === cues.length - 1 ? end : round(at + ((end - start) * text.length) / chars);
    const cue = { start: at, end: next, text };
    at = next;
    return cue;
  });
}

/** `clips` maps a line id to the seconds of its audio. A line with nothing to say holds the screen in silence. */
export function storyboardFrom({ title, lines }, clips) {
  let at = LEAD_SEC;
  const timed = lines.map((line) => {
    // The screen shows only lesson content, so a line with words of its own and nothing to show is refused.
    if (line.sentence === undefined && line.equation === undefined) throw new Error(`line ${line.id} has no sentence or equation`);
    const say = line.say.trim();
    const seconds = say ? clips.get(line.id) : SILENT_SEC;
    if (!(seconds > 0)) throw new Error(`no audio for line ${line.id}`);
    const start = round(at);
    const end = round(at + seconds);
    at = end + GAP_SEC;
    return { ...line, say, start, end };
  });
  if (timed.length === 0) throw new Error('the narration has no lines');
  const duration = round(timed.at(-1).end + TAIL_SEC);

  const cards = [];
  let card = null;
  for (const line of timed) {
    const height = estimatedHeight(line);
    if (!card || card.height + height > CARD_HEIGHT || line.end - card.lines[0].start > CARD_MAX_SEC) {
      card = { lines: [], height: 0 };
      cards.push(card);
    }
    card.lines.push(line);
    card.height += height;
  }
  // A card shorter than the validator's 3 s minimum joins the one before it.
  const starts = () => cards.map((c) => round(c.lines[0].start - GAP_SEC / 2));
  for (let i = cards.length - 1; i > 0; i--) {
    if ((starts()[i + 1] ?? duration) - starts()[i] < 3) cards[i - 1].lines.push(...cards.splice(i, 1)[0].lines);
  }

  const s = starts();
  const scenes = [
    { s: 0, e: s[0], type: 'title', title, sub: 'Narrated from the slop-checked lesson on Slopsera', theme: THEME },
    ...cards.map((c, i) => ({
      s: s[i],
      e: s[i + 1] ?? duration,
      type: 'card',
      title,
      theme: THEME,
      steps: c.lines.map((l) => l.start),
      items: c.lines.map((l) =>
        l.equation !== undefined ? { id: l.id, equation: l.equation } : { id: l.id, runs: sentenceRuns(l.sentence) },
      ),
    })),
  ];

  return {
    title,
    fps: 30,
    duration,
    audioPath: 'narration.wav',
    subtitles: timed.filter((l) => l.say).flatMap(subtitlesFor),
    scenes,
  };
}
