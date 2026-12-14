const searchBarEl = document.getElementById('search-bar');
const searchIconEl = document.getElementById('search-icon');
const searchInputEl = document.getElementById('search-input');
const escBtnEl = document.getElementById('esc-btn');
const editConfigBtnEl = document.getElementById('edit-config-btn');
const pinnedHeaderEl = document.getElementById('pinned-header');
const statusBoxEl = document.getElementById('status-box');
const resultsListEl = document.getElementById('results-list');
const footerDividerEl = document.getElementById('footer-divider');
const runningFooterEl = document.getElementById('running-footer');
const runningCountEl = document.getElementById('running-count');
const runningCardEl = document.getElementById('running-card');
const runningEmptyEl = document.getElementById('running-empty');
const runningListEl = document.getElementById('running-list');

const SEARCH_SVG = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none">
  <circle cx="7" cy="7" r="4.8" stroke="currentColor" stroke-width="1.7"/>
  <path d="M10.7 10.7L14 14" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
</svg>`;

const PROMPT_SVG = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none">
  <path d="M5.5 3.5L10.5 8L5.5 12.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const TERMINAL_SVG = `<svg width="15" height="15" viewBox="0 0 16 16" fill="none">
  <rect x="1.5" y="2.5" width="13" height="11" rx="2" stroke="currentColor" stroke-width="1.4"/>
  <path d="M4.5 6.2L6.8 8.2L4.5 10.2M8.2 10.2H11.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const BADGE_LABEL = {
  application: 'APP',
  script: 'SCRIPT',
  folder: 'FOLDER',
  file: 'FILE',
};

let currentResults = [];
let runningApps = [];
let selectedIndex = 0;
let activePrompt = null;
let scriptState = { isRunning: false, isError: false, scriptName: '', statusText: '' };

let triggerHovered = false;
let runningCardHovered = false;
let hideRunningTimer = null;
let lastIgnoreMouse = null;

// Click-through on empty transparent canvas
document.addEventListener('pointermove', (e) => {
  const overCard = Boolean(e.target.closest('.card'));
  const ignore = !overCard;
  if (ignore !== lastIgnoreMouse) {
    lastIgnoreMouse = ignore;
    window.mdoc.setIgnoreMouse(ignore);
  }
});

// Running Applications hover lifecycle
function showRunningCard() {
  clearTimeout(hideRunningTimer);
  hideRunningTimer = null;
  if (activePrompt || scriptState.isRunning || scriptState.isError) return;
  runningCardEl.hidden = false;
  runningFooterEl.classList.add('active');
  window.mdoc.getRunningApps().then((apps) => {
    runningApps = apps || [];
    renderRunningApps();
  });
}

function scheduleHideRunningCard() {
  clearTimeout(hideRunningTimer);
  hideRunningTimer = setTimeout(() => {
    if (!triggerHovered && !runningCardHovered) {
      runningCardEl.hidden = true;
      runningFooterEl.classList.remove('active');
    }
  }, 180);
}

function hideRunningCardImmediately() {
  clearTimeout(hideRunningTimer);
  hideRunningTimer = null;
  triggerHovered = false;
  runningCardHovered = false;
  runningCardEl.hidden = true;
  runningFooterEl.classList.remove('active');
}

runningFooterEl.addEventListener('pointerenter', () => {
  triggerHovered = true;
  showRunningCard();
});

runningFooterEl.addEventListener('pointerleave', () => {
  triggerHovered = false;
  scheduleHideRunningCard();
});

runningFooterEl.addEventListener('click', () => showRunningCard());

runningCardEl.addEventListener('pointerenter', () => {
  runningCardHovered = true;
  clearTimeout(hideRunningTimer);
});

runningCardEl.addEventListener('pointerleave', () => {
  runningCardHovered = false;
  scheduleHideRunningCard();
});

// Search bar context menu & Esc button
searchBarEl.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  window.mdoc.showContextMenu({ kind: 'search-bar' });
});

escBtnEl.addEventListener('click', () => window.mdoc.cancelAndDismiss());
editConfigBtnEl.addEventListener('click', () => window.mdoc.openConfig());

// Keyboard navigation
searchInputEl.addEventListener('input', () => {
  if (!activePrompt) {
    selectedIndex = 0;
    refreshResults();
  }
});

searchInputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    window.mdoc.cancelAndDismiss();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    handleEnter();
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (!activePrompt && selectedIndex > 0) {
      updateSelection(selectedIndex - 1);
    }
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (!activePrompt && selectedIndex < currentResults.length - 1) {
      updateSelection(selectedIndex + 1);
    }
  } else if (e.key === 'Tab') {
    e.preventDefault();
    if (!activePrompt && currentResults[selectedIndex]) {
      searchInputEl.value = currentResults[selectedIndex].title;
      refreshResults();
    }
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    window.mdoc.cancelAndDismiss();
  }
});

function handleEnter() {
  if (activePrompt) {
    const val = searchInputEl.value;
    searchInputEl.value = '';
    window.mdoc.submitPrompt(val);
    if (scriptState.isRunning) {
      scriptState.statusText = `Executing ${scriptState.scriptName}...`;
      render();
    }
    return;
  }
  if (scriptState.isRunning) return;

  if (currentResults[selectedIndex]) {
    window.mdoc.executeItem(currentResults[selectedIndex]);
  } else {
    window.mdoc.executeCommand(searchInputEl.value);
  }
}

function updateSelection(newIndex) {
  const rows = resultsListEl.children;
  if (rows[selectedIndex]) rows[selectedIndex].classList.remove('selected');
  selectedIndex = newIndex;
  if (rows[selectedIndex]) {
    rows[selectedIndex].classList.add('selected');
    rows[selectedIndex].scrollIntoView({ block: 'nearest' });
  }
}

async function refreshResults() {
  if (activePrompt || scriptState.isRunning) {
    currentResults = [];
  } else {
    currentResults = await window.mdoc.search(searchInputEl.value);
  }
  if (selectedIndex >= currentResults.length) selectedIndex = 0;
  render();
}

function render() {
  const trimmed = searchInputEl.value.trim();
  const showFooter = !activePrompt && !scriptState.isRunning && !scriptState.isError;

  // Search bar appearance
  searchBarEl.classList.toggle('prompt-mode', Boolean(activePrompt));
  searchIconEl.innerHTML = activePrompt ? PROMPT_SVG : SEARCH_SVG;
  searchInputEl.placeholder = activePrompt ? activePrompt.prompt : 'Search scripts or apps...';

  // Status / prompt / running / error / empty
  statusBoxEl.hidden = true;
  statusBoxEl.innerHTML = '';

  if (activePrompt) {
    hideRunningCardImmediately();
    const prefix = scriptState.scriptName || 'Prompt';
    statusBoxEl.hidden = false;
    statusBoxEl.innerHTML = `
      <div class="status-row">
        <span class="row-icon script-icon">${TERMINAL_SVG}</span>
        <span class="status-title">${activePrompt.prompt}</span>
        <span class="status-hint">${prefix}</span>
      </div>`;
  } else if (scriptState.isRunning) {
    hideRunningCardImmediately();
    statusBoxEl.hidden = false;
    statusBoxEl.innerHTML = `<div class="status-row"><span class="spinner"></span><span class="status-msg"></span></div>`;
    statusBoxEl.querySelector('.status-msg').textContent = scriptState.statusText;
  } else if (scriptState.isError) {
    hideRunningCardImmediately();
    statusBoxEl.hidden = false;
    statusBoxEl.innerHTML = `
      <div class="error-header">✕ Error</div>
      <div class="error-body"></div>`;
    statusBoxEl.querySelector('.error-body').textContent = scriptState.statusText;
  } else if (trimmed && currentResults.length === 0) {
    statusBoxEl.hidden = false;
    statusBoxEl.textContent = 'No matching scripts or applications found.';
  } else if (!trimmed && currentResults.length === 0 && scriptState.statusText) {
    statusBoxEl.hidden = false;
    statusBoxEl.textContent = scriptState.statusText;
  }

  // Results list & pinned header
  const showList = showFooter && currentResults.length > 0;
  const showPinnedHeader = showList && !trimmed && !scriptState.statusText;
  pinnedHeaderEl.hidden = !showPinnedHeader;
  resultsListEl.hidden = !showList;

  if (showList) {
    const frag = document.createDocumentFragment();
    currentResults.forEach((item, index) => {
      const row = document.createElement('div');
      row.className = index === selectedIndex ? 'result-row selected' : 'result-row';
      row.setAttribute('role', 'option');

      if (item.icon) {
        const img = document.createElement('img');
        img.className = 'row-icon';
        img.src = item.icon;
        img.alt = '';
        row.appendChild(img);
      } else {
        const iconSpan = document.createElement('span');
        iconSpan.className = 'row-icon script-icon';
        iconSpan.innerHTML = TERMINAL_SVG;
        row.appendChild(iconSpan);
      }

      const textWrap = document.createElement('div');
      textWrap.className = 'row-text';

      const titleLine = document.createElement('div');
      titleLine.className = 'row-title-line';
      const titleEl = document.createElement('span');
      titleEl.className = 'row-title';
      titleEl.textContent = item.title;
      titleLine.appendChild(titleEl);

      if (item.isRunning) {
        const dot = document.createElement('span');
        dot.className = 'running-dot';
        titleLine.appendChild(dot);
      }
      textWrap.appendChild(titleLine);

      if (item.subtitle) {
        const subEl = document.createElement('span');
        subEl.className = 'row-subtitle';
        subEl.textContent = item.subtitle;
        textWrap.appendChild(subEl);
      }
      row.appendChild(textWrap);

      const badge = document.createElement('span');
      badge.className = `badge badge-${item.type}`;
      badge.textContent = BADGE_LABEL[item.type] || 'FILE';
      row.appendChild(badge);

      row.addEventListener('click', () => window.mdoc.executeItem(item));
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        window.mdoc.showContextMenu({ kind: 'result', item });
      });

      frag.appendChild(row);
    });
    resultsListEl.replaceChildren(frag);
  } else {
    resultsListEl.replaceChildren();
  }

  // Footer visibility
  runningFooterEl.hidden = !showFooter;
  footerDividerEl.hidden = !(showFooter && (showList || !statusBoxEl.hidden));
  runningCountEl.textContent = String(runningApps.length);
}

