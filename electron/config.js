const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');

const DEFAULT_CONFIG = {
  indexInclude: [
    '/Applications',
    '/System/Applications',
    '/System/Applications/Utilities',
    '~/Applications',
  ],
  indexExclude: [],
  pinnedItems: [
    '~/Documents',
    '~/Downloads',
    '/Applications/Safari.app',
    '/Applications/Mail.app',
    '/System/Applications/System Settings.app',
    '/System/Applications/Utilities/Terminal.app',
  ],
  activateByLeftBottomCorner: true,
  launchAtLogin: true,
};

const ARRAY_KEYS = new Set(['index_include', 'index_exclude', 'pinned', 'dock_panel']);

function extractStrings(raw) {
  return raw
    .replace(/[\[\]]/g, '')
    .split(',')
    .map((s) => s.trim().replace(/^["']+|["']+$/g, '').trim())
    .filter(Boolean);
}

function parseTOML(text) {
  const cfg = {
    indexInclude: [...DEFAULT_CONFIG.indexInclude],
    indexExclude: [...DEFAULT_CONFIG.indexExclude],
    pinnedItems: [...DEFAULT_CONFIG.pinnedItems],
    activateByLeftBottomCorner: DEFAULT_CONFIG.activateByLeftBottomCorner,
    launchAtLogin: DEFAULT_CONFIG.launchAtLogin,
  };
  const arrays = {};
  let currentKey = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const hashIdx = rawLine.indexOf('#');
    const line = (hashIdx === -1 ? rawLine : rawLine.slice(0, hashIdx)).trim();
    if (!line) continue;

    if (currentKey) {
      const key = currentKey;
      if (line.includes(']')) currentKey = null;
      arrays[key].push(...extractStrings(line));
      continue;
    }

    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();

    if (key === 'activate_by_left_bottom_corner') {
      const lower = val.replace(/^["']+|["']+$/g, '').trim().toLowerCase();
      if (lower === 'true') cfg.activateByLeftBottomCorner = true;
      else if (lower === 'false') cfg.activateByLeftBottomCorner = false;
      continue;
    }

    if (key === 'launch_at_login') {
      const lower = val.replace(/^["']+|["']+$/g, '').trim().toLowerCase();
      if (lower === 'true') cfg.launchAtLogin = true;
      else if (lower === 'false') cfg.launchAtLogin = false;
      continue;
    }

    if (!ARRAY_KEYS.has(key)) continue;
    if (!arrays[key]) arrays[key] = [];
    if (val.startsWith('[') && !val.includes(']')) currentKey = key;
    arrays[key].push(...extractStrings(val));
  }

  if (arrays.index_include) cfg.indexInclude = arrays.index_include;
  if (arrays.index_exclude) cfg.indexExclude = arrays.index_exclude;
  if (arrays.pinned) cfg.pinnedItems = arrays.pinned;
  else if (arrays.dock_panel) cfg.pinnedItems = arrays.dock_panel;

  return cfg;
}

function formatTOMLArray(items) {
  if (!items.length) return '[]';
  return `[\n${items.map((s) => `    "${s}"`).join(',\n')}\n]`;
}

function toTOML(cfg) {
  return [
    '# Mdoc Configuration File',
    '',
    '# Automatically launch Mdoc when you log in to macOS',
    `launch_at_login = ${cfg.launchAtLogin}`,
    '',
    '# Show search panel when hovering the bottom-left corner of the screen',
    `activate_by_left_bottom_corner = ${cfg.activateByLeftBottomCorner}`,
    '',
    '# Directories or paths to index for search (scripts and applications)',
    `index_include = ${formatTOMLArray(cfg.indexInclude)}`,
    '',
    '# Items, names, or paths to exclude from search results',
    `index_exclude = ${formatTOMLArray(cfg.indexExclude)}`,
    '',
    '# Pinned applications, folders, or scripts shown in search mode',
    `pinned = ${formatTOMLArray(cfg.pinnedItems)}`,
    '',
  ].join('\n');
}

class ConfigStore extends EventEmitter {
  constructor() {
    super();
    this.configDir = path.join(os.homedir(), '.config', 'mdoc');
    this.configFile = path.join(this.configDir, 'config.toml');
    this.config = { ...DEFAULT_CONFIG };
    this.watcher = null;
    this.debounceTimer = null;

    this.ensureAndLoad();
    this.startWatching();
  }

  ensureAndLoad() {
    fs.mkdirSync(this.configDir, { recursive: true });
    if (!fs.existsSync(this.configFile)) {
      fs.writeFileSync(this.configFile, toTOML(DEFAULT_CONFIG), 'utf8');
    }
    this.load();
  }

  load() {
    try {
      const content = fs.readFileSync(this.configFile, 'utf8');
      this.config = parseTOML(content);
      this.emit('change', this.config);
    } catch {
      // keep previous config on transient read error
    }
  }

  startWatching() {
    try {
      this.watcher = fs.watch(this.configDir, (_, filename) => {
        if (filename && filename !== 'config.toml') return;
        clearTimeout(this.debounceTimer);
        this.debounceTimer = setTimeout(() => this.load(), 100);
      });
    } catch {
      // ignore watch failures
    }
  }

  setLaunchAtLogin(enabled) {
    const val = Boolean(enabled);
    this.config.launchAtLogin = val;
    try {
      let content = fs.existsSync(this.configFile)
        ? fs.readFileSync(this.configFile, 'utf8')
        : toTOML(this.config);
      if (/^\s*launch_at_login\s*=/m.test(content)) {
        content = content.replace(/^(\s*launch_at_login\s*=\s*).*/m, `$1${val}`);
      } else {
        content = `# Automatically launch Mdoc when you log in to macOS\nlaunch_at_login = ${val}\n\n${content}`;
      }
      fs.writeFileSync(this.configFile, content, 'utf8');
    } catch {
      // ignore write failures
    }
  }

  dispose() {
    clearTimeout(this.debounceTimer);
    this.watcher?.close();
  }
}

module.exports = { ConfigStore, parseTOML, toTOML };
