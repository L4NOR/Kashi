// Kashi — clip en arrière-plan.
// Le clip YouTube du titre joue sans le son derrière les paroles, calé sur ce qu'on entend de la musique
// Spotify. En attendant qu'il soit calé (ou pendant une pause), son image floutée tient lieu de fond ;
// la vidéo n'apparaît qu'une fois calée (pas de saut visible) et s'efface en douceur quand la musique
// s'arrête, dans un passage absent du clip, à la fin du clip, ou s'il ne peut pas être lu.
import { thumbUrl } from './clips.js';

const API_URL = 'https://www.youtube.com/iframe_api';
const HOST = 'https://www.youtube-nocookie.com'; // pas de cookie YouTube tant qu'on ne clique pas

let apiPromise = null;
function loadApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      try {
        prev?.();
      } catch {
        /* rien */
      }
      resolve(window.YT);
    };
    const s = document.createElement('script');
    s.src = API_URL;
    s.async = true;
    s.onerror = () => {
      apiPromise = null;
      reject(new Error('YouTube est injoignable.'));
    };
    document.head.append(s);
    setTimeout(() => {
      if (!window.YT?.Player) {
        apiPromise = null;
        reject(new Error('YouTube ne répond pas.'));
      }
    }, 15000);
  });
  return apiPromise;
}

// états du lecteur YouTube
const ENDED = 0;
const PLAYING = 1;
const BUFFERING = 3;

// codes d'erreur : 2 adresse invalide, 5 lecteur HTML5, 100 vidéo retirée ou privée,
// 101 / 150 lecture interdite hors de YouTube, 153 configuration du lecteur refusée
const MESSAGES = {
  101: 'Ce clip ne peut pas être lu en dehors de YouTube.',
  150: 'Ce clip ne peut pas être lu en dehors de YouTube.',
  100: 'Ce clip n’est plus disponible sur YouTube.',
  153: 'YouTube refuse de lire ce clip ici.',
};

const DRIFT = 0.3; // s : écart toléré entre le clip et la musique
const CHECK_MS = 450; // fréquence de vérification
const SETTLE_MS = 1600; // après un saut, le temps que YouTube charge et reprenne

/**
 * @param {HTMLElement} layer  calque plein écran (classe « on » quand le clip est visible)
 * @param {{ onStatus?: (status: 'loading'|'playing'|'idle'|'hidden'|'error', info?: {code?: number, message?: string}) => void }} opts
 * loading : le clip se cale ; playing : visible ; idle : musique en pause ou hors du clip ;
 * hidden : pas de clip ; error : clip illisible ici.
 */
