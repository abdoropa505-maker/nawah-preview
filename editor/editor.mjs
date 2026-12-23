// The editor application: state, the command context, and the first-run path.
//
// This file owns the small amount of state an editor has (which tool is in the
// hand, what is on the clipboard, what the log holds) and the context object the
// command table talks to. It does not draw: chrome.mjs draws the frame, panels.mjs
// draws the contents, and both ask the registry before they act.

import { CommandRegistry } from './registry.mjs';
import { buildCommands, SECTION_13 } from './commands.mjs';
import {
  defaultLayout, sanitizeLayout, serializeLayout, showPanel, hidePanel, togglePanel,
  movePanel, floatPanel, dockPanel, findPanel, isOpen, panelIds,
} from './layout.mjs';
import { createStore, KEYS, pickStorage } from './store.mjs';
import { createBridge, waitForApply } from './bridge.mjs';
import { attachSceneGestures } from './gestures.mjs';
import { attachGizmo } from './gizmo-v2.mjs';
import { icon } from './icons.mjs';
import {
  el, renderHierarchy, renderInspector, renderProject, renderConsole, renderProfiler,
  renderGame, renderScene, renderDocumentation, pieceName,
} from './panels.mjs';
import {
  buildTitleBar, buildStatusLine, buildMenuBar, buildToolbar, buildDock, showToast, openModal, PANEL_TITLES,
} from './chrome.mjs';

export const PANELS = ['scene', 'game', 'hierarchy', 'inspector', 'project', 'console', 'profiler', 'documentation'];

const PROJECT_KEY = 'nawah.editor.projects.v1';

const baseNameOf = (path) => {
  const clean = String(path || '').split('?')[0];
  const at = clean.lastIndexOf('/');
  return at >= 0 ? clean.slice(at + 1) : clean;
};
const TEMPLATES = ['3D', '2D', 'Simulation'];
const UNITS = ['Metric (m)', 'Imperial (ft)'];

export class EditorApp {
  constructor({ getModule, root, storage = window.localStorage, now = () => Date.now() }) {
    this.getModule = getModule;
    this.root = root;
    this.now = now;
    this.bridge = createBridge(getModule);
    this.registry = new CommandRegistry(buildCommands());
    const picked = pickStorage(storage);
    this.storage = picked.storage;
    this.persistent = picked.persistent;

    this.layoutStore = createStore(this.storage, KEYS.layout);
    this.prefsStore = createStore(this.storage, KEYS.prefs);
    this.keymapStore = createStore(this.storage, KEYS.keymap);
    this.recentStore = createStore(this.storage, KEYS.recent);

    const restored = sanitizeLayout(this.layoutStore.read(null), PANELS);
    this.layout = restored.layout;
    this.layoutRepairs = restored.repairs;
    // A repaired layout is a fact for whoever is debugging, not a sentence for
    // the first screen a person sees. It goes to the console; the launcher says
    // "جاهز" and nothing else.
    if (this.layoutRepairs.length) {
      console.info('nawah: layout repaired on load:', this.layoutRepairs.join('; '));
    }

    const prefs = this.prefsStore.read({}) || {};
    this.tool = prefs.tool || 'select';
    this.space = prefs.space || 'local';
    this.snapOn = prefs.snapOn !== false;
    this.snapStepValue = prefs.snapStep || 0.5;
    this.angleOn = prefs.angleOn !== false;
    this.angleStepValue = prefs.angleStep || 15;

    this.keymapStore.applyOverrides = this.keymapStore.applyOverrides; // documented no-op, kept for clarity
    const keymap = this.keymapStore.read({}) || {};
    this.keymapReport = this.registry.applyOverrides(keymap);

    this.undoStack = [];
    this.redoStack = [];
    this.clipboard = null;
    this.logLines = [];
    this.collapsed = true;
    this.pauseOnErrorFlag = false;
    this.assets = [];
    this.renamed = new Map();
    // Section 5's Lock: a piece the person has pinned so a drag cannot move it by
    // accident. Editor state, not engine state: it refuses edits, it changes
    // nothing about how the piece is drawn or simulated.
    this.locked = new Set();
    this.project = { name: '', path: '', schemaVersion: 2, pieces: [] };
    this.scene = { name: '', path: '' };
    this.dirty = false;
    this.paused = false;
    this.selectionIndex = -1;
    this.selectionSet = new Set();
    this.pivotMode = 'pivot';
    // Play runs the simulation; until it is pressed nothing falls, because the
    // engine is paused. Editing is locked while it runs.
    this.playing = false;
    this.pausedOnce = false;
    // The phone shape: one panel at a time, a drawer for the menus, and the
    // page's piece bar still reachable at the bottom. Chosen by width, so the
    // same page serves both and the desktop layout is untouched.
    this.phonePanel = prefs.phonePanel || 'scene';
    this.phone = typeof window !== 'undefined' && window.innerWidth <= 1024;
    this.listeners = new Map();
    this.lastStats = null;
    this.frames = [];

    this.ctx = this.makeContext();
  }

