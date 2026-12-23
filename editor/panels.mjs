// The panels: what each one shows and what its controls do.
//
// Every panel reads the scene from the engine and writes back through the
// bridge; none of them keeps its own copy of a position or a selection, so the
// hierarchy, the inspector and the viewport cannot disagree. A control that has
// no engine call behind it is not drawn as if it worked: it is drawn disabled,
// with the reason, the same rule the menus follow.

import { icon } from './icons.mjs';
import { fieldNumber, fieldVector, fieldEnum, fieldAssetRef, fieldText, fieldBoolean } from './fields.mjs';
import { PRO_FEATURES } from './chrome.mjs';

const el = (tag, props = {}, children = []) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (value !== null && value !== undefined && value !== false) node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of [].concat(children)) {
    if (child === null || child === undefined) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
};

const baseName = (path) => {
  const clean = String(path || '').split('?')[0];
  const at = clean.lastIndexOf('/');
  return at >= 0 ? clean.slice(at + 1) : clean;
};

const pieceName = (piece) => {
  const file = baseName(piece.path).replace(/\.glb$/i, '').replace(/[-_]+/g, ' ');
  return file === '' ? `piece ${piece.index + 1}` : file;
};

const fmt = (value, digits = 2) => {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.abs(value) < 0.005 ? 0 : value;
  return rounded.toFixed(digits);
};

// A disabled row with its reason. Used by every panel for a control that the
// engine cannot answer yet: it stays visible, and it says why.
function unavailableRow(reason, label, iconName = 'info') {
  return el('div', { class: 'row disabled', title: reason, 'aria-disabled': 'true' }, [
    el('span', { class: 'ic-wrap', html: icon(iconName, { size: 14 }) }),
    el('span', { class: 'row-label', text: label }),
    el('span', { class: 'row-reason', text: reason }),
  ]);
}

// ---- Hierarchy -------------------------------------------------------------

