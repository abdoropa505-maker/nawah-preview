// The nine field types section 6.4 of the UI document lists, as renderers.
//
// Every one of them follows the same rules from 6.3: the field shows its unit
// (m, degrees, kg, m/s), hovering it explains the property and its range, and a
// value that is not valid is refused with a clear message instead of being
// silently coerced into something the person did not type.
//
// A renderer takes a description of the property and returns the element. It
// never reaches into the editor: the caller passes onCommit/onChange, so the
// same field can drive a piece, a node or a setting.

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

// What a value's tooltip says: the property, its range and its unit, in that
// order, so a person who hovers learns the same thing from every field.
const rangeText = ({ min, max, unit }) => {
  const unitText = unit ? ` (${unit})` : '';
  if (min === undefined && max === undefined) return '';
  if (min !== undefined && max !== undefined) return `المدى: من ${min} إلى ${max}${unitText}`;
  if (min !== undefined) return `أصغر قيمة: ${min}${unitText}`;
  return `أكبر قيمة: ${max}${unitText}`;
};
const tip = (label, help, desc) => [label, help, desc && rangeText(desc)].filter(Boolean).join(' — ');

// A rejected value: the field goes back to what it held and the person is told
// why, rather than the number being quietly changed to something else.
const refuse = (input, previous, message) => {
  input.value = String(previous);
  input.classList.add('refused');
  input.title = message;
  input.dispatchEvent(new CustomEvent('field-refused', { bubbles: true, detail: { message } }));
  setTimeout(() => input.classList.remove('refused'), 1200);
};

const numberValue = (raw) => {
  const text = String(raw).trim().replace(/,/g, '.');
  if (text === '') return NaN;
  return Number(text);
};


