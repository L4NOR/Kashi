// Kashi — page de réglages du site

import { getSettings, setSettings } from './lib/settings.js';
import * as spotify from './lib/spotify-api.js';
import { countMatches, clearMatches, countUserSyncs, clearUserSyncs } from './lib/store.js';
import { initTheme } from './lib/theme.js';
import { applyBackground, lastScene, neutralScene } from './lib/color.js';
import { createBackdrop } from './lib/backdrop.js';

const $ = (id) => document.getElementById(id);
await initTheme();
let settings = await getSettings();

// la page de réglages prend la couleur du dernier titre écouté (ou gris ardoise)
// le même fond animé que la page des paroles (sans la pochette : ses couleurs seulement)
const backdrop = createBackdrop(document.getElementById('bgCanvas'), {
  reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
});
if (!backdrop) document.body.classList.add('no-webgl');

async function paintBackground() {
  const scene = settings.coverColor !== false ? await lastScene() : neutralScene();
  applyBackground(scene.bg);
  backdrop?.setScene(scene);
  const anim = settings.bgAnimations !== false;
  document.body.classList.toggle('no-bg-anim', !anim);
  backdrop?.setEnabled(anim);
}
paintBackground();

let toastTimer = null;
function toast(message) {
  const t = $('toast');
  t.textContent = message;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2400);
}

/* ---------------------------- réglages ---------------------------- */

function paint() {
  document.querySelectorAll('.seg[data-setting]').forEach((seg) => {
    seg.setAttribute('role', 'radiogroup');
    seg.querySelectorAll('button').forEach((b) => {
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(settings[seg.dataset.setting] === b.dataset.v));
    });
  });
  document.querySelectorAll('input.switch[data-setting]').forEach((input) => {
    input.checked = !!settings[input.dataset.setting];
  });
  $('fontScale').value = String(settings.fontScale);
  $('fontLabel').textContent = `${Math.round(settings.fontScale * 100)} %`;
  document.documentElement.style.setProperty('--fs', String(settings.fontScale || 1));
}

document.querySelectorAll('.seg[data-setting]').forEach((seg) => {
  seg.addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    settings = await setSettings({ [seg.dataset.setting]: b.dataset.v });
    paint();
  });
});

document.querySelectorAll('input.switch[data-setting]').forEach((input) => {
  input.addEventListener('change', async () => {
    settings = await setSettings({ [input.dataset.setting]: input.checked });
    paint();
    if (input.dataset.setting === 'coverColor' || input.dataset.setting === 'bgAnimations') paintBackground();
  });
});

$('fontScale').addEventListener('input', async (e) => {
  settings = await setSettings({ fontScale: Number(e.target.value) });
  $('fontLabel').textContent = `${Math.round(settings.fontScale * 100)} %`;
  document.documentElement.style.setProperty('--fs', String(settings.fontScale || 1));
});

/* ---------------------------- API Spotify ---------------------------- */

function apiMessage(text, kind = '') {
  const m = $('apiMsg');
  m.textContent = text;
  m.className = `msg ${kind}`;
}

async function paintApi() {
  const connected = await spotify.isConnected();
  const status = $('apiStatus');
  status.textContent = connected ? 'Connecté' : 'Non connecté';
  status.className = `api-status${connected ? ' on' : ''}`;
  $('connect').textContent = connected ? 'Reconnecter' : 'Connecter Spotify';
  $('test').hidden = !connected;
  $('disconnect').hidden = !connected;
}

$('redirectUri').textContent = spotify.getRedirectUri();
$('clientId').value = await spotify.getClientId();
// Client ID fixé dans config.js : rien à saisir
if (spotify.clientIdFromConfig()) {
  $('clientId').closest('.copy').hidden = true;
  $('clientFixed').hidden = false;
}

$('copyRedirect').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(spotify.getRedirectUri());
    toast('Adresse copiée');
  } catch {
    toast('Sélectionne l’adresse et copie-la');
  }
});

$('saveClient').addEventListener('click', async () => {
  const id = $('clientId').value.trim();
  if (id && !/^[0-9a-f]{32}$/i.test(id)) {
    apiMessage('Ce Client ID ne ressemble pas à ceux de Spotify (32 caractères hexadécimaux).', 'err');
    return;
  }
  await spotify.setClientId(id);
  apiMessage(id ? 'Client ID enregistré. Tu peux te connecter.' : 'Client ID effacé.', 'ok');
  paintApi();
});

$('connect').addEventListener('click', async () => {
  const id = $('clientId').value.trim();
  if (id && id !== (await spotify.getClientId())) await spotify.setClientId(id);
  apiMessage('Ouverture de Spotify…');
  try {
    await spotify.connect(); // la page part vers Spotify, puis revient sur les paroles
  } catch (e) {
    apiMessage(e.message, 'err');
  }
});

$('test').addEventListener('click', async () => {
  apiMessage('Test…');
  try {
    const r = await spotify.getCurrentlyPlaying();
    if (r.status === 'ok') apiMessage(`Ça marche. En lecture : ${r.state.title}${r.state.artist ? `, ${r.state.artist}` : ''}.`, 'ok');
    else if (r.status === 'idle') apiMessage('Ça marche. Rien en lecture pour l’instant.', 'ok');
    else if (r.status === 'ratelimited') apiMessage(`Trop de requêtes, réessaie dans ${r.retryAfter} s.`, 'err');
    else apiMessage('Non connecté.', 'err');
  } catch (e) {
    apiMessage(e.message, 'err');
  }
  paintApi();
});

$('disconnect').addEventListener('click', async () => {
  await spotify.disconnect();
  apiMessage('Déconnecté.');
  paintApi();
});

/* ------------------------------ cache ------------------------------ */

async function paintCache() {
  const n = await countMatches();
  $('cacheCount').textContent = n
    ? `${n} titre${n > 1 ? 's' : ''} mémorisé${n > 1 ? 's' : ''} (évite de refaire la recherche et garde tes choix manuels).`
    : 'Aucun pour l’instant.';
}

$('clearCache').addEventListener('click', async () => {
  await clearMatches();
  paintCache();
  toast('Correspondances oubliées');
});

async function paintUserSync() {
  const n = await countUserSyncs();
  $('userSyncCount').textContent = n
    ? `${n} titre${n > 1 ? 's' : ''} synchronisé${n > 1 ? 's' : ''} par toi (prioritaires sur les autres sources).`
    : 'Aucune pour l’instant. Dans la page des paroles : touche R ou « Synchroniser moi-même ».';
}

$('clearUserSync').addEventListener('click', async () => {
  if (!confirm('Supprimer toutes les synchros que tu as enregistrées ?')) return;
  await clearUserSyncs();
  paintUserSync();
  toast('Synchros supprimées');
});
paintUserSync();

/* ------------------------ appli installable ------------------------ */

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); // on garde la proposition pour notre bouton
  installEvent = e;
  $('installBtn').hidden = false;
});
$('installBtn').addEventListener('click', async () => {
  if (!installEvent) return;
  installEvent.prompt();
  const { outcome } = await installEvent.userChoice.catch(() => ({}));
  installEvent = null;
  $('installBtn').hidden = true;
  if (outcome === 'accepted') toast('Kashi est installée');
});
window.addEventListener('appinstalled', () => ($('installBtn').hidden = true));
if (!standalone && /iPhone|iPad|iPod/.test(navigator.userAgent)) {
  $('installHint').hidden = false;
  $('installHint').textContent = 'Sur iPhone et iPad : bouton Partager de Safari, puis « Sur l’écran d’accueil ».';
}

paint();
paintApi();
paintCache();
