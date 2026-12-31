// The fight itself: no graphics in here, so matches can also be run by the thousand (see balance.mjs).

export const KINDS = ['ember', 'boulder', 'riptide', 'scratch'];

export const RULES = {
  hp: 140,
  arena: 12,
  ringEnd: 4.5,
  ringFrom: 16,
  ringTo: 50,
  ringBurn: 6,
  // A mango makes the move recharge this many times faster, for this many seconds: the same for every creature, yours or the rival.
  fruitSpeed: 2,
  fruitTime: 3,
  fruitEvery: 4,
  gemFirst: 9,      // when the first glowing crystal falls
  gemEvery: 13,    // wait for the next one
  gemLasts: 8,
};

// every: how often the rival uses its move. cool: seconds between yours, so each creature is as good a pick as the others.
const KIND = {
  ember:   { speed: 5.14, range: 6.15, reach: 9.35, every: 2.7, cool: 8.6, windup: 0.47, hit: 7.8 },
  boulder: { speed: 5.02, range: 4.33, reach: 8.5, every: 2.8, cool: 9.3, windup: 0.6, hit: 12 },
  riptide: { speed: 5.13, range: 4.79, reach: 7.83, every: 6.8, cool: 5, windup: 0.6, hit: 14.5 },
  scratch: { speed: 5.27, range: 4.5, reach: 8.19, every: 6.4, cool: 11.5, windup: 0.33, hit: 14 },
};

