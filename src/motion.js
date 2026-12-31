import * as THREE from 'three';

// How the creatures move. Feet plant on the ground and the body travels over them; knees are solved from
// where the foot is. Nothing here hops. The serpent has no feet at all: it glides, its body following its head.

const near = (rate, dt) => 1 - Math.exp(-rate * dt);
const turn = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (v) => { v = clamp(v, 0, 1); return v * v * (3 - 2 * v); };
const mix = (a, b, t) => a + (b - a) * t;
const TAU = Math.PI * 2;
// A soft spring: it drifts toward `to`, swings a little past it, and settles.
const sway = (s, to, stiff, damp, h) => { for (let i = 0; i < 4; i++) { s.v += ((to - s.at) * stiff - s.v * damp) * h / 4; s.at += s.v * h / 4; } };
// Quick little moves with a pause after each, the way small animals look about: from -1 to 1.
const roll = (n) => { const s = Math.sin(n * 127.1) * 43758.5453; return (s - Math.floor(s)) * 2 - 1; };
const dart = (u, seed) => { const n = Math.floor(u); return mix(roll(n + seed), roll(n + 1 + seed), smooth((u - n) * 4)); };

// Boulder pokes with one fist: true while it charges in swinging, and for a moment after the punch lands.
const punching = (f) => f.kind === 'boulder' && (f.state === 'lunge' || (f.push > 0.12 && (f.state === 'idle' || f.state === 'recover')));

// mid: height the body tips around. stride/lift: step size. pace: steps feel quick or heavy. dip: crouch at a run.
const GAIT = {
  ember:   { mid: 0.95, stride: 0.5,  lift: 0.24, pace: 1.0,  dip: 0.12, sway: 0.05, trot: 1 },
  boulder: { mid: 0.95, stride: 0.52, lift: 0.23, pace: 0.95, dip: 0.09, sway: 0.09, trot: 0 },
  riptide: { mid: 0.35, stride: 0.42, lift: 0.2,  pace: 0.8,  dip: 0.0,  sway: 0.05, trot: 0, back: 0.5 },
  scratch: { mid: 0.9,  stride: 0.46, lift: 0.2,  pace: 1.15, dip: 0.07, sway: 0.07, trot: 1 },
};
const KEYS = ['low', 'fwd', 'pitch', 'roll', 'head', 'arm', 'rear', 'tuck', 'limp', 'jaw', 'crawl'];
const SHOTS = [0.55, 0.3, 0.05], MANY = [0.73, 0.56, 0.39, 0.22, 0.05];

// The rat pokes with its hands: true while both palms are out, shoving.
const shoving = (f) => f.kind === 'scratch' && (f.state === 'lunge' || (f.push > 0 && (f.state === 'idle' || f.state === 'recover')));

// How far the next fireball has swelled in the wolf's open mouth, from 0 to 1.
export function brewing(f) {
  if (f.kind !== 'ember') return 0;
  if (f.state === 'windup' && f.move === 'special') return smooth(f.t / f.dur);
  if (f.state !== 'special') return 0;
  const list = f.big ? MANY : SHOTS, next = [...list].reverse().find((a) => a > f.t), last = list.find((a) => a <= f.t);
  return next === undefined ? 0 : last === undefined ? 1 : smooth((f.t - last - 0.04) / (next - last - 0.04));
}

// What the body wants to do in each state. Everything eases toward this.
function wish(c, f, p, lx) {
  const w = { low: 0, fwd: 0, pitch: 0, roll: 0, head: 0, arm: 0, rear: 0, tuck: 0, limp: 0, jaw: 0, crawl: 0 }, kind = c.kind;
  // The rat stands up to look about, and drops to all fours to run. It stays down through short stops (see m.down), so it never bobs
  // up and down between steps. Charged with a crystal, it stays down, ready to go.
  if (kind === 'scratch' && f.state !== 'ko' && f.state !== 'party')
    w.crawl = f.gem || c.m.down > 0 ? 1 : 0;
  switch (f.state) {
    case 'windup': Object.assign(w, { low: 0.24 * p, fwd: -0.2 * p, pitch: 0.05 * p, head: 0.25 * p, arm: -p, jaw: 0.5 * p });
      if (f.move === 'special') {
        if (kind === 'ember') Object.assign(w, { low: 0.2 * p, fwd: -0.26 * p, pitch: -0.14 * p, head: -0.35 * p, jaw: 0.75 * p }); // draws breath, chest up, mouth opening
        if (kind === 'boulder') Object.assign(w, { low: 0.34 * p, fwd: -0.3 * p, pitch: 0.3 * p, tuck: 0.45 * p });          // crouches and folds in
        if (kind === 'riptide') Object.assign(w, { low: 0, fwd: -0.45 * p, arm: -1.55 * p, jaw: 0.9 * p });                  // rears back like a spring
        if (kind === 'scratch') Object.assign(w, { low: 0.2 * p, fwd: 0.1, pitch: 0.42 * p, arm: 0.5 + 0.9 * Math.sin(f.t * 45), crawl: 0 }); // scrabbles at the ground
      }
      break;
    case 'lunge': Object.assign(w, { low: 0.13, fwd: 0.34, pitch: 0.1, head: -0.2, arm: 1, jaw: p < 0.45 ? 1 : 0 }); break;
    case 'dodge': Object.assign(w, { low: 0.24 * Math.sin(p * Math.PI) + 0.05, roll: -clamp(lx * 0.06, -0.3, 0.3) }); break;
    case 'stun': Object.assign(w, { low: 0.1, fwd: -0.22 * (1 - p), pitch: -0.2 * (1 - p), head: -0.5 * (1 - p) }); break;
    case 'recover':
      w.low = 0.1 * (1 - p);
      if (kind === 'boulder') Object.assign(w, { low: 0.26 * (1 - p), pitch: 0.16 * (1 - p), head: -0.3 * (1 - p) }); // lands heavily, looks up
      if (kind === 'riptide') Object.assign(w, { arm: -0.5 * (1 - p), jaw: 0.35 * (1 - p) });
      break;
    case 'party': w.rear = 1; w.jaw = 0.6; break;
    case 'ko':
      w.limp = 1; w.head = 0.35;
      if (kind === 'boulder') Object.assign(w, { pitch: -1.4, low: 0.5 });
      else if (kind === 'riptide') Object.assign(w, { roll: 1.3, low: 0.02, jaw: 0.5 });
      else Object.assign(w, { roll: 1.38, low: kind === 'scratch' ? 0.5 : 0.55 });
      break;
    case 'special':
      if (kind === 'ember') {
        // Each fireball is spat out: mouth wide, head thrust at the rival, then a small recoil.
        const last = (f.big ? MANY : SHOTS).find((a) => f.t >= a), kick = last === undefined ? 0 : Math.exp(-(f.t - last) * 9);
        Object.assign(w, { low: 0.1 + 0.08 * kick, head: 0.12 - 0.3 * kick, fwd: 0.2 - 0.3 * kick, pitch: 0.05 - 0.08 * kick, jaw: 0.45 + 0.55 * kick });
      }
      if (kind === 'boulder') Object.assign(w, { tuck: 1, low: 0.14 });
      if (kind === 'riptide') Object.assign(w, { arm: 1.3, fwd: 0.35, jaw: f.landed || f.t > 0.42 ? 0 : 1.5 });
      if (kind === 'scratch') Object.assign(w, f.landed || f.t > f.dur - 0.3 ? { pitch: -0.25, arm: -1.7, rear: 0.4 } : f.y > -2 ? { pitch: 1.5, arm: 1 } : { pitch: -0.5, arm: -1 });
  }
  if (shoving(f)) Object.assign(w, { low: 0.02, fwd: 0.2, pitch: -0.02, head: -0.1, arm: 1, jaw: 0.3, crawl: 0 }); // up on its back legs, leaning into it
  if (kind === 'boulder' && f.state === 'windup' && f.move === 'bonk') Object.assign(w, { arm: -p, fwd: -0.25 * p, pitch: -0.08 * p });    // draws its fist back
  if (punching(f)) Object.assign(w, { low: 0.12, fwd: 0.42, pitch: 0.12, head: 0, arm: 1.15, jaw: 0.5 });                // one big punch
  return w;
}

