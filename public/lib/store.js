// Kashi — mémorise quelle page Genius correspond à quel titre Spotify (dans le navigateur)

import { kv } from './kv.js';

const KEY = 'geniusMatches';
const MAX_ENTRIES = 800;

async function readAll() {
  const result = await kv.get(KEY);
  return result[KEY] || {};
}

export async function getMatch(trackKey) {
  if (!trackKey) return null;
  const all = await readAll();
  return all[trackKey] || null;
}

export async function saveMatch(trackKey, song, manual = false) {
  if (!trackKey || !song?.url) return;
  const all = await readAll();
  all[trackKey] = {
    id: song.id,
    url: song.url,
    title: song.title,
    shortTitle: song.shortTitle || song.title,
    artist: song.artist,
    primaryArtist: song.primaryArtist || '',
    art: song.art || null,
    artLarge: song.artLarge || null,
    manual: !!manual,
    t: Date.now(),
  };
  const keys = Object.keys(all);
  if (keys.length > MAX_ENTRIES) {
    keys
      .sort((a, b) => (all[a].t || 0) - (all[b].t || 0))
      .slice(0, keys.length - MAX_ENTRIES)
      .forEach((k) => delete all[k]);
  }
  await kv.set({ [KEY]: all });
}

export async function forgetMatch(trackKey) {
  const all = await readAll();
  if (!(trackKey in all)) return;
  delete all[trackKey];
  await kv.set({ [KEY]: all });
}

/* ---------- réglages de synchro par titre (décalage, ancres posées au clic) ---------- */

const TWEAKS = 'syncTweaks';
const MAX_TWEAKS = 500;

export async function getSyncTweak(trackKey) {
  if (!trackKey) return null;
  const all = (await kv.get(TWEAKS))[TWEAKS] || {};
  return all[trackKey] || null;
}

export async function saveSyncTweak(trackKey, tweak) {
  if (!trackKey) return;
  const all = (await kv.get(TWEAKS))[TWEAKS] || {};
  if (tweak) all[trackKey] = { ...tweak, t: Date.now() };
  else delete all[trackKey];
  const keys = Object.keys(all);
  if (keys.length > MAX_TWEAKS) {
    keys
      .sort((a, b) => (all[a].t || 0) - (all[b].t || 0))
      .slice(0, keys.length - MAX_TWEAKS)
      .forEach((k) => delete all[k]);
  }
  await kv.set({ [TWEAKS]: all });
}

/* ---------- synchro enregistrée par l'utilisateur (mode « synchroniser moi-même ») ---------- */

const USER_SYNC = 'userSync';
const MAX_USER_SYNC = 400;

export async function getUserSync(trackKey) {
  if (!trackKey) return null;
  const all = (await kv.get(USER_SYNC))[USER_SYNC] || {};
  return all[trackKey] || null;
}

export async function saveUserSync(trackKey, data) {
  if (!trackKey) return;
  const all = (await kv.get(USER_SYNC))[USER_SYNC] || {};
  if (data) all[trackKey] = { ...data, t: Date.now() };
  else delete all[trackKey];
  const keys = Object.keys(all);
  if (keys.length > MAX_USER_SYNC) {
    keys
      .sort((a, b) => (all[a].t || 0) - (all[b].t || 0))
      .slice(0, keys.length - MAX_USER_SYNC)
      .forEach((k) => delete all[k]);
  }
  await kv.set({ [USER_SYNC]: all });
}

export async function countUserSyncs() {
  return Object.keys((await kv.get(USER_SYNC))[USER_SYNC] || {}).length;
}

export async function clearUserSyncs() {
  await kv.remove(USER_SYNC);
}

export async function countMatches() {
  return Object.keys(await readAll()).length;
}

export async function clearMatches() {
  await kv.remove([KEY, TWEAKS]);
}
