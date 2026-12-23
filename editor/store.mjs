// What the editor remembers between sessions.
//
// Three separate records, because they belong to different things: the layout
// and the editor's preferences are the machine's, the key bindings are the
// person's, and the project is the project's. Section 2.2 asks for the layout in
// a settings file of its own, away from the project, so opening someone else's
// project does not rearrange your windows.
//
// Writes are debounced: a layout that saved on every mouse move would write the
// file dozens of times while a splitter is dragged. `flush` is for the moment
// the page is being closed, where a pending write must land.

export const KEYS = {
  layout: 'nawah.editor.layout.v1',
  prefs: 'nawah.editor.prefs.v1',
  keymap: 'nawah.editor.keymap.v1',
  recent: 'nawah.editor.recent.v1',
};

export function createStore(storage, key, { debounceMs = 400, schedule = (fn, ms) => setTimeout(fn, ms), cancel = (h) => clearTimeout(h) } = {}) {
  let timer = null;
  let pending = null;
  let writes = 0;

  const write = () => {
    timer = null;
    if (pending === null) return;
    try {
      storage.setItem(key, JSON.stringify(pending));
      writes += 1;
    } catch (error) {
      // A full or blocked storage must not take the editor down with it: the
      // work in front of the person matters more than remembering the layout.
      pending = null;
    }
    pending = null;
  };

  return {
    key,
    read(fallback = null) {
      try {
        const text = storage.getItem(key);
        if (text === null || text === undefined) return fallback;
        const value = JSON.parse(text);
        return value === null || value === undefined ? fallback : value;
      } catch (error) {
        return fallback;
      }
    },
    // Schedule a write. Repeated calls inside the window collapse to one write
    // of the last value, which is what a dragging splitter produces.
    save(value) {
      pending = value;
      if (timer !== null) cancel(timer);
      timer = schedule(write, debounceMs);
    },
    flush() {
      if (timer !== null) { cancel(timer); timer = null; }
      write();
    },
    hasPending() { return pending !== null; },
    writes() { return writes; },
    clear() {
      pending = null;
      if (timer !== null) { cancel(timer); timer = null; }
      try { storage.removeItem(key); } catch (error) { /* nothing to clear */ }
    },
  };
}

// A storage that survives a browser that refuses localStorage (private mode,
// blocked cookies). The editor then works for the session and says so once.
export function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    get length() { return map.size; },
  };
}

export function pickStorage(candidate) {
  try {
    const probe = '__nawah_probe__';
    candidate.setItem(probe, '1');
    candidate.removeItem(probe);
    return { storage: candidate, persistent: true };
  } catch (error) {
    return { storage: memoryStorage(), persistent: false };
  }
}
