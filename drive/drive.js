/* aii3 rover simulator. No dependencies and no build step.
   Command rules follow the real rover's firmware (blog post 52): commands are
   timed, S stops, the motors only turn one way, and 30 quiet seconds cut power. */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const canvas = $('gl'), view = $('view'), pre = $('txt');
const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
if (!gl) { $('fail').hidden = false; $('log').hidden = true; return; }

/* ---------- matrices (column-major) ---------- */
const { sin, cos, tan, hypot, atan2, max, min, floor, PI, abs, round } = Math;
const mul = (a, b) => {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
    o[c*4+r] = a[r]*b[c*4] + a[4+r]*b[c*4+1] + a[8+r]*b[c*4+2] + a[12+r]*b[c*4+3];
  return o;
};
const chain = (...m) => m.reduce(mul);
const move = (x, y, z) => new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1]);
const size = (x, y, z) => new Float32Array([x,0,0,0, 0,y,0,0, 0,0,z,0, 0,0,0,1]);
const rotX = a => new Float32Array([1,0,0,0, 0,cos(a),sin(a),0, 0,-sin(a),cos(a),0, 0,0,0,1]);
const rotY = a => new Float32Array([cos(a),0,-sin(a),0, 0,1,0,0, sin(a),0,cos(a),0, 0,0,0,1]);
const rotZ = a => new Float32Array([cos(a),sin(a),0,0, -sin(a),cos(a),0,0, 0,0,1,0, 0,0,0,1]);
const point = (m, [x, y, z]) => [0, 1, 2].map(i => m[i]*x + m[4+i]*y + m[8+i]*z + m[12+i]);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const unit = a => { const l = hypot(...a) || 1; return a.map(v => v / l); };
const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const perspective = (fov, aspect, n, f) => {
  const t = 1 / tan(fov / 2);
  return new Float32Array([t/aspect,0,0,0, 0,t,0,0, 0,0,(f+n)/(n-f),-1, 0,0,2*f*n/(n-f),0]);
};
const look = (eye, at) => {
  const z = unit(sub(eye, at)), x = unit(cross([0, 1, 0], z)), y = cross(z, x);
  return new Float32Array([x[0],y[0],z[0],0, x[1],y[1],z[1],0, x[2],y[2],z[2],0, -dot(x,eye),-dot(y,eye),-dot(z,eye),1]);
};

