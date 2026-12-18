// Kashi — lecteur Spotify intégré (Web Playback SDK).
// Kashi devient un appareil Spotify (« Kashi » dans la liste des appareils de l'appli Spotify).
// Quand la musique joue ici, la position est connue au millième : la synchro des paroles est exacte.
// Exige Spotify Premium et les droits « streaming », « user-read-email », « user-read-private ».

const SDK_URL = 'https://sdk.scdn.co/spotify-player.js';
const STATE_EVERY_MS = 500; // relevé de position pendant la lecture (onglet visible)

let sdkPromise = null;

/** Charge le script officiel de Spotify une seule fois. */
export function loadSdk(timeoutMs = 15000) {
  if (window.Spotify?.Player) return Promise.resolve(window.Spotify);
  if (sdkPromise) return sdkPromise;
  sdkPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      sdkPromise = null;
      reject(new Error('Le lecteur Spotify ne se charge pas (réseau ou bloqueur de contenu).'));
    }, timeoutMs);
    window.onSpotifyWebPlaybackSDKReady = () => {
      clearTimeout(timer);
      resolve(window.Spotify);
    };
    const script = document.createElement('script');
    script.src = SDK_URL;
    script.async = true;
    script.onerror = () => {
      clearTimeout(timer);
      sdkPromise = null;
      script.remove();
      reject(new Error('Le lecteur Spotify ne se charge pas (réseau ou bloqueur de contenu).'));
    };
    document.head.append(script);
  });
  return sdkPromise;
}

function bestImage(images) {
  if (!images?.length) return null;
  return [...images].sort((a, b) => (b.width || b.height || 0) - (a.width || a.height || 0))[0]?.url || images[0].url || null;
}

/** État du lecteur → même forme que l'API (lib/spotify-api.js), avec source « sdk ». */
export function toTrackState(st, at = Date.now()) {
  const tr = st?.track_window?.current_track;
  if (!tr) return null;
  const type = tr.type || 'track';
  const artists = (tr.artists || []).map((a) => a.name).filter(Boolean);
  const base = {
    progressMs: Number(st.position) || 0,
    isPlaying: !st.paused,
    durationMs: st.duration ?? tr.duration_ms ?? null,
    spotifyLyrics: null,
    source: 'sdk',
    at,
  };
  if (type === 'ad') return { ...base, kind: 'ad', key: 'ad', title: 'Publicité', artists: [], artist: '' };
  const common = { id: tr.id || null, title: tr.name || '', artists, artist: artists.join(', '), album: tr.album?.name || '', artwork: bestImage(tr.album?.images) };
  if (type === 'episode') return { ...base, ...common, kind: 'episode', key: `spotify:episode:${tr.id}` };
  return { ...base, ...common, kind: 'track', key: tr.id ? `spotify:track:${tr.id}` : `local:${tr.name}|${artists.join(',')}`.toLowerCase() };
}

/**
 * onState(state|null) : état de lecture à chaque changement et toutes les 500 ms ;
 * null quand la musique ne joue plus ici (transférée ailleurs, arrêtée).
 * onStatus({ status, message }) : 'loading' | 'ready' (appareil disponible) | 'active' (joue ici) | 'off' | 'error'.
 */
