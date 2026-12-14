const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { EventEmitter } = require('events');

const GLOBAL_FIFO_PATH = '/tmp/mdoc-ask.fifo';

const GLOBAL_CLI_SCRIPT = `#!/bin/bash
prompt="\${1:-Enter input:}"
default_val="\${2:-}"
req_fifo="/tmp/mdoc-ask.fifo"

if ! pgrep -f "Mdoc\\.app/Contents/MacOS/Mdoc|Electron" >/dev/null 2>&1; then
    for app in "$HOME/Applications/Mdoc.app" "/Applications/Mdoc.app"; do
        [[ -d "$app" ]] && { open "$app" 2>/dev/null || true; break; }
    done
fi

if [[ -p "$req_fifo" ]]; then
    reply_fifo="/tmp/mdoc-reply-$$-$RANDOM.fifo"
    mkfifo -m 600 "$reply_fifo" || exit 1
    trap 'rm -f "$reply_fifo"' EXIT INT TERM
    clean_prompt="\${prompt//[$'\\n\\t']/ }"
    clean_default="\${default_val//[$'\\n\\t']/ }"
    printf '%s\\t%s\\t%s\\n' "$reply_fifo" "$clean_prompt" "$clean_default" > "$req_fifo"

    response=""
    if ! IFS= read -r response < "$reply_fifo" || [[ "\${response%%:*}" != "OK" ]]; then
        rm -f "$reply_fifo"
        [[ -n "$MDOC_MAIN_PID" ]] && kill -TERM "$MDOC_MAIN_PID" 2>/dev/null || true
        exit 130
    fi
    rm -f "$reply_fifo"
    printf '%s\\n' "\${response#*:}"
else
    read -r -p "$prompt " value </dev/tty || exit 1
    printf '%s\\n' "\${value:-$default_val}"
fi
`;

class MdocIPCServer extends EventEmitter {
  constructor() {
    super();
    this.activePrompt = null;
    this.fd = null;
    this.stream = null;
    this.buffer = '';
  }