export function renderHierarchy(ctx) {
  const root = el('div', { class: 'panel-body hierarchy' });
  const search = el('input', {
    class: 'search', type: 'search', placeholder: 'ابحث بالاسم أو الموديل أو الوسم  (Ctrl+F)',
    'aria-label': 'ابحث في العناصر',
    oninput: () => { state.filter = search.value.toLowerCase(); paint(); },
  });
  const tree = el('div', { class: 'tree', role: 'tree', 'aria-label': 'شجرة المشهد', tabindex: '-1' });
  const footer = el('div', { class: 'panel-foot' });
  // A phone has no ctrl key, so a plain tap could only ever replace the
  // selection. This puts the tree in add-mode: every tap adds, and a tap on a
  // row already in the selection takes it out. It sits beside the search field,
  // not in the footer: the footer is under the piece chips at 390 wide.
  const addMode = el('button', {
    class: 'btn addmode', title: 'وضع الإضافة: كل نقرة تضيف إلى التحديد بدل أن تستبدله',
    'aria-pressed': 'false', 'data-addmode': '1',
    onclick: (event) => {
      state.additive = !state.additive;
      const b = event.currentTarget;
      b.classList.toggle('on', state.additive);
      b.setAttribute('aria-pressed', String(state.additive));
      if (ctx.toast) ctx.toast(state.additive ? 'وضع الإضافة مفعّل: النقر يضيف' : 'وضع الإضافة متوقف', 'info');
    },
    text: 'تحديد +',
  });
  const top = el('div', { class: 'hier-top' }, [search, addMode]);
  root.append(top, tree, footer);
  const state = { filter: '', dragging: null, additive: false };

  const matches = (text) => state.filter === '' || String(text).toLowerCase().includes(state.filter);
  const iconForPath = (path) => {
    const p = String(path).toLowerCase();
    if (p.includes('road')) return 'road';
    if (p.includes('pavement') || p.includes('kerb')) return 'pavement';
    if (p.includes('marking')) return 'markings';
    if (p.includes('car') || p.includes('sedan') || p.includes('vehicle') || p.includes('kit')) return 'car';
    if (p.includes('lamp') || p.includes('light')) return 'light';
    if (p.includes('house') || p.includes('building') || p.includes('store')) return 'building';
    return 'mesh';
  };

  function row(piece, depth) {
    const name = ctx.pieceName(piece.index);
    if (!matches(name) && !matches(piece.path)) return null;
    const selected = ctx.selectedIndices().includes(piece.index);
    const focused = ctx.selection().index === piece.index;
    const hasChildren = ctx.pieces().some((p) => p.index !== piece.index && ctx.parentOf(p.index) === piece.index);
    const node = el('div', {
      class: `tree-row child${selected ? ' selected' : ''}${focused ? ' focused' : ''}${(ctx.pieceActive && ctx.pieceActive(piece.index) === 0) ? ' inactive' : ''}${(ctx.pieceVisible && ctx.pieceVisible(piece.index) === 0) ? ' hidden-piece' : ''}`,
      role: 'treeitem', 'aria-selected': selected ? 'true' : 'false', tabindex: '0',
      style: `padding-left:${8 + depth * 14}px`, draggable: 'true',
      onclick: (event) => {
        if (state.additive || event.ctrlKey || event.metaKey) ctx.select(piece.index, { additive: true });
        else if (event.shiftKey) ctx.select(piece.index, { range: true });
        else ctx.select(piece.index);
      },
      onkeydown: (event) => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); ctx.select(piece.index); }
        if (event.key === 'حذف') { event.preventDefault(); ctx.deleteSelection(); }
      },
      ondragstart: (event) => {
        state.dragging = piece.index;
        event.dataTransfer.setData('application/x-nawah-piece', String(piece.index));
        event.dataTransfer.effectAllowed = 'move';
      },
      ondragend: () => { state.dragging = null; },
      // HTML5 drag never fires from a finger on a phone, so re-parenting there
      // is pointer events with a long-press: hold a row, it lifts, slide onto
      // the row that should own it, let go. A move before the press lands is a
      // scroll, and the row stays put.
      onpointerdown: (event) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        state.press = { index: piece.index, x: event.clientX, y: event.clientY, active: false };
        state.timer = setTimeout(() => {
          if (!state.press) return;
          state.press.active = true;
          node.classList.add('dragging');
        }, 200);
      },
      onpointermove: (event) => {
        const press = state.press;
        if (!press) return;
        if (!press.active) {
          if (Math.abs(event.clientX - press.x) + Math.abs(event.clientY - press.y) > 10) {
            clearTimeout(state.timer);
            state.press = null;
          }
          return;
        }
        event.preventDefault();
        const hit = document.elementFromPoint(event.clientX, event.clientY);
        const target = hit && hit.closest ? hit.closest('.tree-row.child') : null;
        if (state.hover && state.hover !== target) state.hover.classList.remove('drop-target');
        state.hover = target && target !== node ? target : null;
        if (state.hover) state.hover.classList.add('drop-target');
      },
      onpointerup: (event) => {
        clearTimeout(state.timer);
        const press = state.press;
        state.press = null;
        node.classList.remove('dragging');
        if (!press || !press.active) return;
        const hit = document.elementFromPoint(event.clientX, event.clientY);
        const target = hit && hit.closest ? hit.closest('.tree-row.child') : null;
        if (state.hover) { state.hover.classList.remove('drop-target'); state.hover = null; }
        if (target && target !== node) {
          const to = Number(target.dataset.piece);
          if (Number.isFinite(to)) {
            ctx.setParent(press.index, to);
            if (ctx.toast) ctx.toast(`${ctx.pieceName(press.index)} ← ${ctx.pieceName(to)}`);
          }
        }
      },
      onpointercancel: () => {
        clearTimeout(state.timer);
        state.press = null;
        node.classList.remove('dragging');
        if (state.hover) { state.hover.classList.remove('drop-target'); state.hover = null; }
      },
      ondragover: (event) => {
        if (state.dragging === null || state.dragging === piece.index) return;
        event.preventDefault();
        node.classList.add('drop-target');
      },
      ondragleave: () => node.classList.remove('drop-target'),
      ondrop: (event) => {
        event.preventDefault();
        event.stopPropagation();
        node.classList.remove('drop-target');
        const dragged = Number(event.dataTransfer.getData('application/x-nawah-piece'));
        if (Number.isFinite(dragged)) ctx.setParent(dragged, piece.index);
        state.dragging = null;
      },
    }, [
      el('span', { class: 'twisty', html: hasChildren ? icon('chevron-down', { size: 11 }) : '' }),
      el('span', { class: 'ic-wrap', html: icon(iconForPath(piece.path), { size: 14 }) }),
      el('span', { class: 'row-label', text: name }),
      el('span', { class: 'row-note', text: `${fmt(piece.x, 1)}, ${fmt(piece.z, 1)}` }),
      // Section 5: each row states the piece's Active state, and the dot is the
      // switch. An inactive piece stays in the list with its numbers, so it can
      // be turned back on.
      (() => {
        const on = (ctx.pieceActive ? ctx.pieceActive(piece.index) : 1) !== 0;
        return el('button', {
          class: `row-active${on ? ' on' : ''}`, type: 'button',
          'aria-label': on ? 'مفعّل — اضغط لإيقافه' : 'غير مفعّل — اضغط لتفعيله',
          'aria-pressed': on ? 'true' : 'false',
          title: on ? 'مفعّل: يُرسم ويُحاكى. اضغط لإيقافه.' : 'غير مفعّل: لا يُرسم ولا يُحاكى. اضغط لتفعيله.',
          text: on ? '●' : '○',
          onclick: (event) => { event.stopPropagation(); ctx.setPieceActive(piece.index, !on); },
        });
      })(),
      // Section 5's Visibility, next to Active and deliberately not the same
      // thing: hidden is off the screen but still in the world, inactive is out
      // of the world. The two markers differ (a dot and an eye) and so do the
      // rows, so an inactive piece and a hidden one cannot be mistaken.
      (() => {
        const shown = (ctx.pieceVisible ? ctx.pieceVisible(piece.index) : 1) !== 0;
        return el('button', {
          class: `row-eye${shown ? ' on' : ''}`, type: 'button',
          'aria-label': shown ? 'ظاهرة — اضغط لإخفائها' : 'مخفيّة — اضغط لإظهارها',
          'aria-pressed': shown ? 'true' : 'false',
          title: shown ? 'ظاهرة: تُرسم. اضغط لإخفائها عن الشاشة مع بقائها في العالم.' : 'مخفيّة: لا تُرسم، لكنها ما زالت في العالم وتُحاكى. اضغط لإظهارها.',
          html: icon(shown ? 'eye' : 'eye-off', { size: 12 }),
          onclick: (event) => { event.stopPropagation(); ctx.setPieceVisible(piece.index, !shown); },
        });
      })(),
      // Section 5's Lock, next to Active: the piece cannot be moved or deleted
      // while it is on, which is what a lock is for.
      (() => {
        const locked = ctx.pieceLocked ? ctx.pieceLocked(piece.index) : false;
        return el('button', {
          class: `row-lock${locked ? ' on' : ''}`, type: 'button',
          'aria-label': locked ? 'مقفولة — اضغط لفتح القفل' : 'غير مقفولة — اضغط للقفل',
          'aria-pressed': locked ? 'true' : 'false',
          title: locked ? 'مقفولة: لا تُحرَّك ولا تُحذف. اضغط لفتح القفل.' : 'غير مقفولة. اضغط لتمنع تحريكها وحذفها بالخطأ.',
          // An SVG from the icon set, not an emoji: the emoji drew as an empty
          // box on the phone the last time I used one.
          html: icon('lock', { size: 11 }),
          onclick: (event) => { event.stopPropagation(); ctx.togglePieceLock(piece.index); },
        });
      })(),
    ]);
    node.dataset.piece = String(piece.index);
    return node;
  }

  function paint() {
    tree.textContent = '';
    tree.appendChild(el('div', { class: 'tree-row root', role: 'treeitem' }, [
      el('span', { class: 'twisty', html: icon('chevron-down', { size: 12 }) }),
      el('span', { class: 'ic-wrap', html: icon('scene', { size: 14 }) }),
      el('span', { class: 'row-label', text: ctx.sceneName() || 'scene' }),
      el('span', { class: 'row-note', text: 'مشهد' }),
    ]));

    const nodeCount = ctx.nodeCount();
    for (let i = 0; i < nodeCount; i += 1) {
      const name = ctx.nodeName(i);
      if (!matches(name)) continue;
      tree.appendChild(el('div', {
        class: 'tree-row child locked', role: 'treeitem', style: 'padding-left:22px',
        title: 'عُقدة وضعها ملف المشهد؛ المحرر لا يملكها',
      }, [
        el('span', { class: 'twisty' }),
        el('span', { class: 'ic-wrap', html: icon('mesh', { size: 14 }) }),
        el('span', { class: 'row-label', text: name }),
        el('span', { class: 'row-note', text: 'مشهد' }),
      ]));
    }

    const pieces = ctx.pieces();
    if (pieces.length === 0) {
      tree.appendChild(el('div', { class: 'empty' }, [
        el('div', { text: 'لا شيء موضوع بعد.' }),
        el('button', { class: 'btn primary', onclick: () => ctx.execute('gameobject.street.road'), text: 'أنشئ أول قطعة' }),
      ]));
    }

    // Children hang under their parent, whatever order the list is in, and the
    // walk is guarded so a parent loop can never be drawn even if one existed.
    const drawn = new Set();
    const walk = (parent, depth) => {
      for (const piece of pieces) {
        if (ctx.parentOf(piece.index) !== parent) continue;
        if (drawn.has(piece.index)) continue;
        drawn.add(piece.index);
        const node = row(piece, depth);
        if (node) tree.appendChild(node);
        if (depth < 12) walk(piece.index, depth + 1);
      }
    };
    walk(-1, 0);
    for (const piece of pieces) {
      if (drawn.has(piece.index)) continue;
      const node = row(piece, 0);
      if (node) tree.appendChild(node);
    }
  }

  // A drop on the empty part of the tree makes the piece a root again.
  tree.addEventListener('dragover', (event) => { if (state.dragging !== null) event.preventDefault(); });
  tree.addEventListener('drop', (event) => {
    if (event.target.closest('.tree-row.child')) return;
    event.preventDefault();
    const dragged = Number(event.dataTransfer.getData('application/x-nawah-piece'));
    if (Number.isFinite(dragged)) ctx.setParent(dragged, -1);
    state.dragging = null;
  });

  footer.append(
    el('button', { class: 'btn', onclick: () => ctx.openMenuAt('GameObject', footer), text: '+ إنشاء' }),
    el('button', { class: 'btn', title: 'احذف المحدد (Delete)', onclick: () => ctx.execute('edit.delete'), text: 'حذف' }),
    el('button', { class: 'btn', title: 'حدّد كل القطع الموضوعة (Ctrl+A)', onclick: () => ctx.execute('edit.selectAll'), text: 'الكل' }),
  );

  paint();
  ctx.on('change', paint);
  return root;
}