export function createInAppPlayer({ getToken, transfer, onState, onStatus, name = 'Kashi', volume = 0.8 }) {
  let player = null;
  let deviceId = null;
  let status = 'off';
  let active = false;
  let pollTimer = null;
  let readyWaiters = [];
  let lastError = '';

  const setStatus = (s, message = '') => {
    status = s;
    if (s === 'error') lastError = message;
    onStatus?.({ status: s, message, deviceId });
  };

  async function readState() {
    if (!player) return;
    const st = await player.getCurrentState().catch(() => null);
    const conv = st ? toTrackState(st, Date.now()) : null;
    if (!conv) {
      if (active) {
        active = false;
        setStatus(deviceId ? 'ready' : 'loading');
        onState?.(null);
      }
      return;
    }
    if (!active) {
      active = true;
      setStatus('active');
    }
    onState?.(conv);
  }

  function schedule() {
    clearTimeout(pollTimer);
    if (!player) return;
    pollTimer = setTimeout(async () => {
      if (!document.hidden) await readState();
      schedule();
    }, active ? STATE_EVERY_MS : 2000);
  }

  let starting = null;
  /** Charge le lecteur et le connecte (Kashi apparaît dans les appareils Spotify). Un seul à la fois. */
  function start() {
    if (player) return Promise.resolve(status !== 'error');
    if (!starting) starting = doStart().finally(() => (starting = null));
    return starting;
  }

  async function doStart() {
    setStatus('loading');
    let Spotify;
    try {
      Spotify = await loadSdk();
    } catch (e) {
      setStatus('error', e.message);
      return false;
    }
    player = new Spotify.Player({
      name,
      volume,
      enableMediaSession: true,
      getOAuthToken: (cb) => {
        Promise.resolve(getToken())
          .then((t) => t && cb(t))
          .catch(() => {});
      },
    });
    player.addListener('ready', ({ device_id: id }) => {
      deviceId = id;
      setStatus(active ? 'active' : 'ready');
      readyWaiters.forEach((w) => w(id));
      readyWaiters = [];
    });
    player.addListener('not_ready', () => {
      deviceId = null;
      active = false;
      setStatus('loading', 'Lecteur Spotify hors ligne, reconnexion…');
      onState?.(null);
    });
    player.addListener('player_state_changed', (st) => {
      const conv = st ? toTrackState(st, Date.now()) : null;
      if (!conv) {
        if (active) {
          active = false;
          setStatus(deviceId ? 'ready' : 'loading');
          onState?.(null);
        }
        return;
      }
      if (!active) {
        active = true;
        setStatus('active');
      }
      onState?.(conv);
      schedule();
    });
    player.addListener('initialization_error', ({ message }) => setStatus('error', `Ce navigateur ne peut pas lire Spotify ici (${message}).`));
    player.addListener('authentication_error', () => setStatus('error', 'Reconnecte Spotify (Réglages) pour autoriser le lecteur intégré.'));
    player.addListener('account_error', () => setStatus('error', 'Le lecteur intégré demande Spotify Premium.'));
    player.addListener('playback_error', ({ message }) => onStatus?.({ status, message: `Lecture impossible : ${message}`, deviceId }));
    player.addListener('autoplay_failed', () => onStatus?.({ status, message: 'Le navigateur a bloqué le son : clique sur lecture.', deviceId }));

    const ok = await player.connect().catch(() => false);
    if (!ok) {
      setStatus('error', 'Le lecteur Spotify n’a pas pu se connecter.');
      return false;
    }
    schedule();
    return true;
  }

  function waitReady(timeoutMs = 10000) {
    if (deviceId) return Promise.resolve(deviceId);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Le lecteur Spotify ne répond pas.')), timeoutMs);
      readyWaiters.push((id) => {
        clearTimeout(timer);
        resolve(id);
      });
    });
  }

  /**
   * Fait jouer la musique ici. À appeler depuis un clic : le navigateur n'autorise le son
   * qu'après un geste de l'utilisateur (activateElement doit partir avant toute attente).
   */
  async function playHere() {
    player?.activateElement?.();
    if (status === 'error') stop(); // nouvel essai après une erreur (compte reconnecté, par exemple)
    if (!(await start())) throw new Error(lastError || 'Lecteur Spotify indisponible.');
    player.activateElement?.();
    const id = await waitReady();
    await transfer(id);
    setTimeout(readState, 600);
  }

  function stop() {
    clearTimeout(pollTimer);
    if (player) {
      player.disconnect();
      player = null;
    }
    deviceId = null;
    if (active) {
      active = false;
      onState?.(null);
    }
    setStatus('off');
  }

  return {
    start,
    playHere,
    stop,
    get status() {
      return status;
    },
    get active() {
      return active;
    },
    get deviceId() {
      return deviceId;
    },
    togglePlay: () => player?.togglePlay(),
    next: () => player?.nextTrack(),
    previous: () => player?.previousTrack(),
    setVolume: (v) => player?.setVolume(Math.max(0, Math.min(1, v))),
    refresh: readState,
  };
}
