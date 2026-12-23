// The registry: the one place that knows what a command is.
//
// Built from the table in commands.mjs. Menus, the toolbar, the keyboard and
// the palette read this; nothing else knows a command's label, its icon or its
// chord. Enabling is asked every time the interface is drawn, so a command's
// state follows the scene rather than being set once by a handler.

import { parseChord, formatChord, chordFromEvent, sameChord, reservedReason } from './shortcuts.mjs';

export class CommandRegistry {
  constructor(definitions) {
    this.commands = new Map();
    this.order = [];
    this.chords = new Map();          // command id -> chord
    this.overrides = new Map();       // command id -> chord text the person chose
    for (const def of definitions) this.register(def);
  }

  register(def) {
    if (!def || typeof def.id !== 'string' || def.id === '') {
      throw new Error('a command needs an id');
    }
    if (this.commands.has(def.id)) {
      throw new Error(`command id "${def.id}" is registered twice`);
    }
    if (typeof def.run !== 'function') {
      throw new Error(`command "${def.id}" has no run function`);
    }
    const entry = { ...def, enabled: def.enabled || (() => true) };
    this.commands.set(def.id, entry);
    this.order.push(def.id);
    if (def.shortcut) {
      const chord = parseChord(def.shortcut);
      if (chord) this.chords.set(def.id, chord);
    }
    return entry;
  }

  get(id) { return this.commands.get(id) || null; }

  list() { return this.order.map((id) => this.commands.get(id)); }

  // Every command in a menu path, in registration order. `['GameObject', '3D
  // Object']` is the submenu, `['File']` the top level.
  inMenu(path) {
    const wanted = path.join('/');
    return this.list().filter((c) => (c.menu || []).join('/') === wanted);
  }

  // The menus the bar shows, in the order the first command of each appears.
  menuRoots() {
    const roots = [];
    for (const command of this.list()) {
      if (!command.menu || command.menu.length === 0) continue;
      const root = command.menu[0];
      if (!roots.includes(root)) roots.push(root);
    }
    return roots;
  }

  submenus(root) {
    const names = [];
    for (const command of this.list()) {
      if (!command.menu || command.menu[0] !== root || command.menu.length < 2) continue;
      const name = command.menu[1];
      if (!names.includes(name)) names.push(name);
    }
    return names;
  }

  // {enabled: true} or {enabled: false, reason: '...'}. A rule that throws is a
  // command that cannot be trusted, so it is disabled with the error as the
  // reason instead of taking the menu down with it.
  state(id, ctx) {
    const command = this.commands.get(id);
    if (!command) return { enabled: false, reason: `No command with id "${id}"` };
    let verdict;
    try {
      verdict = command.enabled(ctx);
    } catch (error) {
      return { enabled: false, reason: `The rule for ${id} threw: ${error && error.message ? error.message : error}` };
    }
    if (verdict === true) return { enabled: true };
    if (typeof verdict === 'string' && verdict !== '') return { enabled: false, reason: verdict };
    return { enabled: false, reason: `${command.label} is not available here` };
  }

  // Run a command. A disabled command does not run and says why: that reason is
  // what the person sees, and it is the only way to find out why a button is
  // grey without reading the code.
  execute(id, ctx, args) {
    const command = this.commands.get(id);
    if (!command) return { ok: false, reason: `No command with id "${id}"` };
    const state = this.state(id, ctx);
    if (!state.enabled) return { ok: false, reason: state.reason, disabled: true };
    try {
      const result = command.run(ctx, args);
      return { ok: true, result };
    } catch (error) {
      return { ok: false, reason: `${command.label} failed: ${error && error.message ? error.message : error}` };
    }
  }

  // ---- keys --------------------------------------------------------------

  chordFor(id) { return this.chords.get(id) || null; }

  shortcutText(id) {
    const chord = this.chordFor(id);
    return chord ? formatChord(chord) : '';
  }

  // The command a key event belongs to. Returns {id, chord} or null.
  resolve(event) {
    const chord = chordFromEvent(event);
    if (!chord) return null;
    for (const [id, bound] of this.chords) {
      if (sameChord(bound, chord)) return { id, chord };
    }
    return null;
  }

  // Rebinding. A chord already owned by another command is a conflict, and the
  // caller decides whether to swap, replace or cancel - never this function.
  conflictFor(id, chordText) {
    const chord = parseChord(chordText);
    if (!chord) return { error: 'That is not a key' };
    const reserved = reservedReason(chord);
    if (reserved) return { error: reserved };
    for (const [otherId, bound] of this.chords) {
      if (otherId !== id && sameChord(bound, chord)) {
        // The chord comes back with the conflict: a caller that replaces the
        // other command's binding still has to set this one.
        return { chord, conflict: { id: otherId, label: this.commands.get(otherId).label } };
      }
    }
    return { chord };
  }

  bind(id, chordText, { replace = true } = {}) {
    const check = this.conflictFor(id, chordText);
    if (check.error) return { ok: false, reason: check.error };
    if (check.conflict) {
      if (!replace) return { ok: false, reason: `${check.conflict.label} already uses ${chordText}`, conflict: check.conflict };
      this.chords.delete(check.conflict.id);
      this.overrides.delete(check.conflict.id);
    }
    this.chords.set(id, check.chord);
    this.overrides.set(id, chordText);
    return { ok: true, displaced: check.conflict || null };
  }

  unbind(id) {
    this.chords.delete(id);
    this.overrides.delete(id);
  }

  // What is written to disk: only the chords the person changed, so a default
  // that improves in a later build is picked up instead of frozen.
  overridesSnapshot() {
    return Object.fromEntries(this.overrides);
  }

  applyOverrides(map) {
    if (!map || typeof map !== 'object') return { applied: 0, rejected: [] };
    const rejected = [];
    let applied = 0;
    for (const [id, text] of Object.entries(map)) {
      if (!this.commands.has(id)) { rejected.push({ id, reason: 'no such command' }); continue; }
      const check = this.conflictFor(id, text);
      if (check.error) { rejected.push({ id, reason: check.error }); continue; }
      if (check.conflict) { rejected.push({ id, reason: `${check.conflict.label} already uses it` }); continue; }
      this.chords.set(id, check.chord);
      this.overrides.set(id, text);
      applied += 1;
    }
    return { applied, rejected };
  }
}
