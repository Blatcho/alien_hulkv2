// URL parameters: ?seed=ABC123&autoplay=1&retro=0&debug=1&god=1&speed=4
const q = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');

const flag = (k) => q.has(k) && q.get(k) !== '0' && q.get(k) !== 'false';
const positive = (k, d) => { const v = Number(q.get(k)); return Number.isFinite(v) && v > 0 ? v : d; };

export const params = {
  seed: q.get('seed') || null,
  autoplay: flag('autoplay'), // decisions answered automatically toward the objective (tests/demo)
  retro: q.has('retro') ? flag('retro') : null, // pixel mode; absent: the player's last choice
  debug: flag('debug'),       // nav/physics overlays + stats
  god: flag('god'),           // marines take no damage (tests)
  nofog: flag('nofog'),       // disable fog-of-war (debug)
  speed: positive('speed', 1), // (0, NaN or a negative would freeze or reverse the clock)
  skipIntro: flag('go'),      // skip the start screen (quick play)
  run: flag('run'),           // launch the campaign run saved by the Command screen
  command: flag('command'),   // open the campaign Command screen
  brief: q.get('brief') || null,                       // open the quick-play briefing for this seed
  squad: q.get('squad') ? q.get('squad').split(',') : null, // quick play: candidate ids, in order
  pool: Number(q.get('pool') || 0),                     // quick play: which set of candidates (rerolls)
  doc: q.get('doc') || null,                            // quick play: standing orders (sim/doctrine.js)
  diff: q.get('diff') || null,                          // quick play: difficulty (meta/difficulty.js)
  ctrl: q.get('ctrl') || null,                          // quick play: 'lead' = you walk the first marine (sim/world.js)
  heat: q.get('heat') || null,                          // quick play: the heat on (meta/heat.js), 'lights_out.thin_air'
  daily: q.get('daily') || null,                        // the daily derelict (meta/daily.js): its day, 'YYYY-MM-DD'
  boss: q.get('boss') === 'praetorian' ? 'praetorian' : flag('boss'), // quick play: a boss hulk - the queen's nest and her contract (gen/populate.js placeBrood); =praetorian for the guard ship's
  synthSfx: q.get('sfx') === 'synth',                   // procedural sound only (no recorded effects)
  touch: q.has('touch') ? flag('touch') : null,         // touch controls on/off (core/touch.js); absent: detected
  music: q.has('music') ? flag('music') : true,          // the score (audio/music.js); ?music=0 for the effects alone
};
