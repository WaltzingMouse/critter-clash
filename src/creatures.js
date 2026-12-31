import * as THREE from 'three';
import { sculpt, stroke, tube } from './sculpt.js';
import { aura, burning, feeler, flames, finned, furry, scaly, sleek, stony, ratEye, reptileEye, wolfEye } from './surface.js';
import { clumps, cobbles, scales } from './coat.js';

// Four creatures, each sculpted as one smooth skin. Forward is +z, the ground is y = 0.
const ball = new THREE.SphereGeometry(1, 20, 14), tooth = new THREE.ConeGeometry(1, 1, 10);
// A six-sided crystal, one unit long, base at the origin.
const RATLID = new THREE.SphereGeometry(1, 20, 8, 0, Math.PI * 2, 0, 1.12);
export const SHARD = new THREE.LatheGeometry([[0, -0.15], [0.7, -0.15], [1, 0.62], [0, 1]].map(([x, y]) => new THREE.Vector2(x, y)), 6);
// Boulder's gold crystal, on his back and where it bursts from the ground: dark amber at the root, clearing to pale honey at the tip,
// with a deep middle and light caught along its edges. emissiveIntensity is how strongly it lights up from within: at full strength
// it's near dark at the root and climbs through orange and gold to a blazing lemon tip, the way Ember goes from dark legs to bright fire.
// The golden light in the air round a powered-up crystal's tip.
export function tipGlow(size) { const o = aura(size); o.material.color.setRGB(1, 1.9, 1.3); o.material.opacity = 0; return o; }
export function goldShard() {
  const m = mat(0xffffff, { emissive: 0xff9a1c, emissiveIntensity: 0.1, roughness: 0.38, metalness: 0, flatShading: true });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vUp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvUp = clamp((position.y + 0.15) / 1.15, 0.0, 1.0);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vUp;').replace('#include <emissivemap_fragment>', `
      float edge = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 2.0);
      float light = clamp(vUp * 1.0 + edge * 0.4 - 0.2, 0.0, 1.0);
      vec3 amber = mix(vec3(0.07, 0.016, 0.012), vec3(0.52, 0.17, 0.02), smoothstep(0.02, 0.6, light));
      amber = mix(amber, vec3(1.0, 0.66, 0.2), smoothstep(0.5, 1.0, light));
      diffuseColor.rgb *= amber;
      float lit = smoothstep(0.15, 1.2, totalEmissiveRadiance.r), face = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
      vec3 bright = mix(vec3(0.13, 0.02, 0.004), vec3(1.0, 0.2, 0.002), smoothstep(0.08, 0.46, vUp)); // powered up: dark root, orange, gold, blazing lemon tip
      bright = mix(bright, vec3(2.0, 0.86, 0.01), smoothstep(0.38, 0.74, vUp));
      bright = mix(bright, vec3(4.2, 3.3, 0.16), smoothstep(0.68, 1.0, vUp)) * (0.6 + 0.4 * face + 0.3 * edge);
      float hold = lit;
      totalEmissiveRadiance = mix(totalEmissiveRadiance * (0.12 + 0.88 * light), bright, lit);
      #ifdef USE_COLOR
        totalEmissiveRadiance *= vColor * vColor; hold *= vColor.r * vColor.r;
      #endif
      diffuseColor.rgb *= 1.0 - 0.75 * hold; // lit from within: daylight on top would only wash the gold out`);
  };
  return m;
}
const mat = (color, extra) => new THREE.MeshStandardMaterial({ color, roughness: 0.62, ...extra });
const BLACK = 0x1b1420, BONE = 0xf1e6cc;
const black = mat(BLACK), bone = mat(BONE);

function part(parent, geo, m, x = 0, y = 0, z = 0, sx = 1, sy = sx, sz = sx) {
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z); o.scale.set(sx, sy, sz); o.castShadow = true;
  parent.add(o);
  return o;
}

// Shapes are sculpted once per creature and shared between copies.
const kept = new Map();
const keep = (name, make) => { if (!kept.has(name)) kept.set(name, make()); return kept.get(name); };
const shape = (name, draw, opts) => keep(name, () => {
  const list = [];
  draw((color, pts, radii, o) => stroke(list, color, pts, radii, o));
  return sculpt(list, opts);
});

// The rat's joints, shared by its skin, its hands and feet, and its bones.
const ELBOW = [0.52, 1.1, 0.12], WRIST = [0.5, 1.16, 0.53], KNEE = [0.34, 0.5, 0.2], HEEL = [0.32, 0.105, -0.1];
const on = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
// Fingers: sideways place, length. Toes: sideways place, where they start, length.
const FINGERS = [[-0.052, 0.12], [-0.018, 0.155], [0.018, 0.155], [0.052, 0.12]];
const TOES = [[-0.075, 0.13, 0.11], [-0.04, 0.18, 0.15], [0, 0.19, 0.165], [0.04, 0.18, 0.15], [0.075, 0.13, 0.11]];

// A rat's ear: a thin, cupped, rounded shell on a narrow rolled base, pink inside, dark behind. Built around its own root, then
// leaned out to the side and turned to listen ahead.
function earShell(side) {
  // Built in rings from the middle of the cup out to the rim, inside and back, so the rim is one smooth unbroken line.
  const pos = [], col = [], tri = [], NA = 44, NR = 12, high = 0.36, wide = 0.152;
  const hood = new THREE.Color(0x35323a), pink = new THREE.Color(0xdd7f8c), pale = new THREE.Color(0xeba3a8), deep = new THREE.Color(0x8f4450), c = new THREE.Color();
  const lean = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-0.26, side * 0.5, side * -0.62, 'ZYX')).setPosition(side * 0.128, 1.86, 0.33), p = new THREE.Vector3();
  const soft = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (const back of [0, 1]) for (let j = 0; j <= NR; j++) for (let i = 0; i <= NA; i++) {
    const r = Math.sin((j / NR) * Math.PI / 2), a = (i / NA) * Math.PI * 2, y = Math.cos(a) * r, x = Math.sin(a) * r;
    // Round on top, narrowing to a stem that sits in the fur.
    const v = 0.56 + y * (y > 0 ? 0.44 : 0.56), across = wide * (1 - 0.42 * soft(0, 1, -y));
    const cup = (0.06 + 0.045 * (1 - soft(0, 0.6, v))) * (1 - r * r), thick = 0.004 + 0.018 * Math.sqrt(1 - r * r);
    // The outer edge stands a little prouder than the inner one, and the top nods back.
    p.set(x * across * (1 + 0.08 * side * x), v * high, -cup - back * thick - 0.05 * v * v + 0.012 * x * side).applyMatrix4(lean);
    pos.push(p.x, p.y, p.z);
    if (back) c.copy(hood).lerp(pink, 0.25 * soft(0.9, 1, r)); else c.copy(pink).lerp(pale, 0.7 * soft(0.5, 0.92, r)).lerp(deep, 0.85 * (1 - soft(0.08, 0.5, v)) * (1 - r * r)).lerp(hood, 0.55 * soft(0.93, 1, r));
    col.push(c.r, c.g, c.b);
  }
  const row = NA + 1, sheet = row * (NR + 1);
  for (let j = 0; j < NR; j++) for (let i = 0; i < NA; i++) {
    const a = j * row + i, b = a + 1, d = a + row, e = d + 1;
    tri.push(a, b, e, a, e, d, a + sheet, e + sheet, b + sheet, a + sheet, d + sheet, e + sheet);
  }
  // A narrow band closes the rim.
  for (let i = 0; i < NA; i++) { const a = NR * row + i, b = a + 1; tri.push(a, b + sheet, a + sheet, a, b, b + sheet); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(tri); geo.computeVertexNormals();
  return geo;
}

