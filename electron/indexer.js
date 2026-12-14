const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { EventEmitter } = require('events');

const JXA_FETCH_ICONS = `
ObjC.import('AppKit');
function run(argv) {
  const paths = JSON.parse(argv[0] || '[]');
  const ws = $.NSWorkspace.sharedWorkspace;
  const emptyDict = $.NSDictionary.dictionary;
  const out = {};
  for (const p of paths) {
    try {
      const icon = ws.iconForFile(p);
      if (!icon || icon.isNil()) continue;
      const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(
        null, 64, 64, 8, 4, true, false, $.NSCalibratedRGBColorSpace, 0, 0
      );
      $.NSGraphicsContext.saveGraphicsState;
      const ctx = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep);
      $.NSGraphicsContext.setCurrentContext(ctx);
      icon.drawInRectFromRectOperationFraction($.NSMakeRect(0, 0, 64, 64), $.NSZeroRect, 2, 1.0);
      $.NSGraphicsContext.restoreGraphicsState;
      const png = rep.representationUsingTypeProperties(4, emptyDict);
      if (png && !png.isNil()) {
        out[p] = 'data:image/png;base64,' + png.base64EncodedStringWithOptions(0).js;
      }
    } catch (e) {}
  }
  return JSON.stringify(out);
}
`;

const SCRIPT_EXTS = new Set(['.sh', '.bash', '.zsh']);

