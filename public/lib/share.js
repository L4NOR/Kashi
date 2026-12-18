// Kashi — export pour Instagram : la ligne en cours, dans le style de la scène, au format vertical
// 1080 × 1920 (story, réel). En image (PNG) ou en court clip vidéo (MP4 si le navigateur sait le faire,
// sinon WebM). Le son de Spotify n'est pas inclus : il est protégé ; on ajoute la musique dans Instagram.

import { sceneGeometry, layoutConstellation, layoutFlow, hash } from './scene.js';

export const STORY = Object.freeze({ W: 1080, H: 1920 });
const FONT = "Schibsted, 'Hiragino Sans', 'Noto Sans JP', system-ui, sans-serif";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const easeOut = (x) => 1 - Math.pow(1 - clamp(x, 0, 1), 3);
const easeBack = (x) => {
  const c = 1.5;
  const t = clamp(x, 0, 1) - 1;
  return 1 + (c + 1) * t * t * t + c * t * t;
};

function mix(hex, white) {
  const n = parseInt(String(hex || '#ffffff').slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (255 - v) * white));
  return `rgb(${r} ${g} ${b})`;
}

function starPath(ctx, x, y, r) {
  const k = r * 0.18;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.bezierCurveTo(x + k, y - k, x + k, y - k, x + r, y);
  ctx.bezierCurveTo(x + k, y + k, x + k, y + k, x, y + r);
  ctx.bezierCurveTo(x - k, y + k, x - k, y + k, x - r, y);
  ctx.bezierCurveTo(x - k, y - k, x - k, y - k, x, y - r);
  ctx.closePath();
}

function wrapText(ctx, text, maxW) {
  const words = String(text).split(/\s+/);
  const rows = [];
  let row = '';
  for (const w of words) {
    const test = row ? `${row} ${w}` : w;
    if (ctx.measureText(test).width > maxW && row) {
      rows.push(row);
      row = w;
    } else row = test;
  }
  if (row) rows.push(row);
  return rows.slice(0, 3);
}

/**
 * Prépare le dessin d'une story.
 * lines : [{ words: [...], times: [ms depuis le début du clip], start, end }]
 * subs : sous-titre de chaque ligne (ou null) ; style : 'constellation' | 'clip' | 'rain'
 */