const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), D = new THREE.Vector3(), H = new THREE.Vector3(), K = new THREE.Vector3();
const Q = new THREE.Quaternion(), R = new THREE.Quaternion(), E = new THREE.Euler(), INV = new THREE.Matrix4();
const G = new THREE.Vector3(), P = new THREE.Vector3(), BACK = new THREE.Quaternion(), HAND = new THREE.Quaternion();

// Bend a two-part limb so its end reaches `aim`; leaves the end point (as near as it can get) in `aim`.
const D2 = new THREE.Vector3(), U = new THREE.Vector3(), TOE = new THREE.Vector3();
function bend(leg, hip, aim) {
  A.copy(aim).sub(hip);
  const d = clamp(A.length(), Math.abs(leg.l1 - leg.l2) + 0.05, (leg.l1 + leg.l2) * 0.995);
  A.normalize();
  B.copy(leg.pole).addScaledVector(A, -leg.pole.dot(A)).normalize();
  const a = (leg.l1 * leg.l1 - leg.l2 * leg.l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, leg.l1 * leg.l1 - a * a));
  K.copy(hip).addScaledVector(A, a).addScaledVector(B, h);
  aim.copy(hip).addScaledVector(A, d);
  leg.upper.position.copy(hip);
  leg.upper.quaternion.setFromUnitVectors(leg.dir1, C.copy(K).sub(hip).normalize());
  leg.lower.position.copy(K);
  leg.lower.quaternion.setFromUnitVectors(leg.dir2, C.copy(aim).sub(K).normalize());
}

// The rat's head as a few rounded solids, seen from its head bone: [from, to, thickness at each]. Its hands may touch this but never enter it.
const SKULL = [
  [[0, 0.1, 0.06], [0, 0.1, 0.18], 0.205, 0.165], [[0, 0.1, 0.18], [0, 0.065, 0.352], 0.165, 0.134], [[0, 0.065, 0.352], [0, 0.018, 0.48], 0.134, 0.099], [[0, 0.018, 0.48], [0, -0.01, 0.552], 0.099, 0.074],
  [[0, -0.01, 0.552], [0, 0.004, 0.618], 0.074, 0.036], [[0.1, -0.01, 0.18], [0.1, -0.01, 0.18], 0.115, 0.115], [[0.043, -0.043, 0.54], [0.043, -0.043, 0.54], 0.062, 0.062],
  [[0, -0.07, 0.28], [0, -0.098, 0.475], 0.092, 0.046], [[0, -0.24, -0.24], [0, -0.02, -0.02], 0.23, 0.175],
];
// Points on a hand that must stay outside: across the fingers from the knuckles to the claw tips (sideways, along, thickness).
const TIPS = [[-0.05, -0.02, 0.05], [0.05, -0.02, 0.05], [-0.068, 0.07, 0.024], [0, 0.08, 0.024], [0.068, 0.07, 0.024], [-0.076, 0.13, 0.02], [0, 0.165, 0.02], [0.076, 0.13, 0.02], [-0.08, 0.2, 0.012], [-0.03, 0.24, 0.012], [0.03, 0.24, 0.012], [0.08, 0.2, 0.012]];
const SPOT = new THREE.Vector3(), OUT = new THREE.Vector3(), DOT = new THREE.Vector3(), TURN = new THREE.Quaternion(), WIPE = new THREE.Quaternion(), TILT = new THREE.Quaternion(), BASIS = new THREE.Matrix4(), UNHEAD = new THREE.Matrix4(), X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
// How far a point of this thickness is inside the head; when it is the deepest so far, OUT becomes the shortest way out on its own side.
function sunk(p, thick, side, worst) {
  p.applyMatrix4(UNHEAD); p.x *= side;
  for (const [a, b, ra, rb] of SKULL) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], l = dx * dx + dy * dy + dz * dz;
    const u = l ? clamp(((p.x - a[0]) * dx + (p.y - a[1]) * dy + (p.z - a[2]) * dz) / l, 0, 1) : 0;
    const ox = p.x - a[0] - dx * u, x = Math.max(ox, a[0] ? -0.02 : 0.03), y = p.y - a[1] - dy * u, z = p.z - a[2] - dz * u, d = Math.hypot(x, y, z) || 1;
    const deep = mix(ra, rb, u) + thick + 0.012 - Math.hypot(ox, y, z);
    if (deep > worst) { worst = deep; OUT.set(x / d * side, y / d, z / d); }
  }
  return worst;
}