function renderRunningApps() {
  runningCountEl.textContent = String(runningApps.length);
  const empty = runningApps.length === 0;
  runningEmptyEl.hidden = !empty;
  runningListEl.hidden = empty;

  if (empty) {
    runningListEl.replaceChildren();
    return;
  }

  const frag = document.createDocumentFragment();
  for (const app of runningApps) {
    const row = document.createElement('div');
    row.className = 'running-app-row';

    if (app.icon) {
      const img = document.createElement('img');
      img.className = 'row-icon';
      img.src = app.icon;
      img.alt = '';
      row.appendChild(img);
    }

    const nameEl = document.createElement('span');
    nameEl.className = 'running-app-name';
    nameEl.textContent = app.name;
    row.appendChild(nameEl);

    const killBtn = document.createElement('button');
    killBtn.type = 'button';
    killBtn.className = 'kill-pill';
    killBtn.title = `Quit ${app.name} (Option-click to Force Kill)`;
    killBtn.setAttribute('aria-label', `Quit ${app.name}`);
    killBtn.innerHTML = `<svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
      <path d="M2 2L8 8M8 2L2 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
    </svg>`;
    killBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      runningApps = await window.mdoc.terminateApp(app.pid, e.altKey);
      renderRunningApps();
    });
    row.appendChild(killBtn);

    row.addEventListener('click', () => window.mdoc.focusApp(app.pid));
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      window.mdoc.showContextMenu({ kind: 'running-app', app });
    });

    frag.appendChild(row);
  }
  runningListEl.replaceChildren(frag);
}

// IPC events from main process
window.mdoc.onShow(({ prompt, runningApps: apps }) => {
  hideRunningCardImmediately();
  activePrompt = prompt || null;
  runningApps = apps || runningApps;
  if (activePrompt) {
    searchInputEl.value = activePrompt.defaultValue || '';
  } else {
    searchInputEl.value = '';
    selectedIndex = 0;
    scriptState = { isRunning: false, isError: false, scriptName: '', statusText: '' };
  }
  renderRunningApps();
  refreshResults();
  requestAnimationFrame(() => searchInputEl.focus());
});

window.mdoc.onStateUpdate(({ runningApps: apps, prompt }) => {
  if (apps) {
    runningApps = apps;
    renderRunningApps();
  }
  if (prompt !== undefined) activePrompt = prompt;
  refreshResults();
});

window.mdoc.onPrompt((prompt) => {
  activePrompt = prompt;
  if (prompt) {
    searchInputEl.value = prompt.defaultValue || '';
    requestAnimationFrame(() => searchInputEl.focus());
  }
  refreshResults();
});

window.mdoc.onScriptStatus((status) => {
  scriptState = { ...scriptState, ...status };
  render();
});

// Initial load
refreshResults();
