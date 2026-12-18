// Kashi — relais serveur.
// Un site ne peut pas lire genius.com, NetEase ou LRCLIB directement depuis le navigateur
// (ces services n'autorisent pas les requêtes venant d'un autre site). Ce relais fait la requête
// à la place du navigateur, uniquement vers une liste fermée d'adresses, en lecture seule.
//
// Utilisé tel quel par la fonction Netlify (netlify/functions/api.mjs) et par le serveur local
// (server/dev.mjs). Aucune dépendance : Node 20+ (fetch, Request, Response intégrés).
import { clipRoute, findClips } from './clips.mjs';

const UPSTREAM = {
  genius: 'https://genius.com',
  lrclib: 'https://lrclib.net',
  netease: 'https://music.163.com',
};

// Navigateur ordinaire : Genius et NetEase refusent plus souvent les clients « robots »
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TIMEOUT_MS = 10_000;
const MAX_BYTES = 6 * 1024 * 1024;

// API officielle de Genius (facultative) : avec un jeton gratuit (GENIUS_ACCESS_TOKEN), la recherche et
// la fiche des titres passent par api.genius.com, limitée par jeton et non par adresse IP comme le site.
const GENIUS_API = 'https://api.genius.com';

// « Trop de requêtes » : un nouvel essai si Genius demande d'attendre peu, puis on laisse souffler
// le service quelques secondes (relancer aussitôt prolongerait le blocage).
const RETRY_MAX_WAIT_MS = 2500;
const cooldownUntil = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function retryAfterSeconds(res) {
  const h = res.headers.get('retry-after');
  if (!h) return null;
  const n = Number(h);
  if (Number.isFinite(n)) return Math.max(0, n);
  const at = Date.parse(h);
  return Number.isFinite(at) ? Math.max(0, (at - Date.now()) / 1000) : null;
}

const IMAGE_HOSTS = [/^i\.scdn\.co$/, /^mosaic\.scdn\.co$/, /^[a-z0-9-]+\.spotifycdn\.com$/, /^images\.genius\.com$/, /^t2\.genius\.com$/, /^images\.rapgenius\.com$/, /^i[0-9]?\.ytimg\.com$/];

const DAY = 86400;

/* ------------------------------------------------------------------ */
/* Routes autorisées                                                   */
/* ------------------------------------------------------------------ */

// Chaque route : service, motif du chemin distant, paramètres permis, type, durée de cache
const ROUTES = [
  { service: 'genius', path: /^\/api\/search\/(multi|song)$/, params: ['q', 'per_page'], kind: 'json', ttl: DAY },
  { service: 'genius', path: /^\/api\/songs\/\d{1,12}$/, params: ['text_format'], kind: 'json', ttl: DAY },
  // page de paroles : https://genius.com/Artiste-titre-lyrics (traductions comprises)
  { service: 'genius', path: /^\/[A-Za-z0-9][A-Za-z0-9%._~-]{0,300}-lyrics$/, params: [], kind: 'lyrics', ttl: DAY },
  { service: 'lrclib', path: /^\/api\/(get|search)$/, params: ['track_name', 'artist_name', 'album_name', 'duration', 'q'], kind: 'json', ttl: DAY },
  { service: 'netease', path: /^\/api\/song\/lyric(\/v1)?$/, params: ['id', 'lv', 'kv', 'tv', 'rv', 'yv', 'ytv', 'yrv'], kind: 'json', ttl: DAY },
  { service: 'netease', path: /^\/api\/search\/get\/?$/, params: [], form: ['s', 'type', 'limit', 'offset'], kind: 'json', ttl: DAY },
];

/* ------------------------------------------------------------------ */
/* Réponses                                                            */
/* ------------------------------------------------------------------ */

function json(status, body, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
  });
}

const fail = (status, error, message) => json(status, { error, message });

function cacheHeaders(ttl) {
  return {
    'Cache-Control': `public, max-age=${Math.min(ttl, 3600)}`,
    // cache partagé de Netlify : la même requête ne repart pas vers Genius pendant ce temps
    'Netlify-CDN-Cache-Control': `public, durable, s-maxage=${ttl}, stale-while-revalidate=${ttl * 7}`,
  };
}