function expandTilde(p) {
  if (!p) return p;
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

function globToRegExp(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}

function compileExcludeRules(excludes) {
  const rules = [];
  for (const raw of excludes || []) {
    const pattern = raw.trim().toLowerCase();
    if (!pattern) continue;
    const expanded = expandTilde(pattern).toLowerCase();
    const dirPrefix = expanded.includes('/') ? (expanded.endsWith('/') ? expanded : `${expanded}/`) : null;
    const globRe = pattern.includes('*') || pattern.includes('?') ? globToRegExp(pattern) : null;
    rules.push({ pattern, expanded, dirPrefix, globRe });
  }
  return rules;
}

function isExcluded(filePath, title, rules) {
  if (!rules.length) return false;
  const lowerPath = filePath.toLowerCase();
  const filename = path.basename(filePath).toLowerCase();
  const filenameNoExt = path.basename(filePath, path.extname(filePath)).toLowerCase();
  const lowerTitle = title.toLowerCase();

  for (const r of rules) {
    if (
      lowerPath === r.expanded ||
      filename === r.pattern ||
      filename === r.expanded ||
      filenameNoExt === r.pattern ||
      lowerTitle === r.pattern
    ) {
      return true;
    }
    if (r.dirPrefix && lowerPath.startsWith(r.dirPrefix)) return true;
    if (r.globRe && (r.globRe.test(filename) || r.globRe.test(lowerTitle) || r.globRe.test(lowerPath))) {
      return true;
    }
  }
  return false;
}

function isExecutableFile(filePath, stat) {
  if (!stat.isFile()) return false;
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function isScriptFile(filePath, stat) {
  const ext = path.extname(filePath).toLowerCase();
  if (SCRIPT_EXTS.has(ext)) return stat.isFile();
  return ext === '' && isExecutableFile(filePath, stat);
}

function parseScriptMetadata(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(4096);
    const bytesRead = fs.readSync(fd, buf, 0, 4096, 0);
    fs.closeSync(fd);
    const content = buf.toString('utf8', 0, bytesRead);
    const lines = content.split(/\r?\n/);
    const descLines = [];
    let isHidden = false;

    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (i === 0 && trimmed.startsWith('#!')) continue;
      if (!trimmed) continue;
      if (!trimmed.startsWith('#')) break;
      const body = trimmed.replace(/^#+/, '').trim();
      if (!body) continue;
      if (body.toLowerCase() === 'hidden') isHidden = true;
      else descLines.push(body);
    }
    return { description: descLines.join(' '), isHidden };
  } catch {
    return { description: '', isHidden: false };
  }
}

class SearchIndexer extends EventEmitter {
  constructor(configStore) {
    super();
    this.configStore = configStore;
    this.availableItems = [];
    this.pinnedItems = [];
    this.iconCache = new Map();
    this.watchers = [];
    this.debounceTimer = null;

    this.configStore.on('change', () => {
      this.setupWatchers();
      this.refreshAll();
    });
  }

  async loadIcons(paths) {
    const missing = [...new Set(paths.filter((p) => p && !this.iconCache.has(p)))];
    if (!missing.length) return;
    await new Promise((resolve) => {
      execFile(
        '/usr/bin/osascript',
        ['-l', 'JavaScript', '-e', JXA_FETCH_ICONS, JSON.stringify(missing)],
        { maxBuffer: 32 * 1024 * 1024 },
        (err, stdout) => {
          if (!err && stdout.trim()) {
            try {
              const map = JSON.parse(stdout.trim());
              for (const p of missing) {
                this.iconCache.set(p, map[p] || null);
              }
            } catch {}
          }
          resolve();
        }
      );
    });
  }

  getCachedIcon(filePath) {
    return this.iconCache.get(filePath) || null;
  }

  setupWatchers() {
    for (const w of this.watchers) w.close();
    this.watchers = [];
    for (const raw of this.configStore.config.indexInclude) {
      const dir = expandTilde(raw);
      try {
        if (!fs.statSync(dir).isDirectory()) continue;
        const w = fs.watch(dir, () => {
          clearTimeout(this.debounceTimer);
          this.debounceTimer = setTimeout(() => this.refreshIndex(), 150);
        });
        this.watchers.push(w);
      } catch {
        // ignore missing directories
      }
    }
  }

  async refreshAll(runningBundlePaths = new Set()) {
    await Promise.all([this.refreshIndex(), this.refreshPinned(runningBundlePaths)]);
  }

  async refreshIndex() {
    const cfg = this.configStore.config;
    const rules = compileExcludeRules(cfg.indexExclude);
    const items = [];
    const seenApps = new Set();
    const seenScripts = new Set();

    const indexPath = (targetPath) => {
      let stat;
      try {
        stat = fs.statSync(targetPath);
      } catch {
        return;
      }

      const ext = path.extname(targetPath).toLowerCase();
      if (ext === '.app') {
        const appName = path.basename(targetPath, path.extname(targetPath));
        const key = appName.toLowerCase();
        if (seenApps.has(key) || isExcluded(targetPath, appName, rules)) return;
        seenApps.add(key);
        items.push({
          id: `app:${targetPath}`,
          title: appName,
          subtitle: `Application • ${targetPath}`,
          filePath: targetPath,
          type: 'application',
          icon: null,
          isRunning: false,
          isPinned: false,
          searchableTitle: key,
          searchableSubtitle: `application • ${targetPath.toLowerCase()}`,
        });
      } else if (isScriptFile(targetPath, stat)) {
        const scriptName = path.basename(targetPath);
        if (seenScripts.has(scriptName) || isExcluded(targetPath, scriptName, rules)) return;
        const meta = parseScriptMetadata(targetPath);
        if (meta.isHidden) return;
        seenScripts.add(scriptName);
        items.push({
          id: `script:${scriptName}`,
          title: scriptName,
          subtitle: meta.description,
          filePath: targetPath,
          type: 'script',
          icon: null,
          isRunning: false,
          isPinned: false,
          searchableTitle: scriptName.toLowerCase(),
          searchableSubtitle: meta.description.toLowerCase(),
        });
      }
    };

    for (const raw of cfg.indexInclude) {
      const target = expandTilde(raw);
      let stat;
      try {
        stat = fs.statSync(target);
      } catch {
        continue;
      }

      if (stat.isDirectory() && path.extname(target).toLowerCase() !== '.app') {
        let entries = [];
        try {
          entries = fs.readdirSync(target);
        } catch {
          continue;
        }
        for (const name of entries) {
          if (name.startsWith('.')) continue;
          indexPath(path.join(target, name));
        }
      } else {
        indexPath(target);
      }
    }

    await this.loadIcons(items.filter((i) => i.type !== 'script').map((i) => i.filePath));
    for (const item of items) {
      if (item.type !== 'script') item.icon = this.getCachedIcon(item.filePath);
    }

    items.sort((a, b) => a.searchableTitle.localeCompare(b.searchableTitle));
    this.availableItems = items;
    this.emit('update');
  }

  async refreshPinned(runningBundlePaths = new Set()) {
    const loaded = [];
    for (const raw of this.configStore.config.pinnedItems) {
      const expanded = expandTilde(raw);
      let realPath;
      let stat;
      try {
        realPath = fs.realpathSync(expanded);
        stat = fs.statSync(realPath);
      } catch {
        continue;
      }

      const ext = path.extname(realPath).toLowerCase();
      if (ext === '.app') {
        const title = path.basename(realPath, path.extname(realPath)) || path.basename(realPath);
        const subtitle = `Application • ${realPath}`;
        loaded.push({
          id: `pinned:${realPath}`,
          title,
          subtitle,
          filePath: realPath,
          type: 'application',
          icon: null,
          isRunning: runningBundlePaths.has(realPath),
          isPinned: true,
          searchableTitle: title.toLowerCase(),
          searchableSubtitle: subtitle.toLowerCase(),
        });
      } else if (stat.isDirectory()) {
        const title = path.basename(realPath);
        const subtitle = `Folder • ${realPath}`;
        loaded.push({
          id: `pinned:${realPath}`,
          title,
          subtitle,
          filePath: realPath,
          type: 'folder',
          icon: null,
          isRunning: false,
          isPinned: true,
          searchableTitle: title.toLowerCase(),
          searchableSubtitle: subtitle.toLowerCase(),
        });
      } else if (isScriptFile(realPath, stat)) {
        const title = path.basename(realPath);
        const meta = parseScriptMetadata(realPath);
        loaded.push({
          id: `pinned:${realPath}`,
          title,
          subtitle: meta.description,
          filePath: realPath,
          type: 'script',
          icon: null,
          isRunning: false,
          isPinned: true,
          searchableTitle: title.toLowerCase(),
          searchableSubtitle: meta.description.toLowerCase(),
        });
      } else {
        const title = path.basename(realPath);
        const subtitle = `File • ${realPath}`;
        loaded.push({
          id: `pinned:${realPath}`,
          title,
          subtitle,
          filePath: realPath,
          type: 'file',
          icon: null,
          isRunning: false,
          isPinned: true,
          searchableTitle: title.toLowerCase(),
          searchableSubtitle: subtitle.toLowerCase(),
        });
      }
    }

    await this.loadIcons(loaded.filter((i) => i.type !== 'script').map((i) => i.filePath));
    for (const item of loaded) {
      if (item.type !== 'script') item.icon = this.getCachedIcon(item.filePath);
    }

    this.pinnedItems = loaded;
    this.emit('update');
  }

  updatePinnedRunningStates(runningBundlePaths) {
    let changed = false;
    for (const item of this.pinnedItems) {
      if (item.type !== 'application') continue;
      const running = runningBundlePaths.has(item.filePath);
      if (item.isRunning !== running) {
        item.isRunning = running;
        changed = true;
      }
    }
    if (changed) this.emit('update');
  }

  search(query) {
    const lower = (query || '').trim().toLowerCase();
    if (!lower) return this.pinnedItems;

    const results = [];
    const seen = new Set();
    for (const item of this.availableItems) {
      if (item.searchableTitle.includes(lower) || item.searchableSubtitle.includes(lower)) {
        results.push(item);
        seen.add(item.filePath);
      }
    }
    for (const item of this.pinnedItems) {
      if (!seen.has(item.filePath) && (item.searchableTitle.includes(lower) || item.searchableSubtitle.includes(lower))) {
        results.push(item);
      }
    }
    results.sort((a, b) => {
      const aPre = a.searchableTitle.startsWith(lower);
      const bPre = b.searchableTitle.startsWith(lower);
      if (aPre !== bPre) return aPre ? -1 : 1;
      return a.searchableTitle.localeCompare(b.searchableTitle);
    });
    return results;
  }

  dispose() {
    clearTimeout(this.debounceTimer);
    for (const w of this.watchers) w.close();
  }
}

module.exports = { SearchIndexer };
