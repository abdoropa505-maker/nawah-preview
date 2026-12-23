// The dock layout: what panels exist, where they sit, and what is written down.
//
// A layout is a tree. A split holds children side by side or one above the
// other with a size for each; a tabs node holds the panels that share one
// frame. Floating panels are kept beside the tree. The tree is plain data so it
// can be written to a settings file, read back, checked, and repaired when a
// build removes a panel or a stored layout is nonsense - a broken layout must
// open the editor, not a blank window.

export const DEFAULT_SIZES = {
  left: 0.24,
  centre: 0.62,
  right: 0.21,
  top: 0.67,
  bottom: 0.33,
  projectShare: 0.56,
};

export function defaultLayout() {
  return {
    version: 1,
    root: {
      type: 'split', dir: 'col', sizes: [DEFAULT_SIZES.top, DEFAULT_SIZES.bottom], children: [
        {
          type: 'split', dir: 'row', sizes: [DEFAULT_SIZES.left, DEFAULT_SIZES.centre, DEFAULT_SIZES.right],
          children: [
            { type: 'tabs', panels: ['hierarchy'], active: 'hierarchy' },
            { type: 'tabs', panels: ['scene', 'game'], active: 'scene' },
            { type: 'tabs', panels: ['inspector'], active: 'inspector' },
          ],
        },
        {
          type: 'split', dir: 'row', sizes: [DEFAULT_SIZES.projectShare, 1 - DEFAULT_SIZES.projectShare],
          children: [
            { type: 'tabs', panels: ['project'], active: 'project' },
            { type: 'tabs', panels: ['console', 'profiler'], active: 'console' },
          ],
        },
      ],
    },
    floats: [],
  };
}

const isFiniteNumber = (n) => typeof n === 'number' && Number.isFinite(n);

function clone(node) {
  return JSON.parse(JSON.stringify(node));
}

// Depth-first list of tabs nodes.
function tabsNodes(node, out = []) {
  if (!node) return out;
  if (node.type === 'tabs') { out.push(node); return out; }
  for (const child of node.children || []) tabsNodes(child, out);
  return out;
}

function splits(node, out = []) {
  if (!node) return out;
  if (node.type === 'split') {
    out.push(node);
    for (const child of node.children || []) splits(child, out);
  }
  return out;
}

function parentOf(node, target, parent = null) {
  if (!node) return null;
  if (node === target) return parent;
  for (const child of node.children || []) {
    const found = parentOf(child, target, node);
    if (found !== undefined && found !== null) return found;
  }
  return null;
}

export function panelIds(layout) {
  const ids = [];
  for (const tabs of tabsNodes(layout.root)) ids.push(...tabs.panels);
  for (const float of layout.floats || []) ids.push(float.panel);
  return ids;
}

export function findPanel(layout, panel) {
  for (const tabs of tabsNodes(layout.root)) {
    if (tabs.panels.includes(panel)) return { where: 'docked', tabs };
  }
  const float = (layout.floats || []).find((f) => f.panel === panel);
  return float ? { where: 'floating', float } : null;
}

export function isOpen(layout, panel) {
  return findPanel(layout, panel) !== null;
}

export function activePanel(layout, panel) {
  const found = findPanel(layout, panel);
  if (!found || found.where !== 'docked') return false;
  return found.tabs.active === panel;
}

// Open a panel, in the leaf it was last in if the layout remembers one, else in
// the first leaf that already holds a sibling of the same family.
export function showPanel(layout, panel, { family = [] } = {}) {
  if (isOpen(layout, panel)) {
    const found = findPanel(layout, panel);
    if (found.where === 'docked') found.tabs.active = panel;
    return layout;
  }
  const allTabs = tabsNodes(layout.root);
  const host = allTabs.find((t) => t.panels.some((p) => family.includes(p))) || allTabs[allTabs.length - 1];
  if (!host) return layout;
  host.panels.push(panel);
  host.active = panel;
  return layout;
}

