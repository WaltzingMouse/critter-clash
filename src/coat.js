import * as THREE from 'three';

// Soft relief for the sculpted bodies: clumps of fur and worn cobbles pressed into the clay, and rounded scales laid on top.
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const smooth = (v) => { v = Math.min(1, Math.max(0, v)); return v * v * (3 - 2 * v); };

// Finds the lump a spot belongs to: `a` and `b` are the distances to the nearest two centres, `up` how far past the centre it is
// along the third axis, `id` and `id2` numbers unique to that lump.
const lump = { a: 0, b: 0, up: 0, id: 0, id2: 0 };
// The dice for each lump are thrown once and remembered.
const WIDE = 96, DICE = new Float32Array(WIDE ** 3 * 3).fill(-1);
function lumps(x, y, z) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
  lump.a = lump.b = 9;
  for (let u = i - 1; u <= i + 1; u++) for (let v = j - 1; v <= j + 1; v++) for (let w = k - 1; w <= k + 1; w++) {
    const q = ((u * WIDE + v) * WIDE + w) * 3;
    if (DICE[q] < 0) { const n = Math.sin(u * 127.1 + v * 311.7 + w * 74.7) * 43758.5453, r = n - Math.floor(n); DICE[q] = r; DICE[q + 1] = (r * 57.3) % 1; DICE[q + 2] = (r * 911.7) % 1; }
    const h = DICE[q], h2 = DICE[q + 1], h3 = DICE[q + 2];
    const dz = z - w - 0.15 - h3 * 0.7, l = Math.hypot(u + 0.15 + h * 0.7 - x, v + 0.15 + h2 * 0.7 - y, dz);
    if (l < lump.a) { lump.b = lump.a; lump.a = l; lump.up = dz; lump.id = h3; lump.id2 = h2; } else if (l < lump.b) lump.b = l;
  }
}
// Each relief answers for one spot: [height, how light, how close to a tip or crack (this part glows when powered)].
// Thick clumps of fur, combed one way: they start low and dark, and swell into a soft light end.
export function clumps({ wide, long, high, comb, length }) {
  const c = V(...comb).normalize(), a = V(1, 0, 0), b = V().crossVectors(c, a);
  return (x, y, z) => {
    const h = length(x, y, z); if (h < 0.02) return [0, 1, 0];
    const bend = 0.05 * Math.sin(y * 6 + z * 4), along = x * c.x + y * c.y + z * c.z;
    lumps((x + bend) / wide + 40, (y * b.y + z * b.z + bend) / wide + 40, along / long + 40);
    const round = smooth((lump.b - lump.a) / 0.8), tip = smooth(lump.up + 0.5);
    return [high * h * (round * (0.45 + 0.75 * tip) - 0.35), 1 + h * (0.16 * round * (0.4 + tip) - 0.17 + 0.1 * (lump.id - 0.5)), h * round * tip];
  };
}
// River-worn cobbles packed together, with soft shadowed gaps.
export function cobbles({ size, high, calm = () => 1 }) {
  return (x, y, z) => {
    const h = calm(x, y, z); if (h < 0.02) return [0, 1, 0];
    lumps((x + 0.05 * Math.sin(y * 5)) / size + 40, (y + 0.05 * Math.sin(z * 5 + 1)) / size + 40, (z + 0.05 * Math.sin(x * 5 + 2)) / size + 40);
    const gap = lump.b - lump.a, round = Math.sqrt(smooth(gap / 0.62)), crack = 1 - smooth(gap / 0.2);
    return [high * h * (round - 0.6 + 0.35 * (lump.id - 0.5)), 1 + h * (0.24 * (lump.id2 - 0.5) + 0.1 * round - 0.5 * crack), h * crack];
  };
}

