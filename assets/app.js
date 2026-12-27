const S = {
  tab: 'history',
  token: 0,
  status: null,
  flows: null,
  selectedId: 0,
  flow: null,
  detailTab: 'req',
  filters: { query: '', method: '', host: '', tag: '', limit: 100 },
  intercept: null,
  interceptSel: 0,
  rules: null,
  scope: null,
  mcpFlows: null,
  mcpTools: null,
  repeater: { id: 0, method: 'GET', path: '/', headers: '', body: '', result: null },
};

function el(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  attrs = attrs || {};
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = String(v);
    else if (k === 'on') { for (const [ev, fn] of Object.entries(v)) n.addEventListener(ev, fn); }
    else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v);
    else n.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return n;
}

let SYNC = false;

function api_sync(path, opts) {
  const x = new XMLHttpRequest();
  const method = (opts && opts.method) || 'GET';
  x.open(method, path, false);
  if (opts && opts.headers) for (const [k, v] of Object.entries(opts.headers)) x.setRequestHeader(k, v);
  x.send(opts && opts.body !== undefined ? opts.body : null);
  const text = x.responseText || '';
  let data = text;
  try { data = text ? JSON.parse(text) : null; } catch (_) {}
  if (x.status < 200 || x.status >= 300) throw new Error((data && (data.error || data.message)) || text || ('HTTP ' + x.status));
  return data;
}

async function api(path, opts) {
  if (SYNC) return api_sync(path, opts);
  const r = await fetch(path, opts || {});
  const text = await r.text();
  let data = text;
  try { data = text ? JSON.parse(text) : null; } catch (_) {}
  if (!r.ok) throw new Error((data && (data.error || data.message)) || text || ('HTTP ' + r.status));
  return data;
}

async function send(path, method, body) {
  return api(path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
}

let toastTimer = null;
function toast(msg, bad) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg;
  t.className = 'toast show ' + (bad ? 'bad' : 'ok');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast ' + (bad ? 'bad' : 'ok'); }, 2800);
}

function copyText(text, label) {
  const done = () => toast((label || 'Copied') + ' to clipboard');
  const fail = () => toast('Could not copy', true);
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(fail);
      return;
    }
  } catch (_) {}
  fail();
}

function fmtBytes(n) {
  n = Number(n || 0);
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(2) + ' MB';
}

function shortTime(ms) {
  if (!ms) return '—';
  const d = new Date(Number(ms));
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function statusClass(s) {
  s = Number(s || 0);
  if (!s) return 'none';
  if (s >= 500) return 'server';
  if (s >= 400) return 'client';
  if (s >= 300) return 'redir';
  if (s >= 200) return 'good';
  return 'none';
}

function prettyBody(text) {
  if (!text) return '';
  const t = String(text);
  const trimmed = t.trim();
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try { return JSON.stringify(JSON.parse(trimmed), null, 2); } catch (_) {}
  }
  return t;
}

function badge(text, cls) {
  return el('span', { class: 'badge ' + (cls || ''), text });
}

function tagPill(tag) {
  if (!tag) return null;
  return el('span', { class: 'tag-pill', title: 'Agent/tool tag from proxy Basic auth username: ' + tag, text: tag });
}

function protoBadge(f) {
  const p = (f.protocol || 'http/1.1').toLowerCase();
  const cls = p === 'h2' ? 'h2' : p === 'h3' ? 'h3' : '';
  const label = p === 'h2' ? 'H2' : p === 'h3' ? 'H3' : 'H1';
  return badge(label, cls);
}

function flowTarget(f) {
  return (f.tls ? 'https://' : 'http://') + f.host + (f.port && ((f.tls && f.port !== 443) || (!f.tls && f.port !== 80)) ? ':' + f.port : '') + f.path;
}

function flowRow(f) {
  const selected = f.id === S.selectedId;
  return el('tr', { class: 'flow' + (selected ? ' sel' : ''), on: { click: () => selectFlow(f.id) } },
    el('td', { class: 'mono faint' }, '#' + f.id),
    el('td', {}, el('span', { class: 'm ' + f.method, text: f.method })),
    el('td', {}, el('span', { class: 's ' + statusClass(f.status), text: f.status || '—' })),
    el('td', { class: 'path-cell', title: flowTarget(f) },
      el('span', { class: 'host' }, f.host),
      el('span', { class: 'path' }, f.path)),
    el('td', {}, tagPill(f.tag) || el('span', { class: 'faint' }, '—')),
    el('td', {}, protoBadge(f),
      f.kind && f.kind !== 'http' ? badge(f.kind, f.kind === 'ws' ? 'ws' : 'kind') : null,
      f.mcp ? badge('MCP' + (f.mcp_tool ? ' · ' + f.mcp_tool : ''), 'mcp') : null),
    el('td', { class: 'mono muted' }, fmtBytes(f.resp_body_len)),
    el('td', { class: 'mono muted' }, (f.duration_ms || 0) + ' ms'),
    el('td', { class: 'mono faint', title: new Date(Number(f.started_ms || 0)).toISOString() }, shortTime(f.started_ms)),
  );
}

function kv(label, value) {
  return el('div', { class: 'kv' }, el('span', { class: 'k' }, label), el('span', { class: 'v' }, value === null || value === undefined || value === '' ? '—' : String(value)));
}

function metaItem(k, v, cls, wide) {
  return el('div', { class: 'kv-item' + (wide ? ' wide' : '') },
    el('span', { class: 'k' }, k),
    el('span', { class: 'v' + (cls ? ' ' + cls : '') }, v === null || v === undefined || v === '' ? '—' : String(v)));
}

function codeSection(label, meta, text, cls, copyLabel) {
  return el('div', {},
    el('div', { class: 'code-head' },
      el('span', { class: 'label' }, label),
      el('span', { class: 'row nowrap' },
        meta ? el('span', { class: 'meta' }, meta) : null,
        text ? el('button', { class: 'btn ghost sm', on: { click: () => copyText(text, copyLabel || label) } }, 'Copy') : null)),
    el('pre', { class: cls || '', text: text || '(empty)' }));
}