const SHAPES = {
  // Fire wolf: deep chest, tucked waist, strong legs on big paws, jaws of matching length.
  ember(add) {
    const red = 0xc9421c, deep = 0x8f2a18, dark = 0x4a1a18, gold = 0xeca052, warm = 0xe0703a;
    add(red, [[0, 1.02, 0.36], [0, 1.02, 0.12], [0, 1.03, -0.12], [0, 1.03, -0.36], [0, 1.03, -0.58]], [0.345, 0.3, 0.262, 0.252, 0.262], { s: [1.12, 1, 1], bone: ['core', 'core', 'hind', 'hind'] });
    add(red, [[0, 0.95, 0.44]], 0.3, { k: 0.2 });
    add(red, [[0, 1.12, 0.5], [0, 1.5, 0.8]], [0.32, 0.215], { k: 0.2, bone: 'neck' });
    add(red, [[0, 1.62, 0.88]], 0.245, { bone: 'head' });
    // Muzzle and lower jaw end almost together: only the nose reaches past the chin.
    add([red, 0xb8552c], [[0, 1.575, 1.0], [0, 1.52, 1.31]], [0.165, 0.095], { k: 0.11, bone: 'head' });
    add([warm, gold], [[0.05, 1.5, 1.04], [0.043, 1.474, 1.28]], [0.088, 0.06], { k: 0.05, both: true, bone: 'head' });
    add([warm, gold], [[0, 1.44, 0.96], [0, 1.385, 1.285]], [0.1, 0.066], { k: 0.035, bone: 'jaw' });
    add(BLACK, [[-0.022, 1.56, 1.38], [0.022, 1.56, 1.38]], 0.048, { k: 0.025, bone: 'head' });
    add(0x2a1014, [[0.012, 1.428, 1.36], [0.09, 1.434, 1.24], [0.15, 1.47, 1.03]], 0.014, { paint: true, k: 0.035, both: true });
    // A heavy brow, low in the middle, so it always looks cross.
    add([red, 0xa8361a, red], [[0.045, 1.685, 1.06], [0.125, 1.742, 1.045], [0.2, 1.79, 0.93]], [0.046, 0.046, 0.032], { k: 0.09, both: true, bone: 'head' });
    add(0x4a1812, [[0.06, 1.69, 1.1], [0.13, 1.74, 1.07], [0.2, 1.785, 0.96]], [0.012, 0.022, 0.01], { paint: true, k: 0.06, both: true });
    add([deep, 0x2c1013, 0x0e0507], [[0.135, 1.76, 0.77], [0.175, 1.93, 0.785], [0.2, 2.12, 0.78]], [0.135, 0.09, 0.022], { s: [1, 1, 1.35], k: 0.07, both: true, bone: ['ear*', 'tip*'] });
    add(0x5a2218, [[0.15, 1.85, 0.875], [0.192, 2.0, 0.85]], [0.055, 0.02], { cut: true, both: true });
    // Shaggy cheeks, chest and thighs: pointed locks that break up the outline.
    const lock = (pts, wide, bone, tint = warm) => add([red, tint], pts, pts.map((_, i) => (i === pts.length - 1 ? 0.022 : wide * (1 - i * 0.18))), { k: 0.09, both: true, sharp: true, bone });
    lock([[0.17, 1.58, 0.86], [0.25, 1.52, 0.72], [0.33, 1.43, 0.55]], 0.115, 'head');
    lock([[0.15, 1.48, 0.86], [0.21, 1.38, 0.76], [0.26, 1.24, 0.64]], 0.105, 'head');
    lock([[0.17, 1.3, 0.72], [0.24, 1.14, 0.7], [0.26, 0.96, 0.64]], 0.14, 'neck');
    lock([[0.08, 1.2, 0.8], [0.1, 1.02, 0.84], [0.09, 0.84, 0.8]], 0.13, 'neck', gold);
    lock([[0.23, 0.82, -0.66], [0.25, 0.7, -0.73], [0.255, 0.58, -0.78]], 0.1, 'up1*', deep);
    // Front leg: shoulder, elbow against the ribs, straight forearm, wrist, toes.
    add([red, red, deep, dark, dark], [[0.18, 1.0, 0.46], [0.235, 0.68, 0.29], [0.245, 0.48, 0.33], [0.25, 0.25, 0.375], [0.25, 0.1, 0.43]], [0.205, 0.145, 0.118, 0.088, 0.08], { both: true, bone: ['up0*', 'low0*', 'low0*', 'can0*'] });
    // Back leg: heavy thigh, knee forward, narrowing to a hock that points back, then a lean shin sloping down to the toes.
    add([red, red, red, deep], [[0.14, 1.0, -0.6], [0.2, 0.84, -0.545], [0.225, 0.64, -0.51], [0.235, 0.49, -0.69]], [0.25, 0.205, 0.148, 0.092], { k: 0.22, both: true, bone: ['up1*', 'up1*', 'low1*'] });
    add([deep, dark, dark, dark], [[0.235, 0.49, -0.69], [0.245, 0.35, -0.85], [0.248, 0.22, -0.815], [0.25, 0.1, -0.765]], [0.092, 0.064, 0.056, 0.06], { k: 0.05, both: true, bone: ['low1*', 'can1*', 'can1*'] });
    // A full wolf's brush that turns to fire: fur at the root, glowing hotter and hotter until the tip is all flame.
    add([red, red, red, 0xc8401a], [[0, 1.1, -0.74], [0, 1.08, -1.02], [0, 1.14, -1.3], [0, 1.3, -1.56], [0, 1.5, -1.76], [0, 1.66, -1.86]], [0.095, 0.13, 0.16, 0.125, 0.06, 0.012], { k: 0.14, heat: [0, 0.08, 0.26, 0.42, 0.55, 0.6], bone: ['tail1', 'tail1', 'tail2'] });
    // Big paws grow out of the legs: a round pad, up on three toes. The back ones are slimmer at the heel and longer in the toe.
    for (const [z, n] of [[0.43, 0], [-0.76, 1]]) {
      const far = n * 0.045;
      add(dark, [[0.25, n ? 0.082 : 0.095, z + 0.01 + far]], n ? 0.076 : 0.088, { k: 0.06, both: true, bone: `foot${n}*` });
      for (const x of [-0.08, 0, 0.08]) add(dark, [[0.25 + x * 0.65, 0.09, z + 0.03], [0.25 + x, 0.06, z + (x ? 0.125 : 0.155) + far]], [0.055, 0.057], { k: 0.022, both: true, bone: `foot${n}*` });
      for (const x of [-0.041, 0.041]) add(0x1a0709, [[0.25 + x, 0.125, z + 0.1 + far], [0.25 + x * 1.05, 0.04, z + 0.19 + far]], 0.007, { paint: true, k: 0.035, both: true });
    }
    add(gold, [[0, 0.66, 0.6], [0, 0.74, -0.6]], [0.18, 0.1], { paint: true, k: 0.2 });
    add(gold, [[0, 1.32, 0.96], [0, 0.82, 0.8]], [0.1, 0.17], { paint: true, k: 0.3 });
    // A warm ridge down the nape for the mane of fire to rise from (the fire itself is in FIRE below).
    add(red, [[0, 1.7, 0.7], [0, 1.5, 0.48], [0, 1.24, 0.12]], [0.1, 0.13, 0.1], { k: 0.12, heat: [0.4, 0.55, 0.52], bone: ['head', 'neck'] });
    add(red, [[0, 1.24, 0.12], [0, 1.23, -0.2], [0, 1.21, -0.52]], [0.1, 0.085, 0.07], { k: 0.12, heat: [0.52, 0.48, 0.16], bone: ['core', 'hind'] });
  },
  // One-eyed stone giant, worn smooth like a river boulder, with gold running through the stone.
  boulder(add) {
    const stone = 0x8266bd, dark = 0x45316f, pale = 0xa58cd6, gold = 0xf5b942;
    add(stone, [[-0.36, 1.3, -0.1], [0.36, 1.3, -0.1]], 0.5, { k: 0.2 });
    add(stone, [[0, 1.52, -0.26]], 0.48, { k: 0.2 });
    add([stone, dark], [[0, 1.0, -0.06], [0, 0.7, -0.06]], [0.46, 0.4], { k: 0.2 });
    add(stone, [[0.86, 1.44, -0.02]], 0.37, { k: 0.12, both: true });
    add([stone, dark, stone], [[0.95, 1.36, 0], [1.13, 0.92, 0.08], [1.13, 0.46, 0.24]], [0.28, 0.2, 0.31], { k: 0.12, both: true, bone: ['up0*', 'low0*'] });
    for (const x of [-0.2, 0, 0.2]) add(dark, [[1.13 + x, 0.36, 0.46], [1.13 + x, 0.2, 0.44]], 0.115, { k: 0.05, both: true, bone: 'low0*' });
    add(dark, [[0.3, 0.66, -0.02], [0.35, 0.22, 0.03]], [0.27, 0.21], { both: true, bone: 'low1*' });
    add(stone, [[0, 1.42, 0.5]], 0.34, { k: 0.1, bone: 'head' });
    add(dark, [[-0.24, 1.62, 0.7], [0, 1.59, 0.8], [0.24, 1.62, 0.7]], 0.1, { k: 0.08, bone: 'head' });
    add(stone, [[-0.17, 1.2, 0.68], [0.17, 1.2, 0.68]], 0.14, { k: 0.06, bone: 'head' });
    add(0x1c1430, [[-0.13, 1.42, 0.88], [0.13, 1.42, 0.88]], 0.1, { cut: true });
    add(pale, [[0, 1.95, -0.2]], 0.36, { paint: true, k: 0.3 });
    add(pale, [[0.95, 1.85, 0]], 0.26, { paint: true, k: 0.25, both: true });
    // Veins of gold, spreading from where the shards break through.
    const vein = { paint: true, k: 0.05, both: true };
    add(gold, [[0.12, 1.0, 0.42], [0.26, 0.86, 0.36], [0.3, 0.68, 0.34]], 0.045, vein);
    add(gold, [[0.98, 1.66, 0.28], [1.14, 1.4, 0.24], [1.08, 1.2, 0.26]], 0.045, vein);
    add(gold, [[1.36, 0.8, 0.16], [1.42, 0.6, 0.28], [1.34, 0.44, 0.44]], 0.045, vein);
    add(gold, [[0.12, 1.9, 0.02], [0.4, 1.74, 0.2], [0.62, 1.7, 0.28]], 0.05, vein);
  },
  stump(add) {
    add(0x45316f, [[0, 0, -0.06], [0, 0, 0.1]], 0.2, { s: [1, 1.5, 1] });
    for (const x of [-0.13, 0, 0.13]) add(0x8266bd, [[x, -0.04, 0.25]], 0.085, { k: 0.05 });
  },
  // Sea serpent dragon: one long low body, neck held up, jaws that open. The only one with teeth.
  riptide(add) {
    const blue = 0x2779bd, navy = 0x123a6e, pale = 0xd6ece4, aqua = 0x63d6d0;
    add([blue, blue, blue, blue, blue, blue, blue, navy, navy, navy],
      [[0, 1.4, 0.8], [0, 0.95, 0.84], [0, 0.52, 0.6], [0, 0.37, 0.15], [0, 0.35, -0.3], [0, 0.32, -0.8], [0, 0.28, -1.3], [0, 0.22, -1.8], [0, 0.17, -2.3], [0, 0.24, -2.8]],
      [0.19, 0.24, 0.31, 0.35, 0.34, 0.31, 0.26, 0.2, 0.13, 0.06],
      { k: 0.14, bone: ['neck2', 'neck1', 'core', 'core', 'mid', 'tail1', 'tail2', 'tail3', 'tail4'] });
    add(blue, [[0, 1.5, 0.84]], 0.23, { k: 0.12, bone: 'head' });
    add([blue, navy], [[0, 1.48, 0.98], [0, 1.43, 1.48]], [0.18, 0.1], { s: [0.85, 1, 1], k: 0.1, bone: 'head' });
    add(navy, [[0.075, 1.5, 1.46]], 0.05, { k: 0.05, both: true, bone: 'head' });
    add(navy, [[0.1, 1.64, 1.12], [0.21, 1.68, 0.88], [0.26, 1.78, 0.6]], [0.05, 0.075, 0.02], { k: 0.06, both: true, bone: 'head' });
    add([blue, pale], [[0, 1.3, 0.9], [0, 1.22, 1.4]], [0.13, 0.075], { s: [0.8, 1, 1], k: 0.05, bone: 'jaw' });
    add(0x5a1024, [[0, 1.335, 1.08], [0, 1.31, 1.56]], [0.03, 0.045], { s: [0.3, 1, 1], cut: true });
    // Frill, back fins and a fanned tail.
    const fin = { s: [3.2, 1, 1], k: 0.06 };
    add([navy, aqua], [[0.17, 1.46, 0.78], [0.5, 1.72, 0.42]], [0.14, 0.025], { s: [1, 1, 2.2], k: 0.05, both: true, bone: 'head' });
    add([navy, aqua], [[0.17, 1.36, 0.76], [0.52, 1.36, 0.4]], [0.12, 0.025], { s: [1, 1, 2.2], k: 0.05, both: true, bone: 'head' });
    for (const [y, z, r, up, back, b] of [[1.62, 0.72, 0.13, 0.36, 0.26, 'head'], [1.14, 0.62, 0.15, 0.24, 0.34, 'neck2'], [0.74, 0.36, 0.17, 0.32, 0.32, 'core'], [0.66, -0.06, 0.18, 0.36, 0.3, 'core'],
      [0.6, -0.52, 0.17, 0.33, 0.3, 'mid'], [0.53, -1.0, 0.15, 0.29, 0.28, 'tail1'], [0.44, -1.5, 0.12, 0.24, 0.25, 'tail2'], [0.33, -1.98, 0.1, 0.18, 0.22, 'tail3']])
      add([navy, aqua], [[0, y, z], [0, y + up, z - back]], [r, 0.03], { ...fin, bone: b });
    add([navy, aqua], [[0, 0.24, -2.68], [0, 0.66, -3.14]], [0.13, 0.03], { ...fin, bone: 'tail4' });
    add([navy, aqua], [[0.02, 0.22, -2.66], [0.4, 0.26, -3.12]], [0.13, 0.03], { s: [1, 3, 1], k: 0.06, both: true, bone: 'tail4' });
    add(pale, [[0, 1.2, 1.14], [0, 0.82, 1.1], [0, 0.32, 0.92], [0, 0.05, 0.3], [0, 0.02, -0.5], [0, 0.03, -1.5], [0, 0.06, -2.3]], [0.14, 0.18, 0.22, 0.2, 0.18, 0.12, 0.05], { paint: true, k: 0.07 });
  },
  // Giant hooded rat up on its hind legs: heavy haunches, arched back, low-slung neck, thin ears, paws held to its chest.
  scratch(add) {
    const fur = 0xe2d3bb, belly = 0xf1e7d4, dusk = 0xa08c7c, hood = 0x35323a, pink = 0xdd7f8c;
    add(fur, [[0, 0.78, -0.18]], 0.41, { k: 0.2 });
    add(fur, [[0, 0.9, -0.2], [0, 1.2, -0.14], [0, 1.42, 0.02]], [0.4, 0.34, 0.25], { k: 0.2, bone: ['core', 'chest'] });
    add(hood, [[0, 1.46, 0.08], [0, 1.68, 0.3]], [0.23, 0.175], { k: 0.16, bone: 'neck' });
    // Head: a long wedge, one gentle line from the crown to a blunt nose, with full cheeks and a small chin tucked under.
    add(hood, [[0, 1.8, 0.38]], 0.205, { k: 0.12, bone: 'head' });
    add([hood, hood, hood, fur], [[0, 1.8, 0.5], [0, 1.765, 0.672], [0, 1.718, 0.8], [0, 1.69, 0.872]], [0.165, 0.134, 0.099, 0.074], { k: 0.1, bone: 'head' });
    add(hood, [[0.1, 1.69, 0.5]], 0.115, { k: 0.12, both: true, bone: 'head' });
    add(belly, [[0.043, 1.657, 0.86]], 0.062, { k: 0.05, both: true, bone: 'head' });
    add(belly, [[0, 1.63, 0.6], [0, 1.602, 0.795]], [0.092, 0.046], { k: 0.05, bone: 'head' });
    add(pink, [[0, 1.704, 0.938]], 0.036, { k: 0.025, bone: 'head' });
    add(hood, [[0.085, 1.885, 0.66], [0.12, 1.895, 0.56]], [0.02, 0.026], { k: 0.07, both: true, bone: 'head' });
    add(hood, [[0.12, 1.85, 0.34], [0.155, 1.885, 0.325]], [0.085, 0.045], { k: 0.12, both: true, bone: 'head' });
    add(0x6b4a4a, [[0, 1.612, 0.92], [0.05, 1.605, 0.85], [0.088, 1.625, 0.735]], [0.006, 0.006, 0.002], { paint: true, k: 0.03, both: true });
    // Arms: round shoulder, upper arm along the ribs, a real elbow, slim forearm. The bare wrists continue in `ratpaws`.
    add(fur, [[0.2, 1.36, 0.06]], 0.17, { k: 0.16, both: true, bone: 'chest' });
    add([fur, fur, fur, fur, pink], [[0.26, 1.36, 0.1], [0.4, 1.22, 0.1], ELBOW, on(ELBOW, WRIST, 0.35), on(ELBOW, WRIST, 0.72)], [0.145, 0.115, 0.082, 0.068, 0.036], { k: 0.07, both: true, bone: ['arm*', 'arm*', 'claw*', 'claw*'] });
    // Great soft haunches, knee forward, slim shin running back to the heel.
    add(fur, [[0.2, 0.72, -0.12], [0.3, 0.6, 0.08]], [0.3, 0.185], { k: 0.16, both: true, bone: 'up0*' });
    add([fur, fur, pink], [KNEE, on(KNEE, HEEL, 0.4), on(KNEE, HEEL, 0.76)], [0.122, 0.084, 0.042], { k: 0.12, both: true, bone: 'low0*' });
    add(pink, [[0, 0.62, -0.42], [0, 0.4, -0.72], [0, 0.25, -1.05], [0, 0.18, -1.4], [0, 0.18, -1.75], [0, 0.24, -2.07], [0, 0.34, -2.38]], [0.125, 0.1, 0.084, 0.068, 0.053, 0.038, 0.02], { k: 0.12, bone: ['tail1', 'tail1', 'tail2', 'tail3', 'tail4', 'tail5'] });
    // Markings: dusky flanks fading to a pale front, and a dark stripe running down the back from the hood.
    add(dusk, [[0, 1.5, -0.3], [0, 1.1, -0.52], [0, 0.72, -0.6]], [0.27, 0.3, 0.26], { paint: true, k: 0.4 });
    add(belly, [[0, 1.3, 0.34], [0, 0.95, 0.3], [0, 0.6, 0.2]], [0.1, 0.17, 0.14], { paint: true, k: 0.26 });
    add(hood, [[0, 1.66, -0.12], [0, 1.4, -0.36], [0, 1.1, -0.56], [0, 0.8, -0.62]], [0.16, 0.1, 0.07, 0.03], { paint: true, k: 0.13 });
  },
  // Its bare hands and feet, sculpted finer. Each sleeve starts hidden inside the limb and takes over from it, so there is no seam.
  rathand(add) {
    const pink = 0xdd7f8c, o = { both: true, k: 0.03 };
    add([0xe1bcae, pink, pink], [on(ELBOW, WRIST, 0.45), on(ELBOW, WRIST, 0.72), WRIST], [0.028, 0.051, 0.043], { ...o, bone: 'claw*' });
    add(pink, [[0.5, 1.155, 0.55], [0.498, 1.146, 0.625]], [0.043, 0.047], { ...o, s: [0.88, 1.25, 1], bone: 'hand*' });
    add(pink, [[0.455, 1.142, 0.6], [0.437, 1.132, 0.632]], [0.02, 0.013], { ...o, bone: 'hand*' });
    for (const [x, long] of FINGERS) add(pink, [[0.498 + x * 0.8, 1.147, 0.635], [0.498 + x * 1.25, 1.153, 0.655 + long * 0.55], [0.498 + x * 1.5, 1.136, 0.655 + long]], [0.022, 0.018, 0.0165], { ...o, k: 0.018, bone: ['hand*', 'grip*'] });
  },
  ratfoot(add) {
    const pink = 0xdd7f8c, o = { both: true, k: 0.05 };
    add([0xe1bcae, pink, pink], [on(KNEE, HEEL, 0.5), on(KNEE, HEEL, 0.76), HEEL], [0.035, 0.06, 0.05], { ...o, bone: 'low0*' });
    add(pink, [[0.32, 0.072, -0.125], [0.325, 0.066, 0.06], [0.33, 0.055, 0.17]], [0.054, 0.05, 0.05], { ...o, s: [0.85, 1, 1], bone: 'foot0*' });
    add(pink, [[0.33, 0.05, 0.17]], 0.056, { ...o, s: [0.75, 1.2, 1], bone: 'foot0*' });
    for (const [x, z, long] of TOES) add(pink, [[0.33 + x * 0.75, 0.05, z], [0.33 + x * 1.2, 0.058, z + long * 0.5], [0.33 + x * 1.45, 0.034, z + long]], [0.031, 0.026, 0.022], { ...o, k: 0.022, bone: ['toe0*', 'toe0*'] });
  },
};