function skinOf(geo) {
  const g = geo.attributes, n = g.position.count, at = (a, i) => V().fromBufferAttribute(a, i);
  return { n, spot: (i) => at(g.position, i), up: (i) => at(g.normal, i), hue: (i) => at(g.color, i), joint: g.skinIndex?.array, weight: g.skinWeight?.array };
}
function pile(skin) {
  const pos = [], nor = [], col = [], tip = [], joint = [], weight = [], tri = [];
  return {
    get size() { return tip.length; },
    add(p, n, c, shade, t, i) {
      pos.push(p.x, p.y, p.z); nor.push(n.x, n.y, n.z); col.push(c.x * shade, c.y * shade, c.z * shade); tip.push(t);
      if (skin.joint) for (let k = 0; k < 4; k++) { joint.push(skin.joint[i * 4 + k]); weight.push(skin.weight[i * 4 + k]); }
    },
    tri: (...a) => tri.push(...a),
    done() {
      const geo = new THREE.BufferGeometry(), set = (n, a, k) => geo.setAttribute(n, new THREE.Float32BufferAttribute(a, k));
      set('position', pos, 3); set('normal', nor, 3); set('color', col, 3); set('tip', tip, 1);
      if (skin.joint) { set('skinWeight', weight, 4); geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(joint, 4)); }
      geo.setIndex(tri);
      return geo;
    },
  };
}
// One rounded, gently domed scale, lying along `along`.
function petal(out, i, p, n, along, c, long, wide, tone) {
  const t = along.clone().addScaledVector(n, -along.dot(n)).normalize(), side = V().crossVectors(n, t), rows = 8, cols = 6, first = out.size;
  for (let r = 0; r <= rows; r++) {
    const u = r / rows, w = wide * Math.sqrt(Math.max(0, 1 - Math.max(0, (u - 0.42) / 0.58) ** 2));
    for (let k = 0; k <= cols; k++) {
      const v = (k / cols) * 2 - 1, dome = 1 - v * v;
      const at = p.clone().addScaledVector(t, long * (u - 0.2)).addScaledVector(side, w * v).addScaledVector(n, long * 0.13 * Math.sin(u * 2.2) + wide * 0.22 * (dome - 1) - 0.004);
      out.add(at, n.clone().addScaledVector(side, v * 0.45).addScaledVector(t, 0.55 * u * u - 0.12).normalize(), c, tone * (0.72 + 0.42 * smooth(u * 1.15)), u, i);
    }
    if (r) for (let k = 0; k < cols; k++) { const a = first + (r - 1) * (cols + 1) + k, b = a + cols + 1; out.tri(a, b + 1, a + 1, a, b, b + 1); }
  }
}

// Neat rows of overlapping scales down a long body. path: points with a thickness at each, head to tail.
export function scales(geo, { path, radii, around = 13, skip }) {
  const skin = skinOf(geo), out = pile(skin), pts = path.map((p) => V(...p)), X = V(1, 0, 0), spots = Array.from({ length: skin.n }, (_, i) => skin.spot(i));
  let row = 0, along = 0;
  for (let s = 0; s < pts.length - 1; s++) {
    const way = pts[s + 1].clone().sub(pts[s]), len = way.length();
    while (along < len) {
      const u = along / len, r = radii[s] + (radii[s + 1] - radii[s]) * u, size = (2 * Math.PI * r) / around;
      // Ease the direction between sections so rows fan smoothly round the bends.
      const prev = s ? pts[s].clone().sub(pts[s - 1]).normalize() : way.clone().normalize(), next = s < pts.length - 2 ? pts[s + 2].clone().sub(pts[s + 1]).normalize() : way.clone().normalize(), here = way.clone().normalize();
      const dir = u < 0.5 ? prev.add(here).lerp(here.clone().multiplyScalar(2), u * 2).normalize() : here.clone().multiplyScalar(2).lerp(next.add(here), u * 2 - 1).normalize();
      const back = V().crossVectors(X, dir), mid = pts[s].clone().addScaledVector(way, u);
      for (let a = 0; a < around; a++) {
        const th = ((a + (row % 2) / 2) / around) * Math.PI * 2, want = mid.clone().addScaledVector(back, Math.cos(th) * r).addScaledVector(X, Math.sin(th) * r);
        let i = 0, best = 1e9;
        for (let k = 0; k < spots.length; k++) { const d = spots[k].distanceToSquared(want); if (d < best) { best = d; i = k; } }
        const n = skin.up(i), c = skin.hue(i);
        if (skip(c.x, c.y, c.z)) continue;
        const p = want.addScaledVector(n, -want.clone().sub(spots[i]).dot(n)), tone = 0.94 + 0.12 * ((a * 7 + row * 3) % 5) / 4;
        petal(out, i, p, n, dir, c, size * 1.5, size * 0.58, tone);
      }
      along += size * 0.78; row++;
    }
    along -= len;
  }
  return out.done();
}

