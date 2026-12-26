const S = {
  tab: 'history',
  token: 0,
  status: null,
  flows: null,
  selectedId: 0,
  flow: null,
  detailTab: 'req',
  filters: { query: '', method: '', host: '', limit: 50 },
  intercept: null,
  rules: null,
  scope: null,
  mcpFlows: null,
  mcpTools: null,
  repeater: { id: 0, method: 'GET', path: '/', headers: '', body: '', result: null },
  loaded: {},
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
  t.style.borderColor = bad ? 'rgba(255,93,115,.55)' : 'rgba(74,222,154,.45)';
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

function fmtBytes(n) {
  n = Number(n || 0);
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(2) + ' MB';
}

function fmtTime(ms) {
  if (!ms) return '—';
  const d = new Date(Number(ms));
  return d.toLocaleTimeString([], { hour12: false }) + '.' + String(d.getMilliseconds()).padStart(3, '0');
}

function shortTime(ms) {
  if (!ms) return '—';
  const d = new Date(Number(ms));
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function statusClass(s) {
  s = Number(s || 0);
  if (s >= 500) return 'server';
  if (s >= 400) return 'client';
  if (s >= 300) return 'redir';
  if (s >= 200) return 'good';
  return '';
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

function flowRow(f) {
  const selected = f.id === S.selectedId;
  return el('tr', { class: 'flow' + (selected ? ' sel' : ''), on: { click: () => selectFlow(f.id) } },
    el('td', { class: 'mono faint' }, '#' + f.id),
    el('td', {}, el('span', { class: 'm ' + f.method, text: f.method })),
    el('td', { class: 'mono' }, String(f.status || '—')),
    el('td', { class: 'path mono', title: f.path }, (f.tls ? 'https://' : 'http://') + f.host + f.path),
    el('td', {}, f.protocol === 'h2' ? badge('h2', '') : null,
      f.kind && f.kind !== 'http' ? badge(f.kind, f.kind === 'ws' ? 'ws' : '') : null,
      f.mcp ? badge('MCP' + (f.mcp_tool ? ' · ' + f.mcp_tool : ''), 'mcp') : null),
    el('td', { class: 'mono muted' }, fmtBytes(f.resp_body_len)),
    el('td', { class: 'mono muted' }, (f.duration_ms || 0) + ' ms'),
    el('td', { class: 'mono faint' }, shortTime(f.started_ms)),
  );
}

function kv(label, value) {
  return el('div', { class: 'kv' }, el('span', { class: 'faint' }, label), el('span', { class: 'mono', style: { wordBreak: 'break-all' } }, value === null || value === undefined || value === '' ? '—' : String(value)));
}

function renderDetail(container) {
  container.replaceChildren();
  const f = S.flow;
  if (!f) {
    container.append(el('div', { class: 'card empty' }, el('strong', {}, 'Select a flow'), 'Click a captured request to inspect headers, bodies, and replay it.'));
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
  const meta = el('dl', { class: 'meta' },
    el('dt', {}, 'Method'), el('dd', { class: 'mono' }, f.method),
    el('dt', {}, 'URL'), el('dd', { class: 'mono' }, (f.tls ? 'https://' : 'http://') + f.host + (f.port && ((f.tls && f.port !== 443) || (!f.tls && f.port !== 80)) ? ':' + f.port : '') + f.path),
    el('dt', {}, 'Status'), el('dd', { class: 'mono' }, f.status ? String(f.status) : '—'),
    el('dt', {}, 'Duration'), el('dd', { class: 'mono' }, (f.duration_ms || 0) + ' ms'),
    el('dt', {}, 'Protocol'), el('dd', { class: 'mono' }, (f.protocol || 'http/1.1') + (f.tls ? ' · TLS' : '') + (f.alpn ? ' · ALPN ' + f.alpn : '')),
    el('dt', {}, 'Kind'), el('dd', {}, f.kind || 'http', f.mcp ? ' · ' + badge('MCP ' + (f.mcp_method || '') + (f.mcp_tool ? ' / ' + f.mcp_tool : ''), 'mcp') : null),
    el('dt', {}, 'Sizes'), el('dd', { class: 'mono' }, fmtBytes(f.req_body_len) + ' req · ' + fmtBytes(f.resp_body_len) + ' resp'),
    f.matched_rule ? el('dt', {}, 'Rule') : null, f.matched_rule ? el('dd', {}, f.matched_rule) : null,
    f.error ? el('dt', {}, 'Error') : null, f.error ? el('dd', { style: { color: 'var(--bad)' } }, f.error) : null,
    el('dt', {}, 'Source'), el('dd', { class: 'mono' }, (f.source || 'proxy') + (f.parent_id ? ' → #' + f.parent_id : '')),
  );
  const tabBtn = (id, label) => el('button', { class: S.detailTab === id ? 'active' : '', on: { click: () => { S.detailTab = id; renderDetail(container); } } }, label);
  let content;
  if (S.detailTab === 'req') {
    content = el('div', { class: 'stack' },
      el('div', {}, el('h3', {}, 'Request headers'), el('pre', { text: (f.request_line || '') + '\n' + (f.req_headers || '') })),
      f.req_body ? el('div', {}, el('h3', {}, 'Request body' + (f.req_truncated ? ' (truncated capture)' : '')), el('pre', { text: prettyBody(f.req_body) })) : null,
    );
  } else {
    content = el('div', { class: 'stack' },
      el('div', {}, el('h3', {}, 'Response headers'), el('pre', { text: (f.status ? 'Status: ' + f.status + '\n' : '') + (f.resp_headers || '') })),
      f.resp_body ? el('div', {}, el('h3', {}, 'Response body' + (f.resp_truncated ? ' (truncated capture)' : '')), el('pre', { text: prettyBody(f.resp_body) })) : null,
    );
  }
  container.append(el('div', { class: 'card pad detail' },
    el('div', { class: 'detail-head' },
      el('div', {},
        el('div', { class: 'row' }, el('span', { class: 'm ' + f.method, text: f.method }), el('span', { class: 's ' + statusClass(f.status), text: f.status || '—' }), el('strong', { class: 'mono' }, f.host + f.path)),
        el('div', { class: 'sub mono faint' }, 'flow #' + f.id + ' · ' + shortTime(f.started_ms))),
      el('div', { class: 'row' }, el('button', { class: 'btn sm', on: { click: sendRepeater } }, 'Repeater'), el('button', { class: 'btn primary sm', on: { click: replay } }, 'Replay'))),
    meta,
    el('div', { class: 'tabs' }, tabBtn('req', 'Request'), tabBtn('resp', 'Response')),
    content,
  ));
}

async function selectFlow(id) {
  S.selectedId = id;
  try {
    S.flow = await api('/api/flows/' + id);
  } catch (e) { toast('Could not load flow: ' + e.message, true); return; }
  if (S.tab !== 'history') setTab('history');
  render();
}

async function renderHistory(view, top) {
  top.replaceChildren(
    el('span', { class: 'chip accent' }, 'PROXY ' + (S.status ? S.status.proxy_addr : '—')),
    el('button', { class: 'btn sm', on: { click: () => refreshAll() } }, 'Refresh'),
    el('button', { class: 'btn sm', on: { click: () => { window.location = '/api/export/har'; } } }, 'Export HAR'),
    el('button', { class: 'btn danger sm', on: { click: async () => {
      if (!confirm('Clear all captured flows? This also truncates flows.jsonl.')) return;
      try { await send('/api/flows', 'DELETE'); S.selectedId = 0; S.flow = null; await refreshAll(); toast('History cleared'); }
      catch (e) { toast(e.message, true); }
    } } }, 'Clear history'),
  );
  view.replaceChildren();
  const filters = el('div', { class: 'filters' },
    el('input', { placeholder: 'Search path, host, MCP tool…', value: S.filters.query, on: { input: (e) => { S.filters.query = e.target.value; debouncedReload(); } } }),
    el('select', { on: { change: (e) => { S.filters.method = e.target.value; loadFlows().then(renderHistoryView); } } },
      ...['', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'CONNECT', 'OPTIONS', 'HEAD'].map(m => el('option', { value: m, selected: S.filters.method === m ? '' : null }, m || 'Any method'))),
    el('input', { placeholder: 'Filter host…', value: S.filters.host, on: { input: (e) => { S.filters.host = e.target.value; debouncedReload(); } } }),
    el('input', { type: 'number', min: 1, max: 200, value: S.filters.limit, title: 'Limit', on: { change: (e) => { S.filters.limit = Math.max(1, Math.min(200, Number(e.target.value) || 50)); debouncedReload(); } } }),
    el('button', { class: 'btn sm', on: { click: () => { S.filters = { query: '', method: '', host: '', limit: 50 }; render(); } } }, 'Clear'),
  );
  const layout = el('div', { class: 'history' },
    el('div', { class: 'card table-wrap' }, el('div', { id: 'flow-table' })),
    el('div', { id: 'flow-detail' }),
  );
  view.append(filters, layout);
  renderDetail(document.getElementById('flow-detail'));
  renderHistoryView();
}

let debounceTimer = null;
function debouncedReload() {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => { loadFlows().then(renderHistoryView); }, 180);
}

async function loadFlows() {
  const q = new URLSearchParams();
  if (S.filters.query) q.set('q', S.filters.query);
  if (S.filters.method) q.set('method', S.filters.method);
  if (S.filters.host) q.set('host', S.filters.host);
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
    host.append(el('div', { class: 'empty' }, el('strong', {}, 'No captured flows yet'), 'Point a client at the proxy, then send a request. Curl example: export https_proxy=http://' + (S.status ? S.status.proxy_addr : '127.0.0.1:8080')));
    return;
  }
  const table = el('table', {},
    el('thead', {}, el('tr', {}, ...['#', 'Method', 'Status', 'Target', 'Tags', 'Resp', 'Time', 'When'].map(h => el('th', {}, h)))),
    el('tbody', {}, ...data.flows.map(flowRow)),
  );
  host.append(table);
}

let viewToken = 0;

async function renderIntercept(view, top) {
  top.replaceChildren(el('span', { class: 'chip accent' }, 'INTERCEPT QUEUE'));
  const data = await api('/api/intercept').catch(e => ({ enabled: false, items: [], error: e.message }));
  S.intercept = data;
  const toggle = async (field, val) => {
    const body = { enabled: S.intercept.enabled, pause_requests: S.intercept.pause_requests, pause_responses: S.intercept.pause_responses, pause_ws_client: S.intercept.pause_ws_client, pause_ws_server: S.intercept.pause_ws_server };
    body[field] = val;
    body.enabled = body.pause_requests || body.pause_responses || body.pause_ws_client || body.pause_ws_server;
    try { await send('/api/intercept/toggle', 'POST', body); S.intercept = await api('/api/intercept'); render(); } catch (e) { toast(e.message, true); }
  };
  const controls = el('div', { class: 'card pad', style: { marginBottom: '14px' } },
    el('div', { class: 'row' },
      el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: data.pause_requests ? '' : null, on: { change: (e) => toggle('pause_requests', e.target.checked) } }), 'Pause requests'),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: data.pause_responses ? '' : null, on: { change: (e) => toggle('pause_responses', e.target.checked) } }), 'Pause responses'),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: data.pause_ws_client ? '' : null, on: { change: (e) => toggle('pause_ws_client', e.target.checked) } }), 'Pause WS client frames'),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: data.pause_ws_server ? '' : null, on: { change: (e) => toggle('pause_ws_server', e.target.checked) } }), 'Pause WS server frames'),
      el('span', { class: 'pill' }, (data.items || []).length + ' pending'),
    ),
    el('p', { class: 'sub' }, 'Paused requests, responses, or WebSocket frames wait for Forward, Drop, or Edit below. They resume automatically when the toggle is off.'),
  );
  view.replaceChildren(controls);
  const items = data.items || [];
  if (items.length === 0) {
    view.append(el('div', { class: 'card empty' }, el('strong', {}, 'Queue is clear'), 'Enable request or response interception to hold traffic here.'));
    return;
  }
  for (const it of items) {
    const hdr = el('textarea', { rows: 6 }, it.headers || '');
    const body = el('textarea', { rows: 6 }, it.body || '');
    const isWs = (it.phase || '').startsWith('ws-');
    const b64 = isWs ? el('textarea', { rows: 4, class: 'mono' }, it.body_b64 || '') : null;
    const resolve = async (action, overrideBody) => {
      try {
        await send('/api/intercept/' + it.id + '/resolve', 'POST', { action, headers: hdr.value, body: overrideBody === undefined ? body.value : overrideBody });
        toast(action === 'drop' ? 'Dropped' : 'Forwarded');
        render();
      } catch (e) { toast(e.message, true); }
    };
    view.append(el('div', { class: 'item' },
      el('div', { class: 'item-top' },
        el('div', { class: 'row' }, el('span', { class: 'm ' + it.method, text: it.method }), el('strong', { class: 'mono' }, it.host + it.path), it.status ? el('span', { class: 's ' + statusClass(it.status), text: it.status }) : null, badge(it.phase, 'mcp')),
        el('div', { class: 'row' },
          el('button', { class: 'btn primary sm', on: { click: () => resolve('forward') } }, 'Forward'),
          el('button', { class: 'btn sm', on: { click: () => resolve('edit') } }, 'Edit & Forward'),
          isWs ? el('button', { class: 'btn sm', on: { click: () => resolve('edit_b64', b64.value) } }, 'Edit base64') : null,
          el('button', { class: 'btn danger sm', on: { click: () => resolve('drop') } }, 'Drop'))),
      el('div', { class: 'grid2' },
        el('div', { class: 'stack' }, el('label', {}, 'Headers', hdr)),
        el('div', { class: 'stack' }, el('label', {}, 'Body', body))),
      isWs ? el('div', { class: 'stack', style: { marginTop: '10px' } }, el('label', {}, 'Binary-safe base64 payload (used by Edit base64)'), b64) : null,
    ));
  }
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
  const form = el('div', { class: 'card pad stack' },
    el('div', { class: 'row' },
      el('div', { class: 'grow stack' }, el('label', { class: 'check' }, 'Source flow id'), el('input', { type: 'number', value: r.id || '', on: { input: (e) => { r.id = Number(e.target.value) || 0; } } })),
      el('button', { class: 'btn', on: { click: loadFlow } }, 'Load flow'),
      el('div', { class: 'stack' }, el('label', { class: 'check' }, 'Method'), el('input', { value: r.method, style: { width: '110px' }, on: { input: (e) => { r.method = e.target.value; } } })),
      el('div', { class: 'grow stack' }, el('label', { class: 'check' }, 'Path'), el('input', { value: r.path, on: { input: (e) => { r.path = e.target.value; } } })),
      el('button', { class: 'btn primary', on: { click: doSend } }, 'Send')),
    el('div', { class: 'grid2' },
      el('div', { class: 'stack' }, el('label', { class: 'check' }, 'Headers'), el('textarea', { rows: 12, on: { input: (e) => { r.headers = e.target.value; } } }, r.headers)),
      el('div', { class: 'stack' }, el('label', { class: 'check' }, 'Body'), el('textarea', { rows: 12, on: { input: (e) => { r.body = e.target.value; } } }, r.body))),
  );
  view.replaceChildren(form);
  if (r.result) {
    const f = r.result;
    view.append(el('div', { class: 'card pad', style: { marginTop: '14px' } },
      el('div', { class: 'detail-head' },
        el('div', {}, el('div', { class: 'row' }, el('span', { class: 'm ' + f.method, text: f.method }), el('span', { class: 's ' + statusClass(f.status), text: f.status }), el('strong', { class: 'mono' }, f.host + f.path)),
          el('div', { class: 'sub mono faint' }, 'replay flow #' + f.id + ' · ' + (f.duration_ms || 0) + ' ms')),
        el('button', { class: 'btn sm', on: { click: () => selectFlow(f.id) } }, 'Open in History')),
      el('div', { class: 'grid2' },
        el('div', {}, el('h3', {}, 'Response headers'), el('pre', { text: f.resp_headers || '' })),
        el('div', {}, el('h3', {}, 'Response body'), el('pre', { text: prettyBody(f.resp_body) || '(empty)' }))),
      f.error ? el('p', { class: 'sub', style: { color: 'var(--bad)' } }, f.error) : null,
    ));
  }
}