async function readLimited(res) {
  const len = Number(res.headers.get('content-length') || 0);
  if (len > MAX_BYTES) throw Object.assign(new Error('too_large'), { code: 'too_large' });
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength > MAX_BYTES) throw Object.assign(new Error('too_large'), { code: 'too_large' });
  return buf;
}

// Page « Un instant… » de Cloudflare au lieu des paroles
const CHALLENGE_RE = /cf-chl|challenge-platform|<title>\s*Just a moment|cf_chl_opt|Attention Required! \| Cloudflare/i;

/** Ne garde de la page Genius que le <body>, sans scripts, styles ni SVG (souvent 10 fois plus léger). */
export function trimLyricsPage(html) {
  const start = html.search(/<body[\s>]/i);
  let body = start >= 0 ? html.slice(start) : html;
  body = body
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, '')
    .replace(/<svg\b[\s\S]*?<\/svg\s*>/gi, '')
    .replace(/<noscript\b[\s\S]*?<\/noscript\s*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  return `<!doctype html><html><head><meta charset="utf-8"></head>${body}`;
}

/* ------------------------------------------------------------------ */
/* Relais                                                              */
/* ------------------------------------------------------------------ */

function upstreamBase(service, env) {
  const override = env?.[`KASHI_UPSTREAM_${service.toUpperCase()}`];
  return (override || UPSTREAM[service]).replace(/\/+$/, '');
}

function upstreamHeaders(service, kind) {
  if (service === 'lrclib') {
    return { Accept: 'application/json', 'User-Agent': 'Kashi (site web, https://github.com)', 'Lrclib-Client': 'Kashi (site web)' };
  }
  const h = {
    'User-Agent': BROWSER_UA,
    'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
    Accept: kind === 'lyrics' ? 'text/html,application/xhtml+xml' : 'application/json, text/plain, */*',
  };
  if (service === 'netease') h.Referer = 'https://music.163.com/';
  return h;
}

async function relay(service, subPath, url, request, env) {
  const route = ROUTES.find((r) => r.service === service && r.path.test(subPath));
  if (!route) return fail(404, 'route', 'Adresse non autorisée par le relais.');

  const isForm = !!route.form;
  if (isForm ? request.method !== 'POST' : request.method !== 'GET') return fail(405, 'method', 'Méthode non autorisée.');

  // seuls les paramètres connus passent, réencodés
  const qs = new URLSearchParams();
  for (const name of route.params) {
    const v = url.searchParams.get(name);
    if (v != null && v.length <= 300) qs.set(name, v);
  }
  let body;
  if (isForm) {
    const raw = await request.text();
    if (raw.length > 2000) return fail(413, 'too_large', 'Requête trop longue.');
    const inForm = new URLSearchParams(raw);
    body = new URLSearchParams();
    for (const name of route.form) {
      const v = inForm.get(name);
      if (v != null && v.length <= 300) body.set(name, v);
    }
  }

  if (service === 'genius') {
    const official = await viaOfficialApi(subPath, qs, route, env);
    if (official) return official;
  }

  const wait = (cooldownUntil[service] || 0) - Date.now();
  if (wait > 0) return busy(service, Math.ceil(wait / 1000));

  const target = `${upstreamBase(service, env)}${subPath}${qs.toString() ? `?${qs}` : ''}`;
  const headers = upstreamHeaders(service, route.kind);
  if (isForm) headers['Content-Type'] = 'application/x-www-form-urlencoded';

  const started = Date.now();
  const attempt = (timeout) =>
    fetch(target, { method: request.method, headers, body: body?.toString(), redirect: 'follow', signal: AbortSignal.timeout(timeout) });
  let res;
  try {
    res = await attempt(TIMEOUT_MS);
    if (res.status === 429 || res.status === 503) {
      const after = retryAfterSeconds(res);
      const pause = after == null ? 700 + Math.random() * 700 : after * 1000;
      const left = TIMEOUT_MS - (Date.now() - started) - pause;
      if (pause <= RETRY_MAX_WAIT_MS && left > 2500) {
        await res.body?.cancel().catch(() => {});
        await sleep(pause);
        res = await attempt(left);
      }
    }
  } catch (e) {
    const timeout = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    return fail(504, timeout ? 'timeout' : 'network', `${service} ne répond pas.`);
  }
  if (res.status === 429 || res.status === 503) {
    const s = Math.round(Math.min(60, Math.max(5, retryAfterSeconds(res) ?? 8)));
    cooldownUntil[service] = Date.now() + s * 1000;
    return busy(service, s);
  }

  if (res.status === 404) {
    return new Response(JSON.stringify({ error: 'notfound' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...cacheHeaders(3600) },
    });
  }
  if (res.status === 403) return fail(403, 'blocked', `${service} refuse la requête (403).`);
  if (!res.ok) return fail(502, 'upstream', `${service} a répondu ${res.status}.`);

  let buf;
  try {
    buf = await readLimited(res);
  } catch {
    return fail(502, 'too_large', 'Réponse trop lourde.');
  }

  if (route.kind === 'lyrics') {
    const html = new TextDecoder().decode(buf);
    if (CHALLENGE_RE.test(html) && !/data-lyrics-container/.test(html)) {
      return fail(403, 'blocked', 'Genius demande une vérification anti-robot au serveur.');
    }
    return new Response(trimLyricsPage(html), {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8', ...cacheHeaders(route.ttl) },
    });
  }

  // JSON : on vérifie que c'en est bien (une page anti-robot peut répondre 200 en HTML)
  const text = new TextDecoder().decode(buf);
  try {
    JSON.parse(text);
  } catch {
    return fail(CHALLENGE_RE.test(text) ? 403 : 502, CHALLENGE_RE.test(text) ? 'blocked' : 'parse', `Réponse ${service} illisible.`);
  }
  return new Response(text, { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cacheHeaders(route.ttl) } });
}

