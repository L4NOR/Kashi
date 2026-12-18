// Kashi — minutage des lignes pour le mode karaoké.
// • alignLines : fait correspondre les lignes Genius aux lignes minutées (LRC)
// • estimateTimes : minutage estimé quand aucune synchro n'existe (calable au clic)
// • buildTimeline : début, durée de « remplissage » et interludes de chaque ligne

import { normalize, similarity } from './genius.js';

const MATCH_MIN = 0.45;
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const charCount = (s) => [...String(s || '')].length;

function simNormalized(na, nb) {
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const A = na.split(' ');
  const B = nb.split(' ');
  const bag = new Map();
  for (const t of A) bag.set(t, (bag.get(t) || 0) + 1);
  let inter = 0;
  for (const t of B) {
    const n = bag.get(t);
    if (n) {
      inter++;
      bag.set(t, n - 1);
    }
  }
  const tok = (2 * inter) / (A.length + B.length);
  return Math.max(tok, similarity(na, nb) * 0.95);
}

export function lineSimilarity(a, b) {
  return simNormalized(normalize(a), normalize(b));
}

/**
 * Alignement global (programmation dynamique) qui conserve l'ordre.
 * Renvoie la liste des paires [indexA, indexB].
 */
export function alignLines(aTexts, bTexts) {
  const n = aTexts.length;
  const m = bTexts.length;
  const A = aTexts.map(normalize);
  const B = bTexts.map(normalize);
  const W = m + 1;
  const dp = new Float32Array((n + 1) * W);
  const dir = new Uint8Array((n + 1) * W); // 1 diagonale, 2 haut, 3 gauche
  for (let i = 1; i <= n; i++) dir[i * W] = 2;
  for (let j = 1; j <= m; j++) dir[j] = 3;

  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      let best = dp[(i - 1) * W + j];
      let d = 2;
      const left = dp[i * W + j - 1];
      if (left > best) {
        best = left;
        d = 3;
      }
      const s = simNormalized(A[i - 1], B[j - 1]);
      if (s >= MATCH_MIN) {
        const diag = dp[(i - 1) * W + j - 1] + s;
        if (diag > best) {
          best = diag;
          d = 1;
        }
      }
      dp[i * W + j] = best;
      dir[i * W + j] = d;
    }
  }

  const pairs = [];
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const d = dir[i * W + j];
    if (d === 1) {
      pairs.push([i - 1, j - 1]);
      i--;
      j--;
    } else if (d === 2) i--;
    else j--;
  }
  return pairs.reverse();
}

/** Complète les temps manquants par interpolation et garantit l'ordre croissant. */
export function fillGaps(times, durationMs) {
  const n = times.length;
  const known = [];
  times.forEach((t, i) => t != null && known.push(i));
  if (!known.length) return null;
  const step = 2500;
  const first = known[0];
  for (let i = 0; i < first; i++) times[i] = Math.max(0, times[first] - (first - i) * step);
  for (let k = 0; k < known.length - 1; k++) {
    const a = known[k];
    const b = known[k + 1];
    for (let i = a + 1; i < b; i++) times[i] = times[a] + ((times[b] - times[a]) * (i - a)) / (b - a);
  }
  const last = known[known.length - 1];
  const end = durationMs ? durationMs - 500 : Infinity;
  for (let i = last + 1; i < n; i++) times[i] = Math.min(end, times[last] + (i - last) * step);
  for (let i = 1; i < n; i++) times[i] = Math.max(times[i], times[i - 1]);
  return times;
}

/**
 * Minutage mot à mot d'une ligne → repères [temps, part du texte déjà chantée].
 * La part est calculée en caractères, ce qui permet de l'appliquer au texte
 * Genius de la même ligne même si la ponctuation diffère un peu.
 */
export function wordMarks(line) {
  const words = line?.words;
  if (!words?.length) return null;
  const total = words.reduce((n, w) => n + charCount(w.text), 0);
  if (!total) return null;
  const marks = [];
  let acc = 0;
  for (let k = 0; k < words.length; k++) {
    const w = words[k];
    marks.push([w.t, acc / total]);
    acc += charCount(w.text);
    const end = w.d != null ? w.t + w.d : words[k + 1]?.t ?? (line.d != null ? line.t + line.d : w.t + 500);
    marks.push([end, acc / total]);
  }
  // ordre croissant garanti, doublons retirés
  const out = [];
  for (const [t, f] of marks) {
    const prev = out[out.length - 1];
    const tt = prev ? Math.max(t, prev[0]) : t;
    if (prev && prev[0] === tt && prev[1] === f) continue;
    out.push([tt, f]);
  }
  return out;
}

/** Part de la ligne chantée à l'instant t d'après ses repères mot à mot. */
export function progressAt(marks, t) {
  if (t <= marks[0][0]) return 0;
  for (let k = 1; k < marks.length; k++) {
    const [t1, f1] = marks[k];
    if (t <= t1) {
      const [t0, f0] = marks[k - 1];
      return t1 === t0 ? f1 : f0 + ((f1 - f0) * (t - t0)) / (t1 - t0);
    }
  }
  return 1;
}

