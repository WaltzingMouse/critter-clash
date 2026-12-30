import * as THREE from 'three';
import { aura, NOISE } from './surface.js';

// Ember's fireballs: a round, rolling head of molten fire that draws out to a thin tail, with sparks shed along the way.
// Its colours run from cream and gold through coral to crimson and plum, so it reads apart from the orange fire on Ember's back.
const card = new THREE.PlaneGeometry(1, 1), flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const burn = new THREE.ShaderMaterial({
  uniforms: { uTime: { value: 0 }, uWay: { value: new THREE.Vector3(0, 0, 1) }, uShape: { value: new THREE.Vector3(0.3, 3, 0) } }, // uShape: radius, tail length in radii, seed
  transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
  vertexShader: `
    uniform vec3 uWay, uShape; varying vec2 vAt; varying float vLong;
    void main() {
      // The card always faces you, turned so its tail points back along the flight. Seen end-on the tail shortens but the head stays round.
      vec3 mid = (modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz, ray = normalize(mid), way = mat3(viewMatrix) * uWay;
      vec3 ahead = way - ray * dot(way, ray); float seen = length(ahead);
      ahead = seen > 0.001 ? ahead / seen : vec3(1.0, 0.0, 0.0);
      vLong = max(uShape.y * seen, 0.5);
      vAt = vec2(mix(-1.1 - vLong, 1.4, position.x + 0.5), position.y * 3.0);
      gl_Position = projectionMatrix * vec4(mid + (ahead * vAt.x + normalize(cross(ahead, ray)) * vAt.y - ray * 0.6) * uShape.x, 1.0);
    }`,
  fragmentShader: `
    uniform float uTime; uniform vec3 uShape; varying vec2 vAt; varying float vLong;
    ${NOISE}
    void main() {
      float t = mod(uTime, 600.0), seed = uShape.z * 31.0, u = vAt.x, s = clamp(-u / (vLong + 0.9), 0.0, 1.0);
      float v = vAt.y + (cloud(vec3(u * 0.9 + t * 7.0, seed, 1.0)) - 0.5) * 1.2 * s;
      float lick = cloud(vec3(u * 1.2 + t * 9.0, v * 2.3, seed + t)) * 0.6 + cloud(vec3(u * 2.7 + t * 14.0, v * 4.8, seed + 7.0)) * 0.4;
      float r = u > 0.0 ? length(vec2(u, v)) : abs(v) / (1.0 - 0.95 * pow(s, 1.25));
      float deep = 1.0 - r + (lick - 0.5) * mix(0.3, 1.7, smoothstep(0.0, 0.7, s));
      float edge = smoothstep(0.0, 0.2, deep) * (1.0 - smoothstep(0.7, 1.0, s)) * (1.0 - smoothstep(1.2, 1.45, abs(vAt.y)));
      if (edge < 0.01) discard;
      // The head is a ball: veins of cooler fire turn over its surface as it rolls forward.
      float ballness = 1.0 - smoothstep(0.55, 1.0, length(vec2(u, v))), z = sqrt(max(0.0, 1.0 - u * u - v * v)), a = t * 6.0;
      vec3 on = vec3(u * cos(a) - z * sin(a), v, u * sin(a) + z * cos(a));
      float vein = cloud(on * 1.9 + seed) * 0.6 + cloud(on * 4.1 - seed) * 0.4;
      float core = 1.0 - smoothstep(0.0, 0.85, length(vec2(u - 0.12, v)));
      float hot = clamp(0.2 + deep * 0.62 + core * 0.35 - 0.62 * s + (lick - 0.5) * 0.4 + (vein - 0.5) * 1.15 * ballness, 0.0, 1.0);
      vec3 c = mix(vec3(0.17, 0.008, 0.075), vec3(0.72, 0.018, 0.05), smoothstep(0.0, 0.22, hot));
      c = mix(c, vec3(1.0, 0.16, 0.035), smoothstep(0.18, 0.42, hot)); c = mix(c, vec3(1.0, 0.5, 0.06), smoothstep(0.4, 0.66, hot));
      c = mix(c, vec3(1.0, 0.9, 0.55), smoothstep(0.66, 0.95, hot));
      gl_FragColor = vec4(c, edge * mix(1.0, 0.7, s));
      #include <colorspace_fragment>
    }`,
});

export const fireTime = burn.uniforms.uTime;
let count = 0;
export function makeFireball() {
  const g = new THREE.Group(), body = new THREE.Mesh(card, burn), glow = aura(1), seed = (count++ * 0.618) % 1;
  const pool = new THREE.Mesh(flat, new THREE.MeshBasicMaterial({ map: glow.material.map, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.4 }));
  const way = new THREE.Vector3(0, 0, 1), shape = new THREE.Vector3(0.3, 3, seed);
  body.frustumCulled = false; body.renderOrder = 4; glow.renderOrder = 3; glow.material.opacity = 0.5;
  body.onBeforeRender = () => { burn.uniforms.uWay.value.copy(way); burn.uniforms.uShape.value.copy(shape); burn.uniformsNeedUpdate = true; };
  g.add(body, glow, pool);
  // Size it, aim it, and lay its light on the ground beneath.
  g.userData.shape = (radius, tail, light = 1) => {
    shape.x = radius; shape.y = tail; glow.scale.setScalar(radius * 6); glow.material.opacity = 0.5 * light;
    pool.position.y = 0.07 - g.position.y; pool.scale.setScalar(radius * 9); pool.material.opacity = 0.42 * light;
  };
  g.userData.way = way;
  g.userData.free = () => { glow.material.dispose(); pool.material.dispose(); };
  return g;
}

