// Renders the score (src/audio/music.js) offline, to hear each state without boarding a ship:
//
//   node tools/dev/score-render.mjs                      every state, 16 s each, into tools/out/score/
//   node tools/dev/score-render.mjs --states combat,boss --secs 24
//   node tools/dev/score-render.mjs --tour               one file walking calm > tense (a horde) > combat > boss (its last phase) > aftermath > won
//   node tools/dev/score-render.mjs --lost               one file: combat, then the squad is lost
//   node tools/dev/score-render.mjs --themes             one file per hull theme: calm > tense > combat in its key, its voices
//   node tools/dev/score-render.mjs --cues               one file: every stinger in turn over a calm bed (the times are printed)
//   node tools/dev/score-render.mjs --theme barge ...    any of the above in that hull's theme
//
// Options: --out DIR  --rate 32000  --secs N  --theme CLASS. Writes 16-bit mono WAV files and prints
// each one's peak and RMS (dBFS) so the states can be balanced against each other (MUSIC.LEVEL, LEVELS).
// Needs the browser tools/shot.mjs uses; the states are set as a run would set them, on the beat.
import { createServer } from 'vite';
import puppeteer from 'puppeteer-core';
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CUES, THEMES } from '../../src/audio/music.js';

const ROOT = resolve(import.meta.dirname, '..', '..');
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const OUT = resolve(ROOT, opt('out', 'tools/out/score'));
const RATE = Number(opt('rate', 32000));
const SECS = Number(opt('secs', 16));
const STATES = opt('states', 'menu,calm,aftermath,tense,combat,boss,won,lost').split(',');
const THEME = opt('theme', null);
if (THEME && !THEMES[THEME]) { console.error(`no theme ${THEME}; one of ${Object.keys(THEMES).join(', ')}`); process.exit(1); }

const CHROME = [process.env.CHROME, process.platform === 'win32' ? '' : execSync('find /opt/pw-browsers -maxdepth 4 -type f -name chrome 2>/dev/null | head -1').toString().trim()].find((p) => p && existsSync(p));

// Each plan: [at, state, intensity, opts] segments, in order (a 'cue:kind' segment plays that
// stinger at `at`); the file is `secs` long, in `theme` (or the one asked for, or the hauler's).
const plans = {};
const K = { menu: 0.2, calm: 0.15, aftermath: 0.3, tense: 0.5, combat: 0.7, boss: 0.85, won: 0.5, lost: 0.5 };
if (argv.includes('--tour')) {
  plans.tour = { secs: 94, plan: [[0, 'calm', 0.1], [14, 'tense', 0.4], [20, 'tense', 0.6, { horde: true }], [26, 'combat', 0.6], [36, 'combat', 0.95], [46, 'boss', 0.85], [56, 'boss', 1, { phase: 2 }], [66, 'aftermath', 0.3], [78, 'won', 0.5]] };
} else if (argv.includes('--lost')) {
  plans.lost = { secs: 26, plan: [[0, 'combat', 0.8], [10, 'lost', 0.5]] };
} else if (argv.includes('--themes')) {
  for (const k of Object.keys(THEMES)) plans[`theme-${k}`] = { secs: 30, theme: k, plan: [[0, 'calm', 0.15], [10, 'tense', 0.5], [20, 'combat', 0.7]] };
} else if (argv.includes('--cues')) {
  const kinds = Object.keys(CUES);
  plans.cues = { secs: 4 * kinds.length + 4, plan: [[0, 'calm', 0.15], ...kinds.map((k, i) => [2 + i * 4, `cue:${k}`])] };
  console.log(kinds.map((k, i) => `${String(2 + i * 4).padStart(3)} s  ${k}`).join('\n'));
} else {
  for (const st of STATES) plans[st] = { secs: SECS, plan: [[0, st, K[st] ?? 0.6]] };
}

const server = await createServer({ root: ROOT, logLevel: 'error', server: { port: 0 } });
await server.listen();
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--autoplay-policy=no-user-gesture-required', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : [])], protocolTimeout: 300000 });
const page = await browser.newPage();
page.on('pageerror', (e) => console.error('[page error]', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.error('[browser]', m.text()); });
await page.goto(`${server.resolvedUrls.local[0]}sfx.html`, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__Score, { timeout: 30000 });
mkdirSync(OUT, { recursive: true });

for (const [name, { secs, plan, theme = THEME }] of Object.entries(plans)) {
  const r = await page.evaluate(async (plan, secs, rate, theme) => {
    const ctx = new OfflineAudioContext(1, Math.ceil(rate * secs), rate);
    const sc = new window.__Score(ctx, ctx.destination, theme ? { theme } : {});
    // Set each segment, then write its beats up to the next: as a run does, a frame at a time.
    for (let i = 0; i < plan.length; i++) {
      const [at, state, k, opts] = plan[i];
      if (state.startsWith('cue:')) { sc.scheduleUntil(at); sc.cue(state.slice(4), at); } else sc.set(state, k, at, opts);
      sc.scheduleUntil(plan[i + 1]?.[0] ?? secs);
    }
    const buf = await ctx.startRendering();
    const d = buf.getChannelData(0);
    let peak = 0; let sq = 0;
    for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (v > peak) peak = v; sq += d[i] * d[i]; }
    const g = peak > 0.98 ? 0.98 / peak : 1; // never clipped in the file; the game's master has its compressor
    const pcm = new Int16Array(d.length);
    for (let i = 0; i < d.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(d[i] * g * 32767)));
    const bytes = new Uint8Array(pcm.buffer);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return { b64: btoa(bin), peak, rms: Math.sqrt(sq / d.length), gain: g };
  }, plan, secs, RATE, theme);
  const pcm = Buffer.from(r.b64, 'base64');
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVE', 8);
  header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24); header.writeUInt32LE(RATE * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(pcm.length, 40);
  const file = join(OUT, `${name}.wav`);
  writeFileSync(file, Buffer.concat([header, pcm]));
  const db = (v) => (v > 0 ? (20 * Math.log10(v)).toFixed(1) : '-inf');
  console.log(`${name.padEnd(8)} ${String(secs).padStart(3)} s  peak ${db(r.peak)} dBFS  rms ${db(r.rms)} dBFS${r.gain < 1 ? `  (scaled x${r.gain.toFixed(2)} for the file)` : ''}  -> ${file}`);
}

await browser.close();
await server.close();