// How long the coat is, from 0 (bare) to 1. Muzzles and shins are short; noses, hands and tails are bare.
const soft = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const FUR = {
  ember: (x, y, z) => soft(0.3, 0.62, y) * (1 - soft(0.88, 1.04, z) * soft(1.3, 1.42, y)) * (1 - soft(1.74, 1.86, y)) * (1 - 0.5 * soft(1.45, 1.6, y)),
};
// What is pressed into each skin. Few, large, rounded shapes that still read from across the arena.
const RELIEF = {
  ember: clumps({ wide: 0.17, long: 0.42, high: 0.003, comb: [0, -0.5, -0.86], length: FUR.ember }),
  boulder: cobbles({ size: 0.36, high: 0.1, calm: (x, y, z) => soft(0.17, 0.32, Math.hypot(x, y - 1.42, z - 0.85)) }),
  stump: cobbles({ size: 0.2, high: 0.045 }),
};
const SERPENT = {
  path: [[0, 1.36, 0.8], [0, 0.95, 0.84], [0, 0.52, 0.6], [0, 0.37, 0.15], [0, 0.35, -0.3], [0, 0.32, -0.8], [0, 0.28, -1.3], [0, 0.22, -1.8], [0, 0.17, -2.3], [0, 0.22, -2.7]],
  radii: [0.2, 0.24, 0.31, 0.35, 0.34, 0.31, 0.26, 0.2, 0.13, 0.08],
};
const GLOW = { ember: 0xffd23c, boulder: 0xffa92e, riptide: 0xffe27a, scratch: 0xff5a86 };