function renderDetail(container) {
  if (!container) return;
  container.replaceChildren();
  const f = S.flow;
  if (!f) {
    container.append(el('div', { class: 'panel empty' },
      el('strong', {}, 'Select a flow to inspect'),
      el('span', {}, 'Request and response headers, bodies, timing, protocol, and agent tags appear here.'),
      el('span', { class: 'kbd-hint faint' }, 'Tip: tag agent traffic by using http://agent:pass@proxy')));
    return;
  }
  const sendRepeater = () => {
    S.repeater = { id: f.id, method: f.method, path: f.path, headers: f.req_headers || '', body: f.req_body || '', result: null };
    setTab('repeater');
  };
  const replay = async () => {
    try {
      const out = await send('/api/flows/' + f.id + '/replay', 'POST', {});
      toast('Replayed as flow #' + out.id);
      await refreshAll();
      selectFlow(out.id);
    } catch (e) { toast('Replay failed: ' + e.message, true); }
  };
  const kindBits = [f.kind || 'http'];
  if (f.mcp) kindBits.push('MCP ' + (f.mcp_method || '') + (f.mcp_tool ? ' / ' + f.mcp_tool : ''));
  if (f.alpn) kindBits.push('ALPN ' + f.alpn);
  const meta = el('div', { class: 'kv-grid' },
    metaItem('Method', f.method),
    metaItem('Status', f.status ? String(f.status) : '—', f.status && f.status >= 400 ? 'bad' : f.status ? 'ok' : ''),
    metaItem('URL', flowTarget(f), '', true),
    metaItem('Duration', (f.duration_ms || 0) + ' ms'),
    metaItem('Protocol', (f.protocol || 'http/1.1') + (f.tls ? ' · TLS' : '')),
    metaItem('Kind', kindBits.join(' · ')),
    metaItem('Sizes', fmtBytes(f.req_body_len) + ' req · ' + fmtBytes(f.resp_body_len) + ' resp'),
    metaItem('Agent tag', f.tag || '—', f.tag ? 'ok' : ''),
    metaItem('Source', (f.source || 'proxy') + (f.parent_id ? ' → #' + f.parent_id : '')),
    f.matched_rule ? metaItem('Matched rule', f.matched_rule, 'ok') : null,
    f.error ? metaItem('Error', f.error, 'bad', true) : null,
  );
  const tabBtn = (id, label, count) => el('button', { class: 'tab' + (S.detailTab === id ? ' active' : ''), on: { click: () => { S.detailTab = id; renderDetail(container); } } },
    label, count !== undefined ? el('span', { class: 'pill' }, String(count)) : null);
  let content;
  if (S.detailTab === 'req') {
    content = el('div', { class: 'detail-body' },
      codeSection('Request headers', (f.request_line || ''), (f.request_line || '') + '\n' + (f.req_headers || ''), 'headers-pre', 'Request headers'),
      f.req_body ? codeSection('Request body' + (f.req_truncated ? ' · truncated capture' : ''), fmtBytes(f.req_body_len), prettyBody(f.req_body), 'body-pre', 'Request body') : null,
    );
  } else {
    content = el('div', { class: 'detail-body' },
      codeSection('Response headers', f.status ? 'Status ' + f.status : '', (f.status ? 'Status: ' + f.status + '\n' : '') + (f.resp_headers || ''), 'headers-pre', 'Response headers'),
      f.resp_body ? codeSection('Response body' + (f.resp_truncated ? ' · truncated capture' : ''), fmtBytes(f.resp_body_len), prettyBody(f.resp_body), 'body-pre', 'Response body') : null,
    );
  }
  container.append(el('div', { class: 'panel detail' },
    el('div', { class: 'detail-head' },
      el('div', { class: 'detail-title' },
        el('div', { class: 'url-line' },
          el('span', { class: 'm ' + f.method, text: f.method }),
          el('span', { class: 's ' + statusClass(f.status), text: f.status || '—' }),
          el('strong', { title: flowTarget(f) }, f.host + f.path)),
        el('div', { class: 'row' },
          el('span', { class: 'mono faint', style: { fontSize: '10.5px' } }, 'flow #' + f.id + ' · ' + shortTime(f.started_ms)),
          tagPill(f.tag),
          f.mcp ? badge('MCP' + (f.mcp_tool ? ' · ' + f.mcp_tool : ''), 'mcp') : null)),
      el('div', { class: 'row nowrap' },
        el('button', { class: 'btn sm', on: { click: sendRepeater } }, 'Send to Repeater'),
        el('button', { class: 'btn primary sm', on: { click: replay } }, 'Replay'))),
    el('div', { class: 'detail-meta' }, meta),
    el('div', { class: 'tabs' },
      tabBtn('req', 'Request', 0),
      tabBtn('resp', 'Response', 0)),
    content,
  ));
}

async function selectFlow(id) {
  S.selectedId = id;
  try {
    S.flow = await api('/api/flows/' + id);
  } catch (e) { toast('Could not load flow: ' + e.message, true); return; }
  if (S.tab !== 'history') setTab('history');
  else { render(); }
}

function allTags() {
  const tags = (S.status && Array.isArray(S.status.tags)) ? S.status.tags.slice() : [];
  const seen = new Set(tags.map(t => (t.tag || '').toLowerCase()));
  const list = (S.flows && S.flows.flows) || [];
  for (const f of list) {
    if (f.tag && !seen.has(f.tag.toLowerCase())) {
      seen.add(f.tag.toLowerCase());
      tags.push({ tag: f.tag, flows: 1 });
    }
  }
  return tags.filter(t => t && t.tag);
}

function setTagFilter(tag) {
  S.filters.tag = tag || '';
  if (S.tab !== 'history') setTab('history');
  else { loadFlows().then(renderHistoryView); renderAgents(); renderTagStrip(); }
}

function renderTagStrip() {
  const host = document.getElementById('tag-strip');
  if (!host) return;
  const tags = allTags();
  host.replaceChildren(
    el('span', { class: 'tag-strip-label' }, 'Agents'),
    el('button', { class: 'tag-chip' + (!S.filters.tag ? ' active' : ''), on: { click: () => setTagFilter('') } }, 'All traffic'),
    ...tags.map(t => el('button', {
      class: 'tag-chip' + (S.filters.tag.toLowerCase() === t.tag.toLowerCase() ? ' active' : ''),
      title: 'Filter traffic tagged from proxy username ' + t.tag,
      on: { click: () => setTagFilter(t.tag) },
    }, t.tag, el('span', { class: 'tag-count' }, String(t.flows)))),
  );
  host.style.display = 'flex';
}

function renderAgents() {
  const host = document.getElementById('agent-list');
  if (!host) return;
  const tags = allTags();
  host.replaceChildren();
  if (tags.length === 0) {
    host.append(el('div', { class: 'agent-empty' }, 'Tag AI agents and tools with ', el('span', { class: 'mono accent' }, 'http://name:pass@proxy')));
    return;
  }
  for (const t of tags) {
    const active = S.tab === 'history' && S.filters.tag && S.filters.tag.toLowerCase() === t.tag.toLowerCase();
    host.append(el('button', {
      class: 'agent-item' + (active ? ' active' : ''),
      title: 'Show traffic from ' + t.tag,
      on: { click: () => setTagFilter(t.tag) },
    },
      el('span', { class: 'agent-dot' }),
      el('span', { class: 'agent-name' }, t.tag),
      el('span', { class: 'agent-count' }, String(t.flows))));
  }
}

