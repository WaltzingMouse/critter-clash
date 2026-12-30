import * as THREE from 'three';
import { createArena } from './arena.js';
import { buildCritter, FLICKER } from './creatures.js';
import { move } from './motion.js';
import { createSim, KINDS, RULES, SIZE } from './sim.js';
import { audio } from './audio.js';

const $ = (id) => document.getElementById(id);
const LOOK = {
  ember:   { name: 'Ember',   move: 'Fireballs!', color: 0xd9481c, css: '#ff7a33' },
  boulder: { name: 'Boulder', move: 'Roll!', color: 0xf5b942, css: '#a884ee' },
  riptide: { name: 'Riptide', move: 'Strike!', color: 0x45b8d8, css: '#3aa0ea' },
  scratch: { name: 'Scratch', move: 'Burrow!', color: 0xe56f8c, css: '#f27d9c' },
};

const renderer = new THREE.WebGLRenderer({ canvas: $('c'), antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 300);
const arena = createArena(scene);
// The island was built for a radius of 9; grow it to fit the fight.
const GROW = RULES.arena / 9;
arena.group.scale.setScalar(GROW);
arena.group.traverse((o) => {
  if (!o.isDirectionalLight) return;
  const s = o.shadow.camera;
  for (const side of ['left', 'right', 'top', 'bottom', 'far']) s[side] *= GROW;
  s.updateProjectionMatrix();
});

// ---------- creatures ----------
const ball = new THREE.SphereGeometry(1, 20, 14);
const mat = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
function critter(kind) {
  const c = buildCritter(kind), { root } = c;
  // Disc under the feet so you always know which one is yours.
  const disc = new THREE.Mesh(new THREE.RingGeometry(0.98, 1.16, 36), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false }));
  disc.rotation.x = -Math.PI / 2; disc.position.y = 0.05; disc.visible = false;
  root.add(disc);
  scene.add(root);
  return { ...c, kind, disc, flash: 0, seed: Math.random() * 9 };
}

// ---------- puffs, rings, fireballs, snacks ----------
const bits = [], MAX = 420;
const puffs = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial(), MAX);
puffs.frustumCulled = false;
puffs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
const tint = new THREE.Color(), M = new THREE.Matrix4();
for (let i = 0; i < MAX; i++) puffs.setColorAt(i, tint);
scene.add(puffs);
function burst(x, y, z, color, n, speed, size = 0.16) {
  for (let i = 0; i < n && bits.length < MAX; i++) {
    const a = Math.random() * 6.28, s = speed * (0.4 + Math.random() * 0.6);
    bits.push({ x, y, z, vx: Math.cos(a) * s, vy: Math.random() * speed * 0.9, vz: Math.sin(a) * s, t: 0, life: 0.35 + Math.random() * 0.35, size: size * (0.6 + Math.random() * 0.8), color });
  }
}
// Earth thrown up by digging, and the lumps a tunnel leaves behind.
const EARTH = [0x6b4a34, 0x8a6244, 0x503627, 0xa87c55];
const dirt = (x, z, n, speed) => { for (let i = 0; i < n; i++) burst(x, 0.15, z, EARTH[i % 4], 1, speed, 0.2); };
function tunnel(f) {
  for (let i = 0; i < 2 && bits.length < MAX; i++) {
    const side = (Math.random() - 0.5) * 1.1;
    bits.push({ x: f.x + Math.cos(f.face) * side, y: 0.05, z: f.z - Math.sin(f.face) * side, vx: 0, vy: 1.6 * Math.random(), vz: 0, t: 0, life: 0.9 + Math.random() * 0.5, size: 0.42 - Math.abs(side) * 0.35, color: EARTH[Math.floor(Math.random() * 4)] });
  }
}
const waves = [];
const ringGeo = new THREE.RingGeometry(0.86, 1, 48).rotateX(-Math.PI / 2);
function wave(x, z, size, color, life = 0.4, shrink = false) {
  const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  m.position.set(x, 0.09, z); m.scale.setScalar(0.01);
  scene.add(m); waves.push({ m, size, life, t: 0, shrink });
}
const fireGeo = new THREE.SphereGeometry(0.3, 14, 10), fireMat = new THREE.MeshBasicMaterial({ color: 0xffb02e });
const guideMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, depthWrite: false });
const marker = new THREE.Mesh(ringGeo, guideMat), trail = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), guideMat);
marker.visible = trail.visible = false; scene.add(marker, trail);
const snackGeo = new THREE.SphereGeometry(0.34, 16, 12), snackMat = mat(0xff4f6d), leafMat = mat(0x58b947);
const live = new Map();
function sync(list, make, place) {
  for (const s of list) {
    if (!live.has(s.id)) { const m = make(); scene.add(m); live.set(s.id, m); }
    place(live.get(s.id), s);
    live.get(s.id).userData.seen = frame;
  }
}
function makeSnack() {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(snackGeo, snackMat));
  const leaf = new THREE.Mesh(ball, leafMat);
  leaf.position.set(0.08, 0.36, 0); leaf.scale.set(0.16, 0.05, 0.09); g.add(leaf);
  g.children[0].castShadow = true;
  return g;
}

