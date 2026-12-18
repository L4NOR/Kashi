// Kashi — page de diagnostic : ce que le site arrive vraiment à joindre.
// Serveur (relais Netlify → Genius, LRCLIB, NetEase), ce navigateur, et le compte Spotify.

import { initTheme } from './lib/theme.js';
import { getSettings } from './lib/settings.js';
import { applyBackground, lastScene, neutralScene } from './lib/color.js';
import { createBackdrop } from './lib/backdrop.js';
import { fetchLyricsViaEmbed } from './lib/genius.js';
import { loadSdk } from './lib/player.js';
import * as spotify from './lib/spotify-api.js';

const $ = (id) => document.getElementById(id);
await initTheme();
const settings = await getSettings();

const backdrop = createBackdrop($('bgCanvas'), { reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches });
if (!backdrop) document.body.classList.add('no-webgl');
const scene = settings.coverColor !== false ? await lastScene() : neutralScene();
applyBackground(scene.bg);
backdrop?.setScene(scene, { instant: true });
document.body.classList.toggle('no-bg-anim', settings.bgAnimations === false);
backdrop?.setEnabled(settings.bgAnimations !== false);

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

let toastTimer = null;
function toast(message) {
  const t = $('toast');
  t.textContent = message;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2400);
}

/* ------------------------------ affichage ------------------------------ */

const results = { server: [], browser: [], spotify: [] };

function row(r) {
  const li = document.createElement('li');
  li.className = `dg-row ${r.ok === true ? 'ok' : r.ok === false ? 'ko' : r.ok === 'wait' ? 'wait' : 'skip'}`;
  li.dataset.id = r.id;
  const ico = document.createElement('span');
  ico.className = 'dg-ico';
  ico.textContent = r.ok === true ? '✓' : r.ok === false ? '✕' : r.ok === 'wait' ? '' : '–';
  const label = document.createElement('span');
  label.className = 'dg-label';
  label.textContent = r.label;
  const ms = document.createElement('span');
  ms.className = 'dg-ms';
  ms.textContent = r.ms ? `${r.ms} ms` : '';
  const detail = document.createElement('p');
  detail.className = 'dg-detail';
  detail.textContent = r.detail || '';
  li.append(ico, label, ms, detail);
  return li;
}

function render(section) {
  $(section).replaceChildren(...results[section].map(row));
  const all = [...results.server, ...results.browser, ...results.spotify];
  const waiting = all.some((r) => r.ok === 'wait');
  const bad = all.filter((r) => r.ok === false);
  $('summary').textContent = waiting
    ? 'Vérification en cours…'
    : bad.length
      ? `${bad.length} point${bad.length > 1 ? 's' : ''} à regarder : ${bad.map((r) => r.label).join(', ')}.`
      : 'Tout fonctionne.';
}

function set(section, r) {
  const list = results[section];
  const i = list.findIndex((x) => x.id === r.id);
  if (i >= 0) list[i] = r;
  else list.push(r);
  render(section);
}

async function timed(section, id, label, fn) {
  set(section, { id, label, ok: 'wait' });
  const t0 = performance.now();
  try {
    const r = await fn();
    set(section, { id, label, ms: Math.round(performance.now() - t0), ...r });
    return r;
  } catch (e) {
    const r = { ok: false, detail: e?.message || String(e) };
    set(section, { id, label, ms: Math.round(performance.now() - t0), ...r });
    return r;
  }
}

/* ------------------------------ serveur ------------------------------ */

async function serverChecks() {
  results.server = [{ id: 'relay', label: 'Relais du site', ok: 'wait' }];
  render('server');
  let data = null;
  const t0 = performance.now();
  try {
    const res = await fetch('/api/diagnostic', { cache: 'no-store' });
    if (!res.ok) throw new Error(`Le relais répond ${res.status}.`);
    data = await res.json();
  } catch (e) {
    results.server = [{ id: 'relay', label: 'Relais du site', ok: false, ms: Math.round(performance.now() - t0), detail: `${e.message || 'Injoignable.'} Sur Netlify, vérifie que la fonction « api » est bien publiée (pas de glisser-déposer).` }];
    render('server');
    return null;
  }
  results.server = [{ id: 'relay', label: 'Relais du site', ok: true, ms: Math.round(performance.now() - t0), detail: 'La fonction serveur répond.' }, ...data.checks];
  $('serverInfo').textContent = `Serveur : région ${data.server.region}, Node ${data.server.node}.`;
  render('server');
  return data;
}