export function createClipLayer(layer, { onStatus = () => {} } = {}) {
  let player = null;
  let ready = false;
  let creating = null;
  let clip = null; // { id, start }
  let loadedId = null;
  const failed = new Map(); // id → code
  let lastCheck = 0;
  let lastSeek = 0;
  let lead = 0.25; // avance donnée à chaque saut (le temps de charger), ajustée après coup
  let seekPending = false;
  let aligned = false;
  let misses = 0;
  let status = 'hidden';

  const setStatus = (s, info) => {
    if (s === status && !info) return;
    status = s;
    onStatus(s, info);
  };
  const show = (on) => layer.classList.toggle('on', on);

  const poster = layer.querySelector('.clip-poster');
  function setPoster(id) {
    if (!poster) return;
    poster.style.backgroundImage = id ? `url("${thumbUrl(id)}")` : '';
  }

  function ensurePlayer(id, startSeconds) {
    if (player || creating) return creating;
    const mount = document.createElement('div');
    layer.querySelector('.clip-frame')?.replaceChildren(mount);
    creating = loadApi()
      .then(
        (YT) =>
          new Promise((resolve) => {
            player = new YT.Player(mount, {
              host: HOST,
              videoId: id,
              width: '100%',
              height: '100%',
              playerVars: {
                autoplay: 1,
                mute: 1,
                controls: 0,
                disablekb: 1,
                fs: 0,
                iv_load_policy: 3,
                modestbranding: 1,
                playsinline: 1,
                rel: 0,
                cc_load_policy: 0,
                start: Math.max(0, Math.floor(startSeconds)),
                origin: location.origin,
                widget_referrer: location.origin,
              },
              events: {
                onReady: () => {
                  ready = true;
                  loadedId = id;
                  try {
                    player.mute();
                    player.getIframe?.()?.setAttribute('tabindex', '-1');
                    player.getIframe?.()?.setAttribute('aria-hidden', 'true');
                  } catch {
                    /* rien */
                  }
                  resolve(player);
                  // le titre a changé pendant le chargement du lecteur
                  if (clip && clip.id !== id) {
                    loadedId = clip.id;
                    player.loadVideoById({ videoId: clip.id, startSeconds: Math.max(0, startFor(clip)) });
                    lastSeek = performance.now();
                    seekPending = true;
                  } else if (!clip) player.pauseVideo();
                },
                onStateChange: (e) => {
                  if (e.data === ENDED) {
                    aligned = false;
                    show(false);
                  }
                },
                onError: (e) => {
                  const code = Number(e?.data) || 0;
                  const bad = loadedId || clip?.id;
                  if (bad) failed.set(bad, code);
                  aligned = false;
                  show(false);
                  if (bad === clip?.id) layer.classList.remove('active');
                  setStatus('error', { code, id: bad, message: MESSAGES[code] || 'Ce clip ne peut pas être lu ici.' });
                },
              },
            });
          }),
      )
      .catch((err) => {
        creating = null;
        player = null;
        setStatus('error', { message: err.message });
      });
    return creating;
  }

  let startAt = 0;
  const startFor = (c) => (c === clip ? startAt : c?.start || 0);

  /** Clip du titre en cours ({ id, … } ou null pour aucun) ; at = instant du clip (s) où commencer. */
  function set(next, at = null) {
    const same = next && clip && next.id === clip.id;
    clip = next || null;
    startAt = Math.max(0, at ?? clip?.start ?? 0);
    layer.classList.toggle('active', !!clip && !failed.has(clip.id));
    if (same) return;
    aligned = false;
    misses = 0;
    show(false);
    setPoster(clip?.id);
    if (!clip) {
      if (ready) {
        try {
          player.pauseVideo();
        } catch {
          /* rien */
        }
      }
      setStatus('hidden');
      return;
    }
    if (failed.has(clip.id)) {
      const code = failed.get(clip.id);
      setStatus('error', { code, id: clip.id, message: MESSAGES[code] || 'Ce clip ne peut pas être lu ici.' });
      return;
    }
    setStatus('loading');
    if (!player) {
      ensurePlayer(clip.id, startAt);
      return;
    }
    if (ready) {
      loadedId = clip.id;
      try {
        player.loadVideoById({ videoId: clip.id, startSeconds: startAt });
        player.mute();
      } catch {
        /* rien */
      }
      lastSeek = performance.now();
      seekPending = true;
    }
  }

  /**
   * À appeler à chaque image : target = instant du clip (s) qui correspond à ce qu'on entend,
   * playing = la musique joue. Le clip suit, à CHECK_MS près.
   */
  function tick(target, playing) {
    if (!clip || !ready || failed.has(clip.id)) return;
    const now = performance.now();
    if (now - lastCheck < CHECK_MS) return;
    lastCheck = now;

    let state;
    let current;
    let duration;
    try {
      state = player.getPlayerState();
      current = player.getCurrentTime();
      duration = player.getDuration();
    } catch {
      return;
    }

    // hors du clip (la chanson commence avant lui, ou il est fini) : la pochette revient
    const outside = target == null || target < 0 || (duration > 0 && target > duration - 0.25);
    if (outside || !playing || document.hidden) {
      if (state === PLAYING || state === BUFFERING) {
        try {
          player.pauseVideo();
        } catch {
          /* rien */
        }
      }
      aligned = false;
      show(false);
      setStatus('idle');
      return;
    }

    if (state !== PLAYING && state !== BUFFERING) {
      try {
        player.playVideo();
      } catch {
        /* rien */
      }
    }

    const drift = current - target; // > 0 : le clip est en avance
    if (seekPending) {
      if (now - lastSeek < SETTLE_MS || state === BUFFERING) return;
      seekPending = false;
      // le saut précédent a laissé le clip en retard (ou en avance) : on corrige l'avance donnée
      if (state === PLAYING) lead = Math.min(2, Math.max(0, lead - drift * 0.7));
    }

    if (Math.abs(drift) > DRIFT) {
      // deux relevés de suite hors tolérance (getCurrentTime est lui-même un peu bruité)
      misses++;
      if (misses >= 2 || !aligned || Math.abs(drift) > 1.5) {
        try {
          player.seekTo(Math.max(0, target + lead), true);
        } catch {
          /* rien */
        }
        lastSeek = now;
        seekPending = true;
        misses = 0;
      }
      return;
    }
    misses = 0;
    if (state === PLAYING && !aligned) {
      aligned = true;
      show(true);
      setStatus('playing');
    } else if (!aligned) setStatus('loading');
  }

  /** Onglet caché : le clip s'arrête (il reprendra, recalé, au retour). */
  function sleep() {
    if (!ready || !clip) return;
    aligned = false;
    show(false);
    try {
      player.pauseVideo();
    } catch {
      /* rien */
    }
  }

  function stop() {
    clip = null;
    aligned = false;
    show(false);
    layer.classList.remove('active');
    setPoster(null);
    if (ready) {
      try {
        player.pauseVideo();
      } catch {
        /* rien */
      }
    }
    setStatus('hidden');
  }

  return {
    set,
    tick,
    sleep,
    stop,
    get status() {
      return status;
    },
    get clip() {
      return clip;
    },
    isBlocked: (id) => failed.has(id),
  };
}
