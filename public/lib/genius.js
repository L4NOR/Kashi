// Kashi — recherche et extraction des paroles sur genius.com
// Les paroles sont lues à la volée depuis la page Genius publique ;
// rien n'est stocké en dehors d'un petit cache en mémoire.

// Le navigateur ne peut pas lire genius.com depuis un autre site : on passe par le relais du site
const GENIUS = '/api/genius';

export class GeniusError extends Error {
  constructor(kind, message, status = 0) {
    super(message);
    this.name = 'GeniusError';
    this.kind = kind; // 'network' | 'blocked' | 'notfound' | 'http' | 'parse'
    this.status = status;
    this.busy = false; // « trop de requêtes » : ça passera en réessayant un peu plus tard
    this.retryAfter = 0; // secondes
  }
}

/* ------------------------------------------------------------------ */
/* Normalisation & similarité                                          */
/* ------------------------------------------------------------------ */

const VERSION_WORDS =
  'remaster(?:ed)?|version|edit|mix|live|mono|stereo|deluxe|bonus|acoustic|acoustique|' +
  'from|explicit|clean|sped up|slowed|reverb|demo|session|single|radio|extended|original|' +
  'anniversary|taylor|instrumental|karaoke|op|ed|tv size|opening|ending';

/** Retire les suffixes Spotify qui gênent la recherche (« - Remastered 2011 », « (feat. X) »…). */
export function cleanTitle(title = '') {
  const original = String(title).trim();
  let t = original;
  // « Titre - Remastered 2011 », « Titre - From "Film" »
  t = t.replace(/\s+[-–—]\s+.*$/, '');
  // (feat. X) / [with Y]
  t = t.replace(/\s*[([](?:feat\.?|ft\.?|featuring|with|avec|prod\.?)\s[^)\]]*[)\]]/gi, '');
  // (Remastered 2009), [Live], (Radio Edit)…
  t = t.replace(new RegExp(`\\s*[(\\[][^)\\]]*\\b(?:${VERSION_WORDS})\\b[^)\\]]*[)\\]]`, 'gi'), '');
  t = t.replace(/\s{2,}/g, ' ').trim();
  return t || original;
}

/** Minuscules, sans accents ni ponctuation (garde les caractères japonais, coréens…). */
export function normalize(s = '') {
  return String(s)
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[’'`´]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Coefficient de Dice sur les bigrammes de caractères (0 → 1). */
export function similarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const A = a.replace(/\s+/g, ' ');
  const B = b.replace(/\s+/g, ' ');
  if (A.length < 2 || B.length < 2) return A === B ? 1 : 0;
  const grams = (s) => {
    const m = new Map();
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2);
      m.set(g, (m.get(g) || 0) + 1);
    }
    return m;
  };
  const ga = grams(A);
  const gb = grams(B);
  let inter = 0;
  for (const [g, n] of ga) inter += Math.min(n, gb.get(g) || 0);
  return (2 * inter) / (A.length - 1 + (B.length - 1));
}

const TRANSLATION_RE =
  /\b(translation|traduction|traduccion|traducao|ubersetzung|traduzione|romanized|romanization|romanisation|перевод)\b/;

/** Note de correspondance entre un titre Spotify et un résultat Genius. */
export function scoreCandidate(track, song) {
  const tTitle = normalize(cleanTitle(track?.title || ''));
  const sTitle = normalize(cleanTitle(song?.shortTitle || song?.title || ''));

  let titleSim = similarity(tTitle, sTitle);
  if (tTitle && tTitle === sTitle) titleSim = 1;
  else if (tTitle && sTitle) {
    const [short, long] = tTitle.length <= sTitle.length ? [tTitle, sTitle] : [sTitle, tTitle];
    if (short.length >= 4 && long.includes(short)) titleSim = Math.max(titleSim, 0.85);
  }

  const wanted = (track?.artists?.length ? track.artists : [track?.artist || ''])
    .map(normalize)
    .filter(Boolean);
  const got = [normalize(song?.artist || ''), normalize(song?.primaryArtist || '')].filter(Boolean);

  let artistSim = wanted.length ? 0 : 0.5;
  for (const a of wanted) {
    for (const b of got) {
      if (a === b || (a.length >= 3 && b.includes(a)) || (b.length >= 3 && a.includes(b))) {
        artistSim = 1;
      } else {
        artistSim = Math.max(artistSim, similarity(a, b));
      }
    }
  }

  let score = 0.6 * titleSim + 0.4 * artistSim;

  // Les pages « Genius Translations / Romanizations » ne sont pas l'original
  const primary = normalize(song?.primaryArtist || '');
  if (/^genius\b/.test(primary) || TRANSLATION_RE.test(normalize(song?.title || ''))) score -= 0.35;

  return Math.max(0, Math.min(1, score));
}

