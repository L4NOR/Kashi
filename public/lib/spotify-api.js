// Kashi — API Web Spotify : suit le titre en cours sur tous tes appareils (appli, web, téléphone).
// Connexion OAuth PKCE par redirection : aucun secret n'est stocké sur le site.

import { kv } from './kv.js';
import { CONFIG } from '../config.js';

// connexion en cours (vérificateur PKCE, state) : localStorage, car avec l'appli installée le retour de Spotify
// peut arriver dans une autre fenêtre que celle qui l'a demandé
const PENDING = 'kashi:spotifyLogin';

const AUTH_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const API = 'https://api.spotify.com/v1';
// titre en cours, commandes (lecture, pause, suivant…), lecteur intégré (streaming + profil, exigés par Spotify)
const SCOPES = 'user-read-currently-playing user-read-playback-state user-modify-playback-state streaming user-read-email user-read-private';
export const SCOPE_NEEDS = Object.freeze({
  read: ['user-read-currently-playing', 'user-read-playback-state'],
  control: ['user-modify-playback-state'],
  player: ['streaming', 'user-read-email', 'user-read-private'],
});

export class SpotifyError extends Error {
  constructor(message, code = 'error', status = 0) {
    super(message);
    this.name = 'SpotifyError';
    this.code = code;
    this.status = status;
  }
}

/** Adresse de retour à déclarer dans l'app Spotify : le dossier du site (ex. https://kashi.netlify.app/). */
export function getRedirectUri() {
  return location.origin + location.pathname.replace(/[^/]*$/, '');
}

export async function getClientId() {
  const { spotifyClientId } = await kv.get('spotifyClientId');
  return spotifyClientId || CONFIG.spotifyClientId || '';
}

/** Le Client ID est-il fixé dans config.js (rien à saisir pour les visiteurs) ? */
export function clientIdFromConfig() {
  return !!CONFIG.spotifyClientId;
}

export async function setClientId(id) {
  const clean = String(id || '').trim();
  const previous = await getClientId();
  await kv.set({ spotifyClientId: clean });
  if (previous !== clean) await kv.remove('spotifyAuth');
}

async function getAuth() {
  const { spotifyAuth } = await kv.get('spotifyAuth');
  return spotifyAuth || null;
}

async function setAuth(auth) {
  if (auth) await kv.set({ spotifyAuth: auth });
  else await kv.remove('spotifyAuth');
}

export async function isConnected() {
  return !!(await getAuth())?.refreshToken;
}

export async function disconnect() {
  await setAuth(null);
}

const b64url = (bytes) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function makePkce() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(64)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: b64url(new Uint8Array(digest)) };
}

async function tokenRequest(params) {
  let res;
  try {
    res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params),
    });
  } catch {
    throw new SpotifyError('Impossible de joindre Spotify.', 'network');
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new SpotifyError(json.error_description || json.error || `Erreur Spotify ${res.status}`, json.error || 'http', res.status);
  }
  return json;
}

async function storeToken(tok, previous = null) {
  const auth = {
    accessToken: tok.access_token,
    refreshToken: tok.refresh_token || previous?.refreshToken,
    expiresAt: Date.now() + Math.max(60, (tok.expires_in || 3600) - 60) * 1000,
    scope: tok.scope || previous?.scope || '',
  };
  await setAuth(auth);
  return auth;
}

/** Part vers la page de connexion Spotify ; le retour est traité par completeLogin(). */
export async function connect() {
  const clientId = await getClientId();
  if (!clientId) throw new SpotifyError("Renseigne d'abord le Client ID de ton app Spotify.", 'no_client');

  const redirectUri = getRedirectUri();
  const { verifier, challenge } = await makePkce();
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  localStorage.setItem(PENDING, JSON.stringify({ verifier, state, clientId, redirectUri, back: location.pathname, at: Date.now() }));
  location.assign(
    `${AUTH_URL}?${new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      code_challenge_method: 'S256',
      code_challenge: challenge,
      scope: SCOPES,
      state,
    })}`,
  );
}

/**
 * Au chargement d'une page : termine une connexion Spotify si l'adresse contient ?code=… ou ?error=….
 * @returns {Promise<null | { ok: true, back?: string } | { error: string }>} null s'il n'y avait rien à traiter
 */
