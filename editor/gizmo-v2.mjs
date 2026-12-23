// The box around the piece that is selected, and the three arrows that stretch
// it: one for each axis, one for each size a piece has now.
//
// It is drawn in two dimensions over the frame rather than in the engine's own
// draw list, because it is a tool and not part of the street: an outline and
// three arrows that never appear in a screenshot of the scene, never cast a
// shadow, and never need a shader of their own. What it is drawn from is the
// engine's own answer - the box it collides with, and the camera's projection -
// so the box a person sees round a piece is the box the piece really has.
//
// The arrows write NawahSetPieceScale3, which is a request like every other edit
// in this editor: the engine applies it between frames, and this file redraws
// from what the engine says afterwards rather than from what it asked for.

const AXES = [
  { key: 'x', letter: 'X', title: 'العرض', colour: '#f2726f' },
  { key: 'y', letter: 'Y', title: 'الارتفاع', colour: '#6ddc7d' },
  { key: 'z', letter: 'Z', title: 'الطول', colour: '#6aa9f5' },
];

const EDGES = [
  [0, 1], [1, 3], [3, 2], [2, 0],   // the bottom square
  [4, 5], [5, 7], [7, 6], [6, 4],   // the top square
  [0, 4], [1, 5], [2, 6], [3, 7],   // the four uprights
];

const HANDLE_RADIUS = 13;      // CSS px a finger may miss an arrow by and still grab it
const ARROW_MARGIN = 0.18;     // how far past the box the arrow tip sits, as a share of its size
const MIN_SCALE = 0.02;

