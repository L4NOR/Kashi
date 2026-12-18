// Kashi — réglages, gardés dans le navigateur

import { kv } from './kv.js';

export const DEFAULTS = Object.freeze({
  source: 'api',            // le site suit Spotify par son API (tous tes appareils)
  karaoke: true,            // animer la ligne chantée
  srcLrclib: true,          // source de timecodes : LRCLIB
  srcNetease: true,         // source de timecodes : NetEase (souvent mot à mot)
  estimatedSync: false,     // sans timecodes réels : minutage estimé (désactivé : on préfère pas de synchro qu'une fausse)
  follow: true,             // la page suit la ligne chantée (défilement automatique)
  fontScale: 1,             // taille du texte des paroles
  coverColor: true,         // la page prend la couleur de la pochette (sinon couleur neutre)
  bgAnimations: true,       // fond animé : pochette vivante, formes, ondes, grain et lumière
  preferFrench: false,      // ouvrir la traduction française Genius si elle existe
  split: false,             // original et traduction côte à côte
  view: 'scene',            // 'scene' (pochette en grand, paroles en constellation) | 'list' (toutes les paroles)
  clock: true,              // horloge de la scène
  keepAwake: true,          // garder l'écran allumé pendant la lecture
  edgeGlow: true,           // liseré lumineux autour de l'écran
  edgeAnim: 'lyrics',       // 'lyrics' (pulse à chaque mot) | 'sound' (bat au son du micro) | 'idle' (tourne) | 'off'
  edgeWidth: 3,             // épaisseur du liseré (px)
  edgeGlowAmount: 0.7,      // intensité de la lueur (0–1)
  edgeCustom: false,        // couleurs choisies au lieu de celles de la pochette
  edgeColor1: '#ff6b4a',
  edgeColor2: '#ffd0c2',
  sceneStyle: 'constellation', // 'constellation' | 'clip' (une grande ligne) | 'rain' (les mots tombent)
  sceneSub: 'auto',         // sous-titres : 'auto' | 'translation' | 'romaji' | 'off'
  sceneNext: true,          // ligne suivante en filigrane
  scenePart: true,          // nom de la partie (Refrain, Couplet…) quand elle commence
  inAppPlayer: false,       // lecteur Spotify intégré : Kashi devient un appareil Spotify (synchro exacte)
  playerVolume: 0.8,        // volume du lecteur intégré (0–1)
  videoBg: false,           // clip officiel (YouTube, sans le son) en arrière-plan quand le titre en a un
  clipLyrics: 'cinema',      // paroles pendant le clip : 'cinema' (sous-titres karaoké) ou 'scene' (style de la scène)
});

export async function getSettings() {
  const { settings } = await kv.get('settings');
  return { ...DEFAULTS, ...(settings || {}) };
}

export async function setSettings(patch) {
  const next = { ...(await getSettings()), ...patch };
  await kv.set({ settings: next });
  return next;
}

export function onSettingsChange(callback) {
  const listener = (changes, area) => {
    if (area === 'local' && changes.settings) {
      callback({ ...DEFAULTS, ...(changes.settings.newValue || {}) });
    }
  };
  return kv.onChanged(listener);
}
