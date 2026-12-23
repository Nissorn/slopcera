// Summarizes `wrangler tail --format json` output by route: node scripts/cpu-report.mjs < tail.jsonl
import { readFileSync } from 'node:fs';

const events = [];
let buf = '';
for (const line of readFileSync(0, 'utf8').split('\n')) {
  buf += line + '\n';
  if (line === '}') {
    events.push(JSON.parse(buf));
    buf = '';
  }
}

const byRoute = new Map();
for (const e of events) {
  const url = e.event?.request?.url;
  if (!url) continue;
  const { pathname, search } = new URL(url);
  const route = pathname + (search ? `?${[...new URLSearchParams(search).keys()].join('&')}=` : '');
  const r = byRoute.get(route) ?? { cpu: [], wall: [], status: new Set() };
  r.cpu.push(e.cpuTime);
  r.wall.push(e.wallTime);
  r.status.add(e.event.response?.status ?? e.outcome);
  byRoute.set(route, r);
}

const pct = (xs, p) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))];
console.log('| Route | Requests | Status | CPU median (ms) | CPU max (ms) | Wall median (ms) |');
console.log('| --- | --- | --- | --- | --- | --- |');
for (const [route, r] of [...byRoute].sort()) {
  console.log(`| \`${route}\` | ${r.cpu.length} | ${[...r.status].join(', ')} | ${pct(r.cpu, 0.5)} | ${Math.max(...r.cpu)} | ${pct(r.wall, 0.5)} |`);
}
