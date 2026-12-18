// Kashi — le site : suit le titre en cours sur Spotify (API, tous tes appareils), affiche ses paroles
// Genius (via le relais du site) et anime la ligne chantée (mode karaoké).

import { getSettings, setSettings, onSettingsChange } from './lib/settings.js';
import { findSong, searchSongs, fetchLyrics, fetchSongDetails, scoreCandidate, cleanTitle, normalize } from './lib/genius.js';
import { findTimingCandidates, SOURCE_NAMES, SOURCE_URLS } from './lib/timing.js';
import { syncFromLrc, estimateTimes, buildTimeline, lineAt, wordMarks, progressAt, fillGaps } from './lib/sync.js';
import * as spotify from './lib/spotify-api.js';
import { getMatch, saveMatch, getSyncTweak, saveSyncTweak, getUserSync, saveUserSync } from './lib/store.js';
import { initTheme } from './lib/theme.js';
import { analyzeImage, neutralScene, lastScene, applyBackground, rememberColor } from './lib/color.js';
import { createBackdrop } from './lib/backdrop.js';
import { kv } from './lib/kv.js';
import { createScene } from './lib/scene.js';
import { createEdge, vivid } from './lib/edge.js';
import { createInAppPlayer } from './lib/player.js';
import { createSoundMeter } from './lib/sound.js';
import { frenchPart } from './lib/parts.js';
import { storyImage, storyVideo, videoFormat } from './lib/share.js';
import { splitWords, wordTimes } from './lib/scene.js';
import { loadBitmap } from './lib/color.js';
import { GeniusError, geniusBusyFor, youtubeId } from './lib/genius.js';
import { createPlaybackClock } from './lib/clock.js';
import { createClipLayer } from './lib/clip.js';
import { findClips, mergeGenius, customClip, videoTimeFor, thumbUrl, matchLabel } from './lib/clips.js';

// Retour de la page de connexion Spotify (adresse ?code=…&state=…)
const login = await spotify.completeLogin().catch((e) => ({ error: e.message }));

await initTheme(); // en attendant la pochette : la dernière couleur affichée

// Fenêtre large : pochette dans une colonne à gauche (pas de bandeau en haut)
const SIDE_LAYOUT = window.matchMedia('(min-width: 961px)');

/* ------------------------------------------------------------------ */
/* Références DOM                                                      */
/* ------------------------------------------------------------------ */

const $ = (id) => document.getElementById(id);
const el = {
  top: $('top'),
  cover: $('cover'),
  spotify: $('spotifyChip'),
  state: $('stateChip'),
  uncertain: $('uncertainChip'),
  sync: $('syncChip'),
  title: $('title'),
  artist: $('artist'),
  sub: $('sub'),
  tabs: $('langTabs'),
  progress: $('progressBar'),
  tNow: $('tNow'),
  tDur: $('tDur'),
  view: $('view'),
  foot: $('foot'),
  geniusLink: $('geniusLink'),
  matchInfo: $('matchInfo'),
  timingInfo: $('timingInfo'),
  footPick: $('footPick'),
  btnFollow: $('btnFollow'),
  btnScroll: $('btnScroll'),
  btnSplit: $('btnSplit'),
  btnSmaller: $('btnSmaller'),
  btnBigger: $('btnBigger'),
  btnPick: $('btnPick'),
  btnReload: $('btnReload'),
  btnAnim: $('btnAnim'),
  btnFull: $('btnFull'),
  btnTools: $('btnTools'),
  btnScene: $('btnScene'),
  scene: $('scene'),
  scTitle: $('scTitle'),
  scArtist: $('scArtist'),
  scBar: $('scBar'),
  scPrev: $('scPrev'),
  scPlay: $('scPlay'),
  scNext: $('scNext'),
  scList: $('scList'),
  scFull: $('scFull'),
  scTune: $('scTune'),
  scHere: $('scHere'),
  scClip: $('scClip'),
  btnClip: $('btnClip'),
  btnClipPick: $('btnClipPick'),
  clipDlg: $('clipDlg'),
  cdList: $('cdList'),
  pnClip: $('pnClip'),
  btnHere: $('btnHere'),
  pnVolume: $('pnVolume'),
  scPanel: $('scPanel'),
  pnColors: $('pnColors'),
  edge: $('edge'),
  btnGenius: $('btnGenius'),
  resume: $('resumeBtn'),
  picker: $('picker'),
  pickerForm: $('pickerForm'),
  pickerInput: $('pickerInput'),
  pickerList: $('pickerList'),
  pickerNote: $('pickerNote'),
  pickerClose: $('pickerClose'),
  syncPop: $('syncPop'),
  karaokeToggle: $('karaokeToggle'),
  syncDesc: $('syncDesc'),
  offsetRow: $('offsetRow'),
  offMinus: $('offMinus'),
  offPlus: $('offPlus'),
  offVal: $('offVal'),
  latencyRow: $('latencyRow'),
  anchorRow: $('anchorRow'),
  anchorInfo: $('anchorInfo'),
  anchorsClear: $('anchorsClear'),
  recStart: $('recStart'),
  userClear: $('userClear'),
  timingLink: $('timingLink'),
  recBar: $('recBar'),
  recCount: $('recCount'),
  recUndo: $('recUndo'),
  recDone: $('recDone'),
  recCancel: $('recCancel'),
  toast: $('toast'),
};

/* ------------------------------------------------------------------ */
/* État                                                                */
/* ------------------------------------------------------------------ */

let settings = await getSettings();

/* ------------------------------------------------------------------ */
/* Fond animé                                                          */
/* ------------------------------------------------------------------ */

const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const backdrop = createBackdrop(document.getElementById('bgCanvas'), { reducedMotion: REDUCED_MOTION });
if (!backdrop) document.body.classList.add('no-webgl');
// en attendant la pochette : la dernière scène affichée, sans fondu
backdrop?.setScene(settings.coverColor !== false ? await lastScene() : neutralScene(), { instant: true });

/* ------------------------------------------------------------------ */
/* Vue Scène et liseré lumineux                                        */
/* ------------------------------------------------------------------ */

const edge = createEdge(el.edge, { reducedMotion: REDUCED_MOTION });
const stage = createScene(el.scene, { reducedMotion: REDUCED_MOTION, onWord: () => edge.pulse('word') });
let edgeAuto = ['#ffffff', '#ffffff']; // couleurs tirées de la pochette
let sceneOn = false;
let sceneTick = null; // dernier relevé du moteur karaoké : ligne, interlude, instant

function applyEdge() {
  const [c1, c2] = settings.edgeCustom ? [settings.edgeColor1, settings.edgeColor2] : edgeAuto;
  edge.setColors(c1, c2);
  edge.setStyle({ on: settings.edgeGlow !== false, width: settings.edgeWidth, glow: settings.edgeGlowAmount, animation: settings.edgeAnim });
}

// liseré au son : le micro n'est ouvert que dans ce mode
const meter = createSoundMeter({ onBeat: () => edge.pulse('beat'), onLevel: (l) => edge.setLevel(l) });
let meterBusy = false;
async function syncSound() {
  const want = settings.edgeAnim === 'sound' && settings.edgeGlow !== false;
  if (meterBusy || want === meter.running) return;
  meterBusy = true;
  try {
    if (want) {
      await meter.start();
      toast('Le liseré écoute le micro');
    } else meter.stop();
  } catch (e) {
    toast(e.message);
    settings = await setSettings({ edgeAnim: 'lyrics' });
    applyDisplaySettings();
  } finally {
    meterBusy = false;
  }
}

/** La scène s'affiche quand des paroles sont chargées ; les messages et l'enregistrement restent en liste. */
function updateView() {
  const on = settings.view === 'scene' && S.mode === 'lyrics' && !R.active;
  if (on === sceneOn) return;
  sceneOn = on;
  el.scene.hidden = !on;
  document.body.classList.toggle('view-scene', on);
  applySceneStyle();
  backdrop?.setEnabled(!on && settings.bgAnimations !== false);
  if (on) {
    stage.tickClock();
    wake();
    if (!SUB.byIndex && !SUB.timed) prepareSubtitles();
  } else {
    stage.reset();
    setPanelOpen(false);
    document.body.classList.remove('idle');
    // retour à la liste : l'en-tête reprend sa vraie hauteur
    requestAnimationFrame(() => {
      measureTop();
      onScroll();
    });
  }
  el.btnScene.setAttribute('aria-pressed', String(settings.view === 'scene'));
}

/* ---------- sous-titres (traduction ou romaji) ---------- */

const SUB = { seq: 0, byIndex: null, timed: null, label: '' };

/** Prépare le sous-titre du titre affiché : traduction Genius de même structure, ou romaji (Genius ou NetEase). */
async function prepareSubtitles() {
  const seq = ++SUB.seq;
  SUB.byIndex = SUB.timed = null;
  SUB.label = '';
  const mode = settings.sceneSub || 'auto';
  // les sous-titres n'existent que dans la scène : pas de page de traduction demandée à Genius pour rien
  if (settings.view !== 'scene') return;
  if (mode === 'off' || !S.lyrics || S.lyrics.status !== 'ok') return;
  // le sous-titre accompagne l'original ou la version synchronisée, pas une traduction affichée en grand
  if (S.variant && S.variant.kind !== 'lrc') return;
  const lang = S.details?.language || null;
  const trs = S.details?.translations || [];
  const isRoman = (t) => /roman/i.test(t.language || '') || /romani[sz]/i.test(t.title || '');
  const translation =
    (lang !== 'fr' && trs.find((t) => t.language === 'fr' && !isRoman(t))) ||
    (lang && !['fr', 'en'].includes(lang) && trs.find((t) => t.language === 'en' && !isRoman(t))) ||
    null;
  const romaGenius = trs.find(isRoman) || null;
  const romaTimed = S.sources.find((x) => x.romaji?.length)?.romaji || null;

  const byIndex = async (t, label) => {
    if (!t || S.variant) return false; // même structure : seulement face au texte Genius d'origine
    const lyr = await getLyrics(t.url, { id: t.id }).catch(() => null);
    if (seq !== SUB.seq || !lyr || lyr.status !== 'ok') return false;
    const texts = lineTexts(lyr);
    if (texts.length !== lineTexts(S.lyrics).length) return false; // structure différente : on ne devine pas
    SUB.byIndex = texts;
    SUB.label = label;
    return true;
  };
  if (mode === 'auto' || mode === 'translation') {
    if (await byIndex(translation, translation ? langLabel(translation.language) : '')) return;
    if (mode === 'translation' || seq !== SUB.seq) return;
  }
  if (await byIndex(romaGenius, 'Romaji')) return;
  if (seq !== SUB.seq || !romaTimed) return;
  SUB.timed = romaTimed;
  SUB.starts = romaTimed.map((l) => l.t);
  SUB.label = 'Romaji';
}

// partie (Refrain, Couplet…) de chaque ligne d'une colonne, d'après les intertitres Genius
const partsCache = new WeakMap();
function partsOf(col) {
  if (partsCache.has(col)) return partsCache.get(col);
  const out = new Array(col.lineEls.length).fill(null);
  const parent = col.lineEls[0]?.parentElement;
  if (parent) {
    const index = new Map(col.lineEls.map((e, i) => [e, i]));
    let current = null;
    let n = 0;
    for (const child of parent.children) {
      if (child.classList.contains('section')) current = { text: frenchPart(child.textContent), key: ++n };
      else if (index.has(child)) out[index.get(child)] = current;
    }
  }
  partsCache.set(col, out);
  return out;
}

const inkText = (line) => line?.querySelector('.ink')?.textContent || line?.textContent || '';

function sceneCaptions(k) {
  const col = K.cols[0];
  if (!col || !k) {
    stage.captions({});
    return;
  }
  let sub = null;
  if (k.cur >= 0) {
    if (SUB.byIndex) sub = SUB.byIndex[k.cur] || null;
    else if (SUB.timed) {
      const j = lineAt(SUB.starts, k.t - (S.tweak.offset || 0));
      sub = j >= 0 ? SUB.timed[j].text : null;
    }
  }
  let next = null;
  if (settings.sceneNext !== false) {
    const ni = k.cur >= 0 ? k.cur + 1 : k.inter >= 0 ? col.timeline.interludes[k.inter]?.before ?? -1 : -1;
    if (ni >= 0 && ni < col.lineEls.length) next = inkText(col.lineEls[ni]) || null;
  }
  let part = null;
  let partKey = null;
  if (settings.scenePart !== false && k.cur >= 0) {
    const p = partsOf(col)[k.cur];
    if (p) [part, partKey] = [p.text, p.key];
  }
  stage.captions({ sub, next, part, partKey });
}

let sceneSig = '';
function paintScene(now, dur) {
  stage.tickClock();
  const t = S.track;
  const title = t?.title || S.song?.shortTitle || S.song?.title || '';
  const artist = t?.artist || S.song?.artist || '';
  if (el.scTitle.textContent !== title) el.scTitle.textContent = title;
  if (el.scArtist.textContent !== artist) el.scArtist.textContent = artist;
  el.scBar.style.width = now != null && dur ? `${((now / dur) * 100).toFixed(2)}%` : '0%';
  const canControl = S.apiConnected && !!t;
  for (const b of [el.scPrev, el.scPlay, el.scNext]) b.disabled = !canControl;

  // message au centre quand la constellation ne peut pas s'animer
  let sig = '';
  if (K.cols.length) sig = '';
  else if (S.lrcPending) sig = 'pending';
  else if (!settings.karaoke) sig = 'off';
  else sig = 'none';
  if (sig === sceneSig) return;
  sceneSig = sig;
  const btn = (label, onclick, ghost = true) => h('button', { class: `btn${ghost ? ' ghost' : ''}`, type: 'button', onclick }, label);
  if (!sig) stage.setNote(null);
  else if (sig === 'pending') stage.setNote([h('p', {}, 'Recherche des timecodes…')]);
  else if (sig === 'off') {
    stage.setNote([
      h('h2', {}, 'Animation désactivée'),
      h('p', {}, 'La scène affiche les paroles au rythme de la musique : il faut l’animation de la ligne chantée.'),
      h('div', { class: 'row' }, btn('Activer', () => setSettings({ karaoke: true }), false), btn('Voir les paroles (L)', toggleView)),
    ]);
  } else {
    stage.setNote([
      h('h2', {}, 'Pas de timecodes pour ce titre'),
      h('p', {}, 'Ni LRCLIB ni NetEase n’ont le minutage de ce titre. Synchronise-le toi-même une fois, ou lis toutes les paroles.'),
      h('div', { class: 'row' }, btn('Synchroniser moi-même (R)', () => startRecording(), false), btn('Voir les paroles (L)', toggleView)),
    ]);
  }
}

async function toggleView() {
  settings = await setSettings({ view: settings.view === 'scene' ? 'list' : 'scene' });
  applyDisplaySettings();
  updateView();
  toast(settings.view === 'scene' ? 'Vue scène' : 'Toutes les paroles');
}

/* ---------- lecteur Spotify intégré ---------- */

const inApp = createInAppPlayer({
  getToken: () => spotify.getAccessToken(),
  transfer: (id) => spotify.transferPlayback(id, true),
  volume: settings.playerVolume ?? 0.8,
  onState: (st) => {
    S.sdk = st;
    if (!st) S.apiNextPoll = 0; // la musique est partie sur un autre appareil : l'API reprend
    onState(pickState());
  },
  onStatus: ({ status, message }) => {
    S.playerStatus = status;
    paintHere();
    if (message) toast(message);
  },
});

function paintHere() {
  const st = S.playerStatus;
  for (const b of [el.scHere, el.btnHere]) {
    b.setAttribute('aria-pressed', String(st === 'active'));
    b.classList.toggle('busy', st === 'loading');
    b.title = st === 'active' ? 'La musique joue dans Kashi : cliquer pour arrêter' : 'Écouter dans Kashi (synchro exacte, Spotify Premium)';
  }
  el.pnVolume.hidden = !['ready', 'active'].includes(st);
}