export function createStory({ cover, bg = '#4a5163', tint = '#ffd6cc', edge = ['#ffffff', '#ffffff'], style = 'constellation', lines, subs = [], title = '', artist = '' }) {
  const { W, H } = STORY;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const measure = (text, size) => {
    ctx.font = `800 ${size}px ${FONT}`;
    return ctx.measureText(text).width;
  };
  const geo = sceneGeometry(W, H, { captions: subs.some(Boolean), clock: false }); // pas d'horloge dans une story
  const ink = mix(tint, 0.62);

  // luminosité de la pochette telle qu'elle est cadrée dans la story : les mots évitent les zones claires
  let brightness = () => 0;
  if (cover) {
    const gw = 54;
    const gh = 96;
    const small = document.createElement('canvas');
    small.width = gw;
    small.height = gh;
    const sc = small.getContext('2d', { willReadFrequently: true });
    const s = (gh / cover.height) * 1.05;
    sc.drawImage(cover, (gw - cover.width * s) / 2, (gh - cover.height * s) / 2, cover.width * s, cover.height * s);
    const px = sc.getImageData(0, 0, gw, gh).data;
    const lum = new Float32Array(gw * gh);
    for (let i = 0; i < lum.length; i++) lum[i] = (0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2]) / 255;
    brightness = (box) => {
      let sum = 0;
      for (const fx of [0.15, 0.5, 0.85]) {
        for (const fy of [0.2, 0.5, 0.8]) {
          const u = clamp(Math.floor(((box.l + (box.r - box.l) * fx) / W) * gw), 0, gw - 1);
          const v = clamp(Math.floor(((box.t + (box.b - box.t) * fy) / H) * gh), 0, gh - 1);
          sum += lum[v * gw + u];
        }
      }
      return sum / 9;
    };
  }

  // placement de chaque ligne, une fois pour toutes
  const plans = lines.map((ln, i) => {
    const seed = hash(`${ln.words.join(' ')}|story|${i}`);
    if (style === 'constellation') return { kind: 'stars', ...layoutConstellation(ln.words, seed, { ...geo, measure, brightness }) };
    return { kind: 'flow', ...layoutFlow(ln.words, { ...geo, measure }), seed };
  });

  function background(t, dur) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    if (cover) {
      // la pochette remplit la hauteur (recadrée sur les côtés) et avance doucement
      const z = 1.03 + 0.05 * clamp(t / Math.max(dur, 1), 0, 1);
      const s = (H / cover.height) * z;
      const dw = cover.width * s;
      const dh = cover.height * s;
      ctx.drawImage(cover, (W - dw) / 2, (H - dh) / 2 - H * 0.01 * z, dw, dh);
    }
    let g = ctx.createRadialGradient(W / 2, H * 0.42, H * 0.25, W / 2, H * 0.42, H * 0.75);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.45)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, 'rgba(0,0,0,0.3)');
    g.addColorStop(0.22, 'rgba(0,0,0,0)');
    g.addColorStop(0.6, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.6)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  function edgeGlow(t) {
    const a = (t / 16000) * Math.PI * 2;
    const g = ctx.createLinearGradient(W / 2 + Math.cos(a) * W, H / 2 + Math.sin(a) * H, W / 2 - Math.cos(a) * W, H / 2 - Math.sin(a) * H);
    g.addColorStop(0, edge[0]);
    g.addColorStop(0.5, edge[1]);
    g.addColorStop(1, edge[0]);
    ctx.save();
    ctx.strokeStyle = g;
    ctx.shadowColor = edge[0];
    for (const [w, blur, alpha] of [[26, 60, 0.35], [6, 18, 0.95]]) {
      ctx.lineWidth = w;
      ctx.shadowBlur = blur;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.roundRect(8, 8, W - 16, H - 16, 44);
      ctx.stroke();
    }
    ctx.restore();
  }

  function textShadow() {
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 28;
    ctx.shadowOffsetY = 4;
  }

  function footer(subText, subAlpha) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    textShadow();
    if (subText && subAlpha > 0) {
      ctx.globalAlpha = subAlpha;
      ctx.font = `700 40px ${FONT}`;
      ctx.fillStyle = '#fff';
      const rows = wrapText(ctx, subText, W * 0.84);
      rows.forEach((r, i) => ctx.fillText(r, W / 2, H - 330 - (rows.length - 1 - i) * 50));
    }
    ctx.globalAlpha = 1;
    ctx.font = `800 44px ${FONT}`;
    ctx.fillStyle = '#fff';
    ctx.fillText(title.length > 34 ? `${title.slice(0, 33)}…` : title, W / 2, H - 190);
    ctx.font = `600 32px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fillText(artist.length > 44 ? `${artist.slice(0, 43)}…` : artist, W / 2, H - 140);
    ctx.restore();
  }

  function constellation(plan, ln, t, fade) {
    const { placed, ghost } = plan;
    let last = -1;
    ln.times.forEach((wt, k) => wt <= t && (last = k));
    if (last < 0) return;
    ctx.save();
    ctx.globalAlpha = fade;
    // traits
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2.2;
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 4;
    const g0 = placed[0].A;
    ctx.globalAlpha = fade * 0.3;
    ctx.beginPath();
    ctx.moveTo(ghost.x, ghost.y);
    ctx.lineTo(g0.x, g0.y);
    ctx.stroke();
    ctx.globalAlpha = fade * 0.75;
    for (let k = 1; k <= last; k++) {
      const a = placed[k - 1].A;
      const b = placed[k].A;
      const p = easeOut((t - ln.times[k]) / 550);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(a.x + (b.x - a.x) * p, a.y + (b.y - a.y) * p);
      ctx.stroke();
    }
    // étoiles
    ctx.fillStyle = ink;
    ctx.globalAlpha = fade * 0.4;
    starPath(ctx, ghost.x, ghost.y, 7);
    ctx.fill();
    for (let k = 0; k <= last; k++) {
      ctx.globalAlpha = fade * (k === last ? 1 : 0.85);
      starPath(ctx, placed[k].A.x, placed[k].A.y, k === last ? 18 : 10);
      ctx.fill();
    }
    // mots : le chanté en grand, les précédents rétrécissent vers leur étoile
    ctx.textBaseline = 'bottom';
    for (let k = 0; k <= last; k++) {
      const p = placed[k];
      const born = easeBack((t - ln.times[k]) / 260);
      const shrink = k < last ? easeOut((t - ln.times[k + 1]) / 500) : 0;
      const scale = (0.55 + 0.45 * born) * (1 - shrink) + p.ratio * shrink;
      ctx.save();
      ctx.globalAlpha = fade * clamp((t - ln.times[k]) / 180, 0, 1) * (k < last ? 0.88 : 1);
      const ox = p.side === 'r' ? p.box.l : p.box.r;
      ctx.translate(ox, p.box.b);
      ctx.scale(scale, scale);
      ctx.font = `800 ${p.size}px ${FONT}`;
      ctx.textAlign = p.side === 'r' ? 'left' : 'right';
      ctx.fillStyle = ink;
      textShadow();
      ctx.fillText(ln.words[k], 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  function flow(plan, ln, t, fade, leaving) {
    const { words, size } = plan;
    let last = -1;
    ln.times.forEach((wt, k) => wt <= t && (last = k));
    ctx.save();
    ctx.font = `800 ${size}px ${FONT}`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    // halo sombre derrière le bloc
    const top = words[0]?.y ?? 0;
    const bottom = (words[words.length - 1]?.y ?? 0) + size * 1.12;
    const g = ctx.createRadialGradient(W / 2, (top + bottom) / 2, 10, W / 2, (top + bottom) / 2, W * 0.55);
    g.addColorStop(0, `rgba(0,0,0,${0.26 * fade})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, top - size, W, bottom - top + size * 2);
    for (let k = 0; k <= last; k++) {
      const w = words[k];
      const since = t - ln.times[k];
      ctx.save();
      textShadow();
      ctx.fillStyle = k === last ? '#fff' : ink;
      if (style === 'rain') {
        const rot = (((hash(`${w.text}${k}`) % 56) - 28) * Math.PI) / 180;
        const drop = easeBack(since / 800);
        let dy = -1150 * (1 - drop);
        let r = rot * (1 - drop);
        let alpha = clamp(since / 300, 0, 1) * 0.92;
        if (leaving > 0) {
          const f = clamp((leaving - k * 45) / 1100, 0, 1);
          dy += f * f * 1250;
          r += rot * 1.4 * f;
          alpha *= 1 - f;
        }
        ctx.globalAlpha = alpha;
        ctx.translate(w.x + w.w / 2, w.y + size / 2 + dy);
        ctx.rotate(r);
        ctx.fillText(w.text, -w.w / 2, -size / 2);
      } else {
        const p = easeOut(since / 420);
        ctx.globalAlpha = fade * p * (k === last ? 1 : 0.82);
        if ('filter' in ctx) ctx.filter = `blur(${((1 - p) * 10).toFixed(1)}px)`;
        ctx.fillText(w.text, w.x, w.y + (1 - p) * size * 0.28);
      }
      ctx.restore();
    }
    ctx.restore();
  }

  const totalMs = Math.max(...lines.map((l) => l.end));

  /** Dessine l'image à l'instant t (ms depuis le début du clip). */
  function draw(t) {
    background(t, totalMs);
    let subText = null;
    let subAlpha = 0;
    lines.forEach((ln, i) => {
      if (t < ln.start - 50) return;
      const exitFor = t - ln.end;
      if (exitFor > (style === 'rain' ? 1500 : 600)) return;
      const fade = exitFor > 0 && style !== 'rain' ? 1 - clamp(exitFor / 600, 0, 1) : 1;
      if (plans[i].kind === 'stars') constellation(plans[i], ln, t, fade);
      else flow(plans[i], ln, t, fade, Math.max(0, exitFor));
      if (subs[i] && t >= ln.start && t < ln.end) {
        subText = subs[i];
        subAlpha = clamp((t - ln.start) / 300, 0, 1);
      }
    });
    footer(subText, subAlpha);
    edgeGlow(t);
  }

  return { canvas, draw, totalMs };
}