/* ------------------------------------------------------------------ */
/* Réseau                                                              */
/* ------------------------------------------------------------------ */

// Genius a répondu « trop de requêtes » : on le laisse souffler avant de redemander quoi que ce soit
// (chaque requête de plus prolonge le blocage). Les paroles passent alors par le lecteur Genius du navigateur.
let busyUntil = 0;
export function geniusBusyFor() {
  return Math.max(0, busyUntil - Date.now());
}
function busyError() {
  const e = new GeniusError('blocked', 'Genius reçoit trop de demandes en ce moment.', 429);
  e.busy = true;
  e.retryAfter = Math.max(1, Math.ceil(geniusBusyFor() / 1000));
  return e;
}

async function geniusFetch(pathOrUrl, accept, { fresh = false } = {}) {
  // https://genius.com/Artiste-titre-lyrics → /api/genius/Artiste-titre-lyrics
  const url = pathOrUrl.startsWith('http') ? GENIUS + new URL(pathOrUrl).pathname : GENIUS + pathOrUrl;
  if (geniusBusyFor() > 0) throw busyError();
  let res;
  try {
    // fresh : « Recharger » passe outre les paroles gardées par l'appli (service worker)
    res = await fetch(url, { headers: { Accept: accept, ...(fresh ? { 'X-Kashi-Fresh': '1' } : {}) }, cache: fresh ? 'no-cache' : 'default' });
  } catch {
    throw new GeniusError('network', 'Impossible de joindre le relais du site.');
  }
  if (!res.ok) {
    if (res.status === 429 || res.status === 503) {
      const body = await res.json().catch(() => null);
      const after = Number(body?.retryAfter) || Number(res.headers.get('Retry-After')) || 8;
      busyUntil = Math.max(busyUntil, Date.now() + Math.min(120, Math.max(4, after)) * 1000);
      throw busyError();
    }
    const kind = res.status === 404 ? 'notfound' : res.status === 403 ? 'blocked' : 'http';
    throw new GeniusError(kind, `Genius a répondu ${res.status}.`, res.status);
  }
  return res;
}

async function geniusJson(path) {
  const res = await geniusFetch(path, 'application/json');
  try {
    return await res.json();
  } catch {
    throw new GeniusError('parse', 'Réponse Genius illisible.');
  }
}

// adresse de page → identifiant Genius (sert au lecteur intégrable de secours)
const idByUrl = new Map();
function rememberId(url, id) {
  if (!url || !id) return;
  idByUrl.set(url, id);
  if (idByUrl.size > 500) idByUrl.delete(idByUrl.keys().next().value);
}

function toSong(r) {
  rememberId(r.url, r.id);
  return {
    id: r.id,
    url: r.url,
    title: r.title_with_featured || r.full_title || r.title || '',
    shortTitle: r.title || r.title_with_featured || '',
    artist: r.artist_names || r.primary_artist?.name || '',
    primaryArtist: r.primary_artist?.name || '',
    art: r.song_art_image_thumbnail_url || r.header_image_thumbnail_url || null,
    artLarge: r.song_art_image_url || r.header_image_url || null,
    instrumental: !!r.instrumental,
    lyricsState: r.lyrics_state || null,
  };
}

function isGeniusSongUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (u.hostname === 'genius.com' || u.hostname.endsWith('.genius.com'));
  } catch {
    return false;
  }
}

function extractSongs(json) {
  const out = [];
  const ids = new Set();
  const push = (hit) => {
    const r = hit?.result;
    if (!r || !r.url || !isGeniusSongUrl(r.url)) return;
    const type = hit.type || hit.index || r._type;
    if (type && type !== 'song') return;
    if (ids.has(r.id)) return;
    ids.add(r.id);
    out.push(toSong(r));
  };
  for (const section of json?.response?.sections || []) (section.hits || []).forEach(push);
  for (const hit of json?.response?.hits || []) push(hit);
  return out;
}

/** Recherche brute sur Genius (ordre de pertinence Genius). */
export async function searchSongs(query) {
  const q = String(query || '').trim();
  if (!q) return [];
  const multi = await geniusJson(`/api/search/multi?per_page=5&q=${encodeURIComponent(q)}`);
  let songs = extractSongs(multi);
  if (!songs.length) {
    const songOnly = await geniusJson(`/api/search/song?per_page=10&q=${encodeURIComponent(q)}`).catch(() => null);
    songs = extractSongs(songOnly);
  }
  return songs;
}