async function toggleHere() {
  if (!S.apiConnected) {
    toast('Connecte Spotify d’abord.');
    return;
  }
  if (inApp.active) {
    inApp.stop();
    settings = await setSettings({ inAppPlayer: false });
    toast('Lecture arrêtée dans Kashi.');
    return;
  }
  // appelé dans le clic : le navigateur autorise le son (playHere l'active avant toute attente)
  const run = inApp.playHere();
  toast('La musique arrive dans Kashi…');
  setSettings({ inAppPlayer: true }).then((next) => (settings = next));
  try {
    await run;
  } catch (e) {
    toast(e.message);
  }
}

/** Au démarrage : Kashi se déclare comme appareil Spotify si le lecteur intégré est activé. */
async function startInAppIfWanted() {
  if (!settings.inAppPlayer || !S.apiConnected) return;
  const scopes = await spotify.grantedScopes();
  if (!spotify.SCOPE_NEEDS.player.every((x) => scopes.includes(x))) return; // ancien compte connecté : à reconnecter
  inApp.start();
}

/* ---------- commandes Spotify ---------- */

async function playback(action) {
  if (!S.apiConnected) {
    toast('Connecte Spotify pour piloter la lecture.');
    return;
  }
  const playing = !document.body.classList.contains('is-paused');
  const cmd = action === 'toggle' ? (playing ? 'pause' : 'play') : action;
  if (inApp.active) {
    // la musique joue ici : commande directe au lecteur, sans passer par l'API
    if (cmd === 'pause' || cmd === 'play') document.body.classList.toggle('is-paused', cmd === 'pause');
    await (cmd === 'next' ? inApp.next() : cmd === 'previous' ? inApp.previous() : inApp.togglePlay())?.catch?.(() => {});
    return;
  }
  // réponse immédiate à l'écran, Spotify confirme au prochain relevé
  if (cmd === 'pause' || cmd === 'play') {
    document.body.classList.toggle('is-paused', cmd === 'pause');
    if (cmd === 'pause') clock.pauseNow();
    else if (S.track) clock.feed({ key: S.track.key, progressMs: clockReady() ? clock.position() : 0, isPlaying: true, rtt: 800 });
  }
  S.controlAt = Date.now();
  try {
    await spotify.control(cmd);
  } catch (e) {
    toast(e.message);
    if (cmd === 'pause' || cmd === 'play') document.body.classList.toggle('is-paused', playing === false);
  }
  S.apiNextPoll = Date.now() + 450;
}

el.scPrev.addEventListener('click', () => playback('previous'));
el.scNext.addEventListener('click', () => playback('next'));
el.scPlay.addEventListener('click', () => playback('toggle'));
el.scList.addEventListener('click', () => toggleView());
el.scHere.addEventListener('click', () => toggleHere());
el.btnHere.addEventListener('click', () => toggleHere());
el.scFull.addEventListener('click', () => toggleFullscreen());
el.btnScene.addEventListener('click', () => toggleView());

/* ---------- partager la ligne (Instagram) ---------- */

const sh = {
  dlg: $('shareDlg'),
  preview: $('shPreview'),
  status: $('shStatus'),
  result: $('shResult'),
  share: $('shShare'),
  download: $('shDownload'),
  busy: false,
  url: null,
  file: null,
};

const slug = (s) =>
  String(s || 'kashi')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase()
    .slice(0, 40) || 'kashi';

/** Ligne en cours (ou la prochaine) et la suivante, avec le minutage de chaque mot. */
function shareMaterial() {
  const col = K.cols[0];
  const k = sceneTick;
  if (!col || !k) return null;
  const tl = col.timeline;
  let first = k.cur >= 0 ? k.cur : k.inter >= 0 ? tl.interludes[k.inter]?.before ?? -1 : -1;
  if (first < 0) first = 0;
  // la ligne suivante seulement si elle s'enchaîne (pas après un passage instrumental)
  const chained = first + 1 < col.lineEls.length && tl.starts[first + 1] - (tl.starts[first] + tl.durs[first]) < 2500;
  const idx = chained ? [first, first + 1] : [first];
  const base = tl.starts[idx[0]] - 400;
  const lines = idx.map((i, n) => {
    const text = inkText(col.lineEls[i]);
    const words = splitWords(text);
    const times = wordTimes(text, words, tl.starts[i], tl.durs[i], tl.marks?.[i]).map((x) => x - base);
    const nextStart = idx[n + 1] != null ? tl.starts[idx[n + 1]] - base : null;
    const end = nextStart ?? Math.max(times[times.length - 1] + 1400, tl.starts[i] + tl.durs[i] - base + 700);
    return { words, times, start: tl.starts[i] - base, end: Math.min(end, 12000) };
  }).filter((l) => l.words.length);
  if (!lines.length) return null;
  const subs = idx.map((i) => {
    if (SUB.byIndex) return SUB.byIndex[i] || null;
    if (SUB.timed) {
      const j = lineAt(SUB.starts, tl.starts[i] + 50 - (S.tweak.offset || 0));
      return j >= 0 ? SUB.timed[j].text : null;
    }
    return null;
  });
  const [e1, e2] = settings.edgeCustom ? [settings.edgeColor1, settings.edgeColor2] : edgeAuto;
  return {
    lines,
    subs,
    style: settings.sceneStyle,
    title: S.track?.title || S.song?.title || '',
    artist: S.track?.artist || S.song?.artist || '',
    tint: el.scene.style.getPropertyValue('--tint') || '#ffd6cc',
    edge: settings.edgeGlow !== false ? [e1, e2] : ['rgba(0,0,0,0)', 'rgba(0,0,0,0)'],
    bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#4a5163',
    art: S.track?.artwork || S.details?.art || S.song?.artLarge || null,
  };
}

function shareReset() {
  if (sh.url) URL.revokeObjectURL(sh.url);
  sh.url = sh.file = null;
  sh.preview.replaceChildren();
  sh.preview.hidden = true;
  sh.result.hidden = true;
  sh.status.textContent = '';
}

function openShare() {
  if (!K.cols.length) {
    toast('Il faut une ligne synchronisée à partager.');
    return;
  }
  shareReset();
  $('shVideo').hidden = !videoFormat();
  sh.dlg.showModal();
}

async function makeShare(kind) {
  if (sh.busy) return;
  const m = shareMaterial();
  if (!m) {
    sh.status.textContent = 'Aucune ligne à partager pour l’instant.';
    return;
  }
  sh.busy = true;
  shareReset();
  for (const b of [$('shImage'), $('shVideo')]) b.disabled = true;
  try {
    sh.status.textContent = 'Préparation…';
    const cover = await loadBitmap(m.art).catch(() => null);
    const opts = { ...m, cover };
    let blob;
    let ext;
    if (kind === 'image') {
      blob = await storyImage(opts);
      ext = 'png';
    } else {
      sh.status.textContent = 'Enregistrement du clip… garde cet onglet affiché.';
      const r = await storyVideo(opts, { onProgress: (p) => (sh.status.textContent = `Enregistrement du clip… ${Math.round(p * 100)} %`) });
      blob = r.blob;
      ext = r.ext;
    }
    cover?.close?.();
    const name = `kashi-${slug(m.title)}.${ext}`;
    sh.file = new File([blob], name, { type: blob.type });
    sh.url = URL.createObjectURL(blob);
    const media = kind === 'image' ? Object.assign(document.createElement('img'), { alt: 'Aperçu de l’image', src: sh.url }) : Object.assign(document.createElement('video'), { src: sh.url, controls: true, loop: true, muted: true, playsInline: true, autoplay: true });
    sh.preview.replaceChildren(media);
    sh.preview.hidden = false;
    sh.download.href = sh.url;
    sh.download.download = name;
    sh.share.hidden = !(navigator.canShare && navigator.canShare({ files: [sh.file] }));
    sh.result.hidden = false;
    sh.status.textContent = ext === 'webm' ? 'Clip prêt (WebM : Instagram préfère le MP4, ouvre-le d’abord dans ta galerie ou un convertisseur si besoin).' : 'Prêt.';
  } catch (e) {
    sh.status.textContent = e.message || 'Export impossible.';
  } finally {
    sh.busy = false;
    for (const b of [$('shImage'), $('shVideo')]) b.disabled = false;
  }
}

$('scShare').addEventListener('click', openShare);
$('shClose').addEventListener('click', () => sh.dlg.close());
$('shImage').addEventListener('click', () => makeShare('image'));
$('shVideo').addEventListener('click', () => makeShare('video'));
sh.share.addEventListener('click', async () => {
  try {
    await navigator.share({ files: [sh.file], title: 'Kashi' });
  } catch {
    /* partage annulé */
  }
});
sh.dlg.addEventListener('close', () => shareReset());

/* ---------- panneau de réglages de la scène ---------- */

function setPanelOpen(open) {
  el.scPanel.hidden = !open;
  el.scTune.setAttribute('aria-expanded', String(open));
  if (open) paintPanel();
}
el.scTune.addEventListener('click', () => setPanelOpen(el.scPanel.hidden));
document.addEventListener('pointerdown', (e) => {
  if (!el.scPanel.hidden && !el.scPanel.contains(e.target) && !el.scTune.contains(e.target)) setPanelOpen(false);
});

function paintPanel() {
  el.scPanel.querySelectorAll('[data-setting]').forEach((input) => {
    const k = input.dataset.setting;
    if (input.classList.contains('seg')) {
      input.setAttribute('role', 'radiogroup');
      input.querySelectorAll('button').forEach((b) => {
        b.setAttribute('role', 'radio');
        b.setAttribute('aria-checked', String(settings[k] === b.dataset.v));
      });
    } else if (input.type === 'checkbox') input.checked = settings[k] !== false && !!settings[k];
    else if (document.activeElement !== input) input.value = String(settings[k]);
  });
  el.pnColors.hidden = !settings.edgeCustom;
  $('pnSoundHint').hidden = settings.edgeAnim !== 'sound';
  paintTune();
  paintClipControls();
}

/** Décalage du titre et latence de l'appareil, dans le panneau de la scène. */
function paintTune() {
  if (el.scPanel.hidden) return;
  $('pnOffset').textContent = fmtSec(S.tweak?.offset || 0);
  $('pnLatency').textContent = fmtSec(deviceLatency());
  $('pnDevice').textContent = currentDevice()?.name || 'Cet appareil';
  $('pnDevice').title = currentDevice() ? `Latence propre à ${currentDevice().name}` : '';
}

async function panelSet(patch) {
  settings = await setSettings(patch);
  applyDisplaySettings();
}
el.scPanel.addEventListener('click', (e) => {
  const b = e.target.closest('.seg[data-setting] button[data-v]');
  if (b) panelSet({ [b.closest('.seg').dataset.setting]: b.dataset.v });
  const n = e.target.closest('button[data-nudge]');
  if (n) {
    const d = Number(n.dataset.d);
    if (n.dataset.nudge === 'title') nudgeOffset(d);
    else if (n.dataset.nudge === 'device') nudgeDeviceLatency(d);
    else if (n.dataset.nudge === 'clip') nudgeClip(d);
  }
});
el.scPanel.addEventListener('input', (e) => {
  const input = e.target.closest('input[data-setting]');
  if (!input) return;
  const k = input.dataset.setting;
  if (k === 'videoBg') {
    setClip(input.checked);
    return;
  }
  if (input.type === 'checkbox') panelSet({ [k]: input.checked });
  else if (input.type === 'range') panelSet({ [k]: Number(input.value) });
  else if (input.type === 'color') panelSet({ [k]: input.value });
});

/* ---------- clip en arrière-plan ----------
   Pour chaque titre, le relais cherche son clip sur YouTube (YouTube Music relie le titre à son clip
   officiel, avec la carte des passages communs : le calage est exact même si le clip a une intro ou
   des scènes en plus) ; le clip indiqué par Genius complète la liste. Au choix (bouton « clip » ou
   touche V), il joue sans le son derrière les paroles. Si un clip refuse d'être lu hors de YouTube,
   le suivant prend sa place. Le choix du clip et son calage sont retenus titre par titre. */

const clipLayer = createClipLayer($('clip'), {
  onStatus: (status, info) => {
    document.body.classList.toggle('clip-visible', status === 'playing');
    const busy = status === 'loading' && !!settings.videoBg;
    for (const b of [el.scClip, el.btnClip]) b.classList.toggle('busy', busy);
    if (status === 'error') onClipError(info);
  },
});

let clipShifts = {}; // calage choisi par titre (ms)
let clipChoices = {}; // clip choisi par titre : { id, custom? } ou 'none'
kv.get(['clipShifts', 'clipChoices']).then(({ clipShifts: m, clipChoices: c }) => {
  if (m && typeof m === 'object') clipShifts = m;
  if (c && typeof c === 'object') clipChoices = c;
  if (S.track) applyClip();
});
const clipShiftMs = () => (S.track?.key && clipShifts[S.track.key]) || 0;
const clipChoice = () => (S.track?.key && clipChoices[S.track.key]) || null;
const clipUsable = (c) => !!c && !clipLayer.isBlocked(c.id);
const clipAvailable = () => clipUsable(S.clip);
const CL = { raw: [], key: null, seq: 0, timer: 0, grace: 0, loading: false };

function rememberMap(name, map, key, value) {
  const { [key]: _, ...rest } = map;
  const next = value == null ? rest : { ...rest, [key]: value };
  const keys = Object.keys(next);
  if (keys.length > 400) delete next[keys[0]];
  kv.set({ [name]: next });
  return next;
}

/** Clips du titre en cours : YouTube (relais) + Genius. Lancé peu après le changement de titre. */
function loadClips(track) {
  clearTimeout(CL.timer);
  clearTimeout(CL.grace);
  const seq = ++CL.seq;
  CL.raw = [];
  CL.key = track?.key || null;
  CL.loading = !!track;
  refreshClips();
  // on attend la recherche YouTube (le clip officiel est souvent mieux calé que celui de Genius) ;
  // si elle traîne, le clip de Genius passe en attendant
  if (track) {
    CL.grace = setTimeout(() => {
      if (seq !== CL.seq || !CL.loading) return;
      CL.loading = false;
      refreshClips();
    }, 6000);
  }
  if (!track?.title || !track.artist || track.kind === 'episode' || track.kind === 'ad') {
    CL.loading = false;
    return;
  }
  // un petit délai : passer vite plusieurs titres ne lance pas une recherche par titre
  CL.timer = setTimeout(async function run(attempt = 0) {
    try {
      const list = await findClips(track);
      if (seq !== CL.seq) return;
      CL.raw = list;
    } catch (e) {
      if (seq !== CL.seq) return;
      if (e.busy && attempt < 2) {
        CL.timer = setTimeout(() => run(attempt + 1), Math.min(120, e.retryAfter) * 1000);
        return;
      }
    }
    CL.loading = false;
    clearTimeout(CL.grace);
    refreshClips();
  }, 700);
}

/** Liste des clips (YouTube + Genius) et clip à jouer, d'après le choix retenu pour ce titre. */
function refreshClips() {
  S.clips = mergeGenius([...CL.raw], S.details?.clip);
  const choice = clipChoice();
  let pick = null;
  if (choice !== 'none' && !CL.loading) {
    if (choice?.id) pick = S.clips.find((c) => c.id === choice.id) || (choice.custom ? customClip(choice.id) : null);
    if (!clipUsable(pick)) pick = S.clips.find(clipUsable) || null;
  }
  S.clip = pick;
  applyClip();
}

