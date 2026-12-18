// Kashi — fond animé de la page des paroles (WebGL).
// Trois couches dans un seul shader, rendu en basse résolution puis agrandi
// (le fond est flou par nature : c'est invisible et beaucoup plus léger) :
//   • pochette vivante : la pochette géante, floutée, qui tourne, respire et ondule ;
//   • formes en mouvement : trois grandes formes aux couleurs de la pochette, qui dérivent et se déforment ;
//   • ondes : un anneau de lumière part de chaque nouvelle ligne chantée, une pulsation à chaque mot.
// La luminosité finale est verrouillée autour de celle de la couleur de fond, pour que le texte
// blanc et l'encre foncée des lignes à venir restent lisibles quoi qu'il arrive.
// Le grain et le balayage de lumière sont des calques CSS au-dessus (voir lyrics.css).

import { fromHex, TEX_SIZE } from './color.js';

const MAX_RIPPLES = 4;
const FADE_MS = 1600; // fondu entre deux titres
const MAX_W = 480; // largeur de rendu maximale (le canvas est agrandi en CSS ; le fond est flou)
const FRAME_MS = 33; // ~30 images/s : largement assez pour un fond aussi lent

const VERT = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 v_uv;
uniform vec2 u_res;
uniform float u_time;
uniform float u_mix;            // 0 → scène A, 1 → scène B
uniform sampler2D u_texA;
uniform sampler2D u_texB;
uniform float u_hasA;
uniform float u_hasB;
uniform vec3 u_bgA;
uniform vec3 u_bgB;
uniform vec3 u_palA[3];
uniform vec3 u_palB[3];
uniform vec4 u_rip[${MAX_RIPPLES}]; // x, y (0–1), départ (s), force
uniform float u_pulse;
uniform float u_cover;          // poids de la pochette vivante
uniform float u_shapes;         // poids des formes

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; }
  return v;
}
vec2 rot(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 toLinear(vec3 c) { return pow(c, vec3(2.2)); }

// la pochette, agrandie, qui tourne lentement, respire et ondule
vec3 cover(sampler2D tex, vec2 p, float t) {
  float s = 0.48 + 0.06 * sin(t * 0.19);
  vec2 q = rot(p, t * 0.03) * s;
  vec2 w = vec2(fbm(q * 2.4 + vec2(t * 0.05, 0.0)), fbm(q * 2.4 + vec2(7.3, -t * 0.045))) - 0.5;
  q += w * 0.38;
  return toLinear(texture2D(tex, q + 0.5).rgb);
}

// trois grandes formes molles aux couleurs de la palette
vec3 shapes(vec2 p, float t, vec3 base, vec3 c0, vec3 c1, vec3 c2, float aspect) {
  vec3 col = base;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    vec2 c = vec2(0.55 * aspect * sin(t * (0.050 + fi * 0.017) + fi * 2.1),
                  0.42 * cos(t * (0.043 + fi * 0.013) + fi * 1.3));
    float r = 0.42 + 0.07 * sin(t * 0.21 + fi * 1.7);
    vec2 d = p - c;
    d += (vec2(fbm(p * 1.4 + fi * 3.1 + t * 0.035), fbm(p * 1.4 - fi * 2.3 - t * 0.04)) - 0.5) * 0.55;
    float m = smoothstep(r, r * 0.1, length(d));
    vec3 pc = i == 0 ? c0 : (i == 1 ? c1 : c2);
    col = mix(col, pc, m * 0.8);
  }
  return col;
}

