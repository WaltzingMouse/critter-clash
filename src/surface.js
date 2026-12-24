import * as THREE from 'three';

// `power` runs from 0 to 1 while a crystal's charge is held; `glow` says which parts light up, and in what colour.
// `brush` adds soft painted streaks or mottling on top; it fades out before it could ever get finer than the screen can show.
const NOISE = `
  float h31(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
  float cloud(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h31(i), h31(i + vec3(1, 0, 0)), f.x), mix(h31(i + vec3(0, 1, 0)), h31(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(h31(i + vec3(0, 0, 1)), h31(i + vec3(1, 0, 1)), f.x), mix(h31(i + vec3(0, 1, 1)), h31(i + vec3(1, 1, 1)), f.x), f.y), f.z); }
  float paint(vec3 p) { float w = max(length(dFdx(p)), length(dFdy(p))); return (cloud(p + 50.0) - 0.5) * (1.0 - smoothstep(0.35, 0.9, w)); }
  float seen(vec3 p) { return 1.0 - smoothstep(0.35, 0.95, max(length(dFdx(p)), length(dFdy(p)))); }
  vec3 raise(vec3 n, vec3 eye, vec2 d) { vec3 sx = dFdx(eye), sy = dFdy(eye), a = cross(sy, n), b = cross(n, sx); float det = dot(sx, a);
    return normalize(abs(det) * n - sign(det) * (d.x * a + d.y * b)); }
`;
function powered(m, name, power, glow, { tip = false, color = '', bump = '', shine = '', head = '', move = '', uniforms = {} } = {}) {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uPower = power; Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = (head && 'attribute float heat;\nuniform float uPower;\n' + head) + (tip ? 'attribute float tip;\nvarying float vTip;\n' : '') + 'varying vec3 vRest;\n' + sh.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position;' + (tip ? 'vTip = tip;' : '') + move);
    sh.fragmentShader = head + (tip ? 'varying float vTip;\n' : '') + 'varying vec3 vRest;\nuniform float uPower;\n' + NOISE + sh.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + color)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + bump)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${shine}\ntotalEmissiveRadiance += uPower * (${glow});`);
  };
  m.customProgramCacheKey = () => name;
  return m;
}
const vec = (hex) => { const c = new THREE.Color(hex); return `vec3(${[c.r, c.g, c.b].map((v) => v.toFixed(4)).join(', ')})`; };
const three = (v) => `vec3(${v.map((x) => x.toFixed(2)).join(', ')})`;

// Fur: long soft strands lying flat, swept along `comb` on the flanks and straight down on the chest, rump and legs, so they never
// point out at you. The ends of the locks light up with power.
// Where the skin carries heat the fur becomes fire: charred at the root, then ember red, orange, and bright yellow at the tip.
// Brighter licks keep climbing from root to tip, and the tips sway while the roots stay put.
export function furry(m, power, tip, comb, time) {
  m.roughness = 0.9;
  const c = new THREE.Vector3(...comb).normalize(), b = new THREE.Vector3().crossVectors(c, new THREE.Vector3(1, 0, 0));
  return powered(m, 'fur' + tip, power, `${vec(tip)} * vTip * vTip * 0.6 * (1.0 - burn)`, { tip: true, uniforms: { uTime: time },
    head: 'varying float vHeat;\nuniform float uTime;\n',
    move: `vHeat = heat; { float lick = heat * heat, w = position.y * 4.0 - position.z * 3.0;
      transformed.x += sin(uTime * 6.5 - w * 1.3) * 0.075 * lick;
      transformed.z += (sin(uTime * 5.1 - w) * 0.06 - 0.04) * lick;
      transformed.y += (sin(uTime * 8.7 - w * 1.7 + position.x * 9.0) * 0.06 * (1.0 + uPower) + 0.24 * uPower) * lick; }`,
    shine: `totalEmissiveRadiance += fire * burn * (0.12 + 0.8 * blaze * blaze) * (1.0 + 0.7 * uPower);`,
    color: `vec3 lie = vec3(vRest.x, dot(vRest, ${three(b.toArray())}), dot(vRest, ${three(c.toArray())})), hang = vRest.xzy;
      lie.xy += 0.02 * sin(lie.z * 9.0 + lie.yx * 7.0); lie = lie * vec3(27.0, 27.0, 4.5) + 50.0;
      hang.xy += 0.02 * sin(hang.z * 9.0 + hang.yx * 7.0); hang = hang * vec3(27.0, 27.0, 4.5) + 50.0;
      float fall = max(max(1.0 - smoothstep(-0.75, -0.45, vRest.z), 1.0 - smoothstep(0.6, 0.85, vRest.y)), smoothstep(0.62, 0.85, vRest.z) * (1.0 - smoothstep(1.3, 1.5, vRest.y)));
      float strand = mix(cloud(lie), cloud(hang), fall) - 0.5, sharp = min(seen(lie), seen(hang));
      diffuseColor.rgb *= 1.0 + 0.5 * strand * sharp + 0.3 * paint(mix(lie, hang, step(0.5, fall)) * 0.3) * abs(1.0 - 2.0 * fall) + 0.14 * paint(vRest * 2.4);
      vec3 rise = vRest * vec3(7.0, 5.0, 5.0) + vec3(0.0, -2.6, 1.8) * mod(uTime, 600.0) + 50.0;
      float burn = smoothstep(0.04, 0.34, vHeat), blaze = clamp(vHeat + (cloud(rise) - 0.5) * 0.55 * burn * (1.15 - vHeat) + 0.12 * uPower * burn, 0.0, 1.0);
      vec3 fire = mix(vec3(0.10, 0.008, 0.004), vec3(0.62, 0.045, 0.006), smoothstep(0.08, 0.36, blaze));
      fire = mix(fire, vec3(1.0, 0.24, 0.012), smoothstep(0.34, 0.7, blaze)); fire = mix(fire, vec3(1.0, 0.56, 0.05), smoothstep(0.68, 1.0, blaze));
      diffuseColor.rgb = mix(diffuseColor.rgb, fire * 0.55, burn);`,
    bump: `normal = raise(normal, -vViewPosition, vec2(mix(cloud(lie + dFdx(lie)), cloud(hang + dFdx(hang)), fall) - 0.5 - strand,
      mix(cloud(lie + dFdy(lie)), cloud(hang + dFdy(hang)), fall) - 0.5 - strand) * 0.007 * sharp * (1.0 - burn));` });
}
// Stone: weathered patches and pale worn tops. The gaps between the cobbles turn to molten gold with power.
export function stony(m, power) {
  m.roughness = 0.88;
  return powered(m, 'stone', power, 'vec3(1.0, 0.5, 0.05) * 1.25 * smoothstep(0.1, 0.8, vTip)', { tip: true,
    color: 'diffuseColor.rgb *= 1.0 + 0.42 * paint(vRest * 4.5) + 0.3 * paint(vRest * 13.0); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.36, 0.62), 0.28 * smoothstep(0.05, 0.3, paint(vRest * 2.2 + 9.0)));' });
}
// Serpent scales: glossy, with light running along their rims.
export const scaly = (power) => powered(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, side: THREE.DoubleSide }), 'plates', power, 'vec3(0.1, 0.9, 0.85) * vTip * vTip * 0.55', { tip: true, color: 'diffuseColor.rgb *= 1.0 + 0.3 * paint(vRest * 3.0);' });
// The serpent's fins glow with power.
export const finned = (m, power) => powered(m, 'fins', power, 'vec3(0.15, 0.95, 0.9) * smoothstep(0.24, 0.55, diffuseColor.g) * (1.0 - smoothstep(0.3, 0.55, diffuseColor.r)) * 1.3', { color: 'diffuseColor.rgb *= 1.0 + 0.22 * paint(vRest * 5.0);' });

// The rat's short, sleek coat: fine soft strands lying flat along the body, and back along the head, with a velvet sheen where
// the fur turns away from you. Pink skin stays bare. With power, the bare pink skin (ears, tail, paws) glows and the sheen warms a little.
export function sleek(m, power) {
  m.roughness = 0.8;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uPower = power;
    sh.vertexShader = 'varying vec3 vRest;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position;');
    sh.fragmentShader = 'varying vec3 vRest;\nuniform float uPower;\n' + NOISE + `
      vec3 down(vec3 p) { p.xz += 0.02 * sin(p.y * 11.0 + p.zx * 9.0); return p * vec3(27.0, 4.2, 27.0) + vec3(0.0, p.z * 9.0, 0.0); }
      vec3 back(vec3 p) { p.xy += 0.015 * sin(p.z * 12.0 + p.yx * 9.0); return p * vec3(30.0, 30.0, 5.0); }
      float hair(vec3 p) { return mix(cloud(down(p) + 50.0), cloud(back(p) + 50.0), smoothstep(1.5, 1.72, p.y + p.z * 0.35)) - 0.5; }
    ` + sh.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        float coat = 1.0 - smoothstep(0.14, 0.36, diffuseColor.r - diffuseColor.g), strand = hair(vRest), sharp = seen(down(vRest)) * coat;
        diffuseColor.rgb *= 1.0 + 0.44 * strand * sharp + coat * (0.3 * paint(vRest * vec3(7.0, 2.4, 7.0)) + 0.14 * paint(vRest * 2.3));
        diffuseColor.rgb *= 1.0 + (1.0 - coat) * 0.16 * paint(vRest * 12.0);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = raise(normal, -vViewPosition, vec2(hair(vRest + dFdx(vRest)) - strand, hair(vRest + dFdy(vRest)) - strand) * 0.008 * sharp);
        float sheen = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 2.5) * coat;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.3 + 0.07, sheen);`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uPower * vec3(1.0, 0.13, 0.36) * (0.3 * sheen + 0.3 * (1.0 - coat));');
  };
  m.customProgramCacheKey = () => 'sleek';
  return m;
}