/**
 * Minutage des lignes Genius à partir des lignes minutées d'une source.
 * quality ∈ [0,1] : part des lignes retrouvées des deux côtés.
 * marks[i] : repères mot à mot de la ligne i quand la source les fournit.
 */
export function syncFromLrc(texts, lrcLines, durationMs) {
  const sung = lrcLines.filter((l) => normalize(l.text));
  if (!texts.length || !sung.length) return null;
  const pairs = alignLines(
    texts,
    sung.map((l) => l.text),
  );
  if (!pairs.length) return null;
  const times = new Array(texts.length).fill(null);
  const marks = new Array(texts.length).fill(null);
  for (const [gi, li] of pairs) {
    times[gi] = sung[li].t;
    marks[gi] = wordMarks(sung[li]);
  }
  fillGaps(times, durationMs);
  const matchedA = pairs.length / texts.length;
  const matchedB = pairs.length / sung.length;
  return { times, marks, quality: Math.min(matchedA, matchedB), matchedA, matchedB };
}

/**
 * Minutage estimé : les lignes sont réparties sur la durée selon leur longueur.
 * anchors : { indexDeLigne: tempsMs } posés par l'utilisateur (clic sur une ligne).
 */
export function estimateTimes(texts, durationMs, anchors = {}) {
  const n = texts.length;
  if (!n || !durationMs) return null;
  const weights = texts.map((t) => 1.6 + Math.min(80, charCount(t)) * 0.055);
  const cum = [0];
  for (const w of weights) cum.push(cum[cum.length - 1] + w);
  const total = cum[n];

  const start = Math.min(durationMs * 0.07, 14000);
  const end = durationMs - Math.min(durationMs * 0.06, 10000);
  const rate = (end - start) / total; // ms par unité de poids

  // ancres valides, croissantes en index ET en temps
  const pts = [];
  for (const [k, v] of Object.entries(anchors || {})
    .map(([i, t]) => [Number(i), Number(t)])
    .filter(([i, t]) => Number.isInteger(i) && i >= 0 && i < n && t >= 0 && t <= durationMs)
    .sort((a, b) => a[0] - b[0])) {
    if (!pts.length || v > pts[pts.length - 1][1]) pts.push([cum[k], v]);
  }

  let knots;
  if (!pts.length) {
    knots = [
      [0, start],
      [total, end],
    ];
  } else {
    knots = [...pts];
    if (knots[0][0] > 0) knots.unshift([0, Math.max(0, knots[0][1] - knots[0][0] * rate)]);
    const last = knots[knots.length - 1];
    if (last[0] < total) {
      const t = Math.min(durationMs - 500, last[1] + (total - last[0]) * rate);
      knots.push([total, Math.max(t, last[1] + 1)]);
    }
  }

  const at = (pos) => {
    for (let k = 0; k < knots.length - 1; k++) {
      const [p0, t0] = knots[k];
      const [p1, t1] = knots[k + 1];
      if (pos <= p1 || k === knots.length - 2) {
        if (p1 === p0) return t0;
        return t0 + ((t1 - t0) * (pos - p0)) / (p1 - p0);
      }
    }
    return knots[knots.length - 1][1];
  };

  const times = texts.map((_, i) => Math.max(0, at(cum[i])));
  for (let i = 1; i < n; i++) times[i] = Math.max(times[i], times[i - 1]);
  return times;
}

/**
 * Construit la frise : pour chaque ligne, son début et la durée de remplissage ;
 * plus les interludes (passages instrumentaux) assez longs pour afficher « • • • ».
 */
export function buildTimeline(texts, times, durationMs, offset = 0, wordMarksList = null) {
  const n = texts.length;
  const starts = times.map((t) => Math.max(0, t + offset));
  const durs = new Array(n);
  const marks = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const m = wordMarksList?.[i];
    if (m?.length) {
      // minutage mot à mot : le remplissage suit exactement les mots
      marks[i] = m.map(([t, f]) => [Math.max(0, t + offset), f]);
      durs[i] = Math.max(300, marks[i][marks[i].length - 1][0] - starts[i]);
      continue;
    }
    const sung = clamp(charCount(texts[i]) * 70 + 900, 1200, 7000);
    const next = i + 1 < n ? starts[i + 1] : durationMs ? Math.max(durationMs, starts[i]) : starts[i] + sung;
    const avail = Math.max(250, next - starts[i]);
    durs[i] = Math.min(avail, sung);
  }
  const interludes = [];
  if (n && starts[0] >= 5000) interludes.push({ before: 0, start: 0, end: starts[0] });
  for (let i = 1; i < n; i++) {
    const gapStart = starts[i - 1] + durs[i - 1] + 600;
    if (starts[i] - gapStart >= 5000) interludes.push({ before: i, start: gapStart, end: starts[i] });
  }
  return { starts, durs, marks, interludes, durationMs: durationMs || null };
}

/** Index de la dernière ligne commencée à l'instant t (-1 avant la première). */
export function lineAt(starts, t) {
  let lo = 0;
  let hi = starts.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}
