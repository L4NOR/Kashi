// Kashi — vue « Scène » : la pochette en grand et nette, une horloge, et les paroles qui
// apparaissent mot par mot. Quatre styles : constellation (mots reliés par des étoiles), ligne
// (« clip » : une grande ligne qui sort du flou), pluie (les mots tombent du ciel) et cinéma (sur le
// clip vidéo : la ligne en sous-titre, qui se remplit au rythme de la voix comme un karaoké). En dessous : la traduction ou
// les romaji en sous-titre et la ligne suivante en filigrane ; en haut, le nom de la partie.
// Elle ne calcule aucun minutage : elle lit à chaque image la ligne et l'instant du moteur karaoké.
// Les fonctions de placement sont aussi utilisées par l'export Instagram (lib/share.js).

const SVG_NS = 'http://www.w3.org/2000/svg';
const GAP = 12; // écart entre une étoile et son mot
const MAX_WORDS = 16; // au-delà, les plus anciens mots de la ligne s'effacent
export const STYLES = ['constellation', 'clip', 'rain', 'cinema'];

/* ------------------------------------------------------------------ */
/* Outils                                                              */
/* ------------------------------------------------------------------ */

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function area(b) {
  return Math.max(0, b.r - b.l) * Math.max(0, b.b - b.t);
}
function overlap(a, b) {
  return area({ l: Math.max(a.l, b.l), r: Math.min(a.r, b.r), t: Math.max(a.t, b.t), b: Math.min(a.b, b.b) });
}
function outside(box, zone) {
  return area(box) - overlap(box, zone);
}
const inflate = (b, m) => ({ l: b.l - m, r: b.r + m, t: b.t - m, b: b.b + m });

/** Mots d'une ligne. Une ligne sans espaces (japonais, chinois…) est coupée en morceaux lisibles. */
export function splitWords(text) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const out = [];
  for (const w of words) {
    if (w.length > 8 && /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(w)) {
      for (let i = 0; i < w.length; i += 4) out.push(w.slice(i, i + 4));
    } else out.push(w);
  }
  return out;
}

/**
 * Instant où chaque mot commence, d'après la frise de la ligne : repères mot à mot s'il y en a,
 * sinon remplissage linéaire. Les repères donnent la part de la ligne chantée en caractères
 * (espaces compris), donc on situe chaque mot par sa position dans le texte.
 */