async function renderHistory(view, top) {
  top.replaceChildren(
    el('span', { class: 'chip accent' }, 'PROXY ' + (S.status ? S.status.proxy_addr : '—')),
    el('span', { class: 'chip ' + ((S.status && S.status.clickhouse === 'connected') ? 'ok' : '') }, 'CH ' + (S.status ? S.status.clickhouse : '—')),
    el('span', { class: 'chip' }, (S.status ? S.status.flows : 0) + ' FLOWS'),
    el('button', { class: 'btn sm', on: { click: () => refreshAll() } }, 'Refresh'),
  );
  view.replaceChildren();
  const filters = el('div', { class: 'toolbar' },
    el('div', { class: 'filters' },
      el('input', { placeholder: 'Search host, path, agent tag, MCP tool…', value: S.filters.query, on: { input: (e) => { S.filters.query = e.target.value; debouncedReload(); } } }),
      el('select', { title: 'Method', on: { change: (e) => { S.filters.method = e.target.value; loadFlows().then(renderHistoryView); } } },
        ...['', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'CONNECT', 'OPTIONS', 'HEAD'].map(m => el('option', { value: m, selected: S.filters.method === m ? '' : null }, m || 'Any method'))),
      el('select', { id: 'tag-filter', title: 'Agent / tool tag', on: { change: (e) => setTagFilter(e.target.value) } },
        el('option', { value: '' }, 'Any agent')),
      el('input', { placeholder: 'Filter host…', value: S.filters.host, on: { input: (e) => { S.filters.host = e.target.value; debouncedReload(); } } }),
      el('input', { type: 'number', min: 1, max: 500, value: S.filters.limit, title: 'Result limit', on: { change: (e) => { S.filters.limit = Math.max(1, Math.min(500, Number(e.target.value) || 100)); debouncedReload(); } } }),
      el('button', { class: 'btn sm', on: { click: () => { S.filters = { query: '', method: '', host: '', tag: '', limit: 100 }; render(); } } }, 'Reset')),
    el('div', { id: 'tag-strip', class: 'tag-strip' }),
    el('div', { class: 'toolbar-actions' },
      el('span', { class: 'spacer' }),
      el('button', { class: 'btn sm', on: { click: () => { window.location = '/api/export/har'; } } }, 'Export HAR'),
      el('button', { class: 'btn danger sm', on: { click: async () => {
        if (!confirm('Clear all captured flows? This also truncates flows.jsonl.')) return;
        try { await send('/api/flows', 'DELETE'); S.selectedId = 0; S.flow = null; await refreshAll(); toast('History cleared'); }
        catch (e) { toast(e.message, true); }
      } } }, 'Clear history')),
  );
  const layout = el('div', { class: 'history' },
    el('div', { class: 'panel list-pane' }, el('div', { id: 'flow-table' })),
    el('div', { id: 'flow-detail', class: 'detail-pane' }),
  );
  view.append(filters, layout);
  renderTagStrip();
  renderDetail(document.getElementById('flow-detail'));
  renderHistoryView();
  renderTagFilterOptions();
}

function renderTagFilterOptions() {
  const sel = document.getElementById('tag-filter');
  if (!sel) return;
  const tags = allTags();
  sel.replaceChildren(el('option', { value: '' }, 'Any agent'),
    ...tags.map(t => el('option', { value: t.tag, selected: S.filters.tag.toLowerCase() === t.tag.toLowerCase() ? '' : null }, t.tag + ' (' + t.flows + ')')));
}

let debounceTimer = null;
function debouncedReload() {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => { loadFlows().then(renderHistoryView); }, 160);
}

async function loadFlows() {
  const q = new URLSearchParams();
  if (S.filters.query) q.set('q', S.filters.query);
  if (S.filters.method) q.set('method', S.filters.method);
  if (S.filters.host) q.set('host', S.filters.host);
  if (S.filters.tag) q.set('tag', S.filters.tag);
  q.set('limit', String(S.filters.limit));
  try { S.flows = await api('/api/flows?' + q.toString()); }
  catch (e) { S.flows = { flows: [], total: 0, error: e.message }; }
}

function renderHistoryView() {
  const host = document.getElementById('flow-table');
  if (!host) return;
  host.replaceChildren();
  const data = S.flows || { flows: [], total: 0 };
  if (!data.flows || data.flows.length === 0) {
    const proxy = S.status ? S.status.proxy_addr : '127.0.0.1:8080';
    host.append(el('div', { class: 'empty' },
      el('strong', {}, S.filters.tag ? 'No traffic from ' + S.filters.tag : 'No captured flows yet'),
      el('span', {}, 'Point an agent or client at the proxy and send a request.'),
      el('span', { class: 'mono faint' }, 'export https_proxy=http://127.0.0.1:' + (proxy.split(':').pop() || '8080')),
      el('span', { class: 'hint' }, 'Tag AI agents by using username:password@proxy — the username becomes the flow tag.')));
    renderTagStrip();
    return;
  }
  const table = el('table', {},
    el('thead', {}, el('tr', {}, ...['#', 'Method', 'Status', 'Host / Path', 'Agent', 'Type', 'Size', 'Time', 'When'].map(h => el('th', {}, h)))),
    el('tbody', {}, ...data.flows.map(flowRow)),
  );
  host.append(table);
  renderTagStrip();
  const sel = document.getElementById('tag-filter');
  if (sel) renderTagFilterOptions();
}