// 6.2: dragging on the property's own name changes the value gradually, which
// is how a person nudges a number without typing. The label is the handle; a
// horizontal drag of `step` pixels moves the value by one step.
const scrub = (handle, input, { step = 1, min, max, onValue }) => {
  let startX = 0;
  let startValue = 0;
  let active = false;
  handle.classList.add('scrubbable');
  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    active = true;
    startX = event.clientX;
    startValue = numberValue(input.value);
    if (!Number.isFinite(startValue)) startValue = 0;
    handle.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  handle.addEventListener('pointermove', (event) => {
    if (!active) return;
    const per = step > 0 ? step : 0.1;
    let next = startValue + Math.round((event.clientX - startX) / 4) * per;
    if (min !== undefined && next < min) next = min;
    if (max !== undefined && next > max) next = max;
    next = Math.round(next * 1000) / 1000;
    input.value = String(next);
    onValue(next);
  });
  const end = (event) => {
    if (!active) return;
    active = false;
    try { handle.releasePointerCapture(event.pointerId); } catch (error) { /* already released */ }
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
};

// ---- 6.4 Float / Integer ------------------------------------------------
export function fieldNumber({
  label, value = 0, unit = '', min, max, step = 1, integer = false,
  help = '', axis = '', onCommit = () => {},
}) {
  const input = el('input', {
    class: 'num', type: 'text', inputmode: 'decimal', value: String(value),
    'aria-label': `${label}${unit ? ' (' + unit + ')' : ''}`,
    title: tip(label, help || 'قيمة رقمية', { min, max, unit }),
  });
  let held = value;
  const commit = () => {
    const next = numberValue(input.value);
    if (!Number.isFinite(next)) { refuse(input, held, 'ليست قيمة رقمية: اكتب رقمًا.'); return; }
    if (integer && !Number.isInteger(next)) { refuse(input, held, 'هذا الحقل يقبل أعدادًا صحيحة فقط.'); return; }
    if (min !== undefined && next < min) { refuse(input, held, `أصغر قيمة مسموحة ${min}${unit ? ' ' + unit : ''}.`); return; }
    if (max !== undefined && next > max) { refuse(input, held, `أكبر قيمة مسموحة ${max}${unit ? ' ' + unit : ''}.`); return; }
    held = next;
    onCommit(next);
  };
  input.addEventListener('change', commit);
  input.addEventListener('blur', commit);
  // Double-click selects the value, which is what 6.2 asks of every number field.
  input.addEventListener('dblclick', () => input.select());
  const labelNode = el('span', { class: 'field-label', text: label, title: 'اسحب أفقيًا على الاسم لتغيير القيمة تدريجيًا' });
  // Only the field moves during the drag; the value is committed once, on
  // release, so the panel is not rebuilt under the finger mid-gesture.
  scrub(labelNode, input, { step, min, max, onValue: (v) => { held = v; } });
  return el('label', { class: `field num-field${axis ? ' axis' : ''}` }, [
    axis ? el('span', { class: 'axis-tag', text: axis }) : null,
    labelNode,
    input,
    unit ? el('span', { class: 'unit', text: unit }) : null,
  ]);
}

// ---- 6.4 Vector2 / Vector3 ---------------------------------------------
// Adjacent axis fields, one per axis, each with its own value. `onCommit`
// receives the whole vector, so a caller cannot end up with two axes updated
// and the third stale.
export function fieldVector({ label, value, axes = ['x', 'y', 'z'], units = {}, min, max, step = 0.5, help = '', onCommit = () => {} }) {
  const current = { ...value };
  const fields = axes.map((axis) => {
    const input = el('input', {
      class: 'num', type: 'text', inputmode: 'decimal', value: String(current[axis] ?? 0),
      'aria-label': `${label} ${axis.toUpperCase()}${units[axis] ? ' (' + units[axis] + ')' : ''}`,
      title: tip(`${label} ${axis.toUpperCase()}`, help || 'أحد محاور المتجه', { min, max, unit: units[axis] }),
    });
    const commit = () => {
      const next = numberValue(input.value);
      if (!Number.isFinite(next)) { refuse(input, current[axis], 'ليست قيمة رقمية: اكتب رقمًا.'); return; }
      if (min !== undefined && next < min) { refuse(input, current[axis], `أصغر قيمة مسموحة ${min}.`); return; }
      if (max !== undefined && next > max) { refuse(input, current[axis], `أكبر قيمة مسموحة ${max}.`); return; }
      current[axis] = next;
      onCommit({ ...current });
    };
    input.addEventListener('change', commit);
    input.addEventListener('blur', commit);
    input.addEventListener('dblclick', () => input.select());
    const handle = el('span', { class: 'axis-tag', text: axis.toUpperCase(), title: 'اسحب أفقيًا على المحور لتغيير القيمة تدريجيًا' });
    scrub(handle, input, { step, min, max, onValue: (v) => { current[axis] = v; } });
    return el('div', { class: 'vec-axis' }, [
      handle,
      input,
      units[axis] ? el('span', { class: 'unit', text: units[axis] }) : null,
    ]);
  });
  return el('div', { class: 'field vec-field' }, [
    el('span', { class: 'field-label', text: label }),
    el('div', { class: 'vec' }, fields),
  ]);
}

// ---- 6.4 Boolean --------------------------------------------------------
export function fieldBoolean({ label, value = false, help = '', disabled = false, reason = '', onChange = () => {} }) {
  const box = el('input', { type: 'checkbox', checked: !!value, disabled: disabled, 'aria-label': label });
  box.addEventListener('change', () => onChange(box.checked));
  return el('label', { class: 'field bool-field', title: tip(label, reason || help || 'مفتاح تشغيل/إيقاف') }, [
    box, el('span', { class: 'field-label', text: label }),
  ]);
}

// ---- 6.4 Enum ----------------------------------------------------------
export function fieldEnum({ label, value, options = [], help = '', onChange = () => {} }) {
  const select = el('select', { class: 'field-select', 'aria-label': label, title: tip(label, help || 'اختر واحدة من القيم') },
    options.map((option) => el('option', { value: option.value, text: option.label, selected: option.value === value })));
  select.addEventListener('change', () => onChange(select.value));
  return el('label', { class: 'field enum-field' }, [
    el('span', { class: 'field-label', text: label }),
    select,
  ]);
}

// ---- 6.4 Text ----------------------------------------------------------
export function fieldText({ label, value = '', help = '', placeholder = '', validate = () => '', onCommit = () => {} }) {
  const input = el('input', {
    class: 'name-input', type: 'text', value: value, placeholder: placeholder,
    'aria-label': label, title: tip(label, help || 'نص'),
  });
  let held = value;
  const commit = () => {
    const message = validate(input.value);
    if (message) { refuse(input, held, message); return; }
    held = input.value;
    onCommit(input.value);
  };
  input.addEventListener('change', commit);
  input.addEventListener('blur', commit);
  input.addEventListener('dblclick', () => input.select());
  return input;
}

// ---- 6.4 Asset Reference -----------------------------------------------
// The asset's name, a button to pick another, and Ping, which shows the asset
// in the project browser. A reference with no pick target says so instead of
// offering a button that cannot work.
export function fieldAssetRef({ label, name, help = '', onPick = null, onPing = null, pickReason = '' }) {
  return el('div', { class: 'field asset-ref' }, [
    el('span', { class: 'field-label', text: label }),
    el('b', { class: 'asset-name', text: name, title: help || name }),
    el('button', {
      class: `btn small${onPick ? '' : ' disabled'}`, text: 'اختيار',
      title: onPick ? 'اختر أصلًا آخر لهذا الحقل' : (pickReason || 'لا أصل آخر يمكن اختياره هنا'),
      onclick: () => { if (onPick) onPick(); },
    }),
    el('button', {
      class: `btn small${onPing ? '' : ' disabled'}`, text: 'Ping',
      title: onPing ? 'أظهر هذا الأصل في لوحة المشروع' : 'لا لوحة مشروع لإظهاره فيها',
      onclick: () => { if (onPing) onPing(); },
    }),
  ]);
}

// ---- 6.4 Color ---------------------------------------------------------
// A colour square plus its channels. `model` picks RGBA (0-255) or HSV.
export function fieldColor({ label, value = { r: 255, g: 255, b: 255, a: 1 }, model = 'rgba', help = '', onChange = () => {} }) {
  const current = { ...value };
  const swatch = el('span', { class: 'swatch' });
  const paint = () => {
    const { r = 0, g = 0, b = 0, a = 1 } = current;
    swatch.style.background = `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${a})`;
  };
  paint();
  const channels = model === 'hsv' ? ['h', 's', 'v'] : ['r', 'g', 'b', 'a'];
  const inputs = channels.map((channel) => {
    const input = el('input', {
      class: 'num', type: 'text', inputmode: 'decimal', value: String(current[channel] ?? 0),
      'aria-label': `${label} ${channel.toUpperCase()}`, title: tip(`${label} ${channel.toUpperCase()}`, 'قناة لون', { min: 0, max: 255 }),
    });
    const commit = () => {
      const next = numberValue(input.value);
      if (!Number.isFinite(next) || next < 0 || next > 255) { refuse(input, current[channel], 'قناة اللون من 0 إلى 255.'); return; }
      current[channel] = next;
      paint();
      onChange({ ...current });
    };
    input.addEventListener('change', commit);
    input.addEventListener('blur', commit);
    return el('div', { class: 'vec-axis' }, [el('span', { class: 'axis-tag', text: channel.toUpperCase() }), input]);
  });
  return el('div', { class: 'field color-field', title: tip(label, help || 'لون') }, [
    el('span', { class: 'field-label', text: label }), swatch, el('div', { class: 'vec' }, inputs),
  ]);
}

// ---- 6.4 Layer Mask ----------------------------------------------------
export function fieldLayerMask({ label, value = [], layers = [], help = '', onChange = () => {} }) {
  const chosen = new Set(value);
  const rows = layers.map((layer) => {
    const box = el('input', { type: 'checkbox', checked: chosen.has(layer.id), 'aria-label': layer.name });
    box.addEventListener('change', () => {
      if (box.checked) chosen.add(layer.id); else chosen.delete(layer.id);
      onChange([...chosen]);
    });
    return el('label', { class: 'mask-row' }, [box, el('span', { text: layer.name })]);
  });
  return el('div', { class: 'field mask-field', title: tip(label, help || 'قائمة متعددة الاختيار') }, [
    el('span', { class: 'field-label', text: label }), el('div', { class: 'mask-list' }, rows),
  ]);
}

// ---- 6.4 Curve ---------------------------------------------------------
// A time curve: keys on a 0..1 by 0..1 grid, dragged with the pointer. The
// caller owns the keys; this renders and edits them.
export function fieldCurve({ label, keys = [], help = '', width = 220, height = 90, onChange = () => {} }) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'curve');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  svg.setAttribute('aria-label', label);
  const points = keys.map((k) => ({ ...k }));
  const draw = () => {
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    path.setAttribute('points', points.map((k) => `${(k.t * width).toFixed(1)},${((1 - k.v) * height).toFixed(1)}`).join(' '));
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', '#35e0cc');
    path.setAttribute('stroke-width', '2');
    svg.appendChild(path);
    for (const [i, k] of points.entries()) {
      const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      dot.setAttribute('cx', String(k.t * width));
      dot.setAttribute('cy', String((1 - k.v) * height));
      dot.setAttribute('r', '4');
      dot.setAttribute('fill', '#8ff');
      dot.setAttribute('data-key', String(i));
      svg.appendChild(dot);
    }
  };
  draw();
  let dragging = -1;
  const move = (event) => {
    if (dragging < 0) return;
    const box = svg.getBoundingClientRect();
    const t = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    const v = Math.min(1, Math.max(0, 1 - (event.clientY - box.top) / box.height));
    points[dragging] = { t, v };
    draw();
    onChange(points.map((k) => ({ ...k })));
  };
  svg.addEventListener('pointerdown', (event) => {
    const key = Number(event.target.getAttribute && event.target.getAttribute('data-key'));
    dragging = Number.isInteger(key) && !Number.isNaN(key) ? key : -1;
    if (dragging >= 0) svg.setPointerCapture(event.pointerId);
  });
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerup', () => { dragging = -1; });
  return el('div', { class: 'field curve-field', title: tip(label, help || 'منحنى زمني: اسحب النقاط') }, [
    el('span', { class: 'field-label', text: label }), svg,
  ]);
}

// What 6.4 lists, in its own order, so a caller can report what it mounted and
// what it could not, by the document's own names.
export const FIELD_TYPES = [
  'Float/Integer', 'Vector2/Vector3', 'Color', 'Asset Reference', 'Enum',
  'Boolean', 'Curve', 'Layer Mask', 'Text',
];