function applyClip() {
  const want = !!settings.videoBg && clipAvailable();
  const was = clipLayer.clip?.id;
  clipLayer.set(want ? S.clip : null, want ? videoTimeFor(S.clip, clockNow() ?? 0, clipShiftMs()) : null);
  document.body.classList.toggle('clip-active', want);
  applySceneStyle();
  if (want && was !== S.clip.id) paintClipColors(S.clip.id);
  else if (!want && was) applyThemeColors();
  paintClipControls();
  if (!el.clipDlg.hidden && el.clipDlg.open) renderClipPicker();
}

/** Cinéma : sur le clip, les paroles deviennent des sous-titres karaoké (au choix). */
function cinemaOn() {
  return sceneOn && !!settings.videoBg && clipAvailable() && settings.clipLyrics !== 'scene';
}
function applySceneStyle() {
  const cine = cinemaOn();
  document.body.classList.toggle('cinema', cine);
  stage.setStyle(cine ? 'cinema' : settings.sceneStyle);
}

function onClipError(info) {
  const id = info?.id;
  const chosen = clipChoice();
  const next = S.clips.find(clipUsable);
  if (chosen?.id === id || !next) {
    toast(info?.message || 'Ce clip ne peut pas être lu ici.');
  } else {
    toast(`${info?.message || 'Ce clip ne peut pas être lu ici.'} Clip suivant.`);
  }
  refreshClips();
}

function paintClipControls() {
  const has = clipAvailable();
  const any = S.clips?.some(clipUsable);
  for (const b of [el.scClip, el.btnClip]) {
    b.hidden = !has;
    b.setAttribute('aria-pressed', String(has && !!settings.videoBg));
  }
  el.btnClipPick.hidden = !(S.clips?.length || clipChoice());
  el.pnClip.hidden = !(S.clips?.length || clipChoice());
  const sw = el.pnClip.querySelector('input[data-setting="videoBg"]');
  sw.disabled = !has;
  sw.checked = has && !!settings.videoBg;
  const c = S.clip;
  $('pnClipThumb').src = c ? thumbUrl(c.id) : '';
  $('pnClipThumb').hidden = !c;
  $('pnClipTitle').textContent = c ? c.title || 'Clip YouTube' : clipChoice() === 'none' ? 'Pas de clip pour ce titre' : 'Aucun clip lisible';
  $('pnClipMeta').textContent = c ? [c.channel, matchLabel(c)].filter(Boolean).join(' · ') : '';
  $('pnClipLyrics').hidden = !has || !settings.videoBg;
  $('pnClipShift').hidden = !has || !settings.videoBg;
  $('pnClipVal').textContent = fmtSec(clipShiftMs());
  $('pnClipHint').textContent = !c
    ? any
      ? ''
      : 'Ces clips ne peuvent pas être lus en dehors de YouTube.'
    : c.match === 'map'
      ? 'Calé passage par passage grâce à YouTube Music, même si le clip a une intro ou des scènes en plus.'
      : c.match === 'approx'
        ? 'Calage approximatif : si le clip est décalé, ajuste-le ci-dessus.'
        : 'Le clip joue sans le son, calé sur la musique.';
}

async function setClip(on) {
  if (on && !clipAvailable()) {
    toast(CL.loading ? 'Recherche du clip…' : S.clips?.length ? 'Ces clips ne peuvent pas être lus ici' : 'Pas de clip pour ce titre');
    paintClipControls();
    return;
  }
  settings = await setSettings({ videoBg: !!on });
  applyClip();
  toast(on ? (S.clip.match === 'map' ? 'Clip en arrière-plan, calé passage par passage' : 'Clip en arrière-plan, sans le son') : 'Clip retiré');
}
const toggleClip = () => setClip(!settings.videoBg);

function nudgeClip(delta) {
  const k = S.track?.key;
  if (!k || !clipAvailable()) return;
  const v = clamp(clipShiftMs() + delta, -60000, 60000);
  clipShifts = rememberMap('clipShifts', clipShifts, k, v || null);
  paintClipControls();
  toast(`Calage du clip ${fmtSec(v)}`);
}

/** Clip choisi pour ce titre (null : choix automatique). */
async function chooseClip(choice) {
  const k = S.track?.key;
  if (!k) return;
  clipChoices = rememberMap('clipChoices', clipChoices, k, choice);
  refreshClips();
  if (choice && choice !== 'none' && !settings.videoBg && clipAvailable()) {
    settings = await setSettings({ videoBg: true });
    applyClip();
  }
}

/* ---- choix du clip ---- */
function renderClipPicker() {
  const list = S.clips || [];
  const chosen = S.clip?.id;
  $('cdDesc').textContent = list.length
    ? `${list.length > 1 ? `${list.length} clips trouvés` : 'Un clip trouvé'} sur YouTube pour « ${S.track?.title || 'ce titre'} ». Le choix est retenu pour ce titre.`
    : CL.loading
      ? 'Recherche des clips sur YouTube…'
      : 'Aucun clip trouvé sur YouTube pour ce titre. Tu peux coller le lien d’une vidéo.';
  const custom = clipChoice()?.custom && !list.some((c) => c.id === clipChoice().id) ? [customClip(clipChoice().id)] : [];
  el.cdList.replaceChildren(
    ...[...list, ...custom].map((c) => {
      const blocked = clipLayer.isBlocked(c.id);
      const mins = c.duration ? `${Math.floor(c.duration / 60000)}:${String(Math.round((c.duration % 60000) / 1000)).padStart(2, '0')}` : '';
      const tags = [
        c.official ? h('i', { class: 'good' }, 'Clip officiel') : null,
        h('i', { class: c.match === 'map' ? 'good' : '' }, matchLabel(c)),
        c.source === 'genius' ? h('i', {}, 'Genius') : null,
        blocked ? h('i', { class: 'bad' }, 'Illisible hors de YouTube') : null,
      ].filter(Boolean);
      return h(
        'li',
        {},
        h(
          'button',
          { class: 'cd-item', type: 'button', 'aria-pressed': String(c.id === chosen), disabled: blocked || null, onclick: () => chooseClip(c.source === 'manuel' ? { id: c.id, custom: true } : { id: c.id }) },
          h('img', { src: thumbUrl(c.id), alt: '', loading: 'lazy' }),
          h('span', {}, h('b', {}, c.title || 'Clip YouTube'), h('small', {}, [c.channel, mins].filter(Boolean).join(' · ')), h('span', { class: 'cd-tags' }, ...tags)),
        ),
      );
    }),
  );
  $('cdNone').setAttribute('aria-pressed', String(clipChoice() === 'none'));
  $('cdAuto').hidden = !clipChoice();
}

function openClipPicker() {
  if (!S.track) return;
  $('cdErr').textContent = '';
  $('cdUrl').value = '';
  renderClipPicker();
  if (!el.clipDlg.open) el.clipDlg.showModal();
}
$('cdClose').addEventListener('click', () => el.clipDlg.close());
el.clipDlg.addEventListener('click', (e) => e.target === el.clipDlg && el.clipDlg.close());
$('cdForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const id = youtubeId($('cdUrl').value.trim()) || (/^[\w-]{11}$/.test($('cdUrl').value.trim()) ? $('cdUrl').value.trim() : null);
  if (!id) {
    $('cdErr').textContent = 'Ce n’est pas un lien de vidéo YouTube.';
    return;
  }
  chooseClip({ id, custom: true });
  el.clipDlg.close();
  toast('Clip choisi pour ce titre. Ajuste le calage si besoin.');
});
$('cdNone').addEventListener('click', () => {
  chooseClip('none');
  el.clipDlg.close();
  toast('Pas de clip pour ce titre');
});
$('cdAuto').addEventListener('click', () => {
  chooseClip(null);
  renderClipPicker();
});
$('pnClipCard').addEventListener('click', openClipPicker);
el.btnClipPick.addEventListener('click', openClipPicker);

