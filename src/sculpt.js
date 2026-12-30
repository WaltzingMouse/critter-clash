import * as THREE from 'three';

// Sculpts one continuous, smooth skin out of soft strokes, the way you would press clay together.
// A stroke is a run of points with a thickness at each point. Strokes melt into each other by `k`.
//   s      squeezes the stroke per axis (bigger = thinner), for fins and wings
//   paint  only colours the skin, adds no shape
//   cut    scoops a hollow
//   both   also makes the mirrored stroke on the other side
//   heat   how hot each point burns, 0 to 1, for flames growing out of a skin
//   sharp  draws the last section out to a fine point
//   bone   which bone moves it (one name, or one per section); * becomes + or - for the two sides
export function stroke(list, color, pts, radii, { s = [1, 1, 1], k = 0.12, paint = false, cut = false, both = false, heat = [0], sharp = false, bone = 'core' } = {}) {
  const cols = (Array.isArray(color) ? color : [color]).map((c) => new THREE.Color(c));
  const rad = Array.isArray(radii) ? radii : [radii];
  const at = (a, i) => a[Math.min(i, a.length - 1)];
  for (const flip of both ? [1, -1] : [1]) {
    const segs = [];
    for (let i = 0; i < Math.max(1, pts.length - 1); i++) {
      const a = pts[i], b = at(pts, i + 1);
      segs.push({ a: [a[0] * flip, a[1], a[2]], d: [(b[0] - a[0]) * flip, b[1] - a[1], b[2] - a[2]], ra: at(rad, i), rb: at(rad, i + 1), ca: at(cols, i), cb: at(cols, i + 1), ha: at(heat, i), hb: at(heat, i + 1), bone: at([].concat(bone), i).replace('*', flip > 0 ? '+' : '-') });
    }
    list.push({ segs, s, k, paint, cut, sharp, hot: heat.some((h) => h > 0) });
  }
}

const hue = [0, 0, 0, 0];
// Distance from a point to a stroke; optionally leaves the stroke's colour there in `hue`.
function reach(st, x, y, z, wantHue) {
  const [sx, sy, sz] = st.s;
  let best = 1e9;
  for (const g of st.segs) {
    const px = (x - g.a[0]) * sx, py = (y - g.a[1]) * sy, pz = (z - g.a[2]) * sz;
    const dx = g.d[0] * sx, dy = g.d[1] * sy, dz = g.d[2] * sz, len = dx * dx + dy * dy + dz * dz;
    const t = len ? Math.min(1, Math.max(0, (px * dx + py * dy + pz * dz) / len)) : 0;
    const ox = px - dx * t, oy = py - dy * t, oz = pz - dz * t, l = Math.sqrt(ox * ox + oy * oy + oz * oz);
    const slope = Math.sqrt((ox * sx) ** 2 + (oy * sy) ** 2 + (oz * sz) ** 2);
    const d = (l - (g.ra + (g.rb - g.ra) * t)) * (slope > 1e-6 ? l / slope : 1);
    if (d < best) {
      best = d;
      if (wantHue) { hue[0] = g.ca.r + (g.cb.r - g.ca.r) * t; hue[1] = g.ca.g + (g.cb.g - g.ca.g) * t; hue[2] = g.ca.b + (g.cb.b - g.ca.b) * t; hue[3] = g.ha + (g.hb - g.ha) * t; }
    }
  }
  return best;
}