/** Trouve la meilleure page Genius pour un titre Spotify. */
export async function findSong(track) {
  const title = cleanTitle(track.title);
  const primary = (track.artists?.[0] || track.artist || '').trim();
  const queries = [...new Set([`${title} ${primary}`.trim(), title].filter(Boolean))];

  const seen = new Map();
  for (const q of queries) {
    let songs;
    try {
      songs = await searchSongs(q);
    } catch (e) {
      if (seen.size) break; // la première recherche a donné des résultats : on s'en contente
      throw e;
    }
    for (const s of songs) {
      if (seen.has(s.id)) continue;
      s.score = scoreCandidate(track, s);
      seen.set(s.id, s);
    }
    const top = [...seen.values()].sort((a, b) => b.score - a.score)[0];
    if (top && top.score >= 0.75) break;
  }

  const candidates = [...seen.values()].sort((a, b) => b.score - a.score).slice(0, 10);
  return { best: candidates[0] || null, candidates };
}

/** Identifiant d'une vidéo YouTube (11 caractères) d'après son adresse, ou null. */
export function youtubeId(u) {
  try {
    const x = new URL(String(u || ''));
    const host = x.hostname.replace(/^(www|m|music)\./, '');
    let id = null;
    if (host === 'youtu.be') id = x.pathname.slice(1).split('/')[0];
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      id = x.searchParams.get('v') || x.pathname.match(/^\/(?:embed|shorts|v|live)\/([^/?#]+)/)?.[1] || null;
    }
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** Clip officiel indiqué par Genius (YouTube) et l'instant de la vidéo où commence la chanson. */
function pickClip(s) {
  const media = (s.media || []).find((m) => m?.provider === 'youtube' && youtubeId(m.url));
  const id = youtubeId(s.youtube_url) || (media ? youtubeId(media.url) : null);
  if (!id) return null;
  const start = Number(s.youtube_start ?? media?.start ?? 0);
  return { id, start: Number.isFinite(start) && start > 0 && start < 3600 ? start : 0 };
}

/** Détails d'un morceau (album, date, traductions disponibles, clip). */
export async function fetchSongDetails(id) {
  const json = await geniusJson(`/api/songs/${encodeURIComponent(id)}?text_format=plain`);
  const s = json?.response?.song;
  if (!s) return null;
  rememberId(s.url, s.id);
  for (const t of s.translation_songs || []) rememberId(t?.url, t?.id);
  return {
    id: s.id,
    url: s.url,
    title: s.title,
    artist: s.artist_names || s.primary_artist?.name || '',
    album: s.album?.name || null,
    releaseDate: s.release_date_for_display || null,
    art: s.song_art_image_url || s.header_image_url || null,
    language: s.language || null,
    clip: pickClip(s),
    translations: (s.translation_songs || [])
      .filter((t) => t?.url && isGeniusSongUrl(t.url))
      .map((t) => ({ id: t.id, url: t.url, language: t.language || null, title: t.title || '' })),
  };
}

/* ------------------------------------------------------------------ */
/* Extraction des paroles                                              */
/* ------------------------------------------------------------------ */

const BLOCK_TAGS = new Set(['DIV', 'P', 'LI', 'UL', 'OL', 'SECTION', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'BUTTON', 'SVG', 'svg', 'IFRAME', 'TEMPLATE']);

function nodeToText(node) {
  let out = '';
  node.childNodes.forEach((child) => {
    if (child.nodeType === 3) {
      // Les retours à la ligne du HTML ne comptent pas : seuls les <br> en sont.
      out += child.nodeValue.replace(/[\r\n]+/g, ' ');
    } else if (child.nodeType === 1) {
      if (SKIP_TAGS.has(child.tagName)) return;
      if (child.tagName === 'BR') {
        out += '\n';
        return;
      }
      const inner = nodeToText(child);
      if (BLOCK_TAGS.has(child.tagName)) {
        if (out && !out.endsWith('\n')) out += '\n';
        out += inner;
        if (!out.endsWith('\n')) out += '\n';
      } else {
        out += inner;
      }
    }
  });
  return out;
}

function toBlocks(raw) {
  const lines = raw
    .replace(/\r/g, '')
    .replace(/ /g, ' ')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim());
  const blocks = [];
  const gap = () => {
    if (blocks.length && blocks[blocks.length - 1].type !== 'gap') blocks.push({ type: 'gap' });
  };
  for (const line of lines) {
    if (!line) {
      gap();
      continue;
    }
    if (/^\[[^\]]{1,140}\]$/.test(line)) {
      gap();
      blocks.push({ type: 'section', text: line.slice(1, -1).trim() });
      continue;
    }
    blocks.push({ type: 'line', text: line });
  }
  while (blocks.length && blocks[0].type === 'gap') blocks.shift();
  while (blocks.length && blocks[blocks.length - 1].type === 'gap') blocks.pop();
  return blocks;
}

/**
 * Transforme le HTML d'une page Genius en blocs { type: 'section'|'line'|'gap', text }.
 * status : 'ok' | 'instrumental' | 'unreleased' | 'empty' | 'blocked'
 */
export function parseLyricsHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const containers = [...doc.querySelectorAll('[data-lyrics-container="true"]')];

  if (!containers.length) {
    if (/cf-chl|challenge-platform|<title>\s*Just a moment/i.test(html)) return { status: 'blocked', blocks: [] };
    const placeholder = doc.querySelector('[class*="LyricsPlaceholder"], [class*="lyrics-placeholder"]');
    const msg = (placeholder?.textContent || '').replace(/\s+/g, ' ').trim();
    if (/instrumental/i.test(msg)) return { status: 'instrumental', blocks: [] };
    if (msg) return { status: 'unreleased', blocks: [] };
    return { status: 'empty', blocks: [] };
  }

  const parts = containers.map((c) => {
    // En-tête Genius (contributeurs, description…) inclus dans le premier conteneur
    c.querySelectorAll('[data-exclude-from-selection="true"]').forEach((n) => n.remove());
    // Un <br> final ferme juste la ligne : il ne doit pas créer de strophe vide
    // quand Genius coupe les paroles en plusieurs conteneurs.
    return nodeToText(c).replace(/[ \t]+$/, '').replace(/\n$/, '');
  });
  const blocks = toBlocks(parts.join('\n'));
  return { status: blocks.length ? 'ok' : 'empty', blocks };
}

/**
 * Secours : le lecteur intégrable officiel de Genius (genius.com/songs/ID/embed.js), chargé par
 * TON navigateur dans un cadre isolé (genius-embed.html, sans accès au site). Utile quand Genius
 * refuse les requêtes du serveur du site mais pas celles des navigateurs.
 */
export function fetchLyricsViaEmbed(id, { timeoutMs = 12000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!/^\d{1,12}$/.test(String(id || ''))) {
      reject(new GeniusError('http', 'Identifiant Genius inconnu.'));
      return;
    }
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = 'position:fixed;width:1px;height:1px;left:-10px;top:-10px;border:0;opacity:0;pointer-events:none';
    const finish = (fn, value) => {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      frame.remove();
      fn(value);
    };
    const onMessage = (e) => {
      if (e.source !== frame.contentWindow || e.data?.type !== 'kashi:embed') return;
      const html = typeof e.data.html === 'string' ? e.data.html : '';
      if (!html.trim()) {
        finish(reject, new GeniusError('blocked', 'Le lecteur Genius n’a rien renvoyé.', 403));
        return;
      }
      // le texte seul est extrait (DOMParser n'exécute rien)
      const parsed = parseLyricsHtml(`<div data-lyrics-container="true">${html}</div>`);
      if (parsed.status === 'ok') finish(resolve, { ...parsed, via: 'embed' });
      else finish(reject, new GeniusError('blocked', 'Paroles illisibles dans le lecteur Genius.', 403));
    };
    const timer = setTimeout(() => finish(reject, new GeniusError('blocked', 'Le lecteur Genius ne répond pas.', 408)), timeoutMs);
    window.addEventListener('message', onMessage);
    frame.src = `/genius-embed.html?id=${encodeURIComponent(id)}`;
    document.body.append(frame);
  });
}

/** Télécharge et extrait les paroles d'une page Genius (relais du site, puis lecteur intégrable). */
export async function fetchLyrics(url, { id = null, fresh = false } = {}) {
  if (!isGeniusSongUrl(url)) throw new GeniusError('http', 'Adresse Genius invalide.');
  let parsed;
  try {
    // Genius saturé côté serveur : geniusFetch échoue tout de suite et le lecteur Genius,
    // chargé par le navigateur (une autre adresse, d'autres limites), prend le relais
    const res = await geniusFetch(url, 'text/html', { fresh });
    parsed = parseLyricsHtml(await res.text());
    if (parsed.status === 'blocked') throw new GeniusError('blocked', 'Genius demande une vérification anti-robot.', 403);
  } catch (e) {
    if (e?.kind === 'notfound') throw e;
    const songId = id || idByUrl.get(url);
    if (!songId) throw e;
    try {
      return await fetchLyricsViaEmbed(songId);
    } catch {
      throw e;
    }
  }
  return parsed;
}