/* ---- couleurs : celles du clip quand il est à l'écran ---- */
/** Couleur de remplissage du karaoké : la teinte de l'image, très saturée et assez claire pour trancher sur le blanc. */
function karaokeColor(hex) {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(String(hex || '').trim());
  if (!m) return '#ffd23f';
  const [r, g, b] = m.slice(1).map((x) => parseInt(x, 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d < 0.06) return '#ffd23f'; // image grise : jaune karaoké
  let hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  hue = (hue * 60 + 360) % 360;
  // les bleus et violets foncés se lisent mal sur une vidéo sombre : on les éclaircit davantage
  const l = hue > 200 && hue < 290 ? 0.7 : 0.6;
  const sat = 1;
  const k = (n) => (n + hue / 30) % 12;
  const a = sat * Math.min(l, 1 - l);
  const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
  return `#${[f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
let coverColors = null; // { edge: [c1, c2], tint }
function applyThemeColors(colors = coverColors) {
  if (!colors) return;
  edgeAuto = colors.edge;
  el.scene.style.setProperty('--tint', colors.tint);
  el.scene.style.setProperty('--cine-hl', colors.hl || colors.edge[0]);
  applyEdge();
}
async function paintClipColors(id) {
  const analyzed = await analyzeImage(thumbUrl(id));
  if (S.clip?.id !== id || !document.body.classList.contains('clip-active')) return;
  const pal = analyzed.palette?.length ? analyzed.palette : null;
  if (!pal) return;
  applyThemeColors({ edge: [vivid(pal[0]), vivid(pal[1] || pal[0], 0.76)], tint: vivid(pal[0], 0.86), hl: karaokeColor(pal[0]) });
}

/** Fiche Genius arrivée : son clip complète la liste. */
function onDetails() {
  refreshClips();
}

/** À chaque image : le clip suit ce qu'on entend (position, pause, passages absents du clip). */
function clipTick(now) {
  const c = clipLayer.clip;
  if (!c || !settings.videoBg) return;
  const playing = clock.playing && clock.key === S.track?.key;
  clipLayer.tick(videoTimeFor(c, now, clipShiftMs()), playing);
}
document.addEventListener('visibilitychange', () => document.hidden && clipLayer.sleep());
el.scClip.addEventListener('click', toggleClip);
el.btnClip.addEventListener('click', toggleClip);

/* ---------- écran toujours allumé pendant la lecture ---------- */

let wakeLock = null;
let wakeBusy = false;
async function updateWakeLock() {
  if (!('wakeLock' in navigator) || wakeBusy) return;
  const want = settings.keepAwake !== false && !!S.track?.isPlaying && !document.hidden;
  wakeBusy = true;
  try {
    if (want && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => (wakeLock = null));
    } else if (!want && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {
    wakeLock = null; // refusé (batterie faible, onglet caché…) : on réessaiera
  } finally {
    wakeBusy = false;
  }
}
document.addEventListener('visibilitychange', updateWakeLock);

/** Une onde part de cet élément (ligne qui commence, interlude). */
function emitRipple(elm, strength = 1) {
  if (!backdrop || !settings.bgAnimations || !elm) return;
  const r = elm.getBoundingClientRect();
  if (!r.width && !r.height) return;
  backdrop.ripple(r.left + Math.min(r.width * 0.18, 140), r.top + r.height / 2, strength);
  document.documentElement.dataset.ripples = String(Number(document.documentElement.dataset.ripples || 0) + 1);
}

/** Relance une animation CSS (classe retirée puis remise). */
function replay(node, cls) {
  if (!node || REDUCED_MOTION) return;
  node.classList.remove(cls);
  void node.offsetWidth;
  node.classList.add(cls);
  node.addEventListener('animationend', () => node.classList.remove(cls), { once: true });
}

const S = {
  // source Spotify : l'API (titre en cours sur n'importe quel appareil)
  clientId: '',
  loginError: null,
  controlAt: 0,       // dernière commande de lecture envoyée à Spotify
  sdk: null,          // état du lecteur intégré quand la musique joue dans Kashi (position exacte)
  playerStatus: 'off',
  geniusDown: false,  // Genius injoignable : paroles de la source de timecodes
  device: null,       // appareil Spotify qui joue (pour sa latence propre)
  clip: null,         // clip officiel du titre ({ id, start }), d'après Genius
  api: null,
  apiConnected: false,
  apiNextPoll: 0,
  apiError: null,
  // affichage
  mode: 'waiting',
  waitSig: '',
  following: true,
  track: null,
  song: null,
  manual: false,
  uncertain: false,
  details: null,
  lyrics: null,
  variant: null,
  variantLyrics: null,
  candidates: [],
  loadSeq: 0,
  // minutage
  sources: [],        // candidats { source, lines: [{t, text, words?}], wordLevel } (LRCLIB, NetEase)
  bestSource: null,   // le candidat qui colle le mieux au texte Genius
  userSync: null,     // synchro enregistrée par l'utilisateur pour ce titre
  lrcPending: false,
  alignQuality: 0,
  baseTiming: null,   // { mode: 'user'|'synced'|'estimated', times[], marks[], source } pour les lignes Genius
  tweak: { offset: 0, anchors: {}, url: null },
  autoSwitched: false,
};

const LRC_VARIANT = Object.freeze({ kind: 'lrc', language: 'lrc', url: null });
const LEAD_MS = 150; // la ligne s'allume un poil avant d'être chantée

const lyricsCache = new Map();
const timingCache = new Map();
const CACHE_MAX = 40;

/* ------------------------------------------------------------------ */
/* Utilitaires                                                         */
/* ------------------------------------------------------------------ */

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const fmtSec = (ms) => `${ms >= 0 ? '+' : '−'}${(Math.abs(ms) / 1000).toFixed(2).replace('.', ',')} s`;
const lineTexts = (lyr) => (lyr?.blocks || []).filter((b) => b.type === 'line').map((b) => b.text);

const langNames = (() => {
  try {
    return new Intl.DisplayNames(['fr'], { type: 'language' });
  } catch {
    return null;
  }
})();

function langLabel(code) {
  if (!code) return 'Traduction';
  if (code === 'lrc') return 'Version synchronisée';
  if (/roman/i.test(code)) return 'Romanisation';
  try {
    const name = langNames?.of(code);
    if (name && name.toLowerCase() !== code.toLowerCase()) return name[0].toUpperCase() + name.slice(1);
  } catch {
    /* code inconnu */
  }
  return code.toUpperCase();
}

function originalLabel() {
  const lang = S.details?.language;
  return lang ? `Original (${langLabel(lang).toLowerCase()})` : 'Original';
}

let toastTimer = null;
function toast(message) {
  el.toast.textContent = message;
  el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.toast.hidden = true), 2600);
}

function errMsg(e) {
  if (e?.name === 'GeniusError') {
    switch (e.kind) {
      case 'blocked':
        return e.busy
          ? 'Genius reçoit trop de demandes en ce moment. Kashi réessaie tout seul dans quelques secondes.'
          : 'Genius refuse pour l’instant les requêtes du site. Réessaie dans quelques minutes, ou lis les paroles directement sur genius.com.';
      case 'network':
        return 'Impossible de joindre le site. Vérifie ta connexion.';
      case 'notfound':
        return 'Cette page Genius n’existe plus.';
      default:
        return e.message;
    }
  }
  return e?.message || String(e);
}

function geniusSearchUrl() {
  const t = S.track;
  const q = t ? `${cleanTitle(t.title)} ${t.artists?.[0] || t.artist || ''}` : '';
  return `https://genius.com/search?q=${encodeURIComponent(q.trim())}`;
}

/* ------------------------------------------------------------------ */
/* Horloge de lecture (lissée)                                         */
/* ------------------------------------------------------------------ */

// Estimation robuste (lib/clock.js) : relevés pondérés par leur aller-retour, relevés aberrants
// écartés, rattrapage en douceur. Le lecteur intégré, exact, passe par la même horloge.
const clock = createPlaybackClock();

/* ---------- latence de l'appareil qui joue ----------
   Un casque Bluetooth, une enceinte connectée ou une télé jouent le son un peu après la position
   annoncée par Spotify : ce décalage, propre à l'appareil, est retenu pour lui seul et s'applique
   à tous ses titres (en plus du décalage propre à chaque titre). */
let deviceDelays = {};
kv.get('deviceDelays').then(({ deviceDelays: d }) => {
  if (d && typeof d === 'object') deviceDelays = d;
});
const SDK_DEVICE = { id: 'kashi', name: 'Kashi (ce navigateur)', type: 'Computer' };
function currentDevice() {
  return S.track?.source === 'sdk' ? SDK_DEVICE : S.device || null;
}
function deviceKey(d) {
  return d ? `${d.type || ''}:${d.name || d.id || ''}`.toLowerCase() : null;
}
function deviceLatency() {
  const k = deviceKey(currentDevice());
  return (k && deviceDelays[k]) || 0;
}
function nudgeDeviceLatency(delta) {
  const k = deviceKey(currentDevice());
  if (!k) {
    toast('Appareil Spotify inconnu pour l’instant');
    return;
  }
  const v = clamp((deviceDelays[k] || 0) + delta, -1000, 3000);
  if (v) deviceDelays = { ...deviceDelays, [k]: v };
  else {
    const { [k]: _, ...rest } = deviceDelays;
    deviceDelays = rest;
  }
  kv.set({ deviceDelays });
  paintSyncPop();
  paintTune();
  toast(`Latence de ${currentDevice()?.name || 'l’appareil'} : ${fmtSec(v)}`);
}

/** Position entendue (ms) : celle de Spotify moins la latence de l'appareil. */
function clockNow(now = Date.now()) {
  const v = clock.position(now);
  return v == null ? null : Math.max(0, v - deviceLatency());
}

function clockFeed(st) {
  if (!st || st.progressMs == null) return;
  const playing = st.isPlaying !== false;
  clock.feed({
    key: st.key,
    progressMs: st.progressMs,
    isPlaying: playing,
    durationMs: st.durationMs,
    at: st.at,
    // lecteur intégré : position exacte ; ancien relevé sans mesure : aller-retour typique
    rtt: st.source === 'sdk' ? 0 : (st.rtt ?? 300),
  });
  document.body.classList.toggle('is-paused', !playing);
}

function clockReady() {
  return clock.position() != null && S.track && clock.key === S.track.key;
}

/* ------------------------------------------------------------------ */
/* Source : API Spotify                                                */
/* ------------------------------------------------------------------ */

async function pollApi() {
  if (!S.apiConnected) {
    S.api = null;
    return;
  }
  if (S.sdk) return; // la musique joue dans Kashi : le lecteur intégré donne déjà tout, au millième
  if (Date.now() < S.apiNextPoll) return;

  let next = 5000;
  const askedAt = Date.now();
  try {
    const r = await spotify.getCurrentlyPlaying();
    if (S.controlAt > askedAt) {
      // une commande (pause, suivant…) est partie pendant ce relevé : il est déjà périmé
      S.apiNextPoll = Date.now() + 300;
      return;
    }
    S.apiError = null;
    if (r.status === 'ok') {
      S.api = r.state;
      if (r.state.device && deviceKey(r.state.device) !== deviceKey(S.device)) {
        S.device = r.state.device;
        paintTune();
        paintSyncPop();
      }
      if (r.state.isPlaying && r.state.durationMs && r.state.progressMs != null) {
        // Relevés rapprochés juste après un changement de titre ou un saut (l'horloge converge en
        // quelques secondes), puis toutes les 2,5 s ; le titre suivant est repris dès la fin du morceau.
        const remaining = r.state.durationMs - r.state.progressMs;
        const sameTrack = clock.key === r.state.key;
        const settling = !sameTrack || clock.settling;
        next = clamp(remaining + 600, 1000, document.hidden ? 15000 : settling ? 1000 : 2500);
      } else {
        next = document.hidden ? 20000 : 5000;
      }
    } else if (r.status === 'ratelimited') {
      next = r.retryAfter * 1000;
    } else if (r.status === 'disconnected') {
      S.apiConnected = false;
      S.api = null;
    } else {
      S.api = null;
      next = document.hidden ? 20000 : 5000;
    }
  } catch (e) {
    S.apiError = e.message;
    next = 15000;
  }
  S.apiNextPoll = Date.now() + next;
}

function pickState() {
  return S.sdk || S.api;
}

// retour sur l'onglet : on redemande tout de suite où en est Spotify
const pollSoon = () => {
  if (S.apiConnected) S.apiNextPoll = 0;
};
document.addEventListener('visibilitychange', () => document.hidden || pollSoon());
window.addEventListener('focus', pollSoon);

/* ------------------------------------------------------------------ */
/* Réaction aux changements de titre                                   */
/* ------------------------------------------------------------------ */

let lastFedAt = 0;
let clockSourceAt = 0; // dernier échantillon de la source qui pilote l'horloge
function onState(st) {
  if (st && S.track && st.key === S.track.key) {
    // Une seule source pilote l'horloge : alterner entre plusieurs, avec des latences
    // différentes, ferait sautiller la ligne active.
    // le lecteur intégré, exact, prend la main tout de suite ; sinon on attend 5 s avant de changer de source
    if (st.source !== S.track.source && (st.source === 'sdk' || Date.now() - clockSourceAt > 5000)) S.track.source = st.source;
    // on ne réinjecte un relevé qu'une fois (l'API n'est interrogée que toutes les quelques secondes)
    if (st.source === S.track.source && st.at !== lastFedAt) {
      clockFeed(st);
      lastFedAt = st.at;
      clockSourceAt = Date.now();
    }
    if (st.durationMs && !S.track.durationMs) S.track.durationMs = st.durationMs;
    if (st.spotifyLyrics != null) S.track.spotifyLyrics = st.spotifyLyrics;
    if (st.artwork && !S.track.artwork) {
      S.track.artwork = st.artwork;
      renderHeader();
    }
    const was = S.track.isPlaying;
    S.track.isPlaying = st.isPlaying;
    if (was !== st.isPlaying) updateWakeLock();
    updateChips();
  }

  if (!S.following) return;

  if (!st) {
    if (!S.track && !S.song) renderWaiting();
    return;
  }
  if (st.kind === 'ad' && (S.track || S.song)) return;
  if (!S.track || st.key !== S.track.key) loadTrack(st);
}

async function loop() {
  try {
    await pollApi();
    onState(pickState());
  } catch (e) {
    console.warn('[Kashi]', e);
  }
  setTimeout(loop, document.hidden ? 2000 : 1000);
}

/* ------------------------------------------------------------------ */
/* Chargement des paroles                                              */
/* ------------------------------------------------------------------ */

async function getLyrics(url, { fresh = false, id = null } = {}) {
  if (!fresh && lyricsCache.has(url)) return lyricsCache.get(url);
  const lyrics = await fetchLyrics(url, { id, fresh });
  lyricsCache.set(url, lyrics);
  if (lyricsCache.size > CACHE_MAX) lyricsCache.delete(lyricsCache.keys().next().value);
  return lyrics;
}

function resetSong() {
  S.song = null;
  S.details = null;
  S.lyrics = null;
  S.variant = null;
  S.variantLyrics = null;
  S.manual = false;
  S.uncertain = false;
  S.baseTiming = null;
  S.autoSwitched = false;
  S.geniusDown = false;
  clearTimeout(GR.timer);
  clearInterval(GR.tick);
  GR.at = 0;
  S.clip = null;
  loadClips(null);
  SUB.seq++; // un sous-titre en préparation pour l'ancien titre est abandonné
  SUB.byIndex = SUB.timed = null;
}

async function loadTrack(track, { forceSearch = false } = {}) {
  const seq = ++S.loadSeq;
  S.track = { ...track };
  clockSourceAt = Date.now();
  S.candidates = [];
  S.sources = [];
  S.bestSource = null;
  S.userSync = null;
  S.alignQuality = 0;
  S.tweak = { offset: 0, anchors: {}, url: null };
  if (R.active) stopRecording({ save: false, quiet: true });
  clock.reset();
  clockFeed(track);
  lastFedAt = track.at;
  resetSong();
  stopKaraoke();
  renderHeader();
  window.scrollTo({ top: 0 });

  if (track.kind === 'episode') {
    return renderMessage('🎙', 'Podcast en cours', 'Les épisodes de podcast n’ont pas de paroles sur Genius.');
  }
  if (track.kind === 'ad') {
    return renderMessage('⏸', 'Publicité', 'Les paroles reviendront avec le prochain titre.');
  }

  loadTiming(track, seq); // en parallèle de Genius
  loadClips(S.track); // et le clip, sur YouTube
  renderLoading('Recherche sur Genius…');
  try {
    let song = forceSearch ? null : await getMatch(track.key);
    let uncertain = false;
    let manual = !!song?.manual;

    if (!song) {
      const { best, candidates } = await findSong(track);
      if (seq !== S.loadSeq) return;
      S.candidates = candidates;
      if (!best || best.score < 0.35) {
        renderNotFound();
        return;
      }
      song = best;
      uncertain = best.score < 0.6;
      manual = false;
      if (!uncertain) await saveMatch(track.key, song, false);
    }
    await showSong(song, { seq, uncertain, manual });
  } catch (e) {
    if (seq !== S.loadSeq) return;
    await geniusFailed(e, seq);
  }
}

/* ---------- Genius saturé ou injoignable : paroles de secours, puis nouvel essai tout seul ----------
   Les paroles synchronisées (LRCLIB, NetEase) s'affichent tout de suite ; Genius est réinterrogé en
   arrière-plan à intervalles croissants, et ses paroles remplacent celles de secours dès qu'il répond. */
const GR = { seq: -1, tries: 0, timer: 0, at: 0, tick: 0 };
const GR_STEPS = [4000, 10000, 25000, 60000, 120000];
const retriable = (e) => e instanceof GeniusError && (e.kind === 'blocked' || e.kind === 'network' || e.status >= 500);

async function geniusFailed(e, seq) {
  const shown = S.geniusDown || (await fallbackToSynced(e, seq));
  if (seq !== S.loadSeq) return;
  if (retriable(e) && scheduleGeniusRetry(seq, e)) {
    if (!shown) renderBusy();
    else paintGeniusNote();
    return;
  }
  if (!shown) renderError(e);
}

function scheduleGeniusRetry(seq, e) {
  clearTimeout(GR.timer);
  if (GR.seq !== seq) {
    GR.seq = seq;
    GR.tries = 0;
  }
  if (GR.tries >= GR_STEPS.length) return false;
  const wait = Math.max(GR_STEPS[GR.tries++], (e?.retryAfter || 0) * 1000, geniusBusyFor() + 300);
  GR.at = Date.now() + wait;
  GR.timer = setTimeout(() => retryGenius(seq), wait);
  return true;
}

/** Nouvel essai sans tout recharger : l'horloge, les timecodes et la scène continuent. */
async function retryGenius(seq) {
  if (seq !== S.loadSeq || !S.track) return;
  GR.at = 0;
  paintGeniusNote();
  try {
    let song = S.song || (await getMatch(S.track.key));
    let { uncertain, manual } = S;
    if (!song) {
      const { best, candidates } = await findSong(S.track);
      if (seq !== S.loadSeq) return;
      S.candidates = candidates;
      if (!best || best.score < 0.35) {
        if (!S.geniusDown) renderNotFound();
        return;
      }
      song = best;
      uncertain = best.score < 0.6;
      manual = false;
      if (!uncertain) await saveMatch(S.track.key, song, false);
    }
    await getLyrics(song.url, { id: song.id }); // d'abord les paroles : rien ne bouge à l'écran tant qu'elles manquent
    if (seq !== S.loadSeq) return;
    const wasDown = S.geniusDown;
    S.geniusDown = false;
    await showSong(song, { seq, uncertain, manual });
    if (wasDown && seq === S.loadSeq) toast('Paroles Genius récupérées');
  } catch (e) {
    if (seq === S.loadSeq) await geniusFailed(e, seq);
  }
}

/** Message d'attente (sans paroles de secours) avec le compte à rebours du prochain essai. */
function renderBusy() {
  S.mode = 'busy';
  stopKaraoke();
  el.foot.hidden = true;
  updateChips();
  const count = h('span', { class: 'busy-count' });
  setView([
    h(
      'div',
      { class: 'empty error busy' },
      h('h2', {}, 'Genius est saturé'),
      h('p', {}, 'Genius reçoit trop de demandes en ce moment. ', count),
      h(
        'div',
        { class: 'row' },
        h('button', { class: 'btn', type: 'button', onclick: () => retryGeniusNow() }, 'Réessayer maintenant'),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => openPicker() }, 'Recherche manuelle'),
        h('a', { class: 'btn ghost', href: S.song?.url || geniusSearchUrl(), target: '_blank', rel: 'noopener' }, 'Ouvrir Genius'),
      ),
    ),
  ]);
  paintGeniusNote();
}

function retryGeniusNow() {
  clearTimeout(GR.timer);
  retryGenius(S.loadSeq);
}

/** Compte à rebours, dans le message d'attente comme dans la note au-dessus des paroles de secours. */
function geniusRetryText() {
  if (!GR.at) return 'Nouvel essai en cours…';
  const s = Math.max(1, Math.ceil((GR.at - Date.now()) / 1000));
  return `Nouvel essai automatique dans ${s} s.`;
}
function paintGeniusNote() {
  clearInterval(GR.tick);
  const paint = () => {
    const text = geniusRetryText();
    document.querySelectorAll('.busy-count, .genius-retry').forEach((n) => (n.textContent = text));
  };
  paint();
  if (GR.seq === S.loadSeq && (S.mode === 'busy' || S.geniusDown)) GR.tick = setInterval(paint, 1000);
}

async function loadTiming(track, seq) {
  S.lrcPending = !!settings.karaoke;
  const [saved, user] = await Promise.all([
    getSyncTweak(track.key).catch(() => null),
    getUserSync(track.key).catch(() => null),
  ]);
  if (seq !== S.loadSeq) return;
  S.tweak = { offset: 0, anchors: {}, url: null, ...(saved || {}) };
  S.userSync = user;
  if (S.song && S.tweak.url && S.tweak.url !== S.song.url) S.tweak.anchors = {};
  if (!settings.karaoke) {
    S.lrcPending = false;
    onTimingSourcesChanged();
    return;
  }
  updateChips();
  const cacheKey = `${track.key}|${settings.srcLrclib !== false}|${settings.srcNetease !== false}`;
  let sources = timingCache.get(cacheKey);
  if (!sources) {
    sources = await findTimingCandidates(track, settings).catch(() => []);
    timingCache.set(cacheKey, sources);
    if (timingCache.size > CACHE_MAX) timingCache.delete(timingCache.keys().next().value);
  }
  if (seq !== S.loadSeq) return;
  S.lrcPending = false;
  S.sources = sources;
  onTimingSourcesChanged();
}

async function showSong(song, { seq = ++S.loadSeq, uncertain = false, manual = false, fresh = false } = {}) {
  S.song = song;
  S.uncertain = uncertain;
  S.manual = manual;
  S.details = null;
  S.variant = null;
  S.variantLyrics = null;
  S.autoSwitched = false;
  renderHeader();
  renderLoading('Chargement des paroles…');

  const lyrics = await getLyrics(song.url, { fresh, id: song.id });
  if (seq !== S.loadSeq) return;
  S.lyrics = lyrics;
  // les ancres posées à la main ne valent que pour la page Genius où elles ont été posées
  if (S.tweak.url && S.tweak.url !== song.url) S.tweak.anchors = {};
  computeBaseTiming();
  maybeAutoSwitchToLrc();
  renderLyrics();
  prepareSubtitles();

  fetchSongDetails(song.id)
    .then((details) => {
      if (seq !== S.loadSeq || !details) return;
      S.details = details;
      renderHeader();
      renderTabs();
      prepareSubtitles();
      onDetails();
      if (settings.preferFrench && details.language !== 'fr' && !S.variant) {
        const fr = details.translations.find((t) => t.language === 'fr');
        if (fr) selectVariant(fr);
      }
    })
    .catch((e) => {
      // Genius saturé : la fiche (traductions, clip) est redemandée une fois qu'il a soufflé
      if (e?.busy && seq === S.loadSeq) {
        setTimeout(() => {
          if (seq === S.loadSeq && !S.details) fetchSongDetails(song.id).then((d) => {
            if (seq !== S.loadSeq || !d) return;
            S.details = d;
            renderHeader();
            renderTabs();
            prepareSubtitles();
            onDetails();
          }).catch(() => {});
        }, geniusBusyFor() + 1500);
      }
    });
}

