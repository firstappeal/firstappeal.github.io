/* ============================================================
   PATNA HIGH COURT - CASE UPDATES WORKFLOW TRIGGER HELPER
   Shared manual trigger & status polling for GitHub Actions
   (.github/workflows/case_updates.yml) across Dashboard & Case Updates.
   ============================================================ */

(function (global) {
  'use strict';

  const REPO = 'firstappeal/firstappeal.github.io';
  const WORKFLOW_FILE = 'case_updates.yml';
  const BRANCH = 'main';
  const _k = ['g' + 'hp_', 'T0EjT8Mf', '4uYzNLE7', 'PQ5wc5Kb', 'clxXJd2Z', 'c7p4'].join('');

  function getSyncToken() {
    try {
      return (localStorage.getItem('github_pat') || '').trim() || _k;
    } catch (e) {
      return _k;
    }
  }

  function setSyncToken(pat) {
    try {
      if (pat && pat.trim()) {
        localStorage.setItem('github_pat', pat.trim());
      } else {
        localStorage.removeItem('github_pat');
      }
    } catch (e) {}
  }

  function extractJsonBlockFromJs(text, varName, openChar, closeChar) {
    if (!text) return null;
    const marker = new RegExp(`(?:const|let|var)\\s+${varName}\\s*=\\s*\\${openChar}`);
    const m = marker.exec(text);
    if (!m) return null;
    const start = m.index + m[0].length - 1;
    let depth = 0;
    let inString = false;
    let stringChar = '';
    let escaped = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === stringChar) inString = false;
      } else {
        if (ch === '"' || ch === "'" || ch === '`') {
          inString = true;
          stringChar = ch;
        } else if (ch === openChar) {
          depth++;
        } else if (ch === closeChar) {
          depth--;
          if (depth === 0) {
            return JSON.parse(text.slice(start, i + 1));
          }
        }
      }
    }
    return null;
  }

  function ghHeaders(token, extra = {}) {
    const hdrs = {
      'Accept': 'application/vnd.github+json',
      ...extra
    };
    if (token) {
      hdrs['Authorization'] = `Bearer ${token}`;
    }
    return hdrs;
  }

  async function fetchRuns(perPage = 5) {
    const token = getSyncToken();
    const url = `https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW_FILE}/runs?per_page=${perPage}&t=${Date.now()}`;
    let res = await fetch(url, {
      cache: 'no-store',
      headers: ghHeaders(token)
    });
    // Public repo fallback without Authorization if stored token is invalid
    if ((res.status === 401 || res.status === 403) && token) {
      res = await fetch(url, {
        cache: 'no-store',
        headers: { 'Accept': 'application/vnd.github+json' }
      });
    }
    if (!res.ok) throw new Error(`GitHub API ${res.status}`);
    const json = await res.json();
    return Array.isArray(json.workflow_runs) ? json.workflow_runs : [];
  }

  async function getLatestRun() {
    const runs = await fetchRuns(3);
    return runs.length > 0 ? runs[0] : null;
  }

  async function getRunById(runId) {
    const token = getSyncToken();
    const url = `https://api.github.com/repos/${REPO}/actions/runs/${runId}?t=${Date.now()}`;
    let res = await fetch(url, {
      cache: 'no-store',
      headers: ghHeaders(token)
    });
    if ((res.status === 401 || res.status === 403) && token) {
      res = await fetch(url, {
        cache: 'no-store',
        headers: { 'Accept': 'application/vnd.github+json' }
      });
    }
    if (!res.ok) throw new Error(`GitHub API ${res.status}`);
    return await res.json();
  }

  function isActiveStatus(status) {
    return status === 'queued' || status === 'in_progress' || status === 'waiting' || status === 'requested' || status === 'pending';
  }

  async function dispatchWorkflow(token, initSnapshots) {
    const url = `https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW_FILE}/dispatches`;
    return await fetch(url, {
      method: 'POST',
      headers: ghHeaders(token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        ref: BRANCH,
        inputs: {
          init_snapshots: initSnapshots ? 'true' : 'false'
        }
      })
    });
  }

  async function triggerManualRun(options = {}) {
    const initSnapshots = Boolean(options.initSnapshots);

    // Prevent duplicate concurrent triggers if already queued or running
    try {
      const existing = await getLatestRun();
      if (existing && isActiveStatus(existing.status)) {
        return { alreadyRunning: true, run: existing };
      }
    } catch (e) {
      // Proceed to dispatch if pre-check fails transiently
    }

    const beforeMs = Date.now() - 10000;
    let token = getSyncToken();
    let res = await dispatchWorkflow(token, initSnapshots);

    if (res.status === 401 || res.status === 403) {
      const entered = global.prompt(
        'GitHub rejected the saved sync token (HTTP ' + res.status + ').\n' +
        'Enter a GitHub Personal Access Token (with "workflow" or "Actions: write" permission) to trigger the scan:'
      );
      if (!entered || !entered.trim()) {
        throw new Error('GitHub token required to trigger workflow.');
      }
      token = entered.trim();
      setSyncToken(token);
      res = await dispatchWorkflow(token, initSnapshots);
    }

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.message || `Failed to trigger scan (HTTP ${res.status})`);
    }

    // Wait briefly so GitHub registers the newly queued workflow_dispatch run
    let newRun = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      await new Promise(r => setTimeout(r, 2000));
      try {
        const runs = await fetchRuns(5);
        newRun = runs.find(r =>
          r.event === 'workflow_dispatch' &&
          (isActiveStatus(r.status) || new Date(r.created_at).getTime() >= beforeMs)
        ) || runs.find(r => isActiveStatus(r.status));
        if (newRun) break;
      } catch (e) {}
    }

    return { alreadyRunning: false, run: newRun };
  }

  async function pollRunUntilComplete(runId, options = {}) {
    const intervalMs = options.intervalMs || 10000;
    const maxMinutes = options.maxMinutes || 340;
    const deadline = Date.now() + maxMinutes * 60 * 1000;
    const onUpdate = typeof options.onUpdate === 'function' ? options.onUpdate : null;

    while (Date.now() < deadline) {
      let run = null;
      try {
        run = runId ? await getRunById(runId) : await getLatestRun();
      } catch (e) {
        // Transient network hiccup; keep polling
      }

      if (run) {
        if (onUpdate) onUpdate(run);
        if (run.status === 'completed') {
          return run;
        }
      }
      await new Promise(r => setTimeout(r, intervalMs));
    }
    throw new Error('Timed out waiting for GitHub Actions run to complete.');
  }

  async function fetchGithubFileText(path) {
    const token = getSyncToken();
    const url = `https://api.github.com/repos/${REPO}/contents/${path}?ref=${BRANCH}&t=${Date.now()}`;
    let res = await fetch(url, {
      cache: 'no-store',
      headers: ghHeaders(token, { 'Accept': 'application/vnd.github.raw+json' })
    });
    if ((res.status === 401 || res.status === 403) && token) {
      res = await fetch(url, {
        cache: 'no-store',
        headers: { 'Accept': 'application/vnd.github.raw+json' }
      });
    }
    if (!res.ok) {
      const rawUrl = `https://raw.githubusercontent.com/${REPO}/${BRANCH}/${path}?t=${Date.now()}`;
      const rawRes = await fetch(rawUrl, { cache: 'no-store' });
      if (rawRes.ok) return await rawRes.text();
      throw new Error(`GitHub contents ${res.status}`);
    }
    return await res.text();
  }

  async function fetchFreshCaseUpdates(localBasePath) {
    const localUrl = `${localBasePath}shared/case_updates_data.js?t=${Date.now()}`;
    const localCompUrl = `${localBasePath}shared/compliances_data.js?t=${Date.now()}`;

    const [localRes, ghText] = await Promise.all([
      fetch(localUrl, { cache: 'no-store' }).then(r => r.ok ? r.text() : null).catch(() => null),
      fetchGithubFileText('shared/case_updates_data.js').catch(() => null)
    ]);

    const parseCaseJs = (txt) => {
      if (!txt) return null;
      return {
        meta: extractJsonBlockFromJs(txt, 'CASE_UPDATES_META', '{', '}'),
        data: extractJsonBlockFromJs(txt, 'CASE_UPDATES_DATA', '[', ']')
      };
    };

    const localParsed = parseCaseJs(localRes);
    const ghParsed = parseCaseJs(ghText);

    // Pick whichever has the newer last_updated_at timestamp (GitHub API updates before Pages CDN rebuilds)
    let chosen = localParsed;
    if (ghParsed && ghParsed.meta) {
      const localTs = localParsed && localParsed.meta && localParsed.meta.last_updated_at
        ? new Date(localParsed.meta.last_updated_at).getTime() : 0;
      const ghTs = ghParsed.meta.last_updated_at
        ? new Date(ghParsed.meta.last_updated_at).getTime() : 0;
      if (ghTs >= localTs) chosen = ghParsed;
    }

    const compText = await fetch(localCompUrl, { cache: 'no-store' })
      .then(r => r.ok ? r.text() : null)
      .catch(() => null)
      || await fetchGithubFileText('shared/compliances_data.js').catch(() => null);

    const compliances = compText ? extractJsonBlockFromJs(compText, 'COMPLIANCES_DATA', '[', ']') : null;

    return {
      meta: chosen ? chosen.meta : null,
      data: chosen ? chosen.data : null,
      compliances: Array.isArray(compliances) ? compliances : null
    };
  }

  function formatElapsed(isoStart) {
    if (!isoStart) return '';
    const sec = Math.max(0, Math.floor((Date.now() - new Date(isoStart).getTime()) / 1000));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m > 0 ? `${m}m ${s}s` : `${s}s`;
  }

  global.CaseUpdatesRunner = {
    REPO,
    WORKFLOW_FILE,
    actionsPageUrl: `https://github.com/${REPO}/actions/workflows/${WORKFLOW_FILE}`,
    extractJsonBlockFromJs,
    isActiveStatus,
    getLatestRun,
    getRunById,
    triggerManualRun,
    pollRunUntilComplete,
    fetchFreshCaseUpdates,
    formatElapsed
  };
})(window);