  // ---- events -------------------------------------------------------------

  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(fn);
    return () => this.listeners.get(event).delete(fn);
  }

  emit(event, payload) {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of [...set]) {
      try { fn(payload); } catch (error) { /* a panel must not stop the editor */ }
    }
  }

  // Panels are rebuilt when the layout changes, so their subscriptions go with
  // them; the chrome's own are kept.
  resetPanelListeners() {
    for (const event of ['change', 'log', 'stats', 'frame']) this.listeners.delete(event);
  }

  // ---- logging ------------------------------------------------------------

  log(text, severity = 'info', source = 'page') {
    const stamp = new Date(this.now());
    const time = stamp.toTimeString().slice(0, 8);
    const line = { time, severity, source, text: String(text), count: 1 };
    if (this.collapsed) {
      const last = this.logLines[this.logLines.length - 1];
      if (last && last.text === line.text && last.source === line.source && last.severity === line.severity) {
        last.count += 1;
        last.time = time;
        this.emit('log');
        return;
      }
    }
    this.logLines.push(line);
    if (this.logLines.length > 500) this.logLines.shift();
    if (severity === 'error' && this.pauseOnErrorFlag && !this.paused) {
      this.pause();
      this.log('paused on error', 'warning', 'console');
    }
    this.emit('log');
  }

  toast(message, kind = 'info') {
    if (!this.toastHost) return;
    showToast(this.toastHost, message, kind);
  }

  // ---- bridge helpers -----------------------------------------------------

  engineReady() { try { return this.bridge.ready(); } catch (error) { return false; } }
  pieces() { try { return this.bridge.pieces(); } catch (error) { return []; } }
  pieceCount() { try { return this.bridge.pieceCount(); } catch (error) { return 0; } }
  piece(index) { try { return this.bridge.piece(index); } catch (error) { return null; } }
  nodeCount() { try { return this.bridge.nodeCount(); } catch (error) { return 0; } }
  nodeName(index) { try { return this.bridge.nodeName(index); } catch (error) { return ''; } }
  catalogue() { try { return this.bridge.catalogue(); } catch (error) { return []; } }
  sceneName() { try { return this.scene.name || this.bridge.sceneName(); } catch (error) { return this.scene.name; } }
  stats() { return this.lastStats; }
  fps() { return this.lastStats && this.lastStats.fps > 0 ? Math.round(this.lastStats.fps) : 0; }

  // What the title bar says about the frame rate. A zero is not a frame rate, it
  // is a stopped loop, and "0 fps" in a title bar reads as a broken application
  // rather than as a paused one, so it says which it is.
  frameRateText() {
    // The phone's chrome is Arabic, so the state of the run says its name in
    // Arabic too; a title bar that mixes the two looks like two products.
    const arabic = this.isPhone();
    if (this.paused) return arabic ? 'متوقف' : 'paused';
    if (!this.lastStats) {
      if (this.engineReady()) return arabic ? 'جاهز' : 'ready';
      return arabic ? 'جارٍ التحميل' : 'engine loading';
    }
    const fps = this.fps();
    if (fps > 0) return `${fps} fps`;
    return arabic ? 'بيتقاس' : 'measuring';
  }
  selectedIndex() { return this.selectionIndex; }
  pieceName(index) {
    if (this.renamed.has(index)) return this.renamed.get(index);
    const piece = this.piece(index);
    return piece ? pieceName(piece) : `piece ${index + 1}`;
  }

  // The selection is a set with one focused member: the focused one is what the
  // single-value fields show, the set is what a command acts on.
  selectedIndices() {
    const alive = [...this.selectionSet].filter((i) => i >= 0 && i < this.pieceCount());
    if (alive.length !== this.selectionSet.size) this.selectionSet = new Set(alive);
    return alive.sort((a, b) => a - b);
  }

  selection() {
    const indices = this.selectedIndices();
    const index = indices.includes(this.selectionIndex) ? this.selectionIndex : (indices[indices.length - 1] ?? -1);
    if (index < 0) return { has: false, index: -1, count: 0, indices: [], x: 0, z: 0, turn: 0, scale: 1, mode: 'solid' };
    const piece = this.piece(index);
    if (!piece) return { has: false, index: -1, count: 0, indices: [], x: 0, z: 0, turn: 0, scale: 1, mode: 'solid' };
    return { has: true, count: indices.length, indices, ...piece };
  }

  // Centre of the selection, in world x/z: what Center pivot turns around.
  selectionCentre() {
    const indices = this.selectedIndices();
    if (indices.length === 0) return null;
    let x = 0;
    let z = 0;
    for (const index of indices) {
      const piece = this.piece(index);
      if (!piece) continue;
      x += piece.x;
      z += piece.z;
    }
    return { x: x / indices.length, z: z / indices.length };
  }

  // ---- the command context ------------------------------------------------

  makeContext() {
    const app = this;
    const ctx = {
      on: (event, fn) => app.on(event, fn),
      execute: (id) => app.registry.execute(id, ctx),
      toast: (message, kind) => app.toast(message, kind),
      log: (text, severity, source) => app.log(text, severity, source),

      // project and scene
      hasProject: () => !!app.project.name,
      project: () => app.project,
      projects: () => app.listProjects(),
      recentProjects: () => app.recentStore.read([]) || [],
      scenes: () => app.scenes(),
      dirty: () => app.dirty,
      newProject: () => app.newProjectDialog(),
      openProjectDialog: () => app.openProjectDialog(),
      openProject: (name) => app.openProject(name),
      newScene: () => app.newScene(),
      openScene: (scene) => app.openScene(scene),
      saveScene: () => app.saveScene(),
      saveSceneAs: () => app.saveSceneAs(),
      saveAll: () => app.saveAll(),
      importAssets: () => app.importAssets(),
      openBuildSettings: () => app.buildSettingsDialog(),
      openPreferences: (tab) => app.preferencesDialog(tab),
      openProjectSettings: () => app.projectSettingsDialog(),
      exitEditor: () => app.exitEditor(),

      // history and clipboard
      canUndo: () => app.undoStack.length > 0,
      canRedo: () => app.redoStack.length > 0,
      undo: () => app.undo(),
      redo: () => app.redo(),
      clipboard: () => app.clipboard,
      cut: () => app.cut(),
      copy: () => app.copy(),
      paste: () => app.paste(),
      duplicate: () => app.duplicate(),
      deleteSelection: () => app.deleteSelection(),
      focusSearch: () => app.focusSearch(),
      copySelectedPath: () => app.copySelectedPath(),

      // scene contents
      pieceCount: () => app.pieceCount(),
      pieces: () => app.pieces(),
      piece: (index) => app.piece(index),
      selectedIndex: () => app.selectionIndex,
      selection: () => app.selection(),
      select: (index, options) => app.select(index, options),
      selectAllPieces: () => app.selectAllPieces(),
      selectedIndices: () => app.selectedIndices(),
      selectionCentre: () => app.selectionCentre(),
      pivotMode: () => app.pivotMode,
      playing: () => app.playing,
      togglePlay: () => app.togglePlay(),
      togglePivot: () => app.togglePivot(),
      setParent: (index, parent) => app.setParent(index, parent),
      parentOf: (index) => app.parentOf(index),
      pingAsset: (path) => app.pingAsset(path),
      placeAssetPath: (path, name) => app.placeAssetPath(path, name),
      renameAsset: (name, next) => app.renameAsset(name, next),
      deleteAsset: (name) => app.deleteAsset(name),
      assetMenu: (anchor, entry) => app.assetContextMenu(anchor, entry),
      pieceName: (index) => app.pieceName(index),
      renamePiece: (index, name) => app.renamePiece(index, name),
      setTransform: (index, x, z, turn, scale) => app.setTransform(index, x, z, turn, scale),
      setTransformAt: (index, x, y, z, turn, scale) => app.setTransformAt(index, x, y, z, turn, scale),
      setPieceY: (index, y) => app.setPieceY(index, y),
      pieceActive: (index) => app.bridge.pieceActive(index),
      pieceVisible: (index) => app.bridge.pieceVisible(index),
      setPieceVisible: (index, on) => app.setPieceVisible(index, on),
      pieceLocked: (index) => app.locked.has(index),
      togglePieceLock: (index) => app.togglePieceLock(index),
      setPieceActive: (index, on) => app.setPieceActive(index, on),
      pieceColour: (index) => app.bridge.pieceColour(index),
      setPieceColour: (index, colour) => app.setPieceColour(index, colour),
      pieceLayer: (index) => app.bridge.pieceLayer(index),
      setPieceLayer: (index, layer) => app.setPieceLayer(index, layer),
      pieceY: (index) => app.pieceY(index),
      snapSelected: () => app.snapSelected(),
      setMode: (index, mode) => app.setMode(index, mode),
      createEmpty: () => app.createEmpty(),
      placeKind: (label) => app.placeKindByLabel(label),
      // Placing from the project browser on a phone: the sheet covers the whole
      // screen, so the piece lands behind it and the person cannot see what they
      // just did. Choosing a piece is a choice, the same way choosing a panel is:
      // the sheet closes and the scene they placed into is on screen.
      placeKindByLabel: (label) => {
        const result = app.placeKindByLabel(label);
        if (app.isPhone() && app.phonePanel === 'project') app.setPhonePanel('scene');
        return result;
      },
      placeAsset: (asset) => {
        const result = app.placeAsset(asset);
        if (app.isPhone() && app.phonePanel === 'project') app.setPhonePanel('scene');
        return result;
      },
      assets: () => app.assets,
      reimportAll: () => app.reimportAll(),
      nodeCount: () => app.nodeCount(),
      nodeName: (index) => app.nodeName(index),
      catalogue: () => app.catalogue(),

      // view and tools
      engineReady: () => app.engineReady(),
      statsError: () => app.statsError || '',
      tool: () => app.tool,
      setTool: (tool) => app.setTool(tool),
      space: () => app.space,
      toggleSpace: () => app.toggleSpace(),
      snap: () => app.snapOn,
      snapStep: () => app.snapStepValue,
      toggleSnap: () => app.toggleSnap(),
      angleSnap: () => app.angleOn,
      angleStep: () => app.angleStepValue,
      toggleAngleSnap: () => app.toggleAngleSnap(),
      snapAngle: (degrees) => (app.angleOn ? Math.round(degrees / app.angleStepValue) * app.angleStepValue : degrees),

      paused: () => app.paused,
      play: () => app.play(),
      pause: () => app.pause(),
      step: () => app.step(),
      focusSelection: () => app.focusSelection(),
      sceneName: () => app.sceneName(),

      // panels
      isPanelOpen: (panel) => isOpen(app.layout, panel),
      isPhone: () => app.isPhone(),
      toggleMenuDrawer: () => app.toggleMenuDrawer(),
      togglePanel: (panel) => app.togglePanel(panel),
      resetLayout: () => app.resetLayout(),
      openMenuAt: (root, anchor) => app.openMenuAt(root, anchor),
      focusInspector: (card) => app.focusInspector(card),

      // console
      logLines: () => app.logLines,
      clearLog: () => { app.logLines = []; app.emit('log'); },
      collapsed: () => app.collapsed,
      toggleCollapse: () => { app.collapsed = !app.collapsed; },
      pauseOnError: () => app.pauseOnErrorFlag,
      togglePauseOnError: () => { app.pauseOnErrorFlag = !app.pauseOnErrorFlag; },

      // drawing
      fps: () => app.fps(),
      frameRateText: () => app.frameRateText(),
      stats: () => app.lastStats,
      canvas: () => app.canvas,
      attachCanvas: (host) => app.attachCanvas(host),
      shortcutTable: () => app.shortcutTable(),

      // help
      showDocumentation: () => app.showDocumentation(),
      showCommandReference: () => app.showCommandReference(),
      showAbout: () => app.showAbout(),
    };
    return ctx;
  }

  // ---- pieces and mutation ------------------------------------------------

  snapshot() {
    return this.pieces().map((p) => ({ path: p.path, x: p.x, y: p.y || 0, z: p.z, turn: p.turn, scale: p.scale, mode: p.mode }));
  }

  pushHistory() {
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > 60) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  // The editor opens paused: a piece put down stays exactly where it was put until
  // play is pressed. Done once, as soon as the engine is up.
  pauseOnceReady() {
    if (this.pausedOnce || !this.engineReady()) return;
    this.pausedOnce = true;
    // The engine is NOT paused here. Pausing stops the frame's input and request
    // work as well as physics, so a paused editor is an editor where a drag does
    // nothing and a field does nothing: that was a real regression. Physics is
    // frozen by play/stop when play/stop ships, not by a blanket pause.
    // How far a finger may tip the view: 40 degrees down, 55 up. At 40 the ground
    // ahead is still in frame and the horizon has not gone; straight down is a
    // camera with nothing to build against.
    if (this.bridge.setPitchLimits) this.bridge.setPitchLimits(-40, 55);
    // A hidden tab draws nothing and simulates nothing. This is the phone in a
    // pocket, and it is the difference between a warm handset and a cold one.
    if (!this.hiddenWired) {
      this.hiddenWired = true;
      document.addEventListener('visibilitychange', () => {
        if (this.bridge.setHidden) this.bridge.setHidden(document.hidden ? 1 : 0);
        if (!document.hidden && this.bridge.requestFrame) this.bridge.requestFrame();
      });
    }
  }

  markDirty() {
    this.dirty = true;
    this.refresh();
  }

  async afterChange(before, { select } = {}) {
    await waitForApply(this.bridge, before, { timeoutMs: 6000 });
    if (select !== undefined) this.selectionIndex = select;
    this.selectionIndex = Math.min(this.selectionIndex, this.pieceCount() - 1);
    this.refresh();
  }

  select(index, { additive = false, range = false } = {}) {
    if (index < 0) {
      this.selectionSet.clear();
      this.selectionIndex = -1;
      this.bridge.deselect();
      this.refresh();
      return -1;
    }
    if (range && this.selectionIndex >= 0) {
      const from = Math.min(this.selectionIndex, index);
      const to = Math.max(this.selectionIndex, index);
      for (let i = from; i <= to; i += 1) this.selectionSet.add(i);
    } else if (additive) {
      if (this.selectionSet.has(index)) this.selectionSet.delete(index);
      else this.selectionSet.add(index);
    } else {
      this.selectionSet.clear();
      this.selectionSet.add(index);
    }
    this.selectionIndex = this.selectionSet.has(index) ? index : (this.selectedIndices()[0] ?? -1);
    // The engine holds one selection: it is the focused member, which is what
    // the marker in the viewport rings.
    this.bridge.select(this.selectionIndex);
    this.refresh();
    return this.selectionIndex;
  }

  selectAllPieces() {
    this.selectionSet = new Set(this.pieces().map((p) => p.index));
    this.selectionIndex = this.selectedIndices()[0] ?? -1;
    if (this.selectionIndex >= 0) this.bridge.select(this.selectionIndex);
    this.refresh();
    this.log(`selected ${this.selectionSet.size} piece(s)`, 'info', 'editor');
  }

  // ---- play and stop ---------------------------------------------------
  togglePlay() {
    if (this.playing) this.stopPlay();
    else this.startPlay();
  }

  startPlay() {
    if (this.playing) return false;
    const started = this.bridge.playStart ? this.bridge.playStart() : 0;
    if (!started) {
      this.log('play: the engine refused to start', 'error', 'editor');
      return false;
    }
    this.playing = true;
    // Nothing is being edited while the world moves, so the tool goes back to
    // selecting: a move tool that silently does nothing is worse than no tool.
    this.tool = 'select';
    this.refresh();
    this.log('play: simulation running, editing locked', 'info', 'editor');
    return true;
  }

  stopPlay() {
    if (!this.playing) return false;
    if (this.bridge.playStop) this.bridge.playStop();
    this.playing = false;
    this.refresh();
    this.log('stop: every piece is back where it was', 'info', 'editor');
    return true;
  }

  togglePivot() {
    this.pivotMode = this.pivotMode === 'pivot' ? 'center' : 'pivot';
    this.savePrefs();
    this.refresh();
    this.log(`pivot mode: ${this.pivotMode}`, 'info', 'editor');
  }

  renamePiece(index, name) {
    const clean = String(name || '').trim();
    if (clean === '') return;
    this.renamed.set(index, clean);
    this.refresh();
    this.log(`renamed piece ${index + 1} to ${clean}`, 'info', 'editor');
  }

  pingAsset(path) {
    if (!isOpen(this.layout, 'project')) this.togglePanel('project');
    const input = this.dockHost && this.dockHost.querySelector('.project .search');
    if (input) { input.value = baseNameOf(path); input.dispatchEvent(new Event('input')); input.focus(); }
    this.toast(`Pinged ${baseNameOf(path)}`, 'info');
  }

  renameAsset(name, next) {
    const asset = this.assets.find((a) => a.name === name);
    if (!asset) return;
    const clean = String(next || '').trim();
    if (clean === '') { this.toast('An asset needs a name', 'error'); return; }
    asset.name = clean;
    this.refresh();
    this.log(`renamed asset ${name} to ${clean}`, 'info', 'project');
  }

  deleteAsset(name) {
    const at = this.assets.findIndex((a) => a.name === name);
    if (at < 0) return;
    URL.revokeObjectURL(this.assets[at].url);
    this.assets.splice(at, 1);
    this.refresh();
    this.log(`removed asset ${name} from this session`, 'warning', 'project');
  }

  async placeAssetPath(path, name) {
    if (!path) { this.toast('That asset has no path', 'error'); return; }
    const before = this.bridge.applied();
    const wasCount = this.pieceCount();
    this.pushHistory();
    this.bridge.placePath(path);
    await waitForApply(this.bridge, before, { timeoutMs: 10000 });
    if (this.pieceCount() <= wasCount) {
      this.toast(this.bridge.placeError() || `${name || 'the asset'} did not land`, 'error');
      return;
    }
    this.selectionSet = new Set([this.pieceCount() - 1]);
    this.selectionIndex = this.pieceCount() - 1;
    this.markDirty();
    this.log(`dropped ${name || path} into the scene`, 'info', 'project');
  }

  parentOf(index) {
    try { return this.bridge.pieceParent(index); } catch (error) { return -1; }
  }

  // Reparent through the engine, which refuses a cycle.
  async setParent(index, parentIndex) {
    const before = this.bridge.applied();
    if (!this.bridge.setParent(index, parentIndex)) {
      this.toast('The engine refused that parent', 'error');
      return false;
    }
    await waitForApply(this.bridge, before, { timeoutMs: 5000 });
    const refused = this.bridge.placeResult() !== 1;
    if (refused) {
      this.toast(this.bridge.placeError() || 'That would make a node its own ancestor', 'error');
      return false;
    }
    this.markDirty();
    this.log(`moved piece ${index + 1} under ${parentIndex >= 0 ? `piece ${parentIndex + 1}` : 'the root'}`, 'info', 'editor');
    return true;
  }

  // A field edit applies to every selected piece. The delta between the old and
  // the new value is what moves each one, so three pieces at different places
  // all move by the same amount rather than collapsing onto one spot.
  async setTransform(index, x, z, turn, scale) {
    const before = this.bridge.applied();
    const indices = this.selectionSet.has(index) ? this.selectedIndices() : [index];
    if (this.refusesLocked(indices)) return;
    this.pushHistory();
    const anchor = this.piece(index);
    if (!anchor) { this.toast('هذه القطعة لم تعد موجودة', 'error'); return; }
    const dx = x - anchor.x;
    const dz = z - anchor.z;
    const dTurn = turn - anchor.turn;
    let moved = 0;
    for (const i of indices) {
      const piece = this.piece(i);
      if (!piece) continue;
      const targetScale = scale > 0 ? scale : piece.scale;
      if (this.bridge.setTransform(i, piece.x + dx, piece.z + dz, piece.turn + dTurn, targetScale)) moved += 1;
    }
    if (moved === 0) { this.toast('هذه القطعة لم تعد موجودة', 'error'); return; }
    await this.afterChange(before, { select: index });
    this.markDirty();
  }

  // The whole transform in one engine call. Two calls, one for X/Z and one for
  // Y, let the second overwrite the first: the engine still holds the old X
  // while the first edit is queued, so the piece jumps back. One call, one state.
  async setTransformAt(index, x, y, z, turn, scale) {
    const before = this.bridge.applied();
    const indices = this.selectionSet.has(index) ? this.selectedIndices() : [index];
    if (this.refusesLocked(indices)) return;
    this.pushHistory();
    const anchor = this.piece(index);
    if (!anchor) { this.toast('هذه القطعة لم تعد موجودة', 'error'); return; }
    const dx = x - anchor.x;
    const dz = z - anchor.z;
    const dTurn = turn - anchor.turn;
    let moved = 0;
    for (const i of indices) {
      const piece = this.piece(i);
      if (!piece) continue;
      const targetScale = scale > 0 ? scale : piece.scale;
      const targetY = i === index ? y : (this.bridge.pieceY ? this.bridge.pieceY(i) : y);
      if (this.bridge.setTransformAt(i, piece.x + dx, targetY, piece.z + dz, piece.turn + dTurn, targetScale)) moved += 1;
    }
    if (moved === 0) { this.toast('هذه القطعة لم تعد موجودة', 'error'); return; }
    await this.afterChange(before, { select: index });
    this.markDirty();
  }

  togglePieceLock(index) {
    if (this.locked.has(index)) this.locked.delete(index);
    else this.locked.add(index);
    this.refresh();
    this.log(this.locked.has(index) ? 'القطعة مقفولة: لا تُحرَّك ولا تُحذف' : 'القطعة غير مقفولة', 'info', 'editor');
  }

  // Every path that moves or deletes a piece asks this first, so a lock cannot be
  // walked around by using the inspector instead of the viewport.
  refusesLocked(indices) {
    const locked = indices.filter((i) => this.locked.has(i));
    if (locked.length === 0) return false;
    this.toast('القطعة مقفولة: افتح القفل من قائمة العناصر أولًا', 'error');
    return true;
  }

  // Section 5's Active state: a piece that is not active is not drawn and not
  // simulated. The engine holds the flag; this is the one path to it.
  async setPieceActive(index, on) {
    const before = this.snapshot();
    if (!this.bridge.setPieceActive(index, on)) { this.toast('هذه القطعة لم تعد موجودة', 'error'); return; }
    await this.afterChange(before, { select: index });
    this.markDirty();
    this.log(on ? 'القطعة مفعّلة' : 'القطعة غير مفعّلة: لا تُرسم ولا تُحاكى', 'info', 'editor');
  }

  // Hidden is not inactive: the piece is off the screen but still in the world.
  async setPieceVisible(index, on) {
    const before = this.snapshot();
    if (!this.bridge.setPieceVisible(index, on)) { this.toast('هذه القطعة لم تعد موجودة', 'error'); return; }
    await this.afterChange(before, { select: index });
    this.markDirty();
    this.log(on ? 'القطعة ظاهرة' : 'القطعة مخفيّة: لا تُرسم، لكنها ما زالت في العالم', 'info', 'editor');
  }

  async setPieceColour(index, colour) {
    const before = this.snapshot();
    if (!this.bridge.setPieceColour(index, colour)) { this.toast(this.bridge.nodeError ? this.bridge.nodeError() : 'لون غير صالح', 'error'); return; }
    await this.afterChange(before, { select: index });
    this.markDirty();
  }

  async setPieceLayer(index, layer) {
    const before = this.snapshot();
    if (!this.bridge.setPieceLayer(index, layer)) { this.toast('الطبقة من 0 إلى 31', 'error'); return; }
    await this.afterChange(before, { select: index });
    this.markDirty();
  }

  // The height of a piece, on its own. A piece that fell rests at one, and the
  // inspector edits it without disturbing X, Z, turn or scale.
  async setPieceY(index, y) {
    if (this.refusesLocked([index])) return;
    const before = this.snapshot();
    if (!this.bridge.setPieceY(index, y)) { this.toast('هذه القطعة لم تعد موجودة', 'error'); return; }
    await this.afterChange(before, { select: index });
    this.markDirty();
  }

  pieceY(index) {
    const piece = this.piece(index);
    return piece && typeof piece.y === 'number' ? piece.y : 0;
  }

  async snapSelected() {
    if (!this.selection().has) { this.toast('اختر قطعة أولاً', 'error'); return; }
    const before = this.bridge.applied();
    this.pushHistory();
    this.bridge.snapSelected();
    await this.afterChange(before);
    this.markDirty();
  }

  async setMode(index, mode) {
    const piece = this.piece(index);
    if (!piece) return;
    this.pushHistory();
    // By index first: the path-keyed call only finds a node whose name is exactly
    // that path, which stops being true once two instances share a model.
    const byIndex = this.bridge.setModeAt ? this.bridge.setModeAt(index, mode) : 0;
    if (!byIndex) this.bridge.setMode(piece.path, mode);
    await this.afterChange(this.bridge.applied(), { select: index });
    this.markDirty();
  }

  // The catalogue's labels are Arabic (طريق, سيارة); a command id is English. The
  // alias table is the join between them, and it is checked against the real
  // catalogue by the unit tests, so a piece that is renamed fails there rather
  // than as a button that does nothing.
  static CATALOGUE_ALIASES = {
    road: ['road', 'طريق'],
    pavement: ['pavement', 'kerb', 'رصيف'],
    markings: ['markings', 'خط طريق'],
    car: ['sedan', 'car', 'vehicle', 'سيارة'],
    building: ['farmhouse', 'house', 'building', 'store', 'مبنى'],
    lamp: ['lamp', 'light', 'عمود'],
  };

  async placeKindByLabel(label) {
    const aliases = (EditorApp.CATALOGUE_ALIASES[label] || [label]).map((a) => a.toLowerCase());
    const catalogue = this.catalogue();
    const entry = catalogue.find((k) => k.label === label)
      || catalogue.find((k) => aliases.some((alias) => k.path.toLowerCase().includes(alias) || k.label.toLowerCase().includes(alias)));
    if (!entry) { this.toast(`No piece called "${label}" in the catalogue`, 'error'); return; }
    const before = this.bridge.applied();
    const wasCount = this.pieceCount();
    this.pushHistory();
    // In front of the camera, the way a click on the bar places a piece: a piece
    // dropped at the world origin lands under the camera's feet and looks like
    // nothing happened.
    this.bridge.placePath(entry.path);
    await waitForApply(this.bridge, before, { timeoutMs: 8000 });
    const count = this.pieceCount();
    if (count <= wasCount) {
      this.toast(this.bridge.placeError() || 'The piece did not land', 'error');
      return;
    }
    // The piece that just landed is the selection: its row is lit in the tree
    // and its properties are in the inspector, so it can be moved straight away
    // instead of hunted for. Placing something and then losing it is the same
    // fault as placing it out of sight.
    this.selectPlaced(count - 1);
    this.markDirty();
    this.log(`placed ${label}`, 'info', 'engine');
  }

  async placeAsset(asset) {
    if (!asset || !asset.url) { this.toast('هذا الأصل غير محمّل في هذه الجلسة', 'error'); return; }
    const before = this.bridge.applied();
    this.pushHistory();
    this.bridge.placePath(asset.url);
    await waitForApply(this.bridge, before, { timeoutMs: 8000 });
    this.selectPlaced(this.pieceCount() - 1);
    this.markDirty();
  }

  // A placement makes its piece the selection: one member, focused, and the
  // engine told so the marker rings it.
  selectPlaced(index) {
    if (index < 0) return;
    this.selectionSet = new Set([index]);
    this.selectionIndex = index;
    this.bridge.select(index);
    this.refresh();
  }

  async createEmpty() {
    // "Create Empty" has no empty entity to create: the engine's entities are
    // models. It places the smallest catalogue piece instead, and says so.
    const catalogue = this.catalogue();
    if (catalogue.length === 0) { this.toast('The catalogue is empty', 'error'); return; }
    this.toast('The engine has no empty entity; placing the smallest catalogue piece instead', 'info');
    await this.placeKindByLabel(catalogue[0].label);
  }

  async deleteSelection() {
    const indices = this.selectedIndices();
    if (indices.length === 0) { this.toast('اختر قطعة أولاً', 'error'); return; }
    if (this.refusesLocked(indices)) return;
    const before = this.bridge.applied();
    this.pushHistory();
    // Highest index first: removing one shifts everything after it down.
    let removed = 0;
    for (const index of [...indices].sort((a, b) => b - a)) {
      if (this.bridge.removePiece(index)) removed += 1;
    }
    if (removed === 0) { this.toast('المحرك رفض حذف هذه القطعة', 'error'); return; }
    this.selectionSet.clear();
    this.selectionIndex = -1;
    await this.afterChange(before, { select: -1 });
    this.markDirty();
    this.log(`deleted ${removed} piece(s)`, 'warning', 'editor');
  }

  copy() {
    const piece = this.selection();
    if (!piece.has) { this.toast('اختر قطعة أولاً', 'error'); return; }
    this.clipboard = [{ path: piece.path, x: piece.x, z: piece.z, turn: piece.turn, scale: piece.scale, mode: piece.mode }];
    this.toast('تم النسخ', 'info');
    this.refresh();
  }

  async cut() {
    if (!this.selection().has) { this.toast('اختر قطعة أولاً', 'error'); return; }
    this.copy();
    await this.deleteSelection();
  }

  async paste() {
    if (!this.clipboard || this.clipboard.length === 0) { this.toast('الحافظة فارغة', 'error'); return; }
    const before = this.bridge.applied();
    this.pushHistory();
    for (const piece of this.clipboard) {
      this.bridge.placeAt(piece.path, piece.x + 1.5, piece.z + 1.5, piece.turn, piece.scale, piece.mode);
    }
    await waitForApply(this.bridge, before, { timeoutMs: 8000 });
    this.selectionIndex = this.pieceCount() - 1;
    this.markDirty();
  }

  async duplicate() {
    const piece = this.selection();
    if (!piece.has) { this.toast('اختر قطعة أولاً', 'error'); return; }
    this.clipboard = [{ path: piece.path, x: piece.x, z: piece.z, turn: piece.turn, scale: piece.scale, mode: piece.mode }];
    await this.paste();
  }

  // Place a street and wait until the last piece of it has landed. Waiting for
  // the shared applied counter returns after the first piece, which is how a
  // three-piece street came back as one row in the tree.
  async placeAll(pieces) {
    const list = pieces || [];
    if (list.length === 0) return;
    let last = 0;
    for (const piece of list) {
      this.placeSerial = (this.placeSerial || 0) + 1;
      last = this.placeSerial;
      this.bridge.placeAtId(piece.path, piece.x, piece.z, piece.turn, piece.scale, piece.mode, last);
    }
    const deadline = this.now() + 15000;
    let landed = false;
    while (this.now() < deadline) {
      if (this.bridge.appliedId(last)) { landed = true; break; }
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    if (!landed) this.log('a piece did not land while loading the street', 'warning', 'project');
    // A piece that fell rests at a height, and the save carries it. Placement
    // puts everything on the ground, so the height is applied after it lands.
    const first = this.pieceCount() - list.length;
    for (let i = 0; i < list.length; i += 1) {
      const y = Number(list[i].y) || 0;
      if (y !== 0) this.bridge.setPieceY(first + i, y);
    }
  }

  async restore(snapshot) {
    this.bridge.clearPieces();
    await this.placeAll(snapshot);
    this.selectionIndex = -1;
    this.selectionSet.clear();
    this.markDirty();
  }

  async undo() {
    if (this.undoStack.length === 0) return;
    const previous = this.undoStack.pop();
    this.redoStack.push(this.snapshot());
    await this.restore(previous);
    this.log('undo', 'info', 'editor');
  }

  async redo() {
    if (this.redoStack.length === 0) return;
    const next = this.redoStack.pop();
    this.undoStack.push(this.snapshot());
    await this.restore(next);
    this.log('redo', 'info', 'editor');
  }

  // ---- view and tools -----------------------------------------------------

  setTool(tool) {
    this.tool = tool;
    this.savePrefs();
    this.refresh();
  }

  toggleSpace() {
    this.space = this.space === 'local' ? 'world' : 'local';
    this.savePrefs();
    this.refresh();
  }

  toggleSnap() {
    this.snapOn = !this.snapOn;
    this.bridge.setSnap(this.snapOn);
    this.savePrefs();
    this.refresh();
    this.log(`grid snap ${this.snapOn ? 'on' : 'off'}`, 'info', 'editor');
  }

  toggleAngleSnap() {
    this.angleOn = !this.angleOn;
    this.savePrefs();
    this.refresh();
  }

  play() {
    this.paused = false;
    this.bridge.setPaused(false);
    this.refresh();
  }

  pause() {
    this.paused = true;
    this.bridge.setPaused(true);
    this.refresh();
  }

  step() {
    if (!this.paused) { this.toast('أوقف أولاً: الخطوة إطار واحد من حالة متوقفة', 'error'); return; }
    const ok = this.bridge.stepOnce();
    if (!ok) this.toast('The engine did not take the step', 'error');
  }

  focusSelection() {
    if (!this.selection().has) { this.toast('اختر قطعة أولاً', 'error'); return; }
    if (!this.bridge.focusSelected()) this.toast('The engine could not frame that piece', 'error');
  }

  snapAngle(degrees) { return this.ctx.snapAngle(degrees); }

  // ---- panels -------------------------------------------------------------

  panelContent(panel) {
    switch (panel) {
      case 'hierarchy': return renderHierarchy(this.ctx);
      case 'inspector': return renderInspector(this.ctx);
      case 'project': return renderProject(this.ctx);
      case 'console': return renderConsole(this.ctx);
      case 'profiler': return renderProfiler(this.ctx);
      case 'game': return renderGame(this.ctx);
      case 'scene': return renderScene(this.ctx);
      case 'documentation': return renderDocumentation(this.ctx);
      default: return null;
    }
  }

  attachCanvas(host) {
    if (!this.canvas) return;
    if (this.canvas.parentElement !== host) host.appendChild(this.canvas);
    this.canvas.classList.add('in-dock');
    this.resizeCanvas();
  }

  resizeCanvas() {
    if (!this.canvas) return;
    const rect = this.canvas.parentElement ? this.canvas.parentElement.getBoundingClientRect() : null;
    if (!rect || rect.width < 2 || rect.height < 2) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.floor(rect.width * ratio);
    const height = Math.floor(rect.height * ratio);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }

  togglePanel(panel) {
    this.layout = togglePanel(this.layout, panel, { family: ['hierarchy', 'inspector', 'project', 'console', 'profiler'] });
    this.saveLayout();
    this.rebuildDock();
    this.refresh();
    this.log(`${isOpen(this.layout, panel) ? 'opened' : 'closed'} ${PANEL_TITLES[panel] || panel}`, 'info', 'editor');
  }

  movePanel(panel, target, edge) {
    this.layout = movePanel(this.layout, panel, target, edge);
    this.saveLayout();
    this.rebuildDock();
    this.refresh();
  }

  floatPanel(panel) {
    if (!panel) return;
    this.layout = floatPanel(this.layout, panel, { x: 140, y: 120, w: 360, h: 280 });
    this.saveLayout();
    this.rebuildDock();
  }

  dockFloating(panel) {
    this.layout = dockPanel(this.layout, panel, 'scene', 'right');
    this.saveLayout();
    this.rebuildDock();
  }

  resetLayout() {
    this.layout = defaultLayout();
    this.saveLayout();
    this.rebuildDock();
    this.refresh();
    this.toast('تم إرجاع الترتيب إلى الافتراضي', 'info');
  }

  saveLayout() {
    this.layoutStore.save(serializeLayout(this.layout));
  }

  savePrefs() {
    this.prefsStore.save({
      tool: this.tool, space: this.space, snapOn: this.snapOn, snapStep: this.snapStepValue,
      angleOn: this.angleOn, angleStep: this.angleStepValue, buildTarget: this.buildTarget,
    });
  }

  // ---- chrome -------------------------------------------------------------

  refresh() {
    if (!this.workspace) return;
    this.pauseOnceReady();
    // The status line says what the world actually holds. It used to be a
    // sentence about what physics can do, which told a person nothing about the
    // scene in front of them.
    const physicsLine = this.workspace.querySelector('[data-physics]');
    if (physicsLine) {
      let bodies = 0;
      try { bodies = this.bridge.physicsBodies ? this.bridge.physicsBodies() : 0; } catch (error) { bodies = 0; }
      const running = this.playing ? 'تعمل' : 'ساكنة';
      physicsLine.textContent = bodies > 0 ? `الفيزياء ${running}: ${bodies} جسم` : 'الفيزياء: لا أجسام';
    }
    // Anything the panels changed may need a frame; the engine draws only when
    // something is different, so this is how a change that is not a camera move
    // or a piece still gets drawn.
    if (this.bridge.requestFrame) this.bridge.requestFrame();
    const title = buildTitleBar(this);
    const old = this.workspace.querySelector('.titlebar');
    if (old) old.replaceWith(title);
    const toolbar = buildToolbar(this);
    const oldToolbar = this.workspace.querySelector('.toolbar');
    if (oldToolbar) oldToolbar.replaceWith(toolbar);
    this.emit('change');
  }

  refreshDockOnly() {
    this.resizeCanvas();
  }

  rebuildDock() {
    if (this.placeTopChrome) this.placeTopChrome();
    if (!this.dockHost) return;
    this.resetPanelListeners();
    if (this.isPhone()) {
      // The scene stays mounted underneath whatever panel is on top: the engine
      // draws into one canvas, and a panel switch must not take the viewport
      // away from it.
      this.dockHost.textContent = '';
      const sceneLayer = el('div', { class: 'pane tabs phone-pane phone-scene' });
      const sceneBody = el('div', { class: 'pane-body' });
      sceneBody.appendChild(this.panelContent('scene'));
      sceneLayer.appendChild(sceneBody);
      this.dockHost.appendChild(sceneLayer);
      if (this.phonePanel !== 'scene') {
        const panel = el('div', { class: 'pane tabs phone-pane phone-sheet' });
        const body = el('div', { class: 'pane-body' });
        const content = this.panelContent(this.phonePanel);
        if (content) body.appendChild(content);
        panel.appendChild(body);
        this.dockHost.appendChild(panel);
      }
      this.paintPhoneTabs();
    } else {
      buildDock(this, this.dockHost);
    }
    this.refresh();
  }

  paintPhoneTabs() {
    if (!this.phoneTabs) return;
    for (const button of this.phoneTabs.querySelectorAll('.phone-tab')) {
      button.classList.toggle('on', button.dataset.panel === this.phonePanel);
    }
  }

  openMenuAt(root, anchor) {
    const button = [...this.workspace.querySelectorAll('.menu-root')].find((b) => b.textContent === root);
    if (button) button.click();
    else if (anchor) this.toast(`No ${root} menu in this build`, 'error');
  }

  focusInspector(card) {
    if (!isOpen(this.layout, 'inspector')) this.togglePanel('inspector');
    const node = this.dockHost.querySelector(`[data-focus="${card}"]`);
    if (node) node.scrollIntoView({ block: 'nearest' });
  }

  focusSearch() {
    const input = this.dockHost.querySelector('.panel-body .search');
    if (input) { input.focus(); input.select(); }
    else this.toast('لا لوحة مفتوحة فيها حقل بحث', 'error');
  }

  shortcutTable() {
    return this.registry.list().map((command) => {
      const state = this.registry.state(command.id, this.ctx);
      return {
        label: command.label, shortcut: this.registry.shortcutText(command.id),
        section: command.section || '', enabled: state.enabled, reason: state.reason || '',
      };
    });
  }

  // ---- keyboard -----------------------------------------------------------

  installKeyboard() {
    window.addEventListener('keydown', (event) => {
      const target = event.target;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');
      const resolved = this.registry.resolve(event);
      if (!resolved) {
        if (event.key === 'Escape' && this.closeMenus) this.closeMenus();
        return;
      }
      // A plain key typed into a field belongs to the field; a chord with Ctrl,
      // Alt or Meta belongs to the editor, because that is what the person meant.
      const chord = resolved.chord;
      if (typing && !chord.ctrl && !chord.meta && !chord.alt) return;
      const command = this.registry.get(resolved.id);
      if (!command) return;
      event.preventDefault();
      const result = this.registry.execute(resolved.id, this.ctx);
      if (!result.ok && result.reason) this.toast(result.reason, 'error');
    });
  }

  installStatsLoop() {
    this.statsTimer = setInterval(() => {
      try {
        const stats = this.bridge.stats();
        if (stats) {
          this.lastStats = stats;
          this.emit('stats');
        }
        // A piece can arrive from outside this editor: the page's piece bar, the
        // shop, an imported file. None of those go through the editor's own
        // placement path, so the tree and the inspector were showing the street
        // as it was before the piece landed. The engine's count is the truth, and
        // a change in it is a reason to repaint.
        if (this.bridge.pieceCount) {
          const count = this.bridge.pieceCount();
          if (this.lastPieceCount !== count) {
            this.lastPieceCount = count;
            this.refresh();
          }
        }
        // The same for where the selected piece is: a nudge, a drag or a snap
        // moves the piece in the engine, and the inspector's numbers were only
        // repainted when something else happened to ask. The panel now follows
        // the piece instead of the other way round.
        const selected = this.bridge.selected ? this.bridge.selected() : -1;
        if (selected >= 0 && this.bridge.piece) {
          const piece = this.bridge.piece(selected);
          if (piece) {
            const signature = `${selected}:${piece.x.toFixed(2)}:${piece.y.toFixed(2)}:${piece.z.toFixed(2)}:${piece.turn.toFixed(1)}:${piece.scale.toFixed(2)}:${piece.mode}`;
            if (this.lastPieceSignature !== signature) {
              this.lastPieceSignature = signature;
              this.refresh();
            }
          }
        }
      } catch (error) {
        // Not silent. A panel that goes blank because a bridge call failed is
        // how a number that is not there gets trusted; the reason is kept and
        // shown in الأرقام instead of swallowed.
        const reason = error && error.message ? error.message : String(error);
        if (this.statsError !== reason) {
          this.statsError = reason;
          this.emit('stats');
        }
      }
      if (this.gameOpen()) this.emit('frame');
      // The shop writes what he pressed into localStorage; it lands here, in
      // front of the camera and selected, the first moment the engine can take it.
      if (!this.shopAddsDrained && this.engineReady()) this.drainShopAdds();
    }, 500);
  }

  // A press of "أضف للمشروع" in the shop is a promise that something appears.
  // The shop cannot place anything itself: it is a different page with no engine.
  // So it leaves the piece here, and this drains that queue once the engine is up.
  async drainShopAdds() {
    this.shopAddsDrained = true;
    let queue = [];
    try { queue = JSON.parse(localStorage.getItem('nawah.pendingAdd') || '[]') || []; } catch (error) { queue = []; }
    if (!Array.isArray(queue) || queue.length === 0) return;
    const keep = [];
    for (const item of queue) {
      const path = item && (item.file || item.path);
      if (!path) { keep.push(item); continue; }
      try {
        await this.placeAssetPath(path, item.name);
        // Name it what the shop called it, not the uuid of its file: a piece
        // called "c0e96faa 80e9 422f" tells the person nothing.
        const at = this.pieceCount() - 1;
        if (item.name && at >= 0 && this.renamePiece) this.renamePiece(at, item.name);
        this.toast(`من المتجر: ${item.name || path}`, 'info');
      } catch (error) { keep.push(item); }
    }
    try { localStorage.setItem('nawah.pendingAdd', JSON.stringify(keep)); } catch (error) { /* private mode */ }
    if (keep.length) {
      const first = keep[0] || {};
      this.toast(`${first.name || 'قطعة من المتجر'} محتاجة تنزيل من Sketchfab قبل ما تنزل في المشهد`, 'warning');
    }
  }

  gameOpen() { return isOpen(this.layout, 'game'); }

  isPhone() { return this.phone; }

  // On a phone the tab strip and the toolbar live in the side drawer: two rows
  // of chrome at the top of a 390 px screen is most of the scene gone. Nothing
  // is dropped - the same buttons, in the drawer, one thumb away.
  placeTopChrome() {
    const bar = this.workspace && this.workspace.querySelector('.menubar');
    if (!bar || !this.topChrome) return;
    if (this.isPhone()) {
      if (this.topChrome.parentElement !== bar) bar.prepend(this.topChrome);
      // The store is the first thing in the drawer, above the tools and the
      // tabs: it is a destination, and he looked for it and did not find it.
      if (this.drawerStore && bar.firstChild !== this.drawerStore) bar.insertBefore(this.drawerStore, bar.firstChild);
      this.topChrome.classList.add('in-drawer');
    } else if (this.topChrome.parentElement !== this.workspace) {
      this.topChrome.classList.remove('in-drawer');
      this.workspace.insertBefore(this.topChrome, this.dockHost || null);
    } else {
      this.topChrome.classList.remove('in-drawer');
    }
  }

  setPhonePanel(panel) {
    this.phonePanel = panel;
    this.savePrefs();
    this.rebuildDock();
  }

  // The drawer, and the rules a drawer on a phone has to keep: choosing
  // something closes it, a tap outside closes it, and the back gesture closes it
  // instead of leaving the page.
  openDrawer() {
    const bar = this.workspace && this.workspace.querySelector('.menubar');
    if (!bar || bar.classList.contains('open')) return;
    bar.classList.add('open');
    this.drawerWasOpen = true;
    try { history.pushState({ drawer: true }, ''); } catch (error) { /* no history: fine */ }
    this.drawerOutside = (event) => {
      if (!bar.classList.contains('open')) return;
      if (bar.contains(event.target)) return;
      const toggle = event.target.closest && event.target.closest('.drawer-btn');
      if (toggle) return;
      this.closeDrawer();
    };
    this.drawerPop = () => { if (bar.classList.contains('open')) this.closeDrawer(); };
    // A tap anywhere that is not the drawer closes it. Registered late so the
    // press that opened it does not close it again.
    setTimeout(() => document.addEventListener('pointerdown', this.drawerOutside, true), 0);
    window.addEventListener('popstate', this.drawerPop);
  }

  closeDrawer() {
    const bar = this.workspace && this.workspace.querySelector('.menubar');
    if (!bar) return;
    bar.classList.remove('open');
    if (this.drawerOutside) { document.removeEventListener('pointerdown', this.drawerOutside, true); this.drawerOutside = null; }
    if (this.drawerPop) { window.removeEventListener('popstate', this.drawerPop); this.drawerPop = null; }
    if (this.drawerWasOpen) { this.drawerWasOpen = false; }
  }

  toggleMenuDrawer() {
    const bar = this.workspace && this.workspace.querySelector('.menubar');
    if (!bar) return;
    if (bar.classList.contains('open')) this.closeDrawer(); else this.openDrawer();
  }

  // ---- projects -----------------------------------------------------------

  readProjectStore() {
    try {
      const raw = JSON.parse(this.storage.getItem(PROJECT_KEY) || 'null');
      if (!raw || typeof raw !== 'object') return { order: [], byName: {} };
      return { order: Array.isArray(raw.order) ? raw.order : [], byName: raw.byName && typeof raw.byName === 'object' ? raw.byName : {} };
    } catch (error) {
      return { order: [], byName: {} };
    }
  }

  writeProjectStore(store) {
    try { this.storage.setItem(PROJECT_KEY, JSON.stringify(store)); return true; } catch (error) {
      this.log(`could not write the project store: ${error.message}`, 'error', 'storage');
      return false;
    }
  }

  listProjects() { return this.readProjectStore().order; }

  rememberRecent(name) {
    const recent = (this.recentStore.read([]) || []).filter((entry) => entry.name !== name);
    recent.unshift({ name, when: this.now() });
    this.recentStore.save(recent.slice(0, 10));
  }

  newProjectDialog() {
    const name = el('input', { class: 'text', value: `شارع-${this.listProjects().length + 1}`, 'aria-label': 'اسم المشروع' });
    const template = el('select', { class: 'text', 'aria-label': 'القالب' }, TEMPLATES.map((t) => el('option', { value: t, text: t })));
    const units = el('select', { class: 'text', 'aria-label': 'الوحدات' }, UNITS.map((u) => el('option', { value: u, text: u })));
    const renderer = el('select', { class: 'text', 'aria-label': 'واجهة التصيير' }, [
      el('option', { value: 'WebGL2', text: 'WebGL2 (هدف هذا البناء)' }),
      el('option', { value: 'WebGPU', text: 'WebGPU — غير مدمج في هذا المحرك', disabled: true }),
    ]);
    const folders = el('div', { class: 'folder-list', text: 'Assets/Scenes · Assets/Models · Assets/Textures · Assets/Materials · Assets/Animations · Assets/Audio · Assets/Prefabs · Assets/UI · Scripts · Settings · Builds · Cache' });
    const body = [
      el('div', { class: 'form-row' }, [el('label', { text: 'الاسم' }), name]),
      el('div', { class: 'form-row' }, [el('label', { text: 'القالب' }), template]),
      el('div', { class: 'form-row' }, [el('label', { text: 'الوحدات' }), units]),
      el('div', { class: 'form-row' }, [el('label', { text: 'المُصيّر' }), renderer]),
      el('div', { class: 'form-row column' }, [el('label', { text: 'المجلدات المنشأة' }), folders]),
      el('p', { class: 'hint', text: 'ملف المشروع يعيش في هذا المتصفح ويمكن تنزيله كملف .nawah.json واحد. لا مجلد على القرص تختاره: الصفحة لا تستطيع الكتابة عليه.' }),
    ];
    openModal(this, {
      title: 'مشروع جديد', body,
      actions: [
        { label: 'إلغاء', kind: 'ghost' },
        {
          label: 'أنشئ مشروعًا', kind: 'primary',
          run: () => {
            const chosen = name.value.trim();
            if (chosen === '') { this.toast('A project needs a name', 'error'); return false; }
            this.createProject(chosen, { template: template.value, units: units.value, renderer: renderer.value });
          },
        },
      ],
    });
  }

  async createProject(name, settings) {
    await this.ensureEngine();
    try {
      await this.createProjectInner(name, settings);
    } catch (error) {
      this.log(`creating ${name} failed part way: ${error.message}`, 'error', 'project');
      this.toast(`The project was created, but a step failed: ${error.message}`, 'error');
    } finally {
      // Whatever happened above, the person asked for a project and gets an
      // editor. Section 1: New Project creates it and opens the workspace.
      this.openWorkspace();
    }
  }

  // A new project opens on a street, not on a blank scene: a person who taps
  // "new project" on a phone must be able to touch something immediately. The
  // kinds come from the engine's own catalogue, so the pieces are real paths.
  starterStreet() {
    const kinds = this.bridge.catalogue ? this.bridge.catalogue() : [];
    if (!kinds || kinds.length < 2) return [];
    const pathOf = (i) => (kinds[i] && kinds[i].path) || '';
    const street = [
      { path: pathOf(0), x: 0, y: 0, z: 8, turn: 0, scale: 1, mode: 'solid' },
      { path: pathOf(0), x: 0, y: 0, z: 28, turn: 0, scale: 1, mode: 'solid' },
      { path: pathOf(1), x: 5.5, y: 0, z: 8, turn: 0, scale: 1, mode: 'solid' },
    ];
    if (kinds.length > 5) street.push({ path: pathOf(5), x: -6, y: 0, z: 18, turn: 0, scale: 1, mode: 'solid' });
    return street.filter((piece) => piece.path);
  }

  async createProjectInner(name, settings) {
    const store = this.readProjectStore();
    store.byName[name] = {
      name, schemaVersion: 2, pieces: [], savedAt: this.now(), settings,
    };
    if (!store.order.includes(name)) store.order.unshift(name);
    this.writeProjectStore(store);
    this.project = { name, path: `browser://projects/${name}.nawah.json`, schemaVersion: 2, pieces: [] };
    this.rememberRecent(name);
    // A new project has nothing to place, so there is nothing to wait for:
    // clearing the pieces is the engine's own call and it returns when it is done.
    this.bridge.clearPieces();
    this.selectionSet.clear();
    this.selectionIndex = -1;
    this.dirty = false;
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    // Seed the starter street and save it, so the project a person just made is
    // the same project they get when they open it again.
    const starter = this.starterStreet();
    this.project.pieces = starter;
    await this.placeAll(starter);
    const saved = this.readProjectStore();
    if (saved.byName[name]) {
      saved.byName[name].pieces = starter;
      saved.byName[name].savedAt = this.now();
      this.writeProjectStore(saved);
    }
    this.log(`created project ${name} (${settings.template}, ${settings.units}, ${settings.renderer})`, 'info', 'project');
    // No tour here. A person who pressed "أنشئ مشروعًا" wants to see the street
    // they just made, not a slideshow over it.
  }

  openProjectDialog() {
    const projects = this.listProjects();
    const body = projects.length === 0
      ? [el('p', { class: 'hint', text: 'لا مشاريع محفوظة في هذا المتصفح بعد.' })]
      : projects.map((name) => el('button', {
        class: 'btn wide left', text: name,
        onclick: () => { this.openProject(name); this.closeModal(); },
      }));
    openModal(this, { title: 'فتح مشروع', body, actions: [{ label: 'إلغاء', kind: 'ghost' }] });
  }

  closeModal() {
    // Every backdrop, not the first one: a second dialog used to survive a
    // close that looked like it worked.
    const backdrops = this.modalHost ? [...this.modalHost.querySelectorAll('.modal-backdrop')] : [];
    for (const backdrop of backdrops) backdrop.remove();
    if (backdrops.length === 0) return;
  }

  async openProject(name) {
    await this.ensureEngine();
    try {
      await this.openProjectInner(name);
    } catch (error) {
      this.log(`opening ${name} failed part way: ${error.message}`, 'error', 'project');
      this.toast(`That project opened with a fault: ${error.message}`, 'error');
      this.openWorkspace();
    }
  }

  async openProjectInner(name) {
    const store = this.readProjectStore();
    const project = store.byName[name];
    if (!project) { this.toast(`No project called "${name}"`, 'error'); return; }
    if (project.schemaVersion !== 2) { this.upgradeRequired(project); return; }
    this.project = { name: project.name, path: `browser://projects/${name}.nawah.json`, schemaVersion: project.schemaVersion, pieces: project.pieces || [] };
    this.rememberRecent(name);
    this.bridge.clearPieces();
    let pieces = project.pieces || [];
    // A project saved empty before the starter street existed would open blank.
    // Heal it once: seed, save, and open on a street.
    if (pieces.length === 0) {
      pieces = this.starterStreet();
      if (pieces.length) {
        project.pieces = pieces;
        store.byName[name].pieces = pieces;
        store.byName[name].savedAt = this.now();
        this.writeProjectStore(store);
        this.log(`opened ${name} empty: seeded the starter street`, 'info', 'project');
      }
    }
    await this.placeAll(pieces);
    this.selectionIndex = -1;
    this.dirty = false;
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.openWorkspace();
    this.log(`opened project ${name}: ${(project.pieces || []).length} piece(s)`, 'info', 'project');
    this.refresh();
  }

  saveScene() {
    if (!this.project.name) {
      // No project open is not a reason to save nothing. A person who places
      // three pieces and presses Ctrl+S expects them to be somewhere when they
      // come back, so the scene becomes the first free street and is saved
      // under that name - and it says which name, out loud.
      const store = this.readProjectStore();
      let n = 1;
      while (store.byName[`شارع ${n}`]) n += 1;
      this.project.name = `شارع ${n}`;
      this.log(`no project was open: saving this scene as ${this.project.name}`, 'info', 'project');
    }
    const store = this.readProjectStore();
    const pieces = this.snapshot();
    store.byName[this.project.name] = {
      ...(store.byName[this.project.name] || {}),
      name: this.project.name, schemaVersion: 2, pieces, savedAt: this.now(),
    };
    if (!store.order.includes(this.project.name)) store.order.unshift(this.project.name);
    if (!this.writeProjectStore(store)) return;
    this.project.pieces = pieces;
    this.dirty = false;
    this.rememberRecent(this.project.name);
    this.refresh();
    this.log(`saved ${this.project.name}: ${pieces.length} piece(s)`, 'info', 'project');
    this.toast('تم حفظ المشهد', 'info');
  }

  saveSceneAs() {
    if (!this.getModule()) { this.toast('المحرك لا يزال يُحمَّل', 'error'); return; }
    const name = el('input', { class: 'text', value: this.project.name ? `${this.project.name}-نسخة` : 'شارع', 'aria-label': 'حفظ باسم' });
    openModal(this, {
      title: 'حفظ المشهد باسم', body: [el('div', { class: 'form-row' }, [el('label', { text: 'الاسم' }), name])],
      actions: [
        { label: 'إلغاء', kind: 'ghost' },
        { label: 'حفظ', kind: 'primary', run: () => {
          const chosen = name.value.trim();
          if (!chosen) { this.toast('المشهد يحتاج اسماً', 'error'); return false; }
          this.project.name = chosen;
          this.saveScene();
        } },
      ],
    });
  }

  saveAll() {
    const before = this.dirty;
    const name = this.project.name;
    this.saveScene();
    // Only claim it if it happened: a save that failed writes an error line and
    // says so, and "Everything saved" over a failed write is a lie the person
    // finds out about when their work is gone.
    if (this.dirty || (!name && !this.project.name)) {
      this.toast('لم يُحفظ شيء: مخزن المشاريع رفض الكتابة', 'error');
      return;
    }
    this.toast(before ? 'تم حفظ الكل' : 'كل شيء محفوظ بالفعل', 'info');
  }

  newScene() {
    const make = () => {
      this.project.name = '';
      this.dirty = true;
      this.selectionIndex = -1;
      this.undoStack.length = 0;
      this.redoStack.length = 0;
      this.bridge.clearPieces();
      this.log('new empty scene', 'info', 'project');
      this.refresh();
    };
    if (this.dirty) {
      openModal(this, {
        title: 'تغييرات غير محفوظة', body: [el('p', { text: 'هذا المشهد فيه تغييرات غير محفوظة.' })],
        actions: [
          { label: 'إلغاء', kind: 'ghost' },
          { label: 'احفظ أولاً', run: () => { this.saveScene(); make(); } },
          { label: 'تجاهل', kind: 'danger', run: make },
        ],
      });
      return;
    }
    make();
  }

  scenes() {
    const current = this.currentScenePath();
    return [
      { name: 'street kit', path: 'scenes/street-kit.nawah', current: current === 'scenes/street-kit.nawah' },
      { name: 'empty street', path: 'scenes/empty.nawah', current: current === 'scenes/empty.nawah' },
    ];
  }

  currentScenePath() {
    const params = new URLSearchParams(window.location.search);
    return params.get('scene') || 'scenes/street-kit.nawah';
  }

  openScene(scene) {
    if (!scene || !scene.path) { this.toast('That scene has no file path', 'error'); return; }
    this.log(`opening ${scene.path}: the engine loads a scene at start up`, 'info', 'project');
    const url = new URL(window.location.href);
    url.searchParams.set('scene', scene.path);
    window.location.href = url.toString();
  }

  importAssets() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.glb,.gltf,.nawah.json';
    input.multiple = true;
    input.addEventListener('change', () => {
      for (const file of input.files || []) {
        if (file.name.endsWith('.nawah.json')) { this.importProjectFile(file); continue; }
        const url = URL.createObjectURL(file);
        this.assets.push({ name: file.name, size: file.size, url });
        this.log(`imported ${file.name} (${Math.round(file.size / 1024)} KB)`, 'info', 'project');
      }
      this.refresh();
    });
    input.click();
  }

  importProjectFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result));
        const pieces = Array.isArray(data.pieces) ? data.pieces : [];
        const store = this.readProjectStore();
        const name = data.name || file.name.replace(/\.nawah\.json$/, '');
        store.byName[name] = { name, schemaVersion: 2, pieces, savedAt: this.now() };
        if (!store.order.includes(name)) store.order.unshift(name);
        this.writeProjectStore(store);
        this.openProject(name);
      } catch (error) {
        this.projectErrorState(file.name, error.message);
      }
    };
    reader.readAsText(file);
  }

  reimportAll() {
    this.log(`reimport: ${this.assets.length} asset(s) in this session`, 'info', 'project');
    this.toast('الأصول تُقرأ من الملفات التي استوردتها؛ والصفحة لا تستطيع إعادة قراءة مجلد', 'info');
  }

  exitEditor() {
    const leave = () => { this.workspace.hidden = true; this.showLauncher(); };
    if (this.dirty) {
      openModal(this, {
        title: 'تغييرات غير محفوظة', body: [el('p', { text: 'هذا المشهد فيه تغييرات غير محفوظة. أتخرج على أي حال؟' })],
        actions: [
          { label: 'إلغاء', kind: 'ghost' },
          { label: 'احفظ واخرج', run: () => { this.saveScene(); leave(); } },
          { label: 'خروج', kind: 'danger', run: leave },
        ],
      });
      return;
    }
    leave();
  }

  // The context menu section 7 lists, on an asset in the project panel. An item
  // the browser cannot do is disabled with the reason rather than left out.
  assetContextMenu(anchor, entry) {
    const rect = anchor.getBoundingClientRect();
    const items = [
      ['إعادة تسمية', true, () => {
        const next = window.prompt('Asset name', entry.name);
        if (next !== null) this.renameAsset(entry.name, next);
      }, 'The name this session knows the file by'],
      ['تكرار (ضع نسخة)', !!entry.path, () => this.placeKindByLabel(entry.path || entry.name), 'ضع نسخة أخرى أمام الكاميرا'],
      ['إعادة استيراد', true, () => { this.reimportAll(); }, 'أعد قراءة الملف الذي استوردته'],
      ['انسخ المسار', true, () => { this.copyText(entry.path || entry.name); }, 'انسخ مسار الأصل'],
      ['حذف', entry.imported === true, () => this.deleteAsset(entry.name), entry.imported ? 'Remove it from this session' : 'قطعة من البناء لا يمكن حذفها من الصفحة'],
      ['إظهار في مدير الملفات', false, () => {}, 'صفحة المتصفح لا تستطيع فتح مدير الملفات'],
    ];
    const menu = el('div', { class: 'menu-panel', role: 'menu', style: `left:${Math.round(rect.left)}px;top:${Math.round(rect.bottom + 2)}px` });
    for (const [label, enabled, run, reason] of items) {
      menu.appendChild(el('button', {
        class: `menu-item${enabled ? '' : ' disabled'}`, role: 'menuitem', 'aria-disabled': enabled ? 'false' : 'true',
        title: enabled ? '' : reason,
        onclick: (event) => {
          event.stopPropagation();
          if (!enabled) { this.toast(reason, 'error'); return; }
          run();
          menu.remove();
        },
      }, [
        el('span', { class: 'menu-label', text: label }),
        enabled ? null : el('span', { class: 'menu-why', text: reason }),
      ]));
    }
    document.body.appendChild(menu);
    const close = (event) => {
      if (menu.contains(event.target)) return;
      menu.remove();
      document.removeEventListener('click', close, true);
    };
    setTimeout(() => document.addEventListener('click', close, true), 0);
  }

  copyText(text) {
    try {
      navigator.clipboard.writeText(text);
      this.toast(`Copied ${text}`, 'info');
    } catch (error) { this.toast(`Clipboard refused: ${error.message}`, 'error'); }
  }

  copySelectedPath() {
    const piece = this.selection();
    if (!piece.has) { this.toast('اختر قطعة أولاً', 'error'); return; }
    this.copyText(piece.path);
  }

  // ---- settings dialogs ---------------------------------------------------

  preferencesDialog(tab) {
    const snapStep = el('input', { class: 'text', type: 'number', step: '0.05', min: '0.05', value: String(this.snapStepValue), 'aria-label': 'خطوة المحاذاة على الشبكة' });
    const angleStep = el('input', { class: 'text', type: 'number', step: '1', min: '1', max: '90', value: String(this.angleStepValue), 'aria-label': 'خطوة محاذاة الزاوية' });
    const rows = this.registry.list().filter((c) => this.registry.shortcutText(c.id));
    const list = el('div', { class: 'rebind-list' });
    for (const command of rows) {
      const label = el('span', { class: 'rebind-shortcut', text: this.registry.shortcutText(command.id) });
      const button = el('button', {
        class: 'btn small', text: 'إعادة الربط',
        onclick: () => {
          button.textContent = 'Press keys…';
          const capture = (event) => {
            event.preventDefault();
            if (event.key === 'Escape') { window.removeEventListener('keydown', capture, true); button.textContent = 'إعادة الربط'; return; }
            const parts = [];
            if (event.ctrlKey) parts.push('Ctrl');
            if (event.altKey) parts.push('Alt');
            if (event.shiftKey) parts.push('Shift');
            if (event.metaKey) parts.push('Meta');
            if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return;
            parts.push(event.key.length === 1 ? event.key.toUpperCase() : event.key);
            window.removeEventListener('keydown', capture, true);
            const result = this.registry.bind(command.id, parts.join('+'));
            if (!result.ok) { this.toast(result.reason, 'error'); button.textContent = 'إعادة الربط'; return; }
            this.keymapStore.save(this.registry.overridesSnapshot());
            label.textContent = this.registry.shortcutText(command.id);
            button.textContent = 'إعادة الربط';
            this.log(`rebound ${command.label} to ${parts.join('+')}${result.displaced ? `, replacing ${result.displaced.label}` : ''}`, 'info', 'editor');
            this.refresh();
          };
          window.addEventListener('keydown', capture, true);
        },
      });
      list.appendChild(el('div', { class: 'rebind-row' }, [
        el('span', { class: 'rebind-label', text: command.label }), label, button,
      ]));
    }
    openModal(this, {
      title: tab === 'editor' ? 'Editor Preferences' : 'Preferences', wide: true,
      body: [
        el('div', { class: 'form-row' }, [el('label', { text: 'خطوة محاذاة الشبكة (م)' }), snapStep]),
        el('div', { class: 'form-row' }, [el('label', { text: 'خطوة محاذاة الزاوية (°)' }), angleStep]),
        el('div', { class: 'form-row column' }, [el('label', { text: 'الاختصارات (القسم ١٣)' }), list]),
        el('p', { class: 'hint', text: 'التخطيط والتفضيل والاختصار المُعاد ربطه تُكتب في هذا المتصفح بعد توقف قصير، فسحب الفاصل لا يكتب مع كل حركة.' }),
      ],
      actions: [
        { label: 'إغلاق', kind: 'ghost' },
        { label: 'تطبيق', kind: 'primary', run: () => {
          const snap = Number(snapStep.value);
          const angle = Number(angleStep.value);
          if (!Number.isFinite(snap) || snap <= 0) { this.toast('The snap step must be a number above zero', 'error'); return false; }
          if (!Number.isFinite(angle) || angle <= 0) { this.toast('The angle step must be a number above zero', 'error'); return false; }
          this.snapStepValue = snap;
          this.angleStepValue = angle;
          this.savePrefs();
          this.refresh();
        } },
      ],
    });
  }

  buildSettingsDialog() {
    const target = el('select', { class: 'text', 'aria-label': 'هدف البناء' }, [
      el('option', { value: 'web', text: 'الويب (WebAssembly، هذا البناء)' }),
      el('option', { value: 'android', text: 'Android (arm64-v8a)' }),
    ]);
    const quality = el('select', { class: 'text', 'aria-label': 'الجودة' }, [
      el('option', { value: 'release', text: 'Release' }),
      el('option', { value: 'debug', text: 'Debug' }),
    ]);
    openModal(this, {
      title: 'إعدادات البناء',
      body: [
        el('div', { class: 'form-row' }, [el('label', { text: 'المنصة' }), target]),
        el('div', { class: 'form-row' }, [el('label', { text: 'الإعداد' }), quality]),
        el('p', { class: 'hint', text: 'الإعدادات محفوظة. البناء غير متاح في محرر الويب: الصفحة لا تستطيع تشغيل emcc، وزر البناء معطّل لهذا السبب بدل أن لا يفعل شيئًا بصمت.' }),
      ],
      actions: [
        { label: 'إغلاق', kind: 'ghost' },
        { label: 'احفظ الإعدادات', kind: 'primary', run: () => {
          this.buildTarget = `${target.value}/${quality.value}`;
          this.savePrefs();
          this.log(`build settings: ${this.buildTarget}`, 'info', 'build');
          this.toast('Build settings saved', 'info');
        } },
      ],
    });
  }

  projectSettingsDialog() {
    const store = this.readProjectStore();
    const settings = (store.byName[this.project.name] || {}).settings || { template: '3D', units: UNITS[0], renderer: 'WebGL2' };
    openModal(this, {
      title: 'إعدادات المشروع',
      body: [
        el('div', { class: 'form-row' }, [el('label', { text: 'المشروع' }), el('b', { text: this.project.name || '—' })]),
        el('div', { class: 'form-row' }, [el('label', { text: 'القالب' }), el('b', { text: settings.template })]),
        el('div', { class: 'form-row' }, [el('label', { text: 'الوحدات' }), el('b', { text: settings.units })]),
        el('div', { class: 'form-row' }, [el('label', { text: 'المُصيّر' }), el('b', { text: settings.renderer })]),
        el('div', { class: 'form-row' }, [el('label', { text: 'مخطط الملف' }), el('b', { text: `v${this.project.schemaVersion}` })]),
      ],
      actions: [{ label: 'إغلاق', kind: 'ghost' }],
    });
  }

  // ---- help ---------------------------------------------------------------

  showDocumentation() {
    if (!isOpen(this.layout, 'documentation')) this.togglePanel('documentation');
    const rows = SECTION_13.map(([chord, id, where]) => {
      const command = this.registry.get(id);
      const bound = command ? this.registry.shortcutText(id) : '—';
      return el('tr', {}, [
        el('td', { class: 'kbd-cell', text: chord }),
        el('td', { text: command ? command.label : `(missing: ${id})` }),
        el('td', { class: 'kbd-cell', text: bound }),
        el('td', { text: where }),
      ]);
    });
    const table = el('table', { class: 'table' }, [
      el('thead', {}, [el('tr', {}, [
        el('th', { text: 'المستند' }), el('th', { text: 'الأمر' }), el('th', { text: 'مرتبط بـ' }), el('th', { text: 'السياق' }),
      ])]),
      el('tbody', {}, rows),
    ]);
    openModal(this, {
      title: 'التوثيق — اختصارات القسم ١٣', wide: true,
      body: [
        el('p', { class: 'hint', text: 'جدول الاختصارات في المستند بجانب ما يستجيب له هذا البناء فعلاً. أي صف يختلف عمود «مربوط بـ» فيه أُعيد ربطه من التفضيلات.' }),
        table,
      ],
      actions: [{ label: 'إغلاق', kind: 'ghost' }],
    });
  }

  showCommandReference() {
    const rows = this.registry.list().map((command) => {
      const state = this.registry.state(command.id, this.ctx);
      return el('tr', { class: state.enabled ? '' : 'off' }, [
        el('td', { class: 'kbd-cell', text: command.id }),
        el('td', { text: command.label }),
        el('td', { class: 'kbd-cell', text: this.registry.shortcutText(command.id) || '—' }),
        el('td', { text: command.section || '' }),
        el('td', { class: state.enabled ? 'ok' : 'why', text: state.enabled ? 'ready' : state.reason }),
      ]);
    });
    openModal(this, {
      title: `Command reference — ${this.registry.list().length} commands`, wide: true,
      body: [el('table', { class: 'table' }, [
        el('thead', {}, [el('tr', {}, [
          el('th', { text: 'المعرّف' }), el('th', { text: 'الأمر' }), el('th', { text: 'الاختصار' }),
          el('th', { text: 'القسم' }), el('th', { text: 'الحالة' }),
        ])]),
        el('tbody', {}, rows),
      ])],
      actions: [{ label: 'إغلاق', kind: 'ghost' }],
    });
  }

  showAbout() {
    openModal(this, {
      title: 'عن نواة',
      body: [
        el('p', { text: 'Nawah — a game engine written by hand: OpenGL ES 3, no engine library, no maths library.' }),
        el('div', { class: 'kv' }, [el('span', { text: 'البناء' }), el('b', { text: 'web (WebAssembly)' })]),
        el('div', { class: 'kv' }, [el('span', { text: 'مواصفة الواجهة' }), el('b', { text: 'الأقسام ١–٤ و١٣، الدفعة الأولى' })]),
        el('div', { class: 'kv' }, [el('span', { text: 'التخزين' }), el('b', { text: this.persistent ? 'this browser' : 'this session only (storage blocked)' })]),
      ],
      actions: [{ label: 'إغلاق', kind: 'ghost' }],
    });
  }

  // ---- first run ----------------------------------------------------------

  async start() {
    this.buildShell();
    // The engine is not running yet, on purpose: the launcher and the tour are
    // plain DOM, and nothing of the engine exists until a person enters the
    // workspace. See ensureEngine().
    await this.runSplash();
    this.showLauncher();
  }

  // The one door to the engine. Called by the tap that enters the workspace,
  // never at page load. Idempotent: the page's own start function is.
  async ensureEngine() {
    if (this.engineReady()) return true;
    if (this.engineStarting) return this.engineStarting;
    const start = window.nawahStartEngine;
    if (typeof start !== 'function') {
      this.log('the engine starter is missing from the page', 'error', 'startup');
      return false;
    }
    this.engineStarting = (async () => {
      const started = this.now();
      try {
        await start();
      } catch (error) {
        this.log(`the engine did not start: ${error && error.message ? error.message : error}`, 'error', 'startup');
        this.engineStarting = 0;
        return false;
      }
      // callMain returns as soon as the engine has been entered; the engine's
      // own ready flag is what says the scene is up.
      while (this.now() - started < 30000) {
        if (this.engineReady()) {
          // The piece bar's chips are built from the catalogue, which only
          // answers once the engine is up. The page's first attempt gave up
          // long ago, so ask again now.
          if (typeof window.__nawahBuildPieceBar === 'function') window.__nawahBuildPieceBar();
          this.refresh();
          return true;
        }
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
      this.log('the engine was started but never reported ready', 'error', 'startup');
      return false;
    })();
    return this.engineStarting;
  }

  buildShell() {
    this.root.classList.add('nawah-editor');
    this.splash = el('div', { class: 'splash', role: 'status' }, [
      el('div', { class: 'splash-mark', html: icon('entity-new', { size: 34 }) }),
      el('h1', { text: 'nawah' }),
      el('div', { class: 'splash-version', text: 'المحرر · الأقسام ١–٤ و١٣' }),
      el('div', { class: 'splash-bar' }, [el('div', { class: 'splash-fill' })]),
      el('div', { class: 'splash-step', text: 'فحص الإعدادات' }),
    ]);
    this.launcher = el('div', { class: 'launcher', hidden: true });
    this.workspace = el('div', { class: 'workspace', hidden: true });
    this.modalHost = el('div', { class: 'modal-host' });
    this.toastHost = el('div', { class: 'toast-host' });
    this.root.append(this.splash, this.launcher, this.workspace, this.modalHost, this.toastHost);
    this.canvas = document.getElementById('canvas');
    // The scene's touch model lives in one place: one finger on a piece moves
    // it, one finger on the ground pans, two fingers pan and zoom.
    this.gestures = attachSceneGestures(this);
    // The outline and the three arrows on whatever is selected. It draws over
    // the frame and reads the engine's own box for the piece, so it is a tool
    // over the scene rather than part of it.
    this.gizmo = attachGizmo(this);
    if (this.gizmo && this.gizmo.start) this.gizmo.start();

    // The engine's own lines: stderr from the C++ arrives here, and so does a
    // page error. That is what makes the console panel show the engine talking
    // rather than a list this file made up.
    const severityOf = (text) => (/error|failed|could not|refus/i.test(text) ? 'error'
      : /warn|skip|missing|stopped/i.test(text) ? 'warning' : 'info');
    const original = { log: console.log, warn: console.warn, error: console.error };
    window.addEventListener('nawah-log', (event) => {
      const text = String(event.detail || '');
      this.log(text, severityOf(text), 'engine');
    });
    // The engine reports its frame rate every frame. That is a fact worth having
    // in the profiler, not five hundred lines a second in the console, so the
    // per-frame lines are counted and only the first of a run is written.
    let frameLines = 0;
    const perFrame = /^(nawah|engine): [\d.]+ fps|^(nawah|engine): passes:/;
    for (const level of ['log', 'warn', 'error']) {
      const base = original[level];
      console[level] = (...args) => {
        const text = args.map((a) => (typeof a === 'string' ? a : String(a))).join(' ');
        if (/^(nawah|engine):/.test(text)) {
          if (perFrame.test(text)) {
            frameLines += 1;
            if (frameLines === 1) this.log(text, 'info', 'engine');
          } else {
            this.log(text, severityOf(text), 'engine');
          }
        }
        base.apply(console, args);
      };
    }
    window.addEventListener('error', (event) => this.log(`${event.message} (${event.filename}:${event.lineno})`, 'error', 'page'));
    window.addEventListener('unhandledrejection', (event) => this.log(String(event.reason), 'error', 'page'));
  }

  async runSplash() {
    const fill = this.splash.querySelector('.splash-fill');
    const step = this.splash.querySelector('.splash-step');
    const steps = [
      ['قراءة ملف الإعدادات', () => this.prefsStore.read({}) !== undefined],
      ['فحص مخزن المشاريع', () => Array.isArray(this.listProjects())],
      ['فحص مخطط الملف', () => this.project.schemaVersion === 2],
      // The engine is not loaded at this point and must not be: the splash
      // checks the DOM-side stores and stops there.
      ['تجهيز اللوحة', () => true],
    ];
    for (let i = 0; i < steps.length; i += 1) {
      const [label, check] = steps[i];
      step.textContent = label;
      const started = this.now();
      let ok = false;
      while (this.now() - started < 8000) {
        try { if (check()) { ok = true; break; } } catch (error) { /* keep waiting */ }
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
      if (!ok) {
        step.textContent = `${label}: did not finish`;
        this.log(`startup step failed: ${label}`, 'error', 'startup');
      }
      fill.style.width = `${Math.round(((i + 1) / steps.length) * 100)}%`;
    }
    await new Promise((resolve) => setTimeout(resolve, 220));
    this.splash.classList.add('gone');
  }

  showLauncher() {
    this.launcher.hidden = false;
    // The tour does not open over the launcher. It used to, and its backdrop
    // covered all three launcher buttons: the first thing a person did when they
    // opened the editor did nothing at all. The launcher comes up ready and
    // untouched, the tour has its own button on it, and a first-time visitor
    // still gets the tour once - inside the workspace, over the thing it is
    // explaining, instead of over the way in.
    this.pendingTour = !(this.prefsStore.read({}) || {}).tourSeen && !this.tourShown;
    this.launcher.textContent = '';
    const recent = (this.recentStore.read([]) || []).slice(0, 5);
    const stats = this.lastStats;
    this.launcher.append(
      el('div', { class: 'launcher-head' }, [
        el('span', { class: 'brand-mark', html: icon('entity-new', { size: 22 }) }),
        el('div', {}, [
          el('h1', { text: 'Nawah' }),
          el('div', { class: 'sub', text: 'مشغّل المشاريع' }),
        ]),
        el('span', { class: 'grow' }),
        el('span', { class: 'chip', text: stats ? `${Math.round(stats.fps)} fps` : 'المحرك خامل' }),
      ]),
      el('div', { class: 'launcher-actions' }, [
        el('button', { class: 'btn primary big', text: 'مشروع جديد', onclick: () => this.newProjectDialog() }),
        el('button', { class: 'btn big', text: 'فتح مشروع', onclick: () => this.openProjectDialog() }),
        el('button', { class: 'btn big', text: 'أمثلة', onclick: () => this.openSample() }),
        el('button', { class: 'btn big', text: 'التوثيق', onclick: () => this.showCommandReference() }),
        el('button', { class: 'btn big', text: 'جولة', title: 'جولة قصيرة في المحرر', onclick: () => this.welcomeTour({ force: true }) }),
      ]),
      el('div', { class: 'launcher-section' }, [
        el('h2', { text: 'المشاريع الأخيرة' }),
        recent.length === 0
          ? el('p', { class: 'hint', text: 'لم يُفتح شيء بعد. «مشروع جديد» ينشئ واحدًا في هذا المتصفح.' })
          : el('div', { class: 'recent-list' }, recent.map((entry) => el('button', {
            class: 'recent', onclick: () => this.openProject(entry.name),
          }, [
            el('span', { class: 'row-label', text: entry.name }),
            el('span', { class: 'row-note', text: new Date(entry.when).toLocaleString() }),
          ]))),
      ]),
      el('div', { class: 'launcher-section' }, [
        el('h2', { text: 'المحرك' }),
        // Every row here says something true and says it in Arabic. The engine
        // has not been started at the launcher - that is the design - so the
        // state row says exactly that instead of leaving the state to a chip in
        // the corner and three labels with nothing a person could read beside
        // them.
        el('div', { class: 'kv' }, [el('span', { text: 'الحالة' }), el('b', { text: 'خامل · لم يُطلب تشغيله بعد' })]),
        el('div', { class: 'kv' }, [el('span', { text: 'المشهد' }), el('b', { text: this.bridge.sceneName() || this.currentScenePath() || 'لم يُفتح مشهد بعد' })]),
        el('div', { class: 'kv' }, [el('span', { text: 'المُصيّر' }), el('b', { text: 'OpenGL ES 3 / WebGL2' })]),
        el('div', { class: 'kv' }, [el('span', { text: 'التخزين' }), el('b', { text: this.persistent ? 'هذا المتصفح' : 'هذه الجلسة فقط · التخزين محجوب' })]),
      ]),
      el('div', { class: 'launcher-foot' }, [
        el('span', { text: 'جاهز' }),
        el('span', { class: 'grow' }),
        el('button', { class: 'btn ghost small', text: 'تخطٍّ إلى مساحة العمل', onclick: () => this.openWorkspace() }),
      ]),
    );
  }

  openSample() {
    const name = 'شارع-نموذج';
    this.createProject(name, { template: '3D', units: UNITS[0], renderer: 'WebGL2' });
  }

  // Shown once, ever, and at the launcher rather than over a scene: the first
  // visit is the only time a person needs it. tourSeen is written when the tour
  // closes by any route - تخط, تم, the ✕, Escape or a tap outside it.
  welcomeTour(options) {
    const force = !!(options && options.force);
    // A tour already on screen is not opened twice, whatever asked for it.
    if (this.tourOpen) return false;
    const prefs = this.prefsStore.read({}) || {};
    // Once ever, and once per page load: showLauncher() runs on more than one
    // path, and two scheduled tours stacked two backdrops. Closing the front one
    // then left the other one on screen, which is a skip button that does
    // nothing. This flag is the guard that makes that impossible.
    if (!force && (prefs.tourSeen || this.tourShown)) return false;
    this.tourShown = true;
    this.tourOpen = true;
    const steps = [
      ['المشهد', 'لوحة المشهد هي العالم الذي تعدّله. اسحب للنظر، ومرّر للتحرك، واضغط على قطعة لتحديدها.'],
      ['العناصر', 'كل قطعة تضعها تظهر في قائمة العناصر على اليسار، وفوقها عُقد ملف المشهد نفسه.'],
      ['الخصائص', 'لوحة الخصائص تحرّر القطعة المحددة: الموضع والدوران والحجم والأشكال الثلاثة التي يعرفها المحرك.'],
      ['المشروع', 'لوحة المشروع تحمل المشاهد وقطع الشارع؛ والضغط على واحدة يضعها.'],
      ['السجل', 'السجل يعرض ما يقوله المحرك: ما حُمّل، وما فشل، ولماذا.'],
    ];
    let at = 0;
    let modal = null;
    // The tour closes the dialog it opened, not "the first backdrop in the host".
    const finish = () => { this.tourOpen = false; this.markTourSeen(); if (modal) modal.close(); else this.closeModal(); };
    const body = el('div', { class: 'tour' });
    const paint = () => {
      body.textContent = '';
      const [title, text] = steps[at];
      body.append(
        el('div', { class: 'tour-step', text: `${at + 1} / ${steps.length}` }),
        el('h3', { text: title }),
        el('p', { text }),
        el('div', { class: 'tour-actions' }, [
          el('button', { class: 'btn ghost', text: 'تخطٍّ', onclick: finish }),
          el('button', {
            class: 'btn primary', text: at === steps.length - 1 ? 'تم' : 'التالي',
            onclick: () => {
              at += 1;
              if (at >= steps.length) { finish(); return; }
              paint();
            },
          }),
        ]),
      );
    };
    paint();
    modal = openModal(this, { title: 'مرحبًا بك في المحرر', body: [body], onClose: () => { this.tourOpen = false; this.markTourSeen(); } });
    return true;
  }

  markTourSeen() {
    this.prefsStore.save({ ...(this.prefsStore.read({}) || {}), tourSeen: true });
  }

  projectErrorState(path, message) {
    this.launcher.hidden = true;
    this.workspace.hidden = true;
    const box = el('div', { class: 'screen-state error' }, [
      el('h2', { text: 'تعذّر فتح المشروع' }),
      el('p', { class: 'mono', text: path }),
      el('pre', { class: 'mono', text: message }),
      el('div', { class: 'row-actions' }, [
        el('button', { class: 'btn', text: 'افتح السجل', onclick: () => this.showCommandReference() }),
        el('button', { class: 'btn', text: 'حاول الإصلاح', onclick: () => {
          this.log(`repair attempted on ${path}`, 'warning', 'project');
          this.showLauncher();
        } }),
      ]),
    ]);
    this.root.appendChild(box);
    this.log(`project error: ${path}: ${message}`, 'error', 'project');
  }

  upgradeRequired(project) {
    openModal(this, {
      title: 'ترقية مطلوبة',
      body: [
        el('p', { text: `"${project.name}" was written with file schema v${project.schemaVersion}; this build reads v2.` }),
        el('p', { class: 'hint', text: 'تُؤخذ نسخة قبل أي تغيير، فيبقى الملف القديم بعد الترقية.' }),
      ],
      actions: [
        { label: 'إلغاء', kind: 'ghost' },
        { label: 'انسخ ثم رقِّ', kind: 'primary', run: () => {
          const store = this.readProjectStore();
          const entry = store.byName[project.name];
          store.byName[`${project.name} (v${project.schemaVersion} backup)`] = { ...entry, name: `${project.name} (backup)` };
          entry.schemaVersion = 2;
          this.writeProjectStore(store);
          this.log(`upgraded ${project.name} to schema v2 with a backup`, 'warning', 'project');
          this.openProject(project.name);
        } },
      ],
    });
  }

  // ---- the workspace ------------------------------------------------------

  async openWorkspace() {
    // Every way into the workspace comes through here, including "skip to the
    // workspace" from the launcher, so this is where the engine is brought up.
    // It is idempotent: createProject and openProject have already asked.
    await this.ensureEngine();
    if (this.tourTimer) { clearTimeout(this.tourTimer); this.tourTimer = 0; }
    // pendingTour is left alone here on purpose: it is the first-visit flag the
    // end of this function reads, to open the tour over the workspace. Clearing
    // it here is what kept a first-time visitor from ever seeing the tour once
    // it stopped opening over the launcher.
    if (!this.workspace.dataset.built) {
      this.workspace.dataset.built = '1';
      this.workspace.textContent = '';
      const menuBar = buildMenuBar(this);
      const toolbar = buildToolbar(this);
      this.dockHost = el('div', { class: 'dock' });
      const status = el('div', { class: 'statusbar' }, [
        el('span', { text: 'نواة · الأقسام ١–٤ و١٣' }),
        el('span', { class: 'grow' }),
        el('span', { text: `${this.registry.list().length} أمرًا` }),
        el('span', { text: `${this.registry.list().filter((c) => this.registry.shortcutText(c.id)).length} اختصارًا` }),
      ]);
      this.phoneTabs = el('div', { class: 'phone-tabs', role: 'tablist' }, [
        ['scene', 'المشهد'], ['hierarchy', 'العناصر'], ['inspector', 'الخصائص'],
        ['project', 'المشروع'], ['console', 'السجل'], ['game', 'اللعبة'],
      ].map(([panel, label]) => el('button', {
        class: 'phone-tab', 'data-panel': panel, role: 'tab', text: label,
        onclick: () => this.setPhonePanel(panel),
      })));
      // The tabs and the toolbar are one block, so a phone can hand the whole
      // block to the drawer and give the scene the top of the screen back.
      this.topChrome = el('div', { class: 'top-chrome' }, [toolbar, this.phoneTabs]);
      // Choosing a panel or a tool is a choice: the drawer closes behind it.
      this.topChrome.addEventListener('click', (event) => {
        if (!this.isPhone()) return;
        if (event.target.closest('.phone-tab, .tb-btn')) setTimeout(() => this.closeDrawer(), 0);
      });
      this.workspace.append(buildTitleBar(this), buildStatusLine(), menuBar, this.topChrome, this.dockHost, status);
      this.placeTopChrome();
      this.installKeyboard();
      this.installStatsLoop();
      this.rebuildDock();
      window.addEventListener('resize', () => {
        const phone = window.innerWidth <= 1024;
        if (phone !== this.phone) { this.phone = phone; this.rebuildDock(); }
        this.resizeCanvas();
      });
      window.addEventListener('beforeunload', () => {
        this.layoutStore.flush();
        this.prefsStore.flush();
        this.keymapStore.flush();
        this.recentStore.flush();
      });
      if (!this.persistent) this.log('storage is blocked in this browser: the layout will not survive a reload', 'warning', 'storage');
    }
    this.launcher.hidden = true;
    this.workspace.hidden = false;
    this.rebuildDock();
    this.refresh();
    // First visit only, and now over the workspace it explains rather than over
    // the launcher it used to cover.
    if (this.pendingTour) {
      this.pendingTour = false;
      setTimeout(() => { if (!this.workspace.hidden) this.welcomeTour(); }, 400);
    }
  }
}

// The page calls this once the engine module is on the page.
export function mountEditor({ getModule, root = document.body }) {
  const app = new EditorApp({ getModule, root });
  window.nawahEditor = app;
  return app;
}
