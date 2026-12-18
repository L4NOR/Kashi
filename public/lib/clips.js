// Kashi — clips d'un titre (trouvés sur YouTube par le relais, ou indiqués par Genius) et calage :
// à quel instant du clip correspond l'instant entendu de la chanson.

// à changer quand la recherche du relais s'améliore : les résultats déjà gardés (navigateur, CDN) sont ignorés
const SEARCH_VERSION = '2';

/** Clips proposés pour un titre Spotify : [{ id, title, channel, duration, official, map, start, match, … }]. */
export async function findClips(track, { signal } = {}) {
  const p = new URLSearchParams({ title: track.title, artist: track.artist, v: SEARCH_VERSION });
  if (track.durationMs) p.set('duration', String(Math.round(track.durationMs)));
  const res = await fetch(`/api/clip?${p}`, { signal });
  if (res.status === 429) {
    const body = await res.json().catch(() => ({}));
    throw Object.assign(new Error('busy'), { busy: true, retryAfter: Number(body.retryAfter) || 30 });
  }
  if (!res.ok) throw new Error(`clips ${res.status}`);
  const body = await res.json();
  return Array.isArray(body.clips) ? body.clips.filter((c) => /^[\w-]{11}$/.test(c?.id || '')) : [];
}

/**
 * Ajoute le clip indiqué par Genius : s'il est déjà dans la liste, il lui donne son instant de départ
 * (quand YouTube Music n'a pas de carte) ; sinon il est proposé juste après le premier.
 */
export function mergeGenius(list, g) {
  if (!g?.id) return list;
  const i = list.findIndex((c) => c.id === g.id);
  if (i >= 0) {
    const c = list[i];
    if (c.match === 'approx' && g.start > 0) list[i] = { ...c, start: g.start, match: 'genius' };
    return list;
  }
  const add = { id: g.id, title: 'Clip indiqué par Genius', channel: '', duration: null, official: true, map: null, start: g.start || 0, match: g.start ? 'genius' : 'approx', source: 'genius' };
  return list.length ? [list[0], add, ...list.slice(1)] : [add];
}

/** Clip collé par l'utilisateur (adresse YouTube). */
export function customClip(id) {
  return { id, title: 'Lien YouTube', channel: '', duration: null, official: false, map: null, start: 0, match: 'approx', source: 'manuel' };
}

const GAP_MS = 1500; // petits trous de la carte : on continue sur le passage précédent

/**
 * Instant du clip (s) pour l'instant entendu de la chanson (ms), ou null si ce passage n'est pas dans le clip.
 * shiftMs : calage choisi pour ce titre (+ : le clip avance).
 */
export function videoTimeFor(clip, songMs, shiftMs = 0) {
  if (!clip || songMs == null) return null;
  const shift = shiftMs / 1000;
  const map = clip.map;
  if (map?.length) {
    let seg = null;
    for (const s of map) if (s[0] <= songMs) seg = s;
    if (!seg) {
      const s0 = map[0];
      return s0[0] - songMs <= GAP_MS && s0[1] - (s0[0] - songMs) >= 0 ? (s0[1] - (s0[0] - songMs)) / 1000 + shift : null;
    }
    const [p, c, d] = seg;
    if (songMs > p + d + GAP_MS) return null;
    return (c + (songMs - p)) / 1000 + shift;
  }
  return songMs / 1000 + (clip.start || 0) + shift;
}

/** Vignette YouTube (16:9, sans bandes noires) : servie par le relais, lisible dans un canvas. */
export const thumbUrl = (id, size = 'mqdefault') => `/api/img?u=${encodeURIComponent(`https://i.ytimg.com/vi/${id}/${size}.jpg`)}`;

/** Libellé du calage, pour l'utilisateur. */
export function matchLabel(c) {
  return c.match === 'map'
    ? 'Calage exact'
    : c.match === 'length'
      ? 'Même durée que le titre'
      : c.match === 'genius'
        ? 'Calage Genius'
        : 'Calage approximatif';
}