// Tails that rest on the ground: the first bone, and where the very tip sits from the last one.
const LAY = { riptide: ['mid', [0, 0.07, -0.5]], scratch: ['tail1', [0, 0.1, -0.31]] };
const LP = new THREE.Vector3(), LN = new THREE.Vector3(), LD = new THREE.Vector3(), LM = new THREE.Matrix4(), LW = new THREE.Quaternion(), LV = new THREE.Quaternion(), LR = new THREE.Quaternion(), LS = new THREE.Vector3();
// Lay the tail along the ground however the body above it leans: each bone keeps its sideways bend, and only its height is put right.
// rest: 1 lies at its natural height, 0 may be carried higher. It never goes lower. land: 0 when in the air or underground.
function lay(c, rest, land) {
  if (!LAY[c.kind]) return;
  if (!c.lay) {
    const names = c.spine.slice(c.spine.indexOf(LAY[c.kind][0])), high = (o) => (o === c.body ? 0 : o.position.y + high(o.parent));
    c.lay = names.map((n, i) => { const o = c.bones[n], next = i < names.length - 1 ? c.bones[names[i + 1]].position.clone() : new THREE.Vector3(...LAY[c.kind][1]); return { o, next, y: high(o) + next.y, tip: i === names.length - 1 }; });
  }
  for (const { o, next, y, tip } of c.lay) {
    const rel = o.userData.rel, up = o.parent === c.body ? null : o.parent.userData.rel;
    rel.copy(o.matrix); if (up) rel.premultiply(up);
    LM.multiplyMatrices(c.body.matrix, rel).decompose(LP, LW, LS);
    LN.copy(next).applyMatrix4(LM).sub(LP);
    const long = LN.length(), flat = Math.hypot(LN.x, LN.z), at = LP.y + LN.y;
    if (flat < 0.001) continue;
    const rise = clamp(at + (Math.max(mix(at, y, tip ? rest * 0.5 : rest), y) - at) * land - LP.y, -0.98 * long, 0.98 * long), out = Math.sqrt(long * long - rise * rise) / flat;
    LD.set(LN.x * out, rise, LN.z * out).normalize();
    LR.setFromUnitVectors(LN.normalize(), LD);
    if (up) LM.multiplyMatrices(c.body.matrix, up); else LM.copy(c.body.matrix);
    LM.decompose(LP, LV, LS);
    o.quaternion.copy(LV.invert().multiply(LR.multiply(LW)));
    o.updateMatrix();
    rel.copy(o.matrix); if (up) rel.premultiply(up);
  }
}