async function renderIntercept(view, top) {
  top.replaceChildren(el('span', { class: 'chip accent' }, 'INTERCEPT QUEUE'));
  const data = await api('/api/intercept').catch(e => ({ enabled: false, items: [], error: e.message }));
  S.intercept = data;
  const items = data.items || [];
  if (!S.interceptSel || !items.some(it => it.id === S.interceptSel)) {
    S.interceptSel = items.length ? items[0].id : 0;
  }
  const toggle = async (field, val) => {
    const body = { enabled: S.intercept.enabled, pause_requests: S.intercept.pause_requests, pause_responses: S.intercept.pause_responses, pause_ws_client: S.intercept.pause_ws_client, pause_ws_server: S.intercept.pause_ws_server };
    body[field] = val;
    body.enabled = body.pause_requests || body.pause_responses || body.pause_ws_client || body.pause_ws_server;
    try { await send('/api/intercept/toggle', 'POST', body); S.intercept = await api('/api/intercept'); render(); } catch (e) { toast(e.message, true); }
  };
  const controls = el('div', { class: 'toolbar', style: { marginBottom: '12px' } },
    el('div', { class: 'row' },
      el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: data.pause_requests ? '' : null, on: { change: (e) => toggle('pause_requests', e.target.checked) } }), 'Pause requests'),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: data.pause_responses ? '' : null, on: { change: (e) => toggle('pause_responses', e.target.checked) } }), 'Pause responses'),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: data.pause_ws_client ? '' : null, on: { change: (e) => toggle('pause_ws_client', e.target.checked) } }), 'Pause WS client frames'),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: data.pause_ws_server ? '' : null, on: { change: (e) => toggle('pause_ws_server', e.target.checked) } }), 'Pause WS server frames'),
      el('span', { class: 'chip' + (items.length ? ' accent' : '') }, items.length + ' pending')),
    el('p', { class: 'sub' }, 'Paused requests, responses, or WebSocket frames wait for Forward, Edit & Forward, or Drop. Turning off a pause flag resumes matching traffic automatically.'));
  view.replaceChildren(controls);
  if (items.length === 0) {
    view.append(el('div', { class: 'panel empty' },
      el('strong', {}, 'Intercept queue is clear'),
      el('span', {}, 'Enable request, response, or WebSocket interception above to hold matching traffic in flight.')));
    return;
  }
  const queue = el('div', { class: 'panel queue-list' });
  let detailHost = null;
  const renderSelected = () => {
    if (!detailHost) return;
    detailHost.replaceChildren();
    const it = items.find(x => x.id === S.interceptSel);
    if (!it) {
      detailHost.append(el('div', { class: 'empty' }, el('strong', {}, 'Select a paused item'), el('span', {}, 'Choose an item from the queue to inspect or edit it.')));
      return;
    }
    const hdr = el('textarea', { rows: 7 }, it.headers || '');
    const body = el('textarea', { rows: 8 }, it.body || '');
    const isWs = (it.phase || '').startsWith('ws-');
    const b64 = isWs ? el('textarea', { rows: 4, class: 'mono' }, it.body_b64 || '') : null;
    const resolve = async (action, overrideBody) => {
      try {
        await send('/api/intercept/' + it.id + '/resolve', 'POST', { action, headers: hdr.value, body: overrideBody === undefined ? body.value : overrideBody });
        toast(action === 'drop' ? 'Dropped #' + it.id : (action === 'edit' ? 'Edited & forwarded #' : 'Forwarded #') + it.id);
        S.interceptSel = 0;
        render();
      } catch (e) { toast(e.message, true); }
    };
    detailHost.append(
      el('div', { class: 'detail-head' },
        el('div', { class: 'detail-title' },
          el('div', { class: 'url-line' },
            el('span', { class: 'm ' + it.method, text: it.method }),
            it.status ? el('span', { class: 's ' + statusClass(it.status), text: it.status }) : null,
            el('strong', {}, it.host + it.path)),
          el('div', { class: 'row' },
            badge(it.phase, 'kind'),
            el('span', { class: 'mono faint', style: { fontSize: '10.5px' } }, 'queued item #' + it.id),
            it.tag ? tagPill(it.tag) : null)),
        el('div', { class: 'row nowrap' },
          el('button', { class: 'btn primary sm', on: { click: () => resolve('forward') } }, 'Forward'),
          el('button', { class: 'btn teal sm', on: { click: () => resolve('edit') } }, 'Edit & Forward'),
          isWs ? el('button', { class: 'btn sm', on: { click: () => resolve('edit_b64', b64.value) } }, 'Edit base64') : null,
          el('button', { class: 'btn danger sm', on: { click: () => resolve('drop') } }, 'Drop'))),
      el('div', { class: 'editor-body' },
        el('div', { class: 'ws-grid' },
          el('div', { class: 'stack' }, el('label', {}, isWs ? 'Frame metadata / headers' : 'Headers', hdr)),
          el('div', { class: 'stack' }, el('label', {}, 'Body', body))),
        isWs ? el('div', { class: 'stack' }, el('label', {}, 'Binary-safe base64 payload (used by Edit base64)', b64)) : null,
        el('div', { class: 'callout' }, 'Forward leaves the captured message untouched. Edit & Forward applies your edits; use \\n for newlines in headers.'),
      ));
  };
  for (const it of items) {
    queue.append(el('button', {
      class: 'queue-item' + (it.id === S.interceptSel ? ' active' : ''),
      on: { click: () => { S.interceptSel = it.id; renderIntercept(view, top); } },
    },
      el('div', { class: 'line1' },
        el('span', { class: 'm ' + it.method, text: it.method }),
        it.status ? el('span', { class: 's ' + statusClass(it.status), text: it.status }) : null,
        badge(it.phase, 'kind'),
        it.tag ? tagPill(it.tag) : null),
      el('div', { class: 'line2' }, it.host + it.path),
      el('div', { class: 'line3' }, '#' + it.id + ' · ' + shortTime(it.created_ms))));
  }
  detailHost = el('div', { class: 'panel editor-panel' });
  const layout = el('div', { class: 'intercept-layout' }, queue, detailHost);
  view.append(layout);
  renderSelected();
}