async function selectVariant(t) {
  if (!t) {
    S.variant = null;
    S.variantLyrics = null;
    renderLyrics();
    prepareSubtitles();
    return;
  }
  if (t.kind === 'lrc') {
    S.variant = LRC_VARIANT;
    S.variantLyrics = lrcLyrics();
    renderLyrics();
    prepareSubtitles();
    return;
  }
  const seq = S.loadSeq;
  S.variant = t;
  S.variantLyrics = null;
  renderLyrics();
    prepareSubtitles();
  try {
    const lyrics = await getLyrics(t.url, { id: t.id });
    if (seq !== S.loadSeq || S.variant !== t) return;
    S.variantLyrics = lyrics;
  } catch (e) {
    if (seq !== S.loadSeq || S.variant !== t) return;
    S.variantLyrics = { status: 'error', blocks: [], message: errMsg(e) };
  }
  renderLyrics();
    prepareSubtitles();
}

async function retry() {
  clearTimeout(GR.timer);
  if (S.song) {
    const seq = ++S.loadSeq;
    if (S.track) loadTiming(S.track, seq);
    try {
      await showSong(S.song, { seq, uncertain: S.uncertain, manual: S.manual, fresh: true });
    } catch (e) {
      if (seq === S.loadSeq) await geniusFailed(e, seq);
    }
  } else if (S.track) {
    loadTrack(S.track, { forceSearch: true });
  }
}

/* ------------------------------------------------------------------ */
/* Minutage                                                            */
/* ------------------------------------------------------------------ */

/** Texte minuté de la meilleure source (onglet « ♪ Synchronisée »). */
function lrcLyrics() {
  const src = S.bestSource || S.sources[0];
  const lines = (src?.lines || []).filter((l) => normalize(l.text));
  return {
    status: lines.length ? 'ok' : 'empty',
    blocks: lines.map((l) => ({ type: 'line', text: l.text })),
    times: lines.map((l) => l.t),
    marks: lines.map((l) => wordMarks(l)),
    source: src?.source || null,
    wordLevel: !!src?.wordLevel,
  };
}

function trackDuration() {
  return S.track?.durationMs || clock.dur || null;
}

function userSyncFits(texts) {
  const u = S.userSync;
  return !!(u && Array.isArray(u.times) && u.times.length === texts.length && (!u.url || !S.song || u.url === S.song.url));
}

function computeBaseTiming() {
  S.baseTiming = null;
  S.alignQuality = 0;
  S.bestSource = S.sources[0] || null;
  if (!S.track || S.lyrics?.status !== 'ok') return;
  const texts = lineTexts(S.lyrics);
  if (!texts.length) return;
  const dur = trackDuration();

  // 1) la synchro que tu as enregistrée toi-même passe avant tout
  if (userSyncFits(texts)) {
    S.baseTiming = { mode: 'user', times: S.userSync.times.slice(), marks: null, source: 'user', wordLevel: false };
    return;
  }

  // 2) vraies sources de timecodes : on garde celle qui colle le mieux au texte Genius
  let best = null;
  for (const cand of S.sources) {
    const r = syncFromLrc(texts, cand.lines, dur);
    if (!r) continue;
    const score = r.quality + (cand.wordLevel ? 0.05 : 0);
    if (!best || score > best.score) best = { ...r, score, cand };
  }
  if (best) {
    S.alignQuality = best.quality;
    S.bestSource = best.cand;
    if (best.quality >= 0.5) {
      S.baseTiming = {
        mode: 'synced',
        times: best.times,
        marks: best.marks,
        source: best.cand.source,
        wordLevel: !!best.cand.wordLevel && best.marks.some(Boolean),
      };
      return;
    }
  }

  // 3) sinon : synchro estimée seulement si l'utilisateur l'a activée
  if (S.lrcPending) return;
  if (settings.estimatedSync && dur) {
    const times = estimateTimes(texts, dur, S.tweak.anchors || {});
    if (times) S.baseTiming = { mode: 'estimated', times, marks: null, source: null, wordLevel: false };
  }
}

function maybeAutoSwitchToLrc() {
  // Le texte Genius ne colle pas assez au minutage : on affiche la version synchronisée
  if (!settings.karaoke || S.autoSwitched || S.variant || !S.sources.length || S.lyrics?.status !== 'ok') return;
  if (S.baseTiming?.mode === 'user' || S.alignQuality >= 0.5) return;
  S.autoSwitched = true;
  S.variant = LRC_VARIANT;
  S.variantLyrics = lrcLyrics();
  toast('Version synchronisée affichée. Le texte Genius reste dans l’onglet Original.');
}

function onTimingSourcesChanged() {
  if (!S.lyrics) {
    updateChips();
    return;
  }
  computeBaseTiming();
  maybeAutoSwitchToLrc();
  if (S.mode === 'lyrics') renderLyrics({ keepScroll: true });
  prepareSubtitles(); // les romaji de NetEase arrivent avec les timecodes
}

function timingFor(lyr, kind) {
  if (!settings.karaoke || !lyr || lyr.status !== 'ok') return null;
  const texts = lineTexts(lyr);
  if (!texts.length) return null;
  const dur = trackDuration();
  const offset = S.tweak.offset || 0;
  if (kind === 'lrc') {
    return {
      mode: 'lrc',
      source: lyr.source,
      wordLevel: lyr.wordLevel,
      timeline: buildTimeline(texts, lyr.times, dur, offset, lyr.marks),
    };
  }
  const base = S.baseTiming;
  if (!base || texts.length !== base.times.length) return null; // traduction de structure différente
  return {
    mode: base.mode,
    source: base.source,
    wordLevel: kind === 'original' && base.wordLevel,
    // les repères mot à mot ne valent que pour le texte d'origine
    timeline: buildTimeline(texts, base.times, dur, base.mode === 'estimated' ? 0 : offset, kind === 'original' ? base.marks : null),
  };
}

async function persistTweak() {
  if (!S.track) return;
  const t = { offset: S.tweak.offset || 0, anchors: S.tweak.anchors || {}, url: S.song?.url || null };
  const empty = !t.offset && !Object.keys(t.anchors).length;
  await saveSyncTweak(S.track.key, empty ? null : t);
}

function nudgeOffset(delta) {
  if (!['synced', 'lrc', 'user'].includes(K.mode)) {
    toast(K.mode === 'estimated' ? 'Synchro estimée : clique plutôt sur la ligne chantée' : 'Pas de minutage pour ce titre');
    return;
  }
  S.tweak.offset = clamp((S.tweak.offset || 0) + delta, -10000, 10000);
  persistTweak();
  rebuildTimelines();
  paintSyncPop();
  paintTune();
  toast(`Décalage ${fmtSec(S.tweak.offset)}`);
}

function anchorLine(index) {
  const now = clockNow();
  if (now == null) return;
  S.tweak.anchors = { ...(S.tweak.anchors || {}), [index]: Math.round(now) };
  S.tweak.url = S.song?.url || null;
  persistTweak();
  computeBaseTiming();
  renderLyrics({ keepScroll: true });
  const n = Object.keys(S.tweak.anchors).length;
  toast(n === 1 ? 'Calé sur cette ligne. Recommence plus loin pour affiner.' : `Synchro calée sur ${n} lignes`);
}

/* ------------------------------------------------------------------ */
/* Synchroniser moi-même : Espace au début de chaque ligne              */
/* ------------------------------------------------------------------ */

const R = { active: false, idx: 0, times: [], els: [] };

function canRecord() {
  return !!(S.track && S.song && S.lyrics?.status === 'ok' && lineTexts(S.lyrics).length);
}

function startRecording() {
  el.syncPop.hidden = true;
  if (!canRecord()) {
    toast('Il faut un titre Spotify en cours et ses paroles Genius');
    return;
  }
  if (!clockReady()) {
    toast('Lance la lecture sur Spotify d’abord');
    return;
  }
  const n = lineTexts(S.lyrics).length;
  R.active = true;
  R.idx = 0;
  R.times = new Array(n).fill(null);
  S.variant = null;
  S.variantLyrics = null;
  document.body.classList.add('recording');
  renderLyrics();
  el.recBar.hidden = false;
  paintRecording();
  toast('Remets le titre au début, puis appuie sur Espace quand chaque ligne commence.');
}

function paintRecording() {
  const n = R.times.length;
  R.els.forEach((line, i) => {
    line.classList.toggle('rec-done', R.times[i] != null);
    line.classList.toggle('rec-next', i === R.idx);
    // le temps tapé s'inscrit dans la marge, au crayon rouge
    if (R.times[i] != null) line.dataset.tc = fmtTc(R.times[i]);
    else delete line.dataset.tc;
  });
  el.recCount.textContent = `${Math.min(R.idx + 1, n)} / ${n}`;
  el.recUndo.disabled = R.idx === 0;
}

function recTap() {
  if (!R.active) return;
  const now = clockNow();
  if (now == null) return;
  R.times[R.idx] = Math.round(now);
  // une ligne tapée avant la précédente (retour en arrière dans le titre) : on efface la suite
  for (let i = R.idx + 1; i < R.times.length; i++) if (R.times[i] != null && R.times[i] < R.times[R.idx]) R.times[i] = null;
  R.idx++;
  if (R.idx >= R.times.length) {
    stopRecording({ save: true });
    return;
  }
  paintRecording();
}

function recUndo() {
  if (!R.active || R.idx === 0) return;
  R.idx--;
  R.times[R.idx] = null;
  paintRecording();
}

function recJump(i) {
  // clic sur une ligne pendant l'enregistrement : reprendre à partir d'elle
  R.idx = clamp(i, 0, R.times.length - 1);
  paintRecording();
}

async function stopRecording({ save = true, quiet = false } = {}) {
  if (!R.active) return;
  R.active = false;
  document.body.classList.remove('recording');
  el.recBar.hidden = true;
  const tapped = R.times.filter((t) => t != null).length;
  if (save && tapped >= Math.max(3, R.times.length * 0.5)) {
    const times = fillGaps(R.times.slice(), trackDuration());
    S.userSync = { url: S.song?.url || null, times };
    S.tweak.offset = 0;
    await Promise.all([saveUserSync(S.track.key, S.userSync), persistTweak()]);
    toast(`Synchro enregistrée sur ${tapped} lignes. Elle servira à chaque écoute.`);
  } else if (!quiet) {
    toast(save ? 'Pas assez de lignes tapées : synchro non enregistrée' : 'Enregistrement annulé');
  }
  R.els = [];
  computeBaseTiming();
  if (S.mode === 'lyrics') renderLyrics({ keepScroll: true });
}

async function deleteUserSync() {
  if (!S.track) return;
  S.userSync = null;
  await saveUserSync(S.track.key, null);
  computeBaseTiming();
  maybeAutoSwitchToLrc();
  if (S.mode === 'lyrics') renderLyrics({ keepScroll: true });
  toast('Ta synchro a été supprimée');
}

/* ------------------------------------------------------------------ */
/* Karaoké : animation de la ligne chantée                              */
/* ------------------------------------------------------------------ */

const K = {
  cols: [],        // [{ lineEls, interEls, timeline }]
  mode: null,      // 'synced' | 'lrc' | 'estimated' | null
  cur: -2,
  boundary: -2,
  inter: -2,
  target: null,    // élément à garder au centre
};

let userScrollUntil = 0;

function stopKaraoke() {
  K.cols = [];
  K.mode = null;
  K.cur = K.boundary = K.inter = -2;
  K.word = null;
  K.target = null;
  el.resume.hidden = true;
}

function registerKaraoke(cols, mode, meta = {}) {
  stopKaraoke();
  K.cols = cols.filter((c) => c && c.timeline);
  K.mode = K.cols.length ? mode : null;
  K.source = K.cols.length ? meta.source || null : null;
  K.wordLevel = !!(K.cols.length && meta.wordLevel);
}

function rebuildTimelines() {
  // Décalage modifié : on recalcule les débuts sans reconstruire le DOM
  if (S.mode === 'lyrics') renderLyrics({ keepScroll: true });
}

function applyClasses(cur, boundary, inter) {
  for (const c of K.cols) {
    const n = c.lineEls.length;
    for (let i = 0; i < n; i++) {
      const line = c.lineEls[i];
      line.classList.toggle('active', i === cur);
      line.classList.toggle('past', i < boundary && i !== cur);
      line.classList.toggle('next', cur >= 0 ? i === cur + 1 : i === boundary);
      if (i !== cur) line.style.removeProperty('--p');
    }
    c.interEls.forEach((ie, k) => ie.classList.toggle('active', k === inter));
  }
  const primary = K.cols[0];
  K.target =
    (cur >= 0 && primary.lineEls[cur]) ||
    (inter >= 0 && primary.interEls[inter]) ||
    (boundary >= 0 && primary.lineEls[Math.min(boundary, primary.lineEls.length - 1)]) ||
    primary.lineEls[0] ||
    null;
}

function karaokeTick(nowMs) {
  const tl = K.cols[0].timeline;
  const tick = (cur, inter, t) => ({ cur, inter, t });
  // mot à mot : les temps sont déjà précis, on anticipe à peine
  const t = nowMs + (K.wordLevel ? 60 : LEAD_MS);
  const inter = tl.interludes.findIndex((x) => t >= x.start && t < x.end);
  let cur;
  let boundary;
  if (inter >= 0) {
    cur = -1;
    boundary = tl.interludes[inter].before;
  } else {
    cur = lineAt(tl.starts, t);
    boundary = cur;
  }
  if (cur !== K.cur || boundary !== K.boundary || inter !== K.inter) {
    applyClasses(cur, boundary, inter);
    // le fond réagit : une onde part de la ligne qui commence (ou de l'interlude)
    if (cur >= 0 && cur !== K.cur) emitRipple(K.cols[0].lineEls[cur], 1);
    else if (inter >= 0 && inter !== K.inter) emitRipple(K.cols[0].interEls[inter], 0.5);
    K.cur = cur;
    K.boundary = boundary;
    K.inter = inter;
  }
  // minutage mot à mot : une petite pulsation du fond à chaque mot
  if (backdrop && settings.bgAnimations && cur >= 0) {
    const marks = K.cols[0].timeline.marks?.[cur];
    if (marks) {
      let n = 0;
      for (let k = 0; k < marks.length - 1; k++) if (marks[k + 1][1] > marks[k][1] && marks[k][0] <= t) n++;
      const key = cur * 1000 + n;
      if (key !== K.word) {
        if (n > 0 && Math.floor((K.word ?? -1) / 1000) === cur) backdrop.pulse(0.6);
        K.word = key;
      }
    }
  }
  // remplissage progressif de la ligne chantée
  for (const c of K.cols) {
    if (cur >= 0 && c.lineEls[cur]) {
      const marks = c.timeline.marks?.[cur];
      const p = marks
        ? progressAt(marks, t) // suit exactement les mots chantés
        : clamp((t - c.timeline.starts[cur]) / (c.timeline.durs[cur] || 1), 0, 1);
      c.lineEls[cur].style.setProperty('--p', p.toFixed(4));
    }
  }
  if (inter >= 0) {
    const x = tl.interludes[inter];
    const ie = K.cols[0].interEls[inter];
    if (ie) {
      const p = clamp((t - x.start) / (x.end - x.start), 0, 1);
      ie.style.setProperty('--p', p.toFixed(4));
      ie.querySelectorAll('i').forEach((dot, k) => dot.classList.toggle('on', p >= [0.2, 0.5, 0.8][k]));
    }
  }
  return tick(cur, inter, t);
}

