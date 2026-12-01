'use strict';

/**
 * Frontend for the existing backend endpoints. Polls the application and
 * actuator health routes and renders their current state.
 */
const ENDPOINTS = [
  { id: 'app', name: 'Application health', path: '/api/health' },
  { id: 'actuator', name: 'Actuator health', path: '/actuator/health' },
];

const REFRESH_MS = 15_000;
const TIMEOUT_MS = 8_000;

const STATE_LABELS = {
  pending: 'Checking',
  up: 'Up',
  degraded: 'Degraded',
  down: 'Down',
};

const els = {
  overall: document.getElementById('overall-status'),
  overallLabel: document.getElementById('overall-label'),
  heroTitle: document.getElementById('hero-title'),
  heroCopy: document.getElementById('hero-copy'),
  metricUp: document.getElementById('metric-up'),
  metricChecked: document.getElementById('metric-checked'),
  metricUptime: document.getElementById('metric-uptime'),
  refreshBtn: document.getElementById('refresh-btn'),
  autoRefresh: document.getElementById('auto-refresh'),
  countdown: document.getElementById('countdown'),
  list: document.getElementById('endpoint-list'),
  endpointCount: document.getElementById('endpoint-count'),
};

const rows = new Map();
const startedAt = Date.now();

let refreshing = false;
let autoTimer = null;
let tickTimer = null;
let nextRunAt = 0;

/* -------------------------------------------------------------------------- */
/* Rendering                                                                  */
/* -------------------------------------------------------------------------- */

function buildRows() {
  els.list.textContent = '';

  for (const endpoint of ENDPOINTS) {
    const row = document.createElement('li');
    row.className = 'endpoint-row';
    row.dataset.state = 'pending';
    row.innerHTML = `
      <div class="endpoint-main">
        <span class="status-dot" aria-hidden="true"></span>
        <div class="endpoint-id">
          <p class="endpoint-name"></p>
          <a class="endpoint-path" target="_blank" rel="noopener"></a>
        </div>
        <span class="badge">${STATE_LABELS.pending}</span>
        <span class="latency">—</span>
      </div>
      <details class="raw">
        <summary>Raw response</summary>
        <pre>Waiting for the first check…</pre>
      </details>
    `;

    row.querySelector('.endpoint-name').textContent = endpoint.name;

    const link = row.querySelector('.endpoint-path');
    link.textContent = endpoint.path;
    link.href = endpoint.path;

    rows.set(endpoint.id, {
      row,
      badge: row.querySelector('.badge'),
      latency: row.querySelector('.latency'),
      pre: row.querySelector('.raw pre'),
    });

    els.list.appendChild(row);
  }
}

function renderRow(endpoint, result) {
  const refs = rows.get(endpoint.id);
  if (!refs) return;

  refs.row.dataset.state = result.state;
  refs.badge.textContent = STATE_LABELS[result.state];
  refs.latency.textContent = result.code
    ? `${result.code} · ${result.latency} ms`
    : `${result.latency} ms`;

  if (result.body !== null && result.body !== undefined) {
    refs.pre.textContent = JSON.stringify(result.body, null, 2);
  } else {
    refs.pre.textContent = result.note || 'No response body.';
  }
}

function renderSummary(results) {
  const total = results.length;
  const up = results.filter((r) => r.state === 'up').length;
  const down = results.filter((r) => r.state === 'down').length;

  let summary;
  if (up === total) {
    summary = {
      state: 'up',
      label: 'Operational',
      title: 'All systems operational',
      copy: `All ${total} endpoints responded successfully.`,
    };
  } else if (up > 0) {
    summary = {
      state: 'degraded',
      label: 'Degraded',
      title: 'Partial availability',
      copy: `${up} of ${total} endpoints are healthy. Check the details below.`,
    };
  } else {
    summary = {
      state: 'down',
      label: 'Unavailable',
      title: 'Service unavailable',
      copy:
        down === total
          ? 'No endpoint responded. The service may still be starting or cannot be reached.'
          : 'No endpoint returned a healthy response.',
    };
  }

  els.overall.dataset.state = summary.state;
  els.overallLabel.textContent = summary.label;
  els.heroTitle.textContent = summary.title;
  els.heroCopy.textContent = summary.copy;
  els.metricUp.textContent = `${up} / ${total}`;
  els.metricChecked.textContent = new Date().toLocaleTimeString([], { hour12: false });
  document.title = `${summary.label} · app`;

  return summary;
}