// Close a panel. A leaf that empties takes its slot out of the split, so a
// closed panel does not leave a gap where it used to be.
export function hidePanel(layout, panel) {
  const floatIndex = (layout.floats || []).findIndex((f) => f.panel === panel);
  if (floatIndex >= 0) {
    layout.floats.splice(floatIndex, 1);
    return layout;
  }
  for (const tabs of tabsNodes(layout.root)) {
    const at = tabs.panels.indexOf(panel);
    if (at < 0) continue;
    tabs.panels.splice(at, 1);
    if (tabs.active === panel) tabs.active = tabs.panels[0] || null;
    if (tabs.panels.length === 0) removeLeaf(layout, tabs);
    return layout;
  }
  return layout;
}

function removeLeaf(layout, leaf) {
  const parent = parentOf(layout.root, leaf);
  if (!parent) return;
  const at = parent.children.indexOf(leaf);
  if (at < 0) return;
  parent.children.splice(at, 1);
  parent.sizes.splice(at, 1);
  const total = parent.sizes.reduce((a, b) => a + b, 0) || 1;
  parent.sizes = parent.sizes.map((s) => s / total);
  if (parent.children.length === 1) {
    // A split with one child is the child: replace it in place.
    const only = parent.children[0];
    const grand = parentOf(layout.root, parent);
    if (grand) {
      grand.children[grand.children.indexOf(parent)] = only;
    } else {
      layout.root = only;
    }
  }
}

export function togglePanel(layout, panel, options) {
  return isOpen(layout, panel) ? hidePanel(layout, panel) : showPanel(layout, panel, options);
}

// Move a panel onto another panel: 'center' joins its tabs, an edge splits that
// leaf in two. This is what a drag of a panel's title does.
export function movePanel(layout, panel, targetPanel, edge = 'center') {
  if (panel === targetPanel) return layout;
  const target = findPanel(layout, targetPanel);
  hidePanel(layout, panel);
  if (!target) return showPanel(layout, panel);
  if (target.where === 'floating') {
    return showPanel(layout, panel);
  }
  const tabs = target.tabs;
  if (edge === 'center') {
    tabs.panels.push(panel);
    tabs.active = panel;
    return layout;
  }
  const parent = parentOf(layout.root, tabs);
  if (!parent) {
    tabs.panels.push(panel);
    tabs.active = panel;
    return layout;
  }
  const at = parent.children.indexOf(tabs);
  const dir = edge === 'left' || edge === 'right' ? 'row' : 'col';
  const before = edge === 'left' || edge === 'top';
  const share = parent.sizes[at] || 1 / parent.children.length;
  const leaf = { type: 'tabs', panels: [panel], active: panel };
  if (parent.dir === dir) {
    parent.children.splice(before ? at : at + 1, 0, leaf);
    parent.sizes.splice(before ? at : at + 1, 0, share * 0.4);
    parent.sizes[before ? at + 1 : at] = share * 0.6;
    const total = parent.sizes.reduce((a, b) => a + b, 0) || 1;
    parent.sizes = parent.sizes.map((s) => s / total);
    return layout;
  }
  const replacement = {
    type: 'split', dir, sizes: before ? [0.4, 0.6] : [0.6, 0.4],
    children: before ? [leaf, tabs] : [tabs, leaf],
  };
  parent.children[at] = replacement;
  return layout;
}

export function floatPanel(layout, panel, rect = {}) {
  hidePanel(layout, panel);
  layout.floats = layout.floats || [];
  layout.floats.push({
    panel,
    x: isFiniteNumber(rect.x) ? rect.x : 120,
    y: isFiniteNumber(rect.y) ? rect.y : 120,
    w: isFiniteNumber(rect.w) ? rect.w : 340,
    h: isFiniteNumber(rect.h) ? rect.h : 260,
  });
  return layout;
}

export function dockPanel(layout, panel, targetPanel, edge) {
  const floatIndex = (layout.floats || []).findIndex((f) => f.panel === panel);
  if (floatIndex >= 0) layout.floats.splice(floatIndex, 1);
  return movePanel(layout, panel, targetPanel, edge);
}