function followTick(target = K.target, force = false) {
  const paused = Date.now() < userScrollUntil;
  el.resume.hidden = !paused || !target;
  if ((!settings.follow && !force) || paused || !target) return;
  const rect = target.getBoundingClientRect();
  // Fenêtre large : la pochette est sur le côté, rien ne recouvre le haut.
  // Fenêtre étroite : repère fixe (hauteur du bandeau déplié), compacter le bandeau ne déplace pas la cible.
  const side = SIDE_LAYOUT.matches;
  const topH = side ? 0 : fullTopH || el.top.offsetHeight;
  const anchorY = topH + (window.innerHeight - topH) * (side ? 0.36 : 0.38);
  const delta = rect.top + rect.height / 2 - anchorY;
  // zone morte de 3 px et pas entiers : pas d'oscillation d'un pixel à l'autre
  // (écrans à 125 %/150 % où la position de défilement est fractionnaire)
  if (Math.abs(delta) < 3) return;
  const max = document.documentElement.scrollHeight - window.innerHeight;
  const y = Math.round(window.scrollY);
  if ((delta < 0 && y <= 0) || (delta > 0 && y >= max)) return; // déjà en butée
  let step = Math.abs(delta) > window.innerHeight ? delta : delta * 0.12;
  step = step > 0 ? Math.max(1, Math.round(step)) : Math.min(-1, Math.round(step));
  window.scrollTo(0, clamp(y + step, 0, max));
}

function proportionalScroll(now) {
  // Sans minutage : on avance au rythme de la chanson (approximatif)
  const dur = trackDuration();
  if (!settings.follow || S.mode !== 'lyrics' || now == null || !dur || Date.now() < userScrollUntil) return;
  const ratio = clamp((now / dur - 0.05) / 0.88, 0, 1);
  const max = document.documentElement.scrollHeight - window.innerHeight;
  if (max <= 0) return;
  const y = Math.round(window.scrollY);
  const delta = ratio * max - y;
  if (Math.abs(delta) < 3) return;
  const step = delta > 0 ? Math.max(1, Math.round(delta * 0.05)) : Math.min(-1, Math.round(delta * 0.05));
  window.scrollTo(0, clamp(y + step, 0, max));
}

function frame() {
  requestAnimationFrame(frame);
  const now = clockReady() ? clockNow() : null;
  const dur = trackDuration();
  el.progress.style.width = now != null && dur ? `${((now / dur) * 100).toFixed(2)}%` : '0%';
  paintTimes(now, dur);
  updateView();
  if (R.active) {
    followTick(R.els[R.idx], true); // garde la prochaine ligne à taper au centre
  } else if (K.cols.length && now != null) {
    const k = karaokeTick(now);
    sceneTick = k;
    if (sceneOn) {
      sceneCaptions(k); // d'abord : la place des sous-titres est réservée avant de placer les mots
      stage.lyrics(K.cols[0], k.cur, k.inter, k.t);
    } else followTick();
  } else if (sceneOn) {
    sceneTick = null;
    sceneCaptions(null);
    stage.lyrics(null, -1, -1, 0);
  } else {
    proportionalScroll(now);
  }
  if (sceneOn) paintScene(now, dur);
  clipTick(now);
}

let shownTimes = '';
function paintTimes(now, dur) {
  const key = now != null && dur ? `${Math.floor(now / 1000)}|${Math.floor(dur / 1000)}` : '';
  if (key === shownTimes) return;
  shownTimes = key;
  el.tNow.textContent = key ? fmtTc(now) : '';
  el.tDur.textContent = key ? fmtTc(dur) : '';
}

const pauseFollow = () => {
  userScrollUntil = Date.now() + 6000;
};
window.addEventListener('wheel', pauseFollow, { passive: true });
window.addEventListener('touchmove', pauseFollow, { passive: true });
window.addEventListener('keydown', (e) => {
  if (R.active && (e.key === ' ' || e.key === 'Backspace')) return; // touches d'enregistrement
  if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key)) pauseFollow();
});

/* ------------------------------------------------------------------ */
/* Rendu                                                               */
/* ------------------------------------------------------------------ */

function setView(nodes, { animate = true } = {}) {
  if (S.mode !== 'waiting') document.body.classList.remove('is-setup');
  el.view.replaceChildren(...nodes);
  if (!animate) return;
  el.view.style.animation = 'none';
  void el.view.offsetWidth;
  el.view.style.animation = '';
}

let lastArt = null;
let colorSeq = 0;
function setArt(src) {
  if (src === lastArt) return;
  const changed = lastArt !== null && !!src;
  lastArt = src;
  paintCoverColor(src);
  if (changed) {
    // changement de titre : la pochette et le titre arrivent en douceur
    replay(el.cover.parentElement, 'swap');
    replay(el.title.parentElement, 'swap');
  }
  if (!src) {
    el.cover.hidden = true;
    el.cover.removeAttribute('src');
    return;
  }
  el.cover.onload = () => (el.cover.hidden = false);
  el.cover.onerror = () => (el.cover.hidden = true);
  el.cover.src = src;
}

/** Toute la page prend la couleur de la pochette du titre en cours, et le fond animé ses formes. */
async function paintCoverColor(src) {
  const seq = ++colorSeq;
  const analyzed = src ? await analyzeImage(src) : neutralScene();
  const scene = settings.coverColor !== false ? analyzed : neutralScene();
  if (seq !== colorSeq) return; // un autre titre est arrivé entre-temps
  applyBackground(scene.bg);
  rememberColor(scene.bg, scene.palette);
  backdrop?.setScene(scene);
  // vue Scène : la pochette nette (bords flous = sa petite texture), liseré et texte à ses couleurs
  stage.setArt(src, analyzed);
  const pal = analyzed.palette?.length ? analyzed.palette : [analyzed.bg];
  coverColors = { edge: [vivid(pal[0]), vivid(pal[1] || pal[0], 0.76)], tint: vivid(pal[0], 0.86), hl: karaokeColor(pal[0]) };
  // le clip à l'écran garde ses couleurs ; sinon, celles de la pochette
  if (!document.body.classList.contains('clip-active')) applyThemeColors();
}

function renderHeader() {
  const t = S.track;
  const s = S.song;
  const d = S.details;
  const title = t?.title || s?.shortTitle || s?.title || 'En attente de Spotify…';
  const artist = t?.artist || s?.artist || '';
  el.title.textContent = title;
  el.title.title = title;
  el.artist.textContent = artist;

  // « Album, date. Page Genius : titre de artiste. » — des phrases, pas une chaîne de puces
  let sub = [t?.album || d?.album, d?.releaseDate].filter(Boolean).join(', ');
  if (t && s) {
    const sameTitle = normalize(cleanTitle(s.shortTitle || s.title)) === normalize(cleanTitle(t.title));
    if (!sameTitle || S.uncertain) sub += `${sub ? '. ' : ''}Page Genius : ${s.title}, ${s.artist}`;
  }
  el.sub.textContent = sub;

  setArt(t?.artwork || d?.art || s?.artLarge || s?.art || null);
  document.title = t || s ? `${title}${artist ? `, ${artist}` : ''} (Kashi)` : 'Kashi';
  el.btnGenius.href = S.variant?.url || s?.url || geniusSearchUrl();
  updateChips();
}

function updateChips() {
  const t = S.track;

  // statut en phrases courtes sous l'artiste
  const missing = t?.kind === 'track' && t.spotifyLyrics === false;
  el.spotify.hidden = !missing;
  el.spotify.textContent = 'Spotify n’a pas les paroles de ce titre.';

  el.state.hidden = !(t && t.isPlaying === false);
  el.uncertain.hidden = !(S.mode === 'lyrics' && S.uncertain);

  // état de la synchro (bouton : ouvre le panneau de synchro)
  const lyricsShown = S.mode === 'lyrics';
  el.sync.hidden = !lyricsShown && !(S.lrcPending && S.track);
  let label = 'Animation désactivée';
  let state = 'off';
  let tip = 'Activer l’animation de la ligne chantée';
  const srcName = SOURCE_NAMES[K.source] || '';
  if (R.active) [label, state, tip] = ['Enregistrement de ta synchro', 'rec', 'Espace quand chaque ligne commence'];
  else if (settings.karaoke) {
    if (K.mode === 'user') [label, state, tip] = ['Synchro : la tienne', 'on', 'Synchro que tu as enregistrée pour ce titre'];
    else if (K.mode === 'synced' || K.mode === 'lrc') {
      label = `${K.wordLevel ? 'Synchro mot à mot' : 'Synchro ligne par ligne'}, ${srcName}`;
      state = 'on';
      tip = K.mode === 'lrc' ? `Texte et timecodes de ${srcName}` : `Timecodes ${srcName} alignés sur le texte Genius`;
    } else if (K.mode === 'estimated') [label, state, tip] = ['Synchro estimée', 'pending', 'Clique sur la ligne chantée pour caler l’animation'];
    else if (S.lrcPending) [label, state, tip] = ['Recherche des timecodes…', 'pending', 'LRCLIB et NetEase'];
    else [label, state, tip] = ['Pas de timecodes pour ce titre', 'none', 'Aucune source n’a ce titre. Tu peux le synchroniser toi-même.'];
  }
  el.sync.textContent = label;
  el.sync.dataset.state = state;
  el.sync.title = tip;

  el.btnFollow.setAttribute('aria-pressed', String(S.following));
  el.btnFollow.querySelector('span').textContent = S.following ? 'Suivre Spotify' : 'Épinglé';
  el.btnScroll.setAttribute('aria-pressed', String(!!settings.follow));
  el.btnSplit.setAttribute('aria-pressed', String(!!settings.split));
}

function renderWaiting() {
  const sig = `${!!S.clientId}|${S.apiConnected}|${S.apiError || ''}|${S.loginError || ''}`;
  if (S.mode === 'waiting' && S.waitSig === sig && el.view.childElementCount) return;
  S.mode = 'waiting';
  S.waitSig = sig;
  document.body.classList.toggle('is-setup', !S.apiConnected);
  stopKaraoke();
  el.foot.hidden = true;
  el.tabs.hidden = true;
  el.btnSplit.hidden = true;
  renderHeader();

  const actions = (...first) =>
    h(
      'div',
      { class: 'row' },
      ...first,
      h('button', { class: 'btn ghost', type: 'button', onclick: () => openPicker('') }, 'Chercher un titre'),
      h('a', { class: 'btn ghost', href: 'reglages.html' }, 'Réglages'),
    );
  const loginError = S.loginError ? h('p', { class: 'form-msg err', role: 'alert' }, S.loginError) : null;

  if (S.apiConnected) {
    el.artist.textContent = 'Lance un titre pour afficher ses paroles';
    setView([
      h(
        'div',
        { class: 'empty' },
        h('h2', {}, 'Rien en lecture pour l’instant'),
        h('p', {}, 'Lance un titre sur Spotify, sur ton ordi, ton téléphone ou le lecteur web : ses paroles s’afficheront ici, au rythme de la musique.'),
        h(
          'ul',
          { class: 'checks' },
          h('li', { class: S.apiError ? '' : 'ok' }, h('b', {}, 'Spotify. '), S.apiError ? `Compte connecté, mais : ${S.apiError}` : 'Compte connecté, en attente de lecture.'),
        ),
        actions(),
      ),
    ]);
    return;
  }

  el.title.textContent = 'Kashi';
  el.artist.textContent = 'Les paroles de ta musique, en rythme';
  const connectBtn = h('button', { class: 'btn', type: 'button', onclick: () => startLogin() }, 'Connecter Spotify');

  if (S.clientId) {
    setView([
      h(
        'div',
        { class: 'empty' },
        h('h2', {}, 'Connecte ton Spotify'),
        h('p', {}, 'Kashi suit le titre en cours sur ton compte Spotify, sur tous tes appareils, et affiche ses paroles Genius synchronisées avec la musique.'),
        loginError,
        actions(connectBtn),
      ),
    ]);
    return;
  }

  // première visite : il faut une app Spotify (gratuite) pour lire le titre en cours
  const redirect = spotify.getRedirectUri();
  const input = h('input', { id: 'setupClientId', type: 'text', placeholder: 'Client ID, 32 caractères', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Client ID Spotify' });
  const msg = h('p', { class: 'form-msg', role: 'status' });
  const save = async () => {
    const id = input.value.trim();
    if (!/^[0-9a-f]{32}$/i.test(id)) {
      msg.className = 'form-msg err';
      msg.textContent = 'Ce n’est pas un Client ID : 32 caractères, chiffres et lettres de a à f.';
      input.focus();
      return;
    }
    await spotify.setClientId(id);
    S.clientId = id;
    startLogin();
  };
  input.addEventListener('keydown', (e) => e.key === 'Enter' && save());
  const copyBtn = h('button', { class: 'btn ghost small', type: 'button' }, 'Copier');
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(redirect);
      copyBtn.textContent = 'Copié';
    } catch {
      copyBtn.textContent = 'Sélectionne et copie';
    }
  });
  setView([
    h(
      'div',
      { class: 'empty setup' },
      h('h2', {}, 'Connecte ton Spotify'),
      h('p', {}, 'Kashi suit le titre en cours sur ton compte Spotify et affiche ses paroles Genius synchronisées. Il faut une fois pour toutes une app Spotify gratuite :'),
      h(
        'ol',
        { class: 'steps' },
        h(
          'li',
          {},
          'Ouvre le ',
          h('a', { href: 'https://developer.spotify.com/dashboard', target: '_blank', rel: 'noopener' }, 'tableau de bord développeur Spotify'),
          ' et clique sur ',
          h('b', {}, 'Create app'),
          '. Nom et description libres, coche ',
          h('b', {}, 'Web API'),
          '.',
        ),
        h('li', {}, 'Dans ', h('b', {}, 'Redirect URIs'), ', colle exactement cette adresse :', h('div', { class: 'copy' }, h('code', {}, redirect), copyBtn)),
        h(
          'li',
          {},
          'Enregistre, puis colle le ',
          h('b', {}, 'Client ID'),
          ' de l’app ici :',
          h('div', { class: 'copy' }, input, h('button', { id: 'setupConnect', class: 'btn small', type: 'button', onclick: save }, 'Connecter Spotify')),
          msg,
        ),
      ),
      h('p', { class: 'fine' }, 'Spotify exige que le propriétaire de l’app ait Spotify Premium. Pour un autre compte que le tien, ajoute-le dans « Users and access » de l’app.'),
      loginError,
      actions(),
    ),
  ]);
}

async function startLogin() {
  S.loginError = null;
  try {
    await spotify.connect(); // la page part vers Spotify
  } catch (e) {
    S.loginError = e.message;
    S.waitSig = '';
    renderWaiting();
  }
}

function renderLoading(label) {
  S.mode = 'loading';
  stopKaraoke();
  el.foot.hidden = true;
  updateChips();
  const widths = [72, 58, 81, 44, 0, 66, 77, 52, 69];
  setView([
    h(
      'div',
      { class: 'skeleton', 'aria-busy': 'true' },
      h('div', { class: 'label' }, label),
      widths.map((w) => (w ? h('i', { style: `width:${w}%` }) : h('div', { style: 'height:10px' }))),
    ),
  ]);
}