  start() {
    const binDir = path.join(os.homedir(), 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const cliPath = path.join(binDir, 'mdoc_ask');
    fs.writeFileSync(cliPath, GLOBAL_CLI_SCRIPT, { mode: 0o755 });
    fs.chmodSync(cliPath, 0o755);

    if (this.stream) return;
    try { fs.unlinkSync(GLOBAL_FIFO_PATH); } catch {}

    execFile('/usr/bin/mkfifo', ['-m', '600', GLOBAL_FIFO_PATH], (err) => {
      if (err) return;
      try {
        this.fd = fs.openSync(GLOBAL_FIFO_PATH, fs.constants.O_RDWR);
        this.stream = fs.createReadStream(null, { fd: this.fd, autoClose: false, encoding: 'utf8' });
        this.stream.on('data', (chunk) => this.handleChunk(chunk));
        this.stream.on('error', () => {});
      } catch {
        // ignore if FIFO open fails
      }
    });
  }

  handleChunk(chunk) {
    this.buffer += chunk;
    let idx;
    while ((idx = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 1);
      const parts = line.split('\t');
      if (parts.length < 2) continue;
      const replyFIFOPath = parts[0].trim();
      const prompt = parts[1].trim() || 'Enter input:';
      const defaultValue = parts.slice(2).join('\t');
      if (!replyFIFOPath) continue;

      if (this.activePrompt) {
        this.writeResponse('CANCEL:\n', this.activePrompt.replyFIFOPath);
      }
      this.activePrompt = { replyFIFOPath, prompt, defaultValue };
      this.emit('prompt', this.activePrompt);
    }
  }

  submitActivePrompt(input) {
    const sanitized = String(input || '').replace(/[\r\n]/g, '');
    this.respond(`OK:${sanitized}\n`);
  }

  cancelActivePrompt() {
    this.respond('CANCEL:\n');
  }

  respond(payload) {
    const req = this.activePrompt;
    if (!req) return;
    this.activePrompt = null;
    this.emit('prompt', null);
    this.writeResponse(payload, req.replyFIFOPath);
  }

  writeResponse(payload, replyPath) {
    let attempts = 0;
    const tryWrite = () => {
      try {
        const fd = fs.openSync(replyPath, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK);
        fs.writeSync(fd, payload);
        fs.closeSync(fd);
      } catch {
        if (++attempts < 200) setTimeout(tryWrite, 5);
      }
    };
    tryWrite();
  }

  dispose() {
    this.stream?.destroy();
    if (this.fd !== null) {
      try { fs.closeSync(this.fd); } catch {}
      this.fd = null;
    }
  }
}

function runScript(scriptPath, args, onComplete) {
  const home = os.homedir();
  const extraPaths = [
    `${home}/bin`,
    `${home}/.local/bin`,
    `${home}/.cargo/bin`,
    `${home}/.orbstack/bin`,
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    '/usr/local/sbin',
  ];
  const env = {
    ...process.env,
    PATH: `${extraPaths.join(':')}:${process.env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin'}`,
    MDOC_SCRIPT_PATH: scriptPath,
  };
  if (!env.DEFAULT_EDITOR && fs.existsSync(`${home}/bin/anti`)) {
    env.DEFAULT_EDITOR = `${home}/bin/anti`;
  }

  const runnerCmd = [
    'export MDOC_MAIN_PID=$$',
    "trap 'exit 130' TERM INT",
    'mdoc_ask() { "$HOME/bin/mdoc_ask" "$@"; }',
    'export -f mdoc_ask',
    '__mdoc_dir="$(dirname "$MDOC_SCRIPT_PATH")"',
    '[[ -f "$__mdoc_dir/config.env.example" ]] && source "$__mdoc_dir/config.env.example"',
    '[[ -f "$__mdoc_dir/config.env" ]] && source "$__mdoc_dir/config.env"',
    '__mdoc_run() { local s="$1"; shift; source "$s" "$@"; }',
    '__mdoc_run "$MDOC_SCRIPT_PATH" "$@"',
  ].join('\n');

  let cancelled = false;
  const chunks = [];
  const child = spawn('/bin/bash', ['-l', '-c', runnerCmd, 'mdoc', ...(args || [])], { env });

  child.stdout.on('data', (d) => chunks.push(d));
  child.stderr.on('data', (d) => chunks.push(d));

  child.on('error', (err) => {
    onComplete({ exitCode: -1, output: err.message, isError: !cancelled, isCancelled: cancelled });
  });

  child.on('close', (code) => {
    const exitCode = code ?? -1;
    const output = Buffer.concat(chunks).toString('utf8').trim();
    const isCancelled = cancelled || exitCode === 130;
    onComplete({ exitCode, output, isError: !isCancelled && exitCode !== 0, isCancelled });
  });

  return {
    cancel() {
      if (cancelled) return;
      cancelled = true;
      if (!child.killed) child.kill('SIGTERM');
    },
  };
}

// MARK: - macOS Running Applications Bridge (JXA via NSWorkspace)

const JXA_LIST_APPS = `
ObjC.import('AppKit');
const selfPid = ${process.pid};
const apps = $.NSWorkspace.sharedWorkspace.runningApplications;
const out = [];
for (let i = 0; i < apps.count; i++) {
  const a = apps.objectAtIndex(i);
  if (Number(a.activationPolicy) !== 0 || a.isHidden || a.isTerminated) continue;
  const pid = Number(a.processIdentifier);
  if (pid === selfPid) continue;
  const name = a.localizedName && !a.localizedName.isNil() ? a.localizedName.js : '';
  if (!name || name === 'Electron') continue;
  const bundlePath = a.bundleURL && !a.bundleURL.isNil() ? a.bundleURL.path.js : '';
  out.push({ pid, name, bundlePath });
}
out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
JSON.stringify(out);
`;

function listRunningApps(indexer) {
  return new Promise((resolve) => {
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', JXA_LIST_APPS], async (err, stdout) => {
      if (err || !stdout.trim()) return resolve([]);
      try {
        const raw = JSON.parse(stdout.trim());
        await indexer.loadIcons(raw.map((a) => a.bundlePath).filter(Boolean));
        const apps = raw.map((a) => ({
          ...a,
          icon: a.bundlePath ? indexer.getCachedIcon(a.bundlePath) : null,
        }));
        resolve(apps);
      } catch {
        resolve([]);
      }
    });
  });
}

function focusRunningApp(pid) {
  const script = `
    ObjC.import('AppKit');
    const a = $.NSRunningApplication.runningApplicationWithProcessIdentifier(${Number(pid)});
    if (a && !a.isNil()) {
      a.unhide;
      a.activateWithOptions(3);
    }
  `;
  execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], () => {});
}

function terminateRunningApp(pid, force) {
  return new Promise((resolve) => {
    const script = `
      ObjC.import('AppKit');
      const a = $.NSRunningApplication.runningApplicationWithProcessIdentifier(${Number(pid)});
      if (a && !a.isNil()) {
        if (${force ? 'true' : 'false'} || !a.terminate) a.forceTerminate;
      }
    `;
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], () => {
      setTimeout(resolve, 150);
    });
  });
}

module.exports = {
  MdocIPCServer,
  runScript,
  listRunningApps,
  focusRunningApp,
  terminateRunningApp,
};
