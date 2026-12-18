// Kashi — trouver le clip d'un titre sur YouTube, et la correspondance exacte entre le titre et son clip.
//
// 1. YouTube Music connaît, pour la plupart des titres, leur version « titre » (l'audio, comme sur Spotify)
//    et leur clip officiel. Sa file de lecture (/next) relie les deux, avec une carte des passages qui jouent
//    la même musique (segmentMap) : c'est elle qui lui permet de passer du titre au clip sans perdre la
//    position, même quand le clip a une intro, des scènes en plus ou des coupes. On s'en sert pour caler le clip.
// 2. En plus, une recherche « vidéos » sur YouTube Music propose d'autres clips (officiels d'abord).
// 3. Les vidéos que leur maison de disques interdit hors de YouTube sont écartées (oEmbed répond 401).
// 4. Facultatif : avec une clé YOUTUBE_API_KEY, l'API officielle de YouTube sert de secours.
//
// Tout passe par des requêtes en lecture seule, aux formes fixes ; le navigateur n'envoie que le titre,
// l'artiste et la durée. Les réponses de YouTube sont lues prudemment (leur forme change souvent) : on
// cherche les objets connus où qu'ils soient plutôt que de suivre un chemin exact.

const YTM = 'https://music.youtube.com';
const YT = 'https://www.youtube.com';
const YT_API = 'https://www.googleapis.com';
const TIMEOUT_MS = 6000;
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// filtres de recherche de YouTube Music (« Titres », « Vidéos »)
const FILTER_SONGS = 'EgWKAQIIAWoMEA4QChADEAQQCRAF';
const FILTER_VIDEOS = 'EgWKAQIQAWoMEA4QChADEAQQCRAF';

const base = (env, key, def) => (env?.[key] || def).replace(/\/+$/, '');

function clientContext() {
  const d = new Date();
  const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  return { client: { clientName: 'WEB_REMIX', clientVersion: `1.${ymd}.01.00`, hl: 'en', gl: 'FR' } };
}

class Busy extends Error {
  constructor(retryAfter) {
    super('busy');
    this.retryAfter = retryAfter;
  }
}

async function ytm(env, endpoint, body) {
  const url = `${base(env, 'KASHI_UPSTREAM_YTM', YTM)}/youtubei/v1/${endpoint}?prettyPrint=false`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Origin: 'https://music.youtube.com',
      Referer: 'https://music.youtube.com/',
      'User-Agent': UA,
      'Accept-Language': 'en-US,en;q=0.8,fr;q=0.6',
      Cookie: 'SOCS=CAI', // pas de page de consentement (serveurs européens)
    },
    body: JSON.stringify({ context: clientContext(), ...body }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 429) throw new Busy(Number(res.headers.get('retry-after')) || 30);
  if (!res.ok) throw new Error(`YouTube Music ${res.status}`);
  return res.json();
}

/* ------------------------------------------------------------------ */
/* Lecture des réponses de YouTube                                     */
/* ------------------------------------------------------------------ */

/** Toutes les valeurs de la clé `key`, où qu'elles soient dans l'objet. */
function* walk(obj, key, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 40) return;
  if (Array.isArray(obj)) {
    for (const v of obj) yield* walk(v, key, depth + 1);
    return;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (k === key) yield v;
    if (v && typeof v === 'object') yield* walk(v, key, depth + 1);
  }
}
const first = (obj, key) => {
  for (const v of walk(obj, key)) return v;
  return undefined;
};
const text = (x) => (typeof x === 'string' ? x : x?.simpleText || (x?.runs || []).map((r) => r.text).join('') || '');