function renderMessage(glyph, title, text) {
  S.mode = 'message';
  stopKaraoke();
  el.foot.hidden = true;
  el.tabs.hidden = true;
  el.btnSplit.hidden = true;
  updateChips();
  setView([h('div', { class: 'empty' }, h('h2', {}, title), h('p', {}, text))]);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Genius injoignable (pas « introuvable ») : si LRCLIB ou NetEase ont le texte de ce titre,
 * on l'affiche avec sa synchro plutôt qu'une page d'erreur.
 */
async function fallbackToSynced(e, seq) {
  if (!(e instanceof GeniusError) || e.kind === 'notfound' || !S.track || !settings.karaoke) return false;
  const t0 = Date.now();
  while (S.lrcPending && seq === S.loadSeq && Date.now() - t0 < 15000) await sleep(150);
  if (seq !== S.loadSeq || !S.sources.length) return false;
  const lrc = lrcLyrics();
  if (lrc.status !== 'ok') return false;
  S.geniusDown = true;
  S.lyrics = { status: 'ok', blocks: lrc.blocks };
  S.variant = LRC_VARIANT;
  S.variantLyrics = lrc;
  S.autoSwitched = true;
  computeBaseTiming();
  renderHeader();
  renderLyrics();
  prepareSubtitles();
  if (settings.view === 'scene') toast(`Genius ne répond pas : paroles de ${SOURCE_NAMES[lrc.source] || 'secours'} en attendant`);
  return true;
}

function renderError(e) {
  S.mode = 'error';
  stopKaraoke();
  el.foot.hidden = true;
  updateChips();
  setView([
    h(
      'div',
      { class: 'empty error' },
      h('h2', {}, 'Impossible de charger les paroles'),
      h('p', {}, errMsg(e)),
      h(
        'div',
        { class: 'row' },
        h('button', { class: 'btn', type: 'button', onclick: retry }, 'Réessayer'),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => openPicker() }, 'Recherche manuelle'),
        h('a', { class: 'btn ghost', href: S.song?.url || geniusSearchUrl(), target: '_blank', rel: 'noopener' }, 'Ouvrir Genius'),
      ),
    ),
  ]);
}

function candidateList(list, { showScore = true } = {}) {
  if (!list.length) return h('ul', { class: 'cand-list' }, h('li', { class: 'muted' }, 'Aucun résultat.'));
  return h(
    'ul',
    { class: 'cand-list' },
    list.map((song) =>
      h(
        'li',
        {},
        h(
          'button',
          {
            class: `cand${S.song?.id === song.id ? ' current' : ''}`,
            type: 'button',
            title: song.url,
            onclick: () => pick(song),
          },
          song.art ? h('img', { src: song.art, alt: '', loading: 'lazy' }) : h('span', { class: 'ph' }),
          h('span', { class: 'txt' }, h('span', { class: 't' }, song.title), h('span', { class: 'a' }, song.artist)),
          showScore && typeof song.score === 'number'
            ? h('span', { class: `score${song.score >= 0.6 ? ' good' : ''}` }, `${Math.round(song.score * 100)}%`)
            : h('span'),
        ),
      ),
    ),
  );
}

function renderNotFound() {
  S.mode = 'notfound';
  stopKaraoke();
  el.foot.hidden = true;
  updateChips();
  const has = S.candidates.length > 0;
  setView([
    h(
      'div',
      { class: 'empty' },
      h('h2', {}, 'Pas trouvé sur Genius'),
      h(
        'p',
        {},
        has
          ? 'Aucun résultat ne correspond avec certitude. Choisis le bon titre ci-dessous ou lance une recherche manuelle.'
          : 'Genius ne semble pas avoir ce titre. Essaie une recherche manuelle (titre original, sans « feat. » ni « remix »).',
      ),
      has ? h('div', { class: 'inline-cands' }, candidateList(S.candidates.slice(0, 5))) : null,
      h(
        'div',
        { class: 'row' },
        h('button', { class: 'btn', type: 'button', onclick: () => openPicker() }, 'Recherche manuelle'),
        h('a', { class: 'btn ghost', href: geniusSearchUrl(), target: '_blank', rel: 'noopener' }, 'Chercher sur genius.com'),
      ),
    ),
  ]);
}

function statusBlock(lyr) {
  const map = {
    instrumental: 'Genius indique un titre instrumental : il n’y a pas de paroles.',
    unreleased: 'Genius n’a pas encore les paroles de ce titre.',
    empty: 'Aucune parole trouvée sur cette page.',
    error: lyr?.message || 'Erreur de chargement.',
  };
  return h('p', { class: 'lyrics-note' }, map[lyr?.status] || map.empty);
}

const fmtTc = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** Construit une colonne de paroles ; avec un minutage, prépare l'animation de la ligne chantée. */
function lyricsColumn(lyr, label, timing = null, { showTc = true } = {}) {
  const col = h('div', { class: 'lyrics' });
  const info = { col, lineEls: [], interEls: [], timeline: timing?.timeline || null };
  // timecodes en marge : seulement avec de vrais temps (pas en synchro estimée)
  const tcs = showTc && timing && timing.mode !== 'estimated' ? timing.timeline.starts : null;
  if (tcs) col.classList.add('timed');
  if (label) col.append(h('div', { class: 'col-label' }, label));
  if (!lyr) {
    col.append(h('div', { class: 'skeleton' }, [64, 48, 72, 55].map((w) => h('i', { style: `width:${w}%` }))));
    return info;
  }
  if (lyr.status !== 'ok') {
    col.append(statusBlock(lyr));
    return info;
  }
  if (timing) {
    col.classList.add('karaoke');
    if (timing.mode === 'estimated') col.classList.add('estimated');
  }
  const interBefore = new Map((timing?.timeline.interludes || []).map((x, k) => [x.before, k]));
  const frag = document.createDocumentFragment();
  let i = 0;
  for (const b of lyr.blocks) {
    if (b.type === 'gap') frag.append(h('div', { class: 'gap' }));
    else if (b.type === 'section') frag.append(h('div', { class: 'section' }, b.text));
    else {
      if (interBefore.has(i)) {
        const ie = h('div', { class: 'interlude', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));
        info.interEls[interBefore.get(i)] = ie;
        frag.append(ie);
      }
      const line = h(
        'p',
        {
          class: 'line',
          'data-i': timing ? i : null,
          'data-tc': tcs ? fmtTc(tcs[i]) : null,
          title: timing?.mode === 'estimated' ? 'Clique quand cette ligne est chantée' : null,
        },
        // .ink : le texte en ligne, qui porte le remplissage mot à mot
        h('span', { class: 'txt' }, h('span', { class: 'ink' }, b.text)),
      );
      info.lineEls.push(line);
      frag.append(line);
      i++;
    }
  }
  col.append(frag);
  return info;
}

function wantsSplit() {
  return !!(settings.split && S.variant && S.variant.kind !== 'lrc' && window.innerWidth >= 1180);
}

function renderLyrics({ keepScroll = false } = {}) {
  if (!S.lyrics) return;
  const scrollY = window.scrollY;
  S.mode = 'lyrics';
  const nodes = [];

  if (S.geniusDown) {
    nodes.push(
      h(
        'p',
        { class: 'lyrics-note' },
        `Genius ne répond pas pour l’instant : paroles de ${SOURCE_NAMES[S.variantLyrics?.source] || 'la source de timecodes'}. `,
        h('span', { class: 'genius-retry' }, GR.seq === S.loadSeq ? geniusRetryText() : ''),
        ' ',
        h('button', { class: 'linklike', type: 'button', onclick: () => retryGeniusNow() }, 'Réessayer Genius'),
      ),
    );
  }
  if (S.uncertain) {
    nodes.push(
      h(
        'p',
        { class: 'lyrics-note' },
        'Genius n’a pas de résultat certain pour ce titre : vérifie que ce sont les bonnes paroles.',
        h('button', { class: 'linklike', type: 'button', onclick: () => openPicker() }, 'Choisir une autre page'),
      ),
    );
  }

  let cols = [];
  let mode = null;
  let meta = {};
  if (R.active) {
    // enregistrement : texte Genius d'origine, chaque ligne cliquable pour reprendre à partir d'elle
    const a = lyricsColumn(S.lyrics, null, null);
    a.col.classList.add('recording');
    a.lineEls.forEach((line, i) => (line.dataset.r = String(i)));
    R.els = a.lineEls;
    setView([a.col], { animate: !keepScroll });
    registerKaraoke([], null);
    renderTabs();
    renderFoot();
    renderHeader();
    paintRecording();
    return;
  }
  if (wantsSplit()) {
    const a = lyricsColumn(S.lyrics, originalLabel(), timingFor(S.lyrics, 'original'));
    const tb = a.timeline ? timingFor(S.variantLyrics, 'translation') : null;
    // les points d'interlude ne s'affichent que dans la colonne d'origine
    if (tb) tb.timeline = { ...tb.timeline, interludes: [] };
    const b = lyricsColumn(S.variantLyrics, langLabel(S.variant.language), tb, { showTc: false });
    nodes.push(h('div', { class: 'split' }, a.col, b.col));
    cols = [a, b];
    mode = S.baseTiming?.mode || null;
    meta = { source: S.baseTiming?.source, wordLevel: S.baseTiming?.wordLevel };
  } else if (S.variant?.kind === 'lrc') {
    const lyr = S.variantLyrics || lrcLyrics();
    const tm = timingFor(lyr, 'lrc');
    const a = lyricsColumn(lyr, null, tm);
    nodes.push(a.col);
    cols = [a];
    mode = 'lrc';
    meta = { source: tm?.source, wordLevel: tm?.wordLevel };
  } else if (S.variant) {
    const a = lyricsColumn(S.variantLyrics, null, timingFor(S.variantLyrics, 'translation'));
    nodes.push(a.col);
    cols = [a];
    mode = S.baseTiming?.mode || null;
    meta = { source: S.baseTiming?.source, wordLevel: false };
  } else {
    const a = lyricsColumn(S.lyrics, null, timingFor(S.lyrics, 'original'));
    nodes.push(a.col);
    cols = [a];
    mode = S.baseTiming?.mode || null;
    meta = { source: S.baseTiming?.source, wordLevel: S.baseTiming?.wordLevel };
  }

  const timed = !!cols[0]?.timeline;
  if (settings.karaoke && timed && mode === 'estimated' && !Object.keys(S.tweak.anchors || {}).length) {
    nodes.unshift(
      h(
        'p',
        { class: 'lyrics-note hint' },
        'Synchro estimée. Clique sur la ligne en train d’être chantée pour la caler, ou ',
        h('button', { class: 'linklike', type: 'button', onclick: startRecording }, 'synchronise le titre toi-même'),
        ' pour une synchro exacte.',
      ),
    );
  } else if (settings.karaoke && !timed && !S.lrcPending && !S.variant && S.track && S.lyrics.status === 'ok') {
    nodes.unshift(
      h(
        'div',
        { class: 'lyrics-note rec-invite' },
        h('b', {}, 'Ni LRCLIB ni NetEase n’ont de timecodes pour ce titre.'),
        h('span', {}, 'Synchronise-le une fois pendant l’écoute : appuie sur Espace quand chaque ligne commence. La synchro sera exacte et gardée pour les prochaines écoutes.'),
        h('div', { class: 'row' }, h('button', { class: 'btn hl', type: 'button', onclick: startRecording }, 'Synchroniser pendant l’écoute')),
      ),
    );
  }

  setView(nodes, { animate: !keepScroll });
  registerKaraoke(cols, mode, meta);
  if (keepScroll) window.scrollTo(0, scrollY);
  renderTabs();
  renderFoot();
  renderHeader();
  paintSyncPop();
}

function sortTranslations(list) {
  const rank = (t) => (t.language === 'fr' ? 0 : /roman/i.test(t.language || '') ? 1 : t.language === 'en' ? 2 : 3);
  return [...list].sort((a, b) => rank(a) - rank(b) || langLabel(a.language).localeCompare(langLabel(b.language), 'fr'));
}

function renderTabs() {
  const translations = S.details?.translations || [];
  const hasLrc = !!S.sources.length && settings.karaoke && !R.active;
  const show = S.mode === 'lyrics' && !R.active && !S.geniusDown && (translations.length > 0 || hasLrc);
  el.tabs.hidden = !show;
  el.btnSplit.hidden = !(S.mode === 'lyrics' && translations.length > 0);
  if (!show) return;
  const tab = (label, active, onclick, extra = '') =>
    h('button', { class: `tab${active ? ' active' : ''}${extra}`, type: 'button', 'aria-pressed': String(active), onclick }, label);
  const tabs = [
    tab(originalLabel(), !S.variant, () => selectVariant(null)),
    hasLrc ? tab('Version synchronisée', S.variant?.kind === 'lrc', () => selectVariant(LRC_VARIANT)) : null,
    ...sortTranslations(translations).map((t) => tab(langLabel(t.language), S.variant?.url === t.url, () => selectVariant(t))),
  ];
  // (replaceChildren afficherait « null » en texte : on retire les absents)
  el.tabs.replaceChildren(...tabs.filter(Boolean));
}

function renderFoot() {
  if (!S.song) {
    el.foot.hidden = true;
    return;
  }
  el.foot.hidden = false;
  el.geniusLink.href = S.variant?.url || S.song.url;
  el.matchInfo.textContent = S.manual
    ? 'associé manuellement'
    : S.uncertain
      ? 'correspondance incertaine'
      : 'correspondance automatique';
  const usesSource = (K.mode === 'synced' || K.mode === 'lrc') && SOURCE_URLS[K.source];
  el.timingInfo.hidden = !usesSource;
  if (usesSource) {
    el.timingLink.textContent = SOURCE_NAMES[K.source];
    el.timingLink.href = SOURCE_URLS[K.source];
  }
}

/* ------------------------------------------------------------------ */
/* Panneau de synchro                                                  */
/* ------------------------------------------------------------------ */

function paintSyncPop() {
  updateChips();
  if (el.syncPop.hidden) return;
  el.karaokeToggle.checked = !!settings.karaoke;
  const anchors = Object.keys(S.tweak.anchors || {}).length;
  const src = SOURCE_NAMES[K.source] || 'la source';
  const precision = K.wordLevel ? ' Minutage mot à mot : le remplissage suit chaque mot.' : '';
  const desc = !settings.karaoke
    ? 'L’animation de la ligne chantée est désactivée.'
    : K.mode === 'user'
      ? 'Tu as synchronisé ce titre toi-même : c’est cette synchro qui est utilisée. Tu peux la refaire ou la supprimer.'
      : K.mode === 'synced'
        ? `Timecodes réels de ${src}, alignés ligne par ligne sur le texte Genius.${precision} Si l’animation est en avance ou en retard, ajuste le décalage.`
        : K.mode === 'lrc'
          ? `Texte et timecodes de ${src} : le texte Genius ne correspondait pas assez pour être synchronisé.${precision}`
          : K.mode === 'estimated'
            ? 'Aucun timecode trouvé : les lignes sont réparties sur la durée du titre. Clique sur la ligne chantée pour caler, ou synchronise-le toi-même pour une synchro exacte.'
            : S.lrcPending
              ? 'Recherche des timecodes sur LRCLIB et NetEase…'
              : 'Aucun timecode réel trouvé pour ce titre. Synchronise-le toi-même pendant l’écoute : Espace au début de chaque ligne, une seule fois.';
  el.syncDesc.textContent = desc;
  el.recStart.hidden = !canRecord();
  el.recStart.textContent = S.userSync ? 'Refaire ma synchro' : 'Synchroniser moi-même';
  el.userClear.hidden = !S.userSync;
  const offsetOn = settings.karaoke && ['synced', 'lrc', 'user'].includes(K.mode);
  el.offsetRow.hidden = !offsetOn;
  el.offVal.textContent = fmtSec(S.tweak.offset || 0);
  const dev = currentDevice();
  el.latencyRow.hidden = !(settings.karaoke && dev);
  $('latDev').textContent = dev?.name || 'l’appareil';
  $('latVal').textContent = fmtSec(deviceLatency());
  el.anchorRow.hidden = !(settings.karaoke && K.mode === 'estimated');
  el.anchorInfo.textContent = anchors ? `${anchors} ligne${anchors > 1 ? 's' : ''} calée${anchors > 1 ? 's' : ''}` : 'Aucune ligne calée';
  el.anchorsClear.disabled = !anchors;
}

