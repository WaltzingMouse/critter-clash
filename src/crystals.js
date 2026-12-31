import * as THREE from 'three';
import { SHARD, goldShard, tipGlow } from './creatures.js';
import { FAN } from './sim.js';

// The crystals from Boulder's back, bursting up from the ground in a half circle: each spot is one tall shard with a small one leaning out on either side.
// When their time is up they go dark, crack, and fall to pieces on the ground.
const EACH = 3, MAX = 24, BITS = 5, CRACK = 0.16; // BITS: pieces a shard breaks into, CRACK: seconds from going dark to falling apart
const up = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3(), at = new THREE.Vector3(), foot = new THREE.Vector3(), size = new THREE.Vector3(), axis = new THREE.Vector3();
const Q = new THREE.Quaternion(), Q2 = new THREE.Quaternion(), M = new THREE.Matrix4(), tint = new THREE.Color();
const rnd = (n) => { const s = Math.sin(n * 91.7) * 43758.5453; return s - Math.floor(s); }; // the same piece always looks the same
const clamp01 = (v) => Math.min(1, Math.max(0, v));
// The light they give the ground: orange-gold in the middle, falling away to nothing.
function pool() {
  const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = c.height = 128;
  const w = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  [[0, '255,150,30,0.6'], [0.22, '245,140,30,0.5'], [0.5, '175,95,20,0.3'], [0.8, '75,45,12,0.1'], [1, '40,24,8,0']].forEach(([a, b]) => w.addColorStop(a, 'rgba(' + b + ')'));
  g.fillStyle = w; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
// A broken piece of crystal: a short six-sided length with rough, slanting ends.
function chunk() {
  const g = new THREE.CylinderGeometry(0.8, 1, 1, 6, 1), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), n = Math.round(x * 9) * 3 + Math.round(z * 9) * 7 + (y > 0 ? 50 : 0); // matching corners move together, so it stays closed
    p.setXYZ(i, x * (0.8 + 0.35 * rnd(n)), y + (rnd(n + 1) - 0.5) * 0.5, z * (0.8 + 0.35 * rnd(n + 2)));
  }
  g.computeVertexNormals(); return g;
}
export function makeCrystals() {
  const gold = goldShard(), group = new THREE.Group();
  const shards = new THREE.InstancedMesh(SHARD, gold, MAX * EACH), bits = new THREE.InstancedMesh(chunk(), gold, MAX * EACH * BITS);
  const glow = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: pool(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 }), MAX);
  const all = [shards, bits, glow], tips = Array.from({ length: MAX }, () => tipGlow(1.5)); // tips: the light round each tall one
  for (const o of tips) { o.visible = false; group.add(o); }
  for (const m of all) {
    m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < m.instanceMatrix.count; i++) m.setColorAt(i, tint);
    m.count = 0; group.add(m);
  }
  shards.castShadow = bits.castShadow = true; gold.emissiveIntensity = 1.5;

  // One shard's pieces, `s` seconds after it broke: they drop, tumble, scatter a little, lie there, and wear away.
  function shatter(n, seed, k, a, long, wide, s, left) {
    for (let j = 0; j < BITS; j++, n++) {
      const r = (i) => rnd(seed * 5 + j * 13 + i), high = (j + 0.5) / BITS, fall = Math.max(0, s - 0.12 * (1 - high) * r(1)); // the top goes first
      const thick = wide * (0.62 + 0.3 * Math.sin(high * 2.6)) * (j === BITS - 1 ? 0.6 : 1), rest = thick * 0.6;
      const y0 = Math.max(rest, high * long * dir.y), lift = 0.5 * r(2), land = (lift + Math.sqrt(lift * lift + 22 * (y0 - rest))) / 11, air = Math.min(fall, land);
      const roll = Math.min(0.3, Math.max(0, fall - land)), way = a + (r(3) - 0.5) * 3.4 + (k ? 0 : j * 2.4), go = (0.35 + 0.75 * r(4)) * (air + roll * (1 - roll / 0.6)); // slides to a stop once it lands
      at.set(foot.x + dir.x * high * long + Math.sin(way) * go, y0 + lift * air - 5.5 * air * air, foot.z + dir.z * high * long + Math.cos(way) * go);
      Q2.setFromAxisAngle(axis.set(Math.cos(way), 0.3 * (r(5) - 0.5), -Math.sin(way)).normalize(), (3 + 5 * r(6)) * (air + roll * 0.4)).multiply(Q);
      const wear = Math.max(0.001, clamp01(left / 0.3 - 0.35 * r(7))), c = 0.8 + 0.5 * r(8);
      bits.setMatrixAt(n, M.compose(at, Q2, size.set(thick, long / BITS * 1.05, thick).multiplyScalar(wear)));
      bits.setColorAt(n, tint.setRGB(0.3 * c, 0.4 * c, 0.9 * c));
    }
    return n;
  }
  return {
    group,
    draw(list, t) {
      const n = Math.min(MAX, list.length); let whole = 0, broken = 0;
      for (let i = 0; i < n; i++) {
        const p = list[i], inn = clamp01(p.t / 0.14), left = FAN.lasts - p.t, dead = FAN.fade - left; // dead: seconds since it stopped hurting
        const warm = p.warn && p.t < 0 ? clamp01((p.warn + p.t) / 0.15) : 0; // the ground lights up before they come through
        const grow = inn + 0.4 * Math.sin(inn * Math.PI); // springs up a little too far, then settles
        const lit = clamp01(1 - dead / 0.14); // the light in them goes out as soon as they stop hurting, leaving them like burnt-out stone
        for (let k = 0; k < EACH; k++) {
          const seed = p.id * 7 + k * 3, a = p.way + [0, 1.3, -1.3][k], off = k ? 0.2 : 0, lean = k ? 0.5 : 0.22; // all alike, bar a touch of difference in height
          const long = (k ? 0.48 : 1.05) * (0.95 + 0.1 * rnd(seed)) * grow, wide = (k ? 0.11 : 0.18) * (p.t < 0 ? 0.001 : 0.5 + 0.5 * Math.min(1, grow));
          Q.setFromUnitVectors(up, dir.set(Math.sin(a) * lean, 1, Math.cos(a) * lean).normalize());
          foot.set(p.x + Math.sin(a) * off, 0, p.z + Math.cos(a) * off);
          if (!k) { const o = tips[i]; o.visible = lit * inn > 0.02; o.material.opacity = 0.45 * lit * inn * (0.9 + 0.1 * Math.sin(t * 6 + p.id)); o.position.copy(foot).addScaledVector(dir, long * 0.85); }
          if (dead > CRACK) { broken = shatter(broken, seed, k, a, long, wide, dead - CRACK, left); continue; }
          if (dead > 0) foot.x += Math.sin(t * 90 + k) * 0.012; // a shiver as it cracks
          shards.setMatrixAt(whole, M.compose(foot, Q, size.set(wide, Math.max(0.001, long), wide)));
          shards.setColorAt(whole++, tint.setRGB(0.3 + 0.7 * lit, 0.4 + 0.6 * lit, 0.9 + 0.1 * lit));
        }
        const s = 1.9 * (0.5 + 0.5 * Math.max(inn, warm));
        glow.setMatrixAt(i, M.makeScale(s, 1, s).setPosition(p.x, 0.015 + i * 0.0004, p.z));
        glow.setColorAt(i, tint.setScalar(Math.max(0.6 * inn, warm) * lit * (0.88 + 0.12 * Math.sin(t * 5 + p.id))));
      }
      for (let i = n; i < MAX; i++) tips[i].visible = false;
      shards.count = whole; bits.count = broken; glow.count = n;
      for (const m of all) { m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }
    },
  };
}
