// The icon set, one name per icon, section 14's list plus the ones the panels
// need. Drawn on a 24×24 grid, stroked, one colour: the document asks for a
// single-colour SVG set with fixed names and one meaning each, and an accessible
// label on every button that uses one.
//
// Each entry is the inside of an <svg> element. Nothing here is traced from
// another product's icon set.

export const ICONS = {
  // section 14's own list
  'cursor-select': '<path d="M5 3l6.5 15.5 2.2-6.1 6.1-2.2z"/>',
  'move-3d': '<path d="M12 3v18M3 12h18"/><path d="M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
  'rotate-3d': '<path d="M20 12a8 8 0 1 1-3.2-6.4"/><path d="M20 4v5h-5"/>',
  'scale-3d': '<path d="M5 19L19 5"/><path d="M19 10V5h-5"/><path d="M5 14v5h5"/>',
  'rect': '<rect x="4" y="5" width="16" height="14" rx="1.5"/><path d="M4 9h16M8 5v14"/>',
  'camera': '<path d="M3 8h4l2-2h6l2 2h4v11H3z"/><circle cx="12" cy="13" r="3.2"/>',
  'light': '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
  'mesh': '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 3v18M4 7.5l16 9M20 7.5l-16 9"/>',
  'material': '<circle cx="12" cy="12" r="8"/><path d="M12 4v16M4 12h16"/>',
  'play': '<path d="M7 4l13 8-13 8z"/>',
  'pause': '<path d="M8 5v14M16 5v14"/>',
  'step': '<path d="M6 5l9 7-9 7z"/><path d="M18 5v14"/>',
  'save': '<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v6h7V4M8 20v-6h8v6"/>',
  'build': '<path d="M4 20V9l8-5 8 5v11"/><path d="M9 20v-6h6v6"/>',
  'warning': '<path d="M12 3l9 16H3z"/><path d="M12 9v5M12 17h.01"/>',
  'error': '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 8.5l7 7M15.5 8.5l-7 7"/>',

  // files and projects
  'file-new': '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/><path d="M12 11v6M9 14h6"/>',
  'folder-open': '<path d="M3 7h6l2 2h10v10H3z"/>',
  'history': '<path d="M4 12a8 8 0 1 0 3-6.2"/><path d="M4 4v4h4"/><path d="M12 8v5l3 2"/>',
  'scene': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 14l5-4 4 3 3-3 6 5"/>',
  'scene-new': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 9v6M9 12h6"/>',
  'save-as': '<path d="M5 4h9l3 3v9H5z"/><path d="M8 4v5h6V4"/><path d="M15 19l3 3 3-3M18 22v-6"/>',
  'save-all': '<path d="M3 3h10l3 3v10H3z"/><path d="M7 7h6M7 10h6M7 13h4"/><path d="M8 19h10l3-3V6"/>',
  'import': '<path d="M12 3v10M8 9l4 4 4-4"/><path d="M4 17v3h16v-3"/>',
  'settings': '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
  'exit': '<path d="M10 4H5v16h5"/><path d="M14 8l4 4-4 4M18 12H9"/>',
  'project-settings': '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 10h16M10 4v16"/>',

  // edit
  'undo': '<path d="M9 7L4 12l5 5"/><path d="M4 12h9a6 6 0 0 1 0 12H8"/>',
  'redo': '<path d="M15 7l5 5-5 5"/><path d="M20 12h-9a6 6 0 0 0 0 12h5"/>',
  'cut': '<circle cx="7" cy="18" r="2.4"/><circle cx="17" cy="18" r="2.4"/><path d="M8.5 16L18 4M15.5 16L6 4"/>',
  'copy': '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M15 5H6a2 2 0 0 0-2 2v9"/>',
  'paste': '<path d="M9 4h6v3H9z"/><path d="M7 6H5v15h14V6h-2"/><path d="M8 12h8M8 16h6"/>',
  'duplicate': '<rect x="4" y="4" width="11" height="11" rx="2"/><rect x="9" y="9" width="11" height="11" rx="2"/>',
  'delete': '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/>',
  'select-all': '<path d="M4 8V5h3M20 8V5h-3M4 16v3h3M20 16v3h-3"/><rect x="9" y="9" width="6" height="6"/>',
  'search': '<circle cx="11" cy="11" r="6"/><path d="M15.5 15.5L21 21"/>',
  'refresh': '<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v5h-5"/>',

  // scene objects
  'entity-new': '<path d="M12 4l7 4v8l-7 4-7-4V8z"/><path d="M12 12v8M5 8l7 4 7-4"/>',
  'road': '<path d="M6 21L9 3M18 21L15 3"/><path d="M12 6v3M12 12v3M12 18v2"/>',
  'pavement': '<path d="M3 17h18"/><path d="M3 21h18"/><path d="M7 17v4M12 17v4M17 17v4"/>',
  'markings': '<path d="M4 20L20 4"/><path d="M4 12L12 4M12 20L20 12"/>',
  'car': '<path d="M4 15h16l-1.5-5H5.5z"/><circle cx="7.5" cy="18" r="1.8"/><circle cx="16.5" cy="18" r="1.8"/>',
  'building': '<path d="M5 21V6l7-3 7 3v15"/><path d="M9 21v-5h6v5M9 9h.01M15 9h.01M9 12h.01M15 12h.01"/>',
  'audio': '<path d="M4 10v4h3l5 4V6L7 10z"/><path d="M16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12"/>',
  'ui': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8 9v11"/>',
  'effects': '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M18 16l.9 2.1L21 19l-2.1.9L18 22l-.9-2.1L15 19l2.1-.9z"/>',
  'transform': '<path d="M12 3v18M3 12h18"/><circle cx="12" cy="12" r="2"/>',
  'collider': '<path d="M12 3l9 5v8l-9 5-9-5V8z"/>',
  'script': '<path d="M9 6l-4 6 4 6M15 6l4 6-4 6"/>',

  // tools and panels
  'space': '<path d="M4 12h16"/><path d="M8 8l-4 4 4 4M16 8l4 4-4 4"/><circle cx="12" cy="12" r="1.6"/>',
  'pivot': '<circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  'snap': '<path d="M4 4h16v16H4z"/><path d="M9 4v16M15 4v16M4 9h16M4 15h16"/>',
  'angle-snap': '<path d="M4 20h16"/><path d="M4 20L16 6"/><path d="M12 20a8 8 0 0 0-2.3-5.7"/>',
  'panel': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  'layout-reset': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M10 10v10"/>',
  'float': '<rect x="4" y="7" width="13" height="11" rx="2"/><path d="M9 4h11v9"/>',
  'focus': '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><circle cx="12" cy="12" r="2.5"/>',
  'book': '<path d="M4 5a2 2 0 0 1 2-2h6v18H6a2 2 0 0 1-2-2z"/><path d="M20 5a2 2 0 0 0-2-2h-6v18h6a2 2 0 0 0 2-2z"/>',
  'list': '<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3 6h.01M3 12h.01M3 18h.01"/>',
  'info': '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>',
  'plus': '<path d="M12 5v14M5 12h14"/>',
  'minus': '<path d="M5 12h14"/>',
  'close': '<path d="M6 6l12 12M18 6L6 18"/>',
  'chevron-right': '<path d="M9 5l7 7-7 7"/>',
  'chevron-down': '<path d="M5 9l7 7 7-7"/>',
  'grip': '<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/>',
  'eye': '<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="2.6"/>',
  'eye-off': '<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="2.6"/><path d="M4 20L20 4"/>',
  'lock': '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  'download': '<path d="M12 4v11M8 11l4 4 4-4"/><path d="M4 19h16"/>',
  'upload': '<path d="M12 20V9M8 12l4-4 4 4"/><path d="M4 5h16"/>',
};

export const MISSING_ICON = '<circle cx="12" cy="12" r="8.5"/><path d="M12 8v5M12 16h.01"/>';

// An inline SVG for an icon name. `size` is in CSS pixels; the grid is 24.
export function icon(name, { size = 16, className = 'ic' } = {}) {
  const body = ICONS[name] || MISSING_ICON;
  return `<svg class="${className}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" ` +
    'stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" ' +
    'aria-hidden="true" focusable="false">' + body + '</svg>';
}

export function hasIcon(name) { return Object.prototype.hasOwnProperty.call(ICONS, name); }