// ---- Inspector -------------------------------------------------------------

export function renderInspector(ctx) {
  const root = el('div', { class: 'panel-body inspector' });

  // A numeric field with a unit, a step and optional bounds. A value outside the
  // bounds is refused with the reason, not clamped silently: a scale of zero
  // makes a piece vanish and the person has to know why.
  function numberField(label, value, { step = 0.5, unit = 'm', min = null, max = null, title, onCommit }) {
    const input = el('input', {
      class: 'num', type: 'number', step: String(step), value: fmt(value, 3),
      'aria-label': `${label} (${unit})`,
      title: title || [label, unit && `الوحدة ${unit}`,
        (min !== null && max !== null) ? `المدى: من ${min} إلى ${max}` : min !== null ? `أصغر قيمة: ${min}` : max !== null ? `أكبر قيمة: ${max}` : null,
      ].filter(Boolean).join(' — '),
      onchange: () => {
        const parsed = Number(input.value);
        const bad = !Number.isFinite(parsed) ? 'that is not a number'
          : (min !== null && parsed < min) ? `the smallest value is ${min}`
            : (max !== null && parsed > max) ? `the largest value is ${max}` : null;
        if (bad) { input.value = fmt(value, 3); ctx.toast(`${label}: ${bad}`, 'error'); return; }
        delete input.dataset.dirty;
        onCommit(parsed);
      },
      onkeydown: (event) => { if (event.key === 'Enter') input.blur(); },
      oninput: () => { input.dataset.dirty = '1'; },
      onblur: () => { delete input.dataset.dirty; },
    });
    return el('label', { class: 'field' }, [
      el('span', { class: 'field-label', text: label }), input, el('span', { class: 'field-unit', text: unit }),
    ]);
  }

  // The chain that links the Scale axes, in its on state with its reason.
  function scaleChain() {
    return el('span', {
      class: 'chain on', role: 'img', 'aria-label': 'محاور المقياس مربوطة',
      title: 'محاور المقياس مربوطة دائمًا: القطعة في هذا المحرك لها رقم تحجيم واحد، لا ثلاثة.',
      // The emoji drew as an empty box on the phone, and a box with nothing in
      // it is the one thing the screen must not have. The word says it instead.
      text: 'مربوط',
    });
  }

  function card(title, iconName, children) {
    const body = el('div', { class: 'card-body' }, children);
    const chevron = el('button', {
      class: 'collapse', 'aria-label': `Collapse ${title}`, html: icon('chevron-down', { size: 12 }),
      onclick: () => {
        const hidden = body.hasAttribute('hidden');
        if (hidden) body.removeAttribute('hidden'); else body.setAttribute('hidden', '');
        chevron.innerHTML = icon(hidden ? 'chevron-down' : 'chevron-right', { size: 12 });
      },
    });
    return el('section', { class: 'card', 'data-focus': iconName }, [
      el('header', {}, [chevron, el('span', { class: 'ic-wrap', html: icon(iconName, { size: 14 }) }), el('span', { text: title })]),
      body,
    ]);
  }

  // A refresh rebuilds this panel, which takes every field out of the document. If
  // that happens while a number is half typed, the typing is gone and the phone's
  // keyboard closes with it. So: a field that has been changed and not committed
  // holds the repaint off, and any other focused field is put back with its caret.
  let paintHeld = false;
  const fieldOf = (node) => (node && root.contains(node) && (node.tagName === 'INPUT' || node.tagName === 'TEXTAREA')) ? node : null;

  function paint() {
    const editing = fieldOf(document.activeElement);
    if (editing && editing.dataset.dirty === '1') { paintHeld = true; return; }
    const keep = editing ? { label: editing.getAttribute('aria-label'), start: editing.selectionStart, end: editing.selectionEnd } : null;
    root.textContent = '';
    const selection = ctx.selection();
    if (!selection.has) {
      root.appendChild(el('div', { class: 'empty' }, [
        el('div', { text: 'لا قطعة محددة.' }),
        el('div', { class: 'hint', text: 'اختر قطعة من قائمة العناصر أو اضغط عليها في المشهد. Ctrl-ضغطة تضيف إلى التحديد، وShift-ضغطة تأخذ مدى.' }),
      ]));
      root.appendChild(el('section', { class: 'card pro-card' }, [
        el('header', {}, [
          el('span', { class: 'pro-chip', text: 'PRO' }),
          el('span', { text: 'ما يعمل فعلاً في هذا المحرك' }),
        ]),
        el('div', { class: 'card-body' }, PRO_FEATURES.map((line) =>
          el('div', { class: 'pro-line', text: line }))),
      ]));
      return;
    }

    // ---- more than one: what is shared, and what acts on the set ----------
    if (selection.count > 1) {
      const centre = ctx.selectionCentre();
      root.appendChild(el('div', { class: 'insp-head' }, [
        el('span', { class: 'ic-wrap', html: icon('select-all', { size: 15 }) }),
        el('span', { class: 'row-label', text: `${selection.count} pieces selected` }),
      ]));
      root.appendChild(card('التحديد', 'select-all', [
        el('div', { class: 'kv' }, [el('span', { text: 'المركز' }), el('b', { text: `${fmt(centre.x, 2)}, ${fmt(centre.z, 2)}` })]),
        el('div', { class: 'vec' }, [
          numberField('حرّك الكل X', centre.x, {
            step: 0.5, onCommit: (value) => {
              const first = ctx.piece(selection.indices[0]);
              ctx.setTransform(selection.indices[0], first.x + (value - centre.x), first.z, first.turn, first.scale);
            },
          }),
          numberField('حرّك الكل Z', centre.z, {
            step: 0.5, onCommit: (value) => {
              const first = ctx.piece(selection.indices[0]);
              ctx.setTransform(selection.indices[0], first.x, first.z + (value - centre.z), first.turn, first.scale);
            },
          }),
        ]),
        el('div', { class: 'row-actions' }, [
          el('button', {
            class: `btn${ctx.pivotMode() === 'center' ? ' on' : ''}`, text: 'الدوران حول المركز',
            title: 'نمط المحور: الدوران يقع حول مركز التحديد بدل كل قطعة على حدة',
            onclick: () => ctx.togglePivot(),
          }),
          el('button', { class: 'btn', text: 'حذف الكل', onclick: () => ctx.deleteSelection() }),
        ]),
        el('p', { class: 'hint', text: 'الحقول هنا تحرّك المجموعة كلها؛ وحقول القطعة الواحدة أسفلها تحرّر القطعة المحددة.' }),
        el('p', { class: 'hint', text: ctx.pivotMode() === 'center'
          ? 'أداة التدوير تلفّ المجموعة حول مركزها الآن.'
          : 'أداة التدوير تلفّ كل قطعة حول محورها الآن؛ اضغط الزر أعلاه للدوران حول المركز.' }),
      ]));
      return;
    }

    // ---- one piece --------------------------------------------------------
    const index = selection.index;
    const piece = ctx.piece(index);
    if (!piece) { root.appendChild(el('div', { class: 'empty', text: 'هذه القطعة لم تعد موجودة.' })); return; }

    const nameInput = el('input', {
      class: 'name-input', type: 'text', value: ctx.pieceName(index), 'aria-label': 'اسم القطعة',
      title: 'الاسم الظاهر في قائمة العناصر. المحرك يسمّي القطعة بملفها، فهذا الاسم هنا فقط.',
      onchange: () => {
        delete nameInput.dataset.dirty;
        const clean = nameInput.value.trim();
        if (clean === '') { nameInput.value = ctx.pieceName(index); ctx.toast('اسم القطعة لا يكون فارغًا.', 'error'); return; }
        ctx.renamePiece(index, clean);
      },
      oninput: () => { nameInput.dataset.dirty = '1'; },
      onblur: () => { delete nameInput.dataset.dirty; },
    });
    root.appendChild(el('div', { class: 'insp-head' }, [
      el('span', { class: 'ic-wrap', html: icon('mesh', { size: 15 }) }),
      nameInput,
      // Section 5's Active state, for real: an inactive piece is not drawn and
      // not simulated. This used to be a disabled checkbox, which is a control
      // that does nothing.
      fieldBoolean({
        label: 'مرئي', value: (ctx.pieceVisible ? ctx.pieceVisible(index) : 1) !== 0,
        help: 'مخفيّة تعني لا تُرسم، لكنها تبقى في العالم وتُحاكى؛ وهذا يختلف عن إيقاف التفعيل',
        onChange: (on) => ctx.setPieceVisible(index, on),
      }),
      fieldBoolean({
        label: 'مفعّل', value: (ctx.pieceActive ? ctx.pieceActive(index) : 1) !== 0,
        help: 'القطعة غير المفعّلة تبقى في المشهد بموضعها وطبقتها، لكنها لا تُرسم ولا تُحاكى',
        onChange: (on) => ctx.setPieceActive(index, on),
      }),
    ]));

    root.appendChild(card('التحويل', 'transform', [
      el('div', { class: 'vec' }, [
        // Vector3 (6.4): the three position axes as adjacent fields that commit
        // together, so two axes can never move while the third keeps an old value.
        fieldVector({
          label: 'الموضع', value: { x: piece.x, y: ctx.pieceY ? ctx.pieceY(index) : (piece.y || 0), z: piece.z },
          units: { x: 'm', y: 'm', z: 'm' }, step: 0.5,
          help: 'موضع القطعة في العالم؛ Y هو الارتفاع عن الأرض',
          onCommit: (v) => {
            if (ctx.setTransformAt) ctx.setTransformAt(index, v.x, v.y, v.z, piece.turn, piece.scale);
            else ctx.setTransform(index, v.x, v.z, piece.turn, piece.scale);
          },
        }),
        numberField('الدوران Y', piece.turn, {
          step: ctx.angleStep(), unit: '°',
          onCommit: (v) => ctx.setTransform(index, piece.x, piece.z, ctx.snapAngle(v), piece.scale),
        }),
        // 6.2's chain links the Scale axes. This engine holds one scale number
        // per piece, not three, so the axes are linked whether the chain is shown
        // or not: the chip is on and says why, rather than pretending to be a
        // switch that could turn the link off.
        scaleChain(),
        numberField('المقياس', piece.scale, {
          step: 0.1, unit: '×', min: 0.01, max: 100,
          title: 'تحجيم موحّد. لا يمكن تحجيم القطعة إلى لا شيء.',
          onCommit: (v) => ctx.setTransform(index, piece.x, piece.z, piece.turn, v),
        }),
      ]),
      el('div', { class: 'row-actions' }, [
        el('button', { class: 'btn', text: 'محاذاة على الشبكة', onclick: () => ctx.snapSelected() }),
        el('button', { class: 'btn', text: 'تركيز (F)', onclick: () => ctx.execute('toolbar.focusSelection') }),
      ]),
    ]));

    root.appendChild(card('مُصيّر الشبكة', 'mesh', [
      // Asset reference: the file the piece was made from, with a Ping that
      // shows it in the project panel.
      fieldAssetRef({
        label: 'الشبكة', name: baseName(piece.path),
        help: 'الملف الذي جاءت منه هذه القطعة',
        onPing: () => ctx.pingAsset(piece.path),
        pickReason: 'القطعة تُستبدل بقطعة من قطع الشارع، لا بتغيير ملفها',
      }),
      el('div', { class: 'row-actions' }, [
        el('button', {
          class: 'btn small', text: 'نسخ المسار', title: 'انسخ مسار الأصل',
          onclick: () => ctx.copySelectedPath(),
        }),
      ]),
      el('div', { class: 'kv' }, [el('span', { text: 'المادة' }), el('b', { text: 'من ملف .glb' })]),
      // Enum: the three looks the renderer has.
      fieldEnum({
        label: 'نمط القطعة', value: piece.mode,
        options: [
          { value: 'solid', label: 'صلب — مثبّتة لا تتحرك' },
          { value: 'ghost', label: 'شفاف — يُرسم ويُستبعد من التصادم' },
          { value: 'physical', label: 'فيزيائي — الماشي يستطيع دفعها' },
        ],
        help: 'كيف تشترك القطعة في التصادم',
        onChange: (mode) => ctx.setMode(index, mode),
      }),
    ]));

    root.appendChild(card('الهوية', 'script', [
      el('div', { class: 'kv' }, [el('span', { text: 'الترتيب' }), el('b', { text: String(index + 1) })]),
      el('div', { class: 'kv' }, [el('span', { text: 'الأب' }), el('b', { text: parentLabel(ctx, index) })]),
      el('div', { class: 'kv' }, [el('span', { text: 'الوسم / الطبقة' }), el('b', { text: '—' })]),
      unavailableRow('الوسوم والطبقات ليست في المحرك: لا شيء يرشّح بها بعد (القسم ٦٫١)', 'الوسم، الطبقة'),
    ]));

    root.appendChild(card('التصادم', 'collider', [
      unavailableRow('التصادم يستخدم حدود النموذج نفسه؛ لا يوجد مُصادِم يُضبط حجمه بعد (القسم ٦٫٣)', 'كبسولة / صندوق'),
    ]));
    root.appendChild(card('المظهر', 'material', [
      unavailableRow('اللون والمنحنيات وأقنعة الطبقات لا يقابلها حقل في المحرك: ملف .glb يحمل مادته، ولا منحنى ولا قناع لتحريره', 'اللون، المنحنى، قناع الطبقات'),
    ]));

    root.appendChild(el('div', { class: 'add-component' }, [
      el('button', { class: 'btn wide', text: '+ إضافة مكوّن', onclick: (event) => ctx.openMenuAt('Component', event.currentTarget) }),
    ]));
  
    // Put the field the person was in back where it was, with the caret where it
    // was, so a refresh from the engine is invisible to someone mid-edit.
    if (ctx.playing && ctx.playing()) {
      // The simulation owns the scene: every field and button that would change
      // something is disabled, and the panel says why instead of doing nothing.
      for (const node of root.querySelectorAll('input,textarea,select,button')) node.disabled = true;
      root.appendChild(el('p', { class: 'hint playing-lock', text: 'المحاكاة تعمل: التحرير مقفل حتى الإيقاف.' }));
    }
    if (keep && keep.label) {
      const again = [...root.querySelectorAll('input,textarea')].find((node) => node.getAttribute('aria-label') === keep.label);
      if (again) {
        again.focus({ preventScroll: true });
        try { again.setSelectionRange(keep.start, keep.end); } catch (error) { /* not a text field */ }
      }
    }
    if (paintHeld) paintHeld = false;
  }
  paint();
  ctx.on('change', paint);
  return root;
}

