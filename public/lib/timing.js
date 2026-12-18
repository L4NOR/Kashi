// Kashi — interroge toutes les sources de timecodes en parallèle.
// Chaque candidat : { source, id, lines: [{ t, text, words? }], durationMs, wordLevel }

import { findSynced } from './lrclib.js';
import { findNetease } from './netease.js';

export const SOURCE_NAMES = Object.freeze({
  lrclib: 'LRCLIB',
  netease: 'NetEase',
  user: 'toi',
});

export const SOURCE_URLS = Object.freeze({
  lrclib: 'https://lrclib.net',
  netease: 'https://music.163.com',
});

export async function findTimingCandidates(track, settings) {
  const tasks = [];
  if (settings.srcLrclib !== false) tasks.push(findSynced(track).catch(() => null));
  if (settings.srcNetease !== false) tasks.push(findNetease(track).catch(() => null));
  const results = await Promise.all(tasks);
  return results.filter((r) => r?.lines?.length);
}
