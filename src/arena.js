// The floating island, sky, lights and shrinking danger ring.
// Fully procedural: vertex colours and small shaders, no textures, no document.
import * as THREE from 'three';
import { sculpt, stroke } from './sculpt.js';

const TAU = Math.PI * 2;
const SUN_DIR = new THREE.Vector3(-0.74, 0.46, 0.36).normalize();

// The mood is dusk, just after sunset: every sky, cloud and light colour lives here.
const LOOK = {
  haze: '#ee9270', low: '#c9628a', mid: '#5b3f86', high: '#1c1a48', under: ['#b3668c', '#5f4788', '#2f2a62'], sunset: '#f8c48c', spread: 0.85,
  cloud: ['#2c1f52', '#d9789a'], streak: ['#8a4f86', '#f2b49a'], puff: ['#4b3a78', '#e08c9e'], fog: '#8c5688', stars: 0.5,
  sea: ['#80598f', '#a86c96', '#e9a596'], // phones only: gaps, cloud, sunlit cloud
  hemi: ['#cdbcf2', '#75568a', 1.65], sun: ['#ffb07c', 2.7], glow: 1.7,
};

// ---------------------------------------------------------------- helpers

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

// Same position in, same number out, so shared corners stay welded.
function hash3(x, y, z) {
  const n = Math.sin(
    Math.round(x * 500) * 12.9898 + Math.round(y * 500) * 78.233 + Math.round(z * 500) * 37.719
  ) * 43758.5453;
  return n - Math.floor(n);
}

// The island has two halves: 0 on the grassy side (right), 1 on the rocky side (left), with a wavy seam.
function rocky(x, z) {
  const t = Math.min(1, Math.max(0, (0.9 - x + 0.9 * Math.sin(z * 0.75 + 0.6) + 0.35 * Math.sin(z * 2.1)) / 1.8));
  return t * t * (3 - 2 * t);
}
// Hex colour as a linear GLSL constant.
function glsl(hex) {
  const c = new THREE.Color(hex);
  return `vec3(${c.r.toFixed(5)}, ${c.g.toFixed(5)}, ${c.b.toFixed(5)})`;
}

// Island outline: gently wobbly, always between 10.25 and 10.75.
function edgeRadius(a) {
  return 10.5 + 0.12 * Math.sin(a * 3 + 1) + 0.08 * Math.sin(a * 5 + 2.3) + 0.05 * Math.sin(a * 11);
}

// One coloured part. `color` at the bottom blends to `top` at the top.
function part(geo, { at = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1], color, top, jitter = 0.05, rough = 0 }) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const pos = g.attributes.position;
  if (rough) {
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const k = 1 + (hash3(x, y, z) - 0.5) * rough;
      pos.setXYZ(i, x * k, y * k, z * k);
    }
  }
  g.applyMatrix4(
    new THREE.Matrix4().compose(
      new THREE.Vector3(...at),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)),
      new THREE.Vector3(...scale)
    )
  );
  g.computeBoundingBox();
  const { min, max } = g.boundingBox;
  const span = Math.max(max.y - min.y, 1e-4);
  const lo = new THREE.Color(color), hi = new THREE.Color(top ?? color), c = new THREE.Color();
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    c.lerpColors(lo, hi, (y - min.y) / span).multiplyScalar(1 + (hash3(x, y, z) - 0.5) * 2 * jitter).toArray(colors, i * 3);
  }
  return { position: pos.array, color: colors };
}

// Rings joined from the centre outwards and then down the side.
// Level: { y, r | e (offset from the edge), j (sideways jitter), jy (height jitter), c (colour at this height) }
function lathe(levels, seg, rng, { edge = edgeRadius, tint = 0.04 } = {}) {
  const pts = levels.map((l) => {
    const hue = new THREE.Color(l.c ?? levels[1].c);
    return Array.from({ length: seg }, (_, i) => {
      const a = (i / seg) * TAU;
      const base = l.e !== undefined ? edge(a) + l.e : l.r;
      const r = Math.max(0, base + (rng() - 0.5) * 2 * (l.j ?? 0));
      return { at: [Math.cos(a) * r, l.y + (rng() - 0.5) * 2 * (l.jy ?? 0), Math.sin(a) * r], c: hue.clone().multiplyScalar(1 + (rng() - 0.5) * 2 * tint).toArray() };
    });
  });
  const position = [], color = [];
  const tri = (...v) => { for (const { at, c } of v) { position.push(...at); color.push(...c); } };
  for (let k = 0; k < levels.length - 1; k++) {
    for (let i = 0; i < seg; i++) {
      const n = (i + 1) % seg;
      const a = pts[k][i], b = pts[k][n], d = pts[k + 1][i], e = pts[k + 1][n];
      if (levels[k].r === 0) tri(a, e, d);
      else if ((i + k) % 2) { tri(a, b, d); tri(b, e, d); }
      else { tri(a, b, e); tri(a, e, d); }
    }
  }
  return { position, color };
}

// Merge parts into a single vertex-coloured geometry. Each part is shaded smoothly, unless it asks for facets.
function bake(parts, facets = false) {
  let total = 0;
  for (const p of parts) total += p.position.length;
  const position = new Float32Array(total), color = new Float32Array(total), normal = new Float32Array(total);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let o = 0;
  for (const { position: p, color: hue, normal: own } of parts) {
    position.set(p, o);
    color.set(hue, o);
    if (own) { normal.set(own, o); o += p.length; continue; }
    const seen = new Map(), key = (i) => `${Math.round(p[i] * 2000)},${Math.round(p[i + 1] * 2000)},${Math.round(p[i + 2] * 2000)}`;
    const sum = [];
    for (let i = 0; i < p.length; i += 9) {
      a.fromArray(p, i); b.fromArray(p, i + 3).sub(a); c.fromArray(p, i + 6).sub(a); b.cross(c);
      for (let k = i; k < i + 9; k += 3) {
        const id = facets ? i : key(k);
        let n = seen.get(id);
        if (!n) seen.set(id, (n = new THREE.Vector3()));
        n.add(b); sum.push(n);
      }
    }
    sum.forEach((n, i) => c.copy(n).normalize().toArray(normal, o + i * 3));
    o += p.length;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  if (parts[0].heart) g.setAttribute('heart', new THREE.Float32BufferAttribute(parts.flatMap((p) => p.heart), 1));
  return g;
}

// ---------------------------------------------------------------- shaders

const SKY_GLSL = /* glsl */ `
  const vec3 SUN = vec3(${SUN_DIR.toArray().map((n) => n.toFixed(5)).join(', ')});
  vec3 skyColor(vec3 d) {
    // A battle sky: heavy slate and violet cloud with one cold bright gap along the horizon.
    float up = max(d.y, 0.0), down = max(-d.y, 0.0);
    vec3 c = mix(${glsl(LOOK.haze)}, ${glsl(LOOK.low)}, smoothstep(0.0, 0.14, up));
    c = mix(c, ${glsl(LOOK.mid)}, smoothstep(0.1, 0.38, up));
    c = mix(c, ${glsl(LOOK.high)}, smoothstep(0.35, 0.95, up));
    // The game camera looks down, so this half is what players mostly see.
    c = mix(c, ${glsl(LOOK.under[0])}, smoothstep(0.02, 0.24, down));
    c = mix(c, ${glsl(LOOK.under[1])}, smoothstep(0.2, 0.55, down));
    c = mix(c, ${glsl(LOOK.under[2])}, smoothstep(0.5, 0.92, down));
    float side = max(dot(normalize(d.xz + vec2(1e-4)), normalize(SUN.xz)), 0.0);
    c = mix(c, ${glsl(LOOK.sunset)}, side * side * side * exp(-abs(d.y) * 5.0) * ${LOOK.spread.toFixed(2)});
    return c;
  }
`;

const NOISE_GLSL = /* glsl */ `
  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
  }
`;

function makeSky(uniforms) {
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    toneMapped: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        // Centred on the camera and pinned to the far plane, whatever the camera range is.
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = vec4(p.xy, p.w * 0.99999, p.w);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uFlash, uSea;
      varying vec3 vDir;
      ${SKY_GLSL}
      ${NOISE_GLSL}
      // Round puffs packed side by side: xy = the way to the middle of the puff, z = how high it stands.
      vec3 puffs(vec2 p) {
        vec2 n = floor(p), f = fract(p), way = vec2(0.0);
        float sum = 0.0;
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
          vec2 g = vec2(float(i), float(j)), r = g + 0.5 + 0.8 * (vec2(hash21(n + g + 0.5), hash21(n + g + 17.5)) - 0.5) - f;
          float w = exp(-7.0 * dot(r, r));
          sum += w; way += w * r;
        }
        return vec3(way / sum, clamp(sum, 0.0, 1.0));
      }
      void main() {
        vec3 d = normalize(vDir);
        vec3 c = skyColor(d);
        // Phones look steeply down, so there the space below the island is a sea of cloud, lit from the sunset side.
        if (uSea > 0.5 && d.y < -0.02) {
          float down = -d.y;
          vec2 p = (cameraPosition.xz + d.xz / down * (cameraPosition.y + 34.0)) * 0.085 + vec2(uTime * 0.012, uTime * 0.007);
          p += (vec2(vnoise(p * 1.3 + 3.0), vnoise(p * 1.3 + 17.0)) - 0.5) * 0.28;
          vec3 big = puffs(p * 0.8), small = puffs(p * 2.1 + 9.0);
          float lit = smoothstep(0.0, 1.0, 0.36 - dot(big.xy * 0.75 + small.xy * 0.45, normalize(SUN.xz)) + 0.2 * (big.z - 0.5) + 0.12 * (small.z - 0.5));
          float body = smoothstep(0.3, 0.75, big.z * 0.55 + small.z * 0.2 + vnoise(p * 0.45 + 30.0) * 0.5);
          vec3 sea = mix(${glsl(LOOK.sea[0])}, mix(${glsl(LOOK.sea[1])}, ${glsl(LOOK.sea[2])}, lit * 0.85), body);
          c = mix(c, sea, smoothstep(0.04, 0.4, down));
        }
        // A few early stars, high up and behind the cloud.
        vec2 sp = vec2(atan(d.z, d.x) * 28.0, d.y * 46.0), cell = floor(sp);
        float pick = hash21(cell);
        vec2 off = fract(sp) - 0.5 - 0.6 * (vec2(hash21(cell + 7.0), hash21(cell + 19.0)) - 0.5);
        c += vec3(0.85, 0.9, 1.0) * step(0.86, pick) * smoothstep(0.1, 0.0, length(off)) * ${LOOK.stars.toFixed(2)} * smoothstep(0.2, 0.6, d.y) * (0.75 + 0.25 * sin(uTime * 1.5 + pick * 90.0));
        // Long thin clouds lying across the bright horizon, so it never reads as one flat orange.
        float band = smoothstep(-0.05, 0.04, d.y) * (1.0 - smoothstep(0.2, 0.34, d.y));
        if (band > 0.0) {
          vec2 h = normalize(d.xz), s = h * 2.4 + vec2(d.y * 9.0 + uTime * 0.004, d.y * 13.0);
          float wisp = vnoise(s) * 0.55 + vnoise(s * 2.3 + 8.0) * 0.3 + vnoise(s * 5.1 + 21.0) * 0.15;
          c = mix(c, ${glsl(LOOK.streak[1])}, smoothstep(0.4, 0.52, wisp) * band * 0.25);
          c = mix(c, ${glsl(LOOK.streak[0])}, smoothstep(0.48, 0.72, wisp) * band * 0.46);
        }
        // Torn, slowly rolling cloud, painted in broad strokes.
        float up = smoothstep(0.03, 0.2, d.y);
        if (up > 0.0) {
          vec2 q = d.xz / (d.y + 0.22) * 1.5 + vec2(uTime * 0.012, uTime * 0.006);
          q += (vec2(vnoise(q * 0.9 + 3.0), vnoise(q * 0.9 + 17.0)) - 0.5) * 1.6;
          float n = vnoise(q) * 0.5 + vnoise(q * 2.1 + 5.0) * 0.3 + vnoise(q * 4.3 + 11.0) * 0.2;
          c = mix(c, ${glsl(LOOK.cloud[0])}, smoothstep(0.42, 0.72, n) * 0.7 * up);
          c = mix(c, ${glsl(LOOK.cloud[1])}, smoothstep(0.5, 0.24, n) * 0.55 * up);
          // Distant lightning: a slow glow inside the cloud, never a hard strobe.
          c += ${glsl('#a9b4ff')} * uFlash * smoothstep(0.7, 0.3, n) * exp(-3.0 * dot(d.xz - vec2(-0.25, -0.85), d.xz - vec2(-0.25, -0.85))) * 0.5;
        }
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 24), mat);
  sky.frustumCulled = false;
  sky.renderOrder = -1000;
  return sky;
}

