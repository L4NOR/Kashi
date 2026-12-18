// Kashi — horloge de lecture : estime où en est la musique à partir de relevés bruités.
//
// L'API Spotify donne une position (progress_ms) calculée quelque part pendant l'aller-retour
// de la requête : l'erreur d'un relevé vaut jusqu'à la moitié de cet aller-retour, plus le bruit du
// serveur. Comme une horloge réseau (NTP), on garde les derniers relevés et on se fie aux plus
// rapides (aller-retour court = relevé précis), avec une médiane pour écarter les relevés aberrants.
// L'affichage rejoint l'estimation en douceur (pas de saccade), sauf grand écart (saut, reprise).

const WINDOW = 16; // relevés gardés pendant une lecture continue (≈ 40 s)
const SERVER_NOISE = 70; // imprécision propre à Spotify (ms), même avec un aller-retour nul
const JUMP_MS = 1200; // au-delà : saut dans le morceau, reprise, coupure
const SNAP_MS = 350; // écart affiché au-delà duquel on saute au lieu de glisser
const SLEW = 0.06; // vitesse de rattrapage : 6 % (60 ms par seconde, invisible à l'œil)

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function createPlaybackClock() {
  let key = null;
  let playing = false;
  let dur = 0;
  let samples = []; // { origin, rtt } : origin = instant local où la musique était à 0 ms
  let origin = null; // estimation
  let shown = null; // origine affichée (rejoint l'estimation en douceur)
  let shownAt = 0;
  let pausedAt = null; // position figée pendant une pause
  let fresh = 0; // relevés depuis le dernier saut (pour rapprocher les relevés au début)

  // Moyenne pondérée : un relevé vaut d'autant plus que son aller-retour est court (son erreur possible
  // grandit avec l'aller-retour), après avoir écarté les relevés aberrants (pic réseau, serveur en retard).
  function estimate() {
    if (samples.length === 1) return samples[0].origin;
    const m = median(samples.map((s) => s.origin));
    const mad = median(samples.map((s) => Math.abs(s.origin - m)));
    const limit = Math.max(90, 3 * 1.4826 * mad);
    let sw = 0;
    let so = 0;
    for (const s of samples) {
      if (Math.abs(s.origin - m) > limit) continue;
      const w = 1 / (SERVER_NOISE * SERVER_NOISE + (s.rtt * s.rtt) / 12);
      sw += w;
      so += w * s.origin;
    }
    return sw ? so / sw : m;
  }

  function advanceShown(now) {
    if (shown == null || origin == null) return;
    const gap = origin - shown;
    const step = SLEW * Math.max(0, now - shownAt);
    shown += Math.abs(gap) <= step ? gap : Math.sign(gap) * step;
    shownAt = now;
  }

  /**
   * Nouveau relevé. at = instant local du relevé (milieu de l'aller-retour pour l'API), rtt = aller-retour (ms),
   * 0 pour une source exacte (lecteur intégré). Renvoie 'jump' si la position a sauté.
   */
  function feed({ key: k, progressMs, isPlaying, durationMs, at, rtt = 0 }, now = Date.now()) {
    if (durationMs) dur = durationMs;
    if (progressMs == null) return null;
    if (at == null) at = now;
    const sameTrack = k === key;
    key = k;
    if (!isPlaying) {
      playing = false;
      pausedAt = progressMs;
      samples = [];
      origin = shown = null;
      fresh = 0;
      return 'pause';
    }
    const o = at - progressMs;
    let event = null;
    if (!sameTrack || !playing || origin == null || Math.abs(o - origin) > JUMP_MS) {
      samples = [];
      fresh = 0;
      event = 'jump';
    }
    playing = true;
    pausedAt = null;
    samples.push({ origin: o, rtt: Math.max(0, rtt) });
    if (samples.length > WINDOW) samples.shift();
    fresh++;
    origin = estimate();
    advanceShown(now);
    if (event || shown == null || Math.abs(origin - shown) > SNAP_MS) {
      shown = origin;
      shownAt = now;
    }
    return event;
  }

  /** Position (ms) à l'instant now, ou null si inconnue. */
  function position(now = Date.now()) {
    if (!playing) return pausedAt;
    if (shown == null) return null;
    advanceShown(now);
    const v = now - shown;
    return dur ? Math.min(Math.max(0, v), dur) : Math.max(0, v);
  }

  /** Marque la pause tout de suite (commande envoyée), sans attendre Spotify. */
  function pauseNow(now = Date.now()) {
    const p = position(now);
    playing = false;
    pausedAt = p;
    samples = [];
    origin = shown = null;
    fresh = 0;
  }

  return {
    feed,
    position,
    pauseNow,
    get key() {
      return key;
    },
    get playing() {
      return playing;
    },
    get dur() {
      return dur;
    },
    /** Moins de 3 relevés depuis le dernier saut : on interroge plus souvent pour converger vite. */
    get settling() {
      return playing && fresh < 3;
    },
    reset() {
      key = null;
      playing = false;
      samples = [];
      origin = shown = pausedAt = null;
      fresh = 0;
    },
  };
}