// Eye shapes differ per creature: size, tilt, and whether there is a slit pupil.
function eye3(parent, lit, x, y, z, w, h, turnY, tilt, slit) {
  const e = new THREE.Group();
  e.position.set(x, y, z); e.rotation.set(0, turnY, tilt);
  part(e, ball, black, 0, 0, -0.03, w * 1.2, h * 1.35, 0.08);
  part(e, ball, lit, 0, 0, 0.02, w, h, 0.06);
  if (slit) part(e, ball, black, 0, 0, 0.065, 0.028, h * 0.9, 0.03);
  parent.add(e);
  return e;
}

// The wolf's eye: a burning iris with a dark pupil, under a heavy lid that slants down toward the nose.
function emberEye(parent, lit, q) {
  const e = new THREE.Group(), lid = mat(0x5a1c16, { side: THREE.DoubleSide }), size = 0.078;
  e.position.set(q * 0.134, 1.672, 1.052); e.rotation.set(-0.1, q * 0.64, q * 0.36);
  part(e, ball, black, 0, 0, -0.022, size * 1.2, size * 0.96, size * 0.75);
  part(e, DOME, lit, 0, 0, 0, size, size * 0.78, size * 0.7).castShadow = false;
  part(e, ball, new THREE.MeshBasicMaterial({ color: 0xffffff }), size * 0.3, size * 0.24, size * 0.62, size * 0.12).castShadow = false;
  part(e, LID, lid, 0, size * 0.2, -0.004, size * 1.2, size * 0.8, size * 0.96).rotation.x = -0.1;
  parent.add(e);
  return e;
}