function parentLabel(ctx, index) {
  const parent = ctx.parentOf(index);
  return parent >= 0 ? ctx.pieceName(parent) : 'scene root';
}

// ---- Project browser -------------------------------------------------------

// A finger has no right-click. A press that has not moved for 500 ms is the
// touch equivalent of one, and the click it would otherwise fire is swallowed so
// a long press does not also place the asset. A mouse keeps the real menu, and a
// finger that moves first is scrolling, not pressing.
export function onLongPress(node, handler) {
  let timer = 0;
  let startX = 0;
  let startY = 0;
  let fired = false;
  const cancel = () => { if (timer) { clearTimeout(timer); timer = 0; } };
  node.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse') return;
    startX = event.clientX;
    startY = event.clientY;
    fired = false;
    cancel();
    timer = setTimeout(() => { timer = 0; fired = true; handler(event); }, 500);
  });
  node.addEventListener('pointermove', (event) => {
    if (!timer) return;
    if (Math.hypot(event.clientX - startX, event.clientY - startY) > 10) cancel();
  });
  node.addEventListener('pointerup', cancel);
  node.addEventListener('pointercancel', cancel);
  node.addEventListener('click', (event) => {
    if (!fired) return;
    fired = false;
    event.stopPropagation();
    event.preventDefault();
  }, true);
}