// `blend` is how widely the skin shares neighbouring bones: more gives softer folds.
// `relief` presses fur or stone into the surface: a function giving [height, lightness, glow] at a spot (see coat.js).
export function sculpt(list, { cell = 0.04, rough = 0, bones = null, relief = null, blend = 0.05 } = {}) {
  const solid = list.filter((q) => !q.paint && !q.cut), cuts = list.filter((q) => q.cut), paints = list.filter((q) => q.paint);
  // A box around each stroke. A spot too far from the box can't be touched by that stroke, so it needn't be measured.
  const boxes = solid.map((q) => {
    if (q.s.some((v) => v !== 1)) return null;
    const b = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9, 0];
    for (const g of q.segs) { b[6] = Math.max(b[6], g.ra, g.rb); for (let i = 0; i < 3; i++) { b[i] = Math.min(b[i], g.a[i], g.a[i] + g.d[i]); b[i + 3] = Math.max(b[i + 3], g.a[i], g.a[i] + g.d[i]); } }
    return b;
  });
  const field = (x, y, z) => {
    let d = 1e9;
    for (let i = 0; i < solid.length; i++) {
      const q = solid[i], b = boxes[i];
      if (b) {
        const u = Math.max(b[0] - x, x - b[3], 0), v = Math.max(b[1] - y, y - b[4], 0), w = Math.max(b[2] - z, z - b[5], 0), far = d + q.k + b[6] + 1e-6;
        if (far > 0 && u * u + v * v + w * w > far * far) continue;
      }
      const e = reach(q, x, y, z), h = Math.max(q.k - Math.abs(d - e), 0) / q.k;
      d = Math.min(d, e) - h * h * q.k * 0.25;
    }
    for (const q of cuts) {
      const e = -reach(q, x, y, z), h = Math.max(0.04 - Math.abs(d - e), 0) / 0.04;
      d = Math.max(d, e) + h * h * 0.01;
    }
    if (rough) d += rough * (Math.sin(x * 5.1 + z * 2.3) * Math.sin(y * 4.7 + x * 1.9) + 0.5 * Math.sin(z * 9.7 - y * 3.1) * Math.sin(x * 8.9 + y * 7.3));
    if (relief && Math.abs(d) < 0.16) d -= relief(x, y, z)[0];
    return d;
  };

  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (const q of solid) for (const g of q.segs) for (let i = 0; i < 3; i++) {
    const a = g.a[i], b = a + g.d[i], r = Math.max(g.ra, g.rb) / q.s[i] + 0.12;
    lo[i] = Math.min(lo[i], a - r, b - r); hi[i] = Math.max(hi[i], a + r, b + r);
  }
  const B = 4, n = lo.map((l, i) => Math.ceil((hi[i] - l) / cell / B) * B + 1), [nx, ny, nz] = n;
  const val = new Float32Array(nx * ny * nz).fill(1), id = (i, j, k) => i + nx * (j + ny * k);
  // Only look closely near the skin; blocks well inside or outside are skipped.
  for (let k = 0; k < nz; k += B) for (let j = 0; j < ny; j += B) for (let i = 0; i < nx; i += B) {
    const mid = field(lo[0] + (i + 1.5) * cell, lo[1] + (j + 1.5) * cell, lo[2] + (k + 1.5) * cell), far = Math.abs(mid) > cell * 8;
    for (let c = k; c < Math.min(nz, k + B); c++) for (let b = j; b < Math.min(ny, j + B); b++) for (let a = i; a < Math.min(nx, i + B); a++)
      val[id(a, b, c)] = far ? mid : field(lo[0] + a * cell, lo[1] + b * cell, lo[2] + c * cell);
  }

  const joint = [], weight = [], pull = new Float32Array(bones ? bones.length : 0);
  const points = solid.filter((q) => q.sharp);
  const burns = solid.some((q) => q.hot), heat = [];
  const pos = [], nor = [], col = [], glow = [], tri = [], vert = new Int32Array(nx * ny * nz).fill(-1), g = [0, 0, 0];
  const slope = (x, y, z) => {
    const e = 0.012;
    g[0] = field(x + e, y, z) - field(x - e, y, z); g[1] = field(x, y + e, z) - field(x, y - e, z); g[2] = field(x, y, z + e) - field(x, y, z - e);
    const l = Math.hypot(g[0], g[1], g[2]) || 1;
    g[0] /= l; g[1] /= l; g[2] /= l;
    return l / (2 * e);
  };
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let x = 0, y = 0, z = 0, hits = 0;
    const edge = (a, b, c, axis) => {
      const u = val[id(i + a, j + b, k + c)], w = val[id(i + a + (axis === 0), j + b + (axis === 1), k + c + (axis === 2))];
      if (u < 0 === w < 0) return;
      const t = u / (u - w);
      x += a + (axis === 0 ? t : 0); y += b + (axis === 1 ? t : 0); z += c + (axis === 2 ? t : 0); hits++;
    };
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) { edge(0, a, b, 0); edge(a, 0, b, 1); edge(a, b, 0, 2); }
    if (!hits) continue;
    x = lo[0] + (i + x / hits) * cell; y = lo[1] + (j + y / hits) * cell; z = lo[2] + (k + z / hits) * cell;
    for (let r = 0; r < 2; r++) {
      const steep = Math.max(0.4, slope(x, y, z)), d = Math.max(-0.5 * cell, Math.min(0.5 * cell, field(x, y, z) / steep));
      x -= g[0] * d; y -= g[1] * d; z -= g[2] * d;
    }
    slope(x, y, z);
    vert[id(i, j, k)] = pos.length / 3;
    pos.push(x, y, z); nor.push(g[0], g[1], g[2]);

    if (bones) {
      // Each patch of skin follows the bones nearest to it, blending softly around joints.
      pull.fill(0);
      let nearest = 1e9;
      const all = [];
      for (const q of solid) for (const s of q.segs) { const d = reach({ s: q.s, segs: [s] }, x, y, z); all.push([s.bone, d]); nearest = Math.min(nearest, d); }
      for (const [name, d] of all) { const i = bones.indexOf(name); if (i < 0) throw new Error('No bone ' + name); pull[i] = Math.max(pull[i], Math.exp(-(d - nearest) / blend)); }
      const top = [...pull.keys()].sort((a, b) => pull[b] - pull[a]).slice(0, 4), sum = top.reduce((a, i) => a + pull[i], 0);
      for (let i = 0; i < 4; i++) { joint.push(top[i] ?? 0); weight.push(top[i] === undefined ? 0 : pull[top[i]] / sum); }
    }

    // Colours melt into each other like the shapes do.
    let r = 0, gr = 0, b = 0, h = 0, sum = 0;
    for (const q of solid) {
      const w = Math.exp(-Math.max(-0.05, reach(q, x, y, z, true)) / 0.025) + 1e-9;
      r += hue[0] * w; gr += hue[1] * w; b += hue[2] * w; h += hue[3] * w; sum += w;
    }
    r /= sum; gr /= sum; b /= sum;
    if (burns) heat.push(h / sum);
    for (const q of [...paints, ...cuts]) {
      const d = reach(q, x, y, z, true), soft = q.cut ? 0.02 : q.k, m = Math.min(1, Math.max(0, 0.5 - (d - (q.cut ? 0.012 : 0)) / soft)), w = m * m * (3 - 2 * m);
      r += (hue[0] - r) * w; gr += (hue[1] - gr) * w; b += (hue[2] - b) * w;
    }
    const mottle = 1 + 0.1 * Math.sin(x * 11 + z * 7) * Math.sin(y * 13 - z * 5) + 0.1 * g[1];
    const press = relief ? relief(x, y, z) : null, light = mottle * (press ? press[1] : 1);
    if (press) glow.push(press[2]);
    col.push(r * light, gr * light, b * light);
    // Locks and flames end in a point finer than the clay itself could hold.
    let own = null, off = cell * 0.7;
    for (const q of points) { const d = Math.abs(reach({ s: q.s, segs: [q.segs[q.segs.length - 1]] }, x, y, z)); if (d < off) { off = d; own = q.segs[q.segs.length - 1]; } }
    if (own) {
      const s = own, len = s.d[0] ** 2 + s.d[1] ** 2 + s.d[2] ** 2, t = ((x - s.a[0]) * s.d[0] + (y - s.a[1]) * s.d[1] + (z - s.a[2]) * s.d[2]) / len;
      if (t > 0.2) {
        const u = Math.min(1, (t - 0.2) / (0.8 + s.rb / Math.sqrt(len))), much = 1 - off / (cell * 0.7), last = pos.length - 3;
        [x, y, z].forEach((v, i) => { const mid = s.a[i] + s.d[i] * t; pos[last + i] = v + ((mid - v) * u * u + s.d[i] * 0.16 * u ** 4) * much; });
      }
    }
  }
  const quad = (a, b, c, d, flip) => { if (flip) tri.push(a, c, b, a, d, c); else tri.push(a, b, c, a, c, d); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const u = val[id(i, j, k)] < 0;
    if (u !== val[id(i + 1, j, k)] < 0) quad(vert[id(i, j - 1, k - 1)], vert[id(i, j, k - 1)], vert[id(i, j, k)], vert[id(i, j - 1, k)], !u);
    if (u !== val[id(i, j + 1, k)] < 0) quad(vert[id(i - 1, j, k - 1)], vert[id(i - 1, j, k)], vert[id(i, j, k)], vert[id(i, j, k - 1)], !u);
    if (u !== val[id(i, j, k + 1)] < 0) quad(vert[id(i - 1, j - 1, k)], vert[id(i, j - 1, k)], vert[id(i, j, k)], vert[id(i - 1, j, k)], !u);
  }
  if (relief) dropCrumbs(tri, pos.length / 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  if (burns) for (let pass = 0; pass < 5; pass++) {
    const sum = Float32Array.from(heat), n = new Float32Array(heat.length).fill(1);
    for (let i = 0; i < tri.length; i += 3) for (let e = 0; e < 3; e++) { const a = tri[i + e], b = tri[i + (e + 1) % 3]; sum[a] += heat[b]; sum[b] += heat[a]; n[a]++; n[b]++; }
    for (let i = 0; i < heat.length; i++) heat[i] = sum[i] / n[i];
  }
  if (burns) geo.setAttribute('heat', new THREE.Float32BufferAttribute(heat, 1));
  if (relief) geo.setAttribute('tip', new THREE.Float32BufferAttribute(glow, 1));
  if (bones) {
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(joint, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weight, 4));
  }
  geo.setIndex(tri);
  return geo;
}