// How big the creatures are in a fight. Their drawings and their hit areas both use this.
export const SIZE = 0.85;
// Each body as a line from nose to rump with a thickness (tails don't count): [how far ahead of its middle, how far behind, thickness].
const BODY = Object.fromEntries(Object.entries({
  ember: [1, -0.8, 0.5], boulder: [0.15, -0.15, 1], riptide: [0.6, -2.1, 0.55], scratch: [0.6, -0.5, 0.5],
}).map(([k, l]) => [k, l.map((v) => v * SIZE)]));
// From a spot on the ground to the edge of a creature's body; below zero is inside it.
function toBody(x, z, o) {
  const [front, back, thick] = BODY[o.kind], s = Math.sin(o.face), c = Math.cos(o.face), dx = x - o.x, dz = z - o.z;
  const along = clamp(dx * s + dz * c, back, front);
  return Math.hypot(dx - s * along, dz - c * along) - thick;
}
// How fast one is walking toward the other.
const into = (f, o) => (f.vx * (o.x - f.x) + f.vz * (o.z - f.z)) / (Math.hypot(o.x - f.x, o.z - f.z) || 1);
// The gap between two bodies.
function apart(a, b) {
  let best = 99;
  for (const [p, q] of [[a, b], [b, a]]) {
    const [front, back, thick] = BODY[p.kind], s = Math.sin(p.face), c = Math.cos(p.face);
    for (const u of [front, (front + back) / 2, back]) best = Math.min(best, toBody(p.x + s * u, p.z + c * u, q) - thick);
  }
  return best;
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
// Whoever bumps first stands firm: for a moment the other's shoves only move it this much.
const FIRM = { for: 0.6, part: 0.4 };
const TURN = 12; // how quickly your animal turns to face the way you're walking, in radians a second
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

const SLIDE = 21, DEEP = 2.8;
const MISS = 0.75; // seconds the serpent needs to gather itself after a strike that hits nothing
// The burrow, in seconds: under the ground, stops moving (your chance to get clear), breaks the surface, is out and hits, back on its feet.
const EARLY = 0.3; // seconds
const ROLL = { hand: 6, big: 7.5, rest: 0.2 }; // how sharply you can steer a roll, the same with a crystal, and the pause after it
// Boulder's crystal roll: where it hits, or where it ends if it misses, the crystals off his back burst up from the ground
// in a half circle between him and his rival. His back stays open, and there's room to slip between them.
// far: how far out, many: how many, gap: seconds between one and the next, from the middle outwards, lasts: seconds they stay up.
// warn: after a miss, seconds the ground glows before they come up. fade: seconds they spend crumbling to pieces at the end, when they no longer hurt.
// pop: damage as they come up under a rival, hurts: per second while it stands in them, most: the most one half circle can do altogether,
// wide: how close a body has to be, seen: how often a rival thinks to walk round them.
export const FAN = { far: 2.3, many: 5, gap: 0.05, lasts: 3, warn: 0.7, fade: 1.2, pop: 3, hurts: 2, most: 5, wide: 0.4, seen: 0.75 };
// Ember's fireballs: each one that hits makes the next in the same burst this much stronger, up to `most` times. A miss starts it over.
const HEAT = { more: 0.3, most: 2, wide: 0.07 };
// A rival Ember settles its aim this many seconds before it fires, so moving off late still works, and each fireball can stray this far, in radians.
const AIM = { settle: 0.2, stray: 0.45 };
const DIG = { under: 0.24, lock: 0.87, up: 1.03, out: 1.11, end: 1.27, speed: 8.07, turn: 5, steer: 11, hand: 20, stay: 1.2, hop: 4.5, blast: 0.95, ahead: 0.35, lead: 0.5, wide: 0.2 };
// turn: how sharply a rival's dig heads straight for you, steer: how sharply a rival's dig turns, hand: how sharply yours turns while you steer.
// stay: how much longer yours can stay under, unless you press again to pop up.
// ahead: how often a rival's dig aims for where you're going, and lead: how far ahead it looks. wide: how often it swings out to one side, then cuts in.

export function createSim(kindA, kindB, rng = Math.random) {
  const make = (kind, side) => ({
    kind, side, k: KIND[kind],
    x: side ? 6 : -6, y: 0, z: 0,
    face: side ? -Math.PI / 2 : Math.PI / 2,
    vx: 0, vz: 0, kx: 0, kz: 0,
    hp: RULES.hp,
    state: 'idle', t: 0, dur: 0, move: '',
    bonkCd: 0.6 + rng() * 0.8, spCd: 1.4 + rng() * 1.4, safe: 0,
    strafe: rng() < 0.5 ? 1 : -1, strafeT: 1,
    bump: null,                    // the way you were pointing when the current move bounced off the wall
    ax: 0, az: 0, sx: 0, sz: 0, step: 0, landed: false,
    burnT: 0, cue: false,
    plan: 0,                       // how a rival's dig is steered: straight at you, ahead of you, or round the side
    push: 0,                       // seconds left of showing a shove
    lead: 0,                       // seconds left of standing firm after bumping first
    zip: 0,                        // seconds of faster recharging left from mangoes
    drive: false,                  // your dig has been steered since it was sent off
    stay: 0, had: false,           // seconds a dig can still stay under; held a crystal when the move was called for
    gem: false, big: 0,            // holding a crystal; this move is a supercharged one
    shed: 0, stingT: 0,            // Boulder's back is bare until this much waiting is done; time to the next sting
    burst: null,                   // which of Ember's fireballs have hit, this burst
    px: 0, py: 0, pz: 0,
  });

  const S = {
    time: 0, ring: RULES.arena, danger: 0,
    f: [make(kindA, 0), make(kindB, 1)],
    shots: [], shards: [], snacks: [], events: [], winner: -1,
    fruitCd: 2.5, gem: null, gemCd: RULES.gemFirst, goal: null, stick: { x: 0, z: 0 },
  };
  let nextId = 1;

  const emit = (type, data) => S.events.push({ type, ...data });
  const set = (f, state, dur = 0, move = '') => { f.state = state; f.t = 0; f.dur = dur; f.move = move; };

  function hurt(from, to, dmg, push, big) {
    if (to.safe > 0 || to.state === 'ko' || S.winner >= 0) return false;
    to.hp -= dmg;
    const dx = to.x - from.x, dz = to.z - from.z, d = Math.hypot(dx, dz) || 1;
    to.kx += (dx / d) * push;
    to.kz += (dz / d) * push;
    // Light hits never cancel a special move; big ones do.
    if (big || (to.state !== 'special' && to.move !== 'special')) {
      if (!(to.state === 'special' && to.kind === 'boulder')) {
        to.y = 0; to.big = 0;
        set(to, 'stun', big ? 0.42 : 0.2);
      }
    }
    emit('hit', { side: to.side, big, x: to.x, z: to.z, dx: dx / d, dz: dz / d, by: from.kind || 'ember', heat: from.heat || 0 });
    return true;
  }

  // Pokes do no damage and never stun: they only push. Shoving a rival out of the ring is what hurts it.
  function shove(from, to, push) {
    if (to.safe > 0 || to.state === 'ko' || S.winner >= 0) return;
    const dx = to.x - from.x, dz = to.z - from.z, d = Math.hypot(dx, dz) || 1;
    if (from.kind === 'scratch') push += 3; // two hands push harder than a bump
    if (from.kind === 'ember') push *= 1.12; // a touch firmer, to win room for its fireballs
    if (from.kind === 'boulder') push += 1.5; // a heavy fist
    if (to.lead > 0) push *= FIRM.part; else from.lead = FIRM.for;
    to.kx += (dx / d) * push;
    to.kz += (dz / d) * push;
    from.push = 0.34;
    emit('shove', { side: to.side, x: to.x, z: to.z, by: from.kind });
  }

  function slide(f, o) {
    set(f, 'special', 0.62);
    f.landed = false;
    f.face = facing(f, o);
    emit('slide', { side: f.side, x: f.x, z: f.z });
  }

  function startSpecial(f, o) {
    f.cue = false;
    f.spCd = f.side ? f.k.every * (0.85 + rng() * 0.4) + 0.4 : f.k.cool;
    f.sx = f.x; f.sz = f.z; f.step = 0; f.landed = false;
    // A crystal turns the next move into a bigger one, different for each creature.
    // One picked up after calling for the move is kept for the next, which is ready at once.
    f.big = f.gem && f.had ? 1 : 0; f.shed = 0;
    if (f.big) f.gem = false; else if (f.gem) f.spCd = 0;
    if (f.big) emit('super', { side: f.side, x: f.x, z: f.z });
    f.face = facing(f, o); f.bump = null; f.drive = false;
    // Without steering, a dig goes a short way straight ahead and comes up there.
    f.ax = f.x + Math.sin(f.face) * DIG.hop; f.az = f.z + Math.cos(f.face) * DIG.hop;
    const out = Math.hypot(f.ax, f.az) / (RULES.arena - 0.3);
    if (out > 1) { f.ax /= out; f.az /= out; }
    if (f.kind === 'ember' && f.side) f.face = f.aim;
    if (f.kind === 'ember') { set(f, 'special', f.big ? 1.05 : 0.8); f.burst = []; }
    if (f.kind === 'boulder') { set(f, 'special', 1.15); emit('roll', { side: f.side }); }
    if (f.kind === 'riptide') {
      slide(f, o);
    }
    if (f.kind === 'scratch') {
      const r = f.side ? rng() : 1;
      f.plan = r < DIG.ahead ? 1 : r < DIG.ahead + DIG.wide ? 2 : 0;
      f.stay = f.side ? 0 : DIG.stay;
      set(f, 'special', DIG.end); emit('dig', { side: f.side, x: f.x, z: f.z });
    }
  }

  // The crystals leave Boulder's back and burst up from the ground in a half circle facing his rival, the middle one first.
  // After a miss the ground glows where they're about to come up. After a hit they come up with the blow.
  function fan(f, o, warn) {
    const of = { left: FAN.most, hit: false, seen: rng() < FAN.seen, up: false, x: f.x, z: f.z };
    f.shed = Math.max(0.01, f.spCd);
    const mid = Math.atan2(o.x - f.x, o.z - f.z), half = (FAN.many - 1) / 2;
    for (let i = -half; i <= half; i++) {
      const way = mid + (i / half) * Math.PI / 2, x = f.x + Math.sin(way) * FAN.far, z = f.z + Math.cos(way) * FAN.far;
      if (Math.hypot(x, z) < RULES.arena) S.shards.push({ id: nextId++, side: f.side, x, z, way, warn, t: -0.02 - warn - Math.abs(i) * FAN.gap, of });
    }
  }

  // Which way you're pointing (keys, or a finger or mouse held down), or null when you're not steering.
  function pointing(f) {
    const { x, z } = S.stick, pull = S.goal && S.goal.held ? S.goal : null;
    if (x || z) return Math.atan2(x, z);
    if (!pull) return null;
    return Math.hypot(pull.x - f.x, pull.z - f.z) < 1.5 ? f.face : Math.atan2(pull.x - f.x, pull.z - f.z);
  }

  // Which way a move starts off. Yours goes exactly where you're pointing, or the way your animal is facing if you aren't:
  // nothing aims for you. The rival aims its own at where you are right now, and no move curves after anyone.
  function facing(f, o) {
    return f.side ? Math.atan2(o.x - f.x, o.z - f.z) : pointing(f) ?? f.face;
  }

  // Turns a move that's under way all the way round to where you're pointing. The rival has no keys, so its moves hold their line.
  function handle(f, most) {
    const way = f.side ? null : pointing(f);
    if (f.bump !== null && (way === null || Math.abs(wrap(way - f.bump)) > 0.5)) f.bump = null; // after a bounce, point somewhere new to steer again
    if (way === null || f.bump !== null) return;
    f.face += clamp(wrap(way - f.face), -most, most);
  }

  // Where a tunnel heads, and how sharply it can turn. Yours goes where you drive it, and stays there if you let go.
  // The rival drives its own the same way, toward you.
  function tunnel(f, o) {
    if (f.side) { // it settles on its spot at the same moment you would, so changing direction still beats it
      const home = [o.x - f.x, o.z - f.z, DIG.steer];
      if (f.plan === 1) { const t = (DIG.out - f.t) * DIG.lead; return [home[0] + o.vx * t, home[1] + o.vz * t, DIG.steer]; }
      if (f.plan) {
        if (f.t > DIG.lock - 0.3) return home;
        const a = Math.atan2(home[0], home[1]) + f.strafe * 0.9;
        return [Math.sin(a) * 9, Math.cos(a) * 9, DIG.steer];
      }
      return [home[0], home[1], DIG.turn];
    }
    const { x, z } = S.stick, pull = S.goal && S.goal.held ? S.goal : null;
    if (x || z) { f.drive = true; f.ax = f.x; f.az = f.z; return [x * 9, z * 9, DIG.hand]; }
    if (pull) { f.drive = true; f.ax = pull.x; f.az = pull.z; }
    return [f.ax - f.x, f.az - f.z, DIG.hand];
  }

  function special(f, o, dt) {
    if (f.kind === 'ember') {
      const at = f.big ? [0.05, 0.22, 0.39, 0.56, 0.73] : [0.05, 0.3, 0.55];
      handle(f, 5 * dt);
      if (f.step < at.length && f.t >= at[f.step]) {
        f.step++;
        const a = f.face + (f.side ? (rng() + rng() - 1) * AIM.stray : (rng() - 0.5) * 0.16);
        S.shots.push({
          id: nextId++, side: f.side, life: 1.3, big: f.big, burst: f.burst, n: f.step - 1, heat: 0,
          x: f.x + Math.sin(a) * 0.9, z: f.z + Math.cos(a) * 0.9,
          vx: Math.sin(a) * 12, vz: Math.cos(a) * 12,
        });
        emit('fire', { side: f.side, x: f.x, z: f.z });
      }
    } else if (f.kind === 'boulder') {
      if (!f.landed) handle(f, (f.big ? ROLL.big : ROLL.hand) * dt);
      const sp = f.landed ? 4 : 11.5;
      f.vx = Math.sin(f.face) * sp * (f.landed ? -1 : 1);
      f.vz = Math.cos(f.face) * sp * (f.landed ? -1 : 1);
      const r = Math.hypot(f.x, f.z);
      if (r > RULES.arena - 0.1 && f.x * f.vx + f.z * f.vz > 0) {
        const nx = f.x / r, nz = f.z / r, dot = f.vx * nx + f.vz * nz;
        const back = f.landed ? -1 : 1; // it faces the other way while it rebounds from a hit
        f.face = Math.atan2((f.vx - 2 * dot * nx) * back, (f.vz - 2 * dot * nz) * back);
        f.bump = f.side ? null : pointing(f);
        if (dot > 2.5) emit('thud', { x: f.x, z: f.z }); // skimming along the wall isn't a bump
      }
      // With a crystal it knocks its rival less far, so the crystals come up under it.
      if (!f.landed && toBody(f.x, f.z, o) < 1.05 && o.y < 1 && hurt(f, o, f.k.hit, f.big ? 9 : 15, true)) {
        f.landed = true; f.t = Math.max(f.t, f.dur - 0.28);
        if (f.big) fan(f, o, 0);
      }
      if (f.big && !f.landed && f.t >= f.dur) fan(f, o, FAN.warn);
    } else if (f.kind === 'riptide') {
      // One flat, very fast slide. The jaws snap shut on whatever they reach.
      const go = f.landed ? 0 : clamp((0.4 - f.t) / 0.06, 0, 1);
      f.vx = Math.sin(f.face) * SLIDE * go;
      f.vz = Math.cos(f.face) * SLIDE * go;
      const mouth = BODY.riptide[0];
      if (!f.landed && f.t < 0.42 && toBody(f.x + Math.sin(f.face) * mouth, f.z + Math.cos(f.face) * mouth, o) < 0.75 && o.y < 1 && hurt(f, o, f.k.hit, 10, true)) {
        f.landed = true; f.t = Math.max(f.t, 0.36);
        emit('chomp', { side: f.side, x: o.x, z: o.z });
      }
    } else if (f.kind === 'scratch') {
      f.vx = f.vz = 0;
      if (f.t >= DIG.lock && f.step === 0 && f.stay > 0) { f.t -= dt; f.stay -= dt; }
      if (f.t < DIG.under) f.y = -DEEP * (f.t / DIG.under) ** 2;
      else if (f.t < DIG.up) f.y = -DEEP;
      else f.y = f.t < DIG.out ? -DEEP + (DEEP + 0.7) * (f.t - DIG.up) / (DIG.out - DIG.up) : 0.7 * (1 - ((f.t - DIG.out) / (DIG.end - DIG.out)) ** 2);
      if (f.t < DIG.out) f.safe = 0.05;
      if (f.t >= DIG.under * 0.6 && f.t < DIG.lock) {
        const [dx, dz, turn] = tunnel(f, o), d = Math.hypot(dx, dz);
        if (d > 0.3) {
          f.face += clamp(wrap(Math.atan2(dx, dz) - f.face), -turn * dt, turn * dt);
          const go = Math.min(DIG.speed, d * 9) * dt;
          f.x += Math.sin(f.face) * go; f.z += Math.cos(f.face) * go;
        } else if (!f.side && !f.drive) f.stay = 0; // hands off, it comes up as soon as it gets there
      } else if (f.t >= DIG.lock && f.step === 0) { f.step = 1; f.sx = f.x; f.sz = f.z; emit('rumble', { side: f.side, x: f.x, z: f.z }); }
      if (f.t >= DIG.up && f.step === 1) { f.step = 2; emit('erupt', { side: f.side, x: f.x, z: f.z }); }
      // Who gets hit is decided by the spot it stopped at, so moving clear still works.
      const caught = f.step === 2 && !f.landed && toBody(f.sx, f.sz, o) < DIG.blast + (f.big ? 0.75 : 0);
      if (caught) { // springs up right against its rival, so the hit is seen to touch
        const dx = o.x - f.x, dz = o.z - f.z, d = Math.hypot(dx, dz) || 1, go = clamp(toBody(f.x, f.z, o) - 0.35, 0, 12 * dt);
        f.x += (dx / d) * go; f.z += (dz / d) * go;
      }
      if (f.t >= DIG.out && !f.landed) {
        f.landed = true; f.safe = 0;
        if (caught) hurt(f, o, f.k.hit * (f.big ? 1.45 : 1), 11, true);
      }
    }
    if (f.kind === 'riptide' && f.big === 1 && f.t >= 0.56) { f.big = 2; slide(f, o); return; }
    if (f.t >= f.dur) {
      f.big = 0;
      f.y = 0;
      set(f, 'recover', f.kind === 'scratch' ? 0.12 : f.kind === 'riptide' && !f.landed ? MISS : f.kind === 'boulder' ? ROLL.rest : 0.35);
    }
  }

  function steer(f, o, dt) {
    const dx = o.x - f.x, dz = o.z - f.z, d = Math.hypot(dx, dz) || 1;
    const goal = f.side ? null : S.goal;
    if (!f.side && !goal) {
      // Keys: go exactly where pressed, and stand still until the player moves again.
      const { x, z } = S.stick, on = x || z, ease = 1 - Math.exp(-20 * dt);
      f.vx += (x * f.k.speed * 1.25 - f.vx) * ease;
      f.vz += (z * f.k.speed * 1.25 - f.vz) * ease;
      // Your animal faces the way you walk it, and stays facing that way when you let go. Nothing turns it to the rival for you.
      if (on) f.face += clamp(wrap(Math.atan2(x, z) - f.face), -TURN * dt, TURN * dt);
      return { d, snack: null, busy: !on || (x * dx + z * dz) / d < 0.6 }; // it never pokes unless you're walking it at the rival
    }
    if (goal) {
      const gx = goal.x - f.x, gz = goal.z - f.z, g = Math.hypot(gx, gz);
      const pace = f.k.speed * 1.25 * clamp(g / 0.8, 0, 1), ease = 1 - Math.exp(-14 * dt);
      f.vx += ((gx / (g || 1)) * pace - f.vx) * ease;
      f.vz += ((gz / (g || 1)) * pace - f.vz) * ease;
      if (g > 0.6) f.face += clamp(wrap(Math.atan2(gx, gz) - f.face), -TURN * dt, TURN * dt);
      if (g < 0.35 && !goal.held) S.goal = null;
      // Only stop to bonk if you're steering at the rival.
      return { d, snack: null, busy: g < 0.35 || toBody(goal.x, goal.z, o) > 0.9 };
    }
    let mx = 0, mz = 0, snack = null, best = 99;
    for (const s of S.snacks) {
      if (s.t < 0.35 || !s.want[f.side]) continue;
      const sd = Math.hypot(s.x - f.x, s.z - f.z);
      if (sd < best) { best = sd; snack = s; }
    }
    if (S.gem && S.gem.t > 0.35 && S.gem.want[f.side]) { snack = S.gem; best = Math.hypot(snack.x - f.x, snack.z - f.z); }
    if (snack) {
      mx = (snack.x - f.x) / (best || 1);
      mz = (snack.z - f.z) / (best || 1);
    } else {
      const want = f.bonkCd <= 0 ? 1.6 : f.k.range;
      const gap = clamp((d - want) / 1.2, -1, 1);
      f.strafeT -= dt;
      if (f.strafeT <= 0) { f.strafeT = 0.7 + rng() * 1.5; if (rng() < 0.55) f.strafe *= -1; }
      const side = f.strafe * (1 - Math.abs(gap) * 0.6) * 0.8;
      mx = (dx / d) * gap - (dz / d) * side;
      mz = (dz / d) * gap + (dx / d) * side;
      const r = Math.hypot(f.x, f.z), edge = S.ring - 1.5;
      if (r > edge) {
        const pull = clamp((r - edge) / 1.1, 0, 2.2);
        mx -= (f.x / r) * pull; mz -= (f.z / r) * pull;
      }
    }
    // It mostly walks round shards on the ground, if it noticed them.
    for (const s of S.shards) {
      if (s.side === f.side || !s.of.seen || s.t < 0.3 - s.warn || s.t > FAN.lasts - FAN.fade) continue;
      const ox = f.x - s.x, oz = f.z - s.z, away = Math.hypot(ox, oz) || 1;
      if (away < 1.9) { mx += (ox / away) * (1.9 - away) * 0.9; mz += (oz / away) * (1.9 - away) * 0.9; }
    }
    const m = Math.hypot(mx, mz);
    if (m > 1) { mx /= m; mz /= m; }
    const ease = 1 - Math.exp(-9 * dt);
    const pace = f.k.speed * (snack && snack === S.gem ? 1.25 : 1); // a crystal is worth hurrying for
    f.vx += (mx * pace - f.vx) * ease;
    f.vz += (mz * pace - f.vz) * ease;
    const look = snack ? Math.atan2(mx, mz) : Math.atan2(dx, dz);
    f.face += clamp(wrap(look - f.face), -9 * dt, 9 * dt);
    return { d, snack };
  }

  function fighter(f, o, dt) {
    f.t += dt;
    f.bonkCd -= dt; f.safe -= dt; f.push -= dt; f.lead -= dt;
    const quick = f.zip > 0 && f.spCd > 0; // a mango isn't used up while the move is already full
    if (quick) f.zip -= dt;
    f.spCd -= dt * (quick ? RULES.fruitSpeed : 1);
    if (f.shed && f.spCd <= 0 && f.state !== 'special') f.shed = 0;
    // Your special comes first: pressing it breaks off a poke.
    if (f.cue && f.spCd <= 0 && ((f.state === 'windup' && f.move === 'bonk') || f.state === 'lunge' || (f.state === 'recover' && f.dur < 0.2))) set(f, 'idle');
    // So do your keys: pointing away from the rival breaks off a poke straight away.
    if (!f.side && (S.stick.x || S.stick.z) && ((f.state === 'windup' && f.move === 'bonk') || f.state === 'lunge' || (f.state === 'recover' && f.dur === 0.1))
      && S.stick.x * (o.x - f.x) + S.stick.z * (o.z - f.z) < 0.3 * Math.hypot(o.x - f.x, o.z - f.z)) set(f, 'idle');
    switch (f.state) {
      case 'idle': {
        const { d, snack, busy } = steer(f, o, dt);
        if (o.state === 'ko') break;
        if (f.cue && f.spCd <= 0) {
          set(f, 'windup', 0.16, 'special');
          emit('windup', { side: f.side, x: f.x, z: f.z });
        } else if (!busy && f.bonkCd <= 0 && d < 2.7) {
          f.bonkCd = 1.7 + rng() * 0.8;
          set(f, 'windup', 0.08, 'bonk');
        } else if (f.side && !snack && f.spCd <= 0 && d < f.k.reach && d > 1.6) {
          f.had = f.gem;
          set(f, 'windup', f.k.windup, 'special');
          emit('windup', { side: f.side, x: f.x, z: f.z });
        }
        break;
      }
      case 'windup':
        f.vx *= Math.exp(-12 * dt); f.vz *= Math.exp(-12 * dt);
        if (f.t <= f.dur - AIM.settle) f.aim = Math.atan2(o.x - f.x, o.z - f.z);
        f.face += clamp(wrap((f.move === 'special' ? (f.side && f.kind === 'ember' ? f.aim : facing(f, o)) : Math.atan2(o.x - f.x, o.z - f.z)) - f.face), -7 * dt, 7 * dt);
        if (f.t >= f.dur) {
          if (f.move === 'special') startSpecial(f, o);
          else { set(f, 'lunge', 0.22); f.landed = false; f.vx = Math.sin(f.face) * 11; f.vz = Math.cos(f.face) * 11; }
        }
        break;
      case 'lunge':
        if (!f.landed && o.y < 1 && apart(f, o) < 0.2) {
          f.landed = true;
          shove(f, o, 5);
          f.vx *= -0.15; f.vz *= -0.15;
        }
        if (f.t >= f.dur) set(f, 'recover', 0.1);
        break;
      case 'special': special(f, o, dt); break;
      case 'recover': case 'stun': case 'ko':
        f.vx *= Math.exp(-10 * dt); f.vz *= Math.exp(-10 * dt);
        if (f.state !== 'ko' && f.t >= f.dur) set(f, 'idle');
        break;
    }
    const own = f.state === 'special' && f.kind === 'scratch';
    if (!own) { f.x += (f.vx + f.kx) * dt; f.z += (f.vz + f.kz) * dt; }
    const fade = Math.exp(-6 * dt);
    f.kx *= fade; f.kz *= fade;
    const r = Math.hypot(f.x, f.z);
    if (r > RULES.arena) { f.x *= RULES.arena / r; f.z *= RULES.arena / r; }

    // Outside the ring stings, and so does having half your length out there: a long body is caught by its middle too.
    const half = (BODY[f.kind][0] + BODY[f.kind][1]) / 2, mx = f.x + Math.sin(f.face) * half, mz = f.z + Math.cos(f.face) * half, m = Math.hypot(mx, mz);
    if (S.danger > 0 && Math.max(r, m) > S.ring + 0.2 && Math.abs(f.y) < 0.5 && f.state !== 'ko' && S.winner < 0) {
      f.hp -= RULES.ringBurn * dt;
      f.burnT -= dt;
      if (f.burnT <= 0) { f.burnT = 0.4; emit('burn', { side: f.side, x: m > r ? mx : f.x, z: m > r ? mz : f.z }); }
    }
  }

  // How much of Boulder's back is bare: all of it once the crystals burst out, then it grows in again while the move recharges.
  S.bare = (f) => (f.shed ? (f.state === 'special' ? 1 : clamp(f.spCd / f.shed, 0, 1)) : 0);

  // Player controls. Your critter only walks when you move it (keys or dragging), and stops when you let go.
  S.move = (x, z) => {
    const m = Math.hypot(x, z) || 1;
    S.stick.x = x / m; S.stick.z = z / m;
    if (x || z) S.goal = null;
  };
  S.guide = (x, z, held) => {
    const r = Math.hypot(x, z), m = RULES.arena - 0.3;
    if (r > m) { x *= m / r; z *= m / r; }
    S.goal = { x, z, held };
  };
  S.release = () => { S.goal = null; };
  S.digging = () => { const f = S.f[0]; return f.kind === 'scratch' && f.state === 'special' && f.step === 0 && f.t >= DIG.under && S.winner < 0; };
  S.use = () => {
    const f = S.f[0];
    if (S.digging()) { f.t = DIG.lock; f.stay = 0; return true; } // pressing again underground pops up right there
    // A press just before the move is ready still counts, by the same real time when a mango is speeding it up, and so does one as the last move ends.
    if (f.spCd > EARLY * (f.zip > 0 ? RULES.fruitSpeed : 1) || f.cue || (f.state === 'special' && f.dur - f.t > EARLY) || S.winner >= 0) return false;
    f.cue = true; f.had = f.gem;
    return true;
  };
  S.ready = () => clamp(1 - S.f[0].spCd / S.f[0].k.cool, 0, 1);

  // Nothing on the ground can be picked up from underground.
  const reaches = (f) => Math.abs(f.y) < 1;

  function dropFruit() {
    S.fruitCd = RULES.fruitEvery;
    if (S.snacks.length >= 2) return;
    let best = null, room = -1;
    for (let i = 0; i < 8; i++) {
      const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * (S.ring - 1.2), x = Math.sin(a) * r, z = Math.cos(a) * r;
      const d = Math.min(...S.f.map((f) => Math.hypot(f.x - x, f.z - z)));
      if (d > room) { room = d; best = { x, z }; }
    }
    // The rival goes after some mangoes too. Yours only goes where you drag it.
    S.snacks.push({ id: nextId++, ...best, t: 0, want: [false, rng() < 0.5] });
    emit('toss', best);
  }

  // The glowing crystal lands the same distance from both fighters, so it's always a fair race.
  function dropGem() {
    const [a, b] = S.f, mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2, d = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const nx = -(b.z - a.z) / d, nz = (b.x - a.x) / d, lim = S.ring - 1.2;
    let q = (mx * nx + mz * nz > 0 ? -1 : 1) * (3 + rng() * 2);
    for (let i = 0; i < 8 && Math.hypot(mx + nx * q, mz + nz * q) > lim; i++) q *= 0.8;
    S.gem = { id: nextId++, x: mx + nx * q, z: mz + nz * q, t: 0, want: [false, rng() < 0.75] };
    emit('gem', { x: S.gem.x, z: S.gem.z });
  }

  S.step = (dt) => {
    S.time += dt;
    const p = clamp((S.time - RULES.ringFrom) / (RULES.ringTo - RULES.ringFrom), 0, 1);
    S.ring = RULES.arena + (RULES.ringEnd - RULES.arena) * p;
    const was = S.danger;
    S.danger = clamp((S.time - RULES.ringFrom + 2) / 2, 0, 1);
    if (was === 0 && S.danger > 0) emit('danger', {});
    S.fruitCd -= dt;
    if (S.fruitCd <= 0 && S.winner < 0) dropFruit();
    if (!S.gem && (S.gemCd -= dt) <= 0 && S.winner < 0) dropGem();
    for (const f of S.f) { f.px = f.x; f.py = f.y; f.pz = f.z; }

    const [a, b] = S.f;
    // Take turns going first so neither side gets a hidden edge.
    if (rng() < 0.5) { fighter(a, b, dt); fighter(b, a, dt); } else { fighter(b, a, dt); fighter(a, b, dt); }

    if (Math.abs(a.y) < 0.8 && Math.abs(b.y) < 0.8) {
      const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz) || 0.001, gap = Math.min(Math.max(-apart(a, b), 1.1 - d), 7 * dt);
      if (gap > 0) {
        a.x -= (dx / d) * gap / 2; a.z -= (dz / d) * gap / 2;
        b.x += (dx / d) * gap / 2; b.z += (dz / d) * gap / 2;
      }
    }

    // Bumping into each other is a poke too, whichever way you're steering. The one moving in faster bumps first.
    if (Math.abs(a.y) < 0.8 && Math.abs(b.y) < 0.8 && apart(a, b) < 0.08) {
      for (const [f, o] of [[a, b], [b, a]].filter(([f, o]) => f.state === 'idle' && f.bonkCd <= 0 && o.state !== 'ko').sort(([f, o], [g, p]) => into(g, p) - into(f, o) || rng() - 0.5)) {
        f.bonkCd = 1.7 + rng() * 0.8;
        shove(f, o, 3);
      }
    }

    for (const s of S.shots) {
      s.life -= dt; s.x += s.vx * dt; s.z += s.vz * dt;
      const o = S.f[1 - s.side];
      // Its heat is how many fireballs just ahead of it in the burst have hit, so one still in the air swells as those land.
      s.heat = 0; while (s.heat < HEAT.most && s.burst[s.n - 1 - s.heat]) s.heat++;
      if (o.y < 1 && o.safe <= 0 && toBody(s.x, s.z, o) < 0.34 + HEAT.wide * s.heat) {
        if (hurt({ x: s.x - s.vx, z: s.z - s.vz, kind: 'ember', heat: s.heat }, o, KIND.ember.hit * (1 + HEAT.more * s.heat), 4.5, false)) s.burst[s.n] = true;
        s.life = 0;
      }
      if (s.life <= 0) emit('pop', { x: s.x, z: s.z });
    }
    S.shots = S.shots.filter((s) => s.life > 0);

    // Shards on the ground sting the other side while it stands in them. Underground or in the air it's clear of them.
    for (const s of S.shards) {
      const was = s.t; s.t += dt;
      if (was < 0 && s.t >= 0) {
        if (!s.of.up) { s.of.up = true; emit('fan', { side: s.side, x: s.of.x, z: s.of.z }); }
        emit('shard', { side: s.side, x: s.x, z: s.z });
      }
      if (was < FAN.lasts - FAN.fade && s.t >= FAN.lasts - FAN.fade) emit('wilt', { side: s.side, x: s.x, z: s.z });
    }
    S.shards = S.shards.filter((s) => s.t < FAN.lasts);
    for (const f of S.f) {
      f.stingT -= dt;
      if (Math.abs(f.y) > 0.5 || f.safe > 0 || f.state === 'ko' || S.winner >= 0) continue;
      const on = S.shards.find((s) => s.side !== f.side && s.t > 0.03 && s.t < FAN.lasts - FAN.fade && s.of.left > 0 && toBody(s.x, s.z, f) < FAN.wide);
      if (!on) continue;
      const dmg = Math.min(on.of.left, FAN.hurts * dt + (on.of.hit ? 0 : FAN.pop));
      on.of.hit = true;
      f.hp -= dmg; on.of.left -= dmg;
      if (f.stingT <= 0) { f.stingT = 0.4; emit('sting', { side: f.side, x: f.x, z: f.z }); }
    }

    for (const s of S.snacks) {
      s.t += dt;
      if (s.t < 0.6) continue;
      for (const f of S.f) {
        if (!s.eaten && f.state !== 'ko' && reaches(f) && Math.hypot(f.x - s.x, f.z - s.z) < 1.1) {
          s.eaten = true;
          f.zip += RULES.fruitTime;
          emit('eat', { side: f.side, x: s.x, z: s.z });
        }
      }
    }
    S.snacks = S.snacks.filter((s) => !s.eaten && s.t < 9);

    if (S.gem) {
      S.gem.t += dt;
      const near = S.f.filter((f) => S.gem.t > 0.6 && f.state !== 'ko' && !f.gem && reaches(f))
        .map((f) => [Math.hypot(f.x - S.gem.x, f.z - S.gem.z), f]).filter(([d]) => d < 1.25).sort((p, q) => p[0] - q[0])[0];
      if (near) { near[1].gem = true; near[1].spCd = 0; emit('charge', { side: near[1].side, x: S.gem.x, z: S.gem.z }); }
      if (near || S.gem.t > RULES.gemLasts) { S.gem = null; S.gemCd = RULES.gemEvery; }
    }

    if (S.winner < 0 && (a.hp <= 0 || b.hp <= 0)) {
      S.winner = a.hp === b.hp ? (rng() < 0.5 ? 0 : 1) : a.hp > b.hp ? 0 : 1;
      const lose = S.f[1 - S.winner], win = S.f[S.winner];
      lose.hp = 0; win.hp = Math.max(win.hp, 1);
      lose.y = 0; set(lose, 'ko');
      win.y = 0; win.vx = win.vz = 0; set(win, 'recover', 0.5);
      S.shots = [];
      S.shards = S.shards.filter((s) => s.t >= 0); // any still on their way up stay down, and the rest crumble
      for (const s of S.shards) s.t = Math.max(s.t, FAN.lasts - FAN.fade - 0.01);
      emit('ko', { side: lose.side, x: lose.x, z: lose.z });
    }
  };

  return S;
}
