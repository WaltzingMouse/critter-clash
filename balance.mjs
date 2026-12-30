// Plays thousands of matches with no graphics, to check fights are fair and a good length.
import { createSim, KINDS } from './src/sim.js';

const N = Number(process.argv[2] || 1500);

// Four kinds of player, from hands-off to busy.
const STYLES = ['stands still', 'uses the move', 'move + mangoes', 'move + mangoes + a bit slow'];
function play(a, b, style) {
  const s = createSim(a, b);
  let think = 0;
  while (s.winner < 0 && s.time < 240) {
    s.step(1 / 60);
    const [me, foe] = s.f, d = Math.hypot(me.x - foe.x, me.z - foe.z);
    if ((think -= 1 / 60) <= 0) {
      think = style === 3 ? 0.7 : 0.2;
      if (style > 0 && d < 8 && me.state !== 'special') s.use();
      const mango = s.snacks[0];
      if (style > 1 && mango && me.spCd > 0.5) s.guide(mango.x, mango.z, false);
    }
    for (const f of s.f) if (![f.x, f.y, f.z, f.hp, f.face].every(Number.isFinite)) throw new Error('bad number in ' + f.kind);
    s.events.length = 0;
  }
  return s;
}

for (const style of [0, 1, 2, 3]) {
  const total = Object.fromEntries(KINDS.map((k) => [k, [0, 0]]));
  const times = [];
  let wins = 0, games = 0, stuck = 0;
  const rows = {};
  for (const a of KINDS) {
    rows[a] = {};
    for (const b of KINDS) {
      if (a === b) continue;
      let w = 0;
      for (let i = 0; i < N; i++) {
        const s = play(a, b, style);
        if (s.winner < 0) stuck++;
        if (s.winner === 0) w++;
        times.push(s.time);
      }
      rows[a][b] = Math.round((w / N) * 100) + '%';
      total[a][0] += w; total[a][1] += N; wins += w; games += N;
    }
  }
  times.sort((x, y) => x - y);
  console.log('\nPLAYER ' + STYLES[style]);
  console.table(rows);
  console.log('overall', Object.entries(total).map(([k, [w, n]]) => `${k} ${Math.round((w / n) * 100)}%`).join('  '));
  console.log(`player side wins ${Math.round((wins / games) * 100)}%  length ${times[times.length * 0.05 | 0].toFixed(0)}/${times[times.length >> 1].toFixed(0)}/${times[times.length * 0.95 | 0].toFixed(0)}s (short/typical/long)  stuck ${stuck}`);
}