// Relief can pinch off small bits that would hover beside the body; keep only the pieces that are part of it.
function dropCrumbs(tri, n) {
  const up = Int32Array.from({ length: n }, (_, i) => i), top = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, size = new Int32Array(n);
  for (let i = 0; i < tri.length; i += 3) { up[top(tri[i])] = top(tri[i + 1]); up[top(tri[i + 1])] = top(tri[i + 2]); }
  for (let i = 0; i < tri.length; i += 3) size[top(tri[i])]++;
  let k = 0;
  for (let i = 0; i < tri.length; i += 3) if (size[top(tri[i])] * 3 > tri.length * 0.03) { tri[k++] = tri[i]; tri[k++] = tri[i + 1]; tri[k++] = tri[i + 2]; }
  tri.length = k;
}

// A smooth tapering tube, for things too thin to sculpt: feelers, claws, insect legs, blades.
// With `bones` [upper, lower] it bends at its second point, like a knee.
export function tube(pts, radii, { across = 8, bones = null } = {}) {
  const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), along = pts.length * 5;
  const geo = new THREE.TubeGeometry(curve, along, 1, across), p = geo.attributes.position, c = new THREE.Vector3(), q = new THREE.Vector3();
  const joint = [], weight = [];
  for (let i = 0; i <= along; i++) {
    // TubeGeometry spaces rings by length, so find which point each ring sits at.
    const u = curve.getUtoTmapping(i / along) * (radii.length - 1), a = Math.min(radii.length - 2, Math.floor(u)), r = radii[a] + (radii[a + 1] - radii[a]) * (u - a);
    curve.getPointAt(i / along, c);
    for (let j = 0; j <= across; j++) {
      const id = i * (across + 1) + j;
      q.fromBufferAttribute(p, id).sub(c).multiplyScalar(r).add(c);
      p.setXYZ(id, q.x, q.y, q.z);
      if (bones) { const w = Math.min(1, Math.max(0, (u - 0.7) / 0.6)); joint.push(...bones, 0, 0); weight.push(1 - w, w, 0, 0); }
    }
  }
  if (bones) {
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(joint, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weight, 4));
  }
  return geo;
}