void main() {
  float aspect = u_res.x / u_res.y;
  vec2 uv = v_uv;
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);
  float t = u_time;

  // ondes : anneaux qui partent des lignes chantées et déforment légèrement le fond
  float ring = 0.0; // somme des anneaux à cet endroit
  vec2 disp = vec2(0.0);
  for (int i = 0; i < ${MAX_RIPPLES}; i++) {
    vec4 r = u_rip[i];
    float age = t - r.z;
    if (r.w <= 0.0 || age < 0.0 || age > 5.0) continue;
    vec2 d = p - vec2((r.x - 0.5) * aspect, r.y - 0.5);
    float dist = length(d);
    float k = exp(-pow((dist - age * 0.42) * 4.2, 2.0)) * exp(-age * 0.7) * r.w;
    ring += k;
    disp += d / max(dist, 0.001) * k * 0.05;
  }
  vec2 q = p - disp;

  vec3 bg = mix(u_bgA, u_bgB, u_mix);
  vec3 covA = u_hasA > 0.5 ? cover(u_texA, q, t) : u_bgA;
  vec3 covB = u_hasB > 0.5 ? cover(u_texB, q, t) : u_bgB;
  vec3 cov = mix(covA, covB, u_mix);
  // on garde la teinte de la pochette mais pas sa luminosité (pochettes très claires ou très sombres)
  cov = clamp(cov / max(lum(cov), 0.002) * lum(bg), 0.0, 1.0);
  vec3 col = mix(bg, cov, 0.6 * u_cover);

  vec3 c0 = mix(u_palA[0], u_palB[0], u_mix);
  vec3 c1 = mix(u_palA[1], u_palB[1], u_mix);
  vec3 c2 = mix(u_palA[2], u_palB[2], u_mix);
  col = mix(col, shapes(q, t, col, c0, c1, c2, aspect), u_shapes);

  // l'onde : une vague de couleur (teinte la plus vive de la pochette) et de lumière
  vec3 wave = c0 / max(lum(c0), 0.002) * lum(col) * 1.9;
  col = mix(col, wave, clamp(ring * 0.75, 0.0, 0.7));
  // pulsation des mots
  col *= 1.0 + ring * 0.35 + u_pulse * 0.08;

  // verrou de luminosité : le texte doit rester lisible partout.
  // Les ondes ont droit à un peu plus de lumière, sans jamais passer sous 4:1 de contraste avec le blanc.
  float target = lum(bg);
  float l = lum(col);
  float hiLum = min(target * (1.42 + ring * 0.6), 0.21);
  col *= clamp(l, target * 0.78, max(hiLum, target)) / max(l, 0.0005);

  // léger vignettage
  col *= mix(1.0, 0.86, smoothstep(0.35, 1.05, length(p * vec2(0.85, 1.1))));

  gl_FragColor = vec4(pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}`;

const linear = (hex) => (fromHex(hex) || [74, 81, 99]).map((v) => Math.pow(v / 255, 2.2));

/**
 * Crée le fond animé dans un <canvas>. Renvoie null si WebGL n'est pas disponible
 * (la page garde alors simplement sa couleur unie).
 */
export function createBackdrop(canvas, { reducedMotion = false } = {}) {
  const gl = canvas.getContext('webgl', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: true,
    powerPreference: 'low-power',
  });
  if (!gl) return null;

  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    return sh;
  };
  let prog;
  try {
    prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  } catch (e) {
    console.warn('[Kashi] fond animé indisponible :', e);
    return null;
  }
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, 'a_pos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const U = {};
  for (const n of ['u_res', 'u_time', 'u_mix', 'u_texA', 'u_texB', 'u_hasA', 'u_hasB', 'u_bgA', 'u_bgB', 'u_palA', 'u_palB', 'u_rip', 'u_pulse', 'u_cover', 'u_shapes']) {
    U[n] = gl.getUniformLocation(prog, n);
  }

  const makeTex = (unit) => {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    return tex;
  };
  const texA = makeTex(0);
  const texB = makeTex(1);
  const upload = (unit, tex, pixels) => {
    if (!pixels) return;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, TEX_SIZE, TEX_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength));
  };
  gl.uniform1i(U.u_texA, 0);
  gl.uniform1i(U.u_texB, 1);

  const st = {
    a: null, // scène affichée avant le fondu
    b: null, // scène vers laquelle on va
    fadeStart: -Infinity,
    ripples: [],
    pulse: 0,
    enabled: true,
    raf: 0,
    lastDraw: 0,
    t0: performance.now(),
    frozenAt: 0,
  };

  const setSceneUniforms = (slot, scene) => {
    const s = scene || { bg: '#4a5163', palette: ['#4a5163', '#4a5163', '#4a5163'], pixels: null };
    gl.uniform3fv(slot === 'A' ? U.u_bgA : U.u_bgB, linear(s.bg));
    gl.uniform3fv(slot === 'A' ? U.u_palA : U.u_palB, s.palette.flatMap(linear));
    gl.uniform1f(slot === 'A' ? U.u_hasA : U.u_hasB, s.pixels ? 1 : 0);
    if (slot === 'A') upload(0, texA, s.pixels);
    else upload(1, texB, s.pixels);
  };

  function resize() {
    const scale = Math.min(1, MAX_W / Math.max(1, window.innerWidth));
    const w = Math.max(2, Math.round(window.innerWidth * scale));
    const h = Math.max(2, Math.round(window.innerHeight * scale));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
    gl.uniform2f(U.u_res, w, h);
  }

  const seconds = (now) => ((now - st.t0) / 1000) % 3600;

  function draw(now) {
    if (!st.b) return;
    const t = reducedMotion ? st.frozenAt : seconds(now);
    const mix = Math.min(1, (now - st.fadeStart) / FADE_MS);
    const eased = mix * mix * (3 - 2 * mix);
    gl.uniform1f(U.u_time, t);
    gl.uniform1f(U.u_mix, eased);
    // pulsation : retombe en ~0,4 s
    st.pulse *= Math.pow(0.0015, Math.min(0.1, (now - (st.lastDraw || now)) / 1000));
    gl.uniform1f(U.u_pulse, reducedMotion ? 0 : st.pulse);
    const rip = new Float32Array(MAX_RIPPLES * 4);
    st.ripples.forEach((r, i) => rip.set([r.x, r.y, r.t, r.s], i * 4));
    gl.uniform4fv(U.u_rip, rip);
    gl.uniform1f(U.u_cover, 1);
    gl.uniform1f(U.u_shapes, 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    st.lastDraw = now;
    // fondu terminé : la scène B devient la scène A
    if (mix >= 1 && st.a !== st.b) {
      st.a = st.b;
      setSceneUniforms('A', st.a);
    }
  }

  function loop(now) {
    st.raf = 0;
    if (!st.enabled) return;
    if (now - st.lastDraw >= FRAME_MS) draw(now);
    if (!reducedMotion || now - st.fadeStart < FADE_MS) st.raf = requestAnimationFrame(loop);
  }
  const kick = () => {
    if (st.enabled && !st.raf) st.raf = requestAnimationFrame(loop);
  };

  window.addEventListener('resize', () => {
    resize();
    if (reducedMotion) draw(performance.now());
  });
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    cancelAnimationFrame(st.raf);
    st.raf = 0;
  });
  resize();

  return {
    /** Nouvelle pochette / palette : fondu d'environ 1,6 s (immédiat la première fois). */
    setScene(scene, { instant = false } = {}) {
      if (!st.b || instant) {
        st.a = scene;
        st.b = scene;
        setSceneUniforms('A', scene);
        setSceneUniforms('B', scene);
        st.fadeStart = -Infinity;
      } else {
        // on repart de la scène actuellement visible (ou de celle vers laquelle on allait)
        st.a = st.b;
        setSceneUniforms('A', st.a);
        st.b = scene;
        setSceneUniforms('B', scene);
        st.fadeStart = performance.now();
      }
      kick();
      if (reducedMotion) requestAnimationFrame((now) => draw(now));
    },
    /** Une onde part de ce point de l'écran (coordonnées en pixels CSS). */
    ripple(x, y, strength = 1) {
      if (reducedMotion || !st.enabled) return;
      const now = performance.now();
      st.ripples.push({ x: x / window.innerWidth, y: 1 - y / window.innerHeight, t: seconds(now), s: strength });
      if (st.ripples.length > MAX_RIPPLES) st.ripples.shift();
    },
    /** Petite pulsation (un mot chanté). */
    pulse(amount = 1) {
      if (!reducedMotion) st.pulse = Math.min(1.2, st.pulse + amount);
    },
    setEnabled(on) {
      st.enabled = !!on;
      canvas.hidden = !on;
      if (on) {
        resize();
        kick();
      } else {
        cancelAnimationFrame(st.raf);
        st.raf = 0;
      }
    },
    get enabled() {
      return st.enabled;
    },
  };
}
