// The keyboard, as chords.
//
// A shortcut is written the way the document writes it ("Ctrl+Shift+S") and
// matched against a key event. Nothing else in the editor compares key codes:
// the toolbar shows the chord, the menu shows the chord, the palette shows the
// chord, and pressing it asks the registry for the command that owns it.

const MOD_ORDER = ['Ctrl', 'Alt', 'Shift', 'Meta'];

// A chord is {ctrl, alt, shift, meta, key} with `key` normalised: letters upper
// case, named keys as they read ("Delete", "F1", "Esc", "ArrowLeft").
export function parseChord(text) {
  if (typeof text !== 'string' || text.trim() === '') return null;
  const parts = text.split('+').map((p) => p.trim()).filter(Boolean);
  const chord = { ctrl: false, alt: false, shift: false, meta: false, key: '' };
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === 'ctrl' || lower === 'control' || lower === 'cmdorctrl') chord.ctrl = true;
    else if (lower === 'alt' || lower === 'option') chord.alt = true;
    else if (lower === 'shift') chord.shift = true;
    else if (lower === 'meta' || lower === 'cmd' || lower === 'command' || lower === 'super') chord.meta = true;
    else chord.key = normaliseKey(part);
  }
  if (chord.key === '') return null;
  return chord;
}

export function normaliseKey(key) {
  if (typeof key !== 'string') return '';
  if (key.length === 1) return key.toUpperCase();
  const named = {
    esc: 'Escape', escape: 'Escape', del: 'Delete', delete: 'Delete', ins: 'Insert',
    return: 'Enter', enter: 'Enter', space: 'Space', spacebar: 'Space',
    up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
    plus: '+', minus: '-',
  };
  const lower = key.toLowerCase();
  if (named[lower]) return named[lower];
  if (/^f\d{1,2}$/.test(lower)) return lower.toUpperCase();
  return key.length === 1 ? key.toUpperCase() : key.charAt(0).toUpperCase() + key.slice(1);
}

// The chord for a key event, or null when the event is only a modifier.
export function chordFromEvent(event) {
  const key = normaliseKey(event.key);
  if (['Control', 'Shift', 'Alt', 'Meta', 'CapsLock'].includes(key)) return null;
  return {
    ctrl: !!event.ctrlKey,
    alt: !!event.altKey,
    shift: !!event.shiftKey,
    meta: !!event.metaKey,
    key,
  };
}

export function formatChord(chord) {
  if (!chord) return '';
  const parts = [];
  if (chord.ctrl) parts.push('Ctrl');
  if (chord.alt) parts.push('Alt');
  if (chord.shift) parts.push('Shift');
  if (chord.meta) parts.push('Meta');
  parts.push(chord.key);
  return parts.join('+');
}

export function sameChord(a, b) {
  if (!a || !b) return false;
  return a.ctrl === b.ctrl && a.alt === b.alt && a.shift === b.shift && a.meta === b.meta &&
    a.key === b.key;
}

// A chord that would be swallowed by the browser or by a text field is not a
// shortcut. Reported by the rebinding screen rather than refused silently.
export function reservedReason(chord) {
  if (!chord) return 'That is not a key';
  if (chord.ctrl && ['W', 'T', 'N', 'R'].includes(chord.key) && !chord.shift && !chord.alt) {
    return `${formatChord(chord)} is the browser's own tab shortcut and cannot be taken`;
  }
  if (chord.key === 'F5' || chord.key === 'F12') return `${chord.key} belongs to the browser`;
  if (!chord.ctrl && !chord.alt && !chord.meta && chord.key === 'Tab') {
    return 'Tab moves focus; the editor keeps it for accessibility';
  }
  return null;
}

export function modOrder() {
  return MOD_ORDER.slice();
}
