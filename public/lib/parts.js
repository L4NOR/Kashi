// Kashi — noms des parties d'une chanson (« [Chorus] », « [Verse 1: Artiste] ») en français.

const NAMES = [
  [/^(pre[- ]?chorus|pré[- ]?refrain)$/i, 'Pré-refrain'],
  [/^(post[- ]?chorus|post[- ]?refrain)$/i, 'Post-refrain'],
  [/^(chorus|refrain|hook|estribillo|coro|ritornello)$/i, 'Refrain'],
  [/^(verse|couplet|verso|strofa|strophe)$/i, 'Couplet'],
  [/^(bridge|pont|puente|ponte)$/i, 'Pont'],
  [/^intro$/i, 'Intro'],
  [/^outro$/i, 'Outro'],
  [/^(interlude|instrumental)$/i, 'Interlude'],
  [/^breakdown$/i, 'Breakdown'],
  [/^drop$/i, 'Drop'],
  [/^(refrain final|final chorus)$/i, 'Refrain final'],
];

/** « Verse 1: Kendrick Lamar » → « Couplet 1 · Kendrick Lamar » ; un nom inconnu est gardé tel quel. */
export function frenchPart(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';
  const [head, ...rest] = text.split(/\s*[:：]\s*/);
  const who = rest.join(' : ').trim();
  const m = head.match(/^(.*?)(?:\s+(\d+))?$/);
  const base = (m?.[1] || head).trim();
  const num = m?.[2] || '';
  const hit = NAMES.find(([re]) => re.test(base));
  const name = hit ? `${hit[1]}${num ? ` ${num}` : ''}` : head;
  return who ? `${name} · ${who}` : name;
}
