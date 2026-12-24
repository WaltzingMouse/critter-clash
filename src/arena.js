// The floating island, sky, lights and shrinking danger ring.
// Fully procedural: vertex colours and small shaders, no textures, no document.
import * as THREE from 'three';
import { sculpt, stroke } from './sculpt.js';

const TAU = Math.PI * 2;
const SUN_DIR = new THREE.Vector3(-0.62, 0.68, 0.42).normalize();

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
  for (const { position: p, color: hue } of parts) {
    position.set(p, o);
    color.set(hue, o);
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
  return g;
}

// ---------------------------------------------------------------- shaders

const SKY_GLSL = /* glsl */ `
  const vec3 SUN = vec3(${SUN_DIR.toArray().map((n) => n.toFixed(5)).join(', ')});
  vec3 skyColor(vec3 d) {
    // A battle sky: heavy slate and violet cloud with one cold bright gap along the horizon.
    float up = max(d.y, 0.0), down = max(-d.y, 0.0);
    vec3 c = mix(${glsl('#93a5bb')}, ${glsl('#5c6a8e')}, smoothstep(0.0, 0.14, up));
    c = mix(c, ${glsl('#383f63')}, smoothstep(0.1, 0.38, up));
    c = mix(c, ${glsl('#1b1d33')}, smoothstep(0.35, 0.95, up));
    // The game camera looks down, so this half is what players mostly see.
    c = mix(c, ${glsl('#5f7092')}, smoothstep(0.02, 0.24, down));
    c = mix(c, ${glsl('#3e4a70')}, smoothstep(0.2, 0.55, down));
    c = mix(c, ${glsl('#2f3558')}, smoothstep(0.5, 0.92, down));
    float side = max(dot(normalize(d.xz + vec2(1e-4)), normalize(SUN.xz)), 0.0);
    c = mix(c, ${glsl('#e6d3b4')}, side * side * side * exp(-abs(d.y) * 5.0) * 0.55);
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
      uniform float uTime, uFlash;
      varying vec3 vDir;
      ${SKY_GLSL}
      ${NOISE_GLSL}
      void main() {
        vec3 d = normalize(vDir);
        vec3 c = skyColor(d);
        // Torn, slowly rolling cloud, painted in broad strokes.
        float up = smoothstep(0.03, 0.2, d.y);
        if (up > 0.0) {
          vec2 q = d.xz / (d.y + 0.22) * 1.5 + vec2(uTime * 0.012, uTime * 0.006);
          q += (vec2(vnoise(q * 0.9 + 3.0), vnoise(q * 0.9 + 17.0)) - 0.5) * 1.6;
          float n = vnoise(q) * 0.5 + vnoise(q * 2.1 + 5.0) * 0.3 + vnoise(q * 4.3 + 11.0) * 0.2;
          c = mix(c, ${glsl('#14162a')}, smoothstep(0.42, 0.72, n) * 0.7 * up);
          c = mix(c, ${glsl('#8d95b8')}, smoothstep(0.5, 0.24, n) * 0.55 * up);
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
        vec3 c = mix(${glsl('#3d4467')}, ${glsl('#a3aecb')}, lit);
        float solid = smoothstep(0.05, 0.95, dot(normalize(vN), v)) * smoothstep(-0.8, 0.1, vUp);
        solid *= 1.0 - 0.7 * smoothstep(32.0, 85.0, dist);
        gl_FragColor = vec4(mix(skyColor(-v), c, 0.85), solid * 0.7);
        #include <colorspace_fragment>
      }`,
  });
}