// The rat's eye: a dark, wet bead with a glint, set in a soft rim.
function bead(parent, m, x, y, z, size, turnY) {
  const e = new THREE.Group();
  e.position.set(x, y, z); e.rotation.set(0, turnY, 0);
  part(e, ball, black, 0, 0, -size * 0.35, size * 1.25, size * 1.12, size * 0.8);
  part(e, ball, m, 0, 0, 0, size, size * 0.95, size * 0.85);
  part(e, ball, new THREE.MeshBasicMaterial({ color: 0xffffff }), -size * 0.28 * Math.sign(x), size * 0.38, size * 0.66, size * 0.17);
  parent.add(e);
  return e;
}

// The serpent's eye: a wet, rounded eyeball deep under a heavy scaled lid.
const DOME = new THREE.SphereGeometry(1, 28, 20), LID = new THREE.SphereGeometry(1, 24, 10, 0, Math.PI * 2, 0, Math.PI * 0.5);
for (let i = 0, p = DOME.attributes.position; i < p.count; i++) DOME.attributes.uv.setXY(i, 0.5 + p.getX(i) * 0.5, 0.5 + p.getY(i) * 0.5);
function serpentEye(parent, x, y, z, size, turnY, tilt) {
  const e = new THREE.Group(), lid = mat(0x0f2f5c, { roughness: 0.45, side: THREE.DoubleSide }), iris = reptileEye();
  e.position.set(x, y, z); e.rotation.set(0, turnY, tilt);
  part(e, ball, black, 0, 0, -0.025, size * 1.22, size * 1.02, size * 0.7);
  part(e, DOME, mat(0xffffff, { map: iris, emissiveMap: iris, emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.08 }), 0, 0, 0, size, size * 0.86, size * 0.8).castShadow = false;
  part(e, ball, new THREE.MeshBasicMaterial({ color: 0xffffff }), size * 0.3, size * 0.3, size * 0.68, size * 0.13);
  part(e, LID, lid, 0, size * 0.1, -0.004, size * 1.2, size * 0.98, size * 1.02).rotation.x = -0.28;
  part(e, LID, lid, 0, -size * 0.3, -0.006, size * 1.16, size * 0.7, size * 0.96).rotation.x = Math.PI + 0.35;
  parent.add(e);
  return e;
}