export function parseDuration(s) {
  const m = String(s || '').trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  return ((Number(m[1] || 0) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000;
}

const TYPE_LABELS = /^(song|video|single|ep|album|episode|titre|vidéo|chanson)$/i;

/** Éléments d'une liste de résultats YouTube Music (titres ou vidéos). */
export function listItems(data) {
  const out = [];
  for (const it of walk(data, 'musicResponsiveListItemRenderer')) {
    const cols = (it.flexColumns || []).map((c) => text(c.musicResponsiveListItemFlexColumnRenderer?.text));
    const id = it.playlistItemData?.videoId || first(it.overlay, 'videoId') || first(it, 'videoId');
    if (!id || !/^[\w-]{11}$/.test(id)) continue;
    const parts = (cols[1] || '').split(' • ').map((s) => s.trim()).filter(Boolean);
    if (parts.length > 1 && TYPE_LABELS.test(parts[0])) parts.shift();
    const durText = [...parts, ...cols.slice(2), text(first(it.fixedColumns, 'text'))].find((p) => parseDuration(p));
    out.push({
      id,
      title: cols[0] || '',
      artist: parts[0] || '',
      meta: parts.slice(1).join(' • '),
      type: first(it, 'musicVideoType') || null,
      duration: parseDuration(durText),
    });
  }
  return out;
}

/** Carte des passages communs : [[début dans le titre, début dans le clip, durée], …] en ms. */
export function parseSegments(segmentMap) {
  const list = segmentMap?.segment || segmentMap?.segments || (Array.isArray(segmentMap) ? segmentMap : []);
  const out = [];
  for (const s of list) {
    if (!s || typeof s !== 'object') continue;
    const keys = Object.keys(s);
    const num = (re) => Number(s[keys.find((k) => re.test(k))]);
    const p = num(/^primary.*start/i);
    const c = num(/^counterpart.*start/i);
    const d = num(/duration/i);
    if ([p, c, d].every(Number.isFinite) && d > 0 && p >= 0 && c >= 0) out.push([p, c, d]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

/** Le clip relié au titre `songId` dans la file de lecture de YouTube Music, avec sa carte. */
export function findCounterpart(data, songId) {
  let fallback = null;
  for (const w of walk(data, 'playlistPanelVideoWrapperRenderer')) {
    const primaryId = first(w.primaryRenderer, 'videoId');
    const cp = (w.counterpart || [])[0];
    if (!cp) continue;
    const r = cp.counterpartRenderer?.playlistPanelVideoRenderer || first(cp.counterpartRenderer, 'playlistPanelVideoRenderer') || cp.counterpartRenderer || {};
    const id = r.videoId || first(r, 'videoId');
    if (!id || !/^[\w-]{11}$/.test(id)) continue;
    const found = {
      id,
      title: text(r.title),
      channel: text(r.longBylineText || r.shortBylineText).split(' • ')[0] || '',
      duration: parseDuration(text(r.lengthText)),
      type: first(r, 'musicVideoType') || 'MUSIC_VIDEO_TYPE_OMV',
      map: parseSegments(cp.segmentMap || first(cp, 'segmentMap')),
    };
    if (primaryId === songId) return found;
    fallback ||= found;
  }
  return fallback;
}

/* ------------------------------------------------------------------ */
/* Ressemblance entre le titre Spotify et un résultat                   */
/* ------------------------------------------------------------------ */

const plain = (s) =>
  String(s || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
const words = (s) => plain(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Titre sans « - Remastered 2011 », « (feat. X) », « [Radio Edit] »… */
export function cleanSongTitle(t) {
  return words(
    plain(t)
      .replace(/\s[-–—]\s.*\b(remaster(ed)?|version|edit|mix|mono|stereo|deluxe|bonus|from|anniversary|re-?recorded|taylor'?s)\b.*$/, '')
      .replace(/[([][^)\]]*\b(feat|ft|with|remaster(ed)?|version|edit|mono|stereo|bonus|deluxe|from|anniversary)\b[^)\]]*[)\]]/g, ' ')
      .replace(/\s(feat|ft)\.?\s.*$/, ''),
  );
}

const CLIP_WORDS = /\b(official|officiel(le)?|music|video|vid[eé]o|clip|mv|oficial|hd|hq|4k|remastered|version)\b/g;

function cleanVideoTitle(t, artist) {
  let s = plain(t).replace(/[([][^)\]]*[)\]]/g, ' ');
  for (const a of artistNames(artist)) s = s.replace(a, ' ');
  return words(s).replace(CLIP_WORDS, ' ').replace(/\s+/g, ' ').trim();
}

const artistNames = (a) =>
  plain(a)
    .split(/\s*(?:,|&|\bx\b|\bfeat\.?|\bft\.?|\band\b|\bet\b)\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length > 1);

/** Part des mots de a présents dans b (ou 1 si a figure tel quel dans b : titres japonais, coréens…). */
function overlap(a, b) {
  const A = a.split(' ').filter(Boolean);
  if (!A.length) return 0;
  if (b.includes(a)) return 1;
  const B = new Set(b.split(' '));
  return A.filter((w) => B.has(w)).length / A.length;
}

const BAD = /\b(lyrics?|lyric video|paroles|letra|audio|visuali[sz]er|karaoke|cover|reaction|react|sped ?up|slowed|nightcore|8d|instrumental|remix|live|concert|tour|tutorial|teaser|trailer|behind the scenes|making of|dance practice|choreography|fan ?made|amv|edit audio|1 hour|extended)\b/;
const GOOD = /(official (music )?video|clip officiel|music video|video oficial|offizielles musikvideo|\bm\/?v\b|official mv)/;

function similarity(track, cand) {
  const title = cleanSongTitle(track.title);
  const candTitle = cleanVideoTitle(cand.title, track.artist);
  const t = Math.max(overlap(title, candTitle), overlap(title, words(cand.title)));
  const who = words(`${cand.artist || ''} ${cand.channel || ''} ${cand.title || ''}`).replace(/\s+/g, ' ');
  const names = artistNames(track.artist).map(words);
  const a = names.length ? Math.max(...names.map((n) => overlap(n, who))) : 0.5;
  return { t, a };
}

/** Le résultat « titre » qui est bien celui de Spotify (même titre, même artiste, même durée). */
function bestSong(track, songs) {
  let best = null;
  for (const s of songs) {
    if (s.type && s.type !== 'MUSIC_VIDEO_TYPE_ATV') continue;
    const { t, a } = similarity(track, s);
    if (t < 0.7 || a < 0.5) continue;
    if (track.duration && s.duration && Math.abs(s.duration - track.duration) > 5000) continue;
    const score = t + a - (track.duration && s.duration ? Math.abs(s.duration - track.duration) / 20000 : 0.1);
    if (!best || score > best.score) best = { ...s, score };
  }
  return best;
}

/** Note d'une vidéo comme clip du titre (≥ 0,6 : proposée). */
export function scoreVideo(track, v) {
  const { t, a } = similarity(track, v);
  const raw = plain(v.title);
  const own = plain(track.title);
  const bad = BAD.exec(raw);
  let s = 0.45 * t + 0.3 * a;
  if (v.type === 'MUSIC_VIDEO_TYPE_OMV') s += 0.25;
  if (GOOD.test(raw)) s += 0.12;
  if (bad && !own.includes(bad[0])) s -= 0.6;
  if (track.duration && v.duration) {
    if (v.duration < track.duration - 25000) s -= 0.25; // bien plus court : extrait, teaser
    if (v.duration > track.duration + 240000) s -= 0.25; // bien plus long : film, compilation
  }
  if (t < 0.5) s -= 0.3;
  return Math.round(s * 100) / 100;
}

/* ------------------------------------------------------------------ */
/* Vérifications et secours                                            */
/* ------------------------------------------------------------------ */

/** true : lisible hors de YouTube, false : interdit (ou retiré), null : on ne sait pas. */
async function embeddable(env, id) {
  try {
    const u = `${base(env, 'KASHI_UPSTREAM_YT', YT)}/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`;
    const res = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(4000) });
    if (res.status === 401 || res.status === 403 || res.status === 404 || res.status === 400) return false;
    return res.ok ? true : null;
  } catch {
    return null;
  }
}

const isoDuration = (s) => {
  const m = String(s || '').match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  return m ? ((Number(m[1] || 0) * 60 + Number(m[2] || 0)) * 60 + Number(m[3] || 0)) * 1000 : null;
};

/** Secours : API officielle de YouTube (clé facultative YOUTUBE_API_KEY, 100 recherches par jour gratuites). */
async function viaDataApi(env, track) {
  const key = env?.YOUTUBE_API_KEY;
  if (!key) return [];
  const api = base(env, 'KASHI_UPSTREAM_YTAPI', YT_API);
  const q = `${artistNames(track.artist)[0] || track.artist} ${track.title} official video`;
  const p = new URLSearchParams({ part: 'snippet', type: 'video', videoEmbeddable: 'true', videoCategoryId: '10', maxResults: '8', q, key });
  const res = await fetch(`${api}/youtube/v3/search?${p}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) return [];
  const items = (await res.json()).items || [];
  const ids = items.map((i) => i.id?.videoId).filter((x) => /^[\w-]{11}$/.test(x || ''));
  if (!ids.length) return [];
  const durs = new Map();
  try {
    const r2 = await fetch(`${api}/youtube/v3/videos?${new URLSearchParams({ part: 'contentDetails', id: ids.join(','), key })}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (r2.ok) for (const v of (await r2.json()).items || []) durs.set(v.id, isoDuration(v.contentDetails?.duration));
  } catch {
    /* durées inconnues */
  }
  return items
    .filter((i) => ids.includes(i.id?.videoId))
    .map((i) => ({ id: i.id.videoId, title: decodeEntities(i.snippet?.title), channel: decodeEntities(i.snippet?.channelTitle), artist: '', type: null, duration: durs.get(i.id.videoId) ?? null, embeddable: true }));
}
const decodeEntities = (s) => String(s || '').replace(/&(amp|quot|#39|lt|gt);/g, (m, e) => ({ amp: '&', quot: '"', '#39': "'", lt: '<', gt: '>' })[e]);

/* ------------------------------------------------------------------ */
/* Recherche complète                                                   */
/* ------------------------------------------------------------------ */

const SAME_LENGTH_MS = 2500;

/**
 * Clips pour un titre Spotify. Renvoie { clips: [...], song, source } ; chaque clip :
 * { id, title, channel, duration, official, map, start, match, score, source }
 * match : 'map' (carte exacte de YouTube Music), 'length' (même durée que le titre : départ à 0),
 * 'approx' (calage approximatif, réglable).
 */
export async function findClips(track, env) {
  const artist = artistNames(track.artist)[0] || track.artist;
  const q = `${artist} ${cleanSongTitle(track.title) || track.title}`;
  const [songsRes, videosRes] = await Promise.allSettled([
    ytm(env, 'search', { query: q, params: FILTER_SONGS }),
    ytm(env, 'search', { query: q, params: FILTER_VIDEOS }),
  ]);
  const busy = [songsRes, videosRes].find((r) => r.status === 'rejected' && r.reason instanceof Busy);
  const songs = songsRes.status === 'fulfilled' ? listItems(songsRes.value) : [];
  const videos = videosRes.status === 'fulfilled' ? listItems(videosRes.value) : [];

  const song = bestSong(track, songs);
  let counterpart = null;
  if (song) {
    try {
      // même requête que l'appli YouTube Music quand on lance un titre : sa radio (RDAMVM…) et la précision
      // « c'est la version titre » ; sans elles, la file peut revenir sans le lien vers le clip
      const next = await ytm(env, 'next', {
        videoId: song.id,
        playlistId: `RDAMVM${song.id}`,
        isAudioOnly: true,
        enablePersistentPlaylistPanel: true,
        tunerSettingValue: 'AUTOMIX_SETTING_NORMAL',
        watchEndpointMusicSupportedConfigs: { watchEndpointMusicConfig: { hasPersistentPlaylistPanel: true, musicVideoType: 'MUSIC_VIDEO_TYPE_ATV' } },
      });
      counterpart = findCounterpart(next, song.id);
    } catch (e) {
      if (e instanceof Busy && !busy) throw e;
    }
  }

  const byId = new Map();
  const add = (c) => {
    if (!c?.id || byId.has(c.id)) return;
    byId.set(c.id, c);
  };
  if (counterpart) add({ ...counterpart, score: 1.5, source: 'ytm' });
  for (const v of videos) {
    if (song && v.id === song.id) continue;
    const score = scoreVideo(track, v);
    if (score >= 0.6) add({ ...v, channel: v.artist, score, source: 'ytm-search' });
  }
  if (!byId.size) {
    try {
      for (const v of await viaDataApi(env, track)) {
        const score = scoreVideo(track, v);
        if (score >= 0.55) add({ ...v, score, source: 'youtube-api' });
      }
    } catch {
      /* clé absente ou refusée */
    }
  }
  if (!byId.size && busy) throw busy.reason;

  let list = [...byId.values()].sort((a, b) => b.score - a.score).slice(0, 6);
  // lisibles hors de YouTube ? (les 4 premiers, en même temps)
  const checks = await Promise.all(list.slice(0, 4).map((c) => (c.embeddable === true ? true : embeddable(env, c.id))));
  list = list.filter((c, i) => (i < 4 ? checks[i] !== false : true));

  const songDur = song?.duration || track.duration || null;
  const clips = list.map((c) => {
    const map = c.map?.length ? c.map : null;
    const same = !map && songDur && c.duration && Math.abs(c.duration - songDur) <= SAME_LENGTH_MS;
    return {
      id: c.id,
      title: c.title,
      channel: c.channel || c.artist || '',
      duration: c.duration || null,
      official: c.type === 'MUSIC_VIDEO_TYPE_OMV' || c.source === 'ytm',
      map,
      start: map ? null : same ? 0 : null,
      match: map ? 'map' : same ? 'length' : 'approx',
      score: c.score,
      source: c.source,
    };
  });
  return { query: q, song: song ? { id: song.id, duration: song.duration } : null, clips, source: 'youtube-music' };
}

/* ------------------------------------------------------------------ */
/* Route /api/clip?title=…&artist=…&duration=…                         */
/* ------------------------------------------------------------------ */

const DAY = 86400;

export async function clipRoute(url, env, { json }) {
  const title = (url.searchParams.get('title') || '').trim();
  const artist = (url.searchParams.get('artist') || '').trim();
  const duration = Number(url.searchParams.get('duration')) || null;
  if (!title || !artist || title.length > 200 || artist.length > 200 || (duration && (duration < 0 || duration > 4 * 3600 * 1000))) {
    return json(400, { error: 'params', message: 'Titre et artiste attendus.' });
  }
  for (const k of url.searchParams.keys()) {
    // v : version de la recherche (le site la change quand la recherche s'améliore : les anciens résultats gardés en cache ne servent plus)
    if (!['title', 'artist', 'duration', 'v'].includes(k)) return json(400, { error: 'params', message: `Paramètre inconnu : ${k}.` });
  }
  try {
    const body = await findClips({ title, artist, duration }, env);
    // un titre sans clip est aussi gardé en cache, moins longtemps (un clip peut sortir après le titre)
    const ttl = body.clips.length ? 7 * DAY : DAY;
    return json(200, body, {
      'Cache-Control': `public, max-age=${Math.min(ttl, 6 * 3600)}`,
      'Netlify-CDN-Cache-Control': `public, durable, s-maxage=${ttl}, stale-while-revalidate=${ttl}`,
      'X-Kashi-Fresh-For': String(ttl), // pour l'appli installée (service worker)
    });
  } catch (e) {
    if (e instanceof Busy) {
      const s = Math.min(120, Math.max(10, e.retryAfter || 30));
      return json(429, { error: 'busy', retryAfter: s, message: 'YouTube reçoit trop de demandes.' }, { 'Retry-After': String(s) });
    }
    const timeout = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    return json(timeout ? 504 : 502, { error: timeout ? 'timeout' : 'upstream', message: 'YouTube ne répond pas.' });
  }
}
