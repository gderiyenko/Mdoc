const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, screen, shell } = require('electron');
const { ConfigStore } = require('./config');
const { SearchIndexer } = require('./indexer');
const {
  MdocIPCServer,
  runScript,
  listRunningApps,
  focusRunningApp,
  terminateRunningApp,
} = require('./runner');

const WINDOW_WIDTH = 818; // 6 + 480 (main) + 6 (gap) + 320 (running apps) + 6
const PID_FILE = '/tmp/mdoc.pid';
const APP_ICON_PATH = path.join(__dirname, '..', 'mdoc.png');

let mainWindow = null;
let isVisible = false;
let configStore = null;
let indexer = null;
let ipcServer = null;
let activeScriptSession = null;
let runningAppsCache = [];
let rendererWatcher = null;

function claimSingleInstance() {
  try {
    if (fs.existsSync(PID_FILE)) {
      const oldPid = Number(fs.readFileSync(PID_FILE, 'utf8').trim());
      if (oldPid && oldPid !== process.pid) {
        try { process.kill(oldPid, 'SIGTERM'); } catch {}
      }
    }
  } catch {}
  try { fs.writeFileSync(PID_FILE, String(process.pid), 'utf8'); } catch {}
}

function releaseSingleInstance() {
  try {
    if (fs.existsSync(PID_FILE) && Number(fs.readFileSync(PID_FILE, 'utf8').trim()) === process.pid) {
      fs.unlinkSync(PID_FILE);
    }
  } catch {}
}

function syncLoginItem(enabled) {
  if (process.platform !== 'darwin' || !app.isPackaged) return;
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      openAsHidden: true,
    });
  } catch (err) {
    console.error('Failed to update login item settings:', err);
  }
}

// Hot corner state (runs ONLY while panel is hidden)
let hotCornerTimer = null;
let hotCornerDwell = null;
let wasInCorner = false;

function setupMenu() {
  const template = [
    {
      label: 'Mdoc',
      submenu: [{ label: 'Quit Mdoc', click: () => app.quit() }],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: WINDOW_WIDTH,
    height: 600,
    icon: APP_ICON_PATH,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  mainWindow.setAlwaysOnTop(true, 'status');

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.meta && input.key.toLowerCase() === 'q') {
      event.preventDefault();
    }
  });

  mainWindow.on('blur', () => {
    if (isVisible) hideSearch();
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

function positionWindow() {
  if (!mainWindow) return;
  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor) || screen.getPrimaryDisplay();
  const wa = display.workArea;
  const height = Math.max(wa.height - 12, 200);
  mainWindow.setBounds({
    x: Math.round(wa.x + 12),
    y: Math.round(wa.y + 6),
    width: WINDOW_WIDTH,
    height: Math.round(height),
  });
}

async function refreshRunningApps() {
  runningAppsCache = await listRunningApps(indexer);
  const runningPaths = new Set(runningAppsCache.map((a) => a.bundlePath).filter(Boolean));
  indexer.updatePinnedRunningStates(runningPaths);
  pushState();
  return runningAppsCache;
}

function pushState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('mdoc:state', {
    runningApps: runningAppsCache,
    prompt: ipcServer.activePrompt,
  });
}

async function showSearch() {
  if (!mainWindow) return;
  stopHotCorner();
  isVisible = true;
  positionWindow();
  mainWindow.setIgnoreMouseEvents(false);
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  mainWindow.setAlwaysOnTop(true, 'status');
  mainWindow.show();
  mainWindow.focus();

  const prompt = ipcServer.activePrompt;
  mainWindow.webContents.send('mdoc:show', {
    prompt,
    runningApps: runningAppsCache,
  });

  if (!prompt) {
    activeScriptSession?.cancel();
    activeScriptSession = null;
    const apps = await listRunningApps(indexer);
    runningAppsCache = apps;
    const runningPaths = new Set(apps.map((a) => a.bundlePath).filter(Boolean));
    await indexer.refreshPinned(runningPaths);
    indexer.refreshIndex();
    pushState();
  }
}

function hideSearch() {
  if (!mainWindow) return;
  isVisible = false;
  ipcServer.cancelActivePrompt();
  activeScriptSession?.cancel();
  activeScriptSession = null;
  mainWindow.hide();
  if (configStore.config.activateByLeftBottomCorner) {
    startHotCorner();
  }
}

function toggleSearch() {
  isVisible ? hideSearch() : showSearch();
}

// MARK: - Bottom-Left Hot Corner (Active ONLY while hidden)