export function attachGizmo(app) {
  const canvas = app.canvas;
  if (!canvas) return null;
  const host = canvas.parentElement;
  if (!host) return null;

  const overlay = document.createElement('canvas');
  overlay.className = 'nawah-gizmo';
  overlay.setAttribute('aria-hidden', 'true');
  host.appendChild(overlay);
  const ctx = overlay.getContext('2d');

  const bridge = () => app.bridge;
  let handles = [];        // last drawn arrows, in CSS px: {key, from, to}
  let drag = null;         // the arrow being pulled
  let drewSomething = false;
  let frame = 0;

  const box = () => {
    const b = bridge();
    return b && b.selectedBox ? b.selectedBox() : null;
  };

  const sizeOf = () => {
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.floor(rect.width * ratio));
    const height = Math.max(1, Math.floor(rect.height * ratio));
    if (overlay.width !== width || overlay.height !== height) {
      overlay.width = width;
      overlay.height = height;
    }
    overlay.style.width = `${rect.width}px`;
    overlay.style.height = `${rect.height}px`;
    return { width: rect.width, height: rect.height };
  };

  // A world point in CSS pixels inside the overlay. The engine answers in
  // normalised device coordinates with y up, and the page measures y down.
  const project = (x, y, z, size) => {
    const b = bridge();
    if (!b || !b.projectPoint) return null;
    const point = b.projectPoint(x, y, z);
    if (!point) return null;
    return { x: (point.x * 0.5 + 0.5) * size.width, y: (0.5 - point.y * 0.5) * size.height };
  };

  const corners = (world, size) => {
    const out = [];
    for (let i = 0; i < 8; i += 1) {
      const point = project(
        (i & 1) ? world.max.x : world.min.x,
        (i & 2) ? world.max.y : world.min.y,
        (i & 4) ? world.max.z : world.min.z,
        size,
      );
      if (!point) return null;
      out.push(point);
    }
    return out;
  };

  const clear = () => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    const ratio = overlay.width / Math.max(1, parseFloat(overlay.style.width) || overlay.width);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  };

  // The canvas is moved into the dock after the editor is built, so the host
  // the overlay was created in is not necessarily the one the canvas lives in
  // now. Following it keeps the box over the frame instead of over the page.
  const followCanvas = () => {
    const host = canvas.parentElement;
    if (host && overlay.parentElement !== host) host.appendChild(overlay);
  };

  const draw = () => {
    followCanvas();
    const size = sizeOf();
    clear();
    handles = [];
    const b = bridge();
    const index = b && b.selected ? b.selected() : -1;
    const world = index >= 0 ? box() : null;
    if (!world) { drewSomething = false; return; }
    const points = corners(world, size);
    if (!points) { drewSomething = false; return; }
    drewSomething = true;

    // The outline: the eight corners joined the twelve ways a box is joined.
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(8, 12, 16, 0.55)';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    for (const [a, c] of EDGES) { ctx.moveTo(points[a].x, points[a].y); ctx.lineTo(points[c].x, points[c].y); }
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (const [a, c] of EDGES) { ctx.moveTo(points[a].x, points[a].y); ctx.lineTo(points[c].x, points[c].y); }
    ctx.stroke();
    ctx.restore();

    // The arrows: from the middle of the box out along each axis, a little past
    // the box itself so the head is clear of the piece it belongs to.
    const centre = {
      x: (world.min.x + world.max.x) * 0.5,
      y: (world.min.y + world.max.y) * 0.5,
      z: (world.min.z + world.max.z) * 0.5,
    };
    const half = {
      x: (world.max.x - world.min.x) * 0.5,
      y: (world.max.y - world.min.y) * 0.5,
      z: (world.max.z - world.min.z) * 0.5,
    };
    const from = project(centre.x, centre.y, centre.z, size);
    if (!from) return;

    for (const axis of AXES) {
      const reach = half[axis.key] * (1 + ARROW_MARGIN) + 0.25;
      const tipWorld = { x: centre.x, y: centre.y, z: centre.z };
      tipWorld[axis.key] += reach;
      const to = project(tipWorld.x, tipWorld.y, tipWorld.z, size);
      if (!to) continue;
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const length = Math.hypot(dx, dy);
      if (length < 6) continue;
      const ux = dx / length;
      const uy = dy / length;
      const active = drag && drag.axis === axis.key;
      const colour = active ? '#ffd166' : axis.colour;

      ctx.save();
      ctx.lineCap = 'round';
      // A dark edge under every arrow, so it reads on a bright sky and on a
      // dark road alike.
      ctx.strokeStyle = 'rgba(6, 10, 14, 0.6)';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
      ctx.strokeStyle = colour;
      ctx.lineWidth = active ? 5 : 4;
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();

      // The head: a triangle at the tip, pointing the way the arrow points.
      const head = 15;
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.moveTo(to.x, to.y);
      ctx.lineTo(to.x - ux * head - uy * head * 0.42, to.y - uy * head + ux * head * 0.42);
      ctx.lineTo(to.x - ux * head + uy * head * 0.42, to.y - uy * head - ux * head * 0.42);
      ctx.closePath();
      ctx.fill();

      // The axis letter, past the head, so a person can tell the three apart.
      ctx.fillStyle = colour;
      ctx.font = '600 12px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(axis.letter, to.x + ux * 12, to.y + uy * 12);
      ctx.restore();

      handles.push({ key: axis.key, from, to });
    }
  };

  // How far a pointer is from an arrow, in CSS px, and which arrow is nearest.
  const nearest = (clientX, clientY) => {
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let best = null;
    for (const handle of handles) {
      const { from, to } = handle;
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const lengthSquared = dx * dx + dy * dy;
      if (lengthSquared < 1) continue;
      let t = ((x - from.x) * dx + (y - from.y) * dy) / lengthSquared;
      t = Math.max(0, Math.min(1, t));
      const px = from.x + dx * t;
      const py = from.y + dy * t;
      const distance = Math.hypot(x - px, y - py);
      if (distance <= HANDLE_RADIUS && (!best || distance < best.distance)) {
        best = { key: handle.key, distance, handle };
      }
    }
    return best;
  };

  const scaleOf = (b, index, key) => {
    if (key === 'y') return b.pieceScaleY ? b.pieceScaleY(index) : 1;
    if (key === 'z') return b.pieceScaleZ ? b.pieceScaleZ(index) : 1;
    const piece = b.piece ? b.piece(index) : null;
    return piece ? Number(piece.scale) : 1;
  };

  return {
    update() {
      draw();
    },

    // A pointer that lands on an arrow belongs to the arrow, not to the piece
    // under it: without this a drag on the green arrow would drag the piece
    // across the street instead of making it taller.
    beginDrag(event) {
      if (app.playing) return false;
      if (event.pointerType === 'mouse' && event.button !== 0) return false;
      const hit = nearest(event.clientX, event.clientY);
      if (!hit) return false;
      const b = bridge();
      const index = b.selected ? b.selected() : -1;
      const world = index >= 0 ? box() : null;
      if (!world || !b.setPieceScale3) return false;
      const rect = canvas.getBoundingClientRect();
      const size = { width: rect.width, height: rect.height };
      const centre = {
        x: (world.min.x + world.max.x) * 0.5,
        y: (world.min.y + world.max.y) * 0.5,
        z: (world.min.z + world.max.z) * 0.5,
      };
      const one = { x: centre.x, y: centre.y, z: centre.z };
      one[hit.key] += 1;
      const from = project(centre.x, centre.y, centre.z, size);
      const to = project(one.x, one.y, one.z, size);
      const pxPerMetre = from && to ? Math.hypot(to.x - from.x, to.y - from.y) : 0;
      if (!(pxPerMetre > 0.5)) return false;
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const length = Math.hypot(dx, dy) || 1;
      drag = {
        axis: hit.key,
        index,
        startX: event.clientX,
        startY: event.clientY,
        unit: { x: dx / length, y: dy / length },
        pxPerMetre,
        extent: Math.max(0.05, world.max[hit.key] - world.min[hit.key]),
        scale0: scaleOf(b, index, hit.key),
        scales: { x: scaleOf(b, index, 'x'), y: scaleOf(b, index, 'y'), z: scaleOf(b, index, 'z') },
        moved: false,
      };
      return true;
    },

    moveDrag(event) {
      if (!drag) return false;
      const b = bridge();
      if (!b.setPieceScale3) return false;
      const travelled = (event.clientX - drag.startX) * drag.unit.x + (event.clientY - drag.startY) * drag.unit.y;
      if (Math.abs(travelled) > 2) drag.moved = true;
      const metres = travelled / drag.pxPerMetre;
      const extent = Math.max(0.05, drag.extent + metres);
      const next = Math.max(MIN_SCALE, Math.min(40, drag.scales[drag.axis] * (extent / drag.extent)));
      const scales = { ...drag.scales, [drag.axis]: next };
      b.setPieceScale3(drag.index, scales.x, scales.y, scales.z);
      if (b.requestFrame) b.requestFrame();
      draw();
      return true;
    },

    endDrag() {
      const wasDragging = drag;
      drag = null;
      if (wasDragging && wasDragging.moved) {
        if (app.log) app.log(`stretched ${wasDragging.axis.toUpperCase()}`, 'info', 'editor');
        if (app.refresh) app.refresh();
      }
      draw();
      return !!wasDragging;
    },

    dragging() { return !!drag; },

    // The overlay follows the canvas: same size, same place, no pointer events of
    // its own. It is redrawn every frame because the camera moves under it and a
    // box drawn against last frame's camera is a box that slides off the piece.
    start() {
      const tick = () => {
        frame = requestAnimationFrame(tick);
        if (document.hidden) return;
        const b = bridge();
        const has = b && b.selected ? b.selected() >= 0 : false;
        if (!has && !drewSomething && !drag) return;
        draw();
      };
      frame = requestAnimationFrame(tick);
    },

    stop() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    },

    detach() {
      this.stop();
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    },
  };
}
