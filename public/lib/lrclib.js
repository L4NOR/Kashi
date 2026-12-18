// Kashi — minutage des paroles via LRCLIB (base ouverte de paroles synchronisées).
// Genius ne fournit aucun minutage : on récupère ici les temps de chaque ligne,
// qui servent ensuite à animer le texte Genius (voir lib/sync.js).

import { cleanTitle, normalize, similarity } from './genius.js';

// via le relais du site (LRCLIB n'est pas lisible directement depuis tous les navigateurs)
const LRCLIB = '/api/lrclib/api';
const HEADERS = { Accept: 'application/json', 'Lrclib-Client': 'Kashi (site web)' };

const toMs = (min, sec) => Math.round((Number(min) * 60 + Number(String(sec).replace(':', '.'))) * 1000);

// Lignes de crédits que certaines sources glissent dans le texte minuté
const CREDIT_RE =
  /^(作词|作曲|编曲|制作人|混音|母带|和声|录音|监制|出品|发行|吉他|贝斯|鼓|键盘|弦乐|词|曲|lyricist|lyrics by|composer|composed by|arranger|arranged by|producer|produced by|written by)\s*[:：]/i;

/**
 * Analyse un texte LRC « [mm:ss.xx] ligne » → [{ t (ms), text, words? }] trié.
 * Le LRC « enrichi » (<mm:ss.xx> devant chaque mot) donne le minutage mot à mot.
 */
export function parseLrc(lrc) {
  if (!lrc) return [];
  let offset = 0;
  const out = [];
  for (const raw of String(lrc).split(/\r?\n/)) {
    const off = raw.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/i);
    if (off) {
      offset = Number(off[1]) || 0;
      continue;
    }
    const stamps = [];
    let rest = raw;
    let m;
    const re = /^\s*\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/;
    while ((m = rest.match(re))) {
      stamps.push(toMs(m[1], m[2]));
      rest = rest.slice(m[0].length);
    }
    if (!stamps.length) continue; // balises [ar:], [ti:]…

    // minutage mot à mot éventuel
    const parts = rest.split(/<(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)>/);
    let words = null;
    if (parts.length > 1) {
      words = [];
      for (let k = 1; k < parts.length; k += 3) {
        const t = toMs(parts[k], parts[k + 1]);
        const textPart = parts[k + 2] ?? '';
        if (textPart.trim()) words.push({ t: t - offset, text: textPart });
        else if (words.length && words[words.length - 1].d == null) {
          // balise finale sans texte : fin du dernier mot
          words[words.length - 1].d = Math.max(0, t - offset - words[words.length - 1].t);
        }
      }
      if (!words.length) words = null;
    }
    const text = (words ? words.map((w) => w.text).join('') : rest).replace(/\s+/g, ' ').trim();
    if (CREDIT_RE.test(text)) continue;
    for (const t of stamps) {
      const shift = t - offset - (words ? words[0].t : 0);
      out.push({
        t: Math.max(0, t - offset),
        text,
        // pour les lignes répétées ([00:15][01:30]), on décale les mots avec la ligne
        words: words ? words.map((w) => ({ ...w, t: w.t + (stamps.length > 1 ? shift : 0) })) : undefined,
      });
    }
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

async function lrcFetch(path, params) {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== ''));
  const res = await fetch(`${LRCLIB}${path}?${qs}`, { headers: HEADERS });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`LRCLIB ${res.status}`);
  return res.json();
}

function scoreEntry(track, entry) {
  const t = normalize(cleanTitle(track.title));
  const e = normalize(cleanTitle(entry.trackName || entry.name || ''));
  const titleSim = t === e ? 1 : similarity(t, e);
  const wanted = (track.artists?.length ? track.artists : [track.artist]).map(normalize).filter(Boolean);
  const got = normalize(entry.artistName || '');
  let artistSim = 0;
  for (const a of wanted) {
    if (a && got && (got.includes(a) || a.includes(got))) artistSim = 1;
    else artistSim = Math.max(artistSim, similarity(a, got));
  }
  let score = 0.6 * titleSim + 0.4 * artistSim;
  if (track.durationMs && entry.duration) {
    const diff = Math.abs(entry.duration * 1000 - track.durationMs);
    if (diff > 4000) score -= 0.5; // autre version du morceau
    else score += 0.05 * (1 - diff / 4000);
  }
  return score;
}

function toResult(entry, how) {
  const lines = parseLrc(entry.syncedLyrics);
  if (!lines.length) return null;
  return {
    source: 'lrclib',
    id: entry.id,
    how,
    durationMs: entry.duration ? Math.round(entry.duration * 1000) : null,
    wordLevel: lines.filter((l) => l.words).length >= lines.length / 2,
    lines,
  };
}

/**
 * Cherche des paroles synchronisées pour un titre Spotify.
 * Renvoie { id, lines: [{ t, text }], durationMs } ou null, ou { instrumental: true }.
 */
export async function findSynced(track) {
  if (!track?.title) return null;
  const artist = (track.artists?.[0] || track.artist || '').trim();
  const durationS = track.durationMs ? Math.round(track.durationMs / 1000) : null;

  // 1) Correspondance exacte (titre, artiste, album, durée ±2 s)
  if (durationS && track.album && artist) {
    try {
      const exact = await lrcFetch('/get', {
        track_name: track.title,
        artist_name: artist,
        album_name: track.album,
        duration: durationS,
      });
      if (exact?.instrumental) return { instrumental: true };
      if (exact?.syncedLyrics) {
        const r = toResult(exact, 'exact');
        if (r) return r;
      }
    } catch {
      /* on passe à la recherche */
    }
  }

  // 2) Recherche, puis meilleur candidat synchronisé à la bonne durée
  const queries = [
    { track_name: cleanTitle(track.title), artist_name: artist },
    { q: `${cleanTitle(track.title)} ${artist}`.trim() },
  ];
  for (const params of queries) {
    let list;
    try {
      list = await lrcFetch('/search', params);
    } catch {
      continue;
    }
    if (!Array.isArray(list) || !list.length) continue;
    const ranked = list
      .filter((e) => e?.syncedLyrics)
      .map((e) => ({ e, s: scoreEntry(track, e) }))
      .sort((a, b) => b.s - a.s);
    if (ranked[0] && ranked[0].s >= 0.7) {
      const r = toResult(ranked[0].e, 'search');
      if (r) return r;
    }
  }
  return null;
}
