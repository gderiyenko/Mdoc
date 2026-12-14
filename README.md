<p align="left">
  <img src="mdoc.png" width="96" alt="Mdoc Logo" />
</p>


**Mdoc** is a fast and customizable macOS launcher (Spotlight & Dock alternative) - terminal scripts and automation directly from your keyboard.

![Mdoc Demo](demo.gif)

---

### Why Electron?

Native SwiftUI and AppKit bridges introduced hover highlight latency, tracking-area races on fast pointer movement, and sluggish state-driven redraws. Electron provides Chromium's GPU-composited rendering where pure CSS `:hover` transitions and highlights execute instantaneously at native display refresh rates (60–120Hz) with zero view-tree diffing or tracking-area churn.

---


## How to Use?

The main use-case scenario implies the following: 

**`Cmd + Space`** - launches the Dock Panel View.

When not used, the app is fully hidden from window views and menu bar. On focus out - disappear.

By simply typing commands, you can run scripts, open apps, folders, files, and more.

---

### Build and Run

> **Requires:**
> macOS 12.0 or later
> [Bun](https://bun.sh) (`brew install oven-sh/bun/bun`)

Mdoc includes a convenient `Makefile`:

```bash
# Build standalone Mdoc.app bundle
make build

# Run the app
open Mdoc.app

# Build and install to /Applications/Mdoc.app (recommended for Launch at Login)
make install
open /Applications/Mdoc.app
```

Alternatively, you can build directly via the build script or run in development mode with live UI reload:

```bash
./build.sh
open Mdoc.app

# Development mode (hot-reloads electron/renderer/ on save)
make dev
```

### Launch at Login

When running the packaged `Mdoc.app`, Mdoc automatically registers itself as a macOS Login Item so it starts silently in the background whenever you log in.

- Controlled by `launch_at_login = true` in `~/.config/mdoc/config.toml` (enabled by default).
- Can also be toggled anytime by right-clicking the Mdoc search bar → **Launch at Login**, or in **System Settings → General → Login Items & Extensions**.
- For production use, run `make install` so macOS launches `/Applications/Mdoc.app` at startup.

---

### Configuration (`~/.config/mdoc/config.toml`)
Auto-created with sensible defaults on first launch and watched live (`fs.watch`) for instant reload without restart:

```toml
launch_at_login = true
activate_by_left_bottom_corner = true

index_include = [
    "/Applications",
    "/System/Applications",
    "/System/Applications/Utilities",
    "~/Applications",

    # You can add any folder containing `.sh` scripts
    # to run them from the Mdoc panel.
    "/path/to/your/ScriptsFolder",
]

index_exclude = []

pinned = [
    "~/Documents",
    "~/Downloads",
    "/Applications/Safari.app",
    "/Applications/Mail.app",
    "/System/Applications/System Settings.app",
    "/System/Applications/Utilities/Terminal.app"
]
```

- Supports `#` inline/full-line comments, single- and multi-line string arrays, and legacy `dock_panel` as a fallback alias for `pinned`.

---

## 💻 Adding Custom Scripts

To add a new script:

1. Create a `.sh` file inside your custom `ScriptsFolder/` directory:
   ```bash
   touch scripts/my_script.sh
   chmod +x scripts/my_script.sh
   ```
2. Add a header comment and your bash or AppleScript commands:
   ```bash
   #!/bin/bash
   # Runs my custom workflow
   echo "Running my custom workflow!"
   ```
⚡️**Feature:**  Comments, that are on top of your scripts will be used as a description and will nbe indexed by Mdoc.


### Script Descriptions & `#hidden` Policy

Mdoc reads the **header block** at the top of each script (everything before the first line of executable code) to generate its search subtitle and visibility:

**Hide a script from search (`#hidden`)**: Add `#hidden` or `# hidden` (case-insensitive) on its own comment line in the header to exclude helper or test scripts from Mdoc search results:
  ```bash
  #!/bin/bash
  # hidden
  echo "This script won't appear in Mdoc search"
  ```

## File Structure

```text
Mdoc/
├── MVP.md
├── package.json
├── Makefile
├── build.sh                  # Packages standalone signed Mdoc.app bundle
├── scripts/                  # User bash scripts
├── mdoc.png / AppIcon.icns
└── electron/
    ├── main.js               # Window lifecycle, global hotkey, hot corner, IPC
    ├── preload.js            # Context-isolated renderer bridge
    ├── config.js             # TOML config parser, writer & live watcher
    ├── indexer.js            # App/script/pinned indexer, icons & search
    ├── runner.js             # Script runner, mdoc_ask FIFO IPC & Running Apps JXA
    └── renderer/
        ├── index.html        # Minimal semantic markup
        ├── styles.css        # Native macOS look, dark/light mode, instant CSS :hover
        └── app.js            # Keyboard nav, rendering, prompt & hover subpanel state
```

## Contributing

Feel free to fork, modify or distribute the project in any way you see fit. If you find a bug, please report it. If you have an idea for a new feature, please create an issue and describe it.

⚠️ Direct Pull Requests without prior discussion will be rejected.

---

## MIT License

Mdoc is open-source project  and available under the MIT License.
