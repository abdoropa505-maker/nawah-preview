// The scene's touch model, and the only place that decides what a finger does.
//
// The first version picked on every drag: it asked the engine "which piece is
// under this finger" and moved that one. That is the part that kept failing on a
// real phone, and it failed in a way that could not be seen from here, so the
// model no longer depends on it.
//
//   tap                     selects what is under it, or clears on empty ground
//   one finger, something
//   already selected        moves that piece along the ground - no picking, no
//                           hit test, nothing to be wrong about
//   one finger, nothing
//   selected                turns the camera where it stands: horizontal drag
//                           yaws, vertical drag pitches. It does not pan.
//   two fingers             moves the camera: centroid for pan, span for dolly
//
// On a computer, where there is a wheel and more than one mouse button:
//   wheel                   zooms towards the pointer
//   middle or right drag    pans the view
//   left drag               exactly what one finger does above
//
// The one pick left is on the tap, where being a few pixels out is harmless.

const TAP_SLOP = 8;          // px of travel still counted as a tap
const DRAG_SLOP = 3;         // px before a finger counts as dragging

// Turn what is selected. With the pivot on its own axis the engine turns the
// focused piece where it stands. With the pivot at the centre the whole selection
// turns about the middle of the selection: every piece swings round that point and
// turns with it. The swing uses the engine's own Y rotation, so a piece orbits the
// same way its own front turns, and the two never fight each other.
export function rotateSelection(bridge, app, degrees) {
  const b = bridge;
  const indices = app && app.selectionSet ? [...app.selectionSet] : [];
  const aboutCentre = app && app.pivotMode === 'center' && indices.length > 1 && b.setTransform;
  if (!aboutCentre) {
    // Each selected piece turns where it stands. One piece is the engine's own
    // turn; a group is the same turn written piece by piece, so a multi-selection
    // is not silently only the focused piece.
    if (indices.length > 1 && b.setTransform) {
      for (const index of indices) {
        const piece = b.piece ? b.piece(index) : null;
        if (!piece) continue;
        b.setTransform(index, piece.x, piece.z, piece.turn + degrees, piece.scale);
      }
      return 'axis-group';
    }
    if (b.turn) b.turn(degrees);
    return 'axis';
  }
  let cx = 0;
  let cz = 0;
  let n = 0;
  for (const index of indices) {
    const piece = b.piece ? b.piece(index) : null;
    if (!piece) continue;
    cx += piece.x;
    cz += piece.z;
    n += 1;
  }
  if (n < 2) { if (b.turn) b.turn(degrees); return 'axis'; }
  cx /= n;
  cz /= n;
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  for (const index of indices) {
    const piece = b.piece ? b.piece(index) : null;
    if (!piece) continue;
    const ox = piece.x - cx;
    const oz = piece.z - cz;
    // The engine's Mat4::RotationY: x' = x cos + z sin, z' = -x sin + z cos.
    b.setTransform(index, cx + ox * cos + oz * sin, cz - ox * sin + oz * cos, piece.turn + degrees, piece.scale);
  }
  return 'centre';
}

