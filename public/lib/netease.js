// Kashi — minutage via NetEase Cloud Music (API web publique, non officielle).
// Très bonne couverture (notamment musique japonaise, coréenne, chinoise et
// beaucoup de titres occidentaux) et souvent un minutage MOT À MOT (« yrc »).
// Point d'accès non documenté : il peut changer ou être bloqué sans prévenir.

import { cleanTitle, normalize, similarity } from './genius.js';
import { parseLrc } from './lrclib.js';

// via le relais du site : NetEase ne répond pas aux requêtes venant d'un autre site
const NE = '/api/netease';

/** Analyse le format mot à mot de NetEase : [début,durée](début,durée,0)mot… */
export function parseYrc(yrc) {
  const out = [];
  for (const raw of String(yrc || '').split(/\r?\n/)) {
    const m = raw.match(/^\[(\d+),(\d+)\](.*)$/);
    if (!m) continue; // lignes JSON de crédits, vides…
    const t = Number(m[1]);
    const d = Number(m[2]);
    const parts = m[3].split(/\((\d+),(\d+),\d+\)/);
    const words = [];
    for (let k = 1; k < parts.length; k += 3) {
      const text = parts[k + 2] ?? '';
      if (!text) continue;
      words.push({ t: Number(parts[k]), d: Number(parts[k + 1]), text });
    }
    const text = (words.length ? words.map((w) => w.text).join('') : m[3]).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    out.push({ t, d, text, words: words.length ? words : undefined });
  }
  return out
    .filter((l) => !/^(作词|作曲|编曲|制作人|词|曲)\s*[:：]/.test(l.text))
    .sort((a, b) => a.t - b.t);
}

async function getJson(url, init) {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`NetEase ${res.status}`);
  return res.json();
}

async function search(q) {
  const body = new URLSearchParams({ s: q, type: '1', limit: '10', offset: '0' });
  const json = await getJson(`${NE}/api/search/get/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body,
  });
  if (json?.code !== 200) return [];
  return (json.result?.songs || []).map((s) => ({
    id: s.id,
    name: s.name || '',
    artists: (s.artists || s.ar || []).map((a) => a.name).filter(Boolean),
    album: s.album?.name || s.al?.name || '',
    durationMs: s.duration || s.dt || null,
  }));
}

function plausible(lines) {
  if (lines.length < 3) return false;
  const last = lines[lines.length - 1].t;
  if (last <= 0 || last >= 99 * 60 * 1000) return false; // « [99:00.00] » = paroles non minutées
  return new Set(lines.map((l) => l.t)).size >= lines.length * 0.6;
}

async function lyricsFor(id) {
  let json = null;
  try {
    json = await getJson(`${NE}/api/song/lyric/v1?id=${id}&lv=-1&kv=-1&tv=-1&rv=-1&yv=-1&ytv=-1&yrv=-1`);
  } catch {
    /* ancien point d'accès ci-dessous */
  }
  if (!json?.lrc?.lyric && !json?.yrc?.lyric) {
    json = await getJson(`${NE}/api/song/lyric?id=${id}&lv=1&kv=1&tv=-1`).catch(() => null);
  }
  if (!json || json.nolyric || json.uncollected) return null;
  // romaji (titres japonais, coréens…) : minutés eux aussi, affichés en sous-titres dans la scène
  const roma = parseLrc(json.romalrc?.lyric);
  const romaji = plausible(roma) ? roma.map(({ t, text }) => ({ t, text })) : null;
  const words = parseYrc(json.yrc?.lyric);
  if (plausible(words)) return { lines: words, wordLevel: true, romaji };
  const lines = parseLrc(json.lrc?.lyric);
  if (plausible(lines)) return { lines, wordLevel: lines.filter((l) => l.words).length >= lines.length / 2, romaji };
  return null;
}

function score(track, s) {
  const t = normalize(cleanTitle(track.title));
  const n = normalize(cleanTitle(s.name));
  const titleSim = t === n ? 1 : Math.max(similarity(t, n), t && n && (t.includes(n) || n.includes(t)) ? 0.85 : 0);
  const wanted = (track.artists?.length ? track.artists : [track.artist]).map(normalize).filter(Boolean);
  let artistSim = 0;
  for (const a of wanted) {
    for (const b of s.artists.map(normalize)) {
      if (a && b && (a === b || (a.length >= 3 && b.includes(a)) || (b.length >= 3 && a.includes(b)))) artistSim = 1;
      else artistSim = Math.max(artistSim, similarity(a, b));
    }
  }
  let sc = 0.55 * titleSim + 0.45 * artistSim;
  if (track.durationMs && s.durationMs) {
    const diff = Math.abs(s.durationMs - track.durationMs);
    if (diff > 3500) sc -= 0.6;
    else sc += 0.1 * (1 - diff / 3500);
  }
  return sc;
}

/** Cherche un minutage NetEase pour un titre Spotify. */
export async function findNetease(track) {
  if (!track?.title) return null;
  const artist = (track.artists?.[0] || track.artist || '').trim();
  const title = cleanTitle(track.title);
  const seen = new Map();
  for (const q of [...new Set([`${title} ${artist}`.trim(), title])]) {
    let songs = [];
    try {
      songs = await search(q);
    } catch {
      continue;
    }
    for (const s of songs) if (!seen.has(s.id)) seen.set(s.id, { ...s, score: score(track, s) });
    if ([...seen.values()].some((s) => s.score >= 0.85)) break;
  }
  const ranked = [...seen.values()].filter((s) => s.score >= 0.7).sort((a, b) => b.score - a.score).slice(0, 3);
  for (const s of ranked) {
    const lyr = await lyricsFor(s.id).catch(() => null);
    if (lyr) return { source: 'netease', id: s.id, durationMs: s.durationMs, ...lyr };
  }
  return null;
}