async function renderRepeater(view, top) {
  top.replaceChildren(el('span', { class: 'chip accent' }, 'REPEATER'));
  const r = S.repeater;
  const loadFlow = async () => {
    if (!r.id) return toast('Enter a flow id', true);
    try {
      const f = await api('/api/flows/' + r.id);
      S.repeater = { id: f.id, method: f.method, path: f.path, headers: f.req_headers || '', body: f.req_body || '', result: null };
      render();
    } catch (e) { toast(e.message, true); }
  };
  const doSend = async () => {
    try {
      const out = await send('/api/replay', 'POST', { id: r.id, method: r.method, path: r.path, body: r.body, headers: r.headers });
      S.repeater.result = out;
      toast('Replay complete · status ' + out.status);
      await refreshAll();
      render();
    } catch (e) { toast('Replay failed: ' + e.message, true); }
  };
  const requestPanel = el('div', { class: 'panel' },
    el('div', { class: 'repeater-bar' },
      el('label', {}, 'Method', el('input', { value: r.method, on: { input: (e) => { r.method = e.target.value; } } })),
      el('label', {}, 'Path', el('input', { value: r.path, on: { input: (e) => { r.path = e.target.value; } } })),
      el('label', {}, 'Flow id', el('input', { type: 'number', value: r.id || '', on: { input: (e) => { r.id = Number(e.target.value) || 0; } } })),
      el('div', { class: 'row nowrap' },
        el('button', { class: 'btn sm', on: { click: loadFlow } }, 'Load'),
        el('button', { class: 'btn primary', on: { click: doSend } }, 'Send'))),
    el('div', { class: 'repeater-editor' },
      el('label', {}, 'Headers', el('textarea', { rows: 12, on: { input: (e) => { r.headers = e.target.value; } } }, r.headers)),
      el('label', {}, 'Body', el('textarea', { rows: 12, on: { input: (e) => { r.body = e.target.value; } } }, r.body))));
  const responsePanel = el('div', { class: 'panel response-panel' });
  if (!r.result) {
    responsePanel.append(el('div', { class: 'empty' },
      el('strong', {}, 'No response yet'),
      el('span', {}, 'Load a captured flow or enter a flow id, adjust the request, then press Send.')));
  } else {
    const f = r.result;
    responsePanel.append(
      el('div', { class: 'detail-head' },
        el('div', { class: 'detail-title' },
          el('div', { class: 'url-line' },
            el('span', { class: 'm ' + f.method, text: f.method }),
            el('span', { class: 's ' + statusClass(f.status), text: f.status || '—' }),
            el('strong', {}, f.host + f.path)),
          el('div', { class: 'row' },
            el('span', { class: 'mono faint', style: { fontSize: '10.5px' } }, 'replay flow #' + f.id + ' · ' + (f.duration_ms || 0) + ' ms'),
            tagPill(f.tag))),
        el('button', { class: 'btn sm', on: { click: () => selectFlow(f.id) } }, 'Open in History')),
      el('div', { class: 'response-body' },
        codeSection('Response headers', '', f.resp_headers || '', 'headers-pre', 'Response headers'),
        codeSection('Response body', fmtBytes(f.resp_body_len), prettyBody(f.resp_body), 'body-pre', 'Response body'),
        f.error ? el('div', { class: 'callout accent' }, f.error) : null));
  }
  view.replaceChildren(el('div', { class: 'repeater-layout' }, requestPanel, responsePanel));
}

async function renderRules(view, top) {
  top.replaceChildren(el('span', { class: 'chip accent' }, 'REWRITE RULES'));
  S.rules = await api('/api/rules').catch(() => ({ rules: [] }));
  let editingId = 0;
  let editingEnabled = true;
  const g = (id) => (document.getElementById(id)?.value || '');
  const formTitle = el('h2', {}, 'New rule');
  const saveBtn = el('button', { class: 'btn primary', on: { click: () => saveRule() } }, 'Create rule');
  const cancelBtn = el('button', { class: 'btn', on: { click: () => resetForm() } }, 'Reset');
  const form = el('div', { class: 'panel form-panel' });
  const saveRule = async () => {
    const body = {
      name: g('r-name'), phase: g('r-phase'), action: g('r-action'), match_host: g('r-host'), match_method: g('r-method'), match_path: g('r-path'), match_tag: g('r-tag'),
      header_name: g('r-hname'), header_value: g('r-hval'), find: g('r-find'), replace: g('r-replace'), status: Number(g('r-status')) || 0,
      enabled: editingId > 0 ? editingEnabled : true,
    };
    try {
      if (editingId > 0) { await send('/api/rules/' + editingId, 'PUT', body); toast('Rule updated'); }
      else { await send('/api/rules', 'POST', body); toast('Rule created'); }
      editingId = 0;
      render();
    } catch (e) { toast(e.message, true); }
  };
  const resetForm = () => {
    editingId = 0; editingEnabled = true;
    for (const id of ['r-name', 'r-status', 'r-host', 'r-method', 'r-path', 'r-tag', 'r-hname', 'r-hval', 'r-find', 'r-replace']) {
      const input = document.getElementById(id); if (input) input.value = '';
    }
    const ph = document.getElementById('r-phase'); if (ph) ph.value = 'request';
    const ac = document.getElementById('r-action'); if (ac) ac.value = 'block';
    formTitle.textContent = 'New rule'; saveBtn.textContent = 'Create rule';
  };
  const editRule = (r) => {
    editingId = r.id; editingEnabled = r.enabled !== false;
    const set = (id, v) => { const input = document.getElementById(id); if (input) input.value = v ?? ''; };
    set('r-name', r.name); set('r-phase', r.phase || 'request'); set('r-action', r.action || 'block'); set('r-status', r.status || '');
    set('r-host', r.match_host); set('r-method', r.match_method); set('r-path', r.match_path); set('r-tag', r.match_tag);
    set('r-hname', r.header_name); set('r-hval', r.header_value); set('r-find', r.find); set('r-replace', r.replace);
    formTitle.textContent = 'Edit rule #' + r.id; saveBtn.textContent = 'Save rule';
    form.scrollIntoView({ block: 'nearest' });
  };
  form.append(
    el('div', { class: 'section-title' }, formTitle, el('span', { class: 'hint' }, 'blank match = all traffic')),
    el('div', { class: 'form-grid' },
      el('label', {}, 'Name', el('input', { id: 'r-name', placeholder: 'block analytics' })),
      el('label', {}, 'Phase', el('select', { id: 'r-phase' }, el('option', { value: 'request' }, 'request'), el('option', { value: 'response' }, 'response'))),
      el('label', {}, 'Action', el('select', { id: 'r-action' }, ...['block', 'set_header', 'remove_header', 'replace_body', 'find_replace_body', 'set_status'].map(a => el('option', { value: a }, a)))),
      el('label', {}, 'Status (block / set_status)', el('input', { id: 'r-status', type: 'number', placeholder: '403' })),
      el('label', {}, 'Match host contains', el('input', { id: 'r-host', placeholder: 'example.test' })),
      el('label', {}, 'Match method', el('input', { id: 'r-method', placeholder: 'GET' })),
      el('label', { style: { gridColumn: '1 / -1' } }, 'Match path contains', el('input', { id: 'r-path', placeholder: '/api/' })),
      el('label', {}, 'Match agent tag contains', el('input', { id: 'r-tag', placeholder: 'claude-code' })),
      el('label', {}, 'Header name', el('input', { id: 'r-hname', placeholder: 'X-Proxy' })),
      el('label', {}, 'Header value', el('input', { id: 'r-hval', placeholder: 'bloodprxy' })),
      el('label', {}, 'Find', el('input', { id: 'r-find', placeholder: 'old' })),
      el('label', {}, 'Replace', el('input', { id: 'r-replace', placeholder: 'new' })),
    ),
    el('div', { class: 'row', style: { marginTop: '4px' } }, saveBtn, cancelBtn),
  );
  const rules = (S.rules && S.rules.rules) || [];
  const list = el('div', { class: 'panel rules-panel' });
  if (rules.length === 0) {
    list.append(el('div', { class: 'empty' }, el('strong', {}, 'No rules yet'), el('span', {}, 'Create a rule to block traffic, rewrite headers, or replace bodies.')));
  }
  for (const r of rules) {
    const toggle = async () => {
      const body = {
        name: r.name, phase: r.phase, action: r.action, match_host: r.match_host || '', match_method: r.match_method || '', match_path: r.match_path || '', match_tag: r.match_tag || '',
        header_name: r.header_name || '', header_value: r.header_value || '', find: r.find || '', replace: r.replace || '', status: r.status || 0, enabled: r.enabled === false,
      };
      try { await send('/api/rules/' + r.id, 'PUT', body); toast(r.enabled === false ? 'Rule enabled' : 'Rule disabled'); render(); } catch (e) { toast(e.message, true); }
    };
    list.append(el('div', { class: 'rule-item' },
      el('div', { class: 'rule-top' },
        badge(r.phase, r.phase === 'response' ? 'ws' : 'kind'),
        el('span', { class: 'rule-name' }, r.name || ('rule #' + r.id)),
        el('span', { class: 'chip ' + (r.enabled === false ? '' : 'ok') }, r.enabled === false ? 'disabled' : 'enabled')),
      el('div', { class: 'rule-match' }, [r.match_host, r.match_method, r.match_path, r.match_tag ? 'tag~' + r.match_tag : ''].filter(Boolean).join(' · ') || 'all traffic'),
      el('div', { class: 'rule-detail' },
        el('span', { class: 'accent' }, r.action), ' · ',
        r.action === 'set_header' ? r.header_name + ': ' + r.header_value : r.action === 'remove_header' ? 'remove ' + r.header_name : r.action === 'block' ? 'status ' + (r.status || 403) : r.action === 'set_status' ? 'status ' + r.status : (r.find ? r.find + ' → ' + r.replace : JSON.stringify(r.replace).slice(0, 120))),
      el('div', { class: 'rule-actions' },
        el('button', { class: 'btn sm', on: { click: () => editRule(r) } }, 'Edit'),
        el('button', { class: 'btn sm', on: { click: toggle } }, r.enabled === false ? 'Enable' : 'Disable'),
        el('button', { class: 'btn danger sm', on: { click: async () => { try { await send('/api/rules/' + r.id, 'DELETE'); toast('Rule deleted'); render(); } catch (e) { toast(e.message, true); } } } }, 'Delete'))));
  }
  view.replaceChildren(el('div', { class: 'rules-layout' }, list, form));
}