export function setSizes(layout, path, sizes) {
  let node = layout.root;
  for (const index of path) {
    if (!node.children || !node.children[index]) return layout;
    node = node.children[index];
  }
  if (node.type !== 'split' || !Array.isArray(sizes)) return layout;
  const clean = sizes.map((s) => (isFiniteNumber(s) && s > 0.02 ? s : 0.02));
  const total = clean.reduce((a, b) => a + b, 0) || 1;
  node.sizes = clean.map((s) => s / total);
  return layout;
}

export function resetLayout() { return defaultLayout(); }

// A stored layout is data from disk: it can name a panel this build does not
// have, carry sizes that do not add up, or be a string where an object should
// be. Everything is checked, and a layout that cannot be repaired falls back to
// the default rather than leaving the editor with no panels.
export function sanitizeLayout(raw, knownPanels) {
  const fallback = defaultLayout();
  if (!raw || typeof raw !== 'object' || !raw.root) return { layout: fallback, repairs: ['no stored layout'] };
  const repairs = [];
  const known = new Set(knownPanels);
  const seen = new Set();

  const cleanNode = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > 8) { repairs.push('dropped a broken node'); return null; }
    if (node.type === 'tabs') {
      const panels = (Array.isArray(node.panels) ? node.panels : [])
        .filter((p) => {
          if (typeof p !== 'string') return false;
          if (!known.has(p)) { repairs.push(`dropped unknown panel "${p}"`); return false; }
          if (seen.has(p)) { repairs.push(`dropped duplicate panel "${p}"`); return false; }
          seen.add(p);
          return true;
        });
      if (panels.length === 0) return null;
      const active = panels.includes(node.active) ? node.active : panels[0];
      if (active !== node.active) repairs.push('reset an active tab');
      return { type: 'tabs', panels, active };
    }
    if (node.type === 'split') {
      const children = (Array.isArray(node.children) ? node.children : [])
        .map((child) => cleanNode(child, depth + 1)).filter(Boolean);
      if (children.length === 0) return null;
      if (children.length === 1) { repairs.push('collapsed a split with one child'); return children[0]; }
      const dir = node.dir === 'col' ? 'col' : 'row';
      if (dir !== node.dir) repairs.push('reset a split direction');
      let sizes = Array.isArray(node.sizes) ? node.sizes.slice(0, children.length) : [];
      while (sizes.length < children.length) sizes.push(1 / children.length);
      const bad = sizes.some((s) => !isFiniteNumber(s) || s <= 0);
      if (bad) { repairs.push('reset split sizes'); sizes = children.map(() => 1 / children.length); }
      const total = sizes.reduce((a, b) => a + b, 0) || 1;
      return { type: 'split', dir, children, sizes: sizes.map((s) => s / total) };
    }
    repairs.push(`dropped a node of type "${node.type}"`);
    return null;
  };

  const root = cleanNode(raw.root, 0);
  if (!root) return { layout: fallback, repairs: [...repairs, 'the layout had no usable panels'] };

  const floats = [];
  if (Array.isArray(raw.floats)) {
    for (const float of raw.floats) {
      if (!float || typeof float.panel !== 'string') continue;
      if (!known.has(float.panel) || seen.has(float.panel)) { repairs.push(`dropped float "${float.panel}"`); continue; }
      seen.add(float.panel);
      floats.push({
        panel: float.panel,
        x: isFiniteNumber(float.x) ? float.x : 120,
        y: isFiniteNumber(float.y) ? float.y : 120,
        w: isFiniteNumber(float.w) && float.w > 80 ? float.w : 340,
        h: isFiniteNumber(float.h) && float.h > 80 ? float.h : 260,
      });
    }
  }
  return { layout: { version: 1, root, floats }, repairs };
}

export function serializeLayout(layout) {
  return { version: 1, root: clone(layout.root), floats: clone(layout.floats || []) };
}