// Sparks and wisps of smoke: soft round dots that slow in the air, flutter, cool and go out.
export function makeSparks(max = 360) {
  const geo = new THREE.BufferGeometry(), at = new THREE.BufferAttribute(new Float32Array(max * 3), 3), look = new THREE.BufferAttribute(new Float32Array(max * 3), 3), list = [];
  at.setUsage(THREE.DynamicDrawUsage); look.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', at); geo.setAttribute('look', look); geo.setDrawRange(0, 0);
  const tall = { value: 800 };
  const dots = new THREE.Points(geo, new THREE.ShaderMaterial({
    uniforms: { uTall: tall }, transparent: true, depthWrite: false, toneMapped: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: `
      attribute vec3 look; uniform float uTall; varying vec3 vLook;
      void main() { vLook = look; vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_PointSize = look.x * projectionMatrix[1][1] * uTall / -p.z; }`,
    fragmentShader: `
      varying vec3 vLook; // size, heat (below zero is smoke), strength
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0, soft = 1.0 - smoothstep(0.0, 1.0, d), h = vLook.y;
        if (soft < 0.01) discard;
        vec3 c = mix(vec3(0.7, 0.02, 0.06), vec3(1.0, 0.2, 0.02), smoothstep(0.0, 0.5, h)); c = mix(c, vec3(1.0, 0.56, 0.1), smoothstep(0.45, 1.0, h) * (1.0 - 0.6 * d));
        float a = (h < 0.0 ? soft * 0.3 : smoothstep(0.0, 0.85, soft)) * vLook.z;
        gl_FragColor = vec4(h < 0.0 ? vec3(0.09, 0.05, 0.075) : c, 1.0);
        #include <colorspace_fragment>
        gl_FragColor = vec4(gl_FragColor.rgb * a, a * (h < 0.0 ? 1.0 : 0.85)); // sparks partly add their light
      }`,
  }));
  dots.frustumCulled = false; dots.renderOrder = 5;
  return {
    dots,
    // Throw `n` sparks from a point: `push` is the shared speed, `spread` the random part.
    throw(p, n, { push = null, spread = 1, size = 0.09, life = 0.45, smoke = false, wide = 0.05 } = {}) {
      for (let i = 0; i < n && list.length < max; i++) {
        const a = Math.random() * 6.283, up = Math.random() * 2 - 1, flatly = Math.sqrt(1 - up * up), v = spread * (0.35 + 0.65 * Math.random()), dx = Math.cos(a) * flatly, dz = Math.sin(a) * flatly;
        list.push({ x: p.x + dx * wide, y: p.y + up * wide, z: p.z + dz * wide, vx: dx * v + (push ? push.x : 0), vy: up * v + (push ? push.y : 0), vz: dz * v + (push ? push.z : 0),
          t: 0, life: life * (0.55 + 0.75 * Math.random()), size: size * (smoke ? 0.55 + 0.9 * Math.random() : 0.35 + 0.85 * Math.random() ** 2), smoke, seed: Math.random() * 40 });
      }
    },
    clear() { list.length = 0; geo.setDrawRange(0, 0); },
    update(dt, pixels) {
      tall.value = pixels / 2;
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i], slow = Math.exp(-(p.smoke ? 3 : 3.6) * dt);
        p.t += dt; if (p.t >= p.life) { list[i] = list[list.length - 1]; list.pop(); continue; }
        p.vx = p.vx * slow + Math.sin(p.t * 13 + p.seed) * 5 * dt; p.vy = p.vy * slow + (p.smoke ? 1.6 : 1.1) * dt; p.vz = p.vz * slow + Math.cos(p.t * 11 + p.seed * 2) * 5 * dt;
        p.x += p.vx * dt; p.y = Math.max(0.06, p.y + p.vy * dt); p.z += p.vz * dt;
      }
      list.forEach((p, i) => {
        const k = p.t / p.life;
        at.setXYZ(i, p.x, p.y, p.z);
        if (p.smoke) look.setXYZ(i, p.size * (0.6 + 1.3 * k), -1, Math.min(1, k * 6) * (1 - k));
        else look.setXYZ(i, p.size * (1 - 0.6 * k), 1 - k, Math.min(1, (1 - k) * 2.5) * (0.8 + 0.2 * Math.sin(p.t * 50 + p.seed)));
      });
      at.needsUpdate = look.needsUpdate = true; geo.setDrawRange(0, list.length);
    },
  };
}