/* ------------------------------ navigateur ------------------------------ */

async function browserChecks(server) {
  results.browser = [];
  const jobs = [];
  jobs.push(
    timed('browser', 'embed', 'Lecteur Genius de secours (depuis ce navigateur)', async () => {
      if (!server?.song?.id) return { ok: null, detail: 'Non testé : la recherche Genius du serveur n’a rien donné.' };
      const lyr = await fetchLyricsViaEmbed(server.song.id);
      const n = lyr.blocks.filter((b) => b.type === 'line').length;
      return { ok: n > 0, detail: n ? `${n} lignes lues. Si Genius refuse le serveur, les paroles passeront par ici.` : 'Aucune ligne lue.' };
    }),
  );
  jobs.push(
    timed('browser', 'storage', 'Stockage local', async () => {
      localStorage.setItem('kashi:test', '1');
      const ok = localStorage.getItem('kashi:test') === '1';
      localStorage.removeItem('kashi:test');
      return { ok, detail: ok ? 'Réglages, synchros et connexion Spotify peuvent être gardés.' : 'Indisponible (navigation privée ?) : rien ne sera retenu.' };
    }),
  );
  jobs.push(
    timed('browser', 'pwa', 'Appli installable et hors ligne', async () => {
      if (!('serviceWorker' in navigator)) return { ok: false, detail: 'Ce navigateur ne gère pas les applis web.' };
      const reg = await navigator.serviceWorker.getRegistration();
      const standalone = matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches || navigator.standalone === true;
      if (!reg) return { ok: false, detail: 'Le service worker n’est pas enregistré (le site doit être en https, ou sur 127.0.0.1).' };
      return { ok: true, detail: `${standalone ? 'Ouverte en appli.' : 'Ouverte dans le navigateur : installe-la depuis les réglages.'} ${navigator.serviceWorker.controller ? 'Prête hors ligne.' : 'Prête hors ligne au prochain chargement.'}` };
    }),
  );
  jobs.push(
    timed('browser', 'wake', 'Écran toujours allumé', async () =>
      'wakeLock' in navigator ? { ok: true, detail: 'L’écran ne se mettra pas en veille pendant la lecture.' } : { ok: null, detail: 'Non disponible dans ce navigateur (sans gravité).' },
    ),
  );
  jobs.push(
    timed('browser', 'eme', 'Lecture protégée (pour le lecteur intégré)', async () => {
      if (!navigator.requestMediaKeySystemAccess) return { ok: false, detail: 'Non disponible : le lecteur Spotify intégré ne pourra pas jouer ici.' };
      try {
        await navigator.requestMediaKeySystemAccess('com.widevine.alpha', [
          { initDataTypes: ['cenc'], audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"' }] },
        ]);
        return { ok: true, detail: 'Widevine disponible : Spotify peut jouer dans Kashi.' };
      } catch {
        return { ok: false, detail: 'Widevine indisponible (navigateur sans lecture protégée, ou désactivée) : le lecteur intégré ne pourra pas jouer ici.' };
      }
    }),
  );
  jobs.push(
    timed('browser', 'sdk', 'Script du lecteur Spotify', async () => {
      await loadSdk(12000);
      return { ok: !!window.Spotify?.Player, detail: 'Chargé depuis sdk.scdn.co.' };
    }),
  );
  await Promise.all(jobs);
}

/* ------------------------------ Spotify ------------------------------ */

async function spotifyChecks() {
  results.spotify = [];
  const clientId = await spotify.getClientId();
  set('spotify', {
    id: 'client',
    label: 'App Spotify',
    ok: !!clientId,
    detail: clientId ? `Client ID ${clientId.slice(0, 6)}… · adresse de retour : ${spotify.getRedirectUri()}` : 'Aucun Client ID : renseigne-le dans les réglages.',
  });
  if (!clientId) return;
  const connected = await spotify.isConnected();
  set('spotify', { id: 'connected', label: 'Compte connecté', ok: connected, detail: connected ? 'Connexion enregistrée dans ce navigateur.' : 'Pas connecté : bouton « Connecter Spotify » dans les réglages.' });
  if (!connected) return;

  await timed('spotify', 'api', 'Titre en cours (API)', async () => {
    const r = await spotify.getCurrentlyPlaying();
    if (r.status === 'ok') return { ok: true, detail: `En lecture : ${r.state.title}${r.state.artist ? `, ${r.state.artist}` : ''}.` };
    if (r.status === 'idle') return { ok: true, detail: 'Ça répond. Rien en lecture pour l’instant.' };
    if (r.status === 'ratelimited') return { ok: false, detail: `Trop de requêtes, réessaie dans ${r.retryAfter} s.` };
    return { ok: false, detail: 'La connexion a expiré : reconnecte Spotify.' };
  });

  const scopes = await spotify.grantedScopes();
  const has = (list) => list.every((x) => scopes.includes(x));
  const reconnect = 'Clique sur « Reconnecter » dans les réglages pour l’autoriser.';
  set('spotify', { id: 'scope_control', label: 'Droit : piloter la lecture', ok: has(spotify.SCOPE_NEEDS.control), detail: has(spotify.SCOPE_NEEDS.control) ? 'Lecture, pause, suivant depuis Kashi.' : reconnect });
  set('spotify', { id: 'scope_player', label: 'Droit : lecteur intégré', ok: has(spotify.SCOPE_NEEDS.player), detail: has(spotify.SCOPE_NEEDS.player) ? 'Kashi peut devenir un appareil Spotify.' : reconnect });

  await timed('spotify', 'premium', 'Abonnement', async () => {
    if (!scopes.includes('user-read-private')) return { ok: null, detail: `Inconnu : ${reconnect.toLowerCase()}` };
    const p = await spotify.getProfile();
    if (p.product === 'premium') return { ok: true, detail: `Premium${p.name ? ` (${p.name})` : ''} : commandes et lecteur intégré disponibles.` };
    // Spotify ne donne pas toujours le type d'abonnement aux apps en mode développement
    if (!p.product) return { ok: null, detail: 'Spotify ne dit pas le type d’abonnement à cette app. Si tu es Premium, le lecteur intégré (haut-parleur) et les commandes marcheront ; sinon, les paroles marchent quand même.' };
    return { ok: false, detail: `Compte ${p.product} : les commandes et le lecteur intégré demandent Spotify Premium. Les paroles marchent quand même.` };
  });
}

/* ------------------------------ rapport ------------------------------ */

function report() {
  const mark = (r) => (r.ok === true ? '[ok]' : r.ok === false ? '[!!]' : '[--]');
  const lines = [
    `Diagnostic Kashi — ${new Date().toLocaleString('fr-FR')}`,
    `Site : ${location.origin}`,
    `Navigateur : ${navigator.userAgent}`,
    $('serverInfo').textContent,
  ];
  for (const [title, key] of [['Serveur', 'server'], ['Navigateur', 'browser'], ['Spotify', 'spotify']]) {
    lines.push('', `## ${title}`);
    for (const r of results[key]) lines.push(`${mark(r)} ${r.label}${r.ms ? ` (${r.ms} ms)` : ''} : ${r.detail || ''}`);
  }
  return lines.join('\n');
}

$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(report());
    toast('Rapport copié');
  } catch {
    toast('Copie impossible : sélectionne le texte de la page');
  }
});

let running = false;
async function runAll() {
  if (running) return;
  running = true;
  $('rerun').disabled = true;
  try {
    const [server] = await Promise.all([serverChecks(), spotifyChecks()]);
    await browserChecks(server);
  } finally {
    running = false;
    $('rerun').disabled = false;
  }
}
$('rerun').addEventListener('click', runAll);
runAll();