// Skeletons. Spine bones: name, parent, pivot. Limbs: hip, knee, ankle, plus when each steps in a walk and a trot.
// Where Ember burns: a mane from the ears to the shoulders, low flames down the back, and the tip of the tail.
// Each is [bone, root, direction and height, half width]; those off the middle are mirrored.
const FIRE = [
  ['hind', [0.07, 1.25, -0.38], [0.04, 0.12, -0.14], 0.07], ['core', [0.08, 1.27, -0.2], [0.04, 0.13, -0.15], 0.08], ['core', [0.09, 1.28, -0.02], [0.05, 0.15, -0.16], 0.08], ['core', [0.1, 1.31, 0.15], [0.06, 0.17, -0.17], 0.09],
  ['neck', [0.11, 1.42, 0.4], [0.07, 0.2, -0.17], 0.1], ['neck', [0.11, 1.57, 0.6], [0.07, 0.2, -0.15], 0.1],
  ['tail1', [0, 1.21, -1.04], [0, 0.07, -0.13], 0.06], ['tail1', [0, 1.27, -1.19], [0, 0.1, -0.17], 0.08], ['tail1', [0.12, 1.19, -1.24], [0.02, 0.13, -0.24], 0.1],
  ['tail2', [0.07, 1.1, -1.42], [0.01, 0.14, -0.34], 0.12], ['tail2', [0.07, 1.23, -1.63], [0.02, 0.16, -0.26], 0.11],
  ['hind', [0, 1.24, -0.46], [0, 0.17, -0.2], 0.1], ['hind', [0, 1.24, -0.3], [0, 0.22, -0.22], 0.12], ['core', [0, 1.25, -0.12], [0, 0.27, -0.25], 0.14], ['core', [0, 1.27, 0.06], [0, 0.33, -0.28], 0.16],
  ['core', [0.16, 1.32, 0.32], [0.09, 0.32, -0.28], 0.15], ['core', [0, 1.34, 0.25], [0, 0.42, -0.32], 0.19], ['neck', [0.15, 1.48, 0.52], [0.11, 0.37, -0.28], 0.16], ['neck', [0, 1.46, 0.43], [0, 0.5, -0.33], 0.21],
  ['neck', [0, 1.38, 0.34], [0, 0.46, -0.32], 0.2], ['neck', [0, 1.59, 0.58], [0, 0.52, -0.3], 0.21], ['head', [0.11, 1.68, 0.67], [0.09, 0.34, -0.22], 0.14], ['head', [0, 1.72, 0.69], [0, 0.48, -0.25], 0.19], ['head', [0, 1.8, 0.78], [0, 0.36, -0.18], 0.15],
  // Around the tail on every side, growing toward the tip, so the fur itself seems to catch fire.
  ['tail2', [0, 1.27, -1.32], [0, 0.13, -0.2], 0.09], ['tail2', [0.13, 1.18, -1.4], [0.03, 0.16, -0.24], 0.1], ['tail2', [0, 1.35, -1.46], [0, 0.2, -0.26], 0.12], ['tail2', [0.1, 1.28, -1.54], [0.03, 0.24, -0.26], 0.12], ['tail2', [0, 1.18, -1.56], [0, 0.2, -0.28], 0.1],
  ['tail2', [0.055, 1.4, -1.66], [0.02, 0.32, -0.27], 0.13], ['tail2', [0, 1.46, -1.64], [0, 0.36, -0.26], 0.15], ['tail2', [0, 1.46, -1.76], [0, 0.46, -0.3], 0.17], ['tail2', [0, 1.58, -1.8], [0, 0.4, -0.24], 0.13],
];
const RIG = {
  ember: {
    spine: [['core', null, [0, 1.0, 0.2]], ['hind', 'core', [0, 1.0, -0.2]], ['neck', 'core', [0, 1.15, 0.5]], ['head', 'neck', [0, 1.54, 0.82]], ['jaw', 'head', [0, 1.49, 0.98]],
      ...[1, -1].flatMap((q) => { const n = q > 0 ? '+' : '-'; return [['ear' + n, 'head', [0.145 * q, 1.83, 0.79]], ['tip' + n, 'ear' + n, [0.18 * q, 1.93, 0.785]]]; }),
      ['tail1', 'hind', [0, 1.1, -0.78]], ['tail2', 'tail1', [0, 1.13, -1.28]]],
    limbs: [
      { on: 'core', hip: [0.18, 1.0, 0.46], knee: [0.235, 0.68, 0.29], hock: [0.25, 0.25, 0.375], end: [0.25, 0.09, 0.43], pole: [0, 0, -1], walk: 0.25, trot: 0.5, fold: 1.0 },
      { on: 'hind', hip: [0.16, 1.0, -0.58], knee: [0.225, 0.63, -0.5], hock: [0.245, 0.345, -0.86], end: [0.25, 0.09, -0.76], pole: [0, 0, 1], walk: 0, trot: 0, fold: 0.4, rise: 0.5 },
    ],
  },
  boulder: {
    spine: [['core', null, [0, 1.1, -0.05]], ['head', 'core', [0, 1.38, 0.34]]],
    limbs: [
      { on: 'core', hip: [0.9, 1.4, 0], knee: [1.13, 0.92, 0.08], end: [1.13, 0.42, 0.24], pole: [0.5, 0, -1], walk: 0.5, trot: 0.5, fist: true, curl: [0.55, 0.75, 0.7] },
      { on: 'core', hip: [0.3, 0.7, -0.02], knee: [0.34, 0.45, 0.08], end: [0.36, 0.14, 0.05], pole: [0, 0, 1], walk: 0, trot: 0, size: 0.7, curl: [0.34, 0.42, 0.4] },
    ],
  },
  riptide: {
    spine: [['core', null, [0, 0.35, 0.1]], ['neck1', 'core', [0, 0.48, 0.56]], ['neck2', 'neck1', [0, 0.95, 0.84]], ['head', 'neck2', [0, 1.4, 0.82]], ['jaw', 'head', [0, 1.33, 0.92]],
      ['mid', 'core', [0, 0.35, -0.3]], ['tail1', 'mid', [0, 0.32, -0.8]], ['tail2', 'tail1', [0, 0.28, -1.3]], ['tail3', 'tail2', [0, 0.22, -1.8]], ['tail4', 'tail3', [0, 0.17, -2.3]]],
    limbs: [],
  },
  scratch: {
    spine: [['core', null, [0, 0.85, -0.1]], ['chest', 'core', [0, 1.02, -0.1]], ['neck', 'chest', [0, 1.44, 0.06]], ['head', 'neck', [0, 1.7, 0.32]],
      ['ear+', 'head', [0.145, 1.9, 0.33]], ['ear-', 'head', [-0.145, 1.9, 0.33]],
      ['tail1', 'core', [0, 0.62, -0.42]], ['tail2', 'tail1', [0, 0.25, -1.05]], ['tail3', 'tail2', [0, 0.18, -1.4]], ['tail4', 'tail3', [0, 0.18, -1.75]], ['tail5', 'tail4', [0, 0.24, -2.07]],
      ...[1, -1].flatMap((q) => { const n = q > 0 ? '+' : '-', at = ([x, y, z]) => [x * q, y, z];
        return [['arm' + n, 'chest', at([0.26, 1.36, 0.1])], ['claw' + n, 'arm' + n, at(ELBOW)], ['hand' + n, 'claw' + n, at(WRIST)], ['grip' + n, 'hand' + n, at([0.498, 1.147, 0.65])]]; })],
    limbs: [{ on: 'core', hip: [0.22, 0.78, -0.1], knee: KNEE, end: HEEL, toe: [0.33, 0.05, 0.17], pole: [0.15, 0, 1], walk: 0, trot: 0, gap: 0.13 }],
  },
};

