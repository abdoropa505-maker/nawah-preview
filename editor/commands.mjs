// The command registry, as data.
//
// Every command the interface offers is one entry here: an id, the words on it,
// where it sits in the menu bar, the icon, the default shortcut, a rule that
// says whether it can run and why not when it cannot, and the function that
// does the work. The menu bar, the toolbar, the keyboard and the command
// palette are all built from this table, so a command cannot appear in one
// place and be missing from another, and a shortcut cannot exist that no
// command answers to.
//
// `enabled(ctx)` returns true, or a string that is the reason it is disabled.
// A string is shown to the person, so it has to be true: never "not available",
// always what is missing. A command whose work is not written yet says so and
// names the section of the specification it belongs to, rather than being
// hidden or silently doing nothing.
//
// The section numbers are the specification's own, so a gap in the interface
// can be read against the document that asked for it.

const off = (reason) => () => reason;

// What a panel command needs to know: whether the panel is open.
const panelToggle = (panel) => (ctx) => (ctx.isPanelOpen(panel) ? true : true);

// The Arabic name of each primitive the create menu lists. The menu entry is
// words a person reads, so it is Arabic; the mesh it would make is still a .glb.
const SHAPE_AR = { Cube: 'مكعّب', Sphere: 'كرة', Capsule: 'كبسولة', Plane: 'مستوٍ', Cylinder: 'أسطوانة' };