// The glowing crystal: a tall bright cluster that drifts through every colour, with a soft beam so you can spot it anywhere.
const RAINBOW = [0xff5fa8, 0xffc53d, 0x5dffb0, 0x4fc8ff, 0xb07bff], prism = new THREE.OctahedronGeometry(1, 0);
const gemMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.15, flatShading: true });
const sideMat = gemMat.clone();
const halo = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.2, depthWrite: false, blending: THREE.AdditiveBlending });
const beam = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.13, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
function makeGem() {
  const g = new THREE.Group(), add = (geo, m, x, y, z, sx, sy, tilt = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.scale.set(sx, sy, sx); o.rotation.z = tilt; g.add(o); return o; };
  add(prism, gemMat, 0, 0.2, 0, 0.36, 0.85).castShadow = true;
  add(prism, sideMat, 0.32, -0.12, 0.08, 0.19, 0.46, -0.5); add(prism, sideMat, -0.3, -0.1, -0.1, 0.2, 0.5, 0.5); add(prism, sideMat, 0, -0.18, 0.3, 0.16, 0.36, 0.1);
  add(ball, halo, 0, 0.1, 0, 0.95, 1.15);
  add(new THREE.CylinderGeometry(0.34, 0.6, 6, 20, 1, true), beam, 0, 2.6, 0, 1, 1);
  return g;
}