export function renderProject(ctx) {
  const root = el('div', { class: 'panel-body project' });
  const search = el('input', {
    class: 'search', type: 'search', placeholder: 'ابحث في الأصول  (Ctrl+Shift+F)',
    'aria-label': 'ابحث في الأصول',
    oninput: () => { filter = search.value.toLowerCase(); paint(); },
  });
  const body = el('div', { class: 'project-body' });
  // Export and open belong where the projects are. The page owns both: one
  // exporter means the file the browser saves and the file this panel saves
  // are the same file.
  const transfer = el('div', { class: 'row' }, [
    el('button', {
      class: 'btn wide left', text: 'تنزيل المشروع كملف', title: 'نزّل هذا الشارع كملف',
      onclick: () => { if (window.__nawahExport) window.__nawahExport(); else ctx.toast('The page cannot export right now', 'error'); },
    }),
    el('button', {
      class: 'btn wide left', text: 'فتح ملف شارع', title: 'افتح ملف شارع',
      onclick: () => { if (window.__nawahOpenFile) window.__nawahOpenFile(); },
    }),
  ]);
  root.append(search, transfer, body);
  let filter = '';

  function paint() {
    body.textContent = '';
    const scenes = ctx.scenes().filter((s) => s.name.toLowerCase().includes(filter));
    body.appendChild(el('div', { class: 'group-title', text: 'المشاهد' }));
    if (scenes.length === 0) body.appendChild(el('div', { class: 'hint', text: 'لا مشهد مطابق.' }));
    for (const scene of scenes) {
      body.appendChild(el('div', {
        class: `asset${scene.current ? ' current' : ''}`, tabindex: '0',
        title: scene.path ? `Open ${scene.path}` : 'The scene this page opened',
        onclick: () => ctx.openScene(scene),
      }, [
        el('span', { class: 'ic-wrap', html: icon('scene', { size: 14 }) }),
        el('span', { class: 'row-label', text: scene.name }),
        el('span', { class: 'row-note', text: scene.current ? 'مفتوح' : 'مشهد' }),
      ]));
    }

    const catalogue = ctx.catalogue().filter((k) => k.label.toLowerCase().includes(filter) || k.path.toLowerCase().includes(filter));
    body.appendChild(el('div', { class: 'group-title', text: 'قطع الشارع' }));
    for (const kind of catalogue) {
      const row = el('div', {
        class: 'asset', tabindex: '0', draggable: 'true',
        title: `${kind.path} — click to place in front of the camera, or drag it into the viewport`,
        onclick: () => ctx.placeKindByLabel(kind.label),
        ondragstart: (event) => {
          event.dataTransfer.setData('application/x-nawah-asset', JSON.stringify({ path: kind.path, name: kind.label, imported: false }));
          event.dataTransfer.effectAllowed = 'copy';
        },
        oncontextmenu: (event) => { event.preventDefault(); ctx.assetMenu(event.currentTarget, { path: kind.path, name: kind.label, imported: false }); },
      }, [
        el('span', { class: 'ic-wrap', html: icon('mesh', { size: 14 }) }),
        el('span', { class: 'row-label', text: kind.label }),
        el('span', { class: 'row-note', text: baseName(kind.path) }),
      ]);
      onLongPress(row, () => ctx.assetMenu(row, { path: kind.path, name: kind.label, imported: false }));
      body.appendChild(row);
    }

    const assets = ctx.assets().filter((a) => a.name.toLowerCase().includes(filter));
    body.appendChild(el('div', { class: 'group-title', text: 'مستورد' }));
    if (assets.length === 0) {
      body.appendChild(el('div', { class: 'hint', text: 'لا شيء مستورد. «استيراد أصول…» يضيف ملف .glb إلى هذا المشروع.' }));
    }
    for (const asset of assets) {
      const row = el('div', {
        class: 'asset', tabindex: '0', draggable: 'true', title: asset.name,
        onclick: () => ctx.placeAsset(asset),
        ondragstart: (event) => {
          event.dataTransfer.setData('application/x-nawah-asset', JSON.stringify({ path: asset.url, name: asset.name, imported: true }));
          event.dataTransfer.effectAllowed = 'copy';
        },
        oncontextmenu: (event) => { event.preventDefault(); ctx.assetMenu(event.currentTarget, { path: asset.url, name: asset.name, imported: true }); },
      }, [
        el('span', { class: 'ic-wrap', html: icon('import', { size: 14 }) }),
        el('span', { class: 'row-label', text: asset.name }),
        el('span', { class: 'row-note', text: `${Math.round(asset.size / 1024)} KB` }),
      ]);
      onLongPress(row, () => ctx.assetMenu(row, { path: asset.url, name: asset.name, imported: true }));
      body.appendChild(row);
    }
  }

  paint();
  ctx.on('change', paint);
  return root;
}