export function wordTimes(text, words, start, dur, marks) {
  const total = [...text].length || 1;
  const out = [];
  let pos = 0;
  for (const w of words) {
    const idx = text.indexOf(w, pos);
    const at = idx >= 0 ? idx : pos;
    pos = at + w.length;
    const f = [...text.slice(0, at)].length / total;
    if (marks?.length) {
      // le mot commence quand la part chantée dépasse f : après une pause, c'est la fin de la pause
      let t = marks[marks.length - 1][0];
      for (let k = 1; k < marks.length; k++) {
        const [t1, f1] = marks[k];
        if (f1 > f + 1e-9) {
          const [t0, f0] = marks[k - 1];
          t = f0 >= f - 1e-9 ? t0 : t0 + ((t1 - t0) * (f - f0)) / (f1 - f0);
          break;
        }
      }
      out.push(Math.max(start, t));
    } else out.push(start + f * dur);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Géométrie et placement (écran ou image 1080 × 1920)                  */
/* ------------------------------------------------------------------ */

/**
 * Zone où écrire les paroles et tailles de texte, pour une surface W × H.
 * captions : place réservée en bas pour le sous-titre et la ligne suivante ;
 * clock : l'horloge occupe le haut (sans elle, les paroles ont tout le ciel).
 */
export function sceneGeometry(W, H, { captions = false, clock = true } = {}) {
  const portrait = W < H * 1.05;
  const zone = portrait
    ? { l: W * 0.07, r: W * 0.93, t: H * (clock ? 0.33 : 0.13), b: captions ? Math.min(H * 0.68, H - 250) : H * 0.73 }
    : { l: Math.max(W * 0.12, 120), r: W * 0.93, t: H * (clock ? 0.38 : 0.16), b: captions ? H * 0.74 : H * 0.82 };
  const big = portrait ? clamp(W * 0.12, 38, 130) : clamp(W * 0.056, 46, 108);
  const small = portrait ? clamp(W * 0.041, 16, 44) : clamp(W * 0.0135, 15, 26);
  const flow = portrait ? clamp(W * 0.1, 32, 110) : clamp(W * 0.058, 44, 116);
  return { W, H, portrait, zone, big, small, flow };
}

/**
 * Constellation : chaque mot part de l'étoile du précédent, sans recouvrir les autres, dans la zone,
 * en évitant les boîtes « avoid » et les zones claires (brightness(box) ∈ [0,1]).
 */
export function layoutConstellation(words, seed, { zone, big, small, measure, brightness = () => 0, avoid = [] }) {
  const rnd = mulberry32(seed);
  const zoneW = zone.r - zone.l;
  const placed = [];
  const center = { x: (zone.l + zone.r) / 2, y: (zone.t + zone.b) / 2 };
  const turn = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  let dir = 0; // on lit de gauche à droite : la constellation part vers la droite
  for (let k = 0; k < words.length; k++) {
    let size = big;
    let W = measure(words[k], size);
    if (W > zoneW * 0.9) {
      size = Math.max(18, (size * zoneW * 0.9) / W);
      W = measure(words[k], size);
    }
    const Hh = size * 1.02;
    const ratio = clamp(small / size, 0.2, 0.55);
    let best = null;
    const tries = k === 0 ? 36 : 28;
    for (let i = 0; i < tries; i++) {
      let A;
      let ang = dir;
      if (k === 0) {
        A = { x: zone.l + rnd() * zoneW * 0.42, y: zone.t + (0.3 + rnd() * 0.6) * (zone.b - zone.t) };
      } else {
        const p = placed[k - 1];
        // la plupart du temps on continue dans la même direction ; parfois on revient vers le centre
        const toCenter = Math.atan2(center.y - p.A.y, center.x - p.A.x);
        ang = (rnd() < 0.3 ? toCenter : dir) + (rnd() * 2 - 1) * 1.05;
        const dist = (p.W * p.ratio + 46) * (0.95 + rnd() * 0.75) + Math.min(zoneW * 0.05, 70);
        A = { x: p.A.x + Math.cos(ang) * dist, y: p.A.y + Math.sin(ang) * dist * 0.7 };
      }
      const side = A.x + GAP + W <= zone.r ? 'r' : 'l';
      const box = side === 'r' ? { l: A.x + GAP, r: A.x + GAP + W, t: A.y - GAP - Hh, b: A.y - GAP } : { l: A.x - GAP - W, r: A.x - GAP, t: A.y - GAP - Hh, b: A.y - GAP };
      // sortir de la zone (et mordre sur l'horloge ou les sous-titres) passe avant tout le reste
      let score = outside(box, zone) * 24 + outside(inflate({ l: A.x, r: A.x, t: A.y, b: A.y }, 8), zone) * 120;
      // cacher un mot déjà chanté est pire que tout le reste
      for (const p of placed) score += overlap(inflate(box, 10), p.small) * 12 + overlap(box, p.star) * 8;
      // la ligne précédente s'efface encore : la nouvelle naît ailleurs
      for (const o of avoid) score += overlap(inflate(box, 16), o) * 2.5;
      // texte clair sur zone claire de la pochette = illisible : on écrit plutôt sur les zones sombres
      const lit = brightness(box);
      if (lit > 0.55) score += (lit - 0.55) * area(box) * 6;
      if (k > 0) score += turn(ang, dir) * 160;
      if (!best || score < best.score) best = { A, side, box, score, ang };
      if (score < 1 && i >= 8) break;
    }
    const { A, side, box } = best;
    // boîte du mot une fois rétréci (il rétrécit vers son étoile)
    const sw = W * ratio;
    const sh = Hh * ratio;
    const smallBox = side === 'r' ? { l: box.l, r: box.l + sw, t: box.b - sh, b: box.b } : { l: box.r - sw, r: box.r, t: box.b - sh, b: box.b };
    placed.push({ A, side, box, small: smallBox, star: inflate({ l: A.x, r: A.x, t: A.y, b: A.y }, 10), W, H: Hh, size, ratio });
    if (k > 0) dir = best.ang;
  }
  // une étoile de plus, sans mot, qui prolonge la constellation (comme dans le ciel)
  const r2 = mulberry32(seed ^ 0x9e3779b9);
  const a0 = placed[0]?.A || center;
  const ang = Math.PI + (r2() * 2 - 1) * 0.9;
  const d = 90 + r2() * 120;
  const ghost = { x: clamp(a0.x + Math.cos(ang) * d, zone.l - 60, zone.r + 40), y: clamp(a0.y + Math.sin(ang) * d * 0.6, zone.t - 40, zone.b + 40) };
  return { placed, ghost };
}

/**
 * Clip et pluie : la ligne en grand, centrée, sur 3 rangées au plus (la taille s'adapte).
 * Rend les positions de chaque mot (pour le dessin sur image ; à l'écran, c'est le CSS qui place).
 */
export function layoutFlow(words, { zone, flow, measure, maxRows = 3 }) {
  const zoneW = (zone.r - zone.l) * 0.94;
  let size = flow;
  const space = () => size * 0.3;
  const widthAll = () => words.reduce((n, w) => n + measure(w, size), 0) + space() * (words.length - 1);
  // plus petit si la ligne dépasse maxRows rangées, ou si un mot seul ne tient pas
  const longest = Math.max(...words.map((w) => measure(w, size)), 1);
  if (longest > zoneW) size *= zoneW / longest;
  const total = widthAll();
  if (total > zoneW * maxRows) size *= (zoneW * maxRows) / total;
  size = Math.max(24, size);
  const rows = [];
  let row = [];
  let rowW = 0;
  for (const w of words) {
    const ww = measure(w, size);
    if (row.length && rowW + space() + ww > zoneW) {
      rows.push({ items: row, w: rowW });
      row = [];
      rowW = 0;
    }
    row.push({ text: w, w: ww });
    rowW += (row.length > 1 ? space() : 0) + ww;
  }
  if (row.length) rows.push({ items: row, w: rowW });
  const lineH = size * 1.12;
  const cy = (zone.t + zone.b) / 2;
  const top = cy - (rows.length * lineH) / 2;
  const cx = (zone.l + zone.r) / 2;
  const out = [];
  rows.forEach((r, ri) => {
    let x = cx - r.w / 2;
    for (const it of r.items) {
      out.push({ text: it.text, x, y: top + ri * lineH, w: it.w });
      x += it.w + space();
    }
  });
  return { size, lineH, words: out };
}

/* ------------------------------------------------------------------ */
/* Scène                                                               */
/* ------------------------------------------------------------------ */

export function createScene(root, { reducedMotion = false, onWord = null } = {}) {
  const $ = (sel) => root.querySelector(sel);
  const art = $('.sc-art');
  const slides = [...art.querySelectorAll('.sc-slide')];
  const svg = $('.sc-links');
  const wordsLayer = $('.sc-words');
  const inter = $('.sc-inter');
  const note = $('.sc-note');
  const dateEl = $('.sc-date');
  const timeEl = $('.sc-time');
  const subEl = $('.sc-sub');
  const nextEl = $('.sc-next');
  const partEl = $('.sc-part');
  const measureCtx = document.createElement('canvas').getContext('2d');

  let activeSlide = 0;
  let artUrl = null;
  let lum = null; // luminosité de la pochette affichée (grille 64 × 64), pour éviter d'écrire sur ses zones claires
  let lumSize = 0;
  let line = null; // ligne affichée
  let lineCol = null;
  let lastClock = '';
  let style = 'constellation';
  let captionsOn = false;

  const fontFamily = () => getComputedStyle(root).getPropertyValue('--font').trim() || 'system-ui, sans-serif';
  function measure(text, size) {
    measureCtx.font = `800 ${size}px ${fontFamily()}`;
    return measureCtx.measureText(text).width;
  }
  const geometry = () => sceneGeometry(innerWidth, innerHeight, { captions: captionsOn, clock: !document.body.classList.contains('no-clock') });

  /* -------------------------- pochette -------------------------- */

  // Spotify sert ses pochettes en 640 px ; la même image existe souvent en plus grand
  const hiRes = (url) => (/\/ab67616d0000b273/.test(url || '') ? url.replace('ab67616d0000b273', 'ab67616d000082c1') : null);

  function setArt(url, texture = null) {
    if (!url || url === artUrl) {
      if (texture && url === artUrl) {
        paintTexture(slides[activeSlide], texture);
        readLuminance(texture);
      }
      return;
    }
    artUrl = url;
    readLuminance(texture);
    const next = slides[1 - activeSlide];
    const img = next.querySelector('img');
    paintTexture(next, texture);
    const show = () => {
      if (artUrl !== url) return;
      next.classList.add('on');
      slides[activeSlide].classList.remove('on');
      activeSlide = 1 - activeSlide;
      if (!reducedMotion) {
        // le lent travelling repart de zéro sur la nouvelle pochette
        img.style.animation = 'none';
        void img.offsetWidth;
        img.style.animation = '';
      }
    };
    const big = hiRes(url);
    img.onload = show;
    img.onerror = () => {
      img.onerror = null;
      if (big && img.src === big) img.src = url;
    };
    img.src = big || url;
  }

  function readLuminance(texture) {
    if (!texture?.pixels) return;
    const px = texture.pixels;
    lumSize = Math.round(Math.sqrt(px.length / 4));
    lum = new Float32Array(lumSize * lumSize);
    for (let i = 0; i < lum.length; i++) lum[i] = (0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2]) / 255;
  }

  /** Luminosité moyenne de la pochette sous une zone de l'écran (pochette en « cover », un peu agrandie). */
  function brightness(box) {
    if (!lum) return 0;
    const W = innerWidth;
    const H = innerHeight;
    const side = Math.max(W, H) * 1.07;
    const ox = (W - side) / 2;
    const oy = (H - side) / 2;
    let sum = 0;
    for (const fx of [0.15, 0.5, 0.85]) {
      for (const fy of [0.2, 0.5, 0.8]) {
        const x = box.l + (box.r - box.l) * fx;
        const y = box.t + (box.b - box.t) * fy;
        const u = clamp(Math.floor(((x - ox) / side) * lumSize), 0, lumSize - 1);
        const v = clamp(Math.floor(((y - oy) / side) * lumSize), 0, lumSize - 1);
        sum += lum[v * lumSize + u];
      }
    }
    return sum / 9;
  }

  function paintTexture(slide, texture) {
    const cv = slide.querySelector('canvas');
    if (!texture?.pixels || !cv) return;
    const size = Math.round(Math.sqrt(texture.pixels.length / 4));
    cv.width = cv.height = size;
    cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(texture.pixels), size, size), 0, 0);
  }

  /* -------------------------- horloge -------------------------- */

  const fmtDate = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
  const fmtTime = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
  function tickClock(now = new Date()) {
    const key = `${now.getHours()}:${now.getMinutes()}:${now.getDate()}`;
    if (key === lastClock) return;
    lastClock = key;
    const d = fmtDate.format(now).replace(/\.(?=\s|$)/g, '');
    dateEl.textContent = d.charAt(0).toUpperCase() + d.slice(1);
    timeEl.textContent = fmtTime.format(now);
  }

  /* ------------------------ constellation ------------------------ */

  function svgEl(tag, attrs) {
    const e = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    return e;
  }

  function star(x, y, cls) {
    // la taille (et son animation) est réglée en CSS sur le <use> : un attribut transform y serait écrasé
    const g = svgEl('g', { class: cls, transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})` });
    g.append(svgEl('use', { href: '#sc-star' }));
    return g;
  }

  function lineText(col, index) {
    return col.lineEls[index]?.querySelector('.ink')?.textContent || col.lineEls[index]?.textContent || '';
  }

  function buildConstellation(text, words, times, index, avoid) {
    const geo = geometry();
    const seed = hash(`${text}|${index}|${innerWidth}x${innerHeight}`);
    const { placed, ghost } = layoutConstellation(words, seed, { ...geo, measure, brightness, avoid });

    const group = svgEl('g', { class: 'sc-g' });
    const box = document.createElement('div');
    box.className = 'sc-line';
    const items = words.map((w, k) => {
      const p = placed[k];
      const span = document.createElement('span');
      span.className = 'sc-w';
      span.textContent = w;
      span.style.fontSize = `${p.size.toFixed(1)}px`;
      span.style.left = `${p.box.l.toFixed(1)}px`;
      span.style.top = `${p.box.t.toFixed(1)}px`;
      span.style.transformOrigin = p.side === 'r' ? '0% 100%' : '100% 100%';
      span.style.setProperty('--small', p.ratio.toFixed(3));
      box.append(span);
      const s = star(p.A.x, p.A.y, 'sc-star');
      let link = null;
      if (k > 0) {
        const a = placed[k - 1].A;
        link = svgEl('path', { d: `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${p.A.x.toFixed(1)} ${p.A.y.toFixed(1)}`, pathLength: '1', class: 'sc-link' });
        group.append(link);
      }
      group.append(s);
      return { span, star: s, link, t: times[k] };
    });
    const a0 = placed[0].A;
    group.prepend(svgEl('path', { d: `M${ghost.x.toFixed(1)} ${ghost.y.toFixed(1)}L${a0.x.toFixed(1)} ${a0.y.toFixed(1)}`, pathLength: '1', class: 'sc-link ghost' }));
    group.append(star(ghost.x, ghost.y, 'sc-star ghost'));

    svg.append(group);
    wordsLayer.append(box);
    requestAnimationFrame(() => group.classList.add('in'));
    // zones occupées (mots en grand et en petit, étoiles) : la ligne suivante les évitera
    const boxes = placed.flatMap((p) => [p.box, p.small, p.star]);
    return { items, group, box, boxes };
  }

  /* ------------------------- clip et pluie ------------------------- */

  function buildFlow(text, words, times, index) {
    const geo = geometry();
    const { size } = layoutFlow(words, { ...geo, measure });
    const box = document.createElement('div');
    box.className = `sc-flow ${style}`;
    const { zone } = geo;
    box.style.cssText = `left:${zone.l.toFixed(0)}px;top:${zone.t.toFixed(0)}px;width:${(zone.r - zone.l).toFixed(0)}px;height:${(zone.b - zone.t).toFixed(0)}px;font-size:${size.toFixed(1)}px`;
    const rnd = mulberry32(hash(`${text}|${index}`));
    const items = words.map((w, k) => {
      const span = document.createElement('span');
      span.className = 'sc-fw';
      span.textContent = w;
      // pluie : chaque mot tombe avec sa propre rotation, et repart en tombant
      span.style.setProperty('--r', `${((rnd() * 2 - 1) * 28).toFixed(1)}deg`);
      span.style.setProperty('--r2', `${((rnd() * 2 - 1) * 40).toFixed(1)}deg`);
      span.style.setProperty('--d', `${(k * 0.045).toFixed(3)}s`);
      box.append(span);
      return { span, t: times[k] };
    });
    wordsLayer.append(box);
    return { items, group: null, box, boxes: [] };
  }

  /* ------------------------------ cinéma ------------------------------ */

  function buildCinema(words, times, lineEnd) {
    const W = innerWidth;
    const portrait = W < innerHeight * 1.05;
    const base = portrait ? clamp(W * 0.078, 26, 54) : clamp(W * 0.034, 30, 62);
    const zone = { l: 0, r: W * (portrait ? 0.9 : 0.88), t: 0, b: 0 };
    const { size } = layoutFlow(words, { zone, flow: base, measure, maxRows: portrait ? 3 : 2 });
    const box = document.createElement('div');
    box.className = 'sc-flow cinema';
    box.style.fontSize = `${size.toFixed(1)}px`;
    const items = words.map((w, k) => {
      const span = document.createElement('span');
      span.className = 'sc-fw';
      span.textContent = w;
      box.append(span);
      // le mot se remplit pendant qu'il est chanté (pas pendant le silence qui le suit)
      const next = k + 1 < times.length ? times[k + 1] : lineEnd;
      const natural = clamp(w.length * 110 + 200, 250, 1500);
      return { span, t: times[k], end: Math.max(times[k] + 80, Math.min(next, times[k] + natural)), p: -1 };
    });
    wordsLayer.append(box);
    return { items, group: null, box, boxes: [] };
  }

  function buildLine(col, index, avoid = []) {
    const tl = col.timeline;
    const text = lineText(col, index);
    const words = splitWords(text);
    if (!words.length) return null;
    const times = wordTimes(text, words, tl.starts[index], tl.durs[index], tl.marks?.[index]);
    const built =
      style === 'constellation'
        ? buildConstellation(text, words, times, index, avoid)
        : style === 'cinema'
          ? buildCinema(words, times, tl.starts[index] + tl.durs[index])
          : buildFlow(text, words, times, index);
    return { index, style, shown: -1, ...built };
  }

  function dropLine(l, { instant = false } = {}) {
    if (!l) return;
    if (instant || reducedMotion) {
      l.group?.remove();
      l.box.remove();
      return;
    }
    l.group?.classList.add('out');
    l.box.classList.add('out');
    setTimeout(() => {
      l.group?.remove();
      l.box.remove();
    }, l.style === 'rain' ? 1400 : l.style === 'cinema' ? 600 : 900);
  }

  function fill(it, p) {
    // petites variations ignorées, mais un mot fini est toujours rempli à 100 % (et un mot à venir à 0)
    if (p === it.p || (p > 0 && p < 1 && Math.abs(p - it.p) < 0.004)) return;
    it.p = p;
    it.span.style.setProperty('--p', p.toFixed(3));
  }

  function reveal(l, t) {
    let last = -1;
    for (let k = 0; k < l.items.length; k++) if (l.items[k].t <= t) last = k;
    if (l.style === 'cinema') {
      // karaoké : les mots chantés sont remplis, celui qu'on chante se remplit, les autres attendent
      l.items.forEach((it, k) => fill(it, k < last ? 1 : k > last ? 0 : clamp((t - it.t) / (it.end - it.t), 0, 1)));
    }
    if (last === l.shown) return;
    const firstVisible = l.style === 'constellation' ? Math.max(0, last - MAX_WORDS + 1) : 0;
    l.items.forEach((it, k) => {
      const on = k <= last && k >= firstVisible;
      it.span.classList.toggle('on', on);
      it.span.classList.toggle('now', k === last);
      it.span.classList.toggle('past', on && k < last);
      it.star?.classList.toggle('on', on);
      it.star?.classList.toggle('now', k === last);
      if (it.link) it.link.classList.toggle('on', on && k > firstVisible);
    });
    if (last > l.shown && last >= 0) onWord?.(last);
    l.shown = last;
  }

  function setInterlude(x, t) {
    if (!x) {
      inter.classList.remove('on');
      return;
    }
    inter.classList.add('on');
    const p = clamp((t - x.start) / (x.end - x.start), 0, 1);
    inter.querySelectorAll('i').forEach((s, k) => s.classList.toggle('lit', p >= [0.2, 0.5, 0.8][k]));
  }

  /**
   * À chaque image : col = colonne karaoké (lignes + frise) ou null, cur = ligne chantée,
   * inter = interlude en cours, t = instant (ms).
   */
  function lyrics(col, cur, interIdx, t) {
    if (col !== lineCol) {
      dropLine(line, { instant: true });
      line = null;
      lineCol = col;
    }
    if (!col) {
      setInterlude(null);
      return;
    }
    if (interIdx >= 0) {
      setInterlude(col.timeline.interludes[interIdx], t);
      if (line) {
        dropLine(line);
        line = null;
      }
      return;
    }
    setInterlude(null);
    if (cur < 0) {
      if (line) {
        dropLine(line);
        line = null;
      }
      return;
    }
    if (!line || line.index !== cur) {
      const avoid = line?.boxes || [];
      dropLine(line);
      line = buildLine(col, cur, avoid);
      if (!line) return;
    }
    reveal(line, t);
  }

  /** Change de style ; la ligne en cours est recomposée tout de suite. */
  function setStyle(next) {
    const s = STYLES.includes(next) ? next : 'constellation';
    if (s === style) return;
    style = s;
    root.dataset.style = s;
    rebuild();
  }

  /* --------------- sous-titre, ligne suivante, partie --------------- */

  let shownSub = null;
  let shownNext = null;
  let shownPartKey = null;
  let partTimer = null;
  function swapText(elm, text) {
    if (!text) {
      elm.classList.remove('on');
      return;
    }
    if (elm.textContent === text && elm.classList.contains('on')) return;
    elm.classList.remove('on');
    // court fondu : on laisse partir l'ancien texte avant d'écrire le nouveau
    setTimeout(() => {
      if ((elm === subEl ? shownSub : nextEl === elm ? shownNext : null) !== text) return;
      elm.textContent = text;
      elm.classList.add('on');
    }, reducedMotion ? 0 : 160);
  }

  /**
   * sub : sous-titre de la ligne chantée ; next : ligne suivante ;
   * part / partKey : nom de la partie, affiché quelques secondes quand une nouvelle partie commence.
   */
  function captions({ sub = null, next = null, part = null, partKey = null } = {}) {
    const wantSpace = !!(sub || next);
    if (wantSpace !== captionsOn) {
      captionsOn = wantSpace;
      root.classList.toggle('has-captions', captionsOn);
    }
    if (sub !== shownSub) {
      shownSub = sub;
      swapText(subEl, sub);
    }
    if (next !== shownNext) {
      shownNext = next;
      swapText(nextEl, next);
    }
    if (part && partKey !== shownPartKey) {
      shownPartKey = partKey;
      partEl.textContent = part;
      partEl.classList.remove('on');
      void partEl.offsetWidth;
      partEl.classList.add('on');
      clearTimeout(partTimer);
      partTimer = setTimeout(() => partEl.classList.remove('on'), 4200);
    }
    if (!part) shownPartKey = null;
  }

  /** Message au centre (pas de timecodes, recherche…) ; null pour le retirer. */
  function setNote(nodes) {
    note.hidden = !nodes;
    if (nodes) note.replaceChildren(...[].concat(nodes));
  }

  function rebuild() {
    if (!line || !lineCol) return;
    const { index } = line;
    dropLine(line, { instant: true });
    line = buildLine(lineCol, index);
  }

  function reset() {
    dropLine(line, { instant: true });
    line = null;
    lineCol = null;
    setInterlude(null);
    captions({});
  }

  // la ligne est placée pour une taille d'écran : on la recompose après un redimensionnement
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(rebuild, 150);
  });

  return { setArt, tickClock, lyrics, setNote, reset, setStyle, captions, measure, get style() { return style; } };
}
