// The one place that talks to the engine.
//
// The page and the phone both reach the engine through the C functions in
// api/Nawah.h; this wraps the same calls for the editor so no panel has to know
// an export name. Everything here returns plain data, which is what lets the
// panels be tested without a browser: pass a stand-in module and the same code
// runs.
//
// A request that changes the scene is a request the engine applies between
// frames (see api/Nawah.h): the caller waits for NawahApplied() to move before
// reading the result back, so the interface never shows a position the engine
// has not taken yet.

export function createBridge(getModule) {
  const module = () => {
    const m = getModule();
    if (!m) throw new Error('the engine module is not loaded');
    return m;
  };

  const has = (name) => {
    try {
      const m = getModule();
      return !!m && typeof m[`_${name}`] === 'function';
    } catch (error) {
      return false;
    }
  };

  const num = (name, ...args) => {
    const m = module();
    const fn = m[`_${name}`];
    if (typeof fn !== 'function') throw new Error(`the engine does not export ${name}`);
    return fn(...args);
  };

  const str = (name, ...args) => {
    const m = module();
    if (typeof m.ccall === 'function') {
      return m.ccall(name, 'string', args.map((a) => (typeof a === 'number' ? 'number' : 'string')), args);
    }
    const fn = m[`_${name}`];
    return typeof fn === 'function' ? fn(...args) : '';
  };

  // A string argument cannot go straight into an export: the C side wants a
  // pointer, and ccall is what turns a JavaScript string into one. Every call
  // that passes a path goes through here.
  const call = (name, ret, types, args) => {
    const m = module();
    if (typeof m.ccall !== 'function') throw new Error('the engine module has no ccall');
    return m.ccall(name, ret, types, args);
  };

  const statsBuffer = { ptr: 0 };

  return {
    has,
    ready() { return has('NawahReady') ? num('NawahReady') === 1 : false; },
    sceneName() { return has('NawahSceneName') ? str('NawahSceneName') : ''; },
    lastError() { return has('NawahLastError') ? str('NawahLastError') : ''; },
    missingCount() { return has('NawahMissingCount') ? num('NawahMissingCount') : 0; },
    missingReport() { return has('NawahMissingReport') ? str('NawahMissingReport') : ''; },

    // Twelve numbers, in the order api/Nawah.h and FillStats agree on.
    stats() {
      if (!has('NawahStats')) return null;
      const m = module();
      if (!statsBuffer.ptr) statsBuffer.ptr = num('NawahStatsBuffer');
      const count = num('NawahStats', statsBuffer.ptr, 12);
      if (count < 12 || !m.HEAPF64) return null;
      const base = statsBuffer.ptr >> 3;
      const at = (i) => m.HEAPF64[base + i];
      return {
        fps: at(0), loadMs: at(1), triangles: at(2), drawCalls: at(3), vertices: at(4),
        textures: at(5), camera: [at(6), at(7), at(8)], sun: [at(9), at(10), at(11)],
      };
    },

    // ---- the pieces the scene holds -------------------------------------
    pieceCount() { return has('NawahPieceCount') ? num('NawahPieceCount') : 0; },
    piece(index) {
      if (!has('NawahPiecePath')) return null;
      // An index with nothing behind it is not a piece standing at the origin:
      // the engine answers with an empty path, and reporting x 0.00 z 0.00 for it
      // is what made a stale selection look like a piece dropped on the origin.
      const piecePath = str('NawahPiecePath', index);
      if (!piecePath) return null;
      return {
        index,
        path: str('NawahPiecePath', index),
        mode: has('NawahPieceMode') ? str('NawahPieceMode', index) : 'solid',
        x: has('NawahPieceX') ? num('NawahPieceX', index) : 0,
        y: has('NawahPieceY') ? num('NawahPieceY', index) : 0,
        z: has('NawahPieceZ') ? num('NawahPieceZ', index) : 0,
        turn: has('NawahPieceTurn') ? num('NawahPieceTurn', index) : 0,
        scale: has('NawahPieceScale') ? num('NawahPieceScale', index) : 1,
      };
    },
    pieces() {
      const out = [];
      const count = this.pieceCount();
      for (let i = 0; i < count; i += 1) {
        const piece = this.piece(i);
        if (piece) out.push(piece);
      }
      return out;
    },

    // The scene file's own nodes, which the editor shows but does not own.
    nodeCount() { return has('NawahNodeCount') ? num('NawahNodeCount') : 0; },
    nodeName(index) { return has('NawahNodeName') ? str('NawahNodeName', index) : ''; },

    catalogue() {
      if (!has('NawahPieceKindCount')) return [];
      const count = num('NawahPieceKindCount');
      const out = [];
      for (let i = 0; i < count; i += 1) {
        out.push({ kind: i, label: str('NawahPieceKindLabel', i), path: str('NawahPieceKindPath', i) });
      }
      return out;
    },

    // ---- selection -------------------------------------------------------
    selected() { return has('NawahSelected') ? num('NawahSelected') - 1 : -1; },
    select(index) {
      if (has('NawahSelectIndex')) return num('NawahSelectIndex', index) - 1;
      if (has('NawahSelectByName')) {
        const piece = this.piece(index);
        return piece ? num('NawahSelectByName', piece.path) - 1 : -1;
      }
      return -1;
    },
    deselect() { if (has('NawahDeselect')) num('NawahDeselect'); },

    // ---- changing what is selected or any piece --------------------------
    removePiece(index) { return has('NawahRemovePiece') ? num('NawahRemovePiece', index) : 0; },
    setTransform(index, x, z, turn, scale) {
      return has('NawahSetPieceTransform') ? num('NawahSetPieceTransform', index, x, z, turn, scale) : 0;
    },
    // A piece has a height now that physics can drop one. The whole transform
    // goes through the taller call when the engine has it, and the old call
    // stays as the fallback so an older build still works.
    setTransformAt(index, x, y, z, turn, scale) {
      if (has('NawahSetPieceTransformAt')) return num('NawahSetPieceTransformAt', index, x, y, z, turn, scale);
      return this.setTransform(index, x, z, turn, scale);
    },
    // Section 5's Active state, and the colour and layer the inspector edits.
    pieceActive(index) { return has('NawahPieceActive') ? num('NawahPieceActive', index) : 1; },
    setPieceActive(index, on) { return has('NawahSetPieceActive') ? num('NawahSetPieceActive', index, on ? 1 : 0) : 0; },
    pieceVisible(index) { return has('NawahPieceVisible') ? num('NawahPieceVisible', index) : 1; },
    setPieceVisible(index, on) { return has('NawahSetPieceVisible') ? num('NawahSetPieceVisible', index, on ? 1 : 0) : 0; },
    pieceColour(index) { return has('NawahPieceColour') ? str('NawahPieceColour', index) : ''; },
    setPieceColour(index, colour) { return has('NawahSetPieceColour') ? call('NawahSetPieceColour', 'number', ['number', 'string'], [index, colour || '']) : 0; },
    pieceLayer(index) { return has('NawahPieceLayer') ? num('NawahPieceLayer', index) : 0; },
    setPieceLayer(index, layer) { return has('NawahSetPieceLayer') ? num('NawahSetPieceLayer', index, layer) : 0; },
    setPieceY(index, y) {
      return has('NawahSetPieceY') ? num('NawahSetPieceY', index, y) : 0;
    },
    pieceY(index) { return has('NawahPieceY') ? num('NawahPieceY', index) : 0; },
    nudge(dx, dz) { return has('NawahNudge') ? num('NawahNudge', dx, dz) : 0; },
    turn(degrees) { return has('NawahTurn') ? num('NawahTurn', degrees) : 0; },
    snapSelected() { return has('NawahSnapSelected') ? num('NawahSnapSelected') : 0; },
    setSnap(on) { return has('NawahSetSnap') ? num('NawahSetSnap', on ? 1 : 0) : 0; },
    snap() { return has('NawahSnap') ? num('NawahSnap') === 1 : false; },
    setMode(path, mode) {
      return has('NawahSetNodeMode') ? call('NawahSetNodeMode', 'number', ['string', 'string'], [path, mode]) : 0;
    },
    // By index, because a path is not an identity: two pieces of the same model
    // share it, and a piece added from the shop is placed by path. The name-keyed
    // call stays for the shell's own buttons.
    setModeAt(index, mode) {
      // call, not num: the second argument is a string, and the numeric helper
      // coerces it to a number, which the engine then reads as an empty mode.
      return has('NawahSetPieceMode') ? call('NawahSetPieceMode', 'number', ['number', 'string'], [index, mode]) : 0;
    },
    modeAt(index) { return has('NawahPieceMode') ? str('NawahPieceMode', index) : 'solid'; },
    nodeMode(path) { return has('NawahNodeMode') ? str('NawahNodeMode', path) : 'solid'; },

    // ---- placing ---------------------------------------------------------
    placeKind(kind) { return has('NawahPlaceKind') ? num('NawahPlaceKind', kind, 0, 0, 0, 0) : 0; },
    placePath(path) {
      return has('NawahPlaceInFront') ? call('NawahPlaceInFront', 'number', ['string'], [path]) : 0;
    },
    placeAt(path, x, z, turn, scale, mode) {
      return has('NawahPlaceAt')
        ? call('NawahPlaceAt', 'number', ['string', 'number', 'number', 'number', 'number', 'string'],
               [path, x, z, turn, scale, mode || 'solid'])
        : 0;
    },
    // Placed in the air, which is how a piece is put down when the point is to
    // watch it fall: y is the height the piece is placed at.
    placeAtHeight(path, x, y, z, turn, scale, mode) {
      return has('NawahPlaceAtHeight')
        ? call('NawahPlaceAtHeight', 'number', ['string', 'number', 'number', 'number', 'number', 'number', 'string'],
               [path, x, y, z, turn, scale, mode || 'physical'])
        : 0;
    },
    applied() { return has('NawahApplied') ? num('NawahApplied') : 0; },
    // Place one piece and know when THIS piece landed. The applied counter moves
    // when anything lands, so a load that waits on it moves on after the first
    // piece and paints a tree of one row over three pieces.
    placeAtId(path, x, z, turn, scale, mode, id) {
      return has('NawahPlaceAtId')
        ? call('NawahPlaceAtId', 'number', ['string', 'number', 'number', 'number', 'number', 'string', 'number'],
               [path, x, z, turn, scale, mode || 'solid', id])
        : this.placeAt(path, x, z, turn, scale, mode);
    },
    appliedId(id) { return has('NawahAppliedId') ? num('NawahAppliedId', id) : 0; },
    placeResult() { return has('NawahPlaceResult') ? num('NawahPlaceResult') : 0; },
    placeError() { return has('NawahPlaceError') ? str('NawahPlaceError') : ''; },
    clearPieces() { if (has('NawahClearPieces')) num('NawahClearPieces'); },

    // ---- the run ---------------------------------------------------------
    setPaused(on) { if (has('NawahSetPaused')) num('NawahSetPaused', on ? 1 : 0); },
    // Idle: how many frames the engine has drawn, a request for one more, and the
    // switch that stops everything while the tab is hidden.
    framesDrawn() { return has('NawahFramesDrawn') ? num('NawahFramesDrawn') : 0; },
    requestFrame() { if (has('NawahRequestFrame')) num('NawahRequestFrame'); },
    setHidden(on) { if (has('NawahSetHidden')) num('NawahSetHidden', on ? 1 : 0); },
    // What the device tier chose, and what it costs, so the page can show the
    // person a number instead of a guess.
    // Multisampling as two facts: what the tier asked for, and what the context
    // says it got. A page that printed the ask as if it were the answer was
    // claiming a setting the device never gave.
    contextSamples() { return has('NawahContextSamples') ? num('NawahContextSamples') : -1; },
    antialiasAsked() { return has('NawahAntialiasAsked') ? num('NawahAntialiasAsked') : -1; },
    qualityTier() { return has('NawahQualityTier') ? num('NawahQualityTier') : null; },
    shadowBytes() { return has('NawahShadowBytes') ? num('NawahShadowBytes') : null; },
    textureBytes() { return has('NawahTextureBytes') ? num('NawahTextureBytes') : null; },
    memoryReport() { return has('NawahMemoryReport') ? str('NawahMemoryReport') : null; },
    // Play runs the simulation; stop puts every piece back exactly as it was.
    physicsOn() { return has('NawahPhysicsOn') ? num('NawahPhysicsOn') === 1 : false; },
    physicsBodies() { return has('NawahPhysicsBodyCount') ? num('NawahPhysicsBodyCount') : 0; },
    physicsSteps() { return has('NawahPhysicsSteps') ? num('NawahPhysicsSteps') : 0; },
    setPhysics(on) { if (has('NawahSetPhysics')) num('NawahSetPhysics', on ? 1 : 0); },
    playing() { return has('NawahPlaying') ? num('NawahPlaying') === 1 : false; },
    playStart() { return has('NawahPlayStart') ? num('NawahPlayStart') : 0; },
    playStop() { return has('NawahPlayStop') ? num('NawahPlayStop') : 0; },
    stepOnce() { return has('NawahStepOnce') ? num('NawahStepOnce') : 0; },
    focusSelected() { return has('NawahFocusSelected') ? num('NawahFocusSelected') : 0; },
    setParent(index, parentIndex) {
      return has('NawahSetPieceParent') ? num('NawahSetPieceParent', index, parentIndex) : 0;
    },
    pieceParent(index) { return has('NawahPieceParent') ? num('NawahPieceParent', index) : -1; },
    recenter() { if (has('NawahInputRecenter')) num('NawahInputRecenter'); },
    // ---- scene gestures ---------------------------------------------------
    // Picking and dragging are the engine's own: NawahPickAt casts a ray from
    // the camera through a normalised device point, NawahDragTo moves the
    // selected piece to the ground under one. Both go through ccall, because a
    // raw export call with a float argument is what gave "no piece named".
    // Where a screen point meets the ground, in metres. Two of these give the
    // drag its movement: the difference between them, not the point itself.
    groundAt(ndcX, ndcY) {
      if (!has('NawahGroundAt') || !has('NawahGroundPointBuffer')) return null;
      const m = module();
      if (!m || !m.HEAPF64) return null;
      const ptr = num('NawahGroundPointBuffer');
      if (!ptr) return null;
      if (!num('NawahGroundAt', ndcX, ndcY)) return null;
      const base = ptr >> 3;
      return { x: m.HEAPF64[base], y: m.HEAPF64[base + 1], z: m.HEAPF64[base + 2] };
    },
    pickAt(ndcX, ndcY) { return has('NawahPickAt') ? num('NawahPickAt', ndcX, ndcY) : 0; },
    dragTo(ndcX, ndcY) { return has('NawahDragTo') ? num('NawahDragTo', ndcX, ndcY) : 0; },
    // Where the selection is on screen, in canvas pixels. The gesture layer
    // keeps the grab offset from this, so a dragged piece does not jump its
    // centre to the finger on the first move.
    // NawahSelectedScreen takes no arguments and answers 1 when the selection is
    // on screen. Calling it with the buffer and a count - which is what this did
    // - made the whole thing read as "not visible", and a dragged piece then had
    // no grab offset and jumped to the finger.
    // ---- the box on the selected piece, and the arrows that stretch it -----
    // Six numbers: the selected piece's box in the world, min xyz then max xyz.
    // The gizmo draws the outline and the arrows from this, so what a person
    // sees round a piece is the box the engine itself collides with.
    selectedBox() {
      if (!has('NawahSelectedBoxWorld') || !has('NawahSelectedBoxBuffer')) return null;
      const m = module();
      if (!m || !m.HEAPF64) return null;
      const ptr = num('NawahSelectedBoxBuffer');
      if (!ptr) return null;
      if (!num('NawahSelectedBoxWorld')) return null;
      const base = ptr >> 3;
      return {
        min: { x: m.HEAPF64[base], y: m.HEAPF64[base + 1], z: m.HEAPF64[base + 2] },
        max: { x: m.HEAPF64[base + 3], y: m.HEAPF64[base + 4], z: m.HEAPF64[base + 5] },
      };
    },
    // A world point in normalised device coordinates, or null when it is behind
    // the camera. The gizmo projects the box's corners with this.
    projectPoint(x, y, z) {
      if (!has('NawahProjectPoint') || !has('NawahProjectPointBuffer')) return null;
      const m = module();
      if (!m || !m.HEAPF64) return null;
      const ptr = num('NawahProjectPointBuffer');
      if (!ptr) return null;
      if (!num('NawahProjectPoint', x, y, z)) return null;
      const base = ptr >> 3;
      return { x: m.HEAPF64[base], y: m.HEAPF64[base + 1] };
    },
    // One piece, three sizes. sx is the piece's own scale, the number every piece
    // already had; sy and sz are the two the arrows added, and 0 keeps an axis as
    // it is.
    setPieceScale3(index, sx, sy, sz) {
      return has('NawahSetPieceScale3') ? num('NawahSetPieceScale3', index, sx, sy, sz) : 0;
    },
    pieceScaleY(index) { return has('NawahPieceScaleY') ? num('NawahPieceScaleY', index) : 1; },
    pieceScaleZ(index) { return has('NawahPieceScaleZ') ? num('NawahPieceScaleZ', index) : 1; },

    selectedScreen() {
      if (!has('NawahSelectedScreenBuffer') || !has('NawahSelectedScreen')) return null;
      const m = module();
      if (!m || !m.HEAPF64) return null;
      const ptr = num('NawahSelectedScreenBuffer');
      if (!ptr) return null;
      const visible = num('NawahSelectedScreen') > 0;
      const base = ptr >> 3;
      return { x: m.HEAPF64[base], y: m.HEAPF64[base + 1], onScreen: m.HEAPF64[base + 2] > 0, visible };
    },
    // The camera moves about what the hand is holding, not about the screen: a
    // zoom keeps the ground point under one pixel on that pixel, and a pan takes
    // that point with the fingers. Both are in normalised device coordinates.
    zoomAt(ndcX, ndcY, factor) { return has('NawahZoomAt') ? num('NawahZoomAt', ndcX, ndcY, factor) : 0; },
    panNdc(ndcX, ndcY, dxNdc, dyNdc) { return has('NawahPanNdc') ? num('NawahPanNdc', ndcX, ndcY, dxNdc, dyNdc) : 0; },
    inputLook(dx, dy) { if (has('NawahInputLook')) num('NawahInputLook', dx, dy); },
    // The view's angles in degrees, and how far it may tip. A drag on the ground
    // turns the camera; the limits keep the horizon in the frame.
    cameraAngles() {
      if (!has('NawahCameraAngles') || !has('NawahCameraAngleBuffer')) return null;
      const m = module();
      if (!m || !m.HEAPF64) return null;
      const ptr = num('NawahCameraAngleBuffer');
      if (!ptr) return null;
      if (!num('NawahCameraAngles')) return null;
      const base = ptr >> 3;
      return { yaw: m.HEAPF64[base], pitch: m.HEAPF64[base + 1] };
    },
    setPitchLimits(minDegrees, maxDegrees) {
      if (has('NawahSetPitchLimits')) call('NawahSetPitchLimits', null, ['number', 'number'], [minDegrees, maxDegrees]);
    },
    // What is under a point, without selecting it: a touch-down only has to know
    // whether this finger is on the piece or on the ground.
    pickTest(ndcX, ndcY) { return has('NawahPickTest') ? num('NawahPickTest', ndcX, ndcY) : 0; },

    // The person walking, and where they ended up. The arrow chips use these when
    // nothing is selected.
    walkMove(forward, right) { if (has('NawahWalkMove')) call('NawahWalkMove', null, ['number', 'number'], [forward, right]); },
    cameraPosition() {
      if (!has('NawahCameraPosition') || !has('NawahCameraPointBuffer')) return null;
      const m = module();
      if (!m || !m.HEAPF64) return null;
      const ptr = num('NawahCameraPointBuffer');
      if (!ptr) return null;
      if (!num('NawahCameraPosition')) return null;
      const base = ptr >> 3;
      return { x: m.HEAPF64[base], y: m.HEAPF64[base + 1], z: m.HEAPF64[base + 2] };
    },
    inputMove(forward, right, up, sprint) { if (has('NawahInputMove')) num('NawahInputMove', forward, right, up, sprint ? 1 : 0); },

    // ---- the project file ------------------------------------------------
    streetName() { return has('NawahStreetName') ? str('NawahStreetName') : ''; },
    setStreetName(name) { if (has('NawahSetStreetName')) call('NawahSetStreetName', null, ['string'], [name]); },
    saveStreet(path) { return has('NawahSaveStreet') ? call('NawahSaveStreet', 'number', ['string'], [path]) : 0; },
    loadStreet(path) { return has('NawahLoadStreet') ? call('NawahLoadStreet', 'number', ['string'], [path]) : 0; },
    streetError() { return has('NawahStreetError') ? str('NawahStreetError') : ''; },
  };
}

// Wait until the engine has applied a request. `before` is NawahApplied() read
// just before the request; the promise settles when it moves or the deadline
// passes, so a slow frame is waited for and a dead engine is reported rather
// than waited on forever.
export function waitForApply(bridge, before, { timeoutMs = 4000, step = 16, now = () => Date.now() } = {}) {
  const started = now();
  return new Promise((resolve) => {
    const poll = () => {
      if (bridge.applied() !== before) { resolve(true); return; }
      if (now() - started > timeoutMs) { resolve(false); return; }
      setTimeout(poll, step);
    };
    poll();
  });
}
