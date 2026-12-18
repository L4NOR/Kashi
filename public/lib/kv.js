// Kashi — stockage du navigateur (localStorage), avec la même forme que chrome.storage.local :
// get / set / remove asynchrones, et un écouteur de changements, y compris venant d'un autre onglet.

const PREFIX = 'kashi:';
const listeners = new Set();

function read(key) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw == null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function allKeys() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(PREFIX)) out.push(k.slice(PREFIX.length));
    }
  } catch {
    /* stockage indisponible (navigation privée stricte) */
  }
  return out;
}

function emit(changes) {
  if (!Object.keys(changes).length) return;
  for (const fn of listeners) {
    try {
      fn(changes, 'local');
    } catch (e) {
      console.warn('[Kashi]', e);
    }
  }
}

async function get(keys) {
  const list = keys == null ? allKeys() : Array.isArray(keys) ? keys : [keys];
  const out = {};
  for (const k of list) {
    const v = read(k);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

async function set(items) {
  const changes = {};
  for (const [k, v] of Object.entries(items)) {
    const oldValue = read(k);
    try {
      localStorage.setItem(PREFIX + k, JSON.stringify(v));
    } catch (e) {
      // stockage plein : on libère les correspondances mémorisées, les moins utiles, puis on réessaie
      try {
        localStorage.removeItem(PREFIX + 'geniusMatches');
        localStorage.setItem(PREFIX + k, JSON.stringify(v));
      } catch {
        console.warn('[Kashi] stockage impossible :', k, e);
        continue;
      }
    }
    changes[k] = { oldValue, newValue: v };
  }
  emit(changes);
}

async function remove(keys) {
  const changes = {};
  for (const k of Array.isArray(keys) ? keys : [keys]) {
    const oldValue = read(k);
    try {
      localStorage.removeItem(PREFIX + k);
    } catch {
      /* ignore */
    }
    if (oldValue !== undefined) changes[k] = { oldValue, newValue: undefined };
  }
  emit(changes);
}

/** @returns {() => void} fonction pour se désabonner */
function onChanged(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// changements faits dans un autre onglet du site
window.addEventListener('storage', (e) => {
  if (!e.key || !e.key.startsWith(PREFIX)) return;
  const parse = (s) => {
    try {
      return s == null ? undefined : JSON.parse(s);
    } catch {
      return undefined;
    }
  };
  emit({ [e.key.slice(PREFIX.length)]: { oldValue: parse(e.oldValue), newValue: parse(e.newValue) } });
});

export const kv = { get, set, remove, onChanged };