function isCursorInCorner(size) {
  const pt = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(pt);
  if (!display) return false;
  const b = display.bounds;
  return pt.x <= b.x + size && pt.y >= b.y + b.height - size;
}

function startHotCorner() {
  if (hotCornerTimer || isVisible || !configStore.config.activateByLeftBottomCorner) return;
  hotCornerTimer = setInterval(() => {
    if (isVisible) {
      stopHotCorner();
      return;
    }
    if (!isCursorInCorner(16)) {
      wasInCorner = false;
      clearTimeout(hotCornerDwell);
      hotCornerDwell = null;
      return;
    }
    if (!isCursorInCorner(4)) {
      clearTimeout(hotCornerDwell);
      hotCornerDwell = null;
      return;
    }
    if (wasInCorner || hotCornerDwell) return;
    hotCornerDwell = setTimeout(() => {
      hotCornerDwell = null;
      if (!isVisible && isCursorInCorner(4)) {
        wasInCorner = true;
        showSearch();
      }
    }, 80);
  }, 50);
}

function stopHotCorner() {
  if (hotCornerTimer) {
    clearInterval(hotCornerTimer);
    hotCornerTimer = null;
  }
  clearTimeout(hotCornerDwell);
  hotCornerDwell = null;
}

// MARK: - Script Execution & IPC Handlers

function launchScript(scriptPath, name, args = []) {
  mainWindow.webContents.send('mdoc:script-status', {
    isRunning: true,
    isError: false,
    scriptName: name,
    statusText: `Executing ${name}...`,
  });

  activeScriptSession = runScript(scriptPath, args, (res) => {
    activeScriptSession = null;
    if (res.isCancelled) return;
    if (!res.isError) {
      mainWindow.webContents.send('mdoc:script-status', {
        isRunning: false,
        isError: false,
        scriptName: name,
        statusText: res.output || `Executed ${name} successfully.`,
      });
      hideSearch();
    } else {
      const details = res.output || `Process exited with status code ${res.exitCode}`;
      mainWindow.webContents.send('mdoc:script-status', {
        isRunning: false,
        isError: true,
        scriptName: name,
        statusText: `Error executing ${name} (Exit code ${res.exitCode}):\n${details}`,
      });
    }
  });
}