async function renderScope(view, top) {
  top.replaceChildren(el('span', { class: 'chip accent' }, 'SCOPE & PASSTHROUGH'));
  S.scope = await api('/api/scope').catch(() => ({ scope: [], tls_passthrough: [] }));
  const sc = el('textarea', { rows: 11, placeholder: 'example.test\napi.internal' }, (S.scope.scope || []).join('\n'));
  const tp = el('textarea', { rows: 11, placeholder: 'pinned.example.test' }, (S.scope.tls_passthrough || []).join('\n'));
  const save = async () => {
    const lines = (v) => v.split('\n').map(x => x.trim()).filter(Boolean);
    try { await send('/api/scope', 'POST', { scope: lines(sc.value), tls_passthrough: lines(tp.value) }); toast('Scope saved'); render(); } catch (e) { toast(e.message, true); }
  };
  view.replaceChildren(
    el('div', { class: 'toolbar' },
      el('div', { class: 'row' }, el('button', { class: 'btn primary', on: { click: save } }, 'Save scope'),
        el('span', { class: 'hint' }, 'Changes are persisted to state.json by the server.')),
      el('p', { class: 'sub' }, 'TLS passthrough forwards CONNECT bytes without decrypting, avoiding certificate-pinning failures at the cost of no request capture.')),
    el('div', { class: 'grid2' },
      el('div', { class: 'panel pad stack' },
        el('h2', {}, 'Capture scope'),
        el('p', { class: 'hint' }, 'Host patterns to capture, one per line. Empty captures all hosts. Leading *. wildcards match subdomains.'),
        sc),
      el('div', { class: 'panel pad stack' },
        el('h2', {}, 'TLS passthrough'),
        el('p', { class: 'hint' }, 'Hosts or suffixes left as opaque CONNECT tunnels (no TLS MITM). One per line.'),
        tp)),
  );
}

async function renderMcp(view, top) {
  top.replaceChildren(el('span', { class: 'chip teal' }, 'MCP'));
  if (!S.mcpTools) {
    try {
      const res = await send('/mcp', 'POST', { jsonrpc: '2.0', id: 1, method: 'tools/list' });
      S.mcpTools = (res.result && res.result.tools) || [];
    } catch (_) { S.mcpTools = []; }
  }
  S.mcpFlows = await api('/api/mcp/flows').catch(() => ({ mcp_flows: [], total: 0 }));
  const endpoint = 'http://' + (S.status ? S.status.admin_addr : '127.0.0.1:8081') + '/mcp';
  const tools = el('div', { class: 'panel pad', style: { marginBottom: '12px' } },
    el('div', { class: 'section-title' }, el('h2', {}, 'MCP server'), el('span', { class: 'chip teal' }, (S.mcpTools || []).length + ' tools')),
    el('p', { class: 'sub' }, 'Stateless MCP 2026-07-28 with initialization compatibility. Streamable HTTP endpoint:'),
    el('div', { class: 'mcp-endpoint' }, endpoint + '\n\n# stdio transport\nbloodprxy mcp-stdio'),
    el('div', { class: 'tool-grid' }, ...(S.mcpTools || []).map(t => el('span', { class: 'tool-chip', title: t.description || '', text: t.name }))),
  );
  const flows = el('div', { class: 'panel' },
    el('div', { class: 'pad', style: { borderBottom: '1px solid var(--line-soft)' } },
      el('div', { class: 'section-title', style: { marginBottom: '0' } }, el('h2', {}, 'Captured MCP calls'), el('span', { class: 'chip' }, ((S.mcpFlows && S.mcpFlows.total) || 0) + ' total'))),
  );
  const list = (S.mcpFlows && S.mcpFlows.mcp_flows) || [];
  if (list.length === 0) {
    flows.append(el('div', { class: 'empty' }, el('strong', {}, 'No MCP traffic captured yet'), el('span', {}, 'Send MCP Streamable HTTP or stdio-over-network traffic through the proxy to see tool calls here.')));
  } else {
    const rows = list.map((f) => {
      const status = el('span', { class: 's ' + statusClass(f.status), text: f.status || '—' });
      return el('tr', { class: 'flow', on: { click: () => selectFlow(f.id) } },
        el('td', { class: 'mono faint' }, '#' + f.id),
        el('td', {}, el('span', { class: 'm ' + f.method, text: f.method })),
        el('td', {}, status),
        el('td', { class: 'path-cell' }, el('span', { class: 'host' }, f.host), el('span', { class: 'path' }, f.path)),
        el('td', {}, tagPill(f.tag) || el('span', { class: 'faint' }, '—')),
        el('td', { class: 'mono' }, f.mcp_method || '—'),
        el('td', { class: 'mono' }, f.mcp_tool || '—'),
        el('td', { class: 'mono faint' }, shortTime(f.started_ms)));
    });
    const head = el('thead', {}, el('tr', {}, ...['#', 'Method', 'Status', 'Target', 'Agent', 'MCP method', 'MCP tool', 'When'].map((h) => el('th', {}, h))));
    const table = el('table', {}, head, el('tbody', {}, ...rows));
    flows.append(el('div', { class: 'table-wrap', style: { maxHeight: 'none' } }, table));
  }
  view.replaceChildren(tools, flows);
}