/** Image PNG : la première ligne, entièrement affichée. */
export async function storyImage(opts) {
  const story = createStory({ ...opts, lines: opts.lines.slice(0, 1) });
  const ln = opts.lines[0];
  story.draw(Math.min(ln.end - 10, ln.times[ln.times.length - 1] + 700));
  return new Promise((resolve, reject) => story.canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Image impossible à créer.'))), 'image/png'));
}

export function videoFormat() {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const type of ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) {
    if (MediaRecorder.isTypeSupported(type)) return { type, ext: type.startsWith('video/mp4') ? 'mp4' : 'webm' };
  }
  return null;
}

/** Clip vidéo : la scène rejouée en temps réel dans un canvas filmé (garder l'onglet affiché). */
export async function storyVideo(opts, { onProgress } = {}) {
  const fmt = videoFormat();
  if (!fmt) throw new Error('Ce navigateur ne sait pas enregistrer de vidéo.');
  const story = createStory(opts);
  const dur = story.totalMs;
  story.draw(0);
  const stream = story.canvas.captureStream(30);
  const rec = new MediaRecorder(stream, { mimeType: fmt.type, videoBitsPerSecond: 8_000_000 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((resolve, reject) => {
    rec.onstop = () => resolve(new Blob(chunks, { type: fmt.type.split(';')[0] }));
    rec.onerror = (e) => reject(e.error || new Error('Enregistrement interrompu.'));
  });
  rec.start(250);
  const t0 = performance.now();
  await new Promise((resolve) => {
    const tick = () => {
      const t = performance.now() - t0;
      story.draw(Math.min(t, dur));
      onProgress?.(Math.min(1, t / dur));
      if (t >= dur) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  rec.stop();
  stream.getTracks().forEach((tr) => tr.stop());
  return { blob: await done, ext: fmt.ext };
}