// ---- Console ---------------------------------------------------------------

const SEVERITY_ICON = { error: 'error', warning: 'warning', info: 'info' };

export function renderConsole(ctx) {
  const root = el('div', { class: 'panel-body console' });
  const filters = { error: true, warning: true, info: true };
  const bar = el('div', { class: 'console-bar' });
  const list = el('div', { class: 'log', role: 'log', 'aria-live': 'polite' });

  const counts = { error: 0, warning: 0, info: 0 };

  function chip(severity) {
    const button = el('button', {
      class: `chip${filters[severity] ? ' on' : ''}`, 'aria-pressed': String(filters[severity]),
      onclick: () => {
        filters[severity] = !filters[severity];
        button.classList.toggle('on', filters[severity]);
        button.setAttribute('aria-pressed', String(filters[severity]));
        paint();
      },
    }, [
      el('span', { class: 'ic-wrap', html: icon(SEVERITY_ICON[severity], { size: 12 }) }),
      el('span', { class: 'chip-label', text: severity }),
      el('span', { class: 'chip-count', text: String(counts[severity]) }),
    ]);
    return button;
  }

  bar.append(
    chip('info'), chip('warning'), chip('error'),
    el('span', { class: 'grow' }),
    el('button', {
      class: 'btn small', text: 'مسح', title: 'امسح السجل',
      onclick: () => { ctx.clearLog(); paint(); },
    }),
    el('button', {
      class: 'btn small', text: 'طيّ', title: 'اجمع السطور المتكررة في سطر بعدّاد',
      onclick: (event) => {
        ctx.toggleCollapse();
        event.currentTarget.classList.toggle('on', ctx.collapsed());
        paint();
      },
    }),
    el('button', {
      class: 'btn small', text: 'التوقف عند خطأ', title: 'أوقف التشغيل عند تسجيل خطأ',
      onclick: (event) => { ctx.togglePauseOnError(); event.currentTarget.classList.toggle('on', ctx.pauseOnError()); },
    }),
  );
  root.append(bar, list);

  function paint() {
    list.textContent = '';
    counts.error = 0; counts.warning = 0; counts.info = 0;
    const lines = ctx.logLines();
    for (const line of lines) {
      counts[line.severity] = (counts[line.severity] || 0) + 1;
    }
    for (const line of lines) {
      if (!filters[line.severity]) continue;
      list.appendChild(el('div', { class: `log-line ${line.severity}`, title: line.source || '' }, [
        el('span', { class: 'log-time', text: line.time }),
        el('span', { class: 'log-sev', html: icon(SEVERITY_ICON[line.severity], { size: 11 }) }),
        el('span', { class: 'log-source', text: line.source }),
        el('span', { class: 'log-text', text: line.text }),
        line.count > 1 ? el('span', { class: 'log-count', text: `×${line.count}` }) : null,
      ]));
    }
    if (list.childElementCount === 0) {
      list.appendChild(el('div', { class: 'hint', text: 'لا سجل عند هذه المستويات.' }));
    }
    for (const button of bar.querySelectorAll('.chip')) {
      const severity = button.querySelector('.chip-label').textContent;
      button.querySelector('.chip-count').textContent = String(counts[severity] || 0);
    }
    list.scrollTop = list.scrollHeight;
  }

  paint();
  ctx.on('log', paint);
  ctx.on('change', paint);
  return root;
}