function busy(service, seconds) {
  return json(
    429,
    { error: 'busy', retryAfter: seconds, message: `${service === 'genius' ? 'Genius' : service} reçoit trop de demandes, nouvel essai dans ${seconds} s.` },
    { 'Retry-After': String(seconds) },
  );
}

/** Recherche et fiche d'un titre par l'API officielle (si un jeton est configuré). null : on passe par le site. */
async function viaOfficialApi(subPath, qs, route, env) {
  const token = env?.GENIUS_ACCESS_TOKEN;
  if (!token || route.kind !== 'json') return null;
  let path;
  if (/^\/api\/search\/(multi|song)$/.test(subPath)) {
    const q = qs.get('q');
    if (!q) return null;
    path = `/search?${new URLSearchParams({ q, per_page: String(Math.min(20, Number(qs.get('per_page')) || 10)) })}`;
  } else if (/^\/api\/songs\/\d{1,12}$/.test(subPath)) {
    path = `${subPath.slice(4)}?text_format=${qs.get('text_format') === 'html' ? 'html' : 'plain'}`;
  } else return null;
  const base = (env?.KASHI_UPSTREAM_GENIUSAPI || GENIUS_API).replace(/\/+$/, '');
  try {
    const res = await fetch(base + path, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'User-Agent': 'Kashi (site web)' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null; // jeton refusé, quota atteint… : le site public prend le relais
    const text = new TextDecoder().decode(await readLimited(res));
    if (!JSON.parse(text)?.response) return null;
    return new Response(text, {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Kashi-Source': 'api.genius.com', ...cacheHeaders(route.ttl) },
    });
  } catch {
    return null;
  }
}

async function relayImage(url, env) {
  const raw = url.searchParams.get('u') || '';
  let src;
  try {
    src = new URL(raw);
  } catch {
    return fail(400, 'url', 'Adresse d’image invalide.');
  }
  if (src.protocol !== 'https:' || !IMAGE_HOSTS.some((re) => re.test(src.hostname)) || src.username || src.password || src.port) {
    return fail(403, 'host', 'Image hors des sites autorisés.');
  }
  const override = env?.KASHI_UPSTREAM_IMG;
  const target = override ? `${override.replace(/\/+$/, '')}/${src.hostname}${src.pathname}` : src.href;
  let res;
  try {
    res = await fetch(target, { headers: { 'User-Agent': BROWSER_UA, Accept: 'image/*' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    return fail(504, 'network', 'Image injoignable.');
  }
  const type = res.headers.get('content-type') || '';
  if (!res.ok) return fail(res.status === 404 ? 404 : 502, 'upstream', `Image : ${res.status}.`);
  if (!/^image\/(jpeg|png|webp|gif|avif)/i.test(type)) return fail(502, 'type', 'Ce n’est pas une image.');
  let buf;
  try {
    buf = await readLimited(res);
  } catch {
    return fail(502, 'too_large', 'Image trop lourde.');
  }
  return new Response(buf, { status: 200, headers: { 'Content-Type': type, ...cacheHeaders(30 * DAY) } });
}

/* ------------------------------------------------------------------ */
/* Diagnostic : ce que le serveur du site arrive à joindre             */
/* ------------------------------------------------------------------ */

const DIAG_SONG = { title: 'Bohemian Rhapsody', artist: 'Queen' };
const DIAG_TTL = 20_000; // un diagnostic toutes les 20 s au plus (le relais n'est pas un outil de test de charge)
let diagCache = null;

async function probe(service, path, env, { method = 'GET', form = null, kind = 'json' } = {}) {
  const headers = upstreamHeaders(service, kind);
  if (form) headers['Content-Type'] = 'application/x-www-form-urlencoded';
  const res = await fetch(`${upstreamBase(service, env)}${path}`, {
    method,
    headers,
    body: form ? new URLSearchParams(form).toString() : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  return { status: res.status, text, blocked: [403, 429, 503].includes(res.status) || CHALLENGE_RE.test(text.slice(0, 4000)) };
}

async function check(id, label, fn) {
  const t0 = Date.now();
  try {
    const r = await fn();
    return { id, label, ms: Date.now() - t0, ...r };
  } catch (e) {
    const timeout = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    return { id, label, ms: Date.now() - t0, ok: false, detail: timeout ? 'Pas de réponse en 10 s.' : `Injoignable (${e?.message || e}).` };
  }
}

const skipped = (id, label, why) => ({ id, label, ok: null, ms: 0, detail: why });

async function runDiagnostic(env) {
  const q = `${DIAG_SONG.title} ${DIAG_SONG.artist}`;
  let song = null;

  // API officielle (jeton) : testée d'abord, car elle prend le relais du site de Genius pour la recherche
  let officialSong = null;
  const official = env?.GENIUS_ACCESS_TOKEN
    ? check('genius_api', 'Genius : API officielle (jeton)', async () => {
        const base = (env?.KASHI_UPSTREAM_GENIUSAPI || GENIUS_API).replace(/\/+$/, '');
        const res = await fetch(`${base}/search?q=${encodeURIComponent(q)}&per_page=5`, {
          headers: { Authorization: `Bearer ${env.GENIUS_ACCESS_TOKEN}`, Accept: 'application/json', 'User-Agent': 'Kashi (site web)' },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (res.status === 401) return { ok: false, status: 401, detail: 'Jeton GENIUS_ACCESS_TOKEN refusé : vérifie-le sur genius.com/api-clients (bouton « Generate Access Token »).' };
        if (!res.ok) return { ok: false, status: res.status, detail: `Réponse ${res.status}. Le site public de Genius prend le relais.` };
        const hit = ((await res.json())?.response?.hits || []).find((h) => (h.type || h.index) === 'song' && h.result?.url);
        if (!hit) return { ok: false, status: 200, detail: 'Jeton accepté, mais aucun résultat pour le titre de test.' };
        officialSong = { id: hit.result.id, url: hit.result.url, title: hit.result.full_title || hit.result.title };
        return { ok: true, status: 200, detail: `Jeton accepté : recherche et fiches des titres par l’API officielle (« ${officialSong.title} » trouvé).` };
      })
    : Promise.resolve(
        skipped('genius_api', 'Genius : API officielle (jeton)', 'Conseillé : Genius bloque souvent les serveurs de Netlify. Avec un jeton GENIUS_ACCESS_TOKEN, la recherche passe par l’API officielle (voir le README).'),
      );

  const genius = (async () => {
    await official;
    const search = await check('genius_search', 'Genius : recherche', async () => {
      const r = await probe('genius', `/api/search/multi?per_page=5&q=${encodeURIComponent(q)}`, env);
      if (r.blocked && officialSong) {
        song = officialSong;
        return { ok: true, status: r.status, detail: `Le site de Genius refuse le serveur (${r.status}), mais l’API officielle trouve les titres : rien à faire.` };
      }
      if (r.blocked) return { ok: false, status: r.status, detail: `Genius refuse le serveur (${r.status}) : sans jeton GENIUS_ACCESS_TOKEN, les titres ne sont pas trouvés sur Genius et les paroles viennent de LRCLIB ou NetEase.` };
      if (r.status !== 200) return { ok: false, status: r.status, detail: `Réponse ${r.status}.` };
      const json = JSON.parse(r.text);
      const hits = [...(json?.response?.sections || []).flatMap((s) => s.hits || []), ...(json?.response?.hits || [])];
      const hit = hits.find((h) => (h.type || h.index) === 'song' && h.result?.url);
      if (!hit) return { ok: false, status: 200, detail: 'Aucun résultat.' };
      song = { id: hit.result.id, url: hit.result.url, title: hit.result.full_title || hit.result.title };
      return { ok: true, status: 200, detail: `Trouvé : ${song.title}.` };
    });
    if (!song) {
      return [search, skipped('genius_song', 'Genius : fiche du titre', 'Sans résultat de recherche.'), skipped('genius_page', 'Genius : page des paroles', 'Sans résultat de recherche.')];
    }
    const [details, page] = await Promise.all([
      check('genius_song', 'Genius : fiche du titre', async () => {
        const viaApi = await viaOfficialApi(`/api/songs/${song.id}`, new URLSearchParams({ text_format: 'plain' }), { kind: 'json', ttl: 60 }, env);
        if (viaApi) return { ok: true, status: 200, detail: 'Album, date, traductions et clip disponibles (API officielle).' };
        const r = await probe('genius', `/api/songs/${song.id}?text_format=plain`, env);
        if (r.blocked) return { ok: false, status: r.status, detail: `Genius refuse le serveur (${r.status}).` };
        const ok = r.status === 200 && !!JSON.parse(r.text)?.response?.song;
        return { ok, status: r.status, detail: ok ? 'Album, date et traductions disponibles.' : `Réponse ${r.status}.` };
      }),
      check('genius_page', 'Genius : page des paroles', async () => {
        let path;
        try {
          path = new URL(song.url).pathname;
        } catch {
          return { ok: false, detail: 'Adresse de page invalide.' };
        }
        const r = await probe('genius', path, env, { kind: 'lyrics' });
        if (r.blocked && !/data-lyrics-container/.test(r.text)) {
          return { ok: false, status: r.status, detail: 'Genius demande une vérification anti-robot au serveur. Le lecteur Genius de ton navigateur prendra le relais (voir plus bas).' };
        }
        const ok = r.status === 200 && /data-lyrics-container/.test(r.text);
        return { ok, status: r.status, detail: ok ? 'Paroles lisibles par le serveur.' : `Page reçue (${r.status}) mais sans paroles reconnaissables : Genius a peut-être changé sa page.` };
      }),
    ]);
    return [search, details, page];
  })();

  const lrclib = check('lrclib', 'LRCLIB : timecodes', async () => {
    const r = await probe('lrclib', `/api/search?track_name=${encodeURIComponent(DIAG_SONG.title)}&artist_name=${encodeURIComponent(DIAG_SONG.artist)}`, env);
    if (r.status !== 200) return { ok: false, status: r.status, detail: `Réponse ${r.status}.` };
    const list = JSON.parse(r.text);
    const synced = Array.isArray(list) ? list.filter((x) => x.syncedLyrics).length : 0;
    return { ok: synced > 0, status: 200, detail: synced ? `${synced} version(s) synchronisée(s) trouvée(s).` : 'Aucune version synchronisée.' };
  });

  const netease = (async () => {
    let id = null;
    const search = await check('netease_search', 'NetEase : recherche', async () => {
      const r = await probe('netease', '/api/search/get/', env, { method: 'POST', form: { s: q, type: '1', limit: '5', offset: '0' } });
      if (r.status !== 200) return { ok: false, status: r.status, detail: `Réponse ${r.status}.` };
      const json = JSON.parse(r.text);
      id = json?.result?.songs?.[0]?.id || null;
      return { ok: !!id, status: 200, detail: id ? 'Titre trouvé.' : `Aucun résultat (code ${json?.code ?? '?'}). NetEase limite parfois les serveurs hors de Chine.` };
    });
    if (!id) return [search, skipped('netease_lyric', 'NetEase : timecodes', 'Sans résultat de recherche.')];
    const lyric = await check('netease_lyric', 'NetEase : timecodes', async () => {
      const r = await probe('netease', `/api/song/lyric/v1?id=${id}&lv=-1&kv=-1&tv=-1&rv=-1&yv=-1&ytv=-1&yrv=-1`, env);
      if (r.status !== 200) return { ok: false, status: r.status, detail: `Réponse ${r.status}.` };
      const json = JSON.parse(r.text);
      const lrc = !!json?.lrc?.lyric;
      const yrc = !!json?.yrc?.lyric;
      return { ok: lrc || yrc, status: 200, detail: yrc ? 'Timecodes mot à mot disponibles.' : lrc ? 'Timecodes ligne par ligne disponibles.' : 'Pas de timecodes pour ce titre.' };
    });
    return [search, lyric];
  })();

  const youtube = check('youtube', 'YouTube : clips', async () => {
    const r = await findClips({ title: DIAG_SONG.title, artist: DIAG_SONG.artist, duration: 354000 }, env);
    const c = r.clips[0];
    if (!c) return { ok: false, status: 200, detail: 'Aucun clip trouvé. YouTube Music a peut-être changé ; le clip indiqué par Genius reste proposé.' };
    const how =
      c.match === 'map'
        ? 'calé passage par passage grâce à la carte de YouTube Music'
        : c.source === 'ytm'
          ? `relié au titre par YouTube Music, mais sans carte des passages : ${c.match === 'length' ? 'même durée, départ à 0' : 'calage approximatif'}`
          : `trouvé par la recherche : ${c.match === 'length' ? 'même durée, départ à 0' : 'calage approximatif'}`;
    const songNote = r.song ? '' : ' Version « titre » introuvable sur YouTube Music.';
    return { ok: true, status: 200, detail: `Clip « ${c.title} » ${how}. ${r.clips.length} au choix.${songNote}` };
  });

  const [o, g, l, n, y] = await Promise.all([official, genius, lrclib, netease, youtube]);
  return {
    at: new Date().toISOString(),
    server: { region: env?.AWS_REGION || env?.NETLIFY_REGION || 'local', node: globalThis.process?.version || '?' },
    song: song ? { id: song.id, url: song.url } : null,
    checks: [o, ...g, l, ...n, y],
  };
}

async function diagnostic(env) {
  const ttl = Number(env?.KASHI_DIAG_TTL ?? DIAG_TTL);
  if (!diagCache || Date.now() - diagCache.at > ttl) {
    diagCache = { at: Date.now(), body: await runDiagnostic(env) };
  }
  return json(200, diagCache.body);
}

/**
 * Point d'entrée : /api/genius/…, /api/lrclib/…, /api/netease/…, /api/img?u=…, /api/clip?title=…, /api/health, /api/diagnostic
 * @param {Request} request
 * @param {Record<string,string>} [env] variables d'environnement (surcharges pour les tests)
 */
export async function handle(request, env = globalThis.process?.env || {}) {
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return fail(400, 'url', 'Adresse invalide.');
  }
  // Un autre site qui essaierait de se servir du relais depuis le navigateur de ses visiteurs
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return fail(403, 'cross_site', 'Relais réservé à ce site.');

  const m = url.pathname.match(/^\/api\/([a-z]+)(\/.*)?$/);
  if (!m) return fail(404, 'route', 'Adresse inconnue.');
  const [, service, rest = ''] = m;

  if (service === 'health') return json(200, { ok: true, service: 'kashi' });
  if (service === 'diagnostic') return request.method === 'GET' ? diagnostic(env) : fail(405, 'method', 'Méthode non autorisée.');
  if (service === 'img') return request.method === 'GET' ? relayImage(url, env) : fail(405, 'method', 'Méthode non autorisée.');
  if (service === 'clip' && !rest) return request.method === 'GET' ? clipRoute(url, env, { json }) : fail(405, 'method', 'Méthode non autorisée.');
  if (!UPSTREAM[service]) return fail(404, 'route', 'Service inconnu.');

  // pas de « .. » ni de doubles barres : le chemin distant doit être propre
  if (rest.includes('..') || rest.includes('//') || rest.includes('\\')) return fail(400, 'path', 'Chemin invalide.');
  return relay(service, rest, url, request, env);
}
