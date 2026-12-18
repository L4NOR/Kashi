// Kashi — liseré lumineux autour de l'écran, aux couleurs de la pochette.
// Un seul calque : un dégradé conique qui tourne (compositeur seulement, aucun recalcul d'image),
// vu à travers un masque fixe : trait net au bord, lueur qui s'estompe vers l'intérieur.

import { fromHex, toHex } from './color.js';

/** Version lumineuse et saturée d'une couleur (pour qu'un liseré se voie sur n'importe quelle pochette). */
export function vivid(hex, light = 0.68) {
  const rgb = fromHex(hex);
  if (!rgb) return '#ffffff';
  const [r, g, b] = rgb.map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  const d = max - min;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  const l0 = (max + min) / 2;
  const s0 = d ? d / (1 - Math.abs(2 * l0 - 1)) : 0;
  const s = s0 < 0.12 ? s0 : Math.max(s0, 0.72); // une pochette grise donne un liseré blanc, pas rose
  const c = (1 - Math.abs(2 * light - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = light - c / 2;
  const [r1, g1, b1] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return toHex([r1, g1, b1].map((v) => Math.round((v + m) * 255)));
}

export function createEdge(el, { reducedMotion = false } = {}) {
  let anim = 'lyrics';
  let lastPulse = 0;

  function setColors(c1, c2) {
    el.style.setProperty('--e1', c1);
    el.style.setProperty('--e2', c2 || c1);
  }

  /** on, épaisseur (px), lueur (0–1), animation : 'lyrics' (pulse sur les mots), 'sound' (bat au son), 'idle' (tourne), 'off' */
  function setStyle({ on = true, width = 3, glow = 0.7, animation = 'lyrics' } = {}) {
    anim = animation;
    el.hidden = !on;
    el.style.setProperty('--ew', `${clampNum(width, 1, 12)}px`);
    el.style.setProperty('--eg', String(clampNum(glow, 0, 1)));
    el.classList.toggle('still', animation === 'off' || reducedMotion);
  }

  /** Pulsation : kind 'word' (mot chanté, mode paroles) ou 'beat' (temps fort entendu, mode son). */
  function pulse(kind = 'word') {
    if (reducedMotion || el.hidden) return;
    if (!((anim === 'lyrics' && kind === 'word') || (anim === 'sound' && kind === 'beat'))) return;
    const now = performance.now();
    if (now - lastPulse < 180) return;
    lastPulse = now;
    el.classList.remove('pulse');
    void el.offsetWidth;
    el.classList.add('pulse');
    el.dataset.pulses = String(Number(el.dataset.pulses || 0) + 1);
  }

  /** Niveau sonore continu (0–1), ou null pour revenir à la normale. */
  function setLevel(level) {
    if (level == null) el.style.removeProperty('--lvl');
    else el.style.setProperty('--lvl', level.toFixed(3));
  }

  return { setColors, setStyle, pulse, setLevel };
}

function clampNum(v, a, b) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(a, Math.min(b, n)) : a;
}