export async function completeLogin() {
  const params = new URLSearchParams(location.search);
  if (!params.has('state') || !(params.has('code') || params.has('error'))) return null;
  let pending = null;
  try {
    pending = JSON.parse(localStorage.getItem(PENDING) || 'null');
  } catch {
    /* ignore */
  }
  localStorage.removeItem(PENDING);
  // on retire code et state de l'adresse (historique, favoris, partage)
  const clean = new URL(location.href);
  ['code', 'state', 'error', 'error_description'].forEach((k) => clean.searchParams.delete(k));
  history.replaceState(null, '', clean.pathname + clean.search + clean.hash);

  if (params.get('error')) {
    return { error: params.get('error') === 'access_denied' ? 'Connexion annulée.' : `Spotify a refusé l'accès : ${params.get('error')}.` };
  }
  if (!pending || pending.state !== params.get('state') || Date.now() - pending.at > 15 * 60 * 1000) {
    return { error: 'Réponse Spotify invalide ou expirée : relance la connexion.' };
  }
  try {
    const tok = await tokenRequest({
      grant_type: 'authorization_code',
      code: params.get('code'),
      redirect_uri: pending.redirectUri,
      client_id: pending.clientId,
      code_verifier: pending.verifier,
    });
    await storeToken(tok);
    return { ok: true, back: pending.back };
  } catch (e) {
    return { error: e.message };
  }
}

let refreshing = null;

async function accessToken(force = false) {
  const auth = await getAuth();
  if (!auth?.refreshToken) return null;
  if (!force && auth.accessToken && Date.now() < auth.expiresAt) return auth.accessToken;
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const tok = await tokenRequest({
          grant_type: 'refresh_token',
          refresh_token: auth.refreshToken,
          client_id: await getClientId(),
        });
        return (await storeToken(tok, auth)).accessToken;
      } catch (e) {
        if (e.code === 'invalid_grant' || e.code === 'invalid_client') {
          // Une autre page a peut-être déjà renouvelé le jeton entre-temps
          const now = await getAuth();
          if (now?.refreshToken && now.refreshToken !== auth.refreshToken) return now.accessToken;
          await setAuth(null);
        }
        throw e;
      } finally {
        refreshing = null;
      }
    })();
  }
  return refreshing;
}

function parsePlaying(data, rtt = 0, sentAt = Date.now() - rtt) {
  if (!data) return { status: 'idle' };
  const type = data.currently_playing_type;
  const item = data.item;
  const dev = data.device;
  const base = {
    // La position a été calculée quelque part pendant l'aller-retour : on la date du milieu de
    // l'aller-retour, et on transmet sa durée (plus elle est courte, plus le relevé est fiable).
    progressMs: data.progress_ms ?? null,
    isPlaying: !!data.is_playing,
    spotifyLyrics: null, // l'API ne dit pas si Spotify a les paroles
    source: 'api',
    at: Math.round(sentAt + rtt / 2),
    rtt,
    device: dev ? { id: dev.id || null, name: dev.name || '', type: dev.type || '' } : null,
  };

  if (type === 'ad') {
    return { status: 'ok', state: { ...base, kind: 'ad', key: 'ad', title: 'Publicité', artists: [], artist: '' } };
  }
  if (!item) return { status: 'idle' };

  if (type === 'episode' || item.type === 'episode') {
    return {
      status: 'ok',
      state: {
        ...base,
        kind: 'episode',
        key: `spotify:episode:${item.id}`,
        id: item.id,
        title: item.name,
        artists: [item.show?.name].filter(Boolean),
        artist: item.show?.name || '',
        album: item.show?.name || '',
        artwork: item.images?.[0]?.url || null,
        durationMs: item.duration_ms ?? null,
      },
    };
  }

  const artists = (item.artists || []).map((a) => a.name).filter(Boolean);
  return {
    status: 'ok',
    state: {
      ...base,
      kind: 'track',
      key: item.id ? `spotify:track:${item.id}` : `local:${item.name}|${artists.join(',')}`.toLowerCase(),
      id: item.id || null,
      title: item.name,
      artists,
      artist: artists.join(', '),
      album: item.album?.name || '',
      artwork: item.album?.images?.[0]?.url || null,
      durationMs: item.duration_ms ?? null,
    },
  };
}

/**
 * Titre en cours sur n'importe quel appareil Spotify.
 * status : 'ok' | 'idle' | 'disconnected' | 'ratelimited'
 */
// /me/player dit aussi sur quel appareil joue la musique (pour la latence propre à chaque appareil) ;
// une ancienne connexion sans le droit « playback-state » se rabat sur /me/player/currently-playing.
let playerRoute = '/me/player';

export async function getCurrentlyPlaying() {
  let token = await accessToken();
  if (!token) return { status: 'disconnected' };

  const call = (t) =>
    fetch(`${API}${playerRoute}?additional_types=track,episode`, {
      headers: { Authorization: `Bearer ${t}` },
      cache: 'no-store',
    });

  let res;
  let sentAt = Date.now();
  try {
    res = await call(token);
    if (res.status === 401) {
      token = await accessToken(true);
      if (!token) return { status: 'disconnected' };
      sentAt = Date.now();
      res = await call(token);
    }
  } catch (e) {
    if (e instanceof SpotifyError) throw e;
    throw new SpotifyError("Impossible de joindre l'API Spotify.", 'network');
  }

  if (res.status === 204) return { status: 'idle' };
  if (res.status === 429) return { status: 'ratelimited', retryAfter: Number(res.headers.get('Retry-After')) || 30 };
  if (res.status === 403 && playerRoute === '/me/player') {
    playerRoute = '/me/player/currently-playing';
    return getCurrentlyPlaying();
  }
  if (res.status === 403) {
    const j = await res.json().catch(() => ({}));
    throw new SpotifyError(
      j?.error?.message ||
        "Accès refusé (403). Vérifie que ton compte est autorisé dans l'app (Users and access) et que son propriétaire a Spotify Premium.",
      'forbidden',
      403,
    );
  }
  if (!res.ok) throw new SpotifyError(`API Spotify : erreur ${res.status}.`, 'http', res.status);

  const data = await res.json().catch(() => null);
  return parsePlaying(data, Date.now() - sentAt, sentAt);
}