// ---------- game flow ----------
let mode = 'title', sim = null, team = [], line = [], mine = 'ember', theirs = 'boulder', frame = 0;
let lastFull = 1, taught = false, shake = 0, freeze = 0, slow = 0, clock = 0, wait = 0, hover = -1, orbit = 0;
const look = new THREE.Vector3(0, 1, 0), eye = new THREE.Vector3(0, 5, 14);
const show = (id) => ['title', 'pick', 'fight', 'end'].forEach((k) => $(k).classList.toggle('hide', k !== id));
function shout(text) { const b = $('big'); b.textContent = text; b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
function clear() {
  for (const c of [...team, ...line]) scene.remove(c.root);
  for (const m of live.values()) scene.remove(m);
  live.clear(); team = []; line = [];
}

const tags = KINDS.map((k, i) => {
  const b = document.createElement('button');
  b.textContent = LOOK[k].name;
  b.onclick = () => choose(i);
  b.onmouseenter = b.onfocus = () => { hover = i; };
  b.onmouseleave = b.onblur = () => { hover = -1; };
  $('names').append(b);
  return b;
});

function toPick() {
  clear(); drag.on = false; mode = 'pick'; sim = null; hover = -1; show('pick');
  line = KINDS.map(critter);
}
function toTitle() {
  toPick(); mode = 'title'; show('title');
}
function choose(i) {
  if (mode !== 'pick') return;
  mine = KINDS[i];
  const rest = KINDS.filter((k) => k !== mine);
  theirs = rest[Math.floor(Math.random() * rest.length)];
  audio.unlock(); audio.play('pick');
  startFight();
}
function startFight() {
  clear();
  sim = createSim(mine, theirs);
  team = [critter(mine), critter(theirs)];
  team.forEach((c) => c.root.scale.setScalar(SIZE));
  team[0].disc.visible = true;
  $('move').firstElementChild.textContent = LOOK[mine].move;
  drag.on = false;
  [mine, theirs].forEach((k, s) => {
    const bar = $('hp' + s);
    bar.querySelector('b').textContent = s ? LOOK[k].name : 'You';
    bar.querySelector('.now').style.background = LOOK[k].css;
  });
  shake = freeze = slow = orbit = 0; clock = 0; wait = 1.1; mode = 'ready'; show('fight'); hud();
  shout('Ready?');
}
let sway = 0;
function finish() {
  mode = 'end'; $('big').classList.remove('pop');
  const won = sim.winner === 0;
  $('end').querySelector('h2').textContent = won ? 'You win!' : 'So close!';
  audio.play(won ? 'win' : 'lose');
  const w = sim.f[sim.winner], l = sim.f[1 - sim.winner], side = Math.atan2(l.x - w.x, l.z - w.z);
  w.state = 'party'; sway = 0;
  // Film the winner from a side where the loser isn't lying in the way.
  orbit = Math.abs(side) < 1.9 ? side - (side < 0 ? -1.9 : 1.9) : 0;
  show('end');
}
function hud() {
  sim.f.forEach((f, s) => $('hp' + s).querySelectorAll('s').forEach((e) => { e.style.transform = `scaleX(${Math.max(0, f.hp / RULES.hp)})`; }));
  const full = sim.ready();
  $('move').style.setProperty('--p', full * 100 + '%');
  $('move').classList.toggle('wait', full < 1);
  if (full === 1 && lastFull < 1 && mode === 'fight') { audio.play('hover'); wave(sim.f[0].x, sim.f[0].z, 1.8, 0xffd35c, 0.35); }
  lastFull = full;
  const boosted = sim.f[0].gem, label = (boosted ? 'Super ' : '') + LOOK[mine].move, word = $('move').firstElementChild;
  if (word.textContent !== label) word.textContent = label;
  $('move').classList.toggle('gem', boosted);
  team[0].disc.material.color.set(full === 1 ? 0xffd35c : 0xffffff);
  $('hint').classList.toggle('hide', taught || mode === 'ko');
}

function handle(e) {
  const col = e.side !== undefined ? LOOK[sim.f[e.side].kind].color : 0xffffff, pan = e.x ? Math.max(-0.6, Math.min(0.6, e.x / 12)) : 0;
  const say = (n) => audio.play(n, { pan });
  switch (e.type) {
    case 'hit':
      team[e.side].flash = 1;
      burst(e.x, 1.1, e.z, LOOK[e.by].color, e.big ? 20 : 9, e.big ? 7 : 4.5);
      burst(e.x, 1.1, e.z, 0xffffff, e.big ? 8 : 4, 4, 0.12);
      shake = Math.max(shake, e.big ? 0.45 : 0.16); freeze = e.big ? 0.09 : 0.035;
      if (e.big) wave(e.x, e.z, 2.4, 0xffffff, 0.3);
      say(e.big ? 'bigHit' : 'bonk'); break;
    case 'shove': burst(e.x, 0.7, e.z, 0xffffff, 6, 3.5, 0.12); shake = Math.max(shake, 0.06); say('bonk'); break;
    case 'windup': wave(e.x, e.z, 2, col, 0.45, true); say('windup'); break;
    case 'fire': say('fire'); break;
    case 'roll': say('roll'); break;
    case 'thud': burst(e.x, 0.3, e.z, 0xd8c7a0, 8, 4); shake = Math.max(shake, 0.2); break;
    case 'slide': burst(e.x, 0.3, e.z, 0x8ff0e6, 14, 5); say('slide'); break;
    case 'chomp': wave(e.x, e.z, 2.8, 0x8ff0e6, 0.35); burst(e.x, 1, e.z, 0xffffff, 10, 6, 0.2); say('chomp'); break;
    case 'dig': dirt(e.x, e.z, 22, 5); say('dig'); break;
    case 'rumble': wave(e.x, e.z, 2.4, 0xffffff, 0.2, true); break;
    case 'erupt': dirt(e.x, e.z, 40, 8); wave(e.x, e.z, 3, 0xe8c79a); shake = Math.max(shake, 0.3); say('erupt'); break;
    case 'dodge': burst(e.x, 0.2, e.z, 0xffffff, 8, 3); say('dodge'); break;
    case 'pop': burst(e.x, 0.9, e.z, 0xffa02e, 6, 3); break;
    case 'burn': burst(e.x, 0.8, e.z, 0xe05cff, 6, 3); team[e.side].flash = 0.5; break;
    case 'danger': shout('Stay inside!'); say('danger'); break;
    case 'gem': wave(e.x, e.z, 3, 0xffffff, 0.6, true); say('gemDrop'); break;
    case 'charge': RAINBOW.forEach((c) => burst(e.x, 1.1, e.z, c, 7, 6)); wave(e.x, e.z, 3, 0xffffff, 0.45); say('gemTake'); break;
    case 'super': RAINBOW.forEach((c) => burst(e.x, 0.8, e.z, c, 4, 7)); wave(e.x, e.z, 3.4, col, 0.5); shake = Math.max(shake, 0.2); say('super'); break;
    case 'toss': say('snackDrop'); break;
    case 'eat': burst(e.x, 1.2, e.z, 0x7fe36b, 14, 4); say('snackEat'); break;
    case 'ko': shake = 0.7; slow = 1.1; wait = 1.7; mode = 'ko'; burst(e.x, 1, e.z, 0xffe08a, 40, 9, 0.2); shout('K.O.!'); say('ko'); break;
  }
}

// ---------- input ----------
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), spot = new THREE.Vector3();
function aim(e) { ndc.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2); ray.setFromCamera(ndc, camera); }
// Aim at where each critter stands, not at its hopping body, so hovering never flickers.
function critterAt(e) {
  aim(e);
  let hit = -1, best = 1.4;
  line.forEach((c, i) => {
    const d = ray.ray.distanceToPoint(v.set(c.root.position.x, 1.15, c.root.position.z));
    if (d < best) { best = d; hit = i; }
  });
  return hit;
}
const drag = { on: false, clientX: 0, clientY: 0 };
const track = (e) => { drag.clientX = e.clientX; drag.clientY = e.clientY; };
$('c').addEventListener('pointermove', (e) => {
  track(e);
  if (mode === 'pick') hover = critterAt(e);
  $('c').style.cursor = mode === 'pick' ? (hover >= 0 ? 'pointer' : '') : mode === 'fight' ? (drag.on ? 'grabbing' : 'grab') : '';
});
$('c').addEventListener('pointerdown', (e) => {
  audio.unlock(); track(e);
  if (mode === 'title') return;
  if (mode === 'pick') { const i = critterAt(e); if (i >= 0) choose(i); return; }
  drag.on = true; $('c').style.cursor = 'grabbing'; $('c').setPointerCapture(e.pointerId);
});
function drop() { drag.on = false; if (mode === 'fight') $('c').style.cursor = 'grab'; if (sim) sim.release(); }
for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) $('c').addEventListener(n, drop);
addEventListener('blur', drop);
function fire() {
  if (mode !== 'fight') return;
  if (sim.use()) { const b = $('move'); b.classList.remove('hit'); void b.offsetWidth; b.classList.add('hit'); }
}
$('move').onclick = fire;
const KEYS = { KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };
const held = new Set();
addEventListener('keydown', (e) => { if (KEYS[e.code] && !e.ctrlKey && !e.metaKey) { held.add(e.code); if (mode !== 'title' && mode !== 'pick' && mode !== 'end') e.preventDefault(); } });
addEventListener('keyup', (e) => held.delete(e.code));
addEventListener('blur', () => held.clear());
function walk() {
  let x = 0, z = 0;
  for (const k of held) { x += KEYS[k][0]; z += KEYS[k][1]; }
  x = Math.sign(x); z = Math.sign(z);
  if (x || z) taught = true;
  sim.move(x, z);
}
addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || (mode !== 'fight' && mode !== 'ready' && mode !== 'ko')) return;
  e.preventDefault();
  if (!e.repeat) fire();
});
$('play').onclick = () => { if (mode !== 'title') return; audio.unlock(); audio.play('pick'); mode = 'pick'; hover = -1; show('pick'); };
$('again').onclick = startFight;
$('swap').onclick = toPick;

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();