export function attachSceneGestures(app) {
  const canvas = app.canvas;
  if (!canvas) return null;
  canvas.style.touchAction = 'none';

  const bridge = () => app.bridge;
  const rect = () => canvas.getBoundingClientRect();

  // CSS pixels to the engine's normalised device coordinates. Y is up, which is
  // the engine's convention in RayToGround and in NawahPickAt: ndcY = 1 - 2*dy.
  const ndc = (clientX, clientY) => {
    const box = rect();
    const w = box.width || 1;
    const h = box.height || 1;
    return { x: ((clientX - box.left) / w) * 2 - 1, y: 1 - ((clientY - box.top) / h) * 2 };
  };

  // A finger high on a tall piece is above the horizon, where a ray never meets
  // the ground: dragging the top half of a lamp moved nothing at all. The sample
  // is taken from the nearest pixel that does meet the ground, so the hand
  // movement still moves the piece, a little compressed rather than not at all.
  const groundSample = (bridgeNow, clientX, clientY) => {
    const box = rect();
    const lowest = box.top + box.height * 0.94;
    const horizonGuard = box.top + box.height * 0.58;
    const y = clientY < horizonGuard ? horizonGuard : Math.min(clientY, lowest);
    const n = ndc(clientX, y);
    const g = bridgeNow.groundAt ? bridgeNow.groundAt(n.x, n.y) : null;
    return g ? { x: g.x, z: g.z, clamped: y !== clientY } : null;
  };

  let fingers = new Map();     // pointerId -> {x, y}
  let mode = null;             // 'piece' | 'pinch' | 'idle' | null
  let start = null;            // first finger's down point
  let grab = null;             // {dx, dy} finger-to-piece offset in CSS px
  let moved = false;
  let pinch = null;            // {distance, cx, cy}
  let walkStop = 0;
  // A drag moves the piece by the difference between two ground points, so the
  // piece keeps its offset from the finger. Recorded once, when the drag starts.
  let drag = null;             // {g0, x0, z0, turn, scale, index}

  // ---- the debug readout, only with ?debug=gestures ------------------------
  // A phone that says "still wrong" is the only tester we have, and guessing
  // what it saw has cost several rounds. This puts what the page thinks on the
  // page: the last event, whether anything is selected, and where the piece is.
  const debugOn = /(^|[?&])debug=gestures(&|$)/.test(window.location.search);
  let debugBox = null;
  let debugLast = 'none';
  const trace = (line) => {
    if (!debugOn) return;
    if (!window.__gestureTrace) window.__gestureTrace = [];
    if (window.__gestureTrace.length < 200) window.__gestureTrace.push(line);
  };
  const debug = (event) => {
    debugLast = event;
    if (!debugOn) return;
    if (!debugBox) {
      debugBox = document.createElement('div');
      debugBox.style.cssText = 'position:fixed;left:8px;top:calc(env(safe-area-inset-top, 0px) + 52px);z-index:9999;' +
        'background:rgba(4,8,12,.86);color:#c8f5e6;font:10px/1.35 ui-monospace,monospace;max-width:52vw;' +
        'padding:5px 7px;border:1px solid rgba(200,245,230,.25);border-radius:8px;' +
        'pointer-events:none;white-space:pre;direction:ltr;text-align:left';
      document.body.appendChild(debugBox);
    }
    const b = bridge();
    const sel = b && b.selected ? b.selected() : -1;
    const piece = sel >= 0 && b.piece ? b.piece(sel) : null;
    const where = piece ? `x ${Number(piece.x).toFixed(2)} z ${Number(piece.z).toFixed(2)}` : '-';
    debugBox.textContent =
      `gestures\nlast  ${debugLast}\nmode  ${mode || '-'}  fingers ${fingers.size}\n` +
      `sel   ${sel >= 0 ? sel + 1 : 'none'}  ${where}\n` +
      `tool  ${app.tool || '-'}`;
  };

  const clearWalk = () => { if (walkStop) { clearTimeout(walkStop); walkStop = 0; } };
  const stopWalk = () => {
    clearWalk();
    walkStop = setTimeout(() => { bridge().inputMove(0, 0, 0, 0); walkStop = 0; }, 120);
  };

  // Where the selected piece is on screen right now, in CSS pixels. The engine
  // answers in normalised device coordinates, so convert: this is the grab
  // offset's only input, and it is read once per drag, at the moment it starts.
  const selectedCssPoint = () => {
    const b = bridge();
    if (!b.selectedScreen) return null;
    const s = b.selectedScreen();
    if (!s || !s.visible) return null;
    const box = rect();
    return { x: box.left + (s.x * 0.5 + 0.5) * box.width, y: box.top + (0.5 - s.y * 0.5) * box.height };
  };

  const syncSelection = () => {
    const b = bridge();
    const sel = b && b.selected ? b.selected() : -1;
    app.selectionIndex = sel;
    // The set is what the inspector asks: selectedIndices() reads it, and an
    // empty set means "no piece selected" no matter what the index says. Clearing
    // it without putting the selected piece back left a tap that really did
    // select a piece showing an empty inspector.
    if (app.selectionSet) {
      app.selectionSet.clear();
      if (sel >= 0) app.selectionSet.add(sel);
    }
    if (app.refresh) app.refresh();
    return sel;
  };

  const onDown = (event) => {
    // A mouse has buttons the phone does not. The left one is the finger; the
    // middle and the right one pan, which is the only way to pan on a desktop.
    const panButton = event.pointerType === 'mouse' && (event.button === 1 || event.button === 2);
    if (event.pointerType === 'mouse' && event.button !== 0 && !panButton) return;
    // A mouse has one pointer and one button down at a time. A pointerup that
    // landed on another element (the browser takes the middle button for its own
    // autoscroll) used to leave a stale finger behind, and the next press then
    // looked like a two-finger pinch and panned nothing at all.
    if (event.pointerType === 'mouse') fingers.clear();
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (fingers.size === 1 && panButton) {
      mode = 'pan';
      start = { x: event.clientX, y: event.clientY };
      moved = false;
      grab = null;
      drag = null;
      event.preventDefault();
      if (canvas.setPointerCapture) { try { canvas.setPointerCapture(event.pointerId); } catch (error) { /* not fatal */ } }
      return;
    }
    if (fingers.size === 1) {
      start = { x: event.clientX, y: event.clientY };
      moved = false;
      // An arrow on the selected piece takes the finger before anything else
      // does: it is drawn over the piece, so a drag that starts on it is a drag
      // of that arrow and not of the street underneath.
      if (app.gizmo && app.gizmo.beginDrag && app.gizmo.beginDrag(event)) {
        mode = 'gizmo';
        grab = null;
        drag = null;
        debug('gizmo down');
        if (canvas.setPointerCapture) { try { canvas.setPointerCapture(event.pointerId); } catch (error) { /* not fatal */ } }
        event.preventDefault();
        return;
      }
      // The whole rule: a piece is already chosen, so this finger moves it.
      const sel = bridge().selected ? bridge().selected() : -1;
      // The decision is made here, on touch-down, and never halfway through a
      // drag: a finger that lands on the piece being held moves it, a finger that
      // lands on the ground turns the camera. A drag on empty ground moving the
      // piece somewhere nobody pointed at is how a person loses their work.
      const onThePiece = sel >= 0 && (() => {
        const b = bridge();
        if (!b.pickTest) return true;
        const p = ndc(event.clientX, event.clientY);
        return b.pickTest(p.x, p.y) === sel + 1;
      })();
      // While the simulation runs the scene belongs to the engine: a finger on a
      // piece is not a drag, and a tool that cannot act must not pretend to.
      if (sel >= 0 && onThePiece && !app.playing) {
        mode = 'piece';
        const at = selectedCssPoint();
        grab = at ? { dx: at.x - event.clientX, dy: at.y - event.clientY } : { dx: 0, dy: 0 };
        const b = bridge();
        const g0 = groundSample(b, event.clientX, event.clientY);
        const piece = b.piece ? b.piece(sel) : null;
        drag = (g0 && piece)
          ? { g0, x0: Number(piece.x), z0: Number(piece.z), turn: Number(piece.turn), scale: Number(piece.scale), index: sel }
          : null;
        trace('start sel=' + sel + ' piece=' + JSON.stringify(piece) + ' g0=' + JSON.stringify(g0) +
              ' drag=' + JSON.stringify(drag));
      } else {
        mode = 'idle';
        grab = null;
        drag = null;
      }
      debug('down ' + mode);
    } else if (fingers.size === 2) {
      // Two fingers are always the camera, whatever was being dragged.
      mode = 'pinch';
      const [a, b] = [...fingers.values()];
      pinch = { distance: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      grab = null;
      debug('pinch start');
    }
    if (canvas.setPointerCapture) { try { canvas.setPointerCapture(event.pointerId); } catch (error) { /* not fatal */ } }
    event.preventDefault();
  };

  const onMove = (event) => {
    const prev = fingers.get(event.pointerId);
    if (!prev) return;
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > DRAG_SLOP) moved = true;

    // A held middle or right button pans: the ground point under the pointer
    // travels with the pointer, which is the same rule the pinch uses.
    if (mode === 'pan') {
      const b0 = bridge();
      if (b0.panNdc) {
        const from = ndc(prev.x, prev.y);
        const to = ndc(event.clientX, event.clientY);
        b0.panNdc(from.x, from.y, to.x - from.x, to.y - from.y);
      }
      if (app.refresh) app.refresh();
      event.preventDefault();
      return;
    }

    if (mode === 'pinch' && fingers.size >= 2) {
      const [a, b] = [...fingers.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      if (pinch) {
        const b0 = bridge();
        const mid = ndc(cx, cy);
        // Pan first, then zoom, both about the midpoint. Panning takes the ground
        // point that was under the old midpoint to the new one; zooming then keeps
        // whatever is under the midpoint on the midpoint. The order matters: the
        // zoom reads the ground under the midpoint after the pan has moved it.
        if ((cx !== pinch.cx || cy !== pinch.cy) && b0.panNdc) {
          const was = ndc(pinch.cx, pinch.cy);
          b0.panNdc(was.x, was.y, mid.x - was.x, mid.y - was.y);
        }
        // The span ratio is the zoom, so the same fingers always give the same
        // zoom however fast the frames are. A single event that changes the span
        // a lot is split, so the camera cannot jump past the anchor in one step.
        if (pinch.distance > 1 && Math.abs(distance - pinch.distance) > 0.5 && b0.zoomAt) {
          let factor = distance / pinch.distance;
          factor = Math.max(0.5, Math.min(2, factor));
          b0.zoomAt(mid.x, mid.y, factor);
        }
        debug('pinch ' + distance.toFixed(0));
      }
      pinch = { distance, cx, cy };
      event.preventDefault();
      return;
    }

    trace('move mode=' + mode + ' moved=' + moved + ' hasDrag=' + !!drag);
    // An arrow being pulled resizes the piece along its own axis, and nothing
    // else: not the piece's position, not the camera.
    if (mode === 'gizmo') {
      if (app.gizmo && app.gizmo.moveDrag) app.gizmo.moveDrag(event);
      event.preventDefault();
      return;
    }
    // The rotate tool is real: with it active, a one-finger drag on the selected
    // piece turns it about its own axis instead of moving it. Every button in the
    // toolbar does something, and this is what this one does.
    if (mode === 'piece' && moved && app.tool === 'rotate') {
      const b = bridge();
      const dx = event.clientX - prev.x;
      const degrees = dx * 0.6;
      if (degrees) rotateSelection(b, app, degrees);
      debug('rotate ' + dx);
      if (app.refresh) app.refresh();
      event.preventDefault();
      return;
    }

    if (mode === 'piece' && moved && drag) {
      // No pick, and no jumping to the finger: the piece moves by how far the
      // ground point under the finger has travelled since the drag started.
      const b = bridge();
      const g1 = groundSample(b, event.clientX, event.clientY);
      if (g1) {
        const x = drag.x0 + (g1.x - drag.g0.x);
        const z = drag.z0 + (g1.z - drag.g0.z);
        const ret = b.setTransform ? b.setTransform(drag.index, x, z, drag.turn, drag.scale) : 'no setTransform';
        trace('apply index=' + drag.index + ' x=' + x + ' z=' + z + ' turn=' + drag.turn + ' scale=' + drag.scale +
              ' g1=' + JSON.stringify(g1) + ' ret=' + ret);
        debug('drag ' + (g1.x - drag.g0.x).toFixed(2) + ',' + (g1.z - drag.g0.z).toFixed(2));
      }
      if (app.refresh) app.refresh();
      event.preventDefault();
      return;
    }

    // mode 'idle': one finger on the scene turns the camera. This is the gesture a
    // person tries before any button. Horizontal drag yaws, vertical drag pitches,
    // and the pitch stops well short of straight down so the horizon never leaves
    // the frame. The engine's own look is 0.0022 rad per pixel, which is a mouse's
    // figure; the gain here is what makes the same drag feel like a phone.
    if (mode === 'idle' && moved) {
      const b = bridge();
      const gain = 1.7;
      if (b.inputLook) b.inputLook((event.clientX - prev.x) * gain, (event.clientY - prev.y) * gain);
      debug('look ' + (event.clientX - prev.x).toFixed(0) + ',' + (event.clientY - prev.y).toFixed(0));
      if (app.refresh) app.refresh();
      event.preventDefault();
      return;
    }
  };

  const onUp = (event) => {
    const wasSingle = fingers.size === 1;
    fingers.delete(event.pointerId);
    if (mode === 'gizmo') {
      if (app.gizmo && app.gizmo.endDrag) app.gizmo.endDrag();
      mode = null; start = null; grab = null; moved = false; pinch = null; drag = null;
      if (canvas.releasePointerCapture) { try { canvas.releasePointerCapture(event.pointerId); } catch (error) { /* gone already */ } }
      debug('gizmo up');
      return;
    }
    if (fingers.size === 0) {
      if (!moved && (mode === 'piece' || mode === 'idle')) {
        // The only pick in this file: a tap. It selects what is under it, or
        // clears on empty ground - the engine's pick already does both - so a
        // tap switches pieces in one touch, and a drag never asks the engine
        // what is under the finger.
        const p = ndc(event.clientX, event.clientY);
        bridge().pickAt(p.x, p.y);
        debug('tap');
        // The engine takes the pick between frames, so reading the selection in
        // the same tick as the call always answers "nothing" and the editor then
        // clears it again: a tap that hit a piece selected nothing at all, and
        // the inspector stayed empty. Ask again once a frame has been applied.
        syncSelection();
        let tries = 0;
        const settle = () => {
          tries += 1;
          syncSelection();
          if (app.refresh) app.refresh();
          if (tries < 12) setTimeout(settle, 40);
        };
        setTimeout(settle, 40);
      }
      mode = null; start = null; grab = null; moved = false; pinch = null; drag = null;
      clearWalk();
      debug('up');
    } else if (fingers.size === 1) {
      // A finger lifted from a pinch leaves one finger looking, not dragging.
      const only = [...fingers.values()][0];
      mode = 'idle';
      start = { x: only.x, y: only.y };
      moved = false;
      pinch = null;
    }
    if (wasSingle && canvas.releasePointerCapture) { try { canvas.releasePointerCapture(event.pointerId); } catch (error) { /* gone already */ } }
  };

  // A mouse wheel is a dolly towards whatever is under the pointer. One notch is
  // a small step; the factor is clamped so a trackpad flick cannot jump the
  // camera past its anchor in one event.
  const onWheel = (event) => {
    const b = bridge();
    if (!b.zoomAt) return;
    event.preventDefault();
    const at = ndc(event.clientX, event.clientY);
    const factor = Math.max(0.7, Math.min(1.4, Math.exp(-event.deltaY * 0.0006)));
    b.zoomAt(at.x, at.y, factor);
    if (app.refresh) app.refresh();
  };

  // A middle button starts the browser's own autoscroll and swallows the moves
  // that follow, so the pan below never sees them. The press is taken here.
  const onMouseDown = (event) => { if (event.button === 1 || event.button === 2) event.preventDefault(); };

  canvas.addEventListener('pointerdown', onDown, { passive: false });
  canvas.addEventListener('mousedown', onMouseDown);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('pointermove', onMove, { passive: false });
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);

  // The page's own walker listeners were written for the first-person hub. With
  // the editor owning the scene they must not also look and walk, or one finger
  // pans twice as fast and a two-finger drag walks the camera away.
  window.__nawahEditorOwnsGestures = true;
  if (debugOn) debug('ready');

  return { detach() {
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('mousedown', onMouseDown);
    canvas.removeEventListener('wheel', onWheel);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onUp);
    if (debugBox && debugBox.parentNode) debugBox.parentNode.removeChild(debugBox);
    debugBox = null;
    window.__nawahEditorOwnsGestures = false;
  } };
}
