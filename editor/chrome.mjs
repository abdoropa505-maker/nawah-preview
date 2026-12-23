// The chrome: the title bar, the menu bar, the toolbar, the dock and the
// windows that sit over them.
//
// Nothing here decides what a command means. It draws the registry and asks it
// for state; a click becomes registry.execute(id). That is what keeps a menu
// item, a toolbar button and a key press the same command with the same rules.

import { icon } from './icons.mjs';
import { el } from './panels.mjs';
import { findPanel } from './layout.mjs';

export function buildTitleBar(app) {
  const ctx = app.ctx;
  const project = ctx.project();
  const scene = ctx.sceneName() || 'مشهد بدون اسم';
  const dirty = ctx.dirty();
  // On a phone the menus live in a drawer, so the button that opens it is part
  // of the title bar and is rebuilt with it.
  const drawer = ctx.isPhone ? el('button', {
    class: 'drawer-btn', 'aria-label': 'القوائم', title: 'القوائم', text: '\u2630',
    onclick: () => ctx.toggleMenuDrawer(),
  }) : null;
  return el('div', { class: 'titlebar', role: 'banner' }, [
    drawer,
    el('span', { class: 'brand-mark', html: icon('entity-new', { size: 15 }) }),
    el('span', { class: 'app-name', text: 'Nawah' }),
    el('span', { class: 'divider' }),
    el('span', {
      class: 'title-project', title: project.path || 'not saved yet',
      text: project.name || 'مشروع بدون اسم',
    }),
    el('span', { class: 'title-sep', text: '·' }),
    el('span', { class: 'title-scene', text: scene }),
    dirty ? el('span', { class: 'dirty', title: 'تغييرات غير محفوظة', text: '*' }) : null,
    el('span', { class: 'grow' }),
    buildProChip(ctx),
    // Not the frame rate: a stranger opening this link should not meet a number
    // that depends on the machine they happen to have. The real figure is in the
    // الأرقام panel.
    el('span', { class: 'title-note', text: ctx.engineReady() ? 'جاهز' : 'جارٍ تحميل المحرك' }),
    el('span', { class: 'divider' }),
    el('button', {
      class: 'btn ghost small', title: 'أعد اللوحات كما بدأت',
      text: 'ترتيب افتراضي',
      onclick: () => ctx.execute('window.resetLayout'),
    }),
  ]);
}

// A stranger who opens the link from his CV lands in the editor, not on the hub,
// so the one line that says what this thing can do has to live in the editor's
// own header. Short enough to read at 390 without wrapping.
// What PRO means here, in one place: a gold chip in the header, and a line that
// says exactly what it stands for. Nothing wears the badge that does not work.
export const PRO_FEATURES = [
  'PBR بخرائطه: اللون والخشونة والمعدن والإطباق',
  'ظلال حقيقية بخريطة عمق',
  'تظليل بيئي (AO)',
  'تنعيم حواف 4x',
  'فيزياء Jolt',
  'تحديد متعدد',
  'تقريب مثبّت على إصبعين',
  'دوران حول المركز',
];

export function proLine() {
  return 'PRO تعني: يعمل فعلاً في هذا المحرك الآن. ' + PRO_FEATURES.join('، ') + '.';
}