// ---------- every frame ----------
const v = new THREE.Vector3();
// Eases a creature's accents towards how powered-up it is, with a gentle throb.
function shine(c, want, dt, t) {
  c.power = (c.power || 0) + (want - (c.power || 0)) * (1 - Math.exp(-7 * dt));
  c.charge(c.power * (0.85 + 0.15 * Math.sin(t * 6)));
}
function tick(real) {
  frame++;
  const t = (tick.t = (tick.t || 0) + real);
  let dt = real;
  if (freeze > 0) { freeze -= real; dt = 0; }
  if (slow > 0) { slow -= real; dt *= 0.3; }

  if (mode === 'pick' || mode === 'title') {
    const narrow = camera.aspect < 1, gap = narrow ? 2.5 : 3;
    line.forEach((c, i) => {
      const on = hover === i;
      const x = narrow ? (i % 2 ? 1.5 : -1.5) : (i - 1.5) * gap, z = narrow ? (i < 2 ? -3.2 : 2) : 0;
      move(c, { kind: c.kind, x, z, y: 0, face: 0.45, state: on ? 'party' : 'idle', t: 0, dur: 0 }, { dt: real, t });
      shine(c, on ? 0.6 : 0, real, t);
      v.set(x, -0.35, z + 1).project(camera);
      tags[i].style.left = (v.x + 1) / 2 * innerWidth + 'px';
      tags[i].style.top = (1 - v.y) / 2 * innerHeight + 'px';
      tags[i].classList.toggle('on', on);
    });
    arena.setRing(9, 0); marker.visible = trail.visible = false;
    eye.set(Math.sin(t * 0.2) * 0.6, narrow ? 14 : 4, narrow ? 14 : Math.max(11.5, 19 / camera.aspect)); look.set(0, 1.1, 0);
    if (mode === 'title') { eye.set(Math.sin(t * 0.12) * 5, 3.4, eye.z + 2.5); look.y = narrow ? 1.1 : 2.3; }
  } else {
    if (mode === 'ready') { wait -= real; if (wait <= 0) { mode = 'fight'; shout('Fight!'); audio.play('go'); } }
    if (mode === 'fight' || mode === 'ko') {
      if (mode === 'fight') walk();
      if (drag.on && !held.size && mode === 'fight') { aim(drag); if (ray.ray.intersectPlane(floor, spot)) { sim.guide(spot.x, spot.z, true); taught = true; } }
      clock = Math.min(clock + dt, 0.1);
      while (clock >= 1 / 60) {
        sim.step(1 / 60); clock -= 1 / 60;
        const evs = sim.events.splice(0);
        evs.forEach(handle);
        if (freeze > 0) break;
      }
      hud();
    }
    if (mode === 'ko') { wait -= real; if (wait <= 0) finish(); }
    const between = mode === 'fight' || mode === 'ko' ? Math.min(1, clock * 60) : 1;
    sim.f.forEach((f, i) => move(team[i], f, {
      dt: mode === 'end' ? real : dt, t, k: between, foe: mode === 'end' ? null : sim.f[1 - i],
      face: mode === 'end' && f.state === 'party' ? Math.atan2(eye.x - f.x, eye.z - f.z) : null,
    }));
    sim.f.forEach((f, i) => {
      const on = f.state !== 'ko' && (f.gem || f.big);
      shine(team[i], on ? 1 : f.state === 'windup' && f.move === 'special' ? 0.4 : 0, real, t);
      if (on && dt > 0 && frame % 5 === 0 && f.y > -1) burst(f.x, 0.5 + Math.random(), f.z, RAINBOW[Math.floor(Math.random() * 5)], 1, 1.6, 0.13);
    });
    if (dt > 0) sim.f.forEach((f) => {
      if (f.y < -1.5) tunnel(f);
      if (f.state === 'special' && f.kind === 'riptide' && !f.landed && f.t < 0.42) burst(f.x - Math.sin(f.face), 0.15, f.z - Math.cos(f.face), frame % 2 ? 0x8ff0e6 : 0xffffff, 2, 2, 0.18);
    });
    const g = mode === 'fight' && sim.goal;
    marker.visible = trail.visible = !!g;
    if (g) {
      const at = team[0].root.position, dx = g.x - at.x, dz = g.z - at.z, far = Math.hypot(dx, dz);
      marker.position.set(g.x, 0.08, g.z); marker.scale.setScalar(0.55 + Math.sin(t * 9) * 0.05);
      trail.visible = far > 1.7;
      trail.position.set(at.x + dx / 2, 0.07, at.z + dz / 2); trail.rotation.y = Math.atan2(dx, dz); trail.scale.set(0.14, 1, Math.max(0.01, far - 1.7));
    }
    arena.setRing(sim.ring / GROW, sim.danger);
    sync(sim.shots, () => new THREE.Mesh(fireGeo, fireMat), (m, s) => {
      // A fireball leaves from the wolf's open mouth, small, then swells and settles onto its path.
      const x = s.x + s.vx * (between - 1) / 60, z = s.z + s.vz * (between - 1) / 60, u = m.userData;
      if (!u.from) { team[s.side].maw.getWorldPosition(v); u.from = new THREE.Vector3(v.x - x, v.y - 0.77, v.z - z); u.age = 0; } else u.age += dt;
      const left = Math.exp(-u.age * 7);
      m.scale.setScalar((sim.f[s.side].big ? 1.45 : 1) * (1 - 0.65 * Math.exp(-u.age * 16)));
      m.position.set(x + u.from.x * left, 0.77 + u.from.y * left, z + u.from.z * left);
      if (frame % 2 && u.age > 0.05) burst(m.position.x, m.position.y, m.position.z, 0xff6a1f, 1, 0.8);
    });
    sync(sim.snacks, makeSnack, (m, s) => { m.position.set(s.x, 0.4 + Math.max(0, 1 - s.t / 0.5) ** 2 * 7, s.z); m.rotation.y = t * 2; });

    sync(sim.gem ? [sim.gem] : [], makeGem, (m, s) => {
      m.position.set(s.x, 1.05 + Math.sin(t * 2.6) * 0.12 + Math.max(0, 1 - s.t / 0.6) ** 2 * 8, s.z); m.rotation.y = t * 1.5;
      m.scale.setScalar(s.t > RULES.gemLasts - 2 ? 0.88 + 0.12 * Math.sin(t * 14) : 1); // trembles before it fades
      const h = (t * 0.16) % 1;
      gemMat.color.setHSL(h, 0.9, 0.6); gemMat.emissive.setHSL(h, 1, 0.45); sideMat.color.setHSL((h + 0.3) % 1, 0.9, 0.62); sideMat.emissive.setHSL((h + 0.3) % 1, 1, 0.45);
      halo.color.setHSL(h, 1, 0.6); beam.color.setHSL((h + 0.15) % 1, 1, 0.65);
      if (frame % 4 === 0) burst(s.x, 1, s.z, RAINBOW[frame / 4 % 5], 1, 2, 0.12);
    });

    const [a, b] = sim.f, end = mode === 'end', w = sim.f[Math.max(0, sim.winner)];
    const tall = Math.max(1, 1.25 / camera.aspect);
    if (end) sway += real * 0.4;
    const turn = orbit + (end ? Math.sin(sway) * 0.3 : 0);
    const far = end ? 11 * tall : (12.5 + Math.hypot(a.x - b.x, a.z - b.z) * 0.55) * tall, k = 1 - Math.exp(-3 * real);
    v.set(end ? w.x : (a.x + b.x) / 2, end ? 1.9 : 0.7, end ? w.z : (a.z + b.z) / 2);
    look.lerp(v, k);
    v.set(look.x + Math.sin(turn) * far * 0.85, far * (end ? 0.4 : 0.72), look.z + Math.cos(turn) * far * 0.85);
    eye.lerp(v, k);
  }
  for (const [id, m] of live) if (m.userData.seen !== frame) { scene.remove(m); live.delete(id); }

  for (let i = bits.length - 1; i >= 0; i--) {
    const p = bits[i];
    p.t += dt; p.vy -= 13 * dt; p.x += p.vx * dt; p.y = Math.max(0.05, p.y + p.vy * dt); p.z += p.vz * dt;
    if (p.t >= p.life) { bits[i] = bits[bits.length - 1]; bits.pop(); }
  }
  puffs.count = bits.length;
  bits.forEach((p, i) => {
    const s = p.size * (1 - p.t / p.life);
    puffs.setMatrixAt(i, M.makeScale(s, s, s).setPosition(p.x, p.y, p.z));
    puffs.setColorAt(i, tint.set(p.color));
  });
  puffs.instanceMatrix.needsUpdate = puffs.instanceColor.needsUpdate = true;
  for (let i = waves.length - 1; i >= 0; i--) {
    const w = waves[i], p = (w.t += dt) / w.life;
    if (p >= 1) { scene.remove(w.m); w.m.material.dispose(); waves.splice(i, 1); continue; }
    w.m.scale.setScalar(w.size * (w.shrink ? 1.05 - p * 0.55 : 0.2 + p * 0.8));
    w.m.material.opacity = w.shrink ? 0.4 + p * 0.5 : 1 - p;
  }

  FLICKER.value = t;
  arena.update(real, t);
  shake = Math.max(0, shake - real * 1.6);
  camera.position.copy(eye); camera.lookAt(look);
  camera.position.x += (Math.random() - 0.5) * shake; camera.position.y += (Math.random() - 0.5) * shake;
  renderer.render(scene, camera);
}

let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now; tick(dt); requestAnimationFrame(loop);
}
toTitle();
requestAnimationFrame(loop);

// Small handle used for testing.
window.game = { get mode() { return mode; }, get sim() { return sim; }, get team() { return team; }, get line() { return line; }, tick, hover(i) { hover = i; }, info: renderer.info, stage: { renderer, scene, camera }, choose, run(s) { for (let i = 0; i < s * 60; i++) tick(1 / 60); } };
