// Kashi — couleurs tirées de la pochette du titre en cours.
// On réduit l'image, on cherche la teinte dominante (en privilégiant les couleurs franches),
// puis on règle sa luminosité pour que le texte blanc reste lisible et que les lignes
// à venir, en encre foncée, se détachent encore du fond.
// On en tire aussi une palette de trois couleurs et une petite image floutée,
// qui nourrissent le fond animé (lib/backdrop.js).

import { kv } from './kv.js';

export const DEFAULT_COLOR = '#4a5163';
export const TEX_SIZE = 64; // côté de la petite image envoyée au fond animé

const SIZE = 48;
const LUM_MIN = 0.065; // assez clair pour que l'encre foncée des lignes à venir se lise
const LUM_MAX = 0.15; // assez sombre pour que le blanc reste bien lisible

/* ------------------------------ conversions ------------------------------ */

const toLin = (c) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

/** Luminance relative (WCAG) d'une couleur [r, g, b] 0–255. */
export function luminance([r, g, b]) {
  return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
}

export function contrast(a, b) {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

function rgbToHsl([r, g, b]) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb([h, s, l]) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)].map((v) => Math.round(v * 255));
}

export const toHex = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

export function fromHex(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/* ------------------------------ choix de la couleur ------------------------------ */

/**
 * Couleur dominante d'une image (données RGBA).
 * Renvoie { rgb, colorful } : colorful = false pour une pochette en noir et blanc / grise.
 */
export function dominantColor(data) {
  const BINS = 24;
  const w = new Float64Array(BINS);
  const sums = Array.from({ length: BINS }, () => [0, 0, 0]);
  let all = [0, 0, 0];
  let count = 0;
  let colorfulCount = 0;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    count++;
    all[0] += r;
    all[1] += g;
    all[2] += b;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const v = max / 255;
    const s = max ? (max - min) / max : 0;
    if (s < 0.22 || v < 0.16) continue; // gris, noir, blanc : ne comptent pas pour la teinte
    colorfulCount++;
    const [h] = rgbToHsl([r, g, b]);
    const bin = Math.floor(h / (360 / BINS)) % BINS;
    const weight = s * s * (0.35 + v); // les couleurs franches pèsent plus
    w[bin] += weight;
    sums[bin][0] += r * weight;
    sums[bin][1] += g * weight;
    sums[bin][2] += b * weight;
  }
  if (!count) return null;

  if (colorfulCount < count * 0.06) {
    return { rgb: all.map((v) => Math.round(v / count)), colorful: false };
  }

  // teinte gagnante : la case la plus lourde, avec la moitié du poids de ses voisines
  let best = 0;
  let bestScore = -1;
  for (let k = 0; k < BINS; k++) {
    const score = w[k] + 0.5 * (w[(k + BINS - 1) % BINS] + w[(k + 1) % BINS]);
    if (score > bestScore) {
      bestScore = score;
      best = k;
    }
  }
  let tw = 0;
  const acc = [0, 0, 0];
  for (const k of [(best + BINS - 1) % BINS, best, (best + 1) % BINS]) {
    tw += w[k];
    acc[0] += sums[k][0];
    acc[1] += sums[k][1];
    acc[2] += sums[k][2];
  }
  return { rgb: acc.map((v) => Math.round(v / tw)), colorful: true };
}

/**
 * Règle saturation et luminosité pour en faire une couleur de fond lisible.
 * target : luminance voulue (sinon celle de la couleur, ramenée dans la plage lisible).
 */
export function tuneBackground({ rgb, colorful }, target = null) {
  let [h, s] = rgbToHsl(rgb);
  s = colorful ? Math.min(0.78, Math.max(0.38, s)) : Math.min(s, 0.1);
  // un jaune assombri tourne au kaki : on le pousse un peu vers l'ocre
  if (colorful && h >= 42 && h <= 75) h -= 14;
  const want = Math.min(LUM_MAX, Math.max(LUM_MIN, target ?? luminance(rgb)));
  // recherche dichotomique de la luminosité HSL qui donne la luminance voulue
  let lo = 0;
  let hi = 1;
  let out = rgb;
  for (let i = 0; i < 22; i++) {
    const mid = (lo + hi) / 2;
    out = hslToRgb([h, s, mid]);
    if (luminance(out) < want) lo = mid;
    else hi = mid;
  }
  return toHex(out);
}

/**
 * Palette de trois couleurs pour les formes du fond animé : les teintes les plus présentes
 * de la pochette (au moins 45° d'écart entre elles), toutes réglées dans la plage lisible.
 */
export function paletteFrom(data, bgHex) {
  const BINS = 24;
  const w = new Float64Array(BINS);
  const sums = Array.from({ length: BINS }, () => [0, 0, 0]);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const v = max / 255;
    const s = max ? (max - min) / max : 0;
    if (s < 0.22 || v < 0.16) continue;
    const bin = Math.floor(rgbToHsl([r, g, b])[0] / (360 / BINS)) % BINS;
    const weight = s * s * (0.35 + v);
    w[bin] += weight;
    sums[bin][0] += r * weight;
    sums[bin][1] += g * weight;
    sums[bin][2] += b * weight;
  }
  const total = w.reduce((a, b) => a + b, 0);
  const bg = fromHex(bgHex) || fromHex(DEFAULT_COLOR);
  const bgLum = luminance(bg);
  const targets = [bgLum * 1.45, bgLum * 0.72, bgLum * 1.2];

  const picked = [];
  const order = [...w.keys()].sort((a, b) => w[b] - w[a]);
  for (const k of order) {
    if (picked.length >= 3 || w[k] <= 0 || w[k] < total * 0.04) break;
    if (picked.some((p) => Math.min(Math.abs(p - k), BINS - Math.abs(p - k)) < 3)) continue;
    picked.push(k);
  }
  const out = picked.map((k, i) =>
    tuneBackground({ rgb: sums[k].map((v) => Math.round(v / w[k])), colorful: true }, targets[i]),
  );
  // pochette peu colorée : on complète avec des nuances de la couleur de fond
  while (out.length < 3) {
    const i = out.length;
    out.push(tuneBackground({ rgb: bg, colorful: rgbToHsl(bg)[1] > 0.15 }, targets[i]));
  }
  return out;
}