// The badge opens the list itself, as a sheet: a toast is gone before it is read,
// and on a phone it lands under the chips. This is the same card the inspector
// shows, at full height, above the bottom bar, dismissed by its own button or a
// tap outside it.
export function openProSheet(ctx) {
  const existing = document.querySelector('.pro-sheet');
  if (existing) { existing.remove(); return null; }
  const close = () => { sheet.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (event) => { if (event.key === 'Escape') close(); };
  const sheet = el('div', { class: 'pro-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'PRO' }, [
    el('div', { class: 'pro-sheet-head' }, [
      el('span', { class: 'pro-chip', text: 'PRO' }),
      el('span', { class: 'pro-sheet-title', text: 'ما يعمل فعلاً في هذا المحرك' }),
      el('button', { class: 'pro-sheet-close', type: 'button', 'aria-label': 'إغلاق', text: '\u2715', onclick: close }),
    ]),
    el('p', { class: 'pro-sheet-line', text: 'PRO هنا تعني: الميزة موجودة وتعمل في هذا البناء، لا وعداً بها.' }),
    el('div', { class: 'pro-sheet-body' }, PRO_FEATURES.map((line) => el('div', { class: 'pro-line', text: line }))),
  ]);
  const scrim = el('div', { class: 'pro-scrim', onclick: close });
  document.body.append(scrim, sheet);
  document.addEventListener('keydown', onKey);
  if (ctx && ctx.log) ctx.log('PRO: opened the feature list', 'info', 'editor');
  return sheet;
}

export function buildProChip(ctx) {
  return el('button', {
    class: 'pro-chip pro-chip-btn', type: 'button', title: proLine(),
    'aria-label': 'PRO: ما يعمل فعلاً في هذا المحرك',
    onclick: () => openProSheet(ctx),
  }, [el('span', { text: 'PRO' })]);
}

export function buildStatusLine() {
  return el('div', {
    class: 'status-line', role: 'status',
    title: 'المرحلة ٢: القطعة تسقط وتستقر، والصلب والشفاف يحجبان، والمحرر يعمل',
  }, [
    el('span', { class: 'status-line-phase', text: 'المرحلة ٢' }),
    el('span', { class: 'status-line-sep', text: '·' }),
    el('span', { class: 'status-line-item', 'data-physics': '1', text: 'الفيزياء: تُقرأ' }),
    el('span', { class: 'status-line-sep', text: '·' }),
    el('span', { class: 'status-line-item', text: 'الصلب والشفاف يحجبان' }),
    el('span', { class: 'status-line-sep', text: '·' }),
    el('span', { class: 'status-line-item', text: 'المحرر يعمل' }),
  ]);
}

// ---- menu bar --------------------------------------------------------------

export function buildMenuBar(app) {
  const ctx = app.ctx;
  const bar = el('div', { class: 'menubar', role: 'menubar', 'aria-label': 'القائمة الرئيسية' });
  // The seven roots are registry keys, which stay English so a command can be
  // found by the same word everywhere in the code. What the bar shows is Arabic,
  // because the bar is read by a person.
  const MENU_NAMES = {
    File: 'ملف', Edit: 'تحرير', GameObject: 'العناصر', Component: 'المكوّنات',
    Assets: 'الأصول', Window: 'النافذة', Help: 'مساعدة', 'Scene/Project': 'المشهد/المشروع',
  };
  const roots = app.registry.menuRoots();
  let openRoot = null;
  let openMenu = null;

  const close = () => {
    if (openMenu) { openMenu.remove(); openMenu = null; }
    for (const button of bar.querySelectorAll('.menu-root')) button.setAttribute('aria-expanded', 'false');
    openRoot = null;
  };

  const openMenuFor = (rootName, anchor) => {
    close();
    openRoot = rootName;
    anchor.setAttribute('aria-expanded', 'true');
    const menu = buildMenuPanel(app, rootName, { onDone: close });
    menu.classList.add('menu-panel');
    const rect = anchor.getBoundingClientRect();
    menu.style.left = `${Math.round(rect.left)}px`;
    menu.style.top = `${Math.round(rect.bottom + 2)}px`;
    document.body.appendChild(menu);
    openMenu = menu;
    const firstEnabled = menu.querySelector('.menu-item:not(.disabled)');
    if (firstEnabled) firstEnabled.focus();
  };

  for (const root of roots) {
    const button = el('button', {
      class: 'menu-root', role: 'menuitem', 'aria-haspopup': 'true', 'aria-expanded': 'false',
      text: MENU_NAMES[root] || root,
      onclick: (event) => {
        event.stopPropagation();
        if (openRoot === root) close(); else openMenuFor(root, event.currentTarget);
      },
      onmouseenter: (event) => { if (openRoot && openRoot !== root) openMenuFor(root, event.currentTarget); },
    });
    bar.appendChild(button);
  }

  bar.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { close(); return; }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const buttons = [...bar.querySelectorAll('.menu-root')];
    const at = buttons.indexOf(document.activeElement);
    if (at < 0) return;
    event.preventDefault();
    const next = buttons[(at + (event.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length];
    next.focus();
    if (openRoot) openMenuFor(next.textContent, next);
  });

  document.addEventListener('click', (event) => {
    if (openMenu && !openMenu.contains(event.target) && !bar.contains(event.target)) close();
  });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') close(); });
  // The store is a destination of its own, and on a phone the drawer is where
  // destinations live. It opens the page's store and closes the drawer behind it.
  const store = el('button', {
    class: 'menu-root drawer-destination', role: 'menuitem', text: 'المتجر',
    title: 'افتح متجر النماذج',
    onclick: () => {
      close();
      if (app.closeDrawer) app.closeDrawer();
      const pageStore = document.getElementById('storeBtn');
      if (pageStore) pageStore.click();
    },
  });
  app.drawerStore = store;
  bar.prepend(store);

  app.closeMenus = close;
  return bar;
}

function buildMenuPanel(app, rootName, { onDone }) {
  const ctx = app.ctx;
  const panel = el('div', { class: 'menu-panel', role: 'menu', 'aria-label': rootName });
  const submenus = app.registry.submenus(rootName);
  const direct = app.registry.inMenu([rootName]);
  const lastGroup = { value: null };

  const addItem = (command, { into = panel, withSubmenu = false } = {}) => {
    const state = app.registry.state(command.id, ctx);
    const shortcut = app.registry.shortcutText(command.id);
    const item = el('button', {
      class: `menu-item${state.enabled ? '' : ' disabled'}${withSubmenu ? ' has-sub' : ''}`,
      role: 'menuitem', 'aria-disabled': state.enabled ? 'false' : 'true',
      title: state.enabled ? '' : state.reason,
      onclick: (event) => {
        event.stopPropagation();
        if (!state.enabled) { ctx.toast(state.reason, 'error'); return; }
        const result = app.registry.execute(command.id, ctx);
        if (!result.ok && result.reason) ctx.toast(result.reason, 'error');
        onDone();
      },
    }, [
      el('span', { class: 'ic-wrap', html: icon(command.icon, { size: 14 }) }),
      el('span', { class: 'menu-label', text: command.label }),
      state.enabled ? null : el('span', { class: 'menu-why', text: state.reason }),
      shortcut ? el('span', { class: 'menu-shortcut', text: shortcut }) : null,
      withSubmenu ? el('span', { class: 'menu-arrow', html: icon('chevron-right', { size: 12 }) }) : null,
    ]);
    into.appendChild(item);
    return item;
  };

  for (const command of direct) {
    if (command.group && command.group !== lastGroup.value) {
      if (lastGroup.value !== null) panel.appendChild(el('div', { class: 'menu-sep' }));
      lastGroup.value = command.group;
    }
    // A command that owns a list (recent projects, scenes) gets its entries
    // under it, built when the menu opens so it cannot go stale.
    const list = listFor(app, command.id);
    if (list) {
      const holder = el('div', { class: 'menu-sub' });
      addItem(command, { withSubmenu: true });
      for (const entry of list) {
        holder.appendChild(el('button', {
          class: 'menu-item sub', role: 'menuitem',
          onclick: (event) => { event.stopPropagation(); entry.run(); onDone(); },
        }, [
          el('span', { class: 'menu-label', text: entry.label }),
          entry.note ? el('span', { class: 'menu-note', text: entry.note }) : null,
        ]));
      }
      panel.appendChild(holder);
      continue;
    }
    addItem(command);
  }

  for (const sub of submenus) {
    panel.appendChild(el('div', { class: 'menu-sep' }));
    panel.appendChild(el('div', { class: 'menu-group-title', text: submenuName(sub) }));
    for (const command of app.registry.inMenu([rootName, sub])) addItem(command);
  }

  panel.addEventListener('keydown', (event) => {
    const items = [...panel.querySelectorAll('.menu-item')];
    const at = items.indexOf(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const next = items[(at + delta + items.length) % items.length];
      if (next) next.focus();
    }
  });
  return panel;
}

// Submenu titles, keyed by the name the registry groups commands under. The key
// stays English because it is what menu[1] holds and what inMenu() matches; only
// the label a person reads is Arabic. Same split as the catalogue aliases, and
// the reason the raw names were left alone until now: changing the key would
// empty the group rather than translate it.
const SUBMENU_NAMES = {
  '3D Object': 'مجسّمات', Light: 'إضاءة', Audio: 'صوت', UI: 'واجهة',
  Effects: 'مؤثرات', 'قطع الشارع': 'قطع الشارع',
};
const submenuName = (name) => SUBMENU_NAMES[name] || name;

// The dynamic lists a menu item can own.
function listFor(app, commandId) {
  const ctx = app.ctx;
  if (commandId === 'file.openRecent') {
    const recent = ctx.recentProjects();
    if (recent.length === 0) return null;
    return recent.slice(0, 8).map((project) => ({
      label: project.name,
      note: project.when ? new Date(project.when).toLocaleString() : '',
      run: () => ctx.openProject(project.name),
    }));
  }
  if (commandId === 'file.openScene') {
    return ctx.scenes().map((scene) => ({
      label: scene.name,
      note: scene.current ? 'مفتوح' : (scene.path || ''),
      run: () => ctx.openScene(scene),
    }));
  }
  return null;
}

// ---- toolbar ---------------------------------------------------------------

export function buildToolbar(app) {
  const ctx = app.ctx;
  const bar = el('div', { class: 'toolbar', role: 'toolbar', 'aria-label': 'الأدوات' });
  const commands = app.registry.list().filter((c) => c.toolbar);
  let lastGroup = null;
  for (const command of commands) {
    if (lastGroup !== null && command.group !== lastGroup) bar.appendChild(el('span', { class: 'tb-sep' }));
    lastGroup = command.group;
    const state = app.registry.state(command.id, ctx);
    const active = typeof command.active === 'function' ? !!command.active(ctx) : false;
    const badge = typeof command.badge === 'function' ? command.badge(ctx) : '';
    const button = el('button', {
      class: `tb-btn${active ? ' on' : ''}${state.enabled ? '' : ' disabled'}`,
      'aria-pressed': String(active), 'aria-disabled': state.enabled ? 'false' : 'true',
      title: state.enabled ? `${command.label}${app.registry.shortcutText(command.id) ? ' (' + app.registry.shortcutText(command.id) + ')' : ''}` : state.reason,
      onclick: () => {
        const result = app.registry.execute(command.id, ctx);
        if (!result.ok && result.reason) ctx.toast(result.reason, 'error');
      },
    }, [
      el('span', { class: 'ic-wrap', html: icon(command.icon, { size: 16 }) }),
      badge ? el('span', { class: 'tb-badge', text: badge }) : null,
    ]);
    bar.appendChild(button);
  }
  return bar;
}

// ---- dock ------------------------------------------------------------------

const PANEL_TITLES = {
  scene: 'المشهد', game: 'اللعبة', hierarchy: 'العناصر', inspector: 'الخصائص',
  project: 'المشروع', console: 'السجل', profiler: 'الأداء', documentation: 'التوثيق',
};

export function buildDock(app, host) {
  const layout = app.layout;
  const render = (node) => {
    if (!node) return el('div');
    if (node.type === 'tabs') return renderTabs(app, node);
    const wrap = el('div', { class: `split ${node.dir}` });
    node.children.forEach((child, index) => {
      if (index > 0) wrap.appendChild(makeSplitter(app, node, index));
      const pane = render(child);
      pane.style.flex = `${node.sizes[index] || 1 / node.children.length} 1 0`;
      wrap.appendChild(pane);
    });
    return wrap;
  };
  host.textContent = '';
  host.appendChild(render(layout.root));
  for (const float of layout.floats || []) host.appendChild(renderFloat(app, float));
}

function renderTabs(app, node) {
  const ctx = app.ctx;
  const wrap = el('div', { class: 'pane tabs' });
  const header = el('div', { class: 'tabbar', role: 'tablist' });
  const body = el('div', { class: 'pane-body' });

  for (const panel of node.panels) {
    const active = node.active === panel;
    const tab = el('button', {
      class: `tab${active ? ' on' : ''}`, role: 'tab', 'aria-selected': String(active),
      draggable: 'true', 'data-panel': panel,
      onclick: () => { node.active = panel; app.refresh(); },
      ondragstart: (event) => { event.dataTransfer.setData('text/plain', panel); },
    }, [
      el('span', { class: 'tab-label', text: PANEL_TITLES[panel] || panel }),
      el('span', {
        class: 'tab-close', html: icon('close', { size: 11 }), title: `Close ${PANEL_TITLES[panel] || panel}`,
        onclick: (event) => { event.stopPropagation(); app.togglePanel(panel); },
      }),
    ]);
    header.appendChild(tab);
  }
  const floatBtn = el('button', {
    class: 'tab-tool', title: 'افصل هذه اللوحة في نافذة خاصة', html: icon('float', { size: 12 }),
    onclick: () => app.floatPanel(node.active),
  });
  header.appendChild(el('span', { class: 'grow' }));
  header.appendChild(floatBtn);
  wrap.append(header, body);

  const active = node.active || node.panels[0];
  const content = app.panelContent(active);
  if (content) body.appendChild(content);
  else body.appendChild(el('div', { class: 'hint', text: 'هذه اللوحة بلا محتوى بعد.' }));

  // Drop target: an edge splits, the middle joins the tabs.
  const showEdge = (edge) => {
    body.dataset.edge = edge;
  };
  wrap.addEventListener('dragover', (event) => {
    if (!event.dataTransfer.types.includes('text/plain')) return;
    event.preventDefault();
    const rect = body.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    const edge = Math.min(x, y, 1 - x, 1 - y) > 0.25 ? 'center'
      : (x < 0.25 ? 'left' : (x > 0.75 ? 'right' : (y < 0.25 ? 'top' : 'bottom')));
    showEdge(edge);
  });
  wrap.addEventListener('dragleave', () => { delete body.dataset.edge; });
  wrap.addEventListener('drop', (event) => {
    const panel = event.dataTransfer.getData('text/plain');
    const edge = body.dataset.edge || 'center';
    delete body.dataset.edge;
    if (!panel) return;
    event.preventDefault();
    app.movePanel(panel, active, edge);
  });
  return wrap;
}

function renderFloat(app, float) {
  const wrap = el('div', {
    class: 'pane floating', style: `left:${float.x}px;top:${float.y}px;width:${float.w}px;height:${float.h}px`,
  });
  const header = el('div', { class: 'tabbar' }, [
    el('span', { class: 'tab-label', text: PANEL_TITLES[float.panel] || float.panel }),
    el('span', { class: 'grow' }),
    el('button', {
      class: 'tab-tool', title: 'أعد هذه اللوحة إلى التخطيط', html: icon('panel', { size: 12 }),
      onclick: () => app.dockFloating(float.panel),
    }),
    el('button', {
      class: 'tab-tool', title: 'إغلاق', html: icon('close', { size: 12 }),
      onclick: () => app.togglePanel(float.panel),
    }),
  ]);
  const body = el('div', { class: 'pane-body' });
  const content = app.panelContent(float.panel);
  if (content) body.appendChild(content);
  wrap.append(header, body);

  let drag = null;
  header.addEventListener('pointerdown', (event) => {
    if (event.target.closest('button')) return;
    drag = { x: event.clientX - float.x, y: event.clientY - float.y };
    header.setPointerCapture(event.pointerId);
  });
  header.addEventListener('pointermove', (event) => {
    if (!drag) return;
    float.x = Math.max(0, event.clientX - drag.x);
    float.y = Math.max(0, event.clientY - drag.y);
    wrap.style.left = `${float.x}px`;
    wrap.style.top = `${float.y}px`;
  });
  header.addEventListener('pointerup', () => { drag = null; app.saveLayout(); });
  return wrap;
}

function makeSplitter(app, node, index) {
  const handle = el('div', { class: `splitter ${node.dir}`, role: 'separator', tabindex: '0', 'aria-label': 'تغيير حجم اللوحات' });
  let start = null;
  handle.addEventListener('pointerdown', (event) => {
    start = { pos: node.dir === 'row' ? event.clientX : event.clientY, sizes: node.sizes.slice() };
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener('pointermove', (event) => {
    if (!start) return;
    const host = handle.parentElement.getBoundingClientRect();
    const total = node.dir === 'row' ? host.width : host.height;
    const now = node.dir === 'row' ? event.clientX : event.clientY;
    const delta = (now - start.pos) / (total || 1);
    const a = Math.max(0.08, start.sizes[index - 1] - delta);
    const b = Math.max(0.08, start.sizes[index] + delta);
    const sum = start.sizes.reduce((acc, s) => acc + s, 0);
    node.sizes[index - 1] = a;
    node.sizes[index] = b;
    const scale = sum / (a + b);
    node.sizes[index - 1] = a * scale;
    node.sizes[index] = b * scale;
    app.refreshDockOnly();
  });
  const finish = () => { if (start) { start = null; app.saveLayout(); } };
  handle.addEventListener('pointerup', finish);
  handle.addEventListener('pointercancel', finish);
  return handle;
}

// ---- toast and modal -------------------------------------------------------

export function showToast(host, message, kind = 'info') {
  const node = el('div', { class: `toast ${kind}`, role: 'status' }, [
    el('span', { class: 'ic-wrap', html: icon(kind === 'error' ? 'warning' : 'info', { size: 13 }) }),
    el('span', { text: message }),
  ]);
  host.appendChild(node);
  setTimeout(() => { node.classList.add('gone'); setTimeout(() => node.remove(), 300); }, kind === 'error' ? 6000 : 3200);
}

export function openModal(app, { title, body, actions = [], wide = false, onClose = null }) {
  const backdrop = el('div', { class: 'modal-backdrop' });
  const dialog = el('div', { class: `modal${wide ? ' wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    backdrop.remove();
    document.removeEventListener('keydown', onKey);
    // Every way out of a modal runs this: the ✕, Escape, a tap on the backdrop,
    // an action button. A caller that needs to know it closed - the tour marks
    // itself seen - hears about all of them, not only the buttons.
    if (onClose) { try { onClose(); } catch (error) { /* the caller's problem, not the modal's */ } }
  };
  const onKey = (event) => { if (event.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);

  const header = el('header', {}, [
    el('h2', { text: title }),
    el('button', { class: 'btn ghost small modal-close', text: '\u2715', 'aria-label': 'إغلاق', title: 'إغلاق', onclick: close }),
  ]);
  const content = el('div', { class: 'modal-body' }, body);
  const footer = el('footer', {});
  for (const action of actions) {
    footer.appendChild(el('button', {
      class: `btn ${action.kind || ''}`, text: action.label, title: action.title || '',
      onclick: () => { const keep = action.run ? action.run() : undefined; if (keep !== false) close(); },
    }));
  }
  dialog.append(header, content, footer);
  backdrop.appendChild(dialog);
  backdrop.addEventListener('click', (event) => { if (event.target === backdrop) close(); });
  app.modalHost.appendChild(backdrop);
  const first = dialog.querySelector('input, select, button.btn');
  if (first) first.focus();
  return { close, dialog };
}

export { PANEL_TITLES };