async function renderSettings(view, top) {
  top.replaceChildren(el('span', { class: 'chip accent' }, 'SETTINGS'));
  const s = S.status || {};
  const proxy = s.proxy_addr || '127.0.0.1:8080';
  const port = proxy.split(':').pop() || '8080';
  const stats = el('div', { class: 'stat-grid' },
    el('div', { class: 'stat-card' }, el('span', { class: 'label' }, 'Captured flows'), el('span', { class: 'value' }, String(s.flows || 0))),
    el('div', { class: 'stat-card' }, el('span', { class: 'label' }, 'Pending intercepts'), el('span', { class: 'value accent' }, String(s.pending_intercepts || 0))),
    el('div', { class: 'stat-card' }, el('span', { class: 'label' }, 'ClickHouse rows'), el('span', { class: 'value ok' }, String(s.export_rows || 0))),
    el('div', { class: 'stat-card' }, el('span', { class: 'label' }, 'MCP calls'), el('span', { class: 'value teal' }, String(s.mcp_flows || 0))),
    el('div', { class: 'stat-card' }, el('span', { class: 'label' }, 'Rewrite rules'), el('span', { class: 'value info' }, String(s.rules || 0))),
  );
  const info = el('div', { class: 'panel pad' },
    el('div', { class: 'logo-hero' }, el('img', { src: '/logo.svg', alt: 'bloodprxy logo' }),
      el('div', {}, el('h2', {}, 'bloodprxy'), el('p', { class: 'sub' }, 'Request-catching HTTP(S)/HTTP2/HTTP3 proxy with ClickHouse export, web console, MCP, and a native desktop addon.'))),
    kv('Proxy listener', proxy), kv('Admin / UI / MCP', 'http://' + (s.admin_addr || '127.0.0.1:8081')), kv('CA directory', s.ca_dir),
    kv('Flow log', s.log_path), kv('ClickHouse export', s.clickhouse + (s.export_rows ? ' · ' + s.export_rows + ' rows' : '')), kv('Flows captured', s.flows),
    kv('In-memory history cap', s.max_flows ? s.max_flows + ' flows' : 'unlimited'),
    kv('Proxy auth', s.proxy_auth ? 'enabled (HTTP Basic identity list)' : 'disabled (Basic usernames still tag flows)'), kv('Admin auth', s.admin_auth ? 'enabled (HTTP Basic)' : 'disabled'),
    kv('Upstream proxy', s.upstream_proxy || 'none'));
  const ca = el('div', { class: 'panel pad' },
    el('h2', {}, 'HTTPS interception'),
    el('p', { class: 'sub' }, 'Install the local CA certificate in the client or agent that uses the proxy. Generated certificates are P-256 leaves signed by this CA.'),
    el('pre', { style: { marginTop: '9px' } }, 'curl --proxy http://' + proxy + ' --cacert ' + (s.ca_dir || '.bloodprxy') + '/ca.pem https://example.test/'),
    el('div', { class: 'row', style: { marginTop: '10px' } },
      el('a', { class: 'btn primary', href: '/ca.pem', download: 'bloodprxy-ca.pem' }, 'Download CA certificate'),
      el('a', { class: 'btn', href: '/api/status', target: '_blank' }, 'Raw status JSON')),
    el('div', { class: 'callout accent', style: { marginTop: '10px' } }, 'Warning: Blood TLS is early pre-alpha and unaudited; intercepts TLS 1.3 only.'));
  const agents = el('div', { class: 'panel pad' },
    el('div', { class: 'section-title' }, el('h2', {}, 'Agent & tool tagging'), el('span', { class: 'chip teal' }, 'username = tag')),
    el('p', { class: 'sub' }, 'Give each AI agent or tool its own proxy URL. The Basic-auth username becomes the flow tag shown in History, filters, MCP, and ClickHouse.'),
    el('div', { class: 'mcp-endpoint', style: { marginTop: '9px' } }, 'export https_proxy=http://claude-code:secret@' + proxy + '\nexport https_proxy=http://codex:secret@' + proxy + '\n\n# multiple required identities\nbloodprxy proxy --proxy-auth "claude-code:secret, codex:other"'),
    el('p', { class: 'hint', style: { marginTop: '8px' } }, 'Without --proxy-auth any username/password is accepted and tagged. With --proxy-auth, only listed USER:PASS pairs are accepted and each username tags its traffic. Passwords are never stored on flows.'),
  );
  const env = el('div', { class: 'panel pad' },
    el('h2', {}, 'Environment'),
    el('p', { class: 'sub' }, 'Point clients at the proxy without interrupting localhost:'),
    el('pre', { style: { marginTop: '9px' } }, 'export http_proxy=http://' + proxy + '\nexport https_proxy=http://' + proxy + '\nexport no_proxy=localhost,127.0.0.1'),
    el('div', { class: 'callout', style: { marginTop: '10px' } }, 'ClickHouse export uses BLOODPROXY_CLICKHOUSE_URL=clickhouse://user:pass@host:9000/db. MCP listens on /mcp with stdio bridging via bloodprxy mcp-stdio.'));
  view.replaceChildren(stats, el('div', { class: 'settings-layout' }, el('div', { class: 'stack' }, info, agents), el('div', { class: 'stack' }, ca, env)));
}