async function renderRules(view, top) {
  top.replaceChildren(el('span', { class: 'chip accent' }, 'REWRITE RULES'));
  S.rules = await api('/api/rules').catch(() => ({ rules: [] }));
  let editingId = 0;
  let editingEnabled = true;
  const g = (id) => (document.getElementById(id)?.value || '');
  const formTitle = el('h2', {}, 'New rule');
  const saveBtn = el('button', { class: 'btn primary', on: { click: () => make() } }, 'Create rule');
  const make = async () => {
    const body = {
      name: g('r-name'), phase: g('r-phase'), action: g('r-action'), match_host: g('r-host'), match_method: g('r-method'), match_path: g('r-path'),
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
    for (const id of ['r-name', 'r-status', 'r-host', 'r-method', 'r-path', 'r-hname', 'r-hval', 'r-find', 'r-replace']) {
      const input = document.getElementById(id); if (input) input.value = '';
    }
    document.getElementById('r-phase').value = 'request'; document.getElementById('r-action').value = 'block';
    formTitle.textContent = 'New rule'; saveBtn.textContent = 'Create rule';
  };
  const editRule = (r) => {
    editingId = r.id; editingEnabled = r.enabled !== false;
    const set = (id, v) => { const input = document.getElementById(id); if (input) input.value = v ?? ''; };
    set('r-name', r.name); set('r-phase', r.phase || 'request'); set('r-action', r.action || 'block'); set('r-status', r.status || '');
    set('r-host', r.match_host); set('r-method', r.match_method); set('r-path', r.match_path);
    set('r-hname', r.header_name); set('r-hval', r.header_value); set('r-find', r.find); set('r-replace', r.replace);
    formTitle.textContent = 'Edit rule #' + r.id; saveBtn.textContent = 'Save rule';
    form.scrollIntoView({ block: 'nearest' });
  };
  const cancelBtn = el('button', { class: 'btn', on: { click: resetForm } }, 'Reset');
  const form = el('div', { class: 'card pad', style: { marginBottom: '14px' } },
    formTitle,
    el('div', { class: 'form-grid' },
      el('label', {}, 'Name', el('input', { id: 'r-name', placeholder: 'block analytics' })),
      el('label', {}, 'Phase', el('select', { id: 'r-phase' }, el('option', { value: 'request' }, 'request'), el('option', { value: 'response' }, 'response'))),
      el('label', {}, 'Action', el('select', { id: 'r-action' }, ...['block', 'set_header', 'remove_header', 'replace_body', 'find_replace_body', 'set_status'].map(a => el('option', { value: a }, a)))),
      el('label', {}, 'Status (block / set_status)', el('input', { id: 'r-status', type: 'number', placeholder: '403' })),
      el('label', {}, 'Match host contains', el('input', { id: 'r-host', placeholder: 'example.test' })),
      el('label', {}, 'Match method', el('input', { id: 'r-method', placeholder: 'GET' })),
      el('label', {}, 'Match path contains', el('input', { id: 'r-path', placeholder: '/api/' })),
      el('label', {}, 'Header name', el('input', { id: 'r-hname', placeholder: 'X-Proxy' })),
      el('label', {}, 'Header value', el('input', { id: 'r-hval', placeholder: 'bloodprxy' })),
      el('label', {}, 'Find', el('input', { id: 'r-find', placeholder: 'old' })),
      el('label', {}, 'Replace', el('input', { id: 'r-replace', placeholder: 'new' })),
      el('label', {}, ' ', saveBtn),
      el('label', {}, ' ', cancelBtn)),
  );
  view.replaceChildren(form);
  const rules = (S.rules && S.rules.rules) || [];
  const list = el('div', { class: 'card pad' }, el('h2', {}, 'Rules (' + rules.length + ')'));
  if (rules.length === 0) list.append(el('div', { class: 'empty' }, el('strong', {}, 'No rules yet'), 'Create a rule to block, rewrite headers, or replace bodies.'));
  for (const r of rules) {
    const toggle = async () => {
      const body = {
        name: r.name, phase: r.phase, action: r.action, match_host: r.match_host || '', match_method: r.match_method || '', match_path: r.match_path || '',
        header_name: r.header_name || '', header_value: r.header_value || '', find: r.find || '', replace: r.replace || '', status: r.status || 0, enabled: r.enabled === false,
      };
      try { await send('/api/rules/' + r.id, 'PUT', body); toast(r.enabled === false ? 'Rule enabled' : 'Rule disabled'); render(); } catch (e) { toast(e.message, true); }
    };
    list.append(el('div', { class: 'item' },
      el('div', { class: 'item-top' },
        el('div', { class: 'row' }, badge(r.phase), el('strong', {}, r.name || ('rule #' + r.id)), el('span', { class: 'mono muted' }, r.action), el('span', { class: 'chip' + (r.enabled === false ? '' : ' ok') }, r.enabled === false ? 'disabled' : 'enabled'), el('span', { class: 'mono faint' }, [r.match_host, r.match_method, r.match_path].filter(Boolean).join(' · ') || 'all traffic')),
        el('div', { class: 'row' },
          el('button', { class: 'btn sm', on: { click: () => editRule(r) } }, 'Edit'),
          el('button', { class: 'btn sm', on: { click: toggle } }, r.enabled === false ? 'Enable' : 'Disable'),
          el('button', { class: 'btn danger sm', on: { click: async () => { try { await send('/api/rules/' + r.id, 'DELETE'); toast('Rule deleted'); render(); } catch (e) { toast(e.message, true); } } } }, 'Delete'))),
      el('div', { class: 'mono faint' }, r.action === 'set_header' ? r.header_name + ': ' + r.header_value : r.action === 'remove_header' ? 'remove ' + r.header_name : r.action === 'block' ? 'status ' + (r.status || 403) : r.action === 'set_status' ? 'status ' + r.status : (r.find ? r.find + ' → ' + r.replace : JSON.stringify(r.replace).slice(0, 120))),
    ));
  }
  view.append(list);
}

async function renderScope(view, top) {
  top.replaceChildren(el('span', { class: 'chip accent' }, 'SCOPE & PASSTHROUGH'));
  S.scope = await api('/api/scope').catch(() => ({ scope: [], tls_passthrough: [] }));
  const sc = el('textarea', { rows: 7, placeholder: 'example.test\napi.internal' }, (S.scope.scope || []).join('\n'));
  const tp = el('textarea', { rows: 7, placeholder: 'pinned.example.test' }, (S.scope.tls_passthrough || []).join('\n'));
  const save = async () => {
    const lines = (v) => v.split('\n').map(x => x.trim()).filter(Boolean);
    try { await send('/api/scope', 'POST', { scope: lines(sc.value), tls_passthrough: lines(tp.value) }); toast('Scope saved'); render(); } catch (e) { toast(e.message, true); }
  };
  view.replaceChildren(el('div', { class: 'card pad stack' },
    el('div', { class: 'grid2' },
      el('div', { class: 'stack' }, el('label', {}, 'Capture scope host patterns (one per line; empty = capture all)'), sc),
      el('div', { class: 'stack' }, el('label', {}, 'TLS passthrough hosts (skip MITM; one per line)'), tp)),
    el('div', { class: 'row' }, el('button', { class: 'btn primary', on: { click: save } }, 'Save scope')),
    el('p', { class: 'sub' }, 'TLS passthrough forwards CONNECT bytes without decrypting, which avoids certificate-pinning failures at the cost of no request capture.'),
  ));
}

async function renderMcp(view, top) {
  top.replaceChildren(el('span', { class: 'chip ok' }, 'MCP'));
  if (!S.mcpTools) {
    try {
      const res = await send('/mcp', 'POST', { jsonrpc: '2.0', id: 1, method: 'tools/list' });
      S.mcpTools = (res.result && res.result.tools) || [];
    } catch (_) { S.mcpTools = []; }
  }
  S.mcpFlows = await api('/api/mcp/flows').catch(() => ({ mcp_flows: [], total: 0 }));
  const endpoint = 'http://' + (S.status ? S.status.admin_addr : '127.0.0.1:8081') + '/mcp';
  const tools = el('div', { class: 'card pad', style: { marginBottom: '14px' } },
    el('h2', {}, 'MCP server'),
    el('p', { class: 'sub' }, 'Stateless MCP 2026-07-28 plus initialization-compatible tools. Streamable HTTP endpoint:'),
    el('pre', { text: endpoint + '\n\n# stdio transport\nbloodprxy mcp-stdio' }),
    el('div', { class: 'row', style: { marginTop: '10px', flexWrap: 'wrap' } }, ...(S.mcpTools || []).map(t => badge(t.name, 'mcp'))),
  );
  const flows = el('div', { class: 'card pad' },
    el('h2', {}, 'Captured MCP calls (' + ((S.mcpFlows && S.mcpFlows.total) || 0) + ')'),
  );
  const list = (S.mcpFlows && S.mcpFlows.mcp_flows) || [];
  if (list.length === 0) flows.append(el('div', { class: 'empty' }, el('strong', {}, 'No MCP traffic captured yet'), 'Send MCP Streamable HTTP or stdio-over-network traffic through the proxy to see tool calls here.'));
  else {
    const wrap = el('div', { class: 'table-wrap' }, el('table', {},
      el('thead', {}, el('tr', {}, ...['#', 'Method', 'Status', 'Target', 'MCP method', 'MCP tool', 'When'].map(h => el('th', {}, h)))),
      el('tbody', {}, ...list.map(f => el('tr', { class: 'flow', on: { click: () => selectFlow(f.id) } },
        el('td', { class: 'mono faint' }, '#' + f.id), el('td', {}, el('span', { class: 'm ' + f.method, text: f.method })), el('td', { class: 'mono' }, String(f.status || '—')),
        el('td', { class: 'path mono' }, f.host + f.path), el('td', { class: 'mono' }, f.mcp_method || '—'), el('td', { class: 'mono' }, f.mcp_tool || '—'), el('td', { class: 'mono faint' }, shortTime(f.started_ms)))))),
    );
    flows.append(wrap);
  }
  view.replaceChildren(tools, flows);
}

async function renderSettings(view, top) {
  top.replaceChildren(el('span', { class: 'chip accent' }, 'SETTINGS'));
  const s = S.status || {};
  const info = el('div', { class: 'card pad', style: { marginBottom: '14px' } },
    el('div', { class: 'logo-hero' }, el('img', { src: '/logo.svg', alt: 'bloodprxy logo' }),
      el('div', {}, el('h2', {}, 'bloodprxy'), el('p', { class: 'sub' }, 'Request-catching HTTP(S) proxy with ClickHouse export, web UI, and MCP.'))),
    kv('Proxy listener', s.proxy_addr), kv('Admin / UI / MCP', 'http://' + (s.admin_addr || '127.0.0.1:8081')), kv('CA directory', s.ca_dir),
    kv('Flow log', s.log_path), kv('ClickHouse export', s.clickhouse + (s.export_rows ? ' · ' + s.export_rows + ' rows' : '')), kv('Flows captured', s.flows),
    kv('Proxy auth', s.proxy_auth ? 'enabled (HTTP Basic)' : 'disabled'), kv('Admin auth', s.admin_auth ? 'enabled (HTTP Basic)' : 'disabled'),
    kv('Upstream proxy', s.upstream_proxy || 'none'),
  );
  const ca = el('div', { class: 'card pad', style: { marginBottom: '14px' } },
    el('h2', {}, 'HTTPS interception'),
    el('p', { class: 'sub' }, 'Install the local CA certificate in the client that uses the proxy. Generated certificates are P-256 leaves signed by this CA.'),
    el('pre', { text: 'curl --proxy http://' + (s.proxy_addr || '127.0.0.1:8080') + ' --cacert ' + (s.ca_dir || '.bloodproxy') + '/ca.pem https://example.test/' }),
    el('div', { class: 'row', style: { marginTop: '10px' } },
      el('a', { class: 'btn primary', href: '/ca.pem', download: 'bloodprxy-ca.pem' }, 'Download CA certificate'),
      el('a', { class: 'btn', href: '/api/status', target: '_blank' }, 'Raw status JSON')),
    el('p', { class: 'sub', style: { marginTop: '10px' } }, 'Warning: Blood TLS is early pre-alpha and unaudited; intercepts TLS 1.3 only.'),
  );
  const env = el('div', { class: 'card pad' },
    el('h2', {}, 'Environment'),
    el('p', { class: 'sub' }, 'Point clients at the proxy without interrupting localhost:'),
    el('pre', { text: 'export http_proxy=http://' + (s.proxy_addr || '127.0.0.1:8080') + '\nexport https_proxy=http://' + (s.proxy_addr || '127.0.0.1:8080') + '\nexport no_proxy=localhost,127.0.0.1' }),
    el('p', { class: 'sub', style: { marginTop: '10px' } }, 'ClickHouse export is configured with BLOODPROXY_CLICKHOUSE_URL=clickhouse://user:pass@host:9000/db.'),
  );
  view.replaceChildren(info, ca, env);
}

async function loadStatus() {
  try {
    S.status = await api('/api/status');
    const count = document.getElementById('intercept-count');
    if (count) count.textContent = String(S.status.pending_intercepts || 0);
    const chips = document.querySelectorAll('.top-actions .chip');
    if (S.tab === 'history') {
      const top = document.getElementById('top-actions');
      renderTopForTab(document.getElementById('top-actions'));
    }
    const brandSub = document.getElementById('brand-sub');
    if (brandSub && S.status) brandSub.textContent = S.status.proxy_addr;
  } catch (_) {}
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
  else if (S.tab === 'mcp') top.replaceChildren(el('span', { class: 'chip ok' }, 'MCP'));
  else if (S.tab === 'settings') top.replaceChildren(el('span', { class: 'chip accent' }, 'SETTINGS'));
}

const TAB_META = {
  history: ['Traffic History', 'Captured HTTP(S), WebSocket, SSE, and MCP requests'],
  intercept: ['Intercept', 'Hold, edit, or drop requests and responses in flight'],
  repeater: ['Repeater', 'Edit and resend a captured request'],
  rules: ['Rules', 'Block, add headers, or rewrite request and response bodies'],
  scope: ['Scope', 'Choose what to capture and which hosts skip TLS interception'],
  mcp: ['MCP', 'Expose captured traffic to AI agents over stdio and Streamable HTTP'],
  settings: ['Settings', 'Proxy, CA, logging, and ClickHouse export'],
};

async function renderTab() {
  const view = document.getElementById('view');
  const top = document.getElementById('top-actions');
  const title = document.getElementById('view-title');
  const sub = document.getElementById('view-sub');
  const meta = TAB_META[S.tab] || TAB_META.history;
  title.textContent = meta[0]; sub.textContent = meta[1];
  document.querySelectorAll('#nav button[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === S.tab));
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
      }
    }
    else if (S.tab === 'intercept') { await renderIntercept(view, top); }
    else if (S.tab === 'repeater') { await renderRepeater(view, top); }
    else if (S.tab === 'rules') { await renderRules(view, top); }
    else if (S.tab === 'scope') { await renderScope(view, top); }
    else if (S.tab === 'mcp') { await renderMcp(view, top); }
    else if (S.tab === 'settings') { await renderSettings(view, top); }
  } catch (e) {
    if (token === S.token) view.replaceChildren(el('div', { class: 'card empty' }, el('strong', {}, 'Something went wrong'), e.message));
  }
}

function setTab(tab) {
  if (!TAB_META[tab]) return;
  S.tab = tab;
  history.replaceState(null, '', '#' + tab);
  renderTab();
}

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
      loadFlows().then(() => { renderHistoryView(); if (S.selectedId) api('/api/flows/' + S.selectedId).then(f => { S.flow = f; renderDetail(document.getElementById('flow-detail')); }).catch(() => {}); });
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
  loadStatus().then(() => { renderTab(); if (!still) connectEvents(); });
  if (!still) setInterval(loadStatus, 8000);
}
document.addEventListener('DOMContentLoaded', boot);