// k is how far we are between two fight steps (the screen redraws more often than the fight steps).
export function move(c, f, { dt, t, k = 1, foe = null, face = null }) {
  const g = GAIT[c.kind], b = c.bones;
  // Everything below is measured in the creature's own size, so its feet still grip the ground when it is drawn smaller.
  const size = c.root.scale.x, X0 = foe && foe.x / size, Z0 = foe && foe.z / size;
  const x = (f.px === undefined ? f.x : f.px + (f.x - f.px) * k) / size;
  const z = (f.pz === undefined ? f.z : f.pz + (f.z - f.pz) * k) / size;
  const air = (f.py === undefined ? f.y : f.py + (f.y - f.py) * k) / size;
  if (!c.m) c.m = { x, z, yaw: f.face, vx: 0, vz: 0, spin: 0, turn: 0, lean: 0, step: Math.random(), go: 0, look: 0, tail: 0, tailV: 0, swim: 0, hush: 0, land: 1, hang: new THREE.Vector3(), hangV: new THREE.Vector3(), wake: Array(5).fill(f.face), q: Object.fromEntries(KEYS.map((n) => [n, 0])) };
  const m = c.m, q = m.q, p = f.dur ? Math.min(1, f.t / f.dur) : 0;
  const rolling = f.state === 'special' && f.kind === 'boulder';
  // Knocked out, its own clock stops, so nothing sways, wags or looks about: it lies still and only breathes.
  const real = t;
  t -= m.hush;
  const sin = Math.cos(m.yaw), cos = Math.sin(m.yaw); // sideways and forward parts of the facing direction

  if (dt > 0) {
    const old = m.yaw, was = m.vz;
    let ux = (x - m.x) / dt, uz = (z - m.z) / dt;
    const fast = Math.hypot(ux, uz);
    if (fast > 8) { ux *= 8 / fast; uz *= 8 / fast; }
    m.x = x; m.z = z;
    m.vx += (ux * sin - uz * cos - m.vx) * near(13, dt);
    m.vz += (ux * cos + uz * sin - m.vz) * near(13, dt);
    const push = shoving(f) || punching(f);
    m.down = Math.hypot(m.vx, m.vz) > (m.down > 0 ? 0.7 : 1.2) && f.state === 'idle' ? 1.1 : Math.max(0, (m.down || 0) - dt);
    m.yaw += turn((push && foe ? Math.atan2(X0 - x, Z0 - z) : face ?? f.face) - m.yaw) * near(f.state === 'special' || push ? 22 : f.side === 0 && m.go > 0.2 ? 20 : 11, dt);
    m.turn += (turn(m.yaw - old) / dt - m.turn) * near(9, dt);
    m.lean += (clamp((m.vz - was) / dt * 0.012, -0.16, 0.16) - m.lean) * near(7, dt);
    const speed = Math.hypot(m.vx, m.vz) + Math.abs(m.turn) * 0.35;
    // A long body follows where the head has been: each part turns a little after the one ahead of it.
    let ahead = m.yaw;
    // No part bends far from the one ahead, so a quick turn right round never folds it over itself.
    m.wake.forEach((w, i) => { m.wake[i] = ahead -= clamp(turn(ahead - w) * (1 - near(6 + speed * 1.2, dt)), -0.35, 0.35); });
    m.hush += dt * q.limp;
    m.land += ((Math.abs(air) < 0.1 && !(f.kind === 'scratch' && f.state === 'special') ? 1 : 0) - m.land) * near(14, dt);
    m.go += ((f.state === 'ko' ? 0 : smooth((speed - 0.12) / 1.1)) - m.go) * near(12, dt);
    m.rate = Math.min(2.7, (0.95 + speed * 0.27) * g.pace);
    m.step += m.rate * dt * Math.min(1, m.go * 3) * (1 + 0.15 * q.crawl);
    m.swim += dt * 1.7 * (1 - m.go); // the serpent's idle sway, added up bit by bit so a change of speed never makes it jump
    const w = wish(c, f, p, m.vx), ease = near(f.state === 'lunge' || push ? 24 : f.state === 'ko' ? 7 : 13, dt);
    for (const n of KEYS) q[n] += (w[n] - q[n]) * (n === 'crawl' ? Math.min(ease, near(push ? 20 : 9, dt)) : ease);
    let glance = Math.sin(t * 0.5 + c.seed) * 0.25;
    // Your own animal looks where it's going, a rival keeps its eyes on you.
    if (foe && f.side === 0) glance *= f.state === 'idle' ? 1 - m.go : 0;
    else if (foe) glance = turn(Math.atan2(X0 - x, Z0 - z) - m.yaw);
    m.look += (clamp(glance, -0.95, 0.95) * (f.state === 'ko' ? 0 : 1) - m.look) * near(7, dt);
    // The tail trails behind turns and settles like a soft spring.
    m.tailV += ((-m.turn * 0.09 - m.tail) * 90 - m.tailV * 11) * Math.min(dt, 0.03);
    m.tail = clamp(m.tail + m.tailV * Math.min(dt, 0.03), -0.7, 0.7);
    // Whiskers are blown back by speed, swing out in turns, and settle like soft springs.
    A.set(clamp(-m.turn * 0.07 - m.vx * 0.035, -0.3, 0.3), clamp(q.low * 0.4 - q.head * 0.12, -0.2, 0.2), clamp(-m.vz * 0.06, -0.32, 0.2)).sub(m.hang).multiplyScalar(70).addScaledVector(m.hangV, -7);
    m.hangV.addScaledVector(A, Math.min(dt, 0.03)); m.hang.addScaledVector(m.hangV, Math.min(dt, 0.03));
    c.whisk.drag.value.copy(m.hang).multiplyScalar(1 - q.limp); c.whisk.time.value += dt * (1 - 0.9 * q.limp);
    // A roll always finishes forwards.
    if (rolling) m.spin += dt * 13;
    else if (m.spin) {
      m.spin %= TAU;
      const to = m.spin > 0.9 ? TAU : 0;
      m.spin += (to - m.spin) * near(13, dt);
      if (Math.abs(to - m.spin) < 0.01) m.spin = 0;
    }
  }

  const beat = m.step * TAU, go = m.go, breathe = Math.sin(real * 2.1 + c.seed), calm = 1 - go;
  const run = smooth((Math.hypot(m.vx, m.vz) - 1.5) / 3) * g.trot;

  // The rat is never still: it stretches up to sniff the air, settles, washes its face, and looks about in quick darts.
  const rat = c.kind === 'scratch', rest = rat && f.state === 'idle' ? calm * (1 - q.rear) * (1 - q.limp) * (1 - q.crawl) : 0;
  const hour = (t + c.seed * 3) % 10, during = (a, z, k = 1.8) => smooth((hour - a) * k) * smooth((z - hour) * k);
  const tall = rest * during(0.6, 3.6), wash = foe ? 0 : rest * during(4.6, 9, 1), shift = rest * Math.sin(t * 0.75 + c.seed);

  // At speed the rat bounds: back feet land almost together, push off, and the front feet catch it. Its back stretches out long
  // as the back legs push (stretch near 1) and rounds up as they swing through to land beside the hands (near -1).
  const bound = rat ? run * go * q.crawl : 0, stretch = Math.cos(beat - 2.8), rock = Math.sin(beat);

  // Body: low and level over the feet, leaning into turns and speed.
  c.root.position.set(x * size, 0, z * size);
  c.root.rotation.y = m.yaw;
  E.set(m.spin + q.pitch * (1 - 0.6 * q.crawl) + (1.08 - 0.1 * bound) * q.crawl + Math.sin(beat * 2) * 0.05 * go * q.crawl * (1 - run) + bound * (0.065 * stretch - 0.055 * rock) + m.lean + 0.1 * wash - 0.07 * tall + Math.sin(beat * 2 + 0.6) * 0.022 * go + { ember: -0.3, boulder: -0.16, riptide: 0, scratch: -0.12 }[c.kind] * q.rear,
    Math.sin(beat) * g.sway * go * (1 - 0.7 * bound) - (c.kind === 'boulder' && f.state !== 'special' && !(f.state === 'windup' && f.move === 'special') ? 0.45 * q.arm : 0), q.roll - clamp(m.turn * 0.035, -0.16, 0.16) - Math.sin(beat) * g.sway * 0.7 * go * (1 - 0.7 * bound) + Math.sin(t * 0.9 + c.seed) * 0.012 * calm + shift * 0.045);
  c.body.quaternion.setFromEuler(E);
  A.set(0, g.mid, 0).applyQuaternion(c.body.quaternion);
  c.body.position.set(
    Math.sin(t * 0.9 + c.seed) * 0.025 * calm - shift * 0.05 + Math.sin(beat) * g.sway * 0.35 * go,
    air + g.mid - q.low - g.dip * go - (g.sit || 0) * (1 - q.limp) + Math.sin(beat * 2) * 0.018 * go + bound * (0.05 + 0.018 * Math.cos(beat * 2 - 5.6)) + breathe * 0.012 * calm - 0.06 * q.rear - (0.27 - 0.03 * bound) * q.crawl + 0.05 * tall - 0.07 * wash - 0.03 * rest, q.fwd - (g.back || 0) - 0.2 * q.crawl,
  ).sub(A);
  c.body.updateMatrix();
  INV.copy(c.body.matrix).invert();

  // Spine, neck and tail.
  const cheer = Math.sin(t * 5) * q.rear, nod = Math.sin(beat * 2 + 1.4) * 0.05 * go;
  const set = (n, rx, ry, rz = 0) => b[n].rotation.set(rx, ry, rz);
  // Now and then, when nobody is moving, each does something of its own.
  const own = calm * (1 - q.rear) * (1 - q.limp) * (f.state === 'idle' ? 1 : 0) * smooth((Math.sin(t * 0.8 + c.seed * 2) - 0.35) * 2.5), howl = q.rear * smooth(0.5 + 1.2 * Math.sin(t * 1.6));
  if (b.core) b.core.scale.setScalar(1 + breathe * 0.008);
  if (c.kind === 'ember') {
    set('hind', Math.sin(beat * 2 + 2.2) * 0.05 * run, -Math.sin(beat) * 0.11 * go + m.tail * 0.3);
    set('neck', q.head * 0.6 + nod + 0.22 * go - 0.15 * q.rear - 0.4 * howl + 0.5 * own + q.limp * 0.3, m.look * 0.5, 0.12 * own * Math.sin(t * 17));
    set('head', q.head * 0.5 - nod - 0.18 * go - 0.15 * q.rear - 0.5 * howl - q.pitch * (1 - q.limp) * 0.7, m.look * 0.45, cheer * 0.08 * (1 - howl) + 0.22 * own * Math.sin(t * 17 - 0.7) + Math.sin(t * 0.7 + c.seed) * 0.04 * calm);
    // Soft ears: the head moves first, the ears are dragged after it, and their tips trail the ears.
    // The springs are quicker than the head shake; slower ones would swing against it and seem to stand still.
    const now = [b.neck.rotation.x + b.head.rotation.x + E.x - m.spin, b.neck.rotation.y + b.head.rotation.y, b.neck.rotation.z + b.head.rotation.z];
    m.ears ??= { was: now, pull: [0, 0, 0], '+': Array.from({ length: 3 }, () => ({ at: 0, v: 0, tip: 0 })), '-': Array.from({ length: 3 }, () => ({ at: 0, v: 0, tip: 0 })) };
    if (dt > 0) {
      const h = Math.min(dt, 0.05), pull = m.ears.pull;
      // Sudden turns and hits are eased in, so an ear never snaps.
      now.forEach((v, i) => { pull[i] += (clamp((v - m.ears.was[i]) / dt + (i === 1 ? m.turn : 0), -7, 7) - pull[i]) * near(i === 2 ? 60 : 16, dt); });
      const [nodV, lookV, rollV] = pull;
      m.ears.was = now;
      const back = 0.42 * run + 0.5 * clamp(Math.abs(q.arm), 0, 1) + 0.12 * q.jaw * (1 - q.rear) + 0.3 * howl + 0.25 * q.limp;
      for (const s of [1, -1]) {
        const [x, y, z] = m.ears[s > 0 ? '+' : '-'], hark = dart(t * 0.55 + s * 0.37, c.seed + s * 3) * calm * (1 - q.limp) * (1 - own);
        sway(x, clamp(-back - 0.055 * nodV + s * 0.035 * lookV + 0.14 * hark + 0.05 * Math.sin(beat * 2 - 0.6) * go, -0.8, 0.4), 420, 20, h);
        sway(y, s * 0.38 * hark - s * 0.25 * back, 150, 14, h);
        x.tip += (0.5 * Math.tanh(-0.09 * x.v) + 0.2 * x.at - x.tip) * near(80, dt); z.tip += (0.5 * Math.tanh(-0.09 * z.v) + 0.3 * z.at - z.tip) * near(80, dt);
        sway(z, clamp(-0.1 * rollV - 0.03 * lookV - s * (0.12 * back + 0.35 * q.limp + 0.07 * hark), -0.55, 0.55), 900, 25, h);
      }
    }
    for (const n of ['+', '-']) { const [x, y, z] = m.ears[n]; set('ear' + n, x.at, y.at, z.at); set('tip' + n, x.tip, 0, z.tip); }
    const gape = clamp(Math.max(q.jaw * (1 - 0.45 * q.rear), 0.12 * own), 0, 1), fire = f.state === 'special' || (f.state === 'windup' && f.move === 'special');
    set('jaw', 0.85 * gape + 0.015 * breathe * calm, 0);
    c.low.value = q.limp;
    for (const [i, h] of c.halos.entries()) h.material.opacity = (0.42 + 0.035 * Math.sin(real * 7.3 + i * 2) + 0.03 * Math.sin(real * 11.9 + i) + 0.25 * (c.power || 0)) * (1 - 0.6 * q.limp);
    const lit = fire ? gape * (1 + 0.12 * Math.sin(t * 40)) : 0;
    c.maw.scale.set(0.001 + 0.112 * Math.min(1, lit * 1.6), 0.001 + 0.078 * lit, 0.001 + 0.2 * lit); c.maw.rotation.x = 0.42 * gape;
    const idle = calm * (1 - q.limp); // knocked out, the tail lies still
    set('tail1', 0.12 * Math.sin(t * 1.7 + c.seed) * (1 - q.limp) - 0.25 * go + q.low * 0.8, m.tail + Math.sin(t * 2.3 + c.seed) * 0.16 * idle + Math.sin(beat + 0.8) * 0.2 * go + Math.sin(t * 9) * 0.4 * q.rear);
    set('tail2', -0.12 * go + 0.1 * Math.sin(t * 2.4) * (1 - q.limp), m.tail * 0.9 + Math.sin(t * 2.3 + c.seed - 0.9) * 0.2 * idle + Math.sin(beat - 0.3) * 0.26 * go + Math.sin(t * 9 - 0.9) * 0.35 * q.rear);
  } else if (c.kind === 'boulder') {
    set('head', q.head + nod + 0.5 * q.tuck - 0.3 * q.rear + 0.1 * own, m.look * 0.6 + 0.3 * own * Math.sin(t * 2.2), Math.sin(beat) * 0.07 * go + 0.22 * own);
  } else if (c.kind === 'riptide') {
    // Slow S-curves travel down the body; the neck stays poised and stretches out flat to strike.
    const amp = (0.13 + 0.17 * go) * (1 - 0.75 * clamp(q.arm, 0, 1)) * (1 - q.limp), wave = beat + m.swim;
    const S = (lag) => Math.sin(wave - lag) * amp, bent = (i) => clamp(turn(m.wake[i] - (i ? m.wake[i - 1] : m.yaw)), -0.6, 0.6) + q.limp * [0.3, 0.25, -0.4, -0.5, -0.4][i];
    const back = Math.max(0, -q.arm), out = Math.max(0, q.arm), rise = q.rear;
    set('neck1', -0.16 * own + 0.06 * go - 0.55 * back + 0.42 * out - 0.12 * rise + 0.5 * q.limp + breathe * 0.02, m.look * 0.3 - S(-1.2) * 0.8 + Math.sin(t * 2.6) * 0.2 * rise);
    set('neck2', 0.08 * go + 0.3 * back + 0.36 * out - 0.1 * rise + 0.5 * q.limp + breathe * 0.03, m.look * 0.35 + 0.3 * own * Math.sin(t * 1.8) - S(-0.4) * 0.7 + Math.sin(t * 2.6 - 0.8) * 0.25 * rise);
    set('head', q.head * 0.4 - 0.1 * go + 0.3 * back - 0.72 * out - 0.25 * rise, m.look * 0.3 + S(-0.8), Math.sin(t * 0.8 + c.seed) * 0.07 * calm + cheer * 0.1);
    set('jaw', 0.03 + 0.03 * breathe * calm + 0.62 * Math.max(0, q.jaw) + 0.4 * own * Math.max(0, Math.sin(t * 6)), 0);
    set('mid', 0, bent(0) + S(0.7));
    set('tail1', 0, bent(1) + S(1.6) * 1.5);
    set('tail2', 0, bent(2) + S(2.5) * 1.9);
    set('tail3', -0.02, bent(3) + S(3.4) * 2.1);
    set('tail4', -0.1 - 0.12 * Math.sin(t * 1.9), bent(4) + S(4.3) * 2.3);
  } else {
    // Its whole back bends: chest, neck and head each take a share, one a little after the other.
    const low = q.crawl, up = 1 - low, puff = Math.sin(t * 3.6 + c.seed), sniff = Math.sin(t * 15) * (0.012 + 0.035 * tall) * calm;
    const peek = dart(t * 0.8, c.seed) * rest * (1 - wash), peek2 = dart(t * 0.8 - 0.12, c.seed) * rest * (1 - wash), tilt = dart(t * 0.55 + 5, c.seed + 9) * rest;
    const rub = Math.sin(t * 13), reach = Math.max(0, q.arm), draw = Math.max(0, -q.arm);
    b.chest.scale.setScalar(1 + 0.014 * puff);
    set('chest', -0.12 * low + bound * (0.06 - 0.15 * stretch) + 0.2 * go * up + 0.06 * rest + q.head * 0.3 + 0.2 * reach - 0.18 * q.rear + puff * 0.022 - 0.2 * tall + 0.08 * wash, m.look * 0.25 + 0.16 * peek2 - Math.sin(beat) * 0.12 * go, Math.sin(t * 0.75 + c.seed - 0.5) * 0.05 * calm + 0.03 * rub * wash);
    set('neck', -0.36 * low + bound * (0.1 * stretch + 0.05 * rock) - 0.06 * go * up + q.head * 0.15 + 0.12 * reach - 0.24 * tall + 0.12 * wash - puff * 0.015 + Math.sin(beat * 2 - 0.5) * 0.05 * go, m.look * 0.3 + 0.3 * peek2 + Math.sin(beat) * 0.06 * go, 0.12 * tilt);
    set('head', q.head * 0.4 - 0.12 * go * up - 0.5 * low - 0.15 * q.rear + sniff + bound * (0.08 * stretch + 0.04 * rock) + 0.12 * tall + 0.12 * wash + 0.06 * rub * wash - 0.1 * peek * peek + Math.sin(beat * 2 - 1.1) * 0.06 * go, m.look * 0.4 + 0.42 * peek + Math.sin(beat) * 0.05 * go, 0.2 * tilt + 0.1 * wash * Math.sin(t * 6.5) + cheer * 0.1);
    for (let i = 0; i < 5; i++) set('tail' + (i + 1), [0.1 * go - (0.95 + 0.12 * bound * stretch) * low, 0.02 * go + 0.1 * bound * rock, 0, -0.05, -0.08][i] + (0.05 + 0.015 * i) * Math.sin(t * 1.5 - i * 0.6),
      m.tail * [0.85, 0.65, 0.55, 0.45, 0.35][i] + Math.sin(t * 1.1 + c.seed - i * 0.7) * (0.2 + 0.035 * i) * calm + Math.sin(beat + 0.6 - i * 0.75) * (0.12 + 0.02 * i) * go);
    for (const s of [1, -1]) {
      const n = s > 0 ? '+' : '-';
      // Thin ears swivel toward sounds, flick, and lie flat in a charge.
      const flick = Math.max(0, Math.sin(t * 1.15 + s * 1.1 + c.seed)) ** 24 * Math.sin(t * 38) * 0.3 * (1 - q.limp);
      set('ear' + n, -0.55 * low - 0.4 * reach - 0.35 * draw - 0.18 * go * up - 0.2 * wash + 0.1 * tall + flick, s * 0.3 * dart(t * 0.7 + s * 0.37, c.seed + s * 3) * calm, s * (0.05 * puff * calm + 0.5 * flick - 0.2 * low));
    }
  }
  // Where each spine bone ended up, so hips and shoulders ride along with it.
  for (const n of c.spine) {
    const o = b[n];
    o.updateMatrix();
    o.userData.rel.copy(o.matrix);
    if (o.parent !== c.body) o.userData.rel.premultiply(o.parent.userData.rel);
  }
  lay(c, rat ? Math.max(1 - q.crawl, q.limp) : 1, m.land);

  const loose = clamp(q.tuck + q.limp + smooth(Math.abs(air) * 2), 0, 1);
  const pace = (m.rate || 1) * (1 + 0.15 * q.crawl), walkOn = Math.min(1, go * 3);
  // One foot's place in its step. While it is down it stays on one spot of ground: if the stride is too short
  // for the speed, the foot lifts off sooner rather than skating.
  const pad = (phase, rx, rz, most) => {
    const vx = m.vx + m.turn * rz, vz = m.vz - m.turn * rx, v = Math.hypot(vx, vz);
    const duty = clamp(Math.min(mix(0.64, 0.5, run), (2 * most * pace) / (v || 1)), 0.2, 0.64), reach = Math.min(duty / (2 * pace), most / (v || 1));
    const ph = (((m.step + phase) % 1) + 1) % 1, swing = ph >= duty, u = swing ? (ph - duty) / (1 - duty) : 0;
    const s = swing ? -1 + 2 * smooth(u) : 1 - (2 * ph) / duty;
    // tip: how far the heel has come up, from pushing off through the early part of the swing; gone again before landing.
    const tip = swing ? 1 - smooth(u * 1.15) + 0.55 * Math.sin(u * Math.PI) : 0.6 * smooth((ph / duty - 0.55) / 0.45) ** 2;
    return { x: vx * reach * s * walkOn, z: vz * reach * s * walkOn, up: swing ? Math.sin(u * Math.PI) : 0, tip: tip * walkOn, ahead: vz >= 0 };
  };
  // The rat's arms. Each hand has somewhere to be (carried at the chest, at its face, on the ground) and drifts there like something
  // with weight; the elbow and shoulder follow the hand, and the wrist and fingers trail a little behind.
  if (rat) for (const s of [1, -1]) {
    const n = s > 0 ? '+' : '-', arm = b['arm' + n], claw = b['claw' + n], hand = b['hand' + n], chest = b.chest.userData.rel;
    if (!arm.limb) {
      const part = () => ({ position: new THREE.Vector3(), quaternion: new THREE.Quaternion() });
      arm.limb = { upper: part(), lower: part(), pole: new THREE.Vector3(), l1: claw.position.length(), l2: hand.position.length(), dir1: claw.position.clone().normalize(), dir2: hand.position.clone().normalize() };
    }
    const special = f.state === 'special' || (f.state === 'windup' && f.move === 'special'), dig = f.state === 'windup' && f.move === 'special' ? p < 1 ? 1 : 0 : 0;
    const jab = clamp(q.arm, 0, 1.2) * (1 - dig), cock = clamp(-q.arm, 0, 1) * (1 - dig), limp = q.limp;
    const w = wash, a = t * 5.2 + s * 0.5, fuss = own * 0.035, slow = t * 1.6 + c.seed + s * 1.1, pump = Math.sin(beat + 0.4) * s * go;
    // Place of the wrist, which way the elbow points, then the hand's pitch, inward turn, and the curl of the fingers.
    // At rest the paws are held at the chest as a rat's are: a soft bend at the wrist, palms down and a little in, fingers lightly curled.
    const g = [0.165, 1.18, 0.45, 0.5, -0.6, -0.7, 0.22, 0.35, 0.6];
    const to = (k, ...v) => { if (k > 0.001) v.forEach((e, i) => { g[i] += (e - g[i]) * Math.min(1, k); }); };
    g[0] += 0.018 * Math.sin(slow * 0.8) * calm + 0.03 * dart(t * 0.6 + s, c.seed + 4) * rest; g[1] += (0.022 * Math.sin(slow) + 0.05 * tall) * calm + fuss * Math.sin(t * 9 + s * 1.57); g[2] += (0.02 * Math.sin(slow * 1.3) - 0.03 * tall) * calm + fuss * Math.cos(t * 9 + s * 1.57);
    g[6] += 0.05 * Math.sin(slow - 0.9) * calm; g[8] += 0.08 * Math.sin(slow * 1.3 - 1.4) * calm;
    to(0.8 * go, 0.24, 1.14 + 0.07 * pump, 0.36 + 0.24 * pump, 0.5, -0.5, -0.8, 0.17 - 0.15 * pump, 0.2, 0.6);
    if (dig) { const r = t * 26 + s * 1.57; to(1, 0.17, 1.02 + 0.13 * Math.sin(r), 0.6 + 0.17 * Math.cos(r), 0.7, 0.2, -0.7, 0.9 + 0.5 * Math.cos(r), 0.1, 0.35); }
    if (special) { to(jab, 0.1, 1.36, 0.92, 0.6, -0.8, -0.1, 0.05, 0.1, -0.15); to(cock, 0.46, 1.42, 0.3, 0.8, -0.3, -0.6, -0.7, -0.1, 0.1); }
    // A shove: both hands draw in to the chest, then push straight out, palms forward and fingers up.
    else { to(jab, 0.19, 1.42, 0.98, 0.8, -0.6, -0.1, -1.6, 0.05, -0.1); to(cock, 0.24, 1.24, 0.34, 0.9, -0.4, -0.5, -1.0, 0.1, 0.05); }
    to(q.rear, 0.5, 1.64 + 0.11 * Math.sin(t * 8 + s * 1.5), 0.5, 0.9, -0.5, 0, -0.75 + 0.3 * Math.sin(t * 8 + s * 1.5 - 0.8), -0.2, 0.1);
    to(limp, 0.3, 1.0, 0.44, 0.6, -0.3, -0.6, 0.9, 0.2, 0.55);
    G.set(g[0] * s, g[1] - 1.02, g[2] + 0.1).applyMatrix4(chest);
    // Washing: palms against its face, fingers up, both hands stroke from the cheeks forward over the nose, then lift and go back for more.
    const back = 0.5 + 0.5 * Math.sin(a), away = 0.055 + 0.035 * Math.max(0, Math.cos(a));
    if (w > 0.001) {
      Z.set(s * mix(-0.55, -0.1, back), 0.85, mix(0.1, -0.12, back)).normalize(); Y.set(s, mix(0.5, 0.1, back), mix(0.35, 0.3, back)); Y.addScaledVector(Z, -Y.dot(Z)).normalize(); X.crossVectors(Y, Z);
      SPOT.set(s * mix(0.1, 0.19, back), mix(0, 0.04, back), mix(0.52, 0.34, back)).addScaledVector(Y, away).addScaledVector(Z, -0.13);
      SPOT.x += s * 1.2 * w * (1 - w); SPOT.z += 0.3 * w * (1 - w); // on the way up and down they swing out around the chin
      WIPE.setFromRotationMatrix(b.head.userData.rel).normalize().multiply(TILT.setFromRotationMatrix(BASIS.makeBasis(X, Y, Z)));
    }
    if (w > 0.001) G.lerp(SPOT.applyMatrix4(b.head.userData.rel), w), to(w, g[0], g[1], g[2], 0.8, -0.8, 0.1, -0.35, 0.3, 0.12 + 0.12 * Math.sin(a - 0.7));
    if (!arm.at) { arm.at = G.clone(); arm.speed = new THREE.Vector3(); arm.turn = [g[6], g[7], g[8]]; }
    const quick = Math.max(shoving(f) || f.state === 'special' ? 1 : 0, dig), step = Math.min(dt, 0.03);
    arm.speed.addScaledVector(A.copy(G).sub(arm.at), mix(150, 800, quick) * step).multiplyScalar(1 / (1 + mix(17, 44, quick) * step));
    arm.at.addScaledVector(arm.speed, step);
    if (dt > 0) [6, 7, 8].forEach((k, i) => { arm.turn[i] += (g[k] - arm.turn[i]) * near(mix(i > 1 ? 7 : 10, 26, quick), dt); });
    const trail = clamp(arm.speed.y * 0.1, -0.15, 0.15) * (1 - quick);
    G.copy(arm.at); P.set(g[3] * s, g[4], g[5]).transformDirection(chest);
    // Holding a crystal it runs on all fours: the hands become front feet, rolling off the palm onto the fingertips.
    const front = q.crawl * (1 - clamp(q.arm, 0, 1)) * (1 - loose);
    let peel = 0;
    if (front > 0.01) {
      const st = pad(s > 0 ? mix(0.1, 0.42, run) : mix(0.6, 0.57, run), s * 0.25, 0.42, 0.4);
      peel = st.tip * go * (st.ahead ? 1 : 0.3);
      D.set(s * 0.25 + st.x, 0.062 + st.up * 0.16 * go + 0.13 * Math.sin(Math.min(1.3, peel)), 0.42 + st.z).applyMatrix4(INV);
      G.lerp(D, front); P.lerp(D2.set(s * 0.3, 0.25, -1).transformDirection(INV), front);
    }
    H.setFromMatrixPosition(arm.userData.rel); arm.limb.pole.copy(P).normalize();
    // From the body's point of view to each joint's own.
    BACK.setFromRotationMatrix(chest).normalize(); // the chest swells as it breathes, which must not reach the hands
    HAND.copy(BACK).multiply(Q.setFromEuler(E.set(arm.turn[0] + trail, -s * arm.turn[1], 0)));
    if (w > 0.001) HAND.slerp(WIPE, w);
    // The hand turns over at a natural speed when it goes up to the face and comes down again.
    arm.hold ??= HAND.clone();
    if (dt > 0) HAND.copy(arm.hold.rotateTowards(HAND, mix(9, 60, Math.max(quick, front)) * dt));
    if (front > 0.01) HAND.slerp(R.copy(c.body.quaternion).invert().multiply(Q.setFromAxisAngle(A.set(1, 0, 0), peel)), front);
    BACK.invert();
    const grip = b['grip' + n], curl = grip.rotation.x = mix(arm.turn[2] - trail * 0.6, -peel * 0.85 + 0.05, front);
    // Reach; if any part of the hand or forearm would be inside the head, move it out the short way and reach again.
    const far = 1.35 + 0.35 * w;
    // It starts from where it was moved to a moment ago, so the hand slides around the head instead of hopping.
    arm.shy ??= new THREE.Vector3();
    const want = U.copy(G); SPOT.copy(G).addScaledVector(arm.shy, Math.exp(-7 * dt)); UNHEAD.copy(b.head.userData.rel).invert();
    for (let go = 0; ; go++) {
      bend(arm.limb, H, G.copy(SPOT));
      arm.quaternion.copy(BACK).multiply(arm.limb.upper.quaternion);
      claw.quaternion.copy(R.copy(arm.limb.upper.quaternion).invert()).multiply(arm.limb.lower.quaternion);
      hand.quaternion.copy(R.copy(arm.limb.lower.quaternion).invert()).multiply(HAND);
      // A wrist only folds so far (a little further when the forearm rolls the palm in to the face).
      const folded = 2 * Math.acos(Math.min(1, Math.abs(hand.quaternion.w)));
      if (folded > far) hand.quaternion.slerp(Q.identity(), 1 - far / folded);
      if (go > 9 || front > 0.9) break;
      TURN.copy(arm.limb.lower.quaternion).multiply(hand.quaternion);
      let deep = 0;
      for (const [x, z, thick] of TIPS) deep = sunk(DOT.set(x, z > 0 ? -Math.sin(curl) * z - 0.01 : 0, z > 0 ? Math.cos(curl) * z : z).add(grip.position).applyQuaternion(TURN).add(G), thick, s, deep);
      for (const u of [0.45, 0.75, 1]) deep = sunk(DOT.copy(arm.limb.lower.position).lerp(G, u), 0.055, s, deep);
      if (deep < 0.002) break;
      SPOT.copy(G).add(OUT.transformDirection(b.head.userData.rel).multiplyScalar(Math.min(deep, 0.2) * (1 - front)));
    }
    arm.shy.copy(SPOT).sub(want).multiplyScalar(1 - front).clampLength(0, 0.4);
  }
  c.legs.forEach((leg) => {
    const st = pad(mix(leg.walk, leg.trot, run), leg.rest.x, leg.rest.z, g.stride * leg.size), up = st.up;
    // The rat rolls over its toes: the heel comes up first while they stay on the ground. On all fours its back feet sit further back.
    const roll = leg.toe ? go * Math.min(1.2, 0.42 * run * q.crawl + st.tip * (0.8 - 0.25 * bound) * (st.ahead ? 1 : 0.25)) : 0;
    D.set(leg.rest.x + st.x, leg.rest.y + up * g.lift * (leg.toe ? 0.6 - 0.25 * bound : 1) * leg.size * leg.rise * go + 0.27 * Math.sin(roll), leg.rest.z + st.z + 0.27 * (1 - Math.cos(roll)) - (leg.toe ? (0.19 + 0.17 * run) * q.crawl : 0)).applyMatrix4(INV);
    if (loose > 0) D.lerp(q.tuck > q.limp ? leg.curl : leg.hang, loose);
    if (leg.fist) {
      const jab = leg.side > 0 ? Math.max(0, q.arm) : 0, cock = leg.side > 0 ? Math.max(0, -q.arm) : 0;
      if (jab > 0.01) D.lerp(A.set(0.5, 1.2, 1.35), jab);
      if (cock > 0.01) D.lerp(A.set(1.3, 1.25, -0.35), cock);
      if (q.rear > 0.01) D.lerp(A.set(leg.side * mix(0.78, 0.42, smooth(0.5 + 0.9 * Math.sin(t * 9 + leg.side * 1.57))), 1.18, 0.78), q.rear);
    }
    H.copy(leg.hip).applyMatrix4(leg.parent.userData.rel);
    // The rat's knees keep pointing ahead of it, even when its back tips level to run on all fours.
    if (rat && q.crawl > 0.001) leg.pole.set(leg.side * 0.15, 0, 1).lerp(D2.set(leg.side * 0.42, 0.05, 1).transformDirection(INV), q.crawl);
    if (leg.cannon) {
      // Wolf legs have one more joint: from the toes up to the hock or wrist, which folds as the paw leaves the ground.
      const far = smooth((D2.copy(H).sub(D).length() - leg.stand) / ((leg.l1 + leg.l2 + leg.l3) * 0.99 - leg.stand));
      D2.normalize();
      TOE.copy(D);
      U.copy(leg.dir3).negate().applyAxisAngle(A.set(1, 0, 0), leg.fold * st.tip * go * (st.ahead ? 1 : -0.3) * (1 - loose)).lerp(D2, far).normalize();
      D.addScaledVector(U, leg.l3);
      bend(leg, H, D);
      leg.cannon.position.copy(D);
      TOE.sub(D).normalize();
      leg.cannon.quaternion.setFromUnitVectors(leg.dir3, TOE);
      D.addScaledVector(TOE, leg.l3);
    } else bend(leg, H, D);
    if (leg.fist) leg.lower.scale.setScalar(1 + (leg.side > 0 && f.state !== 'special' ? 0.5 * Math.min(1, Math.max(0, q.arm)) : 0)); // the punching fist swells
    if (leg.foot) {
      leg.foot.position.copy(D);
      // Paws stay flat when planted and trail their toes when lifted.
      R.copy(c.body.quaternion).invert().multiply(Q.setFromAxisAngle(A.set(1, 0, 0), leg.toe ? roll : up * 0.75 * go * (st.ahead ? 1 : 0.4)));
      leg.foot.quaternion.copy(R).slerp(Q.identity(), loose);
      if (leg.toe) leg.toe.rotation.x = (-roll * (1 - 0.6 * up) + 0.35 * up * go) * (1 - loose);
    }
  });

  // The tips of the tail's flames hang back along the path the tail has just swept.
  if (c.kind === 'ember') {
    c.bones.tail2.updateWorldMatrix(true, false);
    D.set(0, 0.45, -0.5).applyMatrix4(c.bones.tail2.matrixWorld);
    (m.lag ??= D.clone()).lerp(D, near(7, dt));
    c.trail.value.copy(m.lag).sub(D).multiplyScalar(0.8).clampLength(0, 0.32);
  }
  const blink = f.state === 'ko' ? 0.12 : (t + c.seed) % 3.4 < 0.12 ? 0.1 : 1;
  c.eyes.forEach((e) => { e.scale.y += (blink - e.scale.y) * near(40, dt); });
  c.flash = Math.max(0, c.flash - dt * 6);
  for (const s of c.skins) s.emissive.setScalar(c.flash * 0.8);
}