function openSyncPop() {
  const r = el.sync.getBoundingClientRect();
  el.syncPop.hidden = false;
  const w = el.syncPop.offsetWidth;
  el.syncPop.style.top = `${Math.round(r.bottom + 8)}px`;
  el.syncPop.style.left = `${Math.round(clamp(r.left, 12, window.innerWidth - w - 12))}px`;
  paintSyncPop();
}

el.sync.addEventListener('click', (e) => {
  e.stopPropagation();
  if (el.syncPop.hidden) openSyncPop();
  else el.syncPop.hidden = true;
});
document.addEventListener('click', (e) => {
  if (!el.syncPop.hidden && !el.syncPop.contains(e.target)) el.syncPop.hidden = true;
});
el.karaokeToggle.addEventListener('change', async () => {
  settings = await setSettings({ karaoke: el.karaokeToggle.checked });
  if (settings.karaoke && S.track && !S.sources.length && !S.lrcPending) loadTiming(S.track, S.loadSeq);
  computeBaseTiming();
  if (S.mode === 'lyrics') renderLyrics({ keepScroll: true });
  paintSyncPop();
});
el.recStart.addEventListener('click', (e) => {
  e.stopPropagation();
  startRecording();
});
el.userClear.addEventListener('click', () => {
  el.syncPop.hidden = true;
  deleteUserSync();
});
el.recUndo.addEventListener('click', recUndo);
el.recDone.addEventListener('click', () => stopRecording({ save: true }));
el.recCancel.addEventListener('click', () => stopRecording({ save: false }));
el.offMinus.addEventListener('click', () => nudgeOffset(-250));
$('latMinus').addEventListener('click', () => nudgeDeviceLatency(-50));
$('latPlus').addEventListener('click', () => nudgeDeviceLatency(+50));
el.offPlus.addEventListener('click', () => nudgeOffset(+250));
el.anchorsClear.addEventListener('click', () => {
  S.tweak.anchors = {};
  persistTweak();
  computeBaseTiming();
  renderLyrics({ keepScroll: true });
  toast('Ancres effacées');
});

// Clic sur une ligne en synchro estimée : « c'est cette ligne qui est chantée maintenant »
el.view.addEventListener('click', (e) => {
  const recLine = R.active && e.target.closest('.lyrics.recording .line[data-r]');
  if (recLine) {
    recJump(Number(recLine.dataset.r));
    return;
  }
  const line = e.target.closest('.lyrics.karaoke.estimated .line[data-i]');
  if (!line || String(window.getSelection?.() || '').trim()) return;
  // en vue traduction, l'index est le même que l'original (structure identique)
  anchorLine(Number(line.dataset.i));
});

/* ------------------------------------------------------------------ */
/* Sélecteur de résultats Genius                                       */
/* ------------------------------------------------------------------ */

function openPicker(prefill) {
  const t = S.track;
  el.pickerInput.value = prefill ?? (t ? `${cleanTitle(t.title)} ${t.artists?.[0] || t.artist || ''}`.trim() : '');
  el.pickerNote.textContent = t
    ? `Associer une page Genius à « ${t.title} »${t.artist ? `, de ${t.artist}` : ''}`
    : 'Recherche libre sur Genius';
  el.pickerList.replaceChildren(...candidateList(S.candidates).childNodes);
  if (!el.picker.open) el.picker.showModal();
  el.pickerInput.focus();
  el.pickerInput.select();
  if (!S.candidates.length && el.pickerInput.value) runPickerSearch();
}

async function runPickerSearch() {
  const q = el.pickerInput.value.trim();
  if (!q) return;
  el.pickerList.replaceChildren(h('li', { class: 'muted' }, 'Recherche…'));
  try {
    const songs = await searchSongs(q);
    if (S.track) songs.forEach((s) => (s.score = scoreCandidate(S.track, s)));
    S.candidates = songs;
    el.pickerList.replaceChildren(...candidateList(songs, { showScore: !!S.track }).childNodes);
  } catch (e) {
    el.pickerList.replaceChildren(h('li', { class: 'error' }, errMsg(e)));
  }
}

async function pick(song) {
  if (el.picker.open) el.picker.close();
  if (S.track) {
    await saveMatch(S.track.key, song, true);
    toast('Choix mémorisé pour ce titre');
  }
  const seq = ++S.loadSeq;
  try {
    await showSong(song, { seq, uncertain: false, manual: true });
  } catch (e) {
    if (seq === S.loadSeq) renderError(e);
  }
}

/* ------------------------------------------------------------------ */
/* Commandes                                                           */
/* ------------------------------------------------------------------ */

function applyDisplaySettings() {
  document.documentElement.style.setProperty('--fs', String(settings.fontScale || 1));
  const anim = settings.bgAnimations !== false;
  document.body.classList.toggle('no-bg-anim', !anim);
  backdrop?.setEnabled(anim && !sceneOn);
  el.btnAnim.setAttribute('aria-pressed', String(anim));
  document.body.classList.toggle('no-clock', settings.clock === false);
  el.btnScene.setAttribute('aria-pressed', String(settings.view === 'scene'));
  applyEdge();
  applySceneStyle();
  syncSound();
  paintPanel();
  updateWakeLock();
  if (inApp.status !== 'off') inApp.setVolume(settings.playerVolume ?? 0.8)?.catch?.(() => {});
  updateChips();
}

async function toggleAnimations() {
  settings = await setSettings({ bgAnimations: settings.bgAnimations === false });
  applyDisplaySettings();
  toast(settings.bgAnimations ? 'Fond animé activé' : 'Fond animé coupé');
}

/* ---------- plein écran : l'interface s'efface quand la souris ne bouge plus ---------- */

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => toast('Le plein écran n’est pas disponible ici'));
}

let idleTimer = 0;
function wake() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  if (!document.fullscreenElement && !sceneOn) return;
  idleTimer = setTimeout(() => {
    // on garde l'interface si un panneau est ouvert ou pendant l'enregistrement
    if (!el.syncPop.hidden || el.picker.open || R.active || !el.scPanel.hidden || $('shareDlg').open) return wake();
    document.body.classList.add('idle');
  }, 2800);
}
document.addEventListener('fullscreenchange', () => {
  const on = !!document.fullscreenElement;
  document.body.classList.toggle('fullscreen', on);
  el.btnFull.setAttribute('aria-pressed', String(on));
  el.btnFull.title = on ? 'Quitter le plein écran (P)' : 'Plein écran (P)';
  wake();
});
for (const ev of ['mousemove', 'pointerdown', 'keydown', 'wheel', 'touchstart']) window.addEventListener(ev, wake, { passive: true });

async function fontStep(dir) {
  const next = clamp(Math.round(((settings.fontScale || 1) + dir * 0.1) * 10) / 10, 0.7, 2);
  settings = await setSettings({ fontScale: next });
  applyDisplaySettings();
}

async function toggleFollowScroll() {
  settings = await setSettings({ follow: !settings.follow });
  userScrollUntil = 0;
  applyDisplaySettings();
  toast(settings.follow ? 'La page suit la ligne chantée' : 'Défilement automatique désactivé');
}

async function toggleSplit() {
  settings = await setSettings({ split: !settings.split });
  applyDisplaySettings();
  if (S.mode === 'lyrics') renderLyrics();
  if (settings.split && (!S.variant || S.variant.kind === 'lrc')) toast('Choisis une traduction pour l’afficher à côté');
}

function toggleFollow() {
  S.following = !S.following;
  updateChips();
  toast(S.following ? 'La page suit Spotify' : 'Paroles épinglées : la page ne change plus de titre');
  if (S.following) {
    const st = pickState();
    if (st && st.kind !== 'ad' && st.key !== S.track?.key) loadTrack(st);
  }
}

el.btnFollow.addEventListener('click', toggleFollow);
el.btnScroll.addEventListener('click', toggleFollowScroll);
el.btnSplit.addEventListener('click', toggleSplit);
el.btnSmaller.addEventListener('click', () => fontStep(-1));
el.btnBigger.addEventListener('click', () => fontStep(+1));
el.btnPick.addEventListener('click', () => openPicker());
el.footPick.addEventListener('click', () => openPicker());
el.uncertain.addEventListener('click', () => openPicker());
el.btnReload.addEventListener('click', () => retry());
el.btnAnim.addEventListener('click', toggleAnimations);
el.btnFull.addEventListener('click', toggleFullscreen);
el.resume.addEventListener('click', () => {
  userScrollUntil = 0;
  el.resume.hidden = true;
});
el.pickerForm.addEventListener('submit', (e) => {
  e.preventDefault();
  runPickerSearch();
});
el.pickerClose.addEventListener('click', () => el.picker.close());
el.picker.addEventListener('click', (e) => {
  if (e.target === el.picker) el.picker.close();
});

window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Escape' && !el.scPanel.hidden) {
    setPanelOpen(false);
    el.scTune.focus();
    return;
  }
  if (el.picker.open || $('shareDlg').open || el.clipDlg.open || e.target instanceof HTMLInputElement) return;

  if (R.active) {
    // pendant l'enregistrement, Espace = « cette ligne commence maintenant »
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) recTap();
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      recUndo();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      stopRecording({ save: true });
    }
    return;
  }

  switch (e.key) {
    case 'r':
    case 'R':
      startRecording();
      break;
    case 'a':
    case 'A':
      toggleAnimations();
      break;
    case 'p':
    case 'P':
      toggleFullscreen();
      break;
    case 'l':
    case 'L':
      toggleView();
      break;
    case 'v':
      toggleClip();
      break;
    case 'V':
      openClipPicker();
      break;
    case ' ':
      // en scène, Espace met en pause ou relance Spotify
      if (sceneOn) {
        e.preventDefault();
        if (!e.repeat) playback('toggle');
      }
      break;
    case '+':
    case '=':
      fontStep(+1);
      break;
    case '-':
      fontStep(-1);
      break;
    case 's':
    case 'S':
      toggleFollowScroll();
      break;
    case 'f':
    case 'F':
      toggleFollow();
      break;
    case '[':
      nudgeOffset(-250);
      break;
    case ']':
      nudgeOffset(+250);
      break;
    case 'Escape':
      el.syncPop.hidden = true;
      setPanelOpen(false);
      break;
    case '/':
      e.preventDefault();
      openPicker();
      break;
    default:
  }
});

let wasSplit = wantsSplit();
window.addEventListener('resize', () => {
  const now = wantsSplit();
  if (now !== wasSplit && S.mode === 'lyrics') renderLyrics({ keepScroll: true });
  wasSplit = now;
  el.syncPop.hidden = true;
});

// En-tête compact au défilement, avec hystérésis : il ne peut pas basculer d'avant en arrière
// autour d'un seul seuil (cause du « tremblement » de la page).
let compactHeader = false;
let fullTopH = 0; // hauteur de l'en-tête déplié : sert d'espace réservé et de repère stable pour le suivi
const onScroll = () => {
  const y = window.scrollY;
  if (!compactHeader && y > 90) compactHeader = true;
  else if (compactHeader && y < 30) {
    compactHeader = false;
    setToolsOpen(false);
  }
  document.body.classList.toggle('scrolled', compactHeader);
};
window.addEventListener('scroll', onScroll, { passive: true });
// téléphones : « ⋯ » rouvre les boutons dans le bandeau replié
function setToolsOpen(open) {
  document.body.classList.toggle('tools-open', open);
  el.btnTools.setAttribute('aria-expanded', String(open));
}
el.btnTools.addEventListener('click', () => setToolsOpen(!document.body.classList.contains('tools-open')));
function measureTop() {
  const h = el.top.offsetHeight;
  document.documentElement.style.setProperty('--top-h', `${h}px`);
  if (SIDE_LAYOUT.matches) {
    // pochette sur le côté : aucun bandeau ne recouvre le haut de la page
    fullTopH = 0;
    return;
  }
  if (!compactHeader || !fullTopH) {
    fullTopH = h;
    document.documentElement.style.setProperty('--top-space', `${h}px`);
  }
}
new ResizeObserver(measureTop).observe(el.top);
// passage fenêtre large ↔ étroite : on repart d'un bandeau déplié pour mesurer sa vraie hauteur
SIDE_LAYOUT.addEventListener('change', () => {
  compactHeader = false;
  document.body.classList.remove('scrolled');
  fullTopH = 0;
  requestAnimationFrame(() => {
    measureTop();
    onScroll();
  });
});

// réglages purement visuels : pas besoin de reconstruire les paroles (sinon la constellation
// repartirait de zéro à chaque cran d'un curseur du panneau)
const VISUAL_ONLY = new Set(['view', 'clock', 'keepAwake', 'edgeGlow', 'edgeAnim', 'edgeWidth', 'edgeGlowAmount', 'edgeCustom', 'edgeColor1', 'edgeColor2', 'bgAnimations', 'inAppPlayer', 'playerVolume', 'sceneStyle', 'sceneSub', 'sceneNext', 'scenePart', 'videoBg', 'clipLyrics']);
let settingsSeen = { ...settings };
onSettingsChange((next) => {
  const changed = Object.keys(next).filter((k) => next[k] !== settingsSeen[k]);
  settingsSeen = { ...next };
  if (next.coverColor !== settings.coverColor) {
    settings = next;
    paintCoverColor(lastArt);
  }
  const sourceChanged = next.source !== settings.source;
  const sourcesChanged = next.srcLrclib !== settings.srcLrclib || next.srcNetease !== settings.srcNetease;
  const timingChanged = sourcesChanged || next.karaoke !== settings.karaoke || next.estimatedSync !== settings.estimatedSync;
  settings = next;
  applyDisplaySettings();
  if (sourceChanged) S.apiNextPoll = 0; // (le site n'a qu'une source : l'API)
  if (timingChanged) {
    if (settings.karaoke && S.track && (sourcesChanged || (!S.sources.length && !S.lrcPending))) loadTiming(S.track, S.loadSeq);
    computeBaseTiming();
  }
  if (changed.includes('sceneSub')) prepareSubtitles();
  if (changed.includes('videoBg')) applyClip();
  if (changed.includes('inAppPlayer')) {
    if (settings.inAppPlayer) startInAppIfWanted();
    else if (inApp.status !== 'off') inApp.stop();
  }
  if (S.mode === 'lyrics' && changed.some((k) => !VISUAL_ONLY.has(k))) renderLyrics({ keepScroll: true });
});

// connexion, déconnexion ou Client ID changés (ici ou dans un autre onglet du site)
kv.onChanged((changes) => {
  if (!changes.spotifyAuth && !changes.spotifyClientId) return;
  Promise.all([spotify.isConnected(), spotify.getClientId()]).then(([ok, id]) => {
    const lost = S.apiConnected && !ok;
    S.apiConnected = ok;
    S.clientId = id;
    S.apiNextPoll = 0;
    if (S.mode === 'waiting' || (lost && S.following)) {
      S.waitSig = '';
      renderWaiting();
    }
  });
});

/* ------------------------------------------------------------------ */
/* Démarrage                                                           */
/* ------------------------------------------------------------------ */

S.apiConnected = await spotify.isConnected().catch(() => false);
S.clientId = await spotify.getClientId().catch(() => '');
if (login?.error) S.loginError = login.error;
/* ---------- appli installable : hors ligne et mises à jour ---------- */
if ('serviceWorker' in navigator) {
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // une nouvelle version vient de s'installer : on propose de recharger (jamais tout seul, la musique joue peut-être)
    if (hadController) $('updateBtn').hidden = false;
    hadController = true;
  });
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('[Kashi] service worker :', e));
}
$('updateBtn').addEventListener('click', () => location.reload());

applyDisplaySettings();
paintHere();
renderWaiting();
if (login?.ok) toast('Spotify est connecté.');
startInAppIfWanted();
requestAnimationFrame(frame);
loop();