// ---- Profiler --------------------------------------------------------------

export function renderProfiler(ctx) {
  const root = el('div', { class: 'panel-body profiler' });
  let samples = [];

  function paint() {
    const stats = ctx.stats();
    if (!stats) {
      root.textContent = '';
      const why = ctx.statsError ? ctx.statsError() : '';
      root.appendChild(el('div', { class: 'hint', text: 'المحرك لم يُبلّغ بعد.' }));
      if (why) root.appendChild(el('div', { class: 'hint mono', text: why }));
      return;
    }
    if (stats.fps > 0) {
      samples.push(1000 / stats.fps);
      if (samples.length > 120) samples = samples.slice(-120);
    }
    const sorted = samples.slice().sort((a, b) => a - b);
    const at = (q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0);
    const average = sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : 0;
    root.textContent = '';
    const rows = [
      ['Frame', `${average.toFixed(1)} ms`, 'mean of the last ' + sorted.length + ' frames'],
      ['P95', `${at(0.95).toFixed(1)} ms`, '95th percentile frame time'],
      ['P99', `${at(0.99).toFixed(1)} ms`, '99th percentile frame time'],
      ['1% low', `${at(0.99).toFixed(1)} ms`, 'the slow tail, which is what a person feels'],
      ['FPS', stats.fps > 0 ? Math.round(stats.fps).toString() : '--', 'frames per second'],
      ['Triangles', Math.round(stats.triangles).toLocaleString(), 'drawn last frame'],
      ['Draw calls', String(Math.round(stats.drawCalls)), 'last frame'],
      ['Vertices', Math.round(stats.vertices).toLocaleString(), 'resident'],
      ['Textures', String(Math.round(stats.textures)), 'distinct on the GPU'],
    ];
    // Anti-aliasing is reported as what was asked for and what the context
    // answered, never as a setting the device was assumed to have taken. On the
    // low tier the page asks for it off; the device may still hand back samples.
    const asked = ctx.bridge && ctx.bridge.antialiasAsked ? ctx.bridge.antialiasAsked() : -1;
    const got = ctx.bridge && ctx.bridge.contextSamples ? ctx.bridge.contextSamples() : -1;
    if (asked >= 0 && got >= 0) {
      rows.push(['Anti-aliasing', got > 0 ? got + ' samples' : 'none',
        'the low tier asks for antialiasing off; the context reports what the device gives (' +
        (asked ? 'asked on' : 'asked off') + ')']);
    }
    for (const [label, value, note] of rows) {
      root.appendChild(el('div', { class: 'kv', title: note }, [
        el('span', { text: label }), el('b', { text: value }),
      ]));
    }
    root.appendChild(el('div', { class: 'hint', text: 'Frame times are sampled from the engine\'s own frame rate; a spike between samples is not counted.' }));
  }

  paint();
  ctx.on('stats', paint);
  return root;
}