export function buildCommands() {
  return [
    // ---- File (section 3.1) ------------------------------------------------
    {
      id: 'file.newProject', label: 'مشروع جديد…', menu: ['File'], section: '3.1',
      icon: 'file-new', shortcut: 'Ctrl+N', group: 'project',
      enabled: () => true,
      run: (ctx) => ctx.newProject(),
    },
    {
      id: 'file.openProject', label: 'فتح مشروع…', menu: ['File'], section: '3.1',
      icon: 'folder-open', shortcut: 'Ctrl+O', group: 'project',
      enabled: (ctx) => (ctx.projects().length ? true : 'لا مشاريع محفوظة على هذا الجهاز بعد'),
      run: (ctx) => ctx.openProjectDialog(),
    },
    {
      id: 'file.openRecent', label: 'المفتوحة مؤخرًا', menu: ['File'], section: '3.1',
      icon: 'history', group: 'project', submenu: 'recent',
      enabled: (ctx) => (ctx.recentProjects().length ? true : 'لم يُفتح شيء بعد'),
      run: () => {},
    },
    {
      id: 'file.newScene', label: 'مشهد جديد', menu: ['File'], section: '3.1',
      icon: 'scene-new', group: 'scene',
      enabled: () => true,
      run: (ctx) => ctx.newScene(),
    },
    {
      id: 'file.openScene', label: 'فتح مشهد…', menu: ['File'], section: '3.1',
      icon: 'scene', group: 'scene', submenu: 'scenes',
      enabled: (ctx) => (ctx.scenes().length ? true : 'البناء لا يحمل ملفات مشاهد'),
      run: () => {},
    },
    {
      id: 'file.saveScene', label: 'حفظ المشهد', menu: ['File'], section: '3.1',
      icon: 'save', shortcut: 'Ctrl+S', group: 'scene',
      // Pieces on screen are something to save, even with no project open: the
      // save creates one. The old rule asked only whether the scene was dirty,
      // which is false before the first save of a scene nobody has named, so the
      // command was greyed with "unchanged" over three placed pieces and Ctrl+S
      // saved nothing.
      enabled: (ctx) => (ctx.dirty() || ctx.pieceCount() > 0
        ? true
        : 'لا شيء للحفظ: لم تُوضع قطع بعد'),
      run: (ctx) => ctx.saveScene(),
    },
    {
      id: 'file.saveSceneAs', label: 'حفظ المشهد باسم…', menu: ['File'], section: '3.1',
      icon: 'save-as', shortcut: 'Ctrl+Shift+S', group: 'scene',
      enabled: (ctx) => (ctx.hasProject() ? true : 'افتح مشروعًا أولًا'),
      run: (ctx) => ctx.saveSceneAs(),
    },
    {
      id: 'file.saveAll', label: 'حفظ الكل', menu: ['File'], section: '3.1',
      icon: 'save-all', shortcut: 'Ctrl+Alt+S', group: 'scene',
      enabled: (ctx) => (ctx.dirty() || ctx.pieceCount() > 0 ? true : 'لا شيء للحفظ: لم تُوضع قطع بعد'),
      run: (ctx) => ctx.saveAll(),
    },
    {
      id: 'file.importAssets', label: 'استيراد أصول…', menu: ['File'], section: '3.1',
      icon: 'import', group: 'assets',
      enabled: (ctx) => (ctx.hasProject() ? true : 'افتح مشروعًا أولًا: الأصول تنتمي إلى مشروع'),
      run: (ctx) => ctx.importAssets(),
    },
    {
      id: 'file.exportProject', label: 'تصدير المشروع…', menu: ['File'], section: '3.1',
      icon: 'download', group: 'scene',
      enabled: (ctx) => (ctx.pieceCount() > 0 ? true : 'لا شيء للتصدير: الشارع فارغ'),
      run: () => {
        if (window.__nawahExport) { window.__nawahExport(); return; }
        // The page owns the exporter; a command that cannot reach it says so
        // rather than looking like it worked.
        throw new Error('the page has no exporter loaded');
      },
    },
    {
      id: 'file.buildSettings', label: 'إعدادات البناء…', menu: ['File'], section: '3.1',
      icon: 'build', group: 'build',
      enabled: () => true,
      run: (ctx) => ctx.openBuildSettings(),
    },
    {
      id: 'file.preferences', label: 'التفضيلات…', menu: ['File'], section: '3.1',
      icon: 'settings', shortcut: 'Ctrl+,', group: 'build',
      enabled: () => true,
      run: (ctx) => ctx.openPreferences(),
    },
    {
      id: 'file.exit', label: 'خروج', menu: ['File'], section: '3.1',
      icon: 'exit', group: 'end',
      enabled: () => true,
      run: (ctx) => ctx.exitEditor(),
    },

    // ---- Edit (section 3.2) ------------------------------------------------
    {
      id: 'edit.undo', label: 'تراجع', menu: ['Edit'], section: '3.2',
      icon: 'undo', shortcut: 'Ctrl+Z', group: 'history',
      enabled: (ctx) => (ctx.canUndo() ? true : 'لا شيء للتراجع عنه'),
      run: (ctx) => ctx.undo(),
    },
    {
      id: 'edit.redo', label: 'إعادة', menu: ['Edit'], section: '3.2',
      icon: 'redo', shortcut: 'Ctrl+Y', group: 'history',
      enabled: (ctx) => (ctx.canRedo() ? true : 'لا شيء لإعادته'),
      run: (ctx) => ctx.redo(),
    },
    {
      id: 'edit.cut', label: 'قص', menu: ['Edit'], section: '3.2',
      icon: 'cut', shortcut: 'Ctrl+X', group: 'clip',
      enabled: (ctx) => (ctx.selection().has ? true : 'اختر قطعة من الشجرة أو المشهد أولًا'),
      run: (ctx) => ctx.cut(),
    },
    {
      id: 'edit.copy', label: 'نسخ', menu: ['Edit'], section: '3.2',
      icon: 'copy', shortcut: 'Ctrl+C', group: 'clip',
      enabled: (ctx) => (ctx.selection().has ? true : 'اختر قطعة من الشجرة أو المشهد أولًا'),
      run: (ctx) => ctx.copy(),
    },
    {
      id: 'edit.paste', label: 'لصق', menu: ['Edit'], section: '3.2',
      icon: 'paste', shortcut: 'Ctrl+V', group: 'clip',
      enabled: (ctx) => (ctx.clipboard() ? true : 'الحافظة فارغة'),
      run: (ctx) => ctx.paste(),
    },
    {
      id: 'edit.duplicate', label: 'تكرار', menu: ['Edit'], section: '3.2',
      icon: 'duplicate', shortcut: 'Ctrl+D', group: 'clip',
      enabled: (ctx) => (ctx.selection().has ? true : 'اختر قطعة من الشجرة أو المشهد أولًا'),
      run: (ctx) => ctx.duplicate(),
    },
    {
      id: 'edit.delete', label: 'حذف', menu: ['Edit'], section: '3.2',
      icon: 'delete', shortcut: 'Delete', group: 'clip',
      enabled: (ctx) => (ctx.selection().has ? true : 'اختر قطعة من الشجرة أو المشهد أولًا'),
      run: (ctx) => ctx.deleteSelection(),
    },
    {
      id: 'edit.selectAll', label: 'تحديد الكل', menu: ['Edit'], section: '3.2',
      icon: 'select-all', shortcut: 'Ctrl+A', group: 'select',
      enabled: (ctx) => (ctx.pieceCount() ? true : 'المشهد لا يحمل شيئًا موضوعًا بعد'),
      run: (ctx) => ctx.selectAllPieces(),
    },
    {
      id: 'edit.find', label: 'بحث', menu: ['Edit'], section: '3.2',
      icon: 'search', shortcut: 'Ctrl+F', group: 'select',
      enabled: () => true,
      run: (ctx) => ctx.focusSearch(),
    },
    {
      id: 'edit.findProject', label: 'بحث في المشروع', menu: ['Edit'], section: '13',
      icon: 'search', shortcut: 'Ctrl+Shift+F', group: 'select',
      enabled: () => true,
      run: (ctx) => ctx.focusSearch(),
    },
    {
      id: 'edit.projectSettings', label: 'إعدادات المشروع', menu: ['Edit'], section: '3.2',
      icon: 'project-settings', group: 'settings',
      enabled: (ctx) => (ctx.hasProject() ? true : 'افتح مشروعًا أولًا'),
      run: (ctx) => ctx.openProjectSettings(),
    },
    {
      id: 'edit.editorPreferences', label: 'تفضيلات المحرر', menu: ['Edit'], section: '3.2',
      icon: 'settings', group: 'settings',
      enabled: () => true,
      run: (ctx) => ctx.openPreferences('editor'),
    },

    // ---- GameObject (section 3.3) -----------------------------------------
    // The engine has no primitive meshes: it places .glb files. The street
    // pieces are real and enabled; the primitives the document lists are shown
    // with the reason they cannot be made yet, which is what section 3.4 asks
    // for ("explain the reason instead of hiding it").
    {
      id: 'gameobject.createEmpty', label: 'إنشاء فارغ', menu: ['GameObject'], section: '3.3',
      icon: 'entity-new', group: 'entity',
      enabled: (ctx) => (ctx.hasProject() ? true : 'افتح مشروعًا أولًا'),
      run: (ctx) => ctx.createEmpty(),
    },
    ...['Cube', 'Sphere', 'Capsule', 'Plane', 'Cylinder'].map((shape) => ({
      id: `gameobject.3d.${shape.toLowerCase()}`, label: SHAPE_AR[shape], menu: ['GameObject', '3D Object'], section: '3.3',
      icon: 'mesh', group: '3d',
      enabled: off(`المحرك يضع ملفات .glb وليس لديه شبكة ${SHAPE_AR[shape]} جاهزة بعد؛ أضف ملف .glb إلى المشروع وضعه من قطع الشارع`),
      run: () => {},
    })),
    {
      id: 'gameobject.street.road', label: 'طريق', menu: ['GameObject', 'قطع الشارع'], section: '3.3',
      icon: 'road', group: 'street',
      enabled: (ctx) => (ctx.engineReady() ? true : 'المحرك لا يزال يحمّل'),
      run: (ctx) => ctx.placeKind('road'),
    },
    {
      id: 'gameobject.street.pavement', label: 'رصيف', menu: ['GameObject', 'قطع الشارع'], section: '3.3',
      icon: 'pavement', group: 'street',
      enabled: (ctx) => (ctx.engineReady() ? true : 'المحرك لا يزال يحمّل'),
      run: (ctx) => ctx.placeKind('pavement'),
    },
    {
      id: 'gameobject.street.markings', label: 'خطوط الطريق', menu: ['GameObject', 'قطع الشارع'], section: '3.3',
      icon: 'markings', group: 'street',
      enabled: (ctx) => (ctx.engineReady() ? true : 'المحرك لا يزال يحمّل'),
      run: (ctx) => ctx.placeKind('markings'),
    },
    {
      id: 'gameobject.street.car', label: 'سيارة', menu: ['GameObject', 'قطع الشارع'], section: '3.3',
      icon: 'car', group: 'street',
      enabled: (ctx) => (ctx.engineReady() ? true : 'المحرك لا يزال يحمّل'),
      run: (ctx) => ctx.placeKind('car'),
    },
    {
      id: 'gameobject.street.building', label: 'مبنى', menu: ['GameObject', 'قطع الشارع'], section: '3.3',
      icon: 'building', group: 'street',
      enabled: (ctx) => (ctx.engineReady() ? true : 'المحرك لا يزال يحمّل'),
      run: (ctx) => ctx.placeKind('building'),
    },
    {
      id: 'gameobject.street.lamp', label: 'عمود نور', menu: ['GameObject', 'قطع الشارع'], section: '3.3',
      icon: 'light', group: 'street',
      enabled: (ctx) => (ctx.engineReady() ? true : 'المحرك لا يزال يحمّل'),
      run: (ctx) => ctx.placeKind('lamp'),
    },
    ...['Directional', 'Point', 'Spot', 'Area'].map((kind) => ({
      id: `gameobject.light.${kind.toLowerCase()}`, label: { Directional: 'اتجاهي', Point: 'نقطي', Spot: 'بقعة', Area: 'مساحي' }[kind], menu: ['GameObject', 'Light'], section: '3.3',
      icon: 'light', group: 'light',
      enabled: off(kind === 'Area'
        ? 'المحرّك الرسومي فيه شمس اتجاهية واحدة وبلا أضواء مساحية (الخطوة 1 من القسم 21 تُدخل الإضاءة ككيانات)'
        : 'الإضاءة ليست كيانات بعد: المشهد يحمل شمسًا اتجاهية واحدة تُضبط في ملف المشهد'),
      run: () => {},
    })),
    {
      id: 'gameobject.camera', label: 'كاميرا', menu: ['GameObject'], section: '3.3',
      icon: 'camera', group: 'light',
      enabled: off('توجد كاميرا واحدة يملكها المشهد؛ كيانات الكاميرا تأتي مع عمل عرض اللعبة (الخطوة 3 من القسم 21)'),
      run: () => {},
    },
    ...[['audioSource', 'مصدر صوت'], ['audioListener', 'مستقبل صوت']].map(([k, label]) => ({
      id: `gameobject.audio.${k}`, label, menu: ['GameObject', 'Audio'], section: '3.3',
      icon: 'audio', group: 'audio',
      enabled: off('المحرك بلا مازج صوت بعد (القسم 3.5 يذكر لوحة مازج الصوت)'),
      run: () => {},
    })),
    ...['Canvas', 'Panel', 'Button', 'Text', 'Image', 'Slider', 'Toggle', 'Input Field'].map((w) => ({
      id: `gameobject.ui.${w.toLowerCase().replace(/ /g, '-')}`, label: { Canvas: 'لوحة قماشية', Panel: 'لوحة', Button: 'زر', Text: 'نص', Image: 'صورة', Slider: 'شريط تمرير', Toggle: 'مفتاح تبديل', 'Input Field': 'حقل إدخال' }[w], menu: ['GameObject', 'UI'], section: '3.3',
      icon: 'ui', group: 'ui',
      enabled: off(`عناصر واجهة وقت التشغيل هي القسم ٩، الزيادة التالية بعد هذه؛ لا شجرة عناصر في المحرك بعد لإنشاء ${w} داخلها`),
      run: () => {},
    })),
    ...['Particle System', 'Decal', 'Volume'].map((w) => ({
      id: `gameobject.effects.${w.toLowerCase().replace(/ /g, '-')}`, label: { 'Particle System': 'نظام جسيمات', Decal: 'ملصق', Volume: 'حجم' }[w], menu: ['GameObject', 'Effects'], section: '3.3',
      icon: 'effects', group: 'effects',
      enabled: off(`التأثيرات ليست في المُصيّر بعد؛ لا شيء سيرسم ${w} حالياً`),
      run: () => {},
    })),

    // ---- Component (section 3.4) ------------------------------------------
    {
      id: 'component.transform', label: 'تحويل', menu: ['Component'], section: '3.4',
      icon: 'transform', group: 'component',
      enabled: off('التحويل موجود على كل قطعة: المفتّش يحرّره مباشرة'),
      run: () => {},
    },
    {
      id: 'component.meshRenderer', label: 'عرض الشبكة', menu: ['Component'], section: '3.4',
      icon: 'mesh', group: 'component',
      enabled: (ctx) => (ctx.selection().has ? true : 'اختر قطعة أولًا'),
      run: (ctx) => ctx.focusInspector('mesh'),
    },
    {
      id: 'component.collider', label: 'مصادم', menu: ['Component'], section: '3.4',
      icon: 'collider', group: 'component',
      enabled: off('Collision uses each model\'s own bounds; there is no collider component to add or size yet (section 6.3 lists it)'),
      run: () => {},
    },
    {
      id: 'component.script', label: 'سكربت', menu: ['Component'], section: '3.4',
      icon: 'script', group: 'component',
      enabled: off('سكربتات Lua تعمل على مستوى المشهد؛ ربطها بقطعة غير موصول بعد'),
      run: () => {},
    },
    {
      id: 'component.light', label: 'ضوء', menu: ['Component'], section: '3.4',
      icon: 'light', group: 'component',
      enabled: off('لا مكوّن إضاءة لكل كيان: الشمس في المشهد'),
      run: () => {},
    },
    {
      id: 'component.audioSource', label: 'مصدر صوت', menu: ['Component'], section: '3.4',
      icon: 'audio', group: 'component',
      enabled: off('لا يوجد نظام صوت في المحرك بعد'),
      run: () => {},
    },

    // ---- Assets (figure 1 lists the menu; section 3 leaves it to the browser) --
    {
      id: 'assets.import', label: 'استيراد…', menu: ['Assets'], section: '3.1',
      icon: 'import', group: 'assets',
      enabled: () => true,
      run: (ctx) => ctx.importAssets(),
    },
    {
      id: 'assets.reimportAll', label: 'إعادة استيراد الكل', menu: ['Assets'], section: '7',
      icon: 'refresh', group: 'assets',
      enabled: (ctx) => (ctx.assets().length ? true : 'لم يُستورد شيء'),
      run: (ctx) => ctx.reimportAll(),
    },
    {
      id: 'assets.createMaterial', label: 'إنشاء مادة', menu: ['Assets'], section: '7',
      icon: 'material', group: 'assets',
      enabled: off('الخامات تأتي من ملف .glb؛ محرر الخامات في القسم 3.5 ولم يُبنَ'),
      run: () => {},
    },
    {
      id: 'assets.reveal', label: 'إظهار في مدير الملفات', menu: ['Assets'], section: '7',
      icon: 'folder-open', group: 'assets',
      enabled: off('صفحة الويب لا تستطيع فتح مدير الملفات؛ استخدم زر التنزيل في لوحة المشروع'),
      run: () => {},
    },
    {
      id: 'assets.copyPath', label: 'نسخ مسار الأصل', menu: ['Assets'], section: '7',
      icon: 'copy', group: 'assets',
      enabled: (ctx) => (ctx.selection().has ? true : 'اختر قطعة أولًا'),
      run: (ctx) => ctx.copySelectedPath(),
    },

    // ---- Window (section 3.5) ---------------------------------------------
    ...[
      ['scene', 'المشهد', 'Ctrl+1', true],
      ['game', 'اللعبة', 'Ctrl+2', true],
      ['hierarchy', 'العناصر', 'Ctrl+3', true],
      ['inspector', 'الخصائص', 'Ctrl+4', true],
      ['project', 'المشروع', 'Ctrl+5', true],
      ['console', 'السجل', 'Ctrl+6', true],
      ['profiler', 'الأداء', 'Ctrl+7', true],
      ['documentation', 'التوثيق', '', true],
      ['animation', 'التحريك', '', false],
      ['animator', 'محرر التحريك', '', false],
      ['materialEditor', 'محرر المواد', '', false],
      ['inputDebugger', 'فاحص الإدخال', '', false],
      ['audioMixer', 'مازج الصوت', '', false],
      ['buildReport', 'تقرير البناء', '', false],
    ].map(([panel, label, shortcut, built]) => ({
      id: `window.${panel}`, label, menu: ['Window'], section: '3.5',
      icon: 'panel', shortcut, group: 'panels', panel,
      enabled: built ? panelToggle(panel) : off(
        panel === 'inputDebugger'
          ? 'إجراءات الإدخال والمنقّح في القسم 11، وهو الدفعة التي تلي هذه'
          : panel === 'buildReport'
            ? 'لم يُنفَّذ بناء: نسخة الويب بلا خط بناء بعد (راجع إعدادات البناء)'
            : `The ${label} panel is not built yet; it is not in section 21's first step`),
      run: built ? (ctx) => ctx.togglePanel(panel) : () => {},
    })),
    {
      id: 'window.resetLayout', label: 'ترتيب افتراضي', menu: ['Window'], section: '2.2',
      icon: 'layout-reset', group: 'layout',
      enabled: () => true,
      run: (ctx) => ctx.resetLayout(),
    },

    // ---- Toolbar (section 4) ----------------------------------------------
    ...[
      ['select', 'أداة التحديد', 'Q', 'cursor-select'],
      ['move', 'أداة التحريك', 'W', 'move-3d'],
      ['rotate', 'أداة التدوير', 'E', 'rotate-3d'],
      ['scale', 'أداة التحجيم', 'R', 'scale-3d'],
      ['rect', 'أداة المستطيل', 'T', 'rect'],
    ].map(([tool, label, shortcut, icon]) => ({
      id: `tool.${tool}`, label, menu: null, section: '4', toolbar: true,
      icon, shortcut, group: 'tools', tool,
      enabled: (ctx) => (ctx.engineReady() ? true : 'المحرك لا يزال يحمّل'),
      run: (ctx) => ctx.setTool(tool),
      active: (ctx) => ctx.tool() === tool,
    })),
    {
      id: 'toolbar.focusSelection', label: 'تركيز على المحدد', menu: null, section: '13', toolbar: true,
      icon: 'focus', shortcut: 'F', group: 'tools',
      enabled: (ctx) => (ctx.selection().has ? true : 'اختر قطعة لتأطيرها'),
      run: (ctx) => ctx.focusSelection(),
    },
    {
      id: 'toolbar.space', label: 'فضاء التحويل', menu: null, section: '4', toolbar: true,
      icon: 'space', group: 'tools',
      enabled: (ctx) => (ctx.selection().has ? true : 'اختر قطعة لتحديد فضاء التحويل'),
      run: (ctx) => ctx.toggleSpace(),
      active: (ctx) => ctx.space() === 'world',
      badge: (ctx) => (ctx.space() === 'world' ? 'عالمي' : 'محلي'),
    },
    {
      id: 'toolbar.pivot', label: 'نمط المحور', menu: null, section: '4', toolbar: true,
      icon: 'pivot', group: 'tools',
      enabled: (ctx) => (ctx.selection().count > 1 ? true : 'وضع المحور يدير التحديد حول مركزه؛ يحتاج أكثر من قطعة محددة'),
      run: (ctx) => ctx.togglePivot(),
      active: (ctx) => ctx.pivotMode() === 'center',
      badge: (ctx) => (ctx.pivotMode() === 'center' ? 'مركز' : 'محور'),
    },
    {
      id: 'toolbar.snap', label: 'محاذاة الشبكة', menu: null, section: '4', toolbar: true,
      icon: 'snap', group: 'snap',
      enabled: (ctx) => (ctx.engineReady() ? true : 'المحرك لا يزال يحمّل'),
      run: (ctx) => ctx.toggleSnap(),
      active: (ctx) => ctx.snap(),
      badge: (ctx) => `شبكة ${ctx.snapStep()} م`,
    },
    {
      id: 'toolbar.angleSnap', label: 'محاذاة الزاوية', menu: null, section: '4', toolbar: true,
      icon: 'angle-snap', group: 'snap',
      enabled: (ctx) => (ctx.engineReady() ? true : 'المحرك لا يزال يحمّل'),
      run: (ctx) => ctx.toggleAngleSnap(),
      active: (ctx) => ctx.angleSnap(),
      badge: (ctx) => `زاوية ${ctx.angleStep()}°`,
    },
    {
      id: 'toolbar.play', label: 'تشغيل', menu: null, section: '4', toolbar: true,
      icon: 'play', shortcut: 'Ctrl+P', group: 'run',
      // This button runs the simulation, not the engine's pause switch: pressing
      // it has to make the world move, which is what a person means by play. The
      // pause and step buttons beside it belong to the paused engine.
      enabled: (ctx) => (ctx.engineReady() ? true : 'المحرك لا يزال يحمّل'),
      run: (ctx) => ctx.togglePlay(),
      active: (ctx) => ctx.playing(),
    },
    {
      id: 'toolbar.pause', label: 'إيقاف مؤقت', menu: null, section: '4', toolbar: true,
      icon: 'pause', group: 'run',
      enabled: (ctx) => (ctx.playing() ? true : 'التشغيل غير جارٍ'),
      run: (ctx) => ctx.pause(),
      active: (ctx) => ctx.paused(),
    },
    {
      id: 'toolbar.step', label: 'خطوة', menu: null, section: '4', toolbar: true,
      icon: 'step', group: 'run',
      enabled: (ctx) => (ctx.paused() ? true : 'أوقف التشغيل أولًا: الخطوة إطار واحد من حالة متوقفة'),
      run: (ctx) => ctx.step(),
    },
    {
      id: 'toolbar.build', label: 'بناء', menu: null, section: '4', toolbar: true,
      icon: 'build', group: 'run',
      enabled: off('نسخة الويب بلا خط بناء: إعدادات البناء تحفظ الهدف ولا شيء يبنيه بعد'),
      run: () => {},
    },

    // ---- Help -------------------------------------------------------------
    {
      id: 'help.documentation', label: 'التوثيق', menu: ['Help'], section: '13',
      icon: 'book', shortcut: 'F1', group: 'help',
      enabled: () => true,
      run: (ctx) => ctx.showDocumentation(),
    },
    {
      id: 'help.commands', label: 'مرجع الأوامر', menu: ['Help'], section: '3',
      icon: 'list', group: 'help',
      enabled: () => true,
      run: (ctx) => ctx.showCommandReference(),
    },
    {
      id: 'help.about', label: 'عن نواة', menu: ['Help'], section: '0',
      icon: 'info', group: 'help',
      enabled: () => true,
      run: (ctx) => ctx.showAbout(),
    },
  ];
}

// Section 13's table, in the order the document gives it. Kept as a list so the
// documentation panel can print the table the specification asked for and show
// what each row is bound to now, including a rebinding the person made.
export const SECTION_13 = [
  ['Ctrl+S', 'file.saveScene', 'General'],
  ['Ctrl+Shift+S', 'file.saveSceneAs', 'General'],
  ['Ctrl+Z / Ctrl+Y', 'edit.undo', 'General'],
  ['Q/W/E/R', 'tool.select', 'Scene'],
  ['F', 'toolbar.focusSelection', 'Scene'],
  ['Delete', 'edit.delete', 'Scene/Project'],
  ['Ctrl+D', 'edit.duplicate', 'Scene/Project'],
  ['Ctrl+P', 'toolbar.play', 'Editor'],
  ['Ctrl+Shift+F', 'edit.findProject', 'المشروع'],
  ['F1', 'help.documentation', 'General'],
];