// The ground is painted rather than tiled: soft washes of colour, grass on one half and worn stone on the other.
function makeGround() {
  const m = new THREE.MeshLambertMaterial();
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = 'varying vec2 vG;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvG = position.xz;');
    shader.fragmentShader = /* glsl */ `
      varying vec2 vG;
      ${NOISE_GLSL}
      float wash(vec2 p) { return vnoise(p) * 0.6 + vnoise(p * 2.3 + 9.0) * 0.28 + vnoise(p * 5.1 + 4.0) * 0.12; }
      float pad(vec2 p, vec2 at, vec2 size, float a) {
        p -= at; p = vec2(cos(a) * p.x - sin(a) * p.y, sin(a) * p.x + cos(a) * p.y) / size;
        return 1.0 - smoothstep(0.86, 1.06, length(p));
      }
      vec3 ground(vec2 p) {
        float r = length(p), a = wash(p * 0.42 + 3.0), b = wash(p * 0.8 + 31.0), e = wash(p * 0.55 + 67.0);
        float stroke = vnoise(vec2(p.x * 1.1 + p.y * 0.6, p.y * 5.5 - p.x * 2.0) + b * 2.0);
        vec3 grass = mix(${glsl('#4a8b6c')}, ${glsl('#7fae66')}, smoothstep(0.25, 0.75, a));
        grass = mix(grass, ${glsl('#d3b95a')}, smoothstep(0.5, 0.8, b) * 0.5);
        grass = mix(grass, ${glsl('#cf7f9b')}, smoothstep(0.52, 0.8, e) * 0.5);
        vec3 stone = mix(${glsl('#7f8a98')}, ${glsl('#b3b7b4')}, smoothstep(0.3, 0.68, b));
        stone = mix(stone, ${glsl('#5fa59a')}, smoothstep(0.5, 0.78, a) * 0.5);
        stone = mix(stone, ${glsl('#d9a765')}, smoothstep(0.52, 0.8, e) * 0.42);
        // Soft, worn cracks between the slabs.
        float crack = abs(vnoise(p * 0.75 + vec2(b, e) * 1.3 + 50.0) - 0.5);
        stone *= 0.76 + 0.24 * smoothstep(0.0, 0.035, crack);
        float half_ = 0.9 - p.x + 0.9 * sin(p.y * 0.75 + 0.6) + 0.35 * sin(p.y * 2.1) + (b - 0.5) * 2.4;
        vec3 c = mix(grass, stone, smoothstep(0.35, 1.45, half_)) * (0.93 + 0.14 * stroke);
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
        return mix(c, ${glsl('#efe6c4')}, chalk * (0.22 + 0.4 * stroke));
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

// ---------------------------------------------------------------- prop shapes

// A soft clump: small overlapping balls gathered around a middle, like a puff of cotton.
function fluff(at, r, [low, high], { n = 9, flat = 0.85, detail = 2 } = {}) {
  const list = [], lo = new THREE.Color(low), hi = new THREE.Color(high);
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n, ring = Math.sqrt(1 - y * y), a = i * 2.39996 + at[0] * 7, size = r * (0.5 + 0.12 * Math.sin(i * 2.7 + at[2] * 5));
    const c = lo.clone().lerp(hi, 0.5 + 0.5 * y);
    list.push(part(new THREE.IcosahedronGeometry(size, detail), {
      at: [at[0] + Math.cos(a) * ring * r * 0.56, at[1] + y * r * 0.56 * flat, at[2] + Math.sin(a) * ring * r * 0.56],
      scale: [1, 0.92, 1], color: c.clone().lerp(lo, 0.45), top: c.clone().lerp(hi, 0.45), jitter: 0.015,
    }));
  }
  return list;
}

const LEAF = {
  rose: ['#a83a6c', '#ffa3b8'], gold: ['#c26a2a', '#ffd76b'], teal: ['#1f6f78', '#7fdcc0'], plum: ['#58388c', '#c79bf0'], moss: ['#3a7a58', '#b6d274'],
};

function treeParts(round, hue, at = [0, 0, 0], s = 1, detail = 2) {
  const p = (x, y, z) => [at[0] + x * s, at[1] + y * s, at[2] + z * s];
  const trunk = part(new THREE.CylinderGeometry(0.06, 0.13, 0.95, 8, 3), { at: p(0, 0.42, 0), scale: [s, s, s], color: '#4e3b4a', top: '#8a6a68' });
  if (round) return [trunk, ...fluff(p(0, 1.22, 0), 0.62 * s, hue, { n: 11, detail }), ...fluff(p(0.3, 1.62, 0.1), 0.34 * s, hue, { n: 6, detail })];
  // Tall ones: puffs stacked to a soft point.
  return [trunk, ...[[0.8, 0.52, 8], [1.2, 0.42, 7], [1.56, 0.31, 6], [1.86, 0.19, 5]].flatMap(([y, r, n]) => fluff(p(Math.sin(y * 9) * 0.04, y, 0), r * s, hue, { n, flat: 0.7, detail }))];
}

// Tall leaning crystals. These are the one thing that keeps its facets.
function crystalParts(at = [0, 0, 0], s = 1, [low, high] = ['#2fa9c9', '#d8fff6']) {
  return [[0, 0, 0.17, 1.5, 0.05, 0.1], [0.27, 0.06, 0.13, 1.0, 0.1, -0.42], [-0.25, 0.1, 0.12, 0.86, 0.15, 0.45], [0.06, 0.27, 0.1, 0.62, 0.5, -0.1], [-0.08, -0.26, 0.11, 0.78, -0.42, 0.12], [0.36, -0.2, 0.07, 0.46, -0.3, -0.6]].map(([x, z, r, h, rx, rz]) =>
    part(new THREE.LatheGeometry([[0, -0.1], [r * 0.72, -0.1], [r, h * 0.62], [0, h]].map(([a, b]) => new THREE.Vector2(a, b)), 6), {
      at: [at[0] + x * s, at[1], at[2] + z * s], rot: [rx, x * 9, rz], scale: [s, s, s], color: low, top: high, jitter: 0.06,
    }));
}
const ROSE_CRYSTAL = ['#a8409c', '#ffd0ee'];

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
  return bake([...fluff([0, 0.2, 0], 0.34, hue, { n: 8, detail: 1 }), ...fluff([0.3, 0.12, 0.08], 0.22, hue, { n: 5, detail: 1 }), ...fluff([-0.27, 0.11, 0.12], 0.19, hue, { n: 4, detail: 1 })]);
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
    ...Array.from({ length: 16 }, (_, i) => fluff([Math.cos(i * 0.393) * edge(i * 0.393) * 0.97, -0.12, Math.sin(i * 0.393) * edge(i * 0.393) * 0.97], 0.42 + 0.12 * Math.sin(i * 4), LEAF.moss, { n: 4, detail: 1 })).flat(),
    ...treeParts(true, LEAF.rose, [-0.7, 0.05, 0.3], 1.25, 1),
    ...treeParts(false, LEAF.teal, [0.75, 0.05, -0.5], 1.05, 1),
  ]);
}

// A cluster of leaning rock spires for the stony half.
function spireGeometry() {
  const rock = (at, r, h, lean, turn) => part(new THREE.CylinderGeometry(r * 0.28, r, h, 12, 5), {
    at: [at[0], h * 0.46, at[1]], rot: [lean, turn, lean * 0.7], color: '#5f6580', top: '#b4b9c4', rough: 0.14,
  });
  return bake([
    rock([0, 0], 0.4, 1.7, 0.07, 0.3), rock([0.42, 0.12], 0.3, 1.05, -0.12, 1.1), rock([-0.36, 0.16], 0.26, 0.72, 0.16, 2),
    part(new THREE.IcosahedronGeometry(0.2, 0), { at: [0.12, 0.1, 0.46], color: '#666c86', top: '#b0b5be', rough: 0.2 }),
  ]);
}

function boulderGeometry() {
  return bake([
    part(new THREE.IcosahedronGeometry(0.42, 3), { at: [0, 0.22, 0], scale: [1.15, 0.85, 1], color: '#5f6580', top: '#b9bdc4', rough: 0.12 }),
    part(new THREE.IcosahedronGeometry(0.24, 3), { at: [0.48, 0.12, 0.14], color: '#666c86', top: '#b0b5be', rough: 0.12 }),
  ]);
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
    ...treeParts(false, LEAF.plum, [2.1, 0.35, 0.9], 1.0),
    ...treeParts(true, LEAF.gold, [-2.2, 0.35, 0.7], 0.85),
    ...Array.from({ length: 18 }, (_, i) => fluff([Math.cos(i * 0.349) * 2.75, 0.02, 0.1 + Math.sin(i * 0.349) * 2.45], 0.4 + 0.1 * Math.sin(i * 5), LEAF.moss, { n: 4, detail: 1 })).flat(),
    part(new THREE.IcosahedronGeometry(0.26, 0), { at: [0.95, 0.5, 1.7], color: '#666c86', top: '#b0b5be', rough: 0.2 }),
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

  const uTime = { value: 0 }, uFlash = { value: 0 };
  const ringUniforms = { uTime, uRadius: { value: 9 }, uDanger: { value: 0 } };

  // Sky and haze. Fog starts beyond the island, so it only softens the far islets.
  scene.background = new THREE.Color('#5f7092');
  scene.fog = new THREE.Fog('#5f7092', 34, 105);
  group.add(makeSky({ uTime, uFlash }));

  // Lights.
  const hemi = new THREE.HemisphereLight('#c4d2f2', '#6d6480', 1.5);
  const sun = new THREE.DirectionalLight('#ffe6c4', 2.9);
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

  // Matte vertex-coloured material; `sway` bends with height, `bob` floats up and down.
  const matte = (sway = 0, bob = 0) => {
    const m = new THREE.MeshLambertMaterial({ vertexColors: true });
    if (sway || bob) {
      const uSway = { value: sway }, uBob = { value: bob };
      m.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = uTime;
        shader.uniforms.uSway = uSway;
        shader.uniforms.uBob = uBob;
        shader.vertexShader = 'uniform float uTime, uSway, uBob;\n' + shader.vertexShader.replace(
          '#include <begin_vertex>',
          /* glsl */ `#include <begin_vertex>
          #ifdef USE_INSTANCING
            float lifePhase = instanceMatrix[3].x * 0.7 + instanceMatrix[3].z * 0.9;
            float lifeBend = uSway * position.y * position.y;
            transformed.x += sin(uTime * 1.2 + lifePhase) * lifeBend;
            transformed.z += cos(uTime * 0.9 + lifePhase) * lifeBend * 0.7;
            transformed.y += sin(uTime * 0.45 + lifePhase) * uBob;
          #endif`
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

  const fringe = [], greens = ['#6fb489', '#9cc777', '#4f9c8c', '#c9cf74', '#e39ab4'], greys = ['#9fb4b8', '#7fb3a8', '#b7b9cc', '#d9b98a', '#a99fce'];
  for (let i = 0; i < 150; i++) {
    const a = (i / 150) * TAU + between(-0.02, 0.02), r = edgeRadius(a) + between(-0.22, 0.1), x = Math.cos(a) * r, z = Math.sin(a) * r;
    const list = rng() < rocky(x, z) ? greys : greens;
    fringe.push({ x, z, y: between(-0.34, -0.12), ry: rng() * TAU, s: between(0.55, 1.1), color: list[(rng() * list.length) | 0] });
  }
  scatter(bake([...fluff([0, 0, 0], 0.42, ['#8f97a8', '#ffffff'], { n: 5, detail: 1 }), ...fluff([0.36, -0.08, 0.05], 0.26, ['#8f97a8', '#ffffff'], { n: 3, detail: 1 })]), matte(0.03), fringe, { receive: true });

  // Tall props, all outside radius 9.3 and none taller than about 2.
  const shadowed = { cast: true, receive: true };
  const prop = (list, r0, r1, s0, s1) => list.map((a) => polar(a, between(r0, r1), { s: between(s0, s1) }));
  const grove = (round, hue, spots, s0, s1) => scatter(bake(treeParts(round, LEAF[hue])), matte(0.012), prop(spots, 9.95, 10.02, s0, s1), shadowed);
  grove(true, 'rose', [0.35, 5.0, 6.1], 0.9, 1.05);
  grove(true, 'gold', [1.3, 5.45], 0.88, 1.0);
  grove(false, 'teal', [0.52, 2.95, 5.62], 0.85, 1.0);
  grove(false, 'plum', [0.98, 5.17, 5.93], 0.82, 1.0);
  scatter(spireGeometry(), still, prop([1.85, 2.75, 3.4, 4.2], 9.85, 10.0, 0.75, 1.1), shadowed);
  scatter(boulderGeometry(), still, prop([1.68, 2.05, 2.55, 3.1, 3.72, 4.08, 4.36, 4.72], 9.75, 10.0, 0.6, 1.05), shadowed);
  scatter(bushGeometry(LEAF.moss), matte(0.05), prop([0.1, 0.75, 1.42, 4.9, 5.8], 9.85, 9.98, 0.75, 1.05), shadowed);
  scatter(bushGeometry(LEAF.gold), matte(0.05), prop([0.2, 3.25, 5.3], 9.85, 9.98, 0.7, 0.95), shadowed);
  scatter(bushGeometry(LEAF.rose), matte(0.05), prop([1.15, 2.32, 4.62], 9.85, 9.98, 0.65, 0.9), shadowed);
  scatter(mushroomGeometry(), still, prop([0.62, 0.92, 1.0, 1.48, 4.82, 5.07, 5.52, 6.0, 6.2], 9.68, 10.0, 0.6, 1.15), shadowed);
  const crystalMat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#5fb4c8', emissiveIntensity: 0.32 });
  const roseMat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#c0569c', emissiveIntensity: 0.32 });
  const crystals = bake(crystalParts(), true), roses = bake(crystalParts([0, 0, 0], 1, ROSE_CRYSTAL), true);
  scatter(crystals, crystalMat, prop([2.2, 3.08, 3.95, 4.5], 9.85, 10.0, 0.75, 1.05), shadowed);
  scatter(roses, roseMat, prop([1.7, 3.62, 4.34], 9.85, 10.0, 0.55, 0.8), shadowed);
  const lanterns = [1.17, 2.4, 3.6, 5.05, 6.18].map((a) => polar(a, 9.75, { s: 0.95 }));
  scatter(lanternGeometry(), still, lanterns, shadowed);
  const glowBase = new THREE.Color('#ffc36b');
  const glowMat = new THREE.MeshBasicMaterial({ color: glowBase });
  scatter(new THREE.CylinderGeometry(0.115, 0.09, 0.26, 6).translate(0, 0.78, 0), glowMat, lanterns);

  // Small ground bits. Inside radius 9 everything stays under 0.15 high.
  const stones = [];
  const stoneColors = ['#a3abb5', '#8d94a4', '#b9bcbd', '#8a86a6'];
  const stoneColor = () => stoneColors[(rng() * stoneColors.length) | 0];
  for (let i = 0; i < 54; i++) {
    stones.push(polar((i / 54) * TAU + between(-0.02, 0.02), between(9.08, 9.16), {
      s: between(0.13, 0.2), sy: 0.42, sz: between(0.75, 1), color: stoneColor(),
    }));
  }
  // Most loose stones, and all the flat slabs, lie on the rocky half.
  for (let i = 0; i < 150; i++) {
    const inside = i < 110, slab = i % 6 === 0;
    const p = polar(rng() * TAU, inside ? 1.6 + 7.2 * Math.sqrt(rng()) : between(9.4, 10.2));
    if (rng() > 0.1 + 0.9 * rocky(p.x, p.z) || (slab && rocky(p.x, p.z) < 0.9)) continue;
    stones.push({ ...p, s: slab ? between(0.22, 0.42) : between(0.04, inside ? 0.11 : 0.24), sy: slab ? 0.16 : 0.6, sz: between(0.7, 1), color: stoneColor() });
  }
  scatter(
    bake([part(new THREE.IcosahedronGeometry(1, 1), { color: '#d8d8d8', top: '#ffffff', rough: 0.22 })]),
    still, stones, shadowed
  );

  const tufts = [];
  for (let i = 0; i < 520; i++) {
    const inside = i < 300;
    // Square root spread leans outwards, which leaves the middle calm.
    const r = inside ? 2 + 6.8 * Math.sqrt(rng()) : between(9.35, 10.3);
    const p = polar(rng() * TAU, r, { s: inside ? between(0.65, 1.2) : between(1, 2.3) });
    if (rng() > 0.05 + rocky(p.x, p.z)) tufts.push(p);
  }
  scatter(tuftGeometry(), matte(1.6), tufts, { receive: true });

  const flowers = [];
  const petals = ['#fff3dc', '#ff9fb6', '#ffd75e', '#b9a5ff', '#ffb27a'];
  for (let i = 0; i < 64; i++) {
    const inside = i < 38;
    const a = rng() * TAU, r0 = inside ? between(4.6, 8.4) : between(9.5, 10.1);
    const color = petals[i % petals.length];
    for (let k = 0; k < 5; k++) {
      const x = Math.cos(a) * r0 + between(-0.36, 0.36), z = Math.sin(a) * r0 + between(-0.36, 0.36);
      const r = Math.hypot(x, z);
      if (rocky(x, z) > 0.3 || (!inside && (r < 9.35 || r > 10.2))) continue;
      flowers.push({ x, z, ry: rng() * TAU, s: inside ? between(0.8, 1.1) : between(1.1, 1.9), color });
    }
  }
  scatter(flowerGeometry(), matte(1.2), flowers, { receive: true });

  // Far islets and clouds: outside the camera's orbit, or well below it.
  const islets = [
    [0.5, 33, -7, 1.3], [1.45, 45, -3, 1.9], [2.3, 30, -10, 0.9], [3.2, 41, -6, 1.6],
    [4.05, 31, -8, 1.1], [4.9, 48, -2, 2.0], [5.7, 36, -9, 1.2],
  ].map(([a, r, y, s]) => polar(a, r, { y, s }));
  scatter(isletGeometry(rng), matte(0, 0.35), islets);

  // One floating mountain has a small cave with a lantern by its mouth. Scenery only.
  const cave = { x: -11.5, y: -1.6, z: -22, ry: 0.42, s: 1.35 };
  scatter(caveGeometry(), still, [cave]);
  const porch = new THREE.Vector3(1.05, 0.42, 2.1).applyAxisAngle(new THREE.Vector3(0, 1, 0), cave.ry).multiplyScalar(cave.s);
  const lamp = [{ x: cave.x + porch.x, y: cave.y + porch.y, z: cave.z + porch.z, s: 1.1 }];
  scatter(lanternGeometry(), still, lamp);
  scatter(new THREE.CylinderGeometry(0.115, 0.09, 0.26, 6).translate(0, 0.78, 0), glowMat, lamp);

  // Crystals growing around the cave, on the far islets, and drifting free in the storm.
  const near = (x, y, z, s, ry) => { const v = new THREE.Vector3(x, y, z).applyAxisAngle(new THREE.Vector3(0, 1, 0), cave.ry).multiplyScalar(cave.s); return { x: cave.x + v.x, y: cave.y + v.y, z: cave.z + v.z, s: s * cave.s, ry }; };
  const drift = matte(0, 0.35);
  drift.emissive.set('#5fb4c8'); drift.emissiveIntensity = 0.32;
  scatter(crystals, crystalMat, [near(-1.35, 0.3, 1.75, 1.0, 0.4), near(1.55, 0.35, 1.2, 0.8, 2), near(2.45, 0.2, -0.2, 1.3, 1), near(-0.95, 2.6, -0.2, 0.75, 3), near(0.1, 0.35, 0.2, 0.5, 5)]);
  scatter(roses, roseMat, [near(0.75, 0.3, 2.2, 0.6, 1), near(-2.55, 0.25, 1.4, 0.8, 4), near(1.05, 1.9, -0.1, 0.8, 2)]);
  scatter(crystals, drift, [
    ...islets.map((i, n) => ({ x: i.x + 0.9 * i.s, y: i.y, z: i.z + 1.1 * i.s, s: i.s * 0.9, ry: n })),
  ]);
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
      low.push(polar(a, between(14, 27), { y: between(-15, -9.5), s: between(1.5, 2.9), sy: 0.85 }));
      far.push(polar(a + 0.2, between(38, 64), { y: between(-19, -3), s: between(3, 5.5), sy: 0.8 }));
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

  function update(dt, t) {
    uTime.value = t;
    // One gentle double glow in the clouds roughly every eleven seconds.
    const beat = t % 11.3;
    uFlash.value = Math.exp(-(((beat - 6) / 0.16) ** 2)) * 0.7 + Math.exp(-(((beat - 6.6) / 0.35) ** 2));
    hemi.intensity = 1.5 + uFlash.value * 0.15;
    lowClouds.rotation.y = t * 0.008;
    farClouds.rotation.y = t * 0.004;
    glowMat.color.copy(glowBase).multiplyScalar(0.96 + 0.05 * Math.sin(t * 2.1) + 0.03 * Math.sin(t * 5.3));
  }

  return { group, update, setRing };
}