const CONTROLS = {
  play: ['PUT', '/me/player/play'],
  pause: ['PUT', '/me/player/pause'],
  next: ['POST', '/me/player/next'],
  previous: ['POST', '/me/player/previous'],
};

/** Commande de lecture sur l'appareil Spotify actif : 'play' | 'pause' | 'next' | 'previous'. */
export async function control(action) {
  const [method, path] = CONTROLS[action] || [];
  if (!method) throw new SpotifyError('Commande inconnue.', 'bad');
  let token = await accessToken();
  if (!token) throw new SpotifyError('Connecte Spotify pour piloter la lecture.', 'disconnected');
  const call = (t) => fetch(`${API}${path}`, { method, headers: { Authorization: `Bearer ${t}` } }).catch(() => null);
  let res = await call(token);
  if (res?.status === 401) {
    token = await accessToken(true).catch(() => null);
    res = token ? await call(token) : null;
  }
  if (!res) throw new SpotifyError("Impossible de joindre l'API Spotify.", 'network');
  if (res.ok) return true;
  const j = await res.json().catch(() => ({}));
  const reason = j?.error?.reason || '';
  const msg = j?.error?.message || '';
  if (res.status === 404 || reason === 'NO_ACTIVE_DEVICE') {
    throw new SpotifyError('Aucun appareil Spotify actif : lance la lecture sur un appareil.', 'no_device', 404);
  }
  if (/scope|permission/i.test(msg) || res.status === 401) {
    throw new SpotifyError('Reconnecte Spotify (Réglages) pour autoriser Kashi à piloter la lecture.', 'scope', res.status);
  }
  if (reason === 'PREMIUM_REQUIRED' || /premium/i.test(msg)) throw new SpotifyError('Piloter la lecture demande Spotify Premium.', 'premium', 403);
  if (res.status === 429) throw new SpotifyError('Trop de requêtes, réessaie dans un instant.', 'ratelimited', 429);
  throw new SpotifyError(msg || `Spotify refuse la commande (${res.status}).`, 'http', res.status);
}

/** Droits accordés au site par le compte connecté (liste vide si non connecté). */
export async function grantedScopes() {
  const auth = await getAuth();
  return String(auth?.scope || '').split(/\s+/).filter(Boolean);
}

/** Jeton valide pour le lecteur intégré (renouvelé au besoin). */
export async function getAccessToken() {
  return accessToken();
}

async function apiCall(method, path, body) {
  let token = await accessToken();
  if (!token) throw new SpotifyError('Connecte Spotify.', 'disconnected');
  const call = (t) =>
    fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${t}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).catch(() => null);
  let res = await call(token);
  if (res?.status === 401) {
    token = await accessToken(true).catch(() => null);
    res = token ? await call(token) : null;
  }
  if (!res) throw new SpotifyError("Impossible de joindre l'API Spotify.", 'network');
  return res;
}

/** Profil du compte : abonnement (premium / free), pays, nom. Demande le droit user-read-private. */
export async function getProfile() {
  const res = await apiCall('GET', '/me');
  if (!res.ok) throw new SpotifyError(`Profil Spotify : erreur ${res.status}.`, 'http', res.status);
  const j = await res.json().catch(() => ({}));
  return { product: j.product || null, country: j.country || null, name: j.display_name || j.id || '' };
}

/** Fait jouer la musique sur l'appareil donné (le lecteur intégré de Kashi, par exemple). */
export async function transferPlayback(deviceId, play = true) {
  const res = await apiCall('PUT', '/me/player', { device_ids: [deviceId], play });
  if (res.ok || res.status === 202 || res.status === 204) return true;
  const j = await res.json().catch(() => ({}));
  if (res.status === 404) throw new SpotifyError('Spotify ne trouve pas encore le lecteur Kashi : réessaie dans un instant.', 'no_device', 404);
  if (res.status === 403) throw new SpotifyError(j?.error?.message || 'Spotify refuse le transfert (Premium requis).', 'forbidden', 403);
  throw new SpotifyError(`Transfert impossible (${res.status}).`, 'http', res.status);
}