/* -------------------------------------------------------------------------- */
/* Health checks                                                              */
/* -------------------------------------------------------------------------- */

async function check(endpoint) {
  const started = performance.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(endpoint.path, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    });

    const latency = Math.round(performance.now() - started);
    let body = null;
    let invalidJson = false;

    try {
      body = await response.json();
    } catch {
      invalidJson = true;
    }

    return {
      state: response.ok ? 'up' : 'degraded',
      code: response.status,
      latency,
      body,
      note: invalidJson ? 'Response was not valid JSON.' : null,
    };
  } catch (error) {
    const aborted = error && error.name === 'AbortError';
    return {
      state: 'down',
      code: null,
      latency: Math.round(performance.now() - started),
      body: null,
      note: aborted
        ? `No response within ${TIMEOUT_MS / 1000}s.`
        : 'Endpoint unreachable.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function refreshAll() {
  if (refreshing) return;

  refreshing = true;
  els.refreshBtn.disabled = true;
  els.refreshBtn.classList.add('is-busy');

  try {
    const results = await Promise.all(ENDPOINTS.map(check));
    ENDPOINTS.forEach((endpoint, index) => renderRow(endpoint, results[index]));
    renderSummary(results);
  } finally {
    refreshing = false;
    els.refreshBtn.disabled = false;
    els.refreshBtn.classList.remove('is-busy');
    nextRunAt = Date.now() + REFRESH_MS;
    updateClock();
  }
}

/* -------------------------------------------------------------------------- */
/* Auto-refresh                                                               */
/* -------------------------------------------------------------------------- */

function startAutoRefresh() {
  stopAutoRefresh();
  nextRunAt = Date.now() + REFRESH_MS;

  autoTimer = setInterval(() => {
    if (document.hidden) return;
    refreshAll();
  }, REFRESH_MS);

  updateClock();
}

function stopAutoRefresh() {
  if (autoTimer !== null) clearInterval(autoTimer);
  autoTimer = null;
}

function updateClock() {
  els.metricUptime.textContent = formatDuration(Date.now() - startedAt);

  if (!els.autoRefresh.checked) {
    els.countdown.textContent = 'Auto-refresh paused';
    return;
  }

  const remaining = Math.max(0, Math.ceil((nextRunAt - Date.now()) / 1000));
  els.countdown.textContent =
    remaining > 0 ? `Next check in ${remaining}s` : 'Refreshing…';
}

function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value) => String(value).padStart(2, '0');

  return hours > 0
    ? `${hours}h ${pad(minutes)}m ${pad(seconds)}s`
    : `${pad(minutes)}m ${pad(seconds)}s`;
}

/* -------------------------------------------------------------------------- */
/* Wiring                                                                     */
/* -------------------------------------------------------------------------- */

els.endpointCount.textContent = `${ENDPOINTS.length} checked`;
buildRows();

els.refreshBtn.addEventListener('click', () => refreshAll());

els.autoRefresh.addEventListener('change', () => {
  if (els.autoRefresh.checked) {
    startAutoRefresh();
  } else {
    stopAutoRefresh();
  }
  updateClock();
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && els.autoRefresh.checked && Date.now() >= nextRunAt) {
    refreshAll();
  }
});

// Keeps uptime and the countdown current independently of the refresh loop.
tickTimer = setInterval(updateClock, 1000);

if (els.autoRefresh.checked) {
  startAutoRefresh();
}

refreshAll();