// Whiskers: fixed at the root, alive toward the tip. Long ones drift like feelers in water, short ones sway in the same way but
// far less, and quiver as the nose sniffs.
// `drag` is how far they trail behind the movement of the head.
export function feeler(m, { time, drag }, sort) {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = time; sh.uniforms.uDrag = drag;
    sh.vertexShader = 'uniform float uTime;\nuniform vec3 uDrag;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      { float u = uv.x, side = sign(position.x); ${sort === 'long'
        ? `float w = uTime * 2.3 - u * 4.2 + side * 0.6;
        transformed += u * vec3(side * 0.1 * cos(w * 0.8), 0.17 * sin(w), 0.06 * sin(w * 0.7 + 1.0)) + u * u * uDrag;`
        : `float w = uTime * 2.1 - u * 3.0 + side * 0.6 + normalize(position).y * 5.0, sniff = smoothstep(0.1, 0.8, sin(uTime * 1.3));
        transformed += u * (vec3(side * 0.03 * cos(w * 0.8), 0.055 * sin(w), 0.035 * sin(w * 0.7 + 1.0)) + vec3(0.0, 0.008, 0.016) * sin(uTime * 19.0 + side) * sniff) + u * u * 0.5 * uDrag;`} }`);
  };
  m.customProgramCacheKey = () => 'feeler' + sort;
  return m;
}

// A pink-eyed rat's eye: soft natural pink, deepening gently toward the pupil and the rim, with no hard edges.
let rose = null;
export function ratEye() {
  if (rose) return rose;
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const g = c.getContext('2d'), wash = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  [[0, '#7c3a42'], [0.2, '#86424a'], [0.32, '#cc8d90'], [0.5, '#f0bfbd'], [0.72, '#e6adb0'], [0.9, '#93575e'], [1, '#4a2a30']].forEach(([a, b]) => wash.addColorStop(a, b));
  g.fillStyle = '#4a2a30'; g.fillRect(0, 0, 512, 256); g.fillStyle = wash; g.fillRect(0, 0, 256, 256);
  rose = new THREE.CanvasTexture(c); rose.colorSpace = THREE.SRGBColorSpace;
  return rose;
}

// A reptile's eye, painted once: dark rim, warm iris, tall slit pupil. Few, bold shapes so it reads from far away.
let iris = null;
export function reptileEye() {
  if (iris) return iris;
  const c = document.createElement('canvas'), n = 256;
  c.width = c.height = n;
  const g = c.getContext('2d'), mid = n / 2;
  g.fillStyle = '#0b1424'; g.fillRect(0, 0, n, n);
  const glow = g.createRadialGradient(mid, mid, 8, mid, mid, 118);
  [[0, '#fff3a0'], [0.45, '#ffd23c'], [0.8, '#f58a1f'], [1, '#b8420f']].forEach(([a, b]) => glow.addColorStop(a, b));
  g.fillStyle = glow; g.beginPath(); g.arc(mid, mid, 118, 0, 7); g.fill();
  g.fillStyle = '#0a0710'; g.beginPath(); g.moveTo(mid, 26);
  g.quadraticCurveTo(mid + 44, mid, mid, n - 26); g.quadraticCurveTo(mid - 44, mid, mid, 26); g.fill();
  iris = new THREE.CanvasTexture(c); iris.colorSpace = THREE.SRGBColorSpace;
  return iris;
}
