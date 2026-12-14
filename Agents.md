# Mdoc — Agent Technical Reference

Mdoc is a keyboard-first macOS floating launcher and dock panel built with Electron (no frontend framework, vanilla HTML/CSS/JS, managed with Bun).

## Goals
- Launch macOS applications, folders, files, and shell scripts.
- Show pinned items on empty query with live running-app indicators.
- Manage visible running applications via a hover side panel (focus, quit, force-kill).
- Support interactive script input prompts via `mdoc_ask` FIFO IPC.
- Reload TOML configuration live from `~/.config/mdoc/config.toml`.
- Keep hover and UI interactions instant via pure CSS `:hover` (no JS hover state on rows, no SwiftUI/AppKit tracking-area lag).

## Run & Dev
- `make build` / `./build.sh`: packages a standalone, ad-hoc signed `Mdoc.app` bundle from `node_modules/electron/dist/Electron.app` with `AppIcon.icns`, `LSUIElement=true`, and `Contents/Resources/app/`.
- `make install`: builds and installs `Mdoc.app` to `/Applications/Mdoc.app`.
- `bun run dev` / `make dev`: launches Electron with `MDOC_DEV=1` (auto-reloads `electron/renderer/` on file changes).
- `bun run start` / `make start`: launches Electron directly via `./node_modules/electron/dist/Electron.app/Contents/MacOS/Electron .` with `env -u ELECTRON_RUN_AS_NODE`.
- Single instance: `electron/main.js` writes `/tmp/mdoc.pid` and sends `SIGTERM` to any prior instance on startup. Do not use `killall Electron`.

## Architecture
- `electron/main.js`: Main process. Dock-hidden (`app.dock.hide()`), frameless transparent `BrowserWindow` (`818px` wide: `480px` main column + `6px` gap + `320px` running-apps card + `6px` padding), `visibleOnAllWorkspaces`, `alwaysOnTop('status')`, bottom-left positioned on active display. Handles `Cmd+Space` global shortcut, `Cmd+Q` blocking, blur/`Esc` dismissal, click-through on transparent canvas (`setIgnoreMouseEvents`), native context menus, and `mdoc:*` IPC handlers.
- `electron/preload.js`: Context-isolated `window.mdoc` bridge.
- `electron/config.js`: TOML parser/serializer and `fs.watch` live store for `~/.config/mdoc/config.toml`.
- `electron/indexer.js`: Multi-directory app/script/pinned scanner, `#` header comment and `#hidden` parser, exclude/glob matcher, batched `NSWorkspace.iconForFile` 64x64 Retina PNG icon cache via JXA, and prefix-first search.
- `electron/runner.js`: Async `/bin/bash -l` script runner, `/tmp/mdoc-ask.fifo` + `~/bin/mdoc_ask` IPC server, and JXA `NSWorkspace` running-apps bridge (`listRunningApps`, `focusRunningApp`, `terminateRunningApp`).
- `electron/renderer/index.html`, `styles.css`, `app.js`: Vanilla UI with pure CSS `:hover`, light/dark mode (`color-scheme: light dark` + `light-dark()`), keyboard nav (`Up`/`Down`/`Enter`/`Tab`/`Esc`), prompt/running/error views, header edit-config button (`~/.config/mdoc/config.toml`), and hover Running Applications card.

## Configuration (`~/.config/mdoc/config.toml`)
Auto-created on first run, watched live:
- `launch_at_login`: bool (default `true`). When running as packaged `Mdoc.app`, syncs macOS Login Item via `app.setLoginItemSettings({ openAtLogin, openAsHidden: true })` (also toggleable from the search-bar context menu).
- `activate_by_left_bottom_corner`: bool. Polls cursor at 50ms ONLY while hidden (4px trigger, 80ms dwell, 16px hysteresis).
- `index_include`: array of directories or file paths to index (default `/Applications`, `/System/Applications`, `/System/Applications/Utilities`, `~/Applications`).
- `index_exclude`: array of exact paths, filenames, titles, directory prefixes, or case-insensitive globs (`*`, `?`).
- `pinned` (fallback alias `dock_panel`): array of apps, folders, files, or scripts shown when query is empty.

## Scripts & `mdoc_ask` IPC
- Scripts (`.sh`, `.bash`, `.zsh`, or executable extensionless files) are executed via `/bin/bash -l -c` with extended `PATH` (`~/bin`, `~/.local/bin`, `~/.cargo/bin`, `~/.orbstack/bin`, `/opt/homebrew/bin`, `/usr/local/bin`), `DEFAULT_EDITOR` (defaults to `~/bin/anti` if present), and `MDOC_SCRIPT_PATH`.
- Script-directory config: `runner.js` auto-sources `config.env.example` then gitignored `config.env` from the script's directory before running it (see `scripts/config.env.example`).
- Leading `#` comments before the first command become the searchable subtitle; `#hidden` / `# hidden` excludes the script from search.
- Exit code 0 auto-dismisses the launcher; non-zero exit keeps it open and shows monospaced stdout/stderr error output.
- `mdoc_ask "Prompt" "Default"` (installed to `~/bin/mdoc_ask`) writes `reply_fifo\tprompt\tdefault\n` to `/tmp/mdoc-ask.fifo`, switches the bar to prompt mode, and receives `OK:<value>\n` or `CANCEL:\n`.

## Constraints & Pitfalls
- Never use `app.getFileIcon()` on macOS for `.app` bundles (returns generic placeholders); keep using the batched JXA `NSWorkspace.iconForFile` extractor in `electron/indexer.js`.
- In JXA `NSWorkspace`, `activationPolicy` is boxed as a string; always coerce with `Number(a.activationPolicy)`.
- Never run hot-corner polling while the window is visible.
- Keep `env -u ELECTRON_RUN_AS_NODE` in launch scripts so Electron starts in GUI mode from Electron-based IDE terminals.
