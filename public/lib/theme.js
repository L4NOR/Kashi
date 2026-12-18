// Kashi — couleur de fond des pages secondaires (réglages) :
// la dernière couleur de pochette affichée, mise à jour en direct.

import { kv } from './kv.js';

import { applyBackground, lastColor } from './color.js';

export async function initTheme() {
  applyBackground(await lastColor());
  kv.onChanged((changes, area) => {
    if (area === 'local' && changes.lastCoverColor?.newValue) applyBackground(changes.lastCoverColor.newValue);
  });
}