/* ---------- renderer: black faces hide the lines behind them ---------- */
const shader = (type, src) => {
  const s = gl.createShader(type);
  gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
};
const program = gl.createProgram();
gl.attachShader(program, shader(gl.VERTEX_SHADER, `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec3 n1; layout(location=2) in vec3 n2; layout(location=3) in vec3 mid;
uniform mat4 m, vp; uniform vec3 eye; out vec3 w;
void main(){
  vec4 q = m*vec4(p,1.); w = q.xyz; gl_Position = vp*q; gl_PointSize = 2.;
  // Smooth CAD edges carry both face normals. Show them only on the outline.
  vec3 d = eye - (m*vec4(mid,1.)).xyz;
  if (dot(n1,n1) > 0. && dot(mat3(m)*n1,d)*dot(mat3(m)*n2,d) > 0.) gl_Position = vec4(2.,2.,2.,1.);
}`));
gl.attachShader(program, shader(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float; in vec3 w; uniform highp vec3 eye; uniform float ink, fog, shade, lampOn; uniform vec3 lamp, lampDir; out vec4 o;
void main(){
  float v = ink;
  if (shade > 0.) { vec3 n = normalize(cross(dFdx(w), dFdy(w))); v = shade*(.12 + .88*pow(abs(dot(n, normalize(vec3(.35,.75,.5)))), 2.)); }
  vec3 r = w - lamp; float d = length(r);
  float beam = lampOn*smoothstep(.7, .93, dot(r/max(d,.01), lampDir))*max(0., 1. - d/17.);
  v = v*clamp(1. - (distance(w.xz, eye.xz) - fog*.35)/(fog*.65), 0., 1.) + v*beam*5.;
  o = vec4(vec3(v), 1.);
}`));
gl.linkProgram(program); gl.useProgram(program);
const U = Object.fromEntries(['m', 'vp', 'eye', 'ink', 'fog', 'shade', 'lamp', 'lampDir', 'lampOn'].map(n => [n, gl.getUniformLocation(program, n)]));
gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
gl.polygonOffset(1.5, 2);

const buffer = () => {
  const vao = gl.createVertexArray(), vbo = gl.createBuffer();
  gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  return { vao, vbo, n: 0 };
};
const fill = (b, data) => {
  gl.bindBuffer(gl.ARRAY_BUFFER, b.vbo);
  gl.bufferData(gl.ARRAY_BUFFER, data instanceof Float32Array ? data : new Float32Array(data), gl.DYNAMIC_DRAW);
  b.n = data.length / 3;
};
const shape = (faces, lines) => { const s = { f: buffer(), l: buffer() }; fill(s.f, faces); fill(s.l, lines); return s; };
const draw = (s, m, ink = 1, shade = .9) => {
  gl.uniformMatrix4fv(U.m, false, m);
  if (s.f.n) {
    gl.uniform1f(U.ink, 0); gl.uniform1f(U.shade, ascii ? shade : 0);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.bindVertexArray(s.f.vao); gl.drawArrays(gl.TRIANGLES, 0, s.f.n);
    gl.disable(gl.POLYGON_OFFSET_FILL);
  }
  gl.uniform1f(U.shade, 0); gl.uniform1f(U.ink, ink);
  gl.bindVertexArray(s.l.vao); gl.drawArrays(gl.LINES, 0, s.l.n);
};

/* ---------- parts ---------- */
const box = (() => {
  const v = [];
  for (const x of [-.5, .5]) for (const y of [-.5, .5]) for (const z of [-.5, .5]) v.push([x, y, z]);
  const q = [[0,1,3,2],[4,6,7,5],[0,4,5,1],[2,3,7,6],[0,2,6,4],[1,5,7,3]], f = [], l = [];
  for (const [a, b, c, d] of q) f.push(v[a], v[b], v[c], v[a], v[c], v[d]);
  for (let i = 0; i < 8; i++) for (const bit of [1, 2, 4]) if (!(i & bit)) l.push(v[i], v[i | bit]);
  return shape(f.flat(), l.flat());
})();
const tube = (() => {   // unit cylinder along y, for the beacons
  const f = [], l = [], n = 12, p = (i, y) => [cos(i/n*2*PI), y, sin(i/n*2*PI)];
  for (let i = 0; i < n; i++) {
    const j = i + 1;
    f.push(p(i,-.5), p(j,-.5), p(j,.5), p(i,-.5), p(j,.5), p(i,.5));
    l.push(p(i,-.5), p(j,-.5), p(i,.5), p(j,.5));
    if (i % 3 === 0) l.push(p(i,-.5), p(i,.5));
  }
  return shape(f.flat(), l.flat());
})();
const between = (a, b, r) => {
  const d = sub(b, a), y = unit(d), x = unit(cross(y, abs(y[2]) < .9 ? [0,0,1] : [1,0,0])), z = cross(x, y);
  return new Float32Array([x[0]*r,x[1]*r,x[2]*r,0, d[0],d[1],d[2],0, z[0]*r,z[1]*r,z[2]*r,0, (a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2,1]);
};

/* ---------- places ---------- */
const CELL = .6, HALF = 46, FOG = HALF * CELL, START = [2, 3];
const hash = (x, z) => { const s = sin(x*127.1 + z*311.7) * 43758.5453; return s - floor(s); };
const clamp = (v, a, b) => max(a, min(b, v));
const noise = (x, z) => {
  const i = floor(x), j = floor(z), s = t => t*t*(3 - 2*t), u = s(x-i), v = s(z-j);
  return (hash(i,j)*(1-u) + hash(i+1,j)*u)*(1-v) + (hash(i,j+1)*(1-u) + hash(i+1,j+1)*u)*v;
};
const craters = (x, z, chance) => {   // one possible crater per 15 m block
  const R = 15, ci = floor(x/R), cj = floor(z/R);
  let h = 0;
  for (let i = ci-1; i <= ci+1; i++) for (let j = cj-1; j <= cj+1; j++) {
    if (hash(i+3, j+7) > chance) continue;
    const r = 1.8 + hash(i, j+31)*2.6;
    const d = hypot(x - (i+.2+.6*hash(i+11,j))*R, z - (j+.2+.6*hash(i,j+17))*R) / r;
    if (d < 1.7) h += d < 1 ? (d*d - .62)*r*.32 : .38*r*.32*(1 - (d-1)/.7)**2;
  }
  return h;
};
const stones = (x, z, share, tall) => hash(round(x/CELL)*1.3, round(z/CELL)*1.7) > 1 - share ? tall : 0;
// grip is the slope, in radians, where the wheels start to slip
const PLACES = {
  ridge: { name: 'ridge', about: 'rolling hills and small craters', grip: .26, dust: 1,
    raw: (x, z) => noise(x*.07, z*.07)*4.2 + noise(x*.21+9, z*.21)*1.1 + noise(x*.8, z*.8+5)*.2 + craters(x, z, .5) + stones(x, z, .025, .22) },
  carpet: { name: 'carpet', about: 'the first test floor. flat and grippy, with table legs', grip: .6, dust: 0,
    raw: (x, z) => noise(x*.09, z*.09)*.35 + noise(x*1.3, z*1.3)*.09 },
  field: { name: 'campus field', about: 'long grass, and the campus wifi blocks the camera', grip: .34, dust: .3, grass: true, jammed: true,
    raw: (x, z) => noise(x*.05, z*.05)*2.6 + noise(x*.3, z*.3)*.35 },
  crater: { name: 'big crater', about: 'start at the bottom and climb out', grip: .24, dust: 1,
    raw: (x, z) => { const d = min(34, hypot(x-START[0], z-START[1])); return d*d/1156*6.3 + noise(x*.21+9, z*.21)*.8 + noise(x*.8, z*.8)*.2 + craters(x+40, z, .35) + stones(x, z, .02, .2); } },
  mars: { name: 'red planet', about: 'dunes, loose sand and two moons', grip: .17, dust: 1.6, moons: true,
    raw: (x, z) => noise(x*.06, z*.06)*3.6 + abs(sin(x*.17 + noise(x*.05, z*.05)*5))**1.5*1.1 + noise(x*.8, z*.8)*.12 + stones(x, z, .045, .26) }
};
const VERSIONS = {
  v3: { name: 'v3', about: 'two brushless motors. steers, but has no reverse, and the gears skip on hard climbs', speed: 2.3, drain: .42, skips: true, timed: true },
  v2: { name: 'v2', about: 'printed differential at about 8000:1. real speed: 0.33 mm/s', speed: .00033, drain: .5, flaky: true, mission: 'mm' },
  v1: { name: 'v1', about: 'one motor and an on/off remote. it cannot steer. sped up here', speed: 1, drain: .3, single: true, mission: 'line' }
};
const MISSIONS = {
  logs: { name: 'recover the logs', about: 'five markers, five pieces of the build history' },
  trial: { name: 'time trial', about: 'six gates against the clock and your best ghost' },
  samples: { name: 'algae samples', about: 'stop beside each flask to collect for the aquaphyto' },
  photos: { name: 'photo hunt', about: 'find four things and photograph them with the mast camera' },
  line: { name: '50 m straight line' }, mm: { name: '10 mm sprint' }
};
const store = (() => { try { return JSON.parse(localStorage.getItem('aii3.drive')) || {}; } catch { return {}; } })();
const pick = (list, k, d) => Object.hasOwn(list, k) ? k : d;
const O = { version: pick(VERSIONS, store.version, 'v3'), place: pick(PLACES, store.place, 'ridge'), mission: pick(MISSIONS, store.mission, 'logs'),
  hold: !!store.hold, map: store.map !== false, sound: store.sound !== false, route: /^[wasd]{1,24}$/.test(store.route) ? store.route : 'wawdw', best: store.best || {} };
const save = () => { try { localStorage.setItem('aii3.drive', JSON.stringify(O)); } catch { /* private tab: settings last for this visit */ } };
const place = () => PLACES[O.place], ver = () => VERSIONS[O.version], mission = () => ver().mission || (MISSIONS[O.mission].about ? O.mission : 'logs');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- terrain ---------- */
const heights = new Map();
const node = (i, j) => {
  const k = i*65536 + j;
  let h = heights.get(k);
  if (h === undefined) { if (heights.size > 60000) heights.clear(); 
    const x = i*CELL, z = j*CELL, t = clamp((hypot(x - START[0], z - START[1]) - 2.5)/6, 0, 1), blend = t*t*(3 - 2*t);
    h = place().raw(x, z);
    if (blend < 1) h = h*blend + place().raw(...START)*(1 - blend);   // start on level ground
    heights.set(k, h);
  }
  return h;
};
// Sample the drawn triangles so that wheels touch what you see.
const ground = (x, z) => {
  x /= CELL; z /= CELL;
  const i = floor(x), j = floor(z), u = x-i, v = z-j, a = node(i,j), d = node(i+1,j+1);
  return u > v ? a + (node(i+1,j)-a)*u + (d-node(i+1,j))*v : a + (node(i,j+1)-a)*v + (d-node(i,j+1))*u;
};
const land = shape([], []);
let landAt = '';
const buildLand = (x, z) => {
  const ci = round(x/CELL), cj = round(z/CELL), key = O.place + ci + ',' + cj;
  if (key === landAt) return;
  landAt = key;
  const n = HALF*2, f = new Float32Array(n*n*18), l = new Float32Array(n*n*(place().grass ? 24 : 12));
  let a = 0, b = 0;
  const put = (t, o, i, j) => { t[o] = i*CELL; t[o+1] = node(i,j); t[o+2] = j*CELL; return o+3; };
  for (let i = ci-HALF; i < ci+HALF; i++) for (let j = cj-HALF; j < cj+HALF; j++) {
    a = put(f,a,i,j); a = put(f,a,i+1,j); a = put(f,a,i+1,j+1);
    a = put(f,a,i,j); a = put(f,a,i+1,j+1); a = put(f,a,i,j+1);
    b = put(l,b,i,j); b = put(l,b,i+1,j); b = put(l,b,i,j); b = put(l,b,i,j+1);
    if (place().grass && hash(i*1.9, j*2.3) > .35) for (const s of [-1, 1]) {
      const gx = (i + hash(i, j+.5)*.8)*CELL, gz = (j + hash(i+.5, j)*.8)*CELL, gy = ground(gx, gz);
      l.set([gx, gy, gz, gx + s*.07 + hash(i, j)*.1, gy + .16 + hash(j, i)*.2, gz + s*.05], b); b += 6;
    }
  }
  fill(land.f, f); fill(land.l, l.subarray(0, b));
};
const stars = buffer();
fill(stars, Array.from({ length: 420 }, (_, i) => {
  const a = hash(i, 1)*2*PI, y = hash(i, 2)**1.6*1.2 + .03, r = 1 / hypot(1, y);
  return [cos(a)*r*90, y*r*90, sin(a)*r*90];
}).flat());
const ring = shape([], Array.from({ length: 48 }, (_, i) => [cos(i/24*PI), sin(i/24*PI), 0, cos((i+1)/24*PI), sin((i+1)/24*PI), 0]).flat());

/* ---------- missions ---------- */
const LOGS = [
  'log 1/5: v1. one motor drives all six wheels, with worm gears passing power through the rocker-bogie. it took about 10 test prints to work cleanly.',
  'log 2/5: wifi camera added. napkin math from battery and power draw says 6 hours of runtime at 0.056 m/s.',
  'log 3/5: v2. a fully printed differential, estimated at 8000:1 and 0.33 mm/s. total failure.',
  'log 4/5: v3. two brushless drone motors, 56:1 to the wheel. they only spin one way, so there is no reverse.',
  'log 5/5: new firmware. w, a, s and d over serial, where s means stop. 30 seconds without a command and the watchdog cuts the motors.'
];
const SIGHTS = ['the monolith', 'the dish', 'a wrecked rover', 'the cairn'];
// Put things on the flattest ground near where they are wanted.
const level = (x, z) => {
  let best = [x, z], low = 1e9;
  for (let i = -5; i <= 5; i++) for (let j = -5; j <= 5; j++) {
    const px = x + i*CELL, pz = z + j*CELL, h = ground(px, pz);
    const s = max(...[[1.2,0],[-1.2,0],[0,1.2],[0,-1.2]].map(([a, b]) => abs(ground(px+a, pz+b) - h))) + hypot(i, j)*.02;
    if (s < low) { low = s; best = [px, pz]; }
  }
  return best;
};
let targets = [], pads = [], props = [];
const layout = () => {
  const from = (list, make) => list.map((v, i) => { const [x, z] = level(...make(v, i)); return { x, z, i, done: false }; });
  const kind = mission(), [sx, sz] = START;
  targets = [];
  if (kind === 'logs') { let p = START; targets = from([.15, .75, -.1, -.85, -.2], a => p = [p[0] + cos(a)*19, p[1] - sin(a)*19]); }
  if (kind === 'trial') targets = from([1, 2, 3, 4, 5, 6], i => { const a = PI - i*PI/3; return [sx + 17 + cos(a)*17, sz - sin(a)*17]; });
  if (kind === 'samples') targets = from([0, 1, 2, 3, 4], i => { const a = i*1.257 + .4, d = 12 + hash(i, 9)*12; return [sx + cos(a)*d, sz - sin(a)*d]; });
  if (kind === 'photos') targets = from([.35, 1.7, -1.1, 2.9], (a, i) => { const d = 17 + i*2; return [sx + cos(a)*d, sz - sin(a)*d]; });
  pads = from([[9, 8], [31, -13], [58, -20], [-12, -9]], ([x, z]) => [sx + x, sz + z]);
  const clear = p => [...targets, ...pads, { x: sx, z: sz }].every(t => hypot(t.x - p.x, t.z - p.z) > 4);
  props = O.place === 'carpet' ? [[12, -5], [12, 9], [24, -5], [24, 9], [-10, 4], [-10, 14]].map(([x, z]) => ({ x: sx + x, z: sz + z, r: .45, w: .7, h: 11 })).filter(clear)
    : O.place === 'field' ? [[36, -4], [36, 4]].map(([x, z]) => ({ x: sx + x, z: sz + z, r: .2, w: .18, h: 5 })).filter(clear) : [];
};
const objective = () => {
  if ('logs trial'.includes(mission())) return targets.find(t => !t.done);
  return targets.filter(t => !t.done).sort((a, b) => hypot(a.x-S.x, a.z-S.z) - hypot(b.x-S.x, b.z-S.z))[0];
};

/* ---------- state, sound and messages ---------- */
const COMMANDS = { w: ['forward', 5, 1, 1], a: ['left', 2, .12, 1], d: ['right', 2, 1, .12], s: ['stop', 0, 0, 0] };
const KEYS = [['w','forward'],['a','left'],['s','stop'],['d','right'],['q','route'],['c','camera'],['p','photo'],['g','setup'],['x','explode'],['v','ascii'],['f','flip'],['m','sound'],['r','reset']];
const S = { mast: false, explode: false, ex: 0 };
let ascii = false, now = 0;
const fresh = () => ({ x: START[0], z: START[1], yaw: .1, left: 0, right: 0, spinL: 0, spinR: 0, worm: [0, 0], y: 0, pitch: 0, roll: 0, v: 0,
  cmd: 's', timer: 0, quiet: 0, battery: 100, used: 0, driven: 0, time: 0, going: false, queue: null, dead: false, over: false,
  slip: 0, skip: 0, skips: 0, tips: 0, tipped: 0, lean: 0, leanV: 0, grace: 2, safe: [...START, .1], charging: false, hint: {},
  bob: [0, 0, 0], bobV: [0, 0, 0], vy: 0, trail: [], path: [], still: 0 });

let audio, motor;
const wake = () => {
  if (!O.sound) return null;
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
    if (!motor) {
      const gain = audio.createGain(), low = audio.createBiquadFilter();
      gain.gain.value = 0; low.type = 'lowpass'; low.frequency.value = 900;
      low.connect(gain).connect(audio.destination);
      const osc = [0, 1].map(() => { const o = audio.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 60; o.connect(low); o.start(); return o; });
      motor = { gain, osc };
    }
    return audio;
  } catch { return null; }
};
const tone = (f, len = .15, vol = .15, type = 'sine') => {
  if (!wake()) return;
  const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
  o.type = type; o.frequency.value = f;
  g.gain.setValueAtTime(.001, t); g.gain.exponentialRampToValueAtTime(vol, t+.01); g.gain.exponentialRampToValueAtTime(.001, t+len);
  o.connect(g).connect(audio.destination); o.start(t); o.stop(t+len+.01);
};
const beep = () => tone(91.13);   // same tone as the project list
const hum = paused => {
  if (!motor) return;
  const t = audio.currentTime, on = O.sound && !paused && !S.dead && !S.tipped, load = clamp(S.pitch, 0, .5)*70;
  [S.left, S.right].forEach((v, i) => motor.osc[i].frequency.setTargetAtTime(max(30, (O.version === 'v2' ? 190 : 55) + v*(O.version === 'v1' ? 60 : 135) - load + i*3), t, .05));
  motor.gain.gain.setTargetAtTime(on ? min(.04, (S.left+S.right)*.018 + (S.left+S.right > .1 ? load*.0004 : 0)) : 0, t, .06);
};
const log = $('log');
let logTimer = 0;
const show = document.createElement('button');
show.className = 'show'; show.type = 'button'; show.textContent = '> log'; show.onclick = () => { log.classList.remove('min'); logTimer = 12; };
// Messages fold away after a few seconds unless they offer something to press.
const say = (text, links = []) => {
  const p = document.createElement('p'); p.textContent = text;
  log.replaceChildren(p, ...links.map(([label, to]) => {
    const e = document.createElement(typeof to === 'string' ? 'a' : 'button');
    e.textContent = label;
    if (typeof to === 'string') e.href = to; else { e.type = 'button'; e.className = 'act'; e.onclick = to; }
    return e;
  }), show);
  log.classList.remove('min');
  logTimer = links.length ? Infinity : 4 + text.length*.045;
};
const hint = (k, text) => { if (!S.hint[k]) { S.hint[k] = true; say(text); } };
const intro = () => {
  const touch = matchMedia('(max-width:800px),(max-height:500px)').matches, go = O.hold ? (touch ? 'push the stick up' : 'hold w') : touch ? 'tap forward' : 'press w';
  return { logs: `signal acquired. ${go} to roll out and follow the bearing to recover 5 log entries.${O.hold ? '' : ' commands are timed, so there is no need to hold it down.'}`,
    trial: `six gates. the clock starts when you do. ${O.best[O.place] ? `best here: ${O.best[O.place].t.toFixed(1)} s. the faint rover is that run.` : 'your first run becomes the ghost.'}`,
    samples: 'five algae flasks. drive up to each one and stop for two seconds to take a sample.',
    photos: 'find four things. switch to the camera, get each one in frame within 14 m, and take a photo.',
    line: `v1 test: 50 m in a straight line. there is one motor, so it cannot steer. ${touch ? 'tap forward' : 'press w'} to switch it on and stop to switch it off.`,
    mm: `v2 test: 10 mm. it moves at the real 0.33 mm/s, so give it about 30 seconds. ${touch ? 'tap forward' : 'press w'} to switch it on.` }[mission()] + (touch ? '' : ' press g for other rovers, places and missions.');
};

/* ---------- controls ---------- */
const run = c => { S.cmd = c; S.timer = ver().timed ? COMMANDS[c][1] : Infinity; S.quiet = 0; };
const setup = $('setup'), finishBox = $('finish'), held = new Set(), stick = { on: false, x: 0, y: 0 };
const busy = () => setup.open || finishBox.open;
const reset = () => {
  heights.clear(); landAt = '';
  Object.assign(S, fresh(), { explode: false });
  layout(); wipeTracks(); settle(1); camY = null; chaseYaw = S.yaw; $('shot').hidden = true;
  held.clear(); say(intro());
};
const flip = () => {
  if (!S.tipped) return say('already upright.');
  [S.x, S.z, S.yaw] = S.safe; S.tipped = 0; S.grace = 3; S.battery = max(1, S.battery - 3); settle(1);
  say('back on its wheels. the recovery cost 3% battery.');
};
const press = (k, repeat) => {
  if (repeat && !'wad'.includes(k)) return;
  if (!repeat) beep();
  if (k === 'c') S.mast = !S.mast;
  else if (k === 'v') { ascii = !ascii; view.classList.toggle('ascii', ascii); }
  else if (k === 'm') { O.sound = !O.sound; save(); if (O.sound) beep(); }
  else if (k === 'r') reset();
  else if (k === 'g') openSetup();
  else if (k === 'p') S.snap = true;
  else if (k === 'f') flip();
  else if (k === 'x') { S.explode = !S.explode; S.mast = false; if (S.explode) { run('s'); S.queue = null; } }
  else if (S.dead || S.tipped) return;
  else if (S.explode) S.explode = false;
  else if (k === 'q') {
    if (!ver().timed) return say(`${O.version} has no route memory. timed commands arrived with the v3 firmware.`);
    S.queue = [...O.route]; S.queueLength = S.queue.length; run(S.queue.shift());
  } else {
    if (ver().single && 'ad'.includes(k)) return say('v1 cannot steer. one motor drives both sides.');
    S.queue = null; run(k);
  }
};
for (const host of [$('keys'), $('pad')]) for (const [k, label] of KEYS) {
  if (host.id === 'pad' && !'wasdqcpg'.includes(k)) continue;
  const b = document.createElement('button');
  b.type = 'button'; b.dataset.k = k;
  const kbd = document.createElement('kbd'); kbd.textContent = k;
  b.append(...(host.id === 'pad' ? [label] : [kbd, label]));
  b.onclick = e => { press(k); if (e.detail) b.blur(); };
  host.append(b);
}
const ARROWS = { ArrowUp: 'w', ArrowLeft: 'a', ArrowRight: 'd', ArrowDown: 's' };
const keyOf = e => ARROWS[e.key] || (e.key.length === 1 ? e.key.toLowerCase() : '');
addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || busy()) return;
  const k = keyOf(e);
  if (!KEYS.some(([key]) => key === k)) return;
  e.preventDefault();
  if (O.hold && 'wasd'.includes(k)) { if (!e.repeat) wake(); held.add(k); if (S.explode) S.explode = false; if (k === 's') press(k, e.repeat); }
  else press(k, e.repeat);
});
addEventListener('keyup', e => held.delete(keyOf(e)));
addEventListener('blur', () => held.clear());
const knob = $('stick').firstElementChild;
const nudge = e => {
  const b = $('stick').getBoundingClientRect(), x = (e.clientX - b.left)/b.width*2 - 1, y = (e.clientY - b.top)/b.height*2 - 1, d = max(1, hypot(x, y));
  Object.assign(stick, { on: true, x: x/d, y: y/d });
  knob.style.transform = `translate(${stick.x*b.width*.32}px,${stick.y*b.height*.32}px)`;
};
$('stick').addEventListener('pointerdown', e => { wake(); S.explode = false; $('stick').setPointerCapture(e.pointerId); nudge(e); });
$('stick').addEventListener('pointermove', e => { if (stick.on) nudge(e); });
for (const t of ['pointerup', 'pointercancel']) $('stick').addEventListener(t, () => { Object.assign(stick, { on: false, x: 0, y: 0 }); knob.style.transform = ''; });

// Motors only run forwards, so steering means slowing one side.
const mix = (f, t) => [clamp(f + t, 0, 1), clamp(f - t, 0, 1)];
let padButtons = [];
const pollPad = () => {
  const p = [...(navigator.getGamepads?.() || [])].find(g => g?.connected);
  if (!p) return null;
  const down = p.buttons.map(b => b.pressed);
  const hit = i => down[i] && !padButtons[i];
  if (!busy()) for (const [i, k] of [[0,'p'],[1,'s'],[2,'f'],[3,'c'],[8,'r'],[9,'g'],[4,'v'],[5,'x']]) if (hit(i)) press(k);
  padButtons = down;
  const x = abs(p.axes[0]) > .15 ? p.axes[0] : 0, y = p.axes[1] < -.15 ? -p.axes[1] : 0, f = max(y, p.buttons[7]?.value || 0);
  if (abs(p.axes[2]) > .15) orbit.a -= p.axes[2]*.03;
  if (abs(p.axes[3]) > .15) orbit.e = clamp(orbit.e + p.axes[3]*.02, .12, 1.35);
  return f || x ? mix(f, x*.9) : null;
};
const manual = pad => {
  if (pad) return pad;
  if (!O.hold) return null;
  if (stick.on) return stick.y > .5 ? [0, 0] : mix(max(0, -stick.y), stick.x*.9);
  const f = held.has('w'), a = held.has('a'), d = held.has('d');
  if (held.has('s') || !(f || a || d)) return null;
  return mix(f ? 1 : 0, ((d ? 1 : 0) - (a ? 1 : 0))*(f ? .7 : 1));
};
const orbit = { a: .75, e: .42, held: false };
canvas.addEventListener('pointerdown', e => { orbit.held = true; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', e => {
  if (!orbit.held) return;
  orbit.a -= e.movementX*.006; orbit.e = clamp(orbit.e + e.movementY*.005, .12, 1.35);
});
for (const t of ['pointerup', 'pointercancel']) canvas.addEventListener(t, () => { orbit.held = false; });

/* ---------- setup panel ---------- */
const radios = (host, name, list) => {
  for (const [k, { name: label, about }] of Object.entries(list)) {
    if (!about) continue;
    const l = document.createElement('label'), i = document.createElement('input'), s = document.createElement('small');
    Object.assign(i, { type: 'radio', name, value: k }); s.textContent = about; l.append(i, label, s); $(host).append(l);
  }
};
radios('versions', 'version', VERSIONS); radios('places', 'place', PLACES); radios('missions', 'mission', MISSIONS);
const form = $('form');
const lockMissions = () => { const own = VERSIONS[form.version.value].mission; for (const i of form.mission) i.disabled = !!own; };
form.addEventListener('change', e => {
  if (e.target.name === 'version') lockMissions();
  if (e.target.id === 'hold') { O.hold = e.target.checked; document.body.classList.toggle('hold', O.hold); held.clear(); }
  if (e.target.id === 'showmap') O.map = e.target.checked;
  if (e.target.id === 'snd') O.sound = e.target.checked;
  save();
});
$('route').addEventListener('input', e => {
  e.target.value = e.target.value.toLowerCase().replace(/[^wasd]/g, '');
  if (e.target.value) { O.route = e.target.value; save(); }
});
const openSetup = () => {
  for (const k of ['version', 'place', 'mission']) form[k].value = O[k];
  if (!MISSIONS[O.mission].about) form.mission.value = 'logs';
  $('hold').checked = O.hold; $('showmap').checked = O.map; $('snd').checked = O.sound; $('route').value = O.route;
  lockMissions(); held.clear();
  setup.returnValue = ''; setup.showModal();
};
setup.addEventListener('close', () => {
  if (setup.returnValue !== 'start') return;
  for (const k of ['version', 'place', 'mission']) if (form[k].value) O[k] = form[k].value;
  save(); reset();
});
for (const b of setup.querySelectorAll('[data-do]')) b.onclick = () => { setup.close(); press(b.dataset.do); };

/* ---------- the rover: Archie's CAD export, split into its moving parts ----------
   rover.bin is a copy of public/wires/rover.bin: vertex count (uint32), XYZ (float32),
   triangles (uint16), in millimetre-like CAD units with +y up and +z forward. */
const K = .0148, CX = -12.15, CZ = 15.6, AXLE = -23.6;
const X = z => (z - CZ)*K, Y = y => (y - AXLE)*K;      // CAD to rover space: x forward, y up from the axles
const R = 28.4*K, TRACK = 62*K, WX = [X(104.6), X(-1.3), X(-75)];
const PIVOT = Y(48.5), BOGIE = [X(-37), Y(11.1)], ARM = WX[0] - BOGIE[0], SPAN = WX[1] - WX[2];
const sides = [-1, 1].map(s => ({ s, y: [0, 0, 0] }));   // -1 is left
const parts = [];

// The export keeps separate solids separate, so connected triangles are one part.
const loadRover = async () => {
  const response = await fetch('rover.bin');
  if (!response.ok) throw new Error('rover.bin ' + response.status);
  const data = await response.arrayBuffer(), count = new Uint32Array(data, 0, 1)[0];
  const xyz = new Float32Array(data, 4, count*3), tri = new Uint16Array(data, 4 + count*12);
  const P = [], parent = [];
  for (let i = 0; i < count; i++) { P.push([X(xyz[i*3+2]), Y(xyz[i*3+1]), -(xyz[i*3] - CX)*K]); parent.push(i); }
  const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  for (let i = 0; i < tri.length; i += 3) { parent[find(tri[i])] = find(tri[i+1]); parent[find(tri[i+1])] = find(tri[i+2]); }
  const solids = new Map();
  for (let i = 0; i < tri.length; i += 3) {
    const k = find(tri[i]);
    let s = solids.get(k);
    if (!s) solids.set(k, s = { t: [], lo: [9, 9, 9], hi: [-9, -9, -9] });
    s.t.push(tri[i], tri[i+1], tri[i+2]);
    for (const v of [tri[i], tri[i+1], tri[i+2]]) P[v].forEach((c, a) => { s.lo[a] = min(s.lo[a], c); s.hi[a] = max(s.hi[a], c); });
  }
  const groups = new Map();
  for (const { t, lo, hi } of solids.values()) {
    const c = lo.map((v, a) => (v + hi[a])/2), d = lo.map((v, a) => (hi[a] - v)/K), side = c[2] < 0 ? 0 : 1;
    const near = (x, y) => hypot(c[0] - x, c[1] - y) < 3*K && abs(d[0] - d[1]) < 3 && d[0] < 60;
    const outer = abs(c[2]) > 40*K, wheel = WX.findIndex(x => near(x, 0));
    const gear = [X(69), BOGIE[0]].findIndex(x => near(x, BOGIE[1]));
    let key = 'body', extra = {};
    if (wheel >= 0) { key = `wheel${side}${wheel}`; extra = { kind: 'wheel', side, wheel, c: [WX[wheel], 0, 0] }; }
    else if (gear >= 0) { key = `gear${side}${gear}`; extra = { kind: 'gear', side, c: [gear ? BOGIE[0] : X(69), BOGIE[1], 0] }; }
    else if (outer && abs(c[1] - PIVOT) < 2*K && abs(d[1] - d[2]) < 3 && d[1] > 28) {
      const z = (side ? 1 : -1)*57.5*K; key = `worm${side}`; extra = { kind: 'worm', side, c: [0, PIVOT, z] };
    } else if (c[1] < 6*K && d[0] > 100) { key = `bogie${side}`; extra = { kind: 'bogie', side }; }
    else if (outer && (d[0] > 130 || c[1] < PIVOT + 4*K)) { key = `frame${side}`; extra = { kind: 'frame', side }; }
    if (!groups.has(key)) groups.set(key, { kind: 'body', ...extra, t: [] });
    const g = groups.get(key).t; for (const v of t) g.push(v);
  }
  for (const { t, ...part } of groups.values()) {
    const faces = new Float32Array(t.length*3), edges = new Map();
    t.forEach((v, i) => faces.set(P[v], i*3));
    for (let i = 0; i < t.length; i += 3) {
      const [a, b, c] = [t[i], t[i+1], t[i+2]], n = unit(cross(sub(P[b], P[a]), sub(P[c], P[a])));
      for (const [u, v] of [[a, b], [b, c], [c, a]]) {
        const k = min(u, v)*65536 + max(u, v), e = edges.get(k);
        if (e) e.n.push(n); else edges.set(k, { u, v, n: [n] });
      }
    }
    const lines = [];
    for (const { u, v, n } of edges.values()) {
      const smooth = n.length === 2 && dot(n[0], n[1]) > .77;    // under about 40 degrees
      if (smooth && dot(n[0], n[1]) > .9999) continue;
      const a = smooth ? n[0] : [0, 0, 0], b = smooth ? n[1] : a, m = P[u].map((q, i) => (q + P[v][i])/2);
      lines.push(...P[u], ...a, ...b, ...m, ...P[v], ...a, ...b, ...m);
    }
    const s = shape(faces, []);
    gl.bindVertexArray(s.l.vao); gl.bindBuffer(gl.ARRAY_BUFFER, s.l.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(lines), gl.STATIC_DRAW);
    for (let i = 0; i < 4; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 48, i*12); }
    s.l.n = lines.length/12;
    parts.push({ ...part, s });
  }
};

/* ---------- rocker-bogie: every wheel follows the ground on its own ---------- */
const settle = k => {
  const c = cos(S.yaw), n = sin(S.yaw);
  for (const side of sides) WX.forEach((lx, i) => {
    let top = -1e9;
    for (let d = -.36; d <= .37; d += .12) {
      const px = lx + d, pz = side.s*TRACK;
      top = max(top, ground(S.x + c*px + n*pz, S.z - n*px + c*pz) + Math.sqrt(R*R - d*d));
    }
    side.y[i] += (top - side.y[i])*k;
  });
  for (const side of sides) {
    const [f, m, r] = side.y, rear = r + (m - r)*(BOGIE[0] - WX[2])/SPAN, slope = (f - rear)/ARM;
    side.bogie = Math.atan((m - r)/SPAN);
    side.angle = Math.atan(slope);
    side.pivot = rear - slope*BOGIE[0] + PIVOT;
  }
  const [l, r] = sides;
  S.y = (l.pivot + r.pivot)/2; S.pitch = (l.angle + r.angle)/2; S.roll = atan2(r.pivot - l.pivot, 2*TRACK);
};

/* ---------- tracks and dust ---------- */
const MARKS = 1800, tracks = buffer(), dustBuffer = buffer(), dust = [];
gl.bindBuffer(gl.ARRAY_BUFFER, tracks.vbo); gl.bufferData(gl.ARRAY_BUFFER, MARKS*24, gl.DYNAMIC_DRAW);
let mark = 0, sinceMark = 0;
const wipeTracks = () => { mark = 0; sinceMark = 0; tracks.n = 0; dust.length = 0; };
const local = (x, z) => [S.x + cos(S.yaw)*x + sin(S.yaw)*z, S.z - sin(S.yaw)*x + cos(S.yaw)*z];
const leave = (dist, dt) => {
  sinceMark += dist;
  if (sinceMark > .17) {
    sinceMark = 0;
    for (const s of [-1, 1]) {
      const a = local(WX[2], s*(TRACK - .13)), b = local(WX[2] + .07, s*(TRACK + .13)), at = mark++ % MARKS;
      gl.bindBuffer(gl.ARRAY_BUFFER, tracks.vbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, at*24, new Float32Array([a[0], ground(...a)+.03, a[1], b[0], ground(...b)+.03, b[1]]));
      tracks.n = min(mark, MARKS)*2;
    }
  }
  const spin = (S.left + S.right)/2;
  if (spin > .1 && ver().speed > .1 && Math.random() < dt*place().dust*(14 + S.slip*70)) {
    const s = Math.random() < .5 ? -1 : 1, [x, z] = local(WX[2] - .3, s*TRACK);
    dust.push({ p: [x, ground(x, z) + .08, z], v: [-cos(S.yaw)*.6 + Math.random()*.6-.3, .5 + Math.random()*.7, sin(S.yaw)*.6 + Math.random()*.6-.3], t: .9 });
  }
  for (const d of dust) { d.t -= dt; d.v[1] -= 1.5*dt; d.p = d.p.map((q, i) => q + d.v[i]*dt); }
  while (dust.length && (dust[0].t <= 0 || dust.length > 240)) dust.shift();
};

/* ---------- simulation ---------- */
const step = (dt, pad = null) => {
  S.ex += ((S.explode ? 1 : 0) - S.ex)*(1 - Math.exp(-dt*5));
  if (S.explode || S.over) return;
  const V = ver(), P = place();
  S.grace -= dt; S.skip -= dt;
  let l = 0, r = 0;
  S.manual = false;
  if (!S.dead && !S.tipped) {
    const m = manual(pad);
    S.quiet += dt; S.timer -= dt;
    if (m) { [l, r] = m; S.manual = true; S.cmd = 's'; S.queue = null; S.quiet = 0; }
    else {
      if (S.cmd !== 's' && S.timer <= 0 || S.queue && S.cmd === 's' && S.timer < -.6) { if (S.queue?.length) run(S.queue.shift()); else { S.cmd = 's'; S.queue = null; } }
      if (V.timed && S.quiet > 30) { S.cmd = 's'; S.queue = null; }
      [, , l, r] = COMMANDS[S.cmd];
    }
    if (V.single) l = r = max(l, r);
  }
  if (V.skips && S.skip <= 0 && S.pitch > .2 && l + r > 1.2 && Math.random() < dt*(S.pitch - .12)*6) {
    S.skip = .32; S.skips++; tone(210, .06, .12, 'square'); S.bobV[1] -= .5;
    hint('skip', 'the gears skipped. steep climbs overload them, so try crossing the slope at an angle.');
  }
  if (S.skip > 0) { l *= .15; r *= .15; }
  if (V.flaky && noise(now*.7, 3) < .25) { l *= .25; r *= .25; }     // the v2 battery kept acting up
  const ease = 1 - Math.exp(-dt*4), grade = max(.5, 1 - max(0, S.pitch)*.8);
  S.left += (l*grade - S.left)*ease; S.right += (r*grade - S.right)*ease;
  const power = S.left + S.right, vl = S.left*V.speed, vr = S.right*V.speed;
  S.slip = power > .1 && V.speed > .1 ? clamp((S.pitch - P.grip)/.4, 0, .85) : 0;
  if (S.slip > .3) hint('slip', 'the wheels are slipping. go around the steep part, or keep creeping.');
  const v = (vl + vr)/2*(1 - S.slip), turn = (vr - vl)/(2*TRACK)*.75*(1 - S.slip*.4);
  const slide = power > .1 && V.speed > .1 ? max(0, abs(S.roll) - P.grip*1.1)*2.2*Math.sign(S.roll) : 0;
  S.yaw += turn*dt;
  S.x += (cos(S.yaw)*v - sin(S.yaw)*slide)*dt; S.z -= (sin(S.yaw)*v + cos(S.yaw)*slide)*dt;
  for (const o of props) {
    const d = hypot(S.x - o.x, S.z - o.z), reach = o.r + 1.5;
    if (d < reach && d > .01) { S.x = o.x + (S.x - o.x)/d*reach; S.z = o.z + (S.z - o.z)/d*reach; }
  }
  S.spinL += vl/R*dt; S.spinR += vr/R*dt;
  [S.left, S.right].forEach((q, i) => { S.worm[i] += q*dt*(O.version === 'v2' ? 14 : V.speed/R*5); });  // slowed so you can see it turn
  S.driven += v*dt;
  if (power > .05) S.going = true;
  if (S.going && !S.dead) S.time += dt;

  // Battery: climbing and wheelspin cost extra. Pads charge a parked rover.
  const cost = power*V.drain*(1 + max(0, S.pitch)*3 + S.slip)*dt;
  S.used += cost; S.battery = max(0, S.battery - cost);
  S.charging = !S.dead && !S.tipped && power < .05 && S.battery < 100 && pads.some(p => hypot(p.x-S.x, p.z-S.z) < 1.8);
  if (S.charging) { S.battery = min(100, S.battery + 9*dt); hint('charge', 'charging. stay parked on the pad for as long as you need.'); }
  if (S.battery < 35) hint('dark', 'getting dark. headlights on. the squares on the map are charging pads.');
  if (S.battery === 0 && !S.dead) {
    S.dead = true; S.cmd = 's'; S.queue = null;
    say('"my battery is low and it\u2019s getting dark"', [['recharge and start over', reset]]);
  }

  const y0 = S.y;
  settle(1 - Math.exp(-dt*18));
  // The chassis rides on its suspension, so it lags behind bumps and starts.
  if (!calm) {
    const vy = (S.y - y0)/dt, ay = clamp((vy - S.vy)/dt, -25, 25), acc = clamp((v - S.v)/dt, -4, 4);
    S.vy = vy;
    [-ay*.45, acc*.35, turn*v*.6].forEach((push, i) => {
      S.bobV[i] += (push - 95*S.bob[i] - 7*S.bobV[i])*dt;
      S.bob[i] = clamp(S.bob[i] + S.bobV[i]*dt, -.07, .07);
    });
  }
  S.v = v;
  if (V.speed > .1) leave(v*dt, dt);

  if (!S.tipped && abs(S.roll) < .3 && abs(S.pitch) < .35) S.safe = [S.x, S.z, S.yaw];
  if (abs(S.roll) > .36) hint('lean', 'careful. lean much further and it will roll over.');
  if (!S.tipped && S.grace < 0 && abs(S.roll + S.bob[2]) > .46) {
    S.tipped = Math.sign(S.roll); S.tips++; S.cmd = 's'; S.queue = null; S.leanV = .6; tone(60, .4, .2, 'square');
    say('rolled over.', [['flip upright', flip]]);
  }
  if (S.tipped) { S.leanV += 4*dt; S.lean += S.tipped*S.leanV*dt; if (abs(S.lean) > 1.55) { S.lean = 1.55*S.tipped; S.leanV *= -.25; } }
  else { S.leanV = 0; S.lean *= Math.exp(-dt*7); }

  if (!S.trail.length || hypot(S.x - S.trail.at(-1)[0], S.z - S.trail.at(-1)[1]) > .6) { S.trail.push([S.x, S.z]); if (S.trail.length > 900) S.trail.shift(); }
  progress(dt);
};
const progress = dt => {
  const kind = mission(), t = objective();
  if (S.dead || S.over) return;
  if (kind === 'line' && S.driven >= 50) return finish('50 m test passed');
  if (kind === 'mm' && S.driven >= .01) return finish('10 mm. it counts');
  if (kind === 'trial' && S.going) { while (S.path.length*.1 <= S.time && S.path.length < 4000) S.path.push([S.x, S.z, S.yaw, S.y, S.pitch, S.roll].map(n => round(n*100)/100)); }
  if (!t) return;
  const near = hypot(t.x - S.x, t.z - S.z);
  if (kind === 'logs' && near < 2.2) { t.done = true; beep(); say(LOGS[t.i]); }
  if (kind === 'trial' && near < 2.2) { t.done = true; tone(182, .12); }
  if (kind === 'samples') {
    S.still = near < 2.6 && S.left + S.right < .06 ? S.still + dt : 0;
    if (S.still > 2) { t.done = true; S.still = 0; tone(273, .2); say(`sample ${targets.filter(q => q.done).length}/${targets.length} collected.`); }
  }
  if (targets.every(q => q.done)) {
    if (kind === 'trial') {
      const best = O.best[O.place], record = !best || S.time < best.t;
      if (record) { O.best = { ...O.best, [O.place]: { t: S.time, path: S.path } }; save(); }
      finish(record ? best ? 'new best time' : 'first time set' : 'finished', best?.t);
    } else finish({ logs: 'all five logs recovered', samples: 'every sample collected', photos: 'four for four' }[kind]);
  }
};

/* ---------- finish screen ---------- */
const mmss = t => `${floor(t/60)}:${(t%60).toFixed(1).padStart(4, '0')}`;
const distance = () => O.version === 'v2' ? `${(S.driven*1000).toFixed(1)} mm` : `${S.driven.toFixed(1)} m`;
const finish = (title, was) => {
  S.over = true; S.cmd = 's'; S.queue = null; S.mast = false; S.left = S.right = 0; tone(136.7, .5);
  S.result = { title, stats: [['rover', O.version], ['place', place().name], ['time', mmss(S.time)], ['driven', distance()], ['battery used', `${round(S.used)}%`], ['gear skips', `${S.skips}`], ['rolled over', `${S.tips}`], ...(was ? [['previous best', mmss(was)]] : [])] };
};
const showFinish = () => {   // runs straight after a frame is drawn, while its pixels are readable
  const { title, stats } = S.result, c = $('card').getContext('2d'), k = max(1200/canvas.width, 630/canvas.height);
  S.result = null;
  c.fillStyle = '#000'; c.fillRect(0, 0, 1200, 630);
  c.drawImage(canvas, 1200 - canvas.width*k + max(0, (canvas.width*k - 1200)/2) + (W > H ? 170 : 0), (630 - canvas.height*k)/2, canvas.width*k, canvas.height*k);
  const g = c.createLinearGradient(0, 0, 760, 0); g.addColorStop(0, '#000'); g.addColorStop(.55, '#000d'); g.addColorStop(1, '#0000');
  c.fillStyle = g; c.fillRect(0, 0, 1200, 630);
  c.strokeStyle = '#fff'; c.lineWidth = 1.6; c.font = '700 64px "Courier New", monospace';
  let line = '', y = 104;
  for (const w of [...title.toUpperCase().split(' '), null]) {
    if (w === null || c.measureText(line + w).width > 600) { c.strokeText(line.trim(), 52, y); y += 66; line = ''; }
    if (w) line += w + ' ';
  }
  c.font = '25px plex, "Courier New", monospace'; y += 6;
  for (const [a, b] of stats.slice(0, 6)) { c.fillStyle = '#aaa'; c.fillText(a, 54, y); c.fillStyle = '#fff'; c.fillText(b, 270, y); y += 37; }
  c.fillStyle = '#e0342c'; c.font = '46px stencil, sans-serif'; c.fillText('aii3.org', 52, 586);
  $('finish-title').textContent = title;
  $('stats').replaceChildren(...stats.flatMap(([a, b]) => [Object.assign(document.createElement('dt'), { textContent: a }), Object.assign(document.createElement('dd'), { textContent: b })]));
  const algae = mission() === 'samples';
  $('buy').textContent = algae ? 'see the algae grower' : 'get this rover'; $('buy').href = algae ? '../products/aquaphyto/' : '../products/aii3-rover/';
  finishBox.showModal();
};
const cardFile = () => new Promise(done => $('card').toBlob(b => done(new File([b], 'aii3-rover-run.png', { type: 'image/png' }))));
$('save').onclick = async () => {
  const url = URL.createObjectURL(await cardFile());
  Object.assign(document.createElement('a'), { href: url, download: 'aii3-rover-run.png' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
};
try { $('share').hidden = !navigator.canShare?.({ files: [new File(['x'], 'x.png', { type: 'image/png' })] }); } catch { /* no file sharing here */ }
$('share').onclick = async () => { try { await navigator.share({ files: [await cardFile()], title: 'aii3 rover', text: 'I drove the aii3 rover' }); } catch { /* cancelled */ } };
$('again').onclick = () => finishBox.close();
$('other').onclick = () => { finishBox.close(); openSetup(); };
finishBox.addEventListener('close', reset);

/* ---------- drawing ---------- */
let W = 1, H = 1, cols = 0, rows = 0, chaseYaw = .1, camY = null, VP = null, camera = [0, 0, 0];
const small = document.createElement('canvas'), ctx = small.getContext('2d', { willReadFrequently: true });
const resize = () => {
  const r = min(devicePixelRatio || 1, 2);
  W = max(1, view.clientWidth); H = max(1, view.clientHeight);
  canvas.width = round(W*r); canvas.height = round(H*r);
  gl.viewport(0, 0, canvas.width, canvas.height);
  cols = floor(W/6.001); rows = floor(H/10);
  small.width = max(1, cols); small.height = max(1, rows);
};
new ResizeObserver(resize).observe(view);

const bodyMatrix = p => {
  const root = chain(move(p.x, 0, p.z), rotY(p.yaw)), y0 = p.y - PIVOT - R, edge = p.lean > 0 ? -1.1 : 1.1;
  return chain(root, ...(p.lean ? [move(0, y0, edge), rotX(-p.lean), move(0, -y0, -edge)] : []), move(0, p.y, 0), rotZ(p.pitch), rotX(-p.roll));
};
const about = (m, [x, y, z], turn) => chain(m, move(x, y, z), turn, move(-x, -y, -z));
// How far each kind of part travels in the exploded view: sideways, up.
const APART = { body: [0, 1.5], frame: [.75, .25], bogie: [1.35, -.05], worm: [1.5, .75], gear: [2.1, .15], wheel: [2.1, -.1] };
const rover = (p, ink = 1) => {
  const base = bodyMatrix(p), drop = move(0, -PIVOT, 0), bob = p.bob || [0, 0, 0], ex = p.ex || 0;
  const rest = chain(base, move(0, bob[0], 0), rotZ(bob[1]), rotX(bob[2]), drop);
  const frames = p.arms.map(s => chain(base, rotZ(s.angle - p.pitch), drop));
  const bogies = p.arms.map((s, i) => about(frames[i], [...BOGIE, 0], rotZ(s.bogie - s.angle)));
  for (const { kind, side, wheel, c, s } of parts) {
    const spin = (side ? p.spinR : p.spinL) || 0, [out, up] = APART[kind];
    let m = kind === 'body' ? rest : kind === 'bogie' || wheel ? bogies[side] : frames[side];
    if (ex > .001) m = mul(m, move(0, up*ex, out*ex*(side ? 1 : -1)));
    if (kind === 'wheel') m = about(m, c, rotZ(-spin));
    if (kind === 'gear') m = about(m, c, rotZ(spin));
    if (kind === 'worm') m = about(m, c, rotX(p.worm?.[side] || 0));
    draw(s, m, ink);
  }
};
const flat = p => ({ ...p, arms: [{ angle: p.pitch, bogie: p.pitch }, { angle: p.pitch, bogie: p.pitch }] });
const clip = ([x, y, z]) => [0, 1, 3].map(i => VP[i]*x + VP[4+i]*y + VP[8+i]*z + VP[12+i]);
const sky = (dir, r, ink) => {
  const z = unit(dir), x = unit(cross([0, 1, 0], z)), y = cross(z, x), p = camera.map((c, i) => c + z[i]*85);
  draw(ring, new Float32Array([x[0]*r,x[1]*r,x[2]*r,0, y[0]*r,y[1]*r,y[2]*r,0, z[0],z[1],z[2],0, p[0],p[1],p[2],1]), ink);
};
const pole = (x, z, h, r, ink) => { const y = ground(x, z); draw(tube, between([x, y, z], [x, y + h, z], r), ink); };
const cube = (x, y, z, w, h, d, turn, ink) => draw(box, chain(move(x, y, z), rotY(turn), size(w, h, d)), ink);
const drawTarget = (t, live) => {
  const { x, z, i, done } = t, y = ground(x, z), kind = mission(), pulse = live && !calm ? .7 + .3*sin(now*4) : live ? 1 : .45;
  if (kind === 'photos') {
    const ink = done ? .45 : 1;
    if (i === 0) cube(x, y + 1.9, z, .5, 3.8, 1.7, .5, ink);
    if (i === 1) { pole(x, z, 2.6, .07, ink); draw(tube, chain(move(x, y + 2.8, z), rotZ(.8), size(1, .22, 1)), ink); draw(tube, chain(move(x, y + 2.8, z), rotZ(.8), move(0, .5, 0), size(.05, 1, .05)), ink); }
    if (i === 2) rover(flat({ x, z, yaw: 2.2, y: y + PIVOT + R, pitch: .05, roll: 0, lean: 1.55 }), ink*.8);
    if (i === 3) [[1.1, .5, .3], [.85, .4, 1.1], [.6, .35, .2], [.35, .3, .8]].reduce((h, [w, t2, turn]) => { cube(x, h + t2/2, z, w, t2, w*.8, turn, ink); return h + t2; }, y);
    return;
  }
  if (done) return;
  if (kind === 'logs') { pole(x, z, live ? 5 : 1.6, .03, pulse); cube(x, y + 1.6, z, .45, .45, .45, now, pulse); }
  if (kind === 'trial') {
    const from = i > 1 ? targets[i-2] || targets[0] : { x: START[0], z: START[1] }, d = unit([x - from.x, 0, z - from.z]), a = [x - d[2]*2.1, z + d[0]*2.1], b = [x + d[2]*2.1, z - d[0]*2.1], top = y + 3;
    draw(tube, between([a[0], ground(...a), a[1]], [a[0], top, a[1]], .06), pulse); draw(tube, between([b[0], ground(...b), b[1]], [b[0], top, b[1]], .06), pulse);
    draw(tube, between([a[0], top, a[1]], [b[0], top, b[1]], .06), pulse);
  }
  if (kind === 'samples') {
    draw(tube, between([x, y, z], [x, y + .75, z], .34), pulse); draw(tube, between([x, y + .75, z], [x, y + 1.05, z], .13), pulse);
    const lvl = live ? clamp(S.still/2, 0, 1) : 0;
    draw(tube, between([x, y + .02, z], [x, y + .1 + .6*(1 - lvl), z], .27), pulse*.7);
    if (live) pole(x, z, 4.5, .015, pulse*.6);
  }
};
const RAMP = ' ..::--==++**##%@@';
const night = () => S.dead ? 1 : clamp((45 - S.battery)/35, 0, 1);
const signal = () => place().jammed ? .16 : clamp(1.05 - hypot(S.x - START[0], S.z - START[1])/85, .12, 1);
const mastPoint = (m, x, y) => point(m, [X(152) + x, Y(141) + y, -(-23.8 - CX)*K]);   // just in front of the CAD camera head
const render = dt => {
  buildLand(S.x, S.z);
  let turn = S.yaw - chaseYaw; turn = atan2(sin(turn), cos(turn));
  chaseYaw += turn*(1 - Math.exp(-dt*1.6));
  const me = { ...S, arms: sides }, head = mul(bodyMatrix(me), move(0, -PIVOT, 0));
  let eye, at, fov = .85;
  if (S.mast) { eye = mastPoint(head, 0, 0); at = mastPoint(head, 5, -.9); fov = 1.15; camY = null; }
  else {
    const a = chaseYaw + PI + orbit.a, d = (W < H ? 10.4 : 7.2)*(1 + S.ex*.45), base = S.y + .15 + S.ex*.8;
    camY = camY === null ? base : camY + (base - camY)*(1 - Math.exp(-dt*5));
    eye = [S.x + cos(a)*cos(orbit.e)*d, camY + sin(orbit.e)*d, S.z - sin(a)*cos(orbit.e)*d];
    eye[1] = max(eye[1], ground(eye[0], eye[2]) + .7);
    at = [S.x, camY - (W < H ? .6 : H < 500 ? .1 : .45), S.z];
  }
  camera = eye;
  gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  VP = mul(perspective(W < H ? fov*1.15 : fov, W/H, .1, 200), look(eye, at));
  gl.uniformMatrix4fv(U.vp, false, VP); gl.uniform3fv(U.eye, eye);
  const n = night(), dim = (1 - n*.68)*(1 - S.ex*.6), lit = S.battery < 35 && !S.dead ? 1 : 0;
  const beam = sub(mastPoint(head, 6, -1.7), mastPoint(head, 0, 0));
  gl.uniform3fv(U.lamp, mastPoint(head, -.3, -.4)); gl.uniform3fv(U.lampDir, unit(beam)); gl.uniform1f(U.lampOn, 0);

  gl.uniform1f(U.fog, 1e6); gl.uniform1f(U.shade, 0); gl.uniform1f(U.ink, .35 + n*.5);
  gl.uniformMatrix4fv(U.m, false, move(...eye));
  gl.bindVertexArray(stars.vao); gl.drawArrays(gl.POINTS, 0, stars.n);
  const sun = (S.battery - 30)/70;                    // the sun sets as the battery drains
  if (sun > 0) sky([.7, .06 + sun*.42, -.5], O.place === 'mars' ? 3 : 5, min(1, sun*4)*.8);
  if (place().moons) { sky([-.6, .5, -.4], 2.6, .8); sky([.2, .75, .7], 1.4, .8); }

  gl.uniform1f(U.fog, FOG*(1 - n*.3)); gl.uniform1f(U.lampOn, lit);
  draw(land, move(0, 0, 0), (ascii ? .16 : .36)*dim, .2*dim);
  gl.uniform1f(U.shade, 0); gl.uniformMatrix4fv(U.m, false, move(0, 0, 0));
  if (tracks.n) { gl.uniform1f(U.ink, .75*dim); gl.bindVertexArray(tracks.vao); gl.drawArrays(gl.LINES, 0, tracks.n); }
  if (dust.length) { fill(dustBuffer, dust.flatMap(d => d.p)); gl.uniform1f(U.ink, .6); gl.bindVertexArray(dustBuffer.vao); gl.drawArrays(gl.POINTS, 0, dustBuffer.n); }
  gl.uniform1f(U.lampOn, 0); gl.uniform1f(U.fog, FOG*2.4);
  for (const p of pads) {
    const y = ground(p.x, p.z), here = S.charging && hypot(p.x-S.x, p.z-S.z) < 1.8;
    draw(box, chain(move(p.x, y + .02, p.z), size(2.6, .1, 2.6)), here ? 1 : .6);
    draw(tube, between([p.x+1.5, ground(p.x+1.5, p.z+1.5), p.z+1.5], [p.x+1.5, y+1.7, p.z+1.5], .07), .7);
    cube(p.x+1.5, y+1.8, p.z+1.5, .5, .35, .2, .8, here && !calm ? .6 + .4*sin(now*9) : .8);
  }
  for (const o of props) cube(o.x, ground(o.x, o.z) + o.h/2, o.z, o.w, o.h, o.w, 0, .7);
  if (O.place === 'field' && props.length === 2) { const [a, b] = props, y = ground(a.x, a.z) + 2.4; draw(tube, between([a.x, y, a.z], [b.x, y, b.z], .08), .7); }
  if (O.place === 'carpet') cube(START[0] + 18, 11.4, START[1] + 2, 15, .5, 17, 0, .7);
  const goal = objective();
  for (const t of targets) drawTarget(t, t === goal);
  gl.uniform1f(U.fog, 1e6);
  const best = mission() === 'trial' && O.best[O.place]?.path;
  if (best?.length > 1 && !S.over) {
    const f = min(best.length - 1.001, S.time*10), a = best[floor(f)], b = best[floor(f)+1], g = a.map((q, i) => q + (i === 2 ? atan2(sin(b[i]-q), cos(b[i]-q)) : b[i]-q)*(f%1));
    if (hypot(g[0]-S.x, g[1]-S.z) > .5) rover(flat({ x: g[0], z: g[1], yaw: g[2], y: g[3], pitch: g[4], roll: g[5], spinL: S.time*4, spinR: S.time*4 }), .3);
  }
  rover(me);
  if (S.snap) { S.snap = false; photo(); }
  if (S.result) showFinish();
  if (ascii) {
    ctx.drawImage(canvas, 0, 0, cols, rows);
    const px = ctx.getImageData(0, 0, small.width, small.height).data;
    let out = '';
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) out += RAMP[min(RAMP.length-1, floor(px[(y*cols+x)*4]/255*1.25*RAMP.length))];
      out += '\n';
    }
    pre.textContent = out;
  }
  labels(head);
};

/* ---------- photos, labels, camera static and map ---------- */
const photo = () => {
  const link = $('shot');
  link.href = link.firstElementChild.src = canvas.toDataURL('image/png'); link.hidden = false; S.shotAt = now;
  tone(900, .05, .08, 'square');
  if (mission() !== 'photos') return;
  if (!S.mast) return say('nice, but the hunt needs the mast camera. switch to the camera first.');
  const seen = targets.filter(t => !t.done).find(t => {
    const y = ground(t.x, t.z) + 1.2, [cx, cy, w] = clip([t.x, y, t.z]);
    if (w < 1.5 || w > 14 || abs(cx/w) > .7 || abs(cy/w) > .9) return false;
    for (let k = .1; k < .85; k += .05) { const p = camera.map((c, i) => c + ([t.x, y, t.z][i] - c)*k); if (ground(p[0], p[2]) > p[1]) return false; }
    return true;
  });
  if (!seen) return say('nothing on the list in that one. get closer and centre it.');
  seen.done = true; say(`got ${SIGHTS[seen.i]}. ${targets.filter(t => t.done).length} of ${targets.length}.`);
};
const NAMES = [['body', 'chassis'], ['frame', 'side frame'], ['worm', 'worm shaft'], ['gear', 'gear'], ['bogie', 'bogie'], ['wheel', 'wheel']].map(([kind, text]) => {
  const e = document.createElement('span'); e.textContent = text; e.hidden = true; $('names').append(e); return { kind, e };
});
const labels = head => {
  const on = S.ex > .6 && !ascii, side = sin(orbit.a) > 0 ? 1 : 0;   // label the side facing the camera
  for (const { kind, e } of NAMES) {
    e.hidden = !on; if (!on) continue;
    const [out, up] = APART[kind], s = side ? 1 : -1, z = kind === 'body' ? 0 : s*(TRACK + out*S.ex + .1);
    const at = { body: [0, 2.9], frame: [.4, 1.9], worm: [-.9, 1.2], gear: [X(69), BOGIE[1]], bogie: [BOGIE[0], .25], wheel: [WX[2], 0] }[kind];
    const [x, y, w] = clip(point(head, [at[0], at[1] + up*S.ex, z]));
    e.style.transform = `translate(${round((x/w + 1)/2*W)}px,${round((1 - y/w)/2*H)}px) translate(-50%,-50%)`;
  }
};
const fx = $('fx'), fxc = fx.getContext('2d'), snow = fxc.createImageData(192, 108);
let fxAt = 0;
const interference = () => {
  fx.hidden = !S.mast || busy();
  if (fx.hidden || now - fxAt < (calm ? .8 : .08)) return;
  fxAt = now;
  const q = signal(), lost = noise(now*.45, 7) > .35 + q*.6, bar = (now*23)%130;
  for (let i = 0; i < 192*108; i++) {
    const y = floor(i/192), v = Math.random()*150;
    snow.data[i*4] = snow.data[i*4+1] = snow.data[i*4+2] = v;
    snow.data[i*4+3] = lost ? 205 : (1 - q)*(abs(y - bar) < 7 ? 150 : 70);
  }
  fxc.putImageData(snow, 0, 0); S.lost = lost;
};
const map = $('map'), mc = map.getContext('2d');
let mapAt = 0;
const drawMap = () => {
  map.hidden = !O.map || S.explode || O.version === 'v2';
  if (map.hidden || now - mapAt < .1) return;
  mapAt = now;
  const n = 150, k = 1.75, q = min(2, devicePixelRatio || 1), at = (x, z, edge) => { const c = v => edge ? clamp(v, 6, n-6) : v; return [c(n/2 + (x - S.x)*k), c(n/2 + (z - S.z)*k)]; };
  if (map.width !== n*q) map.width = map.height = n*q;
  mc.setTransform(q, 0, 0, q, 0, 0); mc.clearRect(0, 0, n, n);
  mc.strokeStyle = '#999'; mc.lineWidth = 1; mc.beginPath(); S.trail.forEach(([x, z], i) => mc[i ? 'lineTo' : 'moveTo'](...at(x, z))); mc.stroke();
  mc.strokeStyle = '#fff';
  for (const p of pads) { const [x, y] = at(p.x, p.z); mc.strokeRect(x-3.5, y-3.5, 7, 7); }
  const goal = objective();
  for (const t of targets) { if (t.done) continue; const [x, y] = at(t.x, t.z, t === goal); mc.beginPath(); mc.arc(x, y, t === goal ? 4 : 2.5, 0, 7); if (t === goal) { mc.fillStyle = '#fff'; mc.fill(); } else mc.stroke(); }
  mc.save(); mc.translate(n/2, n/2); mc.rotate(-S.yaw); mc.beginPath(); mc.moveTo(8, 0); mc.lineTo(-5, 5); mc.lineTo(-2, 0); mc.lineTo(-5, -5); mc.closePath(); mc.fillStyle = '#ff493d'; mc.fill(); mc.restore();
};

/* ---------- readouts ---------- */
const deg = r => `${round(r*180/PI)}\u00b0`;
const set = (id, t) => { const e = $(id); if (e.textContent !== t) e.textContent = t; };
const buttons = [...document.querySelectorAll('[data-k]')];
const status = () => {
  if (S.dead) return 'no power';
  if (S.tipped) return 'rolled over';
  if (S.explode) return 'exploded view';
  if (S.skip > 0) return 'gear skip';
  if (S.manual) return 'manual';
  if (S.charging) return 'charging';
  if (S.cmd === 's') return S.queue ? 'route: stop' : 'stopped';
  return `${S.queue ? `route ${S.queueLength - S.queue.length}/${S.queueLength}: ` : ''}${COMMANDS[S.cmd][0]}${ver().timed ? ` ${max(0, S.timer).toFixed(1)} s` : ', on'}`;
};
const hud = () => {
  set('thr', `${round((S.left+S.right)*50)}%`); set('bat', `${Math.ceil(S.battery)}%`); set('dst', distance());
  set('slp', `${round(S.slip*100)}%`); set('tlt', `${deg(S.pitch)} / ${deg(S.roll)}`);
  set('dog', !ver().timed ? 'none' : S.quiet > 30 || S.dead ? 'cut' : `${Math.ceil(30 - S.quiet)} s`);
  set('cmd', `> ${status()}${mission() === 'trial' ? `  ${mmss(S.time)}` : ''}${S.mast ? `  wifi ${S.lost ? 'lost' : `${round(signal()*100)}%`}` : ''}`);
  const t = objective(), kind = mission(), n = targets.length;
  if (t) {
    const a = atan2(-(t.z-S.z), t.x-S.x) - S.yaw, d = round(atan2(sin(a), cos(a))*180/PI), k = targets.filter(q => q.done).length + 1;
    set('nav', `${{ logs: 'log', trial: 'gate', samples: 'sample', photos: 'photo' }[kind]} ${k}/${n}: ${round(hypot(t.x-S.x, t.z-S.z))} m, ${abs(d) < 6 ? 'dead ahead' : `${abs(d)}\u00b0 ${d > 0 ? 'left' : 'right'}`}`);
  } else set('nav', kind === 'line' ? `${S.driven.toFixed(1)} / 50 m` : kind === 'mm' ? `${(S.driven*1000).toFixed(2)} / 10 mm` : '');
  const on = { q: !!S.queue, c: S.mast, v: ascii, m: O.sound, x: S.explode };
  for (const e of buttons) {
    const k = e.dataset.k, lit = k in on ? on[k] : k === S.cmd && !S.manual;
    e.classList.toggle('on', lit);
    if ('cvmx'.includes(k)) e.setAttribute('aria-pressed', lit);
  }
};

let last = 0;
const frame = t => {
  const dt = clamp((t - last)/1000 || .016, .001, .05), pad = pollPad(), paused = busy() || document.hidden;
  last = t; now += dt;
  if (!paused) {
    step(dt, pad);
    if (logTimer !== Infinity && !log.matches(':hover,:focus-within') && (logTimer -= dt) < 0) { log.classList.add('min'); logTimer = Infinity; }
  }
  if (!$('shot').hidden && now - S.shotAt > 8) $('shot').hidden = true;
  if (!paused || S.result) render(dt);
  hum(paused); interference(); drawMap(); hud();
  requestAnimationFrame(frame);
};
document.addEventListener('visibilitychange', () => { if (document.hidden) hum(true); });
document.body.classList.toggle('hold', O.hold);
for (const f of ['46px stencil', '25px plex']) document.fonts?.load(f).catch(() => {});   // the share card draws with these
resize(); reset(); requestAnimationFrame(frame);
loadRover().catch(e => { console.error(e); say('the rover model did not load. refresh to try again.'); });
// Poke at it from the console. rover.tick(5) fast-forwards five seconds.
window.rover = Object.assign(S, { parts, options: O, objective, tick: s => { for (let i = 0; i < s*60; i++) { now += 1/60; step(1/60); } } });
})();