function setupIPC() {
  ipcMain.handle('mdoc:search', (_, query) => indexer.search(query));

  ipcMain.handle('mdoc:execute-item', (_, item) => {
    if (!item) return;
    if (item.type === 'script') {
      launchScript(item.filePath, item.title, []);
    } else {
      shell.openPath(item.filePath);
      hideSearch();
    }
  });

  ipcMain.handle('mdoc:execute-command', (_, rawInput) => {
    const input = (rawInput || '').trim();
    if (!input) return;
    const spaceIdx = input.indexOf(' ');
    const cmdToken = spaceIdx === -1 ? input : input.slice(0, spaceIdx);
    const rest = spaceIdx === -1 ? '' : input.slice(spaceIdx + 1).trim();
    const args = rest ? [rest] : [];
    const withExt = cmdToken.endsWith('.sh') ? cmdToken : `${cmdToken}.sh`;

    const match = indexer.availableItems.find(
      (it) => it.type === 'script' && (it.title === withExt || it.title === cmdToken)
    );
    if (match) {
      launchScript(match.filePath, match.title, args);
    } else {
      mainWindow.webContents.send('mdoc:script-status', {
        isRunning: false,
        isError: true,
        scriptName: '',
        statusText: `Error: Script not found: '${input}'`,
      });
    }
  });

  ipcMain.handle('mdoc:submit-prompt', (_, value) => {
    ipcServer.submitActivePrompt(value);
    if (!activeScriptSession) hideSearch();
  });

  ipcMain.handle('mdoc:cancel-dismiss', () => hideSearch());

  ipcMain.handle('mdoc:refresh-index', async () => {
    const apps = await refreshRunningApps();
    const runningPaths = new Set(apps.map((a) => a.bundlePath).filter(Boolean));
    await indexer.refreshAll(runningPaths);
    return indexer.search('');
  });

  ipcMain.handle('mdoc:open-config', () => {
    const cfgPath = configStore.configFile;
    const antiPath = path.join(os.homedir(), 'bin', 'anti');
    const editor = process.env.DEFAULT_EDITOR || (fs.existsSync(antiPath) ? antiPath : null);
    if (editor) {
      const child = spawn(editor, [cfgPath], { detached: true, stdio: 'ignore' });
      child.on('error', () => shell.openPath(cfgPath));
      child.unref();
    } else {
      shell.openPath(cfgPath);
    }
    hideSearch();
  });

  ipcMain.handle('mdoc:running-apps', () => refreshRunningApps());

  ipcMain.handle('mdoc:focus-app', (_, pid) => {
    focusRunningApp(pid);
    hideSearch();
  });

  ipcMain.handle('mdoc:terminate-app', async (_, { pid, force }) => {
    await terminateRunningApp(pid, force);
    return refreshRunningApps();
  });

  ipcMain.on('mdoc:ignore-mouse', (_, ignore) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
  });

  ipcMain.on('mdoc:context-menu', (_, payload) => {
    if (!mainWindow || !payload) return;
    let template = [];
    if (payload.kind === 'result') {
      const verb = payload.item.type === 'script' ? 'Run' : 'Open';
      template = [
        {
          label: `${verb} ${payload.item.title}`,
          click: () => {
            if (payload.item.type === 'script') launchScript(payload.item.filePath, payload.item.title, []);
            else { shell.openPath(payload.item.filePath); hideSearch(); }
          },
        },
        { type: 'separator' },
        { label: 'Show in Finder', click: () => shell.showItemInFolder(payload.item.filePath) },
      ];
    } else if (payload.kind === 'running-app') {
      const a = payload.app;
      template = [
        { label: `Open ${a.name}`, click: () => { focusRunningApp(a.pid); hideSearch(); } },
        { type: 'separator' },
        { label: `Quit ${a.name}`, click: async () => { await terminateRunningApp(a.pid, false); refreshRunningApps(); } },
        { label: `Force Kill ${a.name}`, click: async () => { await terminateRunningApp(a.pid, true); refreshRunningApps(); } },
      ];
    } else if (payload.kind === 'search-bar') {
      template = [
        {
          label: 'Refresh Index',
          click: async () => {
            const apps = await refreshRunningApps();
            await indexer.refreshAll(new Set(apps.map((a) => a.bundlePath).filter(Boolean)));
          },
        },
        {
          label: 'Launch at Login',
          type: 'checkbox',
          checked: Boolean(configStore.config.launchAtLogin),
          click: (menuItem) => {
            configStore.setLaunchAtLogin(menuItem.checked);
            syncLoginItem(menuItem.checked);
          },
        },
        { type: 'separator' },
        { label: 'Quit Mdoc', click: () => app.quit() },
      ];
    }
    if (template.length) Menu.buildFromTemplate(template).popup({ window: mainWindow });
  });
}

// MARK: - App Lifecycle

app.whenReady().then(async () => {
  claimSingleInstance();
  if (app.dock) {
    const icon = nativeImage.createFromPath(APP_ICON_PATH);
    if (!icon.isEmpty()) app.dock.setIcon(icon);
    app.dock.hide();
  }
  setupMenu();

  configStore = new ConfigStore();
  indexer = new SearchIndexer(configStore);
  ipcServer = new MdocIPCServer();

  indexer.on('update', () => pushState());
  ipcServer.on('prompt', (prompt) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('mdoc:prompt', prompt);
    }
    if (prompt) showSearch();
  });
  configStore.on('change', (cfg) => {
    syncLoginItem(cfg.launchAtLogin);
    if (cfg.activateByLeftBottomCorner && !isVisible) startHotCorner();
    else if (!cfg.activateByLeftBottomCorner) stopHotCorner();
  });

  syncLoginItem(configStore.config.launchAtLogin);
  createWindow();
  setupIPC();
  ipcServer.start();
  indexer.setupWatchers();
  await refreshRunningApps();
  await indexer.refreshAll(new Set(runningAppsCache.map((a) => a.bundlePath).filter(Boolean)));

  globalShortcut.register('Command+Space', toggleSearch);
  if (configStore.config.activateByLeftBottomCorner) startHotCorner();

  if (process.env.MDOC_DEV === '1') {
    const rendererDir = path.join(__dirname, 'renderer');
    let reloadTimer = null;
    rendererWatcher = fs.watch(rendererDir, () => {
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.reloadIgnoringCache();
        }
      }, 80);
    });
  }
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  stopHotCorner();
  rendererWatcher?.close();
  configStore?.dispose();
  indexer?.dispose();
  ipcServer?.dispose();
  releaseSingleInstance();
});

process.on('SIGTERM', () => app.quit());
process.on('SIGINT', () => app.quit());

app.on('window-all-closed', (e) => e.preventDefault());