// Soft storm puffs: every ball fades out toward its rim, so together they pile up like smoke.
function makeCloudMaterial(uTime) {
  return new THREE.ShaderMaterial({
    toneMapped: false,
    fog: false,
    transparent: true,
    depthWrite: false,
    uniforms: { uTime },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vN, vHull, vWorld;
      varying float vUp;
      void main() {
        mat4 m = modelMatrix * instanceMatrix;
        float breathe = 1.0 + 0.025 * sin(uTime * 0.35 + instanceMatrix[3].x);
        vec4 w = m * vec4(position * breathe, 1.0);
        vN = mat3(m) * normal;
        vHull = mat3(m) * (position / vec3(3.2, 0.7, 1.5));
        vUp = position.y;
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vN, vHull, vWorld;
      varying float vUp;
      ${SKY_GLSL}
      void main() {
        vec3 toCam = cameraPosition - vWorld;
        float dist = length(toCam);
        vec3 v = toCam / dist;
        vec3 hull = normalize(vHull);
        vec3 n = normalize(mix(normalize(vN), hull, 0.4));
        float lit = smoothstep(0.2, 0.95, dot(n, SUN) * 0.5 + 0.5);
        vec3 c = mix(${glsl(LOOK.puff[0])}, ${glsl(LOOK.puff[1])}, lit);
        float solid = smoothstep(0.05, 0.95, dot(normalize(vN), v)) * smoothstep(-0.8, 0.1, vUp);
        solid *= 1.0 - 0.7 * smoothstep(32.0, 85.0, dist);
        gl_FragColor = vec4(mix(skyColor(-v), c, 0.85), solid * 0.7);
        #include <colorspace_fragment>
      }`,
  });
}

// The ground is painted rather than tiled: soft washes of colour, grass on one half and worn stone on the other.
function makeGround() {
  const m = new THREE.MeshLambertMaterial({ dithering: true });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = 'varying vec2 vG;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvG = position.xz;');
    shader.fragmentShader = /* glsl */ `
      varying vec2 vG;
      ${NOISE_GLSL}
      // Smoother than vnoise, so the grid underneath never shows as creases.
      float paint(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      // Each finer layer is turned, so the layers' edges never line up into straight seams.
      float wash(vec2 p) {
        return paint(p) * 0.6 + paint(mat2(0.8, 0.6, -0.6, 0.8) * p * 2.3 + 9.0) * 0.28 + paint(mat2(0.28, 0.96, -0.96, 0.28) * p * 5.1 + 4.0) * 0.12;
      }
      float pad(vec2 p, vec2 at, vec2 size, float a) {
        p -= at; p = vec2(cos(a) * p.x - sin(a) * p.y, sin(a) * p.x + cos(a) * p.y) / size;
        return 1.0 - smoothstep(0.86, 1.06, length(p));
      }
      // Worn flagstones: x = distance to the nearest gap, yz = which way that gap lies, w = a number per slab.
      vec2 corner(vec2 n) { return 0.5 + 0.7 * (vec2(hash21(n + 0.5), hash21(n + 17.5)) - 0.5); }
      vec4 slab(vec2 p) {
        vec2 n = floor(p), f = fract(p), mr = vec2(0.0), mg = vec2(0.0), dir = vec2(0.0);
        float md = 8.0;
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
          vec2 g = vec2(float(i), float(j)), r = g + corner(n + g) - f;
          if (dot(r, r) < md) { md = dot(r, r); mr = r; mg = g; }
        }
        md = 8.0;
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
          vec2 g = mg + vec2(float(i), float(j)), r = g + corner(n + g) - f, e = r - mr;
          if (dot(e, e) > 0.0001) { e = normalize(e); float d = dot(0.5 * (mr + r), e); if (d < md) { md = d; dir = e; } }
        }
        return vec4(md, dir, hash21(n + mg + 3.5));
      }
      // Short brushed blades, tips pointing away from the camera: x = light or dark, y = how much of a blade is here.
      vec2 blades(vec2 p) {
        p.y += hash21(vec2(floor(p.x), 5.5));
        vec2 n = floor(p), f = fract(p);
        float h = hash21(n + 0.5), up = 1.0 - f.y;
        float x = abs(f.x - 0.5 - (h - 0.5) * 0.5 * up), wide = 0.32 * (1.0 - up * up);
        float body = (1.0 - smoothstep(wide, wide + 0.16, x)) * smoothstep(0.0, 0.25, up);
        return vec2((hash21(n + 8.5) - 0.45) * (0.35 + up), body);
      }
      vec3 ground(vec2 p) {
        float r = length(p);
        float fine = 1.0 - smoothstep(0.03, 0.09, length(fwidth(p)));
        // Colours are looked up at a gently bent position, which rounds off blocky patches.
        vec2 bend = vec2(paint(p * 0.6 + 12.0), paint(p.yx * 0.6 + 25.0)) - 0.5;
        vec2 q = p + bend * 0.9;
        float a = wash(q * 0.42 + 3.0), b = wash(q * 0.8 + 31.0), e = wash(q * 0.55 + 67.0);
        float stroke = paint(vec2(q.x * 1.1 + q.y * 0.6, q.y * 2.6 - q.x) + b), grain = paint(p * 11.0), clump = wash(p * 2.4 + 80.0);

        float half_ = 0.9 - p.x + 0.9 * sin(p.y * 0.75 + 0.6) + 0.35 * sin(p.y * 2.1) + (b - 0.5) * 2.4;

        // Meadow: soft colour first, then clumps, then blades.
        vec3 grass = mix(${glsl('#4a8b6c')}, ${glsl('#7fae66')}, smoothstep(0.25, 0.75, a + (clump - 0.5) * 0.3));
        grass = mix(grass, ${glsl('#d3b95a')}, smoothstep(0.52, 0.8, b + (clump - 0.5) * 0.16) * 0.34);
        grass = mix(grass, ${glsl('#cf7f9b')}, smoothstep(0.55, 0.8, e + (clump - 0.5) * 0.16) * 0.13);
        grass *= 0.9 + 0.2 * smoothstep(0.3, 0.7, clump);
        vec2 b1 = vec2(0.0), b2 = vec2(0.0);
        // Each half only pays for its own detail; both are worked out where they meet.
        if (half_ < 3.0) { b1 = blades(p * vec2(6.5, 3.2) + bend * 1.5); b2 = blades(mat2(0.97, 0.24, -0.24, 0.97) * p * vec2(8.5, 4.4) + 30.0); }
        grass *= 1.0 + (b1.x * b1.y * 0.26 + b2.x * b2.y * 0.2) * fine;

        // Paving: big worn slabs with a lit edge and a shaded one.
        vec4 k0 = vec4(0.0, 0.0, 0.0, 0.5);
        if (half_ > -1.2) k0 = slab(p * 0.62 + bend * 0.22 + (vec2(paint(p * 2.6), paint(p.yx * 2.6 + 7.0)) - 0.5) * 0.07 + 40.0);
        float worn = 0.008 + 0.022 * clump, rise = smoothstep(worn * 0.5, worn + 0.022, k0.x), lip = 1.0 - smoothstep(0.03, 0.13, k0.x);
        vec3 stone = mix(${glsl('#7f8a98')}, ${glsl('#b3b7b4')}, smoothstep(0.25, 0.75, b * 0.6 + k0.w * 0.4));
        stone = mix(stone, ${glsl('#5fa59a')}, smoothstep(0.5, 0.78, a) * 0.34);
        stone = mix(stone, ${glsl('#d9a765')}, smoothstep(0.52, 0.8, e) * 0.3);
        stone *= 0.93 + 0.12 * k0.w;
        stone *= 1.0 + dot(k0.yz, vec2(-0.828, 0.561)) * lip * 0.17;
        stone *= 1.0 + ((grain - 0.5) * 0.09 - smoothstep(0.7, 0.85, paint(p * 6.0 + 60.0)) * 0.07) * fine;
        // Gaps are filled with earth, greener where the meadow is near.
        vec3 gap = mix(${glsl('#4f7f68')}, ${glsl('#6c7482')}, smoothstep(1.0, 4.5, half_ + (clump - 0.5) * 3.0));
        stone = mix(gap * (0.9 + 0.2 * grain), stone, 0.14 + 0.86 * rise);
        // Grass creeps in along the gaps before it covers the slabs.
        float over = half_ - (b - 0.5) * 1.1 + (clump - 0.5) * 0.45 + min(k0.x, 0.2) * 1.8 - (b1.y * 0.11 + b2.y * 0.08) * fine;
        vec3 c = mix(grass, stone * mix(0.78, 1.0, smoothstep(1.0, 1.6, over)), smoothstep(1.0, 1.14, over)) * (0.97 + 0.06 * stroke);
        // Chalky rings and a paw print, brushed on by hand.
        float chalk = 0.0, w = (wash(p * 1.4) - 0.5) * 0.16;
        chalk = max(chalk, 1.0 - smoothstep(0.05, 0.12, abs(r + w - 2.7)));
        chalk = max(chalk, 1.0 - smoothstep(0.05, 0.12, abs(r + w - 5.95)));
        chalk = max(chalk, 1.0 - smoothstep(0.05, 0.13, abs(r + w - 9.1)));
        vec2 k = p + w * 0.4;
        chalk = max(chalk, pad(k, vec2(0.0, 0.42), vec2(0.78, 0.6), 0.0));
        chalk = max(chalk, pad(k, vec2(-0.92, -0.28), vec2(0.25, 0.35), 0.45));
        chalk = max(chalk, pad(k, vec2(-0.34, -0.72), vec2(0.27, 0.39), 0.12));
        chalk = max(chalk, pad(k, vec2(0.34, -0.72), vec2(0.27, 0.39), -0.12));
        chalk = max(chalk, pad(k, vec2(0.92, -0.28), vec2(0.25, 0.35), -0.45));
        return mix(c, ${glsl('#efe6c4')}, chalk * (0.26 + 0.34 * stroke) * (0.88 + 0.24 * grain));
      }
    ` + shader.fragmentShader.replace('#include <color_fragment>', 'diffuseColor.rgb = ground(vG);');
  };
  return m;
}

function makeDangerFloor(uniforms) {
  // Flat disc cut to the island outline so the tint never hangs over the edge.
  const seg = 72, position = [];
  for (let i = 0; i < seg; i++) {
    const a = (i / seg) * TAU, b = ((i + 1) / seg) * TAU;
    const ra = edgeRadius(a) - 0.04, rb = edgeRadius(b) - 0.04;
    position.push(0, 0, 0, Math.cos(b) * rb, 0, Math.sin(b) * rb, Math.cos(a) * ra, 0, Math.sin(a) * ra);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    vertexShader: /* glsl */ `
      varying vec2 vP;
      void main() {
        vP = position.xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uRadius, uDanger;
      varying vec2 vP;
      ${NOISE_GLSL}
      void main() {
        float r = length(vP);
        float d = r - uRadius;
        if (d < -1.2) discard;
        float a = uTime * 0.12 + r * 0.4;
        float ca = cos(a), sa = sin(a);
        vec2 q = mat2(ca, -sa, sa, ca) * vP;
        float n = vnoise(q * 0.9 + 7.0) * 0.65 + vnoise(q * 2.2 - uTime * 0.25) * 0.35;
        float vein = 1.0 - smoothstep(0.0, 0.07, abs(n - 0.5));
        float pulse = 0.88 + 0.12 * sin(uTime * 2.4 - r * 1.8);

        vec3 tint = mix(${glsl('#4b2a86')}, ${glsl('#c23a9c')}, smoothstep(0.25, 0.75, n));
        tint = mix(tint, ${glsl('#ff7fd0')}, vein * 0.45);
        float outside = smoothstep(0.0, 0.12, d);
        float alpha = outside * (0.42 + 0.16 * n + 0.14 * vein) * pulse;

        float core = 1.0 - smoothstep(0.045, 0.095, abs(d));
        float glow = exp(-abs(d) * (d < 0.0 ? 4.5 : 2.6));
        vec3 c = mix(tint, ${glsl('#ff5fc4')}, glow * 0.8);
        c = mix(c, ${glsl('#ffe0f6')}, core);
        alpha = max(max(alpha, glow * 0.6), core * 0.97);

        gl_FragColor = vec4(c, alpha * uDanger);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 0.02;
  mesh.renderOrder = 1;
  return mesh;
}

function makeDangerWall(uniforms) {
  const geo = new THREE.CylinderGeometry(1, 1, 1.5, 96, 1, true);
  geo.translate(0, 0.75, 0);
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec3 vP;
      void main() {
        vP = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uRadius, uDanger;
      varying vec3 vP;
      ${NOISE_GLSL}
      void main() {
        float h = clamp(vP.y / 1.5, 0.0, 1.0);
        vec2 p = vP.xz * uRadius;
        float n = vnoise(p * 1.1 + vec2(h * 1.6 - uTime * 0.35, h * 1.1 + uTime * 0.25));
        // Whole-number multiples of the angle, so there is no seam.
        float ang = atan(vP.z, vP.x);
        float s = sin(ang * 11.0 + h * 4.0 - uTime * 1.1 + n * 4.0)
                + sin(ang * 17.0 - h * 5.0 + uTime * 0.8 + n * 3.0);
        float streak = smoothstep(-0.4, 1.8, s);
        float top = 1.0 - smoothstep(0.35 + 0.4 * n, 0.7 + 0.3 * n, h);
        float base = exp(-h * 6.0);
        vec3 c = mix(${glsl('#7a3fe0')}, ${glsl('#ff4fbd')}, clamp(streak * 0.8 + n * 0.3, 0.0, 1.0));
        c = mix(c, ${glsl('#ffc4ee')}, base * 0.6);
        float alpha = top * (0.14 + 0.36 * streak) + base * 0.35;
        // The near side sits between the camera and the fighters: keep it faint.
        alpha *= gl_FrontFacing ? 0.42 : 1.0;
        gl_FragColor = vec4(c, alpha * uDanger);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 0.02;
  mesh.renderOrder = 2;
  return mesh;
}

// Tiny glowing dots. `vertex` sets `vec3 p` and `float fade` from a vec4 seed.
function makeDots(count, rng, uniforms, colorHex, size, vertex) {
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = rng();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seeds, 4));
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    vertexShader: /* glsl */ `
      uniform float uTime, uRadius, uDanger;
      attribute vec4 seed;
      varying float vFade;
      void main() {
        vec3 p = vec3(0.0);
        float fade = 1.0;
        ${vertex}
        vFade = fade;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = ${size.toFixed(3)} * (0.6 + 0.8 * seed.w) * projectionMatrix[1][1] * 480.0 / max(-mv.z, 0.1);
      }`,
    fragmentShader: /* glsl */ `
      varying float vFade;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = 1.0 - smoothstep(0.25, 1.0, d);
        gl_FragColor = vec4(${glsl(colorHex)}, a * vFade);
        #include <colorspace_fragment>
      }`,
  });
  const dots = new THREE.Points(geo, mat);
  dots.frustumCulled = false;
  dots.renderOrder = 3;
  return dots;
}

// Soft light around lamps and crystals: a faint halo in the air, or a pool lying on the arena floor. One draw for all of them.
// Item: { x, y, z, size, color, power, flat, beat, bob }
function makeHalos(items, uTime) {
  const geo = new THREE.InstancedBufferGeometry(), quad = new THREE.PlaneGeometry(2, 2), c = new THREE.Color();
  const each = (name, size, f) => geo.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(items.flatMap(f)), size));
  geo.index = quad.index;
  geo.setAttribute('position', quad.attributes.position);
  each('spot', 4, (i) => [i.x, i.y, i.z, i.size]);
  each('hue', 4, (i) => [...c.set(i.color).toArray(), i.power * LOOK.glow]);
  each('way', 3, (i) => [i.flat ? 1 : 0, i.beat ?? i.x * 0.7 + i.z * 0.9, i.bob ?? 0]);
  geo.instanceCount = items.length;
  const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
    uniforms: { uTime }, transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform float uTime;
      attribute vec4 spot, hue;
      attribute vec3 way;
      varying vec2 vQ, vP;
      varying vec4 vHue;
      varying float vFlat;
      void main() {
        vec3 p = spot.xyz + vec3(0.0, sin(uTime * 0.45 + way.y) * way.z, 0.0);
        if (way.x > 0.5) p += vec3(position.x, 0.0, -position.y) * spot.w;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        if (way.x < 0.5) mv.xy += position.xy * spot.w * length(modelMatrix[0].xyz);
        vQ = position.xy; vP = p.xz; vFlat = way.x;
        vHue = vec4(hue.rgb, hue.a * (0.93 + 0.07 * sin(uTime * 1.3 + way.y * 3.0)));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vQ, vP;
      varying vec4 vHue;
      varying float vFlat;
      void main() {
        float a = max(0.0, 1.0 - length(vQ));
        a = a * a * (3.0 - 2.0 * a) * vHue.a;
        // Pools stop at the edge of the island instead of hanging in the air.
        if (vFlat > 0.5) a *= 1.0 - smoothstep(9.9, 10.3, length(vP));
        gl_FragColor = vec4(vHue.rgb, a);
        #include <colorspace_fragment>
      }`,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return mesh;
}

// Lamp glass: near white where the flame sits, soft cream towards the edges.
function makeLampGlass(uTime) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime }, toneMapped: false,
    vertexShader: /* glsl */ `
      varying vec3 vN, vV;
      varying float vH, vBeat;
      void main() {
        vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        vN = mat3(modelViewMatrix * instanceMatrix) * normal; vV = -mv.xyz;
        vH = (position.y - 0.74) / 0.13; vBeat = instanceMatrix[3].x * 2.0;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vN, vV;
      varying float vH, vBeat;
      void main() {
        float face = max(dot(normalize(vN), normalize(vV)), 0.0);
        float flame = face * face * exp(-vH * vH * 1.6) * (0.94 + 0.06 * sin(uTime * 2.1 + vBeat) + 0.04 * sin(uTime * 5.3 + vBeat));
        vec3 c = mix(${glsl('#d9b483')}, ${glsl('#ffe9bd')}, smoothstep(0.05, 0.55, flame));
        gl_FragColor = vec4(mix(c, ${glsl('#fffaea')}, smoothstep(0.5, 1.0, flame)), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

// ---------------------------------------------------------------- prop shapes

const LEAF = {
  rose: ['#a83a6c', '#ffa3b8'], gold: ['#c26a2a', '#ffd76b'], teal: ['#1f6f78', '#7fdcc0'], plum: ['#58388c', '#c79bf0'], moss: ['#3a7a58', '#b6d274'], leaf: ['#1f7a58', '#8ee09a'],
};

// A leafy crown: a few broad lobes read as one shape, covered in small overlapping leaves.
// Lobe: [x, y, z, radius, height]. Leaves share the crown's soft normals, so the shading stays gentle.
function foliage(lobes, [low, high], { leaf = 0.15, detail = 2 } = {}) {
  const V = THREE.Vector3, lo = new THREE.Color(low), hi = new THREE.Color(high), c = new THREE.Color();
  const n = new V(), t = new V(), b = new V(), v = new V(), p = new V(), soft = new V(), mid = new V();
  const bottom = Math.min(...lobes.map((l) => l[1] - l[4])), top = Math.max(...lobes.map((l) => l[1] + l[4]));
  for (const l of lobes) mid.add(v.set(l[0], l[1], l[2]).divideScalar(lobes.length));
  const position = [], color = [], normal = [];
  const put = (q, nx, light) => {
    position.push(q.x, q.y, q.z); normal.push(nx.x, nx.y, nx.z);
    c.lerpColors(lo, hi, Math.min(1, Math.max(0, (q.y - bottom) / (top - bottom)))).multiplyScalar(light).toArray(color, color.length);
  };
  const softly = (q, d) => soft.subVectors(q, mid).normalize().multiplyScalar(0.55).add(d).normalize();
  lobes.forEach(([x, y, z, r, h], k) => {
    const surface = (d, out) => {
      const lump = 1 + 0.06 * Math.sin(d.x * 5 + k) * Math.sin(d.z * 5 + k * 2) + 0.04 * Math.sin(d.y * 7 + k * 3);
      return out.set(x + d.x * r * lump, y + d.y * h * lump, z + d.z * r * lump);
    };
    // The shaded inside, seen only between the leaves.
    const core = new THREE.IcosahedronGeometry(1, detail).attributes.position;
    for (let i = 0; i < core.count; i++) { n.fromBufferAttribute(core, i).normalize(); put(surface(n, p), softly(p, n), 0.72); }
    const count = Math.round((9.5 * r * (r + h)) / (leaf * leaf));
    for (let i = 0; i < count; i++) {
      const up = 1 - (2 * (i + 0.5)) / count, ring = Math.sqrt(1 - up * up), a = i * 2.39996 + k;
      n.set(Math.cos(a) * ring, up, Math.sin(a) * ring);
      const at = surface(n, new V());
      if (lobes.some((o, j) => j !== k && ((at.x - o[0]) / o[3]) ** 2 + ((at.y - o[1]) / o[4]) ** 2 + ((at.z - o[2]) / o[3]) ** 2 < 0.72)) continue;
      const h1 = hash3(at.x, at.y, at.z), h2 = hash3(at.z, at.x, at.y), size = leaf * (0.8 + 0.45 * h1), light = 0.96 + 0.1 * h2;
      // Leaves hang down and outwards, each turned a little differently.
      t.set(Math.cos(a) * 0.35, -1, Math.sin(a) * 0.35);
      t.addScaledVector(n, -t.dot(n)).normalize();
      t.addScaledVector(b.crossVectors(n, t), (h2 - 0.5) * 1.5).normalize();
      b.crossVectors(n, t).normalize();
      const go = (along, side, out) => at.clone().addScaledVector(t, size * along).addScaledVector(b, size * side).addScaledVector(n, size * out);
      const base = go(-0.5, 0, 0), tip = go(0.62, 0, 0.2), l = go(0, 0.36, 0.1), w = go(0, -0.36, 0.1);
      const nx = softly(at, n).clone(), nl = nx.clone().addScaledVector(b, 0.1).normalize(), nr = nx.clone().addScaledVector(b, -0.1).normalize();
      put(base, nl, light * 0.9); put(tip, nl, light * 1.06); put(l, nl, light);
      put(base, nr, light * 0.9); put(w, nr, light); put(tip, nr, light * 1.06);
    }
  });
  return { position, color, normal };
}

function treeParts(round, hue, at = [0, 0, 0], s = 1, detail = 2) {
  const p = (x, y, z) => [at[0] + x * s, at[1] + y * s, at[2] + z * s];
  const trunk = part(new THREE.CylinderGeometry(0.06, 0.13, 0.95, 8, 3), { at: p(0, 0.42, 0), scale: [s, s, s], color: '#4e3b4a', top: '#8a6a68' });
  const crown = (lobes) => foliage(lobes.map(([x, y, z, r, h]) => [...p(x, y, z), r * s, h * s]), hue, { leaf: (detail > 1 ? 0.15 : 0.2) * s, detail });
  if (round) return [trunk, crown([[0, 1.3, 0, 0.56, 0.5], [0.3, 1.2, 0.18, 0.38, 0.34], [-0.32, 1.26, 0.12, 0.37, 0.36], [0.02, 1.2, -0.33, 0.38, 0.35], [0.12, 1.54, 0.05, 0.42, 0.34]])];
  // Tall ones: soft tiers that narrow to a point.
  return [trunk, crown([[0, 0.84, 0, 0.52, 0.32], [0.03, 1.2, 0, 0.42, 0.3], [-0.02, 1.54, 0.01, 0.31, 0.27], [0.01, 1.84, 0, 0.18, 0.24]])];
}

// Tall leaning crystals. These are the one thing that keeps its facets: six uneven faces, a bright
// ground-down edge between each pair, a cut shoulder and a tip that sits slightly off centre.
function crystalParts(at = [0, 0, 0], s = 1, [low, high] = ['#1f8fb8', '#c4f7f2']) {
  return [[0, 0, 0.17, 1.5, 0.05, 0.1], [0.27, 0.06, 0.13, 1.0, 0.1, -0.42], [-0.25, 0.1, 0.12, 0.86, 0.15, 0.45], [0.06, 0.27, 0.1, 0.62, 0.5, -0.1], [-0.08, -0.26, 0.11, 0.78, -0.42, 0.12], [0.36, -0.2, 0.07, 0.46, -0.3, -0.6]].map(([x, z, r, h, rx, rz]) =>
    crystal(r, h, low, high, new THREE.Matrix4().compose(
      new THREE.Vector3(at[0] + x * s, at[1], at[2] + z * s), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, x * 9, rz)), new THREE.Vector3(s, s, s)
    ), x * 13 + z * 29));
}
function crystal(r, h, low, high, place, seed) {
  const position = [], color = [], heart = [], lo = new THREE.Color(low), hi = new THREE.Color(high), c = new THREE.Color(), v = new THREE.Vector3();
  const rand = (i) => hash3(seed, i * 0.37, 1.7);
  // Twelve corners: two per edge, so every edge has its own narrow facet.
  const ring = (y, k, wob = 0) => Array.from({ length: 12 }, (_, i) => {
    const e = i >> 1, a = (e / 6) * TAU + (rand(e) - 0.5) * 0.3 + (i % 2 ? 0.1 : -0.1), q = r * k * (0.92 + 0.16 * rand(e + 10));
    return [Math.cos(a) * q, y + (rand(e + 20) - 0.5) * wob, Math.sin(a) * q];
  });
  const rings = [ring(-0.1, 0.74), ring(h * 0.3, 0.88), ring(h * 0.62, 1, h * 0.09), ring(h * 0.8, 0.62, h * 0.05)];
  const tip = [(rand(30) - 0.5) * r * 0.5, h, (rand(31) - 0.5) * r * 0.5];
  const tri = (pts, light) => {
    for (const q of pts) {
      v.set(...q).applyMatrix4(place).toArray(position, position.length); heart.push(q[1] / h);
      c.lerpColors(lo, hi, Math.min(1, Math.max(0, q[1] / h)) ** 1.25).multiplyScalar(light).toArray(color, color.length);
    }
  };
  for (let i = 0; i < 12; i++) {
    const n = (i + 1) % 12, edge = i % 2 === 0;
    for (let k = 0; k < 3; k++) {
      const light = edge ? 1.45 : (k === 2 ? 1.1 : 0.62 + 0.1 * k) + 0.3 * rand(i + k * 12 + 40);
      tri([rings[k][i], rings[k + 1][i], rings[k + 1][n]], light); tri([rings[k][i], rings[k + 1][n], rings[k][n]], light);
    }
    tri([rings[3][i], tip, rings[3][n]], edge ? 1.5 : 0.92 + 0.36 * rand(i + 80));
  }
  return { position, color, heart };
}
const TURF = ['#3a7a58', '#94c073'];
const ROSE_CRYSTAL = ['#97318f', '#ffc0e8'];

function mushroomGeometry() {
  const parts = [
    part(new THREE.CylinderGeometry(0.07, 0.1, 0.34, 7), { at: [0, 0.17, 0], color: '#d8c6ae', top: '#f0e2c8' }),
    part(new THREE.SphereGeometry(0.24, 9, 4, 0, TAU, 0, Math.PI / 2), {
      at: [0, 0.3, 0], scale: [1, 0.85, 1], color: '#a94f4c', top: '#d77a62',
    }),
    part(new THREE.CircleGeometry(0.235, 9), { at: [0, 0.301, 0], rot: [Math.PI / 2, 0, 0], color: '#cdb79c' }),
  ];
  for (let i = 0; i < 5; i++) {
    const a = i * 1.257 + 0.3, tilt = i === 0 ? 0.05 : 0.8;
    parts.push(
      part(new THREE.IcosahedronGeometry(0.036, 0), {
        at: [Math.cos(a) * Math.sin(tilt) * 0.24, 0.3 + Math.cos(tilt) * 0.204, Math.sin(a) * Math.sin(tilt) * 0.24],
        color: '#f6e8d2',
      })
    );
  }
  return bake(parts);
}

function lanternGeometry() {
  return bake([
    part(new THREE.CylinderGeometry(0.15, 0.19, 0.12, 6), { at: [0, 0.06, 0], color: '#83777a', top: '#a0939a' }),
    part(new THREE.CylinderGeometry(0.05, 0.065, 0.5, 6), { at: [0, 0.35, 0], color: '#6d5a5c', top: '#86706c' }),
    part(new THREE.CylinderGeometry(0.15, 0.1, 0.07, 6), { at: [0, 0.62, 0], color: '#6d5a5c' }),
    part(new THREE.ConeGeometry(0.22, 0.17, 6), { at: [0, 0.98, 0], color: '#5a4a57', top: '#7d6673' }),
    part(new THREE.IcosahedronGeometry(0.035, 0), { at: [0, 1.08, 0], color: '#a88b72' }),
  ]);
}

function bushGeometry(hue) {
  return bake([foliage([[0, 0.17, 0, 0.36, 0.28], [0.3, 0.1, 0.08, 0.24, 0.19], [-0.27, 0.09, 0.12, 0.22, 0.17]], hue, { leaf: 0.12, detail: 1 })]);
}

function tuftGeometry() {
  const parts = [];
  for (let i = 0; i < 5; i++) {
    const a = i * 1.257, lean = i === 0 ? 0 : 0.42, h = i === 0 ? 0.13 : 0.1;
    parts.push(
      part(new THREE.ConeGeometry(0.017, h, 3), {
        at: [Math.cos(a) * lean * 0.09, h * 0.46, Math.sin(a) * lean * 0.09],
        rot: [Math.sin(a) * lean, 0, -Math.cos(a) * lean],
        color: '#3f7f68', top: '#b9d477',
      })
    );
  }
  return bake(parts);
}

function flowerGeometry() {
  const parts = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU;
    parts.push(
      part(new THREE.CircleGeometry(0.034, 6), {
        at: [Math.cos(a) * 0.043, 0.1, Math.sin(a) * 0.043], rot: [-Math.PI / 2, 0, 0], color: '#ffffff',
      })
    );
  }
  parts.push(part(new THREE.IcosahedronGeometry(0.026, 0), { at: [0, 0.103, 0], color: '#e0a94e' }));
  return bake(parts);
}

function isletGeometry(rng) {
  const edge = (a) => 2.3 + 0.18 * Math.sin(a * 3 + 0.5) + 0.12 * Math.sin(a * 4 + 2);
  const body = lathe(
    [
      { r: 0, y: 0.12 },
      { r: 1.2, y: 0.08, c: '#86b878' },
      { e: 0, y: 0, c: '#5fa07c' },
      { e: 0.04, y: -0.3, jy: 0.1, c: '#4a8272' },
      { e: -0.3, y: -0.4, c: '#5a5c78' },
      { r: 1.8, y: -1.1, j: 0.15, c: '#7d7e9a' },
      { r: 1.3, y: -1.25, j: 0.12, c: '#6d6c8c' },
      { r: 0.95, y: -2.1, j: 0.15, c: '#5c5a80' },
      { r: 0.1, y: -3.4, j: 0.05, c: '#494872' },
    ],
    14, rng, { edge, tint: 0.06 }
  );
  return bake([
    body,
    ...Array.from({ length: 30 }, (_, i) => { const a = i * 0.20944, r = 0.33 + 0.08 * Math.sin(i * 4); return foliage([[Math.cos(a) * edge(a) * 0.95, -0.16, Math.sin(a) * edge(a) * 0.95, r, r * 0.6]], TURF, { leaf: 0.18, detail: 1 }); }),
    ...treeParts(true, LEAF.leaf, [-0.7, 0.05, 0.3], 1.25, 1),
    ...treeParts(false, LEAF.teal, [0.75, 0.05, -0.5], 1.05, 1),
  ]);
}

const isletCrystals = () => bake(crystalParts([0.55, 0.05, 1.1], 0.6), true);

// A cluster of leaning rock spires for the stony half.
function spireGeometry() {
  const rock = (at, r, h, lean, turn) => part(new THREE.CylinderGeometry(r * 0.28, r, h, 12, 5), {
    at: [at[0], h * 0.46, at[1]], rot: [lean, turn, lean * 0.7], color: '#5f6580', top: '#b4b9c4', rough: 0.14,
  });
  return bake([
    rock([0, 0], 0.4, 1.7, 0.07, 0.3), rock([0.42, 0.12], 0.3, 1.05, -0.12, 1.1), rock([-0.36, 0.16], 0.26, 0.72, 0.16, 2),
  ]);
}

// Chipped rock: flat faces and hard corners rather than pebbles.
const chipped = (r, at, scale, [color, top]) => part(new THREE.IcosahedronGeometry(r, 1), { at, scale, color, top, rough: 0.34, jitter: 0.07 });
function boulderGeometry() {
  return bake([
    chipped(0.42, [0, 0.2, 0], [1.15, 0.9, 1], ['#5f6580', '#b9bdc4']),
    chipped(0.16, [0.72, 0.06, 0.1], [1, 0.8, 1.1], ['#666c86', '#b0b5be']),
  ], true);
}

// A floating mountain with a real hollow in it. The mouth faces +z.
function caveGeometry() {
  const list = [], add = (color, pts, radii, opts) => stroke(list, color, pts, radii, opts);
  const rock = '#6c7090', dark = '#4d4c70', pale = '#a9adc2', turf = '#5fa07c';
  add([dark, '#494872'], [[0, -1.5, -0.2], [0, -2.9, -0.2], [0, -4.9, -0.1]], [1.95, 1.2, 0.2], { k: 0.7 });
  add(turf, [[-0.5, 0, 0.1], [0.5, 0, 0.1]], 2.6, { s: [1, 5, 1], k: 0.3 });
  add([rock, rock, pale], [[-0.3, 0.7, -0.7], [-0.4, 2.2, -0.9], [-0.55, 3.9, -1.0]], [1.75, 1.1, 0.25], { k: 0.4 });
  add([rock, pale], [[1.35, 0.4, -0.8], [1.7, 2.3, -1.0]], [1.15, 0.25], { k: 0.4 });
  add([rock, pale], [[-1.8, 0.3, -0.5], [-2.1, 1.5, -0.6]], [0.85, 0.25], { k: 0.4 });
  add(turf, [[-0.1, 2.3, 0.35], [0.5, 2.2, 0.2]], 0.35, { paint: true, k: 0.4 });
  add(['#2f5f78', '#1c3350', '#12182e'], [[-0.2, 0.85, 1.7], [-0.25, 0.9, 0.3], [-0.3, 1.0, -0.7]], [0.95, 0.72, 0.4], { cut: true });
  const g = sculpt(list, { cell: 0.2, rough: 0.09 }).toNonIndexed();
  return bake([
    { position: g.attributes.position.array, color: g.attributes.color.array },
    ...treeParts(false, LEAF.teal, [2.1, 0.35, 0.9], 1.0),
    ...treeParts(true, LEAF.leaf, [-2.2, 0.35, 0.7], 0.85),
    ...Array.from({ length: 38 }, (_, i) => { const a = i * 0.16535, r = 0.32 + 0.07 * Math.sin(i * 5); return foliage([[Math.cos(a) * 2.72, -0.06, 0.1 + Math.sin(a) * 2.42, r, r * 0.62]], TURF, { leaf: 0.15, detail: 1 }); }),
    part(new THREE.IcosahedronGeometry(0.26, 0), { at: [1.85, 0.4, 1.75], color: '#666c86', top: '#b0b5be', rough: 0.2 }),
  ]);
}

function cloudGeometry(rng, puffs) {
  const position = [], normal = [];
  for (let i = 0; i < puffs; i++) {
    const f = puffs === 1 ? 0.5 : i / (puffs - 1);
    const mid = 1 - Math.abs(f - 0.5) * 2;
    const r = 0.45 + mid * 0.45 + rng() * 0.18;
    const g = new THREE.IcosahedronGeometry(r, 2);
    g.scale(1.15, 0.8, 1);
    g.translate((f - 0.5) * 3.7, mid * 0.2 + rng() * 0.12, (rng() - 0.5) * 1.1);
    const p = g.attributes.position.array, n = g.attributes.normal.array;
    for (let k = 0; k < p.length; k++) { position.push(p[k]); normal.push(n[k]); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  return g;
}

// ---------------------------------------------------------------- arena

export function createArena(scene) {
  const rng = seeded(20417);
  const between = (a, b) => a + rng() * (b - a);
  const group = new THREE.Group();
  group.name = 'arena';
  scene.add(group);

  const uTime = { value: 0 }, uFlash = { value: 0 }, uSea = { value: 0 };
  const ringUniforms = { uTime, uRadius: { value: 9 }, uDanger: { value: 0 } };

  // Sky and haze. Fog starts beyond the island, so it only softens the far islets.
  scene.background = new THREE.Color(LOOK.fog);
  scene.fog = new THREE.Fog(LOOK.fog, 34, 105);
  const sky = makeSky({ uTime, uFlash, uSea });
  group.add(sky);

  // Lights.
  const hemi = new THREE.HemisphereLight(...LOOK.hemi);
  const sun = new THREE.DirectionalLight(...LOOK.sun);
  sun.position.copy(SUN_DIR).multiplyScalar(26);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const cam = sun.shadow.camera;
  cam.left = cam.bottom = -12;
  cam.right = cam.top = 12;
  cam.near = 8;
  cam.far = 44;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  sun.shadow.radius = 3;
  group.add(hemi, sun, sun.target);

  // Matte vertex-coloured material; `sway` bends with height, `bob` floats up and down, `glow` lights crystals softly from inside.
  const matte = (sway = 0, bob = 0, glow = null) => {
    const m = new THREE.MeshLambertMaterial({ vertexColors: true });
    if (sway || bob || glow) {
      const uSway = { value: sway }, uBob = { value: bob }, uGlow = { value: new THREE.Color(glow ?? '#000000').multiplyScalar(LOOK.glow) };
      m.customProgramCacheKey = () => (glow ? 'gem' : 'life');
      m.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, { uTime, uSway, uBob, uGlow });
        shader.vertexShader = 'uniform float uTime, uSway, uBob;\n' + (glow ? 'attribute float heart;\nvarying float vHeart, vBeat;\n' : '') + shader.vertexShader.replace(
          '#include <begin_vertex>',
          /* glsl */ `#include <begin_vertex>
          #ifdef USE_INSTANCING
            float lifePhase = instanceMatrix[3].x * 0.7 + instanceMatrix[3].z * 0.9;
            float lifeBend = uSway * position.y * position.y;
            transformed.x += sin(uTime * 1.2 + lifePhase) * lifeBend;
            transformed.z += cos(uTime * 0.9 + lifePhase) * lifeBend * 0.7;
            transformed.y += sin(uTime * 0.45 + lifePhase) * uBob;
            ${glow ? 'vHeart = heart; vBeat = lifePhase;' : ''}
          #endif`
        );
        if (glow) shader.fragmentShader = 'uniform vec3 uGlow;\nuniform float uTime;\nvarying float vHeart, vBeat;\n' + shader.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          /* glsl */ `#include <emissivemap_fragment>
          // Brightest low in the heart of each crystal and on the faces turned to the viewer, fading to a clear tip.
          float facing = abs(dot(normalize(normal), normalize(vViewPosition)));
          float deep = (vHeart - 0.3) / 0.34;
          totalEmissiveRadiance += uGlow * (0.12 + exp(-deep * deep) * (0.25 + 0.75 * facing * facing)) * (0.9 + 0.1 * sin(uTime * 0.8 + vBeat * 3.0));`
        );
      };
    }
    return m;
  };
  const still = matte();

  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  const scatter = (geo, mat, items, { cast = false, receive = false, parent = group } = {}) => {
    const mesh = new THREE.InstancedMesh(geo, mat, items.length);
    items.forEach((it, i) => {
      dummy.position.set(it.x, it.y ?? 0, it.z);
      dummy.rotation.set(0, it.ry ?? 0, 0);
      const s = it.s ?? 1;
      dummy.scale.set(s, s * (it.sy ?? 1), s * (it.sz ?? 1));
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (it.color) mesh.setColorAt(i, tint.set(it.color));
    });
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    mesh.computeBoundingSphere();
    parent.add(mesh);
    return mesh;
  };
  const polar = (a, r, rest) => ({ x: Math.cos(a) * r, z: Math.sin(a) * r, ry: rng() * TAU, ...rest });

  // Island: painted ground on top, layered rock below, and a soft mossy fringe where the two meet.
  const grass = new THREE.Mesh(bake([lathe(
    [{ r: 0, y: 0 }, { r: 3, y: 0, c: '#ffffff' }, { r: 6, y: 0 }, { r: 9, y: 0 }, { e: -0.3, y: 0 }, { e: 0.02, y: -0.1 }, { e: 0.08, y: -0.3 }, { e: -0.3, y: -0.6 }],
    72, rng
  )]), makeGround());
  const rock = new THREE.Mesh(bake([lathe(
    [
      { e: -0.22, y: -0.35 },
      { e: -0.25, y: -1.5, j: 0.18, jy: 0.12, c: '#7c7f9c' },
      { r: 9.2, y: -1.7, j: 0.25, c: '#62627f' },
      { r: 8.7, y: -3.1, j: 0.35, jy: 0.18, c: '#7a7b9a' },
      { r: 7.3, y: -3.4, j: 0.3, c: '#5c5a7c' },
      { r: 6.5, y: -4.9, j: 0.4, jy: 0.25, c: '#67658a' },
      { r: 4.8, y: -5.3, j: 0.3, c: '#4f4c72' },
      { r: 3.9, y: -7.0, j: 0.4, jy: 0.3, c: '#57547c' },
      { r: 2.2, y: -7.6, j: 0.3, c: '#454268' },
      { r: 1.4, y: -9.2, j: 0.3, jy: 0.3, c: '#4a4770' },
      { r: 0.1, y: -10.8, c: '#3d3a60' },
    ],
    40, rng, { tint: 0.07 }
  )]), still);
  grass.receiveShadow = rock.receiveShadow = true;
  group.add(grass, rock);

  // Props around the rim, all outside radius 9. Each has its own stretch of edge, so nothing grows into its neighbour.
  // [what, colour, angle, size]
  const RIM = [
    ['bush', 'moss', 0.06, 0.85], ['bush', 'gold', 0.19, 0.75], ['round', 'leaf', 0.34, 1], ['tall', 'teal', 0.5, 0.95], ['mushroom', '', 0.6, 1], ['bush', 'moss', 0.71, 0.8], ['mushroom', '', 0.82, 0.75],
    ['tall', 'teal', 0.93, 0.92], ['lantern', '', 1.04, 0.95], ['bush', 'rose', 1.15, 0.75], ['round', 'gold', 1.29, 0.95], ['bush', 'moss', 1.43, 0.85], ['stones', '', 1.55, 1], ['crystal', 'rose', 1.66, 0.7],
    ['boulder', '', 1.79, 0.9], ['spire', '', 1.95, 1], ['crystal', 'blue', 2.12, 0.95], ['bush', 'rose', 2.25, 0.7], ['boulder', '', 2.38, 0.75], ['stones', '', 2.5, 0.85], ['spire', '', 2.64, 0.8], ['crystal', 'rose', 2.79, 0.6],
    ['tall', 'teal', 2.93, 0.9], ['crystal', 'blue', 3.07, 0.8], ['lantern', '', 3.17, 0.95], ['bush', 'gold', 3.28, 0.75], ['spire', '', 3.44, 1.05], ['crystal', 'rose', 3.6, 0.75], ['boulder', '', 3.73, 0.95], ['stones', '', 3.85, 1],
    ['crystal', 'blue', 3.97, 1], ['spire', '', 4.13, 0.85], ['boulder', '', 4.27, 0.7], ['crystal', 'rose', 4.38, 0.6], ['stones', '', 4.49, 0.8], ['bush', 'rose', 4.6, 0.8], ['mushroom', '', 4.71, 1.05], ['bush', 'moss', 4.81, 0.8],
    ['round', 'rose', 4.95, 1], ['tall', 'teal', 5.11, 0.9], ['lantern', '', 5.21, 0.95], ['bush', 'gold', 5.31, 0.7], ['round', 'leaf', 5.45, 0.9], ['tall', 'teal', 5.6, 0.95], ['mushroom', '', 5.7, 0.9], ['bush', 'moss', 5.8, 0.8],
    ['tall', 'plum', 5.91, 0.85], ['round', 'leaf', 6.06, 0.92], ['mushroom', '', 6.18, 0.8],
  ];
  // How far from the middle each kind stands, and how much floor it covers.
  const STAND = { bush: [9.92, 0.52], round: [9.98, 0.17], tall: [9.98, 0.17], mushroom: [9.85, 0.24], lantern: [9.8, 0.22], crystal: [9.92, 0.5], boulder: [10, 0.75], spire: [9.92, 0.75], stones: [9.92, 0.42] };
  const placed = [];
  const clear = (x, z, r) => placed.every((p) => Math.hypot(p.x - x, p.z - z) > p.r + r);
  const rim = (what, hue = '') => RIM.filter((p) => p[0] === what && p[1] === hue).map(([, , a, s]) => {
    // Boulders point their small companion inwards, spires stand side by side along the edge.
    const at = polar(a, STAND[what][0], { s }), ry = what === 'boulder' ? Math.PI - a : what === 'spire' ? -Math.PI / 2 - a : at.ry;
    placed.push({ x: at.x, z: at.z, r: STAND[what][1] * s });
    return { ...at, ry, a };
  });
  const shadowed = { cast: true, receive: true };
  for (const [what, hue] of [['round', 'leaf'], ['round', 'rose'], ['round', 'gold'], ['tall', 'teal'], ['tall', 'plum']]) scatter(bake(treeParts(what === 'round', LEAF[hue])), matte(0.012), rim(what, hue), shadowed);
  for (const hue of ['moss', 'gold', 'rose']) scatter(bushGeometry(LEAF[hue]), matte(0.05), rim('bush', hue), shadowed);
  scatter(spireGeometry(), still, rim('spire'), shadowed);
  scatter(boulderGeometry(), still, rim('boulder'), shadowed);
  scatter(mushroomGeometry(), still, rim('mushroom'), shadowed);
  const BLUE = '#2f9fd0', ROSE = '#c04fae';
  const crystalMat = matte(0, 0, BLUE), roseMat = matte(0, 0, ROSE);
  const crystals = bake(crystalParts(), true), roses = bake(crystalParts([0, 0, 0], 1, ROSE_CRYSTAL), true);
  const blueRim = rim('crystal', 'blue'), roseRim = rim('crystal', 'rose'), lanterns = rim('lantern');
  scatter(crystals, crystalMat, blueRim, shadowed);
  scatter(roses, roseMat, roseRim, shadowed);
  scatter(lanternGeometry(), still, lanterns, shadowed);
  const glass = new THREE.CylinderGeometry(0.115, 0.09, 0.26, 12).translate(0, 0.78, 0), glowMat = makeLampGlass(uTime);
  scatter(glass, glowMat, lanterns);
  const halos = [];
  const shine = (list, color, up, size, power, pool) => list.forEach(({ x, y = 0, z, s, beat, bob }) => {
    halos.push({ x, y: y + up * s, z, size: size * s, color, power, beat, bob });
    if (pool) halos.push({ x, y: 0.03, z, size: pool * s, color, power: power * 0.8, flat: true });
  });
  shine(lanterns, '#ffe6bd', 0.78, 0.75, 0.33, 1.7);
  shine(blueRim, '#4fc0ee', 0.55, 1.05, 0.26, 1.3);
  shine(roseRim, '#e070cc', 0.55, 1.05, 0.26, 1.3);

  // Small ground bits. Inside radius 9 everything stays under 0.15 high.
  const stones = [];
  const stoneColors = ['#a3abb5', '#8d94a4', '#b9bcbd', '#8a86a6'];
  const stoneColor = () => stoneColors[(rng() * stoneColors.length) | 0];
  // A few loose groups right out by the edge.
  for (const { a, s } of rim('stones')) {
    for (const [da, r, size] of [[0, 9.95, 0.21], [0.032, 9.7, 0.11], [-0.03, 10.12, 0.09]]) stones.push(polar(a + da * s, r, { s: size * s, sy: 0.7, sz: between(0.8, 1), color: stoneColor() }));
  }
  // Most loose stones, and all the flat slabs, lie on the rocky half.
  for (let i = 0; i < 110; i++) {
    const slab = i % 6 === 0, p = polar(rng() * TAU, 1.6 + 7.2 * Math.sqrt(rng())), s = slab ? between(0.22, 0.42) : between(0.04, 0.11);
    if (rng() > 0.1 + 0.9 * rocky(p.x, p.z) || (slab && rocky(p.x, p.z) < 0.9) || !clear(p.x, p.z, s * 1.2)) continue;
    placed.push({ x: p.x, z: p.z, r: s * 1.2 });
    stones.push({ ...p, s, sy: slab ? 0.16 : 0.6, sz: between(0.7, 1), color: stoneColor() });
  }
  scatter(bake([chipped(1, [0, 0, 0], [1, 1, 1], ['#d8d8d8', '#ffffff'])], true), still, stones, shadowed);

  // The mossy hem ducks below the ground wherever something is planted.
  const fringe = [], greens = ['#6fb489', '#9cc777', '#4f9c8c', '#c9cf74', '#e39ab4'], greys = ['#9fb4b8', '#7fb3a8', '#b7b9cc', '#d9b98a', '#a99fce'];
  for (let i = 0; i < 150; i++) {
    const a = (i / 150) * TAU + between(-0.02, 0.02), r = edgeRadius(a) + between(-0.22, 0.1), x = Math.cos(a) * r, z = Math.sin(a) * r;
    const list = rng() < rocky(x, z) ? greys : greens;
    const s = between(0.55, 1.1), y = between(-0.34, -0.12);
    fringe.push({ x, z, y: clear(x, z, 0.6 * s) ? y : -0.42 * s - 0.04, ry: rng() * TAU, s, color: list[(rng() * list.length) | 0] });
  }
  scatter(bake([foliage([[0, 0, 0, 0.4, 0.3], [0.36, -0.08, 0.05, 0.27, 0.2]], ['#8f97a8', '#ffffff'], { leaf: 0.17, detail: 1 })]), matte(0.03), fringe, { receive: true });

  const tufts = [];
  for (let i = 0; i < 520; i++) {
    const inside = i < 300;
    // Square root spread leans outwards, which leaves the middle calm.
    const r = inside ? 2 + 6.8 * Math.sqrt(rng()) : between(9.35, 10.3);
    const p = polar(rng() * TAU, r, { s: inside ? between(0.65, 1.2) : between(1, 2.3) });
    if (rng() < 0.05 + rocky(p.x, p.z) || !clear(p.x, p.z, 0.07 * p.s)) continue;
    placed.push({ x: p.x, z: p.z, r: 0.07 * p.s });
    tufts.push(p);
  }
  scatter(tuftGeometry(), matte(1.6), tufts, { receive: true });

  const flowers = [], sow = seeded(5), spread = (a, b) => a + sow() * (b - a);
  const petals = ['#fff3dc', '#ff9fb6', '#ffd75e', '#b9a5ff', '#ffb27a'];
  for (let i = 0; i < 64; i++) {
    const inside = i < 38;
    const a = sow() * TAU, r0 = inside ? spread(4.6, 8.4) : spread(9.5, 10.1);
    const color = petals[i % petals.length];
    for (let k = 0; k < 5; k++) {
      const x = Math.cos(a) * r0 + spread(-0.36, 0.36), z = Math.sin(a) * r0 + spread(-0.36, 0.36);
      const r = Math.hypot(x, z);
      if (rocky(x, z) > 0.3 || (!inside && (r < 9.35 || r > 10.2))) continue;
      const s = inside ? spread(0.8, 1.1) : spread(1.1, 1.9);
      if (!clear(x, z, 0.08 * s)) continue;
      placed.push({ x, z, r: 0.08 * s });
      flowers.push({ x, z, ry: sow() * TAU, s, color });
    }
  }
  scatter(flowerGeometry(), matte(1.2), flowers, { receive: true });

  // Far islets and clouds: outside the camera's orbit, or well below it.
  const islets = [
    [0.5, 33, -7, 1.3], [1.45, 45, -3, 1.9], [2.3, 30, -10, 0.9], [3.2, 41, -6, 1.6],
    [4.05, 31, -8, 1.1], [4.9, 48, -2, 2.0], [5.7, 36, -9, 1.2],
  ].map(([a, r, y, s]) => polar(a, r, { y, s }));
  scatter(isletGeometry(rng), matte(0, 0.35), islets);
  scatter(isletCrystals(), matte(0, 0.35, BLUE), islets);
  shine(islets.map((i) => ({ x: i.x + (0.55 * Math.cos(i.ry) + 1.1 * Math.sin(i.ry)) * i.s, y: i.y, z: i.z + (1.1 * Math.cos(i.ry) - 0.55 * Math.sin(i.ry)) * i.s, s: i.s * 0.6, beat: i.x * 0.7 + i.z * 0.9, bob: 0.35 * i.s })), '#4fc0ee', 0.55, 1.1, 0.24);

  // One floating mountain has a small cave with a lantern by its mouth. Scenery only.
  const cave = { x: -11.5, y: -1.6, z: -22, ry: 0.42, s: 1.35 };
  scatter(caveGeometry(), still, [cave]);
  // Everything here stands on the mountain's real surface: x, height, z in its own space.
  const near = (x, y, z, s, ry) => { const v = new THREE.Vector3(x, y, z).applyAxisAngle(new THREE.Vector3(0, 1, 0), cave.ry).multiplyScalar(cave.s); return { x: cave.x + v.x, y: cave.y + v.y, z: cave.z + v.z, s: s * cave.s, ry }; };
  const lamp = [near(1.25, 0.32, 1.75, 0.82, 0.4)];
  scatter(lanternGeometry(), still, lamp);
  scatter(glass, glowMat, lamp);
  shine(lamp, '#ffe6bd', 0.78, 0.85, 0.33);
  const caveBlue = [near(-1.35, 0.38, 1.75, 0.75, 0.4), near(2.5, 0.28, -0.05, 0.5, 1), near(-0.8, 2.86, -0.3, 0.5, 3), near(0, 0.2, 0.2, 0.45, 5)];
  const caveRose = [near(0.75, 0.2, 2.2, 0.5, 1), near(-2.1, 0.22, 1.72, 0.4, 4), near(1.2, 1.68, -0.7, 0.5, 2)];
  scatter(crystals, crystalMat, caveBlue);
  scatter(roses, roseMat, caveRose);
  shine(caveBlue, '#4fc0ee', 0.55, 1.05, 0.24);
  shine(caveRose, '#e070cc', 0.55, 1.05, 0.24);
  group.add(makeHalos(halos, uTime));
  const embers = makeDots(36, rng, ringUniforms, '#b8fff2', 0.16, /* glsl */ `
    float life = fract(seed.z + uTime * (0.04 + 0.05 * seed.w));
    p = vec3((seed.x - 0.5) * 7.0, life * 5.0, (seed.y - 0.35) * 5.0);
    fade = 0.9 * smoothstep(0.0, 0.2, life) * (1.0 - smoothstep(0.5, 1.0, life));
  `);
  embers.position.set(cave.x, cave.y, cave.z);
  group.add(embers);

  const cloudMat = makeCloudMaterial(uTime);
  const cloudShapes = [cloudGeometry(rng, 5), cloudGeometry(rng, 7)];
  const lowClouds = new THREE.Group(), farClouds = new THREE.Group();
  group.add(lowClouds, farClouds);
  cloudShapes.forEach((geo, shape) => {
    const low = [], far = [];
    for (let i = 0; i < 9; i++) {
      const a = ((i * 2 + shape + between(-0.3, 0.3)) / 18) * TAU;
      low.push(polar(a, between(13, 20), { y: between(-15, -11.5), s: between(1.5, 2.6), sy: 0.85 }));
      // Far ones pass either underneath the floating islands or well behind them.
      const under = i % 2 === 0;
      far.push(polar(a + 0.2, under ? between(38, 60) : between(68, 82), { y: under ? between(-22, -17.5) : between(-13, -2), s: between(3, 5.5), sy: 0.8 }));
    }
    scatter(geo, cloudMat, low, { parent: lowClouds });
    scatter(geo, cloudMat, far, { parent: farClouds });
  });

  // Mist curling right under the edge of the island.
  const mist = Array.from({ length: 16 }, (_, i) => polar((i / 16) * TAU + between(-0.12, 0.12), between(10.6, 11.8), { y: between(-3.4, -2.2), s: between(0.9, 1.5), sy: 0.7 }));
  scatter(cloudShapes[0], cloudMat, mist, { parent: lowClouds });

  // Slow golden motes drifting around the rim.
  group.add(makeDots(44, rng, ringUniforms, '#fff0c4', 0.085, /* glsl */ `
    float a = seed.x * 6.28318 + uTime * 0.02 * (0.5 + seed.y);
    float r = 7.5 + seed.y * 6.0;
    p = vec3(cos(a) * r, 0.4 + seed.z * 3.2 + sin(uTime * 0.4 + seed.w * 40.0) * 0.35, sin(a) * r);
    p.x += sin(uTime * 0.3 + seed.z * 30.0) * 0.4;
    fade = 0.55 * (0.5 + 0.5 * sin(uTime * 0.8 + seed.w * 50.0));
  `));

  // Fireflies wandering between the trees, blinking slowly. Kept to the rim so they never look like something to pick up.
  group.add(makeDots(46, seeded(11), ringUniforms, '#e6ffb8', 0.13, /* glsl */ `
    float a = seed.x * 6.28318 + sin(uTime * 0.13 + seed.w * 30.0) * 0.12;
    float r = 9.5 + seed.y * 2.2 + sin(uTime * 0.31 + seed.z * 25.0) * 0.3;
    p = vec3(cos(a) * r, 0.35 + seed.z * 2.0 + sin(uTime * 0.7 + seed.x * 40.0) * 0.22, sin(a) * r);
    float blink = 0.5 + 0.5 * sin(uTime * (0.7 + 0.5 * seed.y) + seed.w * 50.0);
    fade = 0.9 * blink * blink;
  `));

  // Danger zone.
  const danger = new THREE.Group();
  const wall = makeDangerWall(ringUniforms);
  danger.add(
    makeDangerFloor(ringUniforms),
    wall,
    makeDots(70, rng, ringUniforms, '#ff9be0', 0.1, /* glsl */ `
      float life = fract(seed.z + uTime * (0.12 + 0.14 * seed.w));
      float a = seed.x * 6.28318 + life * 0.5;
      float r = mix(uRadius + 0.1, 10.2, seed.y);
      p = vec3(cos(a) * r, 0.05 + life * 1.5, sin(a) * r);
      fade = uDanger * 0.8 * smoothstep(0.0, 0.15, life) * (1.0 - smoothstep(0.5, 1.0, life));
    `)
  );
  danger.visible = false;
  group.add(danger);

  function setRing(radius, amount) {
    const d = Math.min(1, Math.max(0, amount));
    danger.visible = d > 0.001;
    ringUniforms.uRadius.value = radius;
    ringUniforms.uDanger.value = d;
    wall.scale.set(radius, 1, radius);
  }

  // Phones: clouds below the island. The sky is then drawn last, so nothing is painted where the island covers it.
  function setSea(on) {
    uSea.value = on ? 1 : 0;
    sky.renderOrder = on ? 1000 : -1000;
  }

  function update(dt, t) {
    uTime.value = t;
    // One gentle double glow in the clouds roughly every eleven seconds.
    const beat = t % 11.3;
    uFlash.value = Math.exp(-(((beat - 6) / 0.16) ** 2)) * 0.7 + Math.exp(-(((beat - 6.6) / 0.35) ** 2));
    hemi.intensity = LOOK.hemi[2] + uFlash.value * 0.15;
    lowClouds.rotation.y = t * 0.008;
    farClouds.rotation.y = t * 0.004;
  }

  return { group, update, setRing, setSea };
}