export function buildCritter(kind) {
  const root = new THREE.Group(), body = new THREE.Group(), rig = RIG[kind], bones = {}, pivots = {};
  root.add(body);
  const V = (p, q = 1) => new THREE.Vector3(p[0] * q, p[1], p[2]);
  const joint = (name, parent, at) => {
    const o = new THREE.Bone();
    pivots[name] = at; bones[name] = o; o.userData.rel = new THREE.Matrix4();
    o.position.copy(at); if (parent) o.position.sub(pivots[parent]);
    (parent ? bones[parent] : body).add(o);
    return o;
  };
  for (const [name, parent, at] of rig.spine) joint(name, parent, V(at));
  const spine = Object.keys(bones), legs = [];
  rig.limbs.forEach((l, i) => {
    for (const side of [-1, 1]) {
      const n = side > 0 ? '+' : '-', hip = V(l.hip, side), knee = V(l.knee, side), rest = V(l.end, side), hock = l.hock ? V(l.hock, side) : rest, half = side > 0 ? 0.5 : 0;
      legs.push({
        side, hip: hip.clone().sub(pivots[l.on]), rest, parent: bones[l.on], upper: joint('up' + i + n, null, hip), lower: joint('low' + i + n, null, knee), cannon: l.hock && joint('can' + i + n, null, hock), foot: (l.hock || l.toe) && joint('foot' + i + n, null, rest), toe: l.toe && joint('toe' + i + n, 'foot' + i + n, V(l.toe, side)),
        l3: hock.distanceTo(rest), dir3: rest.clone().sub(hock).normalize(), stand: rest.distanceTo(hip), fold: l.fold, rise: l.rise ?? 1,
        l1: hip.distanceTo(knee), l2: knee.distanceTo(hock), dir1: knee.clone().sub(hip).normalize(), dir2: hock.clone().sub(knee).normalize(), pole: V(l.pole, side),
        walk: l.walk + half, trot: l.trot + (l.gap ? half * 2 * l.gap : half), size: l.size ?? 1, fist: l.fist,
        curl: V(l.curl ?? l.end, side), hang: rest.clone().lerp(hip, 0.22).add(new THREE.Vector3(0, 0, 0.12 * Math.sign(l.end[2]))),
      });
    }
  });
  const names = Object.keys(bones), all = names.map((n) => bones[n]);
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(all);

  const power = { value: 0 }, tips = [], glows = []; // glows: [material, colour, extra brightness when powered up]
  const skin = mat(0xffffff, { vertexColors: true }), hide = skin.clone(), skins = [skin, hide], lit = new THREE.MeshBasicMaterial({ color: GLOW[kind] });
  const eyes = [], whisk = { time: { value: 0 }, drag: { value: new THREE.Vector3() } };
  // A skin that bends with the skeleton.
  const wrap = (geo, m) => {
    const o = new THREE.SkinnedMesh(geo, m);
    o.castShadow = true; o.frustumCulled = false;
    body.add(o); o.bind(skeleton, new THREE.Matrix4());
    return o;
  };
  // Something solid carried by one bone, placed as if in the resting pose.
  const carry = (bone, o) => { o.position.sub(pivots[bone]); bones[bone].add(o); return o; };
  const foot = (name, opts) => part(body, shape(name, SHAPES[name], opts), hide);
  const rocky = kind === 'boulder';
  if (rocky) { stony(skin, power); stony(hide, power); }
  if (kind === 'riptide') finned(skin, power);
  if (kind === 'ember') furry(skin, power, 0xff7a1c, [0, -0.5, -0.86], FLICKER);
  if (kind === 'scratch') { sleek(skin, power); sleek(hide, power); }
  const hull = shape(kind, SHAPES[kind], { cell: { ember: 0.027, riptide: 0.04, scratch: 0.028 }[kind] ?? 0.03, bones: names, relief: RELIEF[kind], blend: kind === 'scratch' ? 0.085 : 0.05 });
  wrap(hull, skin);
  if (kind === 'riptide') {
    const plates = wrap(keep('scales', () => scales(hull, { ...SERPENT, skip: (r, g) => r > 0.2 || g > 0.42 })), scaly(power));
    plates.castShadow = false; skins.push(plates.material);
  }

  let maw = null;
  const shards = []; // the ones on Boulder's back, which a crystal roll sheds
  const halos = [], low = { value: 0 }, trail = { value: new THREE.Vector3() }; // low: how far the fire has died down, trail: how far the tail's flames lag behind
  if (kind === 'ember') {
    const fire = wrap(keep('flames', () => flames(FIRE.flatMap(([bone, at, way, wide]) => (at[0] ? [1, -1] : [1]).map((q) => [names.indexOf(bone), [at[0] * q, at[1], at[2]], [way[0] * q, way[1], way[2]], wide, bone.startsWith('tail') ? 1 : 0])))), burning(FLICKER, power, low, trail));
    fire.castShadow = false; fire.renderOrder = 2;
    // Fire glowing in the open mouth, just before and as a fireball leaves it.
    maw = carry('head', part(body, ball, new THREE.MeshBasicMaterial({ color: 0xffb02e }), 0, 1.43, 1.2, 0.001)); maw.castShadow = false;
    lit.map = wolfEye();
    for (const q of [-1, 1]) eyes.push(carry('head', emberEye(body, lit, q)));
    // Ivory fangs: two long ones over the lip, two short ones standing in the jaw just ahead of them.
    const ivory = mat(0xfff1d6, { roughness: 0.35, emissive: 0xc79a62, emissiveIntensity: 0.4 });
    const fang = keep('fang', () => tube([[0, 0.03, 0], [0, -0.045, 0.012], [0, -0.1, -0.004]], [0.021, 0.017, 0.002]));
    const nip = keep('nip', () => tube([[0, -0.02, 0], [0, 0.03, 0.004], [0, 0.07, -0.004]], [0.014, 0.011, 0.002]));
    for (const q of [-1, 1]) {
      carry('head', part(body, fang, ivory, q * 0.074, 1.44, 1.285)).rotation.z = q * 0.1;
      carry('jaw', part(body, nip, ivory, q * 0.042, 1.425, 1.325));
    }
    // Curved claws, black at the root and still glowing hot at the tip.
    const hot = new THREE.MeshBasicMaterial({ vertexColors: true });
    const claw = keep('claw', () => {
      const g = tube([[0, 0, -0.03], [0, 0.018, 0.035], [0, -0.008, 0.085], [0, -0.048, 0.112]], [0.024, 0.023, 0.015, 0.002]), p = g.attributes.position, col = [], c = new THREE.Color();
      const cool = new THREE.Color(0x1c0d0e), heat = new THREE.Color(0xff5a12), white = new THREE.Color(0xffc04a);
      for (let i = 0; i < p.count; i++) { const u = (p.getZ(i) + 0.03) / 0.142; c.copy(cool).lerp(heat, soft(0.38, 0.72, u)).lerp(white, soft(0.7, 1, u)); col.push(c.r, c.g, c.b); }
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      return g;
    });
    for (const [n, z] of [[0, 0.43], [1, -0.76]]) for (const q of [-1, 1]) for (const x of [-0.08, 0, 0.08])
      carry(`foot${n}${q > 0 ? '+' : '-'}`, part(body, claw, hot, q * (0.25 + x), 0.062, z + (x ? 0.17 : 0.2) + n * 0.045)).rotation.y = q * x * 2;
    // A soft light hanging around the flames.
    for (const [name, at, size] of [['neck', [0, 1.95, 0.3], 1.7], ['core', [0, 1.55, -0.1], 1.3], ['tail2', [0, 1.52, -1.75], 1.5]]) {
      const o = aura(size); o.position.set(...at); body.add(o); halos.push(carry(name, o));
    }
  } else if (kind === 'boulder') {
    eyes.push(carry('head', eye3(body, lit, 0, 1.42, 0.79, 0.13, 0.085, 0, 0, true)));
    for (const l of legs) if (!l.fist) l.foot = foot('stump', { cell: 0.028, relief: RELIEF.stump });
    // Gold shards breaking out of the stone: [bone, base, direction, length, width].
    const gold = goldShard(); glows.push([gold, 0.1, 1.5]);
    const up = new THREE.Vector3(0, 1, 0);
    const shard = (bone, at, dir, long, wide) => {
      const o = part(body, SHARD, gold, ...at, wide, long, wide);
      o.quaternion.setFromUnitVectors(up, new THREE.Vector3(...dir).normalize());
      carry(bone, o); if (bone !== 'core') return;
      shards.push(o);
      if (long < 0.45) return;
      const tip = tipGlow(long * 1.7); tip.position.copy(o.position).addScaledVector(new THREE.Vector3(...dir).normalize(), long * 0.85); // light hanging round the bigger tips
      bones[bone].add(tip); o.userData.tip = tip; tips.push(tip);
    };
    shard('core', [0, 1.78, -0.46], [0, 1, -0.5], 0.82, 0.16);
    shard('core', [0.05, 1.45, -0.62], [0.1, 0.7, -1], 0.5, 0.12);
    for (const q of [-1, 1]) {
      const n = q > 0 ? '+' : '-';
      shard('core', [q * 0.27, 1.74, -0.42], [q * 0.5, 1, -0.5], 0.6 + q * 0.07, 0.13);
      shard('core', [q * 0.45, 1.62, -0.42], [q * 1.1, 0.8, -0.6], 0.42, 0.1);
      shard('core', [q * 0.92, 1.66, -0.06], [q * 0.4, 1, -0.15], 0.48 - q * 0.05, 0.12);
      shard('core', [q * 1.06, 1.6, -0.1], [q * 1, 0.8, -0.4], 0.34, 0.09);
      shard('low0' + n, [q * 1.3, 0.66, 0.08], [q * 1, 0.5, -0.5], 0.36, 0.09);
      shard('low0' + n, [q * 1.32, 0.48, 0.06], [q * 1, 0.05, -0.6], 0.26, 0.07);
    }
  } else if (kind === 'riptide') {
    const aqua = mat(0x8ff0e6, { emissive: 0x1a8a90, emissiveIntensity: 0.5 }); glows.push([aqua, 0.5, 2.2]);
    for (const q of [-1, 1]) {
      eyes.push(carry('head', serpentEye(body, q * 0.178, 1.575, 1.07, 0.105, q * 0.85, q * 0.3)));
      [[1.44, 0.085, 0.13], [1.34, 0.115, 0.085], [1.24, 0.135, 0.1], [1.14, 0.15, 0.07]].forEach(([z, x, h]) => {
        const t = part(body, tooth, bone, q * x, 1.36 - h / 2, z, 0.026, h, 0.026);
        t.rotation.x = Math.PI; carry('head', t);
      });
      [[1.38, 0.06, 0.09], [1.28, 0.085, 0.07]].forEach(([z, x, h]) => carry('jaw', part(body, tooth, bone, q * x, 1.29 + h / 2, z, 0.022, h, 0.022)));
      const flip = (pts) => pts.map(([x, y, z]) => [x * q, y, z]);
      carry('head', part(body, keep('whisker' + q, () => tube(flip([[0.09, 1.44, 1.4], [0.34, 1.4, 1.42], [0.56, 1.56, 1.1], [0.72, 1.5, 0.66]]), [0.032, 0.028, 0.02, 0.007])), feeler(aqua, whisk, 'long'))).castShadow = false;
    }
  } else {
    for (const [name, cell] of [['rathand', 0.0135], ['ratfoot', 0.018]]) wrap(shape(name, SHAPES[name], { cell, bones: names }), skin);
    const claw = mat(0xe9d9b6, { roughness: 0.4, emissive: 0xff2f7d, emissiveIntensity: 0 }); glows.push([claw, 0, 1.5]);
    const hair = mat(0xf5efe2), gem = mat(0xffffff, { map: ratEye(), emissiveMap: ratEye(), roughness: 0.14, emissive: 0xff4a72, emissiveIntensity: 0 }), lid = mat(0x3a3436, { roughness: 0.85 });
    glows.push([gem, 0, 2.6]);
    const spike = (key, bone, pts, r) => carry(bone, part(body, keep(key, () => tube(pts, [r, r * 0.8, r * 0.12], { across: 8 })), claw));
    for (const q of [-1, 1]) {
      const n = q > 0 ? '+' : '-', flip = (pts) => pts.map(([x, y, z]) => [x * q, y, z]);
      // Round beady eyes set on the sides of the head, halfway from nose to ear, resting a little under an upper lid.
      const eye = bead(body, gem, q * 0.121, 1.838, 0.635, 0.05, q * 1.05);
      part(eye, RATLID, lid, 0, 0.002, -0.004, 0.056, 0.054, 0.0515).rotation.x = -0.32; eyes.push(carry('head', eye));
      carry('ear' + n, part(body, keep('ear' + n, () => earShell(q)), hide));
      // Two long front teeth, side by side.
      carry('head', part(body, ball, bone, q * 0.015, 1.598, 0.89, 0.0145, 0.042, 0.012));
      for (const [i, [y, z, long]] of [[0.026, 0.83, 0.92], [0.012, 0.852, 1], [-0.004, 0.83, 1.04], [-0.018, 0.852, 0.9], [-0.03, 0.826, 0.75]].entries()) {
        const pts = [[0.085, 1.655 + y, z], [0.085 + 0.24 * long, 1.68 + y * 3.4, z + 0.01], [0.085 + 0.46 * long, 1.655 + y * 6, z - 0.12]];
        carry('head', part(body, keep('hair' + i + n, () => tube(flip(pts), [0.0075, 0.005, 0.0015], { across: 5 })), feeler(hair, whisk, 'short'))).castShadow = false;
      }
      for (const [i, [x, long]] of FINGERS.entries()) { const X = 0.498 + x * 1.5, z = 0.655 + long; spike('claw' + i + n, 'grip' + n, flip([[X, 1.139, z + 0.005], [X + x * 0.1, 1.143, z + 0.045], [X + x * 0.14, 1.115, z + 0.085]]), 0.0125); }
      for (const [i, [x, z, long]] of TOES.entries()) { const X = 0.33 + x * 1.45, e = z + long; spike('nail' + i + n, 'toe0' + n, flip([[X, 0.038, e + 0.005], [X + x * 0.08, 0.04, e + 0.04], [X + x * 0.12, 0.012, e + 0.075]]), 0.0145); }
    }
  }
  // 0 to 1: how brightly the crystal's charge shows in this creature's own accents.
  const calmEye = lit.color.clone(), charge = (v) => { power.value = v; lit.color.copy(calmEye).multiplyScalar(1 + v * 0.8); for (const [m, low, extra] of glows) m.emissiveIntensity = low + extra * v; for (const o of tips) o.material.opacity = 0.42 * v; };
  return { root, body, bones, spine, legs, eyes, skins, whisk, charge, maw, halos, low, trail, shards };
}
export const FLICKER = { value: 0 };