async function loadStatus() {
  try {
    S.status = await api('/api/status');
    const count = document.getElementById('intercept-count');
    if (count) count.textContent = String(S.status.pending_intercepts || 0);
    const flowsCount = document.getElementById('count-flows');
    if (flowsCount) flowsCount.textContent = String(S.status.flows || 0);
    const rulesCount = document.getElementById('count-rules');
    if (rulesCount) rulesCount.textContent = String(S.status.rules || 0);
    const mcpCount = document.getElementById('count-mcp');
    if (mcpCount) mcpCount.textContent = String(S.status.mcp_flows || 0);
    const brandSub = document.getElementById('brand-sub');
    if (brandSub && S.status) brandSub.textContent = S.status.proxy_addr;
    const liveLabel = document.getElementById('live-label');
    if (liveLabel) liveLabel.textContent = S.status ? 'live capture · ' + (S.status.pending_intercepts || 0) + ' held' : 'connecting';
    renderAgents();
    if (S.tab === 'history') {
      renderTopForTab(document.getElementById('top-actions'));
      renderTagStrip();
    }
  } catch (_) {
    const dot = document.getElementById('live-dot');
    if (dot) dot.classList.add('off');
  }
}

function renderTopForTab(top) {
  if (!top) return;
  if (S.tab === 'history') {
    top.replaceChildren(
      el('span', { class: 'chip accent' }, 'PROXY ' + (S.status ? S.status.proxy_addr : '—')),
      el('span', { class: 'chip ' + ((S.status && S.status.clickhouse === 'connected') ? 'ok' : '') }, 'CH ' + (S.status ? S.status.clickhouse : '—')),
      el('span', { class: 'chip' }, (S.status ? S.status.flows : 0) + ' FLOWS'),
      el('button', { class: 'btn sm', on: { click: () => refreshAll() } }, 'Refresh'),
    );
  } else if (S.tab === 'intercept') top.replaceChildren(el('span', { class: 'chip accent' }, 'INTERCEPT QUEUE'));
  else if (S.tab === 'repeater') top.replaceChildren(el('span', { class: 'chip accent' }, 'REPEATER'));
  else if (S.tab === 'rules') top.replaceChildren(el('span', { class: 'chip accent' }, 'REWRITE RULES'));
  else if (S.tab === 'scope') top.replaceChildren(el('span', { class: 'chip accent' }, 'SCOPE & PASSTHROUGH'));
  else if (S.tab === 'mcp') top.replaceChildren(el('span', { class: 'chip teal' }, 'MCP'));
  else if (S.tab === 'settings') top.replaceChildren(el('span', { class: 'chip accent' }, 'SETTINGS'));
}

const TAB_META = {
  history: ['HTTP History', 'Inspect captured HTTP(S), HTTP/2, HTTP/3, WebSocket, SSE, and MCP traffic'],
  intercept: ['Intercept', 'Hold, edit, or drop requests, responses, and WebSocket frames in flight'],
  repeater: ['Repeater', 'Edit and resend a captured request'],
  rules: ['Rules', 'Block traffic, add headers, or rewrite request and response bodies'],
  scope: ['Scope', 'Choose what to capture and which hosts skip TLS interception'],
  mcp: ['MCP', 'Expose captured traffic to AI agents over stdio and Streamable HTTP'],
  settings: ['Settings', 'Proxy, CA, agent tagging, logging, and ClickHouse export'],
};

async function renderTab() {
  const view = document.getElementById('view');
  const top = document.getElementById('top-actions');
  const title = document.getElementById('view-title');
  const sub = document.getElementById('view-sub');
  const meta = TAB_META[S.tab] || TAB_META.history;
  title.textContent = meta[0]; sub.textContent = meta[1];
  document.querySelectorAll('#nav button[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === S.tab));
  renderAgents();
  renderTopForTab(top);
  const token = ++S.token;
  try {
    if (S.tab === 'history') {
      await renderHistory(view, top);
      if (token !== S.token) return;
      await loadFlows();
      if (token !== S.token) return;
      renderHistoryView();
      renderTopForTab(top);
      const list = (S.flows && S.flows.flows) || [];
      if (!S.selectedId && list.length > 0) {
        S.selectedId = list[0].id;
        try { S.flow = await api('/api/flows/' + S.selectedId); renderHistoryView(); renderDetail(document.getElementById('flow-detail')); } catch (_) {}
      } else if (S.selectedId && !S.flow) {
        try { S.flow = await api('/api/flows/' + S.selectedId); renderDetail(document.getElementById('flow-detail')); } catch (_) {}
      }
    }
    else if (S.tab === 'intercept') { await renderIntercept(view, top); }
    else if (S.tab === 'repeater') { await renderRepeater(view, top); }
    else if (S.tab === 'rules') { await renderRules(view, top); }
    else if (S.tab === 'scope') { await renderScope(view, top); }
    else if (S.tab === 'mcp') { await renderMcp(view, top); }
    else if (S.tab === 'settings') { await renderSettings(view, top); }
  } catch (e) {
    if (token === S.token) view.replaceChildren(el('div', { class: 'panel empty' }, el('strong', {}, 'Something went wrong'), el('span', {}, e.message)));
  }
}

function setTab(tab) {
  if (!TAB_META[tab]) return;
  S.tab = tab;
  history.replaceState(null, '', '#' + tab);
  renderTab();
}

function render() { renderTab(); }

async function refreshAll() {
  await loadStatus();
  if (S.tab === 'history') {
    await loadFlows();
    renderHistoryView();
    renderTopForTab(document.getElementById('top-actions'));
    if (S.selectedId) {
      try { S.flow = await api('/api/flows/' + S.selectedId); renderDetail(document.getElementById('flow-detail')); } catch (_) {}
    }
  } else {
    renderTab();
  }
}

let events = null;
function connectEvents() {
  if (events) try { events.close(); } catch (_) {}
  events = new EventSource('/events');
  events.addEventListener('flows', () => {
    if (S.tab === 'history') {
      loadFlows().then(() => {
        renderHistoryView();
        if (S.selectedId) api('/api/flows/' + S.selectedId).then(f => { S.flow = f; renderDetail(document.getElementById('flow-detail')); }).catch(() => {});
      });
    } else if (S.tab === 'intercept' || S.tab === 'mcp') {
      renderTab();
    }
    loadStatus();
  });
  events.onerror = () => { try { events.close(); } catch (_) {} setTimeout(connectEvents, 1800); };
}

function boot() {
  const hash = (location.hash || '').replace('#', '');
  if (TAB_META[hash]) S.tab = hash;
  const still = new URLSearchParams(location.search).has('noevents');
  SYNC = new URLSearchParams(location.search).has('snapshot');
  document.querySelectorAll('#nav button[data-tab]').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
  loadStatus().then(() => { renderTab(); renderAgents(); if (!still) connectEvents(); });
  if (!still) setInterval(loadStatus, 8000);
}
document.addEventListener('DOMContentLoaded', boot);
