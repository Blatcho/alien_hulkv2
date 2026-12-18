// Renders the score (src/audio/music.js) offline, to hear each state without boarding a ship:
//
//   node tools/dev/score-render.mjs                      every state, 16 s each, into tools/out/score/
//   node tools/dev/score-render.mjs --states combat,boss --secs 24
//   node tools/dev/score-render.mjs --tour               one file walking calm > tense (a horde) > combat > boss > won
//   node tools/dev/score-render.mjs --lost               one file: combat, then the squad is lost
//
// Options: --out DIR  --rate 32000  --secs N. Writes 16-bit mono WAV files and prints each one's
// peak and RMS (dBFS) so the states can be balanced against each other (MUSIC.LEVEL, LEVELS).
// Needs the browser tools/shot.mjs uses; the states are set as a run would set them, on the beat.
import { createServer } from 'vite';
import puppeteer from 'puppeteer-core';
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const OUT = resolve(ROOT, opt('out', 'tools/out/score'));
const RATE = Number(opt('rate', 32000));
const SECS = Number(opt('secs', 16));
const STATES = opt('states', 'calm,tense,combat,boss,won,lost').split(',');

const CHROME = [process.env.CHROME, process.platform === 'win32' ? '' : execSync('find /opt/pw-browsers -maxdepth 4 -type f -name chrome 2>/dev/null | head -1').toString().trim()].find((p) => p && existsSync(p));

// Each plan: [at, state, intensity, opts] segments, in order; the file is `secs` long.
const plans = {};
if (argv.includes('--tour')) {
  plans.tour = { secs: 78, plan: [[0, 'calm', 0.1], [14, 'tense', 0.4], [20, 'tense', 0.6, { horde: true }], [26, 'combat', 0.6], [36, 'combat', 0.95], [46, 'boss', 0.85], [62, 'won', 0.5]] };
} else if (argv.includes('--lost')) {
  plans.lost = { secs: 26, plan: [[0, 'combat', 0.8], [10, 'lost', 0.5]] };
} else {
  for (const st of STATES) plans[st] = { secs: SECS, plan: [[0, st, { calm: 0.15, tense: 0.5, combat: 0.7, boss: 0.85, won: 0.5, lost: 0.5 }[st] ?? 0.6]] };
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

for (const [name, { secs, plan }] of Object.entries(plans)) {
  const r = await page.evaluate(async (plan, secs, rate) => {
    const ctx = new OfflineAudioContext(1, Math.ceil(rate * secs), rate);
    const sc = new window.__Score(ctx, ctx.destination);
    // Set each segment, then write its beats up to the next: as a run does, a frame at a time.
    for (let i = 0; i < plan.length; i++) {
      const [at, state, k, opts] = plan[i];
      sc.set(state, k, at, opts);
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
  }, plan, secs, RATE);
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