/* ------------------------------ lecture de l'image ------------------------------ */

const cache = new Map();

/** Scène neutre (pas de pochette, ou couleur de pochette désactivée). */
export function neutralScene() {
  const bg = DEFAULT_COLOR;
  return { bg, palette: paletteFrom(new Uint8ClampedArray(0), bg), pixels: null };
}

/**
 * Analyse une pochette (URL) : { bg, palette: [3 couleurs], pixels: image 64×64 floutée }.
 * Lecture directe si le serveur d'images l'autorise, sinon via le relais du site (/api/img).
 */
async function fetchImage(url) {
  try {
    const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
    if (res.ok) return await res.blob();
  } catch {
    /* lecture directe refusée : on passe par le relais */
  }
  const res = await fetch(`/api/img?u=${encodeURIComponent(url)}`);
  if (!res.ok) throw new Error(`image ${res.status}`);
  return res.blob();
}

/** Image entière, utilisable dans un canvas exportable (lecture CORS ou relais) : version haute définition si possible. */
export async function loadBitmap(url) {
  if (!url) return null;
  const big = /\/ab67616d0000b273/.test(url) ? url.replace('ab67616d0000b273', 'ab67616d000082c1') : null;
  for (const u of big ? [big, url] : [url]) {
    try {
      return await createImageBitmap(await fetchImage(u));
    } catch {
      /* on essaie la taille suivante */
    }
  }
  return null;
}

export async function analyzeImage(url) {
  if (!url) return neutralScene();
  if (cache.has(url)) return cache.get(url);
  const task = (async () => {
    const blob = await fetchImage(url);
    const bitmap = await createImageBitmap(blob, {
      resizeWidth: TEX_SIZE,
      resizeHeight: TEX_SIZE,
      resizeQuality: 'medium',
    });
    // couleurs : sur l'image nette
    const small = new OffscreenCanvas(SIZE, SIZE);
    const sctx = small.getContext('2d', { willReadFrequently: true });
    sctx.drawImage(bitmap, 0, 0, SIZE, SIZE);
    const data = sctx.getImageData(0, 0, SIZE, SIZE).data;
    const dom = dominantColor(data);
    const bg = dom ? tuneBackground(dom) : DEFAULT_COLOR;
    const palette = paletteFrom(data, bg);
    // texture : image floutée (le fond l'agrandit énormément, le flou évite les escaliers)
    const tex = new OffscreenCanvas(TEX_SIZE, TEX_SIZE);
    const tctx = tex.getContext('2d', { willReadFrequently: true });
    tctx.filter = 'blur(2.5px)';
    tctx.drawImage(bitmap, -4, -4, TEX_SIZE + 8, TEX_SIZE + 8);
    const pixels = tctx.getImageData(0, 0, TEX_SIZE, TEX_SIZE).data;
    bitmap.close?.();
    return { bg, palette, pixels };
  })().catch(() => neutralScene());
  cache.set(url, task);
  if (cache.size > 60) cache.delete(cache.keys().next().value);
  return task;
}

/** Couleur de fond seule pour une pochette (URL). */
export async function colorForImage(url) {
  return (await analyzeImage(url)).bg;
}

/** Applique une couleur de fond à la page (variables CSS). */
export function applyBackground(hex) {
  const rgb = fromHex(hex) || fromHex(DEFAULT_COLOR);
  const root = document.documentElement;
  root.style.setProperty('--bg', toHex(rgb));
  root.dataset.bg = toHex(rgb);
}

/** Dernière couleur et palette affichées (pour le popup et les réglages). */
export async function rememberColor(hex, palette = null) {
  try {
    await kv.set(palette ? { lastCoverColor: hex, lastPalette: palette } : { lastCoverColor: hex });
  } catch {
    /* ignore */
  }
}

export async function lastColor() {
  try {
    const { lastCoverColor } = await kv.get('lastCoverColor');
    return fromHex(lastCoverColor) ? lastCoverColor : DEFAULT_COLOR;
  } catch {
    return DEFAULT_COLOR;
  }
}

/** Dernière scène affichée, sans image (pour le fond animé des réglages). */
export async function lastScene() {
  try {
    const { lastCoverColor, lastPalette } = await kv.get(['lastCoverColor', 'lastPalette']);
    const bg = fromHex(lastCoverColor) ? lastCoverColor : DEFAULT_COLOR;
    const palette = Array.isArray(lastPalette) && lastPalette.length === 3 && lastPalette.every(fromHex) ? lastPalette : paletteFrom(new Uint8ClampedArray(0), bg);
    return { bg, palette, pixels: null };
  } catch {
    return neutralScene();
  }
}