// ---- Game view -------------------------------------------------------------

// The engine draws into one canvas. The Game view shows that same render,
// mirrored, because a second GL surface is a renderer change and not a panel:
// it is honest about being a mirror, and it updates at the same rate.
export function renderGame(ctx) {
  const root = el('div', { class: 'panel-body gameview' });
  const canvas = el('canvas', { class: 'mirror', 'aria-label': 'عرض اللعبة' });
  const note = el('div', { class: 'view-note', text: 'مرآة لهدف الرسم — المحرك يرسم لوحة واحدة' });
  root.append(canvas, note);

  function paint() {
    const source = ctx.canvas();
    if (!source || !canvas) return;
    const box = root.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(box.width * ratio));
    const h = Math.max(1, Math.floor(box.height * ratio));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const g = canvas.getContext('2d');
    if (!g) return;
    try { g.drawImage(source, 0, 0, canvas.width, canvas.height); } catch (error) { /* the source may not be ready */ }
  }

  ctx.on('frame', paint);
  return root;
}

// ---- Scene view ------------------------------------------------------------

// The scene panel hosts the engine's canvas: it is moved into the dock and sized
// by the layout, rather than the canvas floating behind the panels.
export function renderScene(ctx) {
  const root = el('div', { class: 'panel-body sceneview' });
  const host = el('div', { class: 'viewport-host', 'aria-label': 'عرض المشهد' });
  root.appendChild(host);
  ctx.attachCanvas(host);

  // An asset dragged out of the project panel lands in front of the camera: the
  // engine places by request, not by screen point, so the drop says which piece
  // and the engine decides where a click would have put it.
  root.addEventListener('dragover', (event) => {
    if (!event.dataTransfer.types.includes('application/x-nawah-asset')) return;
    event.preventDefault();
    root.classList.add('drop-target');
  });
  root.addEventListener('dragleave', () => root.classList.remove('drop-target'));
  root.addEventListener('drop', (event) => {
    const raw = event.dataTransfer.getData('application/x-nawah-asset');
    root.classList.remove('drop-target');
    if (!raw) return;
    event.preventDefault();
    try {
      const asset = JSON.parse(raw);
      ctx.placeAssetPath(asset.path, asset.name);
    } catch (error) { /* not ours */ }
  });
  const overlay = el('div', { class: 'view-overlay' });
  root.appendChild(overlay);
  function paint() {
    const tool = ctx.tool();
    const piece = ctx.selection();
    overlay.textContent = '';
    // The tool's own name, not its id: the id is what the registry calls it, and
    // 'select tool' under a scene is a word he should not have to translate.
    const toolNames = {
      select: 'أداة التحديد', move: 'أداة التحريك', rotate: 'أداة التدوير',
      scale: 'أداة التحجيم', rect: 'أداة المستطيل',
    };
    overlay.appendChild(el('span', { class: 'view-chip', text: toolNames[tool] || 'أداة التحديد' }));
    if (piece.has) {
      overlay.appendChild(el('span', {
        class: 'view-chip', text: `${ctx.pieceName(piece.index)}  ${fmt(piece.x, 1)}, ${fmt(piece.z, 1)}  ${Math.round(piece.turn)}°`,
      }));
    }
  }
  paint();
  ctx.on('change', paint);
  return root;
}

// ---- Documentation ---------------------------------------------------------

export function renderDocumentation(ctx) {
  const root = el('div', { class: 'panel-body docs' });
  const rows = ctx.shortcutTable();
  root.appendChild(el('div', { class: 'hint', text: 'كل أمر في هذا البناء، واختصاره، وهل يعمل الآن. الأمر المعطّل يحمل سبب تعطيله.' }));
  const table = el('table', { class: 'table' });
  table.appendChild(el('thead', {}, [el('tr', {}, [
    el('th', { text: 'الأمر' }), el('th', { text: 'الاختصار' }), el('th', { text: 'القسم' }), el('th', { text: 'الحالة' }),
  ])]));
  const body = el('tbody');
  for (const row of rows) {
    body.appendChild(el('tr', { class: row.enabled ? '' : 'off' }, [
      el('td', { text: row.label }),
      el('td', { class: 'kbd-cell', text: row.shortcut || '—' }),
      el('td', { text: row.section }),
      el('td', { class: row.enabled ? 'ok' : 'why', text: row.enabled ? 'ready' : row.reason }),
    ]));
  }
  table.appendChild(body);
  root.appendChild(table);
  return root;
}

export { el, pieceName, fmt, baseName, unavailableRow };
