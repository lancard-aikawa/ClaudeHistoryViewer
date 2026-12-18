// ── State ──
const S = {
  projects: [],
  currentProject: null,
  currentSession: null,
  messages: [],
  meta: { sessions: {}, messages: {} },
  showTs: localStorage.getItem('showTs') !== 'false',
  theme: localStorage.getItem('theme') || 'light',
  fontSize: parseInt(localStorage.getItem('fontSize') || '14'),
  fontKey: localStorage.getItem('fontKey') || 'auto',
  openProjects: new Set(JSON.parse(localStorage.getItem('openProjects') || '[]')),
  memoTarget: null, // { type: 'session'|'message', key, current }
  sidebarFilter: '',
  showHidden: false,
  sortBy: localStorage.getItem('sessSort') || 'date',  // セッションの並べ方: date | size
  selecting: false,      // 選んでゴミ箱へ捨てるモード
  selected: new Map(),   // "<project>/<session>" → { project_id, session_id, size }
  lastPick: null,        // Shift+クリックの起点 { projId, sid }
  cfg: { collapse_lines:15, collapse_chars:600, preview_chars:300, show_thinking:true, show_tool_chips:true },
};

// ── API ──
async function api(path) {
  const r = await fetch(path);
  return r.json();
}
async function post(path, data) {
  await fetch(path, { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(data) });
}

// ── Init ──
async function init() {
  S.cfg = await api('/api/settings');
  applyTheme();
  applyFontSize();
  applyFont();
  applyTsBtn();

  S.projects = await api('/api/projects');
  S.meta = await api('/api/meta');
  renderProjects();
  populateSearchScope();
  document.getElementById('sess-sort').value = S.sortBy;
  await loadOpenSessions();

  // Restore last session
  const last = JSON.parse(localStorage.getItem('lastSession') || 'null');
  if (last) {
    await loadSession(last.project, last.session);
  }
}

// open状態のプロジェクトのセッションを並列ロードして描画
async function loadOpenSessions() {
  await Promise.all([...S.openProjects].map(async projId => {
    const sl = document.getElementById('sl-' + projId);
    if (!sl) return;
    const sessions = await api(`/api/sessions?project=${encodeURIComponent(projId)}`);
    for (const s of sessions) {
      s.meta = (S.meta.sessions || {})[`${projId}/${s.id}`] || s.meta || {};
    }
    sl.dataset.loaded = '1';
    sl.dataset.sessions = JSON.stringify(sessions);
    renderSessionList(sl, projId, S.sidebarFilter.toLowerCase());
  }));
}

// ── Theme / Font / TS ──
function applyTheme() {
  document.documentElement.setAttribute('data-theme', S.theme);
  document.getElementById('btn-theme').textContent = S.theme === 'dark' ? '☀️' : '🌙';
}
function applyFontSize() {
  document.documentElement.style.setProperty('--font-size', S.fontSize + 'px');
}
const FONT_STACKS = {
  'auto':         "'Cascadia Code','Cascadia Mono',Consolas,'BIZ UDGothic','Noto Sans Mono',monospace",
  'cascadia-code':"'Cascadia Code',monospace",
  'cascadia-mono':"'Cascadia Mono',monospace",
  'consolas':     "Consolas,monospace",
  'biz-ud':       "'BIZ UDGothic',monospace",
  'courier-new':  "'Courier New',monospace",
  'system':       "-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif",
};
function applyFont() {
  const stack = FONT_STACKS[S.fontKey] || FONT_STACKS['auto'];
  document.documentElement.style.setProperty('--font-family', stack);
  const sel = document.getElementById('font-select');
  if (sel) sel.value = S.fontKey;
}
function applyTsBtn() {
  document.getElementById('btn-ts').classList.toggle('active', S.showTs);
  document.querySelectorAll('.msg-ts').forEach(el => el.classList.toggle('hidden', !S.showTs));
}

// ── Project/Session rendering ──
function renderProjects() {
  const filter = S.sidebarFilter.toLowerCase();
  const container = document.getElementById('project-list');
  if (!S.projects.length) {
    container.innerHTML = '<div style="padding:16px;color:var(--text-muted);font-size:13px">プロジェクトが見つかりません</div>';
    return;
  }
  container.innerHTML = '';
  for (const proj of S.projects) {
    const open = S.openProjects.has(proj.id);
    const projMeta = (S.meta.projects || {})[proj.id] || {};
    if (projMeta.hidden && !S.showHidden) continue;
    const label = projMeta.label || shortPath(proj.cwd);
    const ph = el('div', 'proj-header' + (open ? ' open' : '') + (projMeta.hidden ? ' proj-hidden' : ''));
    ph.dataset.projId = proj.id;
    // ヘッダー要素を個別に構築（innerHTML+= はイベントリスナーを破壊するため使わない）
    const caret = el('span', 'proj-caret'); caret.textContent = '▶';
    const icon  = el('span', 'proj-icon');  icon.textContent  = open ? '📂' : '📁';
    const nameSpan = el('span', 'proj-name');
    // ツールチップ：パス・メモ・日付範囲
    const firstDate = proj.first_activity ? fmtDate(proj.first_activity) : '?';
    const lastDate  = proj.last_activity  ? fmtDate(proj.last_activity)  : '?';
    const dateRange = firstDate === lastDate ? firstDate : `${firstDate} ～ ${lastDate}`;
    let titleLines = [proj.cwd, `📅 ${dateRange}`];
    if (projMeta.memo) titleLines.push(`📝 ${projMeta.memo}`);
    nameSpan.title = titleLines.join('\n');
    nameSpan.textContent = label;
    // スター・メモバッジ
    if (projMeta.starred) { const b = el('span','proj-badge'); b.textContent='⭐'; nameSpan.appendChild(b); }
    if (projMeta.memo)    { const b = el('span','proj-badge'); b.textContent='📝'; nameSpan.appendChild(b); }
    const count = el('span', 'proj-count'); count.textContent = proj.session_count;
    const openBtn = el('button', 'proj-open-btn');
    openBtn.textContent = '⧉';
    openBtn.title = `フォルダを開く\n${proj.cwd}`;
    openBtn.addEventListener('click', async e => {
      e.stopPropagation();
      await fetch(`/api/open-folder?path=${encodeURIComponent(proj.cwd)}`);
    });
    ph.appendChild(caret);
    ph.appendChild(icon);
    ph.appendChild(nameSpan);
    ph.appendChild(count);
    ph.appendChild(openBtn);
    ph.addEventListener('click', () => toggleProject(proj.id));
    // 右クリックでコンテキストメニュー
    ph.addEventListener('contextmenu', e => {
      e.preventDefault();
      openProjContextMenu(e, proj.id, proj.cwd, projMeta, nameSpan);
    });
    container.appendChild(ph);

    const sl = el('div', 'session-list' + (open ? ' open' : ''));
    sl.id = 'sl-' + proj.id;
    // セッションデータは init() 内で非同期ロード後に描画するためここでは行わない
    container.appendChild(sl);
  }
}

async function toggleProject(projId) {
  const sl = document.getElementById('sl-' + projId);
  const ph = sl.previousElementSibling;
  const iconEl = ph.querySelector('.proj-icon');
  if (S.openProjects.has(projId)) {
    S.openProjects.delete(projId);
    sl.classList.remove('open');
    ph.classList.remove('open');
    if (iconEl) iconEl.textContent = '📁';
  } else {
    S.openProjects.add(projId);
    sl.classList.add('open');
    ph.classList.add('open');
    if (iconEl) iconEl.textContent = '📂';
    // Load sessions if not yet loaded
    if (!sl.dataset.loaded) {
      const sessions = await api(`/api/sessions?project=${encodeURIComponent(projId)}`);
      // Merge meta
      for (const s of sessions) {
        const key = `${projId}/${s.id}`;
        s.meta = (S.meta.sessions || {})[key] || s.meta || {};
      }
      sl.dataset.loaded = '1';
      sl.dataset.sessions = JSON.stringify(sessions);
    }
    renderSessionList(sl, projId, S.sidebarFilter.toLowerCase());
  }
  localStorage.setItem('openProjects', JSON.stringify([...S.openProjects]));
}

function renderSessionList(sl, projId, filter) {
  const sessions = JSON.parse(sl.dataset.sessions || '[]');
  sl.innerHTML = '';
  const visible = S.showHidden ? sessions : sessions.filter(s => !(s.meta?.hidden));
  const filtered = filter ? visible.filter(s =>
    s.title.toLowerCase().includes(filter) ||
    (s.meta?.tags || []).some(t => t.toLowerCase().includes(filter))
  ) : visible;
  const ordered = S.sortBy === 'size' ? [...filtered].sort((a, b) => (b.size || 0) - (a.size || 0)) : filtered;
  sl.classList.toggle('selecting', S.selecting);
  for (const sess of ordered) {
    const meta = sess.meta || {};
    const key = `${projId}/${sess.id}`;
    const item = el('div', 'sess-item' + (S.currentSession === sess.id ? ' active' : '') + (meta.hidden ? ' sess-hidden' : '')
      + (S.selected.has(key) ? ' selected' : ''));
    item.dataset.sid = sess.id;
    const tags = meta.tags || [];
    const tagsHtml = tags.map(t => `<span class="tag-chip">${esc(t)}</span>`).join('');
    const big = (sess.size || 0) >= BIG_SESSION;
    item.innerHTML = `
      <input type="checkbox" class="sess-check" tabindex="-1" ${S.selected.has(key) ? 'checked' : ''}>
      <div class="sess-body">
      <div class="sess-title">${meta.starred ? '⭐ ' : ''}${esc(sess.title)}</div>
      <div class="sess-meta">
        <span class="sess-date">${fmtDate(sess.timestamp)}</span>
        <span class="sess-count">${sess.message_count}件</span>
        <span class="sess-size${big ? ' big' : ''}" title="セッション本体の大きさ">${fmtSize(sess.size || 0)}</span>
        ${sess.archived ? '<span class="sess-archived" title="Claude Code 側では削除済み。バックアップから表示しています">保存分</span>' : ''}
      </div>
      ${tagsHtml ? `<div class="sess-tags">${tagsHtml}</div>` : ''}
      ${meta.memo ? `<div style="font-size:11px;color:var(--text-muted);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">📝 ${esc(meta.memo)}</div>` : ''}
      </div>
    `;
    item.addEventListener('click', e => {
      if (S.selecting) toggleSelect(sl, projId, ordered, sess, e.shiftKey);
      else loadSession(projId, sess.id);
    });
    item.addEventListener('contextmenu', e => {
      e.preventDefault();
      openSessContextMenu(e, projId, sess.id, meta);
    });
    sl.appendChild(item);
  }
  if (!filtered.length) {
    sl.innerHTML = '<div style="padding:6px 14px;font-size:12px;color:var(--text-muted)">一致なし</div>';
  }
}

// ── 選んでゴミ箱へ ──
const BIG_SESSION = 50 * 1024 * 1024;  // これ以上のセッションは容量を赤で出す

function fmtSize(n) {
  if (n >= 1024 * 1024 * 1024) return (n / 1024 / 1024 / 1024).toFixed(1) + ' GB';
  if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
  if (n >= 1024) return Math.round(n / 1024) + ' KB';
  return n + ' B';
}

function toggleSelect(sl, projId, ordered, sess, range) {
  const key = `${projId}/${sess.id}`;
  const on = !S.selected.has(key);
  let targets = [sess];
  // Shift+クリックは、同じプロジェクトで前に押した所からここまで
  if (range && S.lastPick && S.lastPick.projId === projId) {
    const a = ordered.findIndex(s => s.id === S.lastPick.sid);
    const b = ordered.findIndex(s => s.id === sess.id);
    if (a >= 0 && b >= 0) targets = ordered.slice(Math.min(a, b), Math.max(a, b) + 1);
  }
  for (const s of targets) {
    const k = `${projId}/${s.id}`;
    if (on) S.selected.set(k, { project_id: projId, session_id: s.id, size: s.size || 0 });
    else S.selected.delete(k);
  }
  S.lastPick = { projId, sid: sess.id };
  renderSessionList(sl, projId, S.sidebarFilter.toLowerCase());
  updateSelectBar();
}

function updateSelectBar() {
  const total = [...S.selected.values()].reduce((s, x) => s + x.size, 0);
  document.getElementById('select-count').textContent = `${S.selected.size} 件 · ${fmtSize(total)}`;
  document.getElementById('btn-select-trash').disabled = !S.selected.size;
}

function setSelecting(on) {
  S.selecting = on;
  if (!on) { S.selected.clear(); S.lastPick = null; }
  document.getElementById('btn-select-mode').classList.toggle('active', on);
  document.getElementById('select-bar').classList.toggle('open', on);
  rerenderOpenLists();
  updateSelectBar();
}

function rerenderOpenLists() {
  document.querySelectorAll('.session-list.open').forEach(sl => {
    renderSessionList(sl, sl.id.replace('sl-', ''), S.sidebarFilter.toLowerCase());
  });
}

document.getElementById('btn-select-mode').addEventListener('click', () => setSelecting(!S.selecting));
document.getElementById('btn-select-none').addEventListener('click', () => {
  S.selected.clear(); S.lastPick = null; rerenderOpenLists(); updateSelectBar();
});
document.getElementById('btn-select-all').addEventListener('click', () => {
  // 開いているプロジェクトで、いま見えている（絞り込み・非表示を通った）ものだけ
  document.querySelectorAll('.session-list.open').forEach(sl => {
    const projId = sl.id.replace('sl-', '');
    const sessions = JSON.parse(sl.dataset.sessions || '[]');
    const shown = new Set([...sl.querySelectorAll('.sess-item')].map(x => x.dataset.sid));
    for (const s of sessions) {
      if (shown.has(s.id)) S.selected.set(`${projId}/${s.id}`, { project_id: projId, session_id: s.id, size: s.size || 0 });
    }
  });
  rerenderOpenLists(); updateSelectBar();
});
document.getElementById('btn-select-trash').addEventListener('click', () => trashSessions([...S.selected.values()]));
document.getElementById('sess-sort').addEventListener('change', e => {
  S.sortBy = e.target.value;
  localStorage.setItem('sessSort', S.sortBy);
  rerenderOpenLists();
});

async function trashSessions(items) {
  if (!items.length) return;
  const total = items.reduce((s, x) => s + (x.size || 0), 0);
  if (!confirm(`${items.length} 件のセッション（${fmtSize(total)}）をゴミ箱へ移します。\n` +
               `元の場所とバックアップの両方から移ります。ゴミ箱から戻せます。`)) return;
  const r = await (await fetch('/api/trash/put', { method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ items: items.map(x => ({ project_id: x.project_id, session_id: x.session_id })) }) })).json();
  if (!r.ok) { alert('ゴミ箱へ移せませんでした: ' + r.error); return; }
  const gone = new Set(r.moved.map(m => `${m.project_id}/${m.session_id}`));
  for (const k of gone) S.selected.delete(k);
  if (S.currentSession && gone.has(`${S.currentProject}/${S.currentSession}`)) clearChat();
  await reloadSidebar();
  updateSelectBar();
  if (r.errors.length) {
    alert(`${r.errors.length} 件は移せませんでした:\n` + r.errors.slice(0, 10).map(e => `・${e.session_id.slice(0, 8)}… ${e.error}`).join('\n'));
  }
}

function clearChat() {
  S.currentSession = null; S.messages = [];
  localStorage.removeItem('lastSession');
  RENDER.observer.disconnect();
  RENDER.msgs = []; RENDER.next = 0;
  document.getElementById('session-title').textContent = 'プロジェクトを選択してください';
  document.getElementById('chat-messages').innerHTML =
    '<div id="chat-empty"><div class="icon">💬</div><div>左のサイドバーからセッションを選択してください</div></div>';
}

// プロジェクト一覧と、開いているプロジェクトのセッション一覧を読み直す（ゴミ箱へ移したり戻したりしたあと）
async function reloadSidebar() {
  S.projects = await api('/api/projects');
  renderProjects();
  await loadOpenSessions();
}

// ── ゴミ箱 ──
async function openTrashPanel() {
  const items = await api('/api/trash');
  const body = document.getElementById('trash-body');
  body.innerHTML = '';
  const total = items.reduce((s, x) => s + (x.size || 0), 0);
  document.getElementById('trash-title').textContent = `🗑 ゴミ箱 · ${items.length} 件 · ${fmtSize(total)}`;
  document.getElementById('btn-trash-empty').disabled = !items.length;
  if (!items.length) {
    body.innerHTML = '<div style="padding:20px;text-align:center;color:var(--text-muted);font-size:13px">ゴミ箱は空です</div>';
  }
  for (const it of items) {
    const row = el('div', 'trash-item');
    const info = el('div', 'trash-item-body');
    info.innerHTML = `
      <div class="starred-item-title">${esc(it.title || it.session_id)}</div>
      <div class="starred-item-meta">📁 ${esc(projLabelOf(it.project_id) || it.cwd || it.project_id)} · ${fmtDate(it.timestamp)} · ${it.message_count ?? '?'}件 · ${fmtSize(it.size || 0)}</div>
      <div class="starred-item-meta">捨てた日時 ${fmtTime(it.trashed_at)} · ファイル ${it.file_count} 個</div>`;
    const back = el('button', 'side-btn'); back.textContent = '↩ 戻す';
    back.title = '元の場所とバックアップへ戻す';
    back.addEventListener('click', () => trashAction('restore', [it.id]));
    const del = el('button', 'side-btn danger-outline'); del.textContent = '✕ 消去';
    del.title = 'このセッションを本当に消す（元に戻せません）';
    del.addEventListener('click', () => {
      if (confirm(`「${it.title || it.session_id}」（${fmtSize(it.size || 0)}）を消去します。元に戻せません。`)) trashAction('purge', [it.id]);
    });
    row.appendChild(info); row.appendChild(back); row.appendChild(del);
    body.appendChild(row);
  }
  document.getElementById('trash-panel').classList.add('open');
}

async function trashAction(kind, ids) {
  const r = await (await fetch(`/api/trash/${kind}`, { method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ ids }) })).json();
  if (!r.ok) { alert('できませんでした: ' + r.error); return; }
  if (r.errors.length) alert(r.errors.map(e => '・' + e.error).join('\n'));
  if (kind === 'restore') await reloadSidebar();
  if (kind === 'purge') S.meta = await api('/api/meta');
  await openTrashPanel();
}

document.getElementById('btn-trash').addEventListener('click', openTrashPanel);
document.getElementById('btn-trash-close').addEventListener('click', () => document.getElementById('trash-panel').classList.remove('open'));
document.getElementById('trash-panel').addEventListener('click', e => {
  if (e.target === document.getElementById('trash-panel')) document.getElementById('trash-panel').classList.remove('open');
});
document.getElementById('btn-trash-empty').addEventListener('click', async () => {
  const items = await api('/api/trash');
  const total = items.reduce((s, x) => s + (x.size || 0), 0);
  // 確かめた一覧の分だけを消す（開いているあいだに別の画面から捨てたものまでは消さない）
  if (confirm(`ゴミ箱の ${items.length} 件（${fmtSize(total)}）をすべて消去します。元に戻せません。`)) {
    trashAction('purge', items.map(i => i.id));
  }
});

// ── 整理: 捨ててよさそうなセッションの候補 ──
const SUG_REASONS = {
  auto:   { label: '自動実行', help: '他のツールが Claude Code を SDK から動かした回。結果は呼んだ側が受け取っている' },
  repeat: { label: 'くり返し', help: '発言が 1 つだけで、同じ書き出しの依頼が何件もある' },
  empty:  { label: '発言なし', help: '人の発言が無いか、/clear などのコマンドだけ' },
  short:  { label: '1 往復',   help: '1 往復だけで、ファイルに一度も触れていない' },
};
const SUG = { items: [], selected: new Set() };

function sugKey(it) { return `${it.project_id}/${it.session_id}`; }

async function openSuggestPanel() {
  document.getElementById('suggest-body').innerHTML =
    '<div style="padding:20px;text-align:center;color:var(--text-muted);font-size:13px">中身を調べています…</div>';
  document.getElementById('suggest-panel').classList.add('open');
  SUG.items = await api('/api/suggest');
  const keys = new Set(SUG.items.map(sugKey));
  for (const k of [...SUG.selected]) if (!keys.has(k)) SUG.selected.delete(k);
  renderSuggest();
}

function updateSuggestBar() {
  const picked = SUG.items.filter(it => SUG.selected.has(sugKey(it)));
  const size = picked.reduce((s, x) => s + (x.size || 0), 0);
  document.getElementById('suggest-count').textContent = picked.length ? `${picked.length} 件 · ${fmtSize(size)} を選択` : '';
  document.getElementById('btn-suggest-trash').disabled = !picked.length;
}

function renderSuggest() {
  const body = document.getElementById('suggest-body');
  body.innerHTML = '';
  const total = SUG.items.reduce((s, x) => s + (x.size || 0), 0);
  document.getElementById('suggest-title').textContent = `🧹 整理 · ${SUG.items.length} 件 · ${fmtSize(total)}`;
  if (!SUG.items.length) {
    body.innerHTML = '<div style="padding:20px;text-align:center;color:var(--text-muted);font-size:13px">候補はありません</div>';
  }
  // 一番強い理由ごとにまとめる（サーバが強い順・大きい順に並べて返す）
  const groups = new Map();
  for (const it of SUG.items) {
    const r = it.reasons[0];
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(it);
  }
  for (const [reason, items] of groups) {
    const info = SUG_REASONS[reason] || { label: reason, help: '' };
    const head = el('div', 'sug-group');
    const size = items.reduce((s, x) => s + (x.size || 0), 0);
    head.appendChild(textEl('span', 'sug-group-name', `${info.label} · ${items.length} 件 · ${fmtSize(size)}`));
    head.appendChild(textEl('span', 'sug-group-help', info.help));
    const all = el('button', 'side-btn');
    const allOn = () => items.every(it => SUG.selected.has(sugKey(it)));
    all.textContent = allOn() ? '☐ 解除' : '☑ 全選択';
    all.title = 'このまとまりを全部選ぶ / 選ぶのをやめる';
    all.addEventListener('click', () => {
      const on = !allOn();
      for (const it of items) on ? SUG.selected.add(sugKey(it)) : SUG.selected.delete(sugKey(it));
      renderSuggest();
    });
    head.appendChild(all);
    body.appendChild(head);
    for (const it of items) body.appendChild(suggestRow(it));
  }
  updateSuggestBar();
}

function suggestRow(it) {
  const key = sugKey(it);
  const row = el('div', 'sug-item');
  row.classList.toggle('selected', SUG.selected.has(key));
  row.title = '押して選ぶ / 選ぶのをやめる';
  const check = document.createElement('input');
  check.type = 'checkbox';
  check.className = 'sug-check';
  check.checked = SUG.selected.has(key);
  check.tabIndex = -1;
  const info = el('div', 'trash-item-body');
  const tags = it.reasons.map(r => `<span class="sug-reason">${esc((SUG_REASONS[r] || {}).label || r)}</span>`).join('');
  const repeat = it.repeat_count >= 2 ? ` · 同じ書き出し ${it.repeat_count} 件` : '';
  info.innerHTML = `
    <div class="starred-item-title">${tags} ${esc(it.title || it.session_id)}</div>
    <div class="starred-item-meta">📁 ${esc(projLabelOf(it.project_id) || it.project_id)} · ${fmtDate(it.timestamp)} · ${it.message_count ?? '?'}件 · ${fmtSize(it.size || 0)}${repeat}${it.archived ? ' · 保存分' : ''}</div>
    ${it.first ? `<div class="starred-item-meta sug-first">💬 ${esc(it.first)}</div>` : ''}`;
  const open = el('button', 'side-btn');
  open.textContent = '↗ 開く';
  open.title = 'このセッションを開いて中身を確かめる';
  open.addEventListener('click', async e => {
    e.stopPropagation();
    document.getElementById('suggest-panel').classList.remove('open');
    await loadSession(it.project_id, it.session_id);
  });
  row.addEventListener('click', () => {
    SUG.selected.has(key) ? SUG.selected.delete(key) : SUG.selected.add(key);
    check.checked = SUG.selected.has(key);
    row.classList.toggle('selected', check.checked);
    updateSuggestBar();
  });
  row.append(check, info, open);
  return row;
}

document.getElementById('btn-suggest').addEventListener('click', openSuggestPanel);
document.getElementById('btn-suggest-close').addEventListener('click', () => document.getElementById('suggest-panel').classList.remove('open'));
document.getElementById('suggest-panel').addEventListener('click', e => {
  if (e.target === document.getElementById('suggest-panel')) document.getElementById('suggest-panel').classList.remove('open');
});
document.getElementById('btn-suggest-trash').addEventListener('click', async () => {
  const items = SUG.items.filter(it => SUG.selected.has(sugKey(it)));
  await trashSessions(items);
  await openSuggestPanel();
});

async function loadSession(projId, sessionId) {
  S.currentProject = projId;
  S.currentSession = sessionId;
  localStorage.setItem('lastSession', JSON.stringify({project: projId, session: sessionId}));

  // プロジェクトが閉じていたら開く
  if (!S.openProjects.has(projId)) {
    await toggleProject(projId);
  }

  // Update sidebar active state
  document.querySelectorAll('.sess-item').forEach(el => el.classList.remove('active'));
  const activeEl = document.querySelector(`.sess-item[data-sid="${sessionId}"]`);
  if (activeEl) activeEl.classList.add('active');

  // Load messages
  const msgs = await api(`/api/messages?project=${encodeURIComponent(projId)}&session=${encodeURIComponent(sessionId)}`);
  S.messages = msgs;

  // Find session title
  let title = sessionId;
  for (const proj of S.projects) {
    if (proj.id === projId) {
      const sl = document.getElementById('sl-' + projId);
      if (sl) {
        const sessions = JSON.parse(sl.dataset.sessions || '[]');
        const s = sessions.find(x => x.id === sessionId);
        if (s) title = s.title;
      }
    }
  }
  document.getElementById('session-title').textContent = title;

  // Update session star button
  const sessKey = `${projId}/${sessionId}`;
  const sessMeta = (S.meta.sessions || {})[sessKey] || {};
  document.getElementById('btn-session-star').textContent = sessMeta.starred ? '⭐' : '☆';

  // Update prev/next buttons
  const sl = document.getElementById('sl-' + projId);
  const sessions = sl ? JSON.parse(sl.dataset.sessions || '[]') : [];
  const idx = sessions.findIndex(x => x.id === sessionId);
  document.getElementById('btn-prev-session').disabled = idx <= 0;
  document.getElementById('btn-next-session').disabled = idx < 0 || idx >= sessions.length - 1;

  renderMessages(msgs);
}

// ── Message rendering ──
function renderMessages(msgs) {
  const container = document.getElementById('chat-messages');
  RENDER.observer.disconnect();
  RENDER.msgs = []; RENDER.next = 0;
  container.innerHTML = '';
  if (!msgs.length) {
    container.innerHTML = '<div id="chat-empty"><div class="icon">🗒️</div><div>メッセージがありません</div></div>';
    return;
  }
  // If first non-plan message is from assistant, prior context was compacted
  const firstReal = msgs.find(m => !m.plan_content && (m.role === 'user' || m.role === 'assistant'));
  if (firstReal && firstReal.role === 'assistant') {
    const notice = el('div', 'compaction-notice');
    notice.innerHTML = '<span>〔以前の会話は省略されています〕</span>';
    container.appendChild(notice);
  }
  // 数千件を一度に描くと 1 秒近く止まるので、先頭から CHUNK 件ずつ、下の端が見えてきたら描き足す
  RENDER.msgs = msgs;
  RENDER.next = 0;
  RENDER.sentinel = el('div', 'render-sentinel');
  container.appendChild(RENDER.sentinel);
  renderMore();
  RENDER.observer.observe(RENDER.sentinel);
  // 先頭から読めるようにトップへスクロール
  container.scrollTop = 0;
}

// 描きかけのセッション。next は次に描くメッセージの番号
const RENDER = {
  msgs: [], next: 0, sentinel: null, CHUNK: 150,
  observer: new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting)) renderMore();
  }, { root: document.getElementById('chat-messages'), rootMargin: '0px 0px 1500px 0px' }),
};

function renderMore(upTo) {
  const end = Math.min(RENDER.msgs.length, Math.max(upTo ?? 0, RENDER.next + RENDER.CHUNK));
  if (RENDER.next >= end) return;
  const frag = document.createDocumentFragment();
  for (; RENDER.next < end; RENDER.next++) {
    const row = renderMessage(RENDER.msgs[RENDER.next]);
    if (row) frag.appendChild(row);
  }
  RENDER.sentinel.before(frag);
  if (RENDER.next >= RENDER.msgs.length) {
    RENDER.observer.disconnect();
    RENDER.sentinel.remove();
  }
}

// uuid のメッセージまで描いてから、その行を返す（検索・スターから飛ぶとき）
function revealMessage(uuid) {
  const i = RENDER.msgs.findIndex(m => m.uuid === uuid);
  if (i >= 0) renderMore(i + 1);
  return document.querySelector(`#chat-messages [data-uuid="${CSS.escape(uuid)}"]`);
}

function renderMessage(msg) {
  // 人の発言ではないもの: 中断・裏の作業の完了 (system) は中央の小さな行、
  // 文脈が長くなったときの要約 (summary) は折りたたんだ板にする
  if (msg.role === 'system') {
    const row = el('div', 'compaction-notice sys-note');
    row.dataset.uuid = msg.uuid;
    const span = el('span');
    span.textContent = `⚙ ${msg.text}`;
    span.title = fmtTime(msg.timestamp);
    row.appendChild(span);
    return row;
  }
  if (msg.role === 'summary') {
    const row = el('div', 'msg-row');
    row.dataset.uuid = msg.uuid;
    const ts = el('div', `msg-ts${S.showTs ? '' : ' hidden'}`);
    ts.textContent = fmtTime(msg.timestamp);
    const details = document.createElement('details');
    details.className = 'plan-block';
    details.innerHTML = `<summary>📝 ここまでの会話の要約（Claude Code が作成。クリックで展開）</summary>`;
    const body = el('div', 'plan-block-body');
    const bodyText = el('div', 'bubble-text');
    bodyText.innerHTML = renderMd(msg.text);
    body.appendChild(bodyText);
    details.appendChild(body);
    row.appendChild(ts);
    row.appendChild(details);
    return row;
  }
  // Plan-mode injection: display as collapsible plan document, not a chat bubble
  if (msg.plan_content) {
    const row = el('div', 'msg-row');
    row.dataset.uuid = msg.uuid;
    const ts = el('div', `msg-ts${S.showTs ? '' : ' hidden'}`);
    ts.textContent = fmtTime(msg.timestamp);
    const details = document.createElement('details');
    details.className = 'plan-block';
    details.innerHTML = `<summary>📋 実装計画 (クリックで展開)</summary>`;
    const body = el('div', 'plan-block-body');
    const bodyText = el('div', 'bubble-text');
    bodyText.innerHTML = renderMd(msg.plan_content);
    body.appendChild(bodyText);
    details.appendChild(body);
    row.appendChild(ts);
    row.appendChild(details);
    return row;
  }

  const row = el('div', `msg-row ${msg.role}`);
  row.dataset.uuid = msg.uuid;

  // Timestamp
  const ts = el('div', `msg-ts${S.showTs ? '' : ' hidden'}`);
  ts.textContent = fmtTime(msg.timestamp);

  // Bubble
  const bubble = el('div', 'bubble');

  // Main text
  if (msg.text) {
    const textEl = el('div', 'bubble-text');
    const collapseChars = S.cfg.collapse_chars ?? 600;
    const collapseLines = S.cfg.collapse_lines ?? 15;
    const previewChars  = S.cfg.preview_chars  ?? 300;
    const lineCount = (msg.text.match(/\n/g) || []).length;
    const shouldCollapse = msg.text.length > collapseChars || lineCount > collapseLines;
    if (shouldCollapse) {
      const preview = el('div', 'bubble-text');
      preview.innerHTML = renderMd(msg.text.slice(0, previewChars)) + '…';
      bubble.appendChild(preview);
      const details = document.createElement('details');
      details.className = 'msg-collapse';
      details.innerHTML = `<summary>▼ 続きを見る (${lineCount}行 / ${msg.text.length}文字)</summary>`;
      // 全文は開いたときに初めて描く（閉じたままの長文まで Markdown と数式を組むと重い）
      const full = el('div', 'bubble-text');
      details.appendChild(full);
      // 下部の「折りたたむ」ボタン
      const collapseBtn = el('div', 'collapse-bottom-btn');
      collapseBtn.textContent = '▲ 折りたたむ';
      collapseBtn.addEventListener('click', () => {
        details.open = false;
        bubble.scrollIntoView({ block: 'start' });
      });
      details.appendChild(collapseBtn);
      // 展開時はプレビューを隠してバブル先頭へ、閉じたら戻す
      details._fill = () => {
        if (!full.dataset.done) { full.innerHTML = renderMd(msg.text); full.dataset.done = '1'; }
      };
      details.addEventListener('toggle', () => {
        if (details.open) details._fill();
        preview.style.display = details.open ? 'none' : '';
        if (details.open) bubble.scrollIntoView({ block: 'start' });
      });
      bubble.appendChild(details);
    } else {
      textEl.innerHTML = renderMd(msg.text);
      bubble.appendChild(textEl);
    }
  }

  // Thinking blocks
  if (S.cfg.show_thinking !== false) {
    for (const think of (msg.thinking || [])) {
      if (!think) continue;
      const d = document.createElement('details');
      d.className = 'thinking-block';
      d.innerHTML = `<summary class="thinking-summary">🤔 思考プロセス (${think.length}文字)</summary>`;
      const tc = el('div', 'thinking-content');
      tc.textContent = think;
      d.appendChild(tc);
      bubble.appendChild(d);
    }
  }

  // Tool chips
  if (S.cfg.show_tool_chips !== false && msg.tool_uses && msg.tool_uses.length) {
    const chips = el('div', 'tool-chips');
    for (const tu of msg.tool_uses) {
      const chip = el('div', 'tool-chip');
      chip.title = tu.description || tu.name;
      chip.innerHTML = `<span class="tool-icon">${toolIcon(tu.name)}</span>${esc(tu.description ? tu.description.slice(0,40) : tu.name)}`;
      chips.appendChild(chip);
    }
    bubble.appendChild(chips);
  }

  // Images
  if (msg.images && msg.images.length) {
    const imgRow = el('div', 'msg-images');
    for (const img of msg.images) {
      const im = document.createElement('img');
      im.src = `data:${img.media_type};base64,${img.data}`;
      im.alt = '画像';
      im.addEventListener('click', () => openLightbox(im.src));
      imgRow.appendChild(im);
    }
    bubble.appendChild(imgRow);
  }

  // バブルに表示する内容が何もなければ行ごとスキップ
  if (!bubble.hasChildNodes()) return null;

  // Toolbar (star / memo)
  const toolbar = el('div', 'msg-toolbar');
  const msgMeta = (S.meta.messages || {})[msg.uuid] || msg.meta || {};
  const starBtn = el('button', `tbtn${msgMeta.starred ? ' active' : ''}`);
  starBtn.textContent = msgMeta.starred ? '⭐' : '☆';
  starBtn.title = 'スター';
  starBtn.addEventListener('click', () => toggleMessageStar(msg.uuid, starBtn));
  const copyBtn = el('button', 'tbtn');
  copyBtn.textContent = '📋';
  copyBtn.title = 'テキストをコピー';
  copyBtn.addEventListener('click', async () => {
    const parts = [];
    if (msg.text) parts.push(msg.text);
    for (const t of (msg.thinking || [])) { if (t) parts.push(t); }
    for (const tu of (msg.tool_uses || [])) {
      const desc = tu.description || tu.name;
      parts.push(`[${tu.name}] ${desc}`);
    }
    const text = parts.join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
      document.body.appendChild(ta); ta.select(); document.execCommand('copy');
      document.body.removeChild(ta);
    }
    copyBtn.textContent = '✓';
    setTimeout(() => copyBtn.textContent = '📋', 1500);
  });
  const memoBtn = el('button', 'tbtn');
  memoBtn.textContent = '📝';
  memoBtn.title = 'メモ・タグ';
  memoBtn.addEventListener('click', () => openMemo('message', msg.uuid, msgMeta));
  toolbar.appendChild(copyBtn);
  toolbar.appendChild(starBtn);
  toolbar.appendChild(memoBtn);

  row.appendChild(ts);
  row.appendChild(bubble);
  row.appendChild(toolbar);
  return row;
}

function toolIcon(name) {
  const icons = { Read:'📖', Write:'💾', Edit:'✏️', Bash:'💻', Glob:'🗂️', Grep:'🔍',
    WebFetch:'🌐', WebSearch:'🌐', Agent:'🤖', TodoWrite:'📋', NotebookEdit:'📓',
    NotebookRead:'📓', TaskOutput:'📤' };
  return icons[name] || '🔧';
}

// ── 数式 (KaTeX) ──
const _esc = s => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');

// $…$ は履歴中の `$PATH` / `$100 と $200` を数式と誤認しないよう厳格に判定する:
//   ・開き $ の直後・閉じ $ の直前に空白を許さない
//   ・前後が単語構成文字 / $ の場合は不成立（US$5、$1$2 など）
//   ・中身に改行と裸の $ を含まない
const RE_MATH_DOLLAR = /(?<![\w$])\$(?!\s)((?:\\.|[^\\$\n])+?)(?<![\s\\])\$(?![\w$])/g;

// 中身が数字と区切り記号だけなら通貨表記とみなして数式にしない（$100$ 等）
const _isMathy = tex => !/^[\d\s.,]+$/.test(tex);

function _renderMath(tex, displayMode) {
  // KaTeX が読み込めていない場合はソースをそのまま見せる（黙って消さない）
  if (typeof katex === 'undefined') {
    const tag = displayMode ? 'div' : 'span';
    return `<${tag} class="math-raw">${_esc(tex)}</${tag}>`;
  }
  try {
    return katex.renderToString(tex.trim(), {
      displayMode,
      throwOnError: false,   // 構文エラーは赤字でソース表示（例外にしない）
      errorColor: '#d33',
      strict: 'ignore',      // \text{} 内の日本語などで警告を出さない
      trust: false,          // \href / \htmlClass 等の危険なコマンドを無効化
    });
  } catch (e) {
    const tag = displayMode ? 'div' : 'span';
    return `<${tag} class="math-raw">${_esc(tex)}</${tag}>`;
  }
}

// インラインコードと数式をプレースホルダへ退避する。
// HTMLエスケープや **/* のインライン変換より必ず前に呼ぶこと
// （TeX ソースをエスケープしてはならず、$a * b * c$ を <em> 化されても困るため）。
function _protect(text, save) {
  return text
    // ① インラインコード: 中の $ や \( を数式扱いさせない
    .replace(/`([^`\n]+)`/g, (_, c) => save(`<code>${_esc(c)}</code>`))
    // ② ディスプレイ数式
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => save(_renderMath(t, true)))
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, t) => save(_renderMath(t, true)))
    // ③ インライン数式
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, t) => save(_renderMath(t, false)))
    .replace(RE_MATH_DOLLAR, (m, t) => _isMathy(t) ? save(_renderMath(t, false)) : m)
    // ④ 残った \$ はリテラルの $
    .replace(/\\\$/g, '$');
}

// ── Markdown renderer ──
function renderMd(text) {
  if (!text) return '';

  const saved = [];
  const save = html => { const i = saved.length; saved.push(html); return `\x00${i}\x00`; };
  const isSaved = s => /^\x00\d+\x00$/.test(s);

  // Normalize line endings (\r\n → \n)
  let s = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  // ① テーブル・コードブロックを先に退避（内部の改行・HTMLを保護）
  const rawLines = s.split('\n');
  const out = [];
  let i = 0;
  while (i < rawLines.length) {
    // テーブル
    if (i + 1 < rawLines.length
        && /^\|.+\|/.test(rawLines[i])
        && /^\|[\s|:\-]+\|/.test(rawLines[i + 1])) {
      const tbl = [rawLines[i], rawLines[i + 1]]; i += 2;
      while (i < rawLines.length && /^\|.+\|/.test(rawLines[i])) tbl.push(rawLines[i++]);
      out.push(save(_renderTable(tbl)));
    } else {
      out.push(rawLines[i++]);
    }
  }
  s = out.join('\n');

  // ② コードブロックを退避（先にHTMLエスケープして \n を保護）
  s = s.replace(/```[\w]*\n?([\s\S]*?)```/g, (_, c) => {
    const escaped = c.trimEnd().replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    return save(`<div class="code-wrap"><button class="code-copy-btn">コピー</button><pre><code>${escaped}</code></pre></div>`);
  });

  // ③ インラインコード・数式を退避（エスケープ前にやる必要がある）
  s = _protect(s, save);

  // ④ 残りをHTMLエスケープ（プレースホルダの \x00 は影響を受けない）
  s = s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');

  // ⑤ インライン要素
  s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__(.+?)__/g, '<strong>$1</strong>');
  s = s.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');

  // ⑥ 行単位でブロック要素を処理（見出し・リスト・段落を正しく分離）
  const parts = [];
  let paraLines = [];
  let listItems = [];
  let listOrdered = false;

  const flushPara = () => {
    const t = paraLines.join('<br>').trim();
    if (t) parts.push(`<p>${t}</p>`);
    paraLines = [];
  };
  const flushList = () => {
    if (!listItems.length) return;
    const tag = listOrdered ? 'ol' : 'ul';
    parts.push(`<${tag}>${listItems.join('')}</${tag}>`);
    listItems = [];
  };

  for (const line of s.split('\n')) {
    const t = line.trim();
    const h3 = t.match(/^### (.+)/), h2 = !h3 && t.match(/^## (.+)/), h1 = !h2 && !h3 && t.match(/^# (.+)/);
    const ul = t.match(/^[\*\-] (.+)/);
    const ol = t.match(/^\d+\. (.+)/);

    if (h3 || h2 || h1) {
      flushList(); flushPara();
      parts.push(h3 ? `<h3>${h3[1]}</h3>` : h2 ? `<h2>${h2[1]}</h2>` : `<h1>${h1[1]}</h1>`);
    } else if (isSaved(t)) {
      flushList(); flushPara();
      parts.push(t);
    } else if (ul) {
      flushPara();
      if (listOrdered) flushList();
      listOrdered = false;
      listItems.push(`<li>${ul[1]}</li>`);
    } else if (ol) {
      flushPara();
      if (!listOrdered) flushList();
      listOrdered = true;
      listItems.push(`<li>${ol[1]}</li>`);
    } else if (!t) {
      flushList(); flushPara();
    } else {
      flushList();
      paraLines.push(t);
    }
  }
  flushList();
  flushPara();

  // ⑦ プレースホルダ復元
  return parts.join('').replace(/\x00(\d+)\x00/g, (_, i) => saved[+i]);
}

function _renderTable(lines) {
  const parseRow = l => l.replace(/^\||\|$/g,'').split('|').map(c => c.trim());
  const header = parseRow(lines[0]);
  const sep    = parseRow(lines[1]);
  if (!sep.every(c => /^:?-+:?$/.test(c))) {
    // セパレータ行が不正なら plain text で返す
    return lines.map(l => l.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')).join('<br>');
  }
  const aligns = sep.map(c =>
    (c.startsWith(':') && c.endsWith(':')) ? 'center' :
    c.endsWith(':') ? 'right' : 'left');
  // セル内テキストをエスケープ＋インラインマークアップだけ処理。
  // プレースホルダは呼び出し元 (renderMd) のものと混ざらないようセル単位で完結させる
  // ——復元は最後に1パスしか走らないため、入れ子にすると復元漏れになる。
  const ec = c => {
    const cellSaved = [];
    const save = h => { const i = cellSaved.length; cellSaved.push(h); return `\x00${i}\x00`; };
    return _protect(c, save)
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
      .replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g,'<em>$1</em>')
      .replace(/\x00(\d+)\x00/g, (_, i) => cellSaved[+i]);
  };
  let h = '<div class="md-table-wrap"><table class="md-table"><thead><tr>';
  header.forEach((c,i) => h += `<th style="text-align:${aligns[i]||'left'}">${ec(c)}</th>`);
  h += '</tr></thead><tbody>';
  lines.slice(2).forEach(l => {
    const cells = parseRow(l);
    if (!cells.length) return;
    h += '<tr>';
    header.forEach((_,i) => h += `<td style="text-align:${aligns[i]||'left'}">${ec(cells[i]||'')}</td>`);
    h += '</tr>';
  });
  return h + '</tbody></table></div>';
}

// ── Star / Memo ──
async function toggleMessageStar(uuid, btn) {
  const existing = (S.meta.messages || {})[uuid] || {};
  const meta = {
    ...existing,
    starred: !existing.starred,
    project_id: existing.project_id || S.currentProject,
    session_id: existing.session_id || S.currentSession,
  };
  await post('/api/meta/message', { uuid, meta });
  S.meta.messages = S.meta.messages || {};
  S.meta.messages[uuid] = meta;
  btn.textContent = meta.starred ? '⭐' : '☆';
  btn.classList.toggle('active', !!meta.starred);
}

function openMemo(type, key, currentMeta) {
  S.memoTarget = { type, key, currentMeta };
  document.getElementById('memo-textarea').value = currentMeta.memo || '';
  document.getElementById('tag-input').value = (currentMeta.tags || []).join(', ');
  document.getElementById('memo-modal').classList.add('open');
}

async function saveMemo() {
  const { type, key } = S.memoTarget;
  const memo = document.getElementById('memo-textarea').value.trim();
  const tagsRaw = document.getElementById('tag-input').value;
  const tags = tagsRaw.split(',').map(t => t.trim()).filter(Boolean);
  const existingMeta = type === 'session'
    ? (S.meta.sessions || {})[key] || {}
    : type === 'project'
    ? (S.meta.projects || {})[key] || {}
    : (S.meta.messages || {})[key] || {};
  const newMeta = { ...existingMeta, memo, tags };

  if (type === 'project') {
    await post('/api/meta/project', { project_id: key, meta: newMeta });
    S.meta.projects = S.meta.projects || {};
    S.meta.projects[key] = newMeta;
    renderProjects();
  } else if (type === 'session') {
    const [projId, sessId] = key.split('/', 2);
    // If key is already "projId/sessId" format:
    await post('/api/meta/session', { project_id: projId, session_id: sessId, meta: newMeta });
    S.meta.sessions = S.meta.sessions || {};
    S.meta.sessions[key] = newMeta;
    // Re-render session list
    refreshSessionMeta(key, newMeta);
  } else {
    const existingMsg = (S.meta.messages || {})[key] || {};
    const msgMeta = {
      ...newMeta,
      project_id: existingMsg.project_id || S.currentProject,
      session_id: existingMsg.session_id || S.currentSession,
    };
    await post('/api/meta/message', { uuid: key, meta: msgMeta });
    S.meta.messages = S.meta.messages || {};
    S.meta.messages[key] = msgMeta;
  }
  document.getElementById('memo-modal').classList.remove('open');
}

// ── Project context menu ──
let _ctxProjId = null, _ctxProjCwd = null, _ctxProjMeta = null, _ctxNameSpan = null;
function openProjContextMenu(e, projId, cwd, projMeta, nameSpan) {
  _ctxProjId = projId; _ctxProjCwd = cwd; _ctxProjMeta = projMeta; _ctxNameSpan = nameSpan;
  document.getElementById('ctx-star').textContent = projMeta.starred ? '⭐ スターを外す' : '☆ スター';
  document.getElementById('ctx-hide').textContent = projMeta.hidden ? '👁 再表示' : '🙈 非表示にする';
  const menu = document.getElementById('ctx-menu');
  menu.style.left = Math.min(e.clientX, window.innerWidth - 180) + 'px';
  menu.style.top  = Math.min(e.clientY, window.innerHeight - 80) + 'px';
  menu.classList.add('open');
}
function closeProjContextMenu() {
  document.getElementById('ctx-menu').classList.remove('open');
}
document.getElementById('ctx-star').addEventListener('click', async () => {
  closeProjContextMenu();
  const newMeta = { ..._ctxProjMeta, starred: !_ctxProjMeta.starred };
  await post('/api/meta/project', { project_id: _ctxProjId, meta: newMeta });
  S.meta.projects = S.meta.projects || {};
  S.meta.projects[_ctxProjId] = newMeta;
  renderProjects();
});
document.getElementById('ctx-memo').addEventListener('click', () => {
  closeProjContextMenu();
  openMemo('project', _ctxProjId, _ctxProjMeta);
});
document.getElementById('ctx-label').addEventListener('click', () => {
  closeProjContextMenu();
  const nameSpan = _ctxNameSpan;
  const projId = _ctxProjId, projMeta = _ctxProjMeta;
  const input = el('input', 'proj-name-edit');
  input.value = projMeta.label || shortPath(_ctxProjCwd);
  input.placeholder = shortPath(_ctxProjCwd);
  nameSpan.replaceWith(input);
  input.focus(); input.select();
  const commit = async () => {
    const newLabel = input.value.trim();
    const newMeta = { ...projMeta };
    if (newLabel) newMeta.label = newLabel; else delete newMeta.label;
    await post('/api/meta/project', { project_id: projId, meta: newMeta });
    S.meta.projects = S.meta.projects || {};
    S.meta.projects[projId] = newMeta;
    renderProjects();
  };
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', ev => {
    if (ev.key === 'Enter')  { ev.preventDefault(); input.blur(); }
    if (ev.key === 'Escape') { input.removeEventListener('blur', commit); input.replaceWith(nameSpan); }
  });
});
document.getElementById('ctx-open-folder').addEventListener('click', async () => {
  closeProjContextMenu();
  await fetch(`/api/open-folder?path=${encodeURIComponent(_ctxProjCwd)}`);
});
document.getElementById('ctx-hide').addEventListener('click', async () => {
  closeProjContextMenu();
  const newMeta = { ..._ctxProjMeta, hidden: !_ctxProjMeta.hidden };
  await post('/api/meta/project', { project_id: _ctxProjId, meta: newMeta });
  S.meta.projects = S.meta.projects || {};
  S.meta.projects[_ctxProjId] = newMeta;
  renderProjects();
});
document.addEventListener('click', e => {
  if (!document.getElementById('ctx-menu').contains(e.target)) closeProjContextMenu();
  if (!document.getElementById('sess-ctx-menu').contains(e.target)) closeSessContextMenu();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeProjContextMenu(); closeSessContextMenu(); } });

// ── Session context menu ──
let _ctxSessProjId = null, _ctxSessId = null, _ctxSessMeta = null;
function openSessContextMenu(e, projId, sessId, meta) {
  _ctxSessProjId = projId; _ctxSessId = sessId; _ctxSessMeta = meta;
  document.getElementById('sess-ctx-hide').textContent = meta.hidden ? '👁 再表示' : '🙈 非表示にする';
  const menu = document.getElementById('sess-ctx-menu');
  menu.style.left = Math.min(e.clientX, window.innerWidth - 180) + 'px';
  menu.style.top  = Math.min(e.clientY, window.innerHeight - 100) + 'px';
  menu.classList.add('open');
}
function closeSessContextMenu() {
  document.getElementById('sess-ctx-menu').classList.remove('open');
}
document.getElementById('sess-ctx-hide').addEventListener('click', async () => {
  closeSessContextMenu();
  const key = `${_ctxSessProjId}/${_ctxSessId}`;
  const newMeta = { ..._ctxSessMeta, hidden: !_ctxSessMeta.hidden };
  await post('/api/meta/session', { project_id: _ctxSessProjId, session_id: _ctxSessId, meta: newMeta });
  S.meta.sessions = S.meta.sessions || {};
  S.meta.sessions[key] = newMeta;
  refreshSessionMeta(key, newMeta);
});

document.getElementById('sess-ctx-trash').addEventListener('click', () => {
  closeSessContextMenu();
  const sl = document.getElementById('sl-' + _ctxSessProjId);
  const s = JSON.parse(sl?.dataset.sessions || '[]').find(x => x.id === _ctxSessId);
  trashSessions([{ project_id: _ctxSessProjId, session_id: _ctxSessId, size: s?.size || 0 }]);
});

// ── Show hidden toggle ──
document.getElementById('btn-show-hidden').addEventListener('click', () => {
  S.showHidden = !S.showHidden;
  document.getElementById('btn-show-hidden').classList.toggle('active', S.showHidden);
  document.getElementById('btn-show-hidden').title = S.showHidden ? '非表示にした項目を隠す' : '非表示にした項目を表示する';
  renderProjects();
  document.querySelectorAll('.session-list.open').forEach(sl => {
    renderSessionList(sl, sl.id.replace('sl-', ''), S.sidebarFilter.toLowerCase());
  });
});

function refreshSessionMeta(key, newMeta) {
  const [projId, sessId] = key.split('/', 2);
  const sl = document.getElementById('sl-' + projId);
  if (!sl) return;
  const sessions = JSON.parse(sl.dataset.sessions || '[]');
  for (const s of sessions) {
    if (s.id === sessId) { s.meta = newMeta; break; }
  }
  sl.dataset.sessions = JSON.stringify(sessions);
  renderSessionList(sl, projId, S.sidebarFilter.toLowerCase());
}

// ── Scroll jump ──
document.getElementById('btn-scroll-top').addEventListener('click', () => {
  document.getElementById('chat-messages').scrollTo({ top: 0, behavior: 'smooth' });
});
document.getElementById('btn-scroll-bottom').addEventListener('click', () => {
  const el = document.getElementById('chat-messages');
  renderMore(Infinity);  // 末尾まで描いてから
  el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
});

// ── Code copy (event delegation) ──
document.getElementById('chat-messages').addEventListener('click', e => {
  if (!e.target.classList.contains('code-copy-btn')) return;
  const code = e.target.nextElementSibling?.querySelector('code')?.textContent || '';
  navigator.clipboard.writeText(code);
  e.target.textContent = '✓';
  e.target.classList.add('copied');
  setTimeout(() => { e.target.textContent = 'コピー'; e.target.classList.remove('copied'); }, 1500);
});

// Session star
document.getElementById('btn-session-star').addEventListener('click', async () => {
  if (!S.currentSession) return;
  const key = `${S.currentProject}/${S.currentSession}`;
  const existing = (S.meta.sessions || {})[key] || {};
  const newMeta = { ...existing, starred: !existing.starred,
    title: document.getElementById('session-title').textContent };
  await post('/api/meta/session', { project_id: S.currentProject, session_id: S.currentSession, meta: newMeta });
  S.meta.sessions = S.meta.sessions || {};
  S.meta.sessions[key] = newMeta;
  document.getElementById('btn-session-star').textContent = newMeta.starred ? '⭐' : '☆';
  refreshSessionMeta(key, newMeta);
});

document.getElementById('btn-session-memo').addEventListener('click', () => {
  if (!S.currentSession) return;
  const key = `${S.currentProject}/${S.currentSession}`;
  const existing = (S.meta.sessions || {})[key] || {};
  openMemo('session', key, existing);
});
document.getElementById('btn-export').addEventListener('click', () => {
  const fmt = document.getElementById('export-format').value;
  if (fmt === 'md') exportMarkdown();
  else exportHTML().catch(e => { console.error(e); alert('HTMLの保存に失敗しました: ' + e); });
});

// ── Search ──
function populateSearchScope() {
  const sel = document.getElementById('search-scope');
  for (const proj of S.projects) {
    const opt = document.createElement('option');
    opt.value = proj.id;
    const projMeta = (S.meta.projects || {})[proj.id] || {};
    opt.textContent = projMeta.label || shortPath(proj.cwd);
    sel.appendChild(opt);
  }
}

let searchTimer = null;
document.getElementById('search-input').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, 300);
});
document.getElementById('search-type').addEventListener('change', runSearch);
document.getElementById('search-scope').addEventListener('change', runSearch);

async function runSearch() {
  const q = document.getElementById('search-input').value.trim();
  const type = document.getElementById('search-type').value;
  const scope = document.getElementById('search-scope').value;
  const resultsEl = document.getElementById('search-results');
  if (!q) { resultsEl.innerHTML = '<div class="sr-empty">キーワードを入力して検索</div>'; return; }
  resultsEl.innerHTML = '<div class="sr-empty">検索中…</div>';
  const url = `/api/search?q=${encodeURIComponent(q)}&type=${type}${scope ? '&project=' + encodeURIComponent(scope) : ''}`;
  const results = await api(url);
  if (!results.length) {
    resultsEl.innerHTML = '<div class="sr-empty">一致するメッセージが見つかりませんでした</div>';
    return;
  }
  resultsEl.innerHTML = '';
  // プロジェクト → セッション → メッセージ の順に階層化
  const tree = {};
  for (const r of results) {
    const pk = r.project_id;
    const sk = r.session_id;
    if (!tree[pk]) tree[pk] = { sessions: {} };
    if (!tree[pk].sessions[sk]) tree[pk].sessions[sk] = { title: r.session_title || r.session_id, hits: [] };
    tree[pk].sessions[sk].hits.push(r);
  }
  for (const [projId, proj] of Object.entries(tree)) {
    const projMeta = (S.meta.projects || {})[projId] || {};
    const projLabel = projMeta.label || shortPath((S.projects.find(p => p.id === projId) || {}).cwd || projId);
    const sessCount = Object.keys(proj.sessions).length;
    const hitCount  = Object.values(proj.sessions).reduce((s, x) => s + x.hits.length, 0);
    const projDiv = el('div', 'sr-proj');
    const ph = el('div', 'sr-proj-header');
    ph.innerHTML = `📁 ${esc(projLabel)} <span style="opacity:.6;font-weight:400">${sessCount}セッション · ${hitCount}件</span>`;
    projDiv.appendChild(ph);
    for (const [sessId, sess] of Object.entries(proj.sessions)) {
      const sessDiv = el('div', 'sr-sess');
      const sh = el('div', 'sr-sess-header');
      const sessMeta = (S.meta.sessions || {})[`${projId}/${sessId}`] || {};
      const sessStarIcon = sessMeta.starred ? '⭐ ' : '';
      sh.textContent = `📄 ${sessStarIcon}${sess.title}  (${sess.hits.length}件)`;
      sh.addEventListener('click', async () => {
        document.getElementById('search-panel').classList.remove('open');
        await loadSession(projId, sessId);
      });
      sessDiv.appendChild(sh);
      for (const r of sess.hits) {
        const item = el('div', 'sr-item');
        item.innerHTML = `
          <div class="sr-snippet">${esc(r.snippet)}</div>
          <div class="sr-role">${r.role === 'user' ? '👤 あなた' : '🤖 Claude'} · ${fmtTime(r.timestamp)}</div>
        `;
        item.addEventListener('click', async () => {
          document.getElementById('search-panel').classList.remove('open');
          await loadSession(r.project_id, r.session_id);
          setTimeout(() => {
            const msgEl = revealMessage(r.uuid);
            if (msgEl) { msgEl.scrollIntoView({ behavior: 'smooth', block: 'center' }); msgEl.style.outline = '2px solid var(--accent)'; setTimeout(() => msgEl.style.outline = '', 2000); }
          }, 300);
        });
        sessDiv.appendChild(item);
      }
      projDiv.appendChild(sessDiv);
    }
    resultsEl.appendChild(projDiv);
  }
}

// ── Starred panel ──
async function openStarredPanel() {
  const starred = await api('/api/starred');
  const body = document.getElementById('starred-body');
  body.innerHTML = '';

  if (starred.sessions.length) {
    const h = el('div', 'starred-section-title'); h.textContent = 'スター付きセッション';
    body.appendChild(h);
    for (const s of starred.sessions) {
      const item = el('div', 'starred-item');
      const sessTitle = s.title || s.session_id;
      const projMeta = (S.meta.projects || {})[s.project_id] || {};
      const projLabel = projMeta.label || shortPath((S.projects.find(p => p.id === s.project_id) || {}).cwd || s.project_id);
      const tags = (s.tags || []).map(t => `<span class="tag-chip">${esc(t)}</span>`).join('');
      item.innerHTML = `
        <div class="starred-item-title">⭐ ${esc(sessTitle)}</div>
        <div class="starred-item-meta">📁 ${esc(projLabel)}</div>
        ${s.memo ? `<div class="starred-item-meta">📝 ${esc(s.memo)}</div>` : ''}
        ${tags ? `<div class="starred-tags">${tags}</div>` : ''}
      `;
      item.addEventListener('click', async () => {
        document.getElementById('starred-panel').classList.remove('open');
        await loadSession(s.project_id, s.session_id);
      });
      body.appendChild(item);
    }
  }
  if (starred.messages.length) {
    const h = el('div', 'starred-section-title'); h.textContent = 'スター付きメッセージ';
    body.appendChild(h);
    for (const m of starred.messages) {
      const item = el('div', 'starred-item');
      const canNav = m.project_id && m.session_id;
      item.innerHTML = `
        <div class="starred-item-title">⭐ ${esc(m.memo || m.uuid.slice(0,8) + '…')}</div>
        ${m.session_id ? `<div class="starred-item-meta">📁 ${esc(m.session_id.slice(0,8))}…</div>` : ''}
        ${!canNav ? '<div class="starred-item-meta" style="opacity:.6">※ 再スターで位置を記録できます</div>' : ''}
      `;
      if (canNav) {
        item.addEventListener('click', async () => {
          document.getElementById('starred-panel').classList.remove('open');
          await loadSession(m.project_id, m.session_id);
          setTimeout(() => {
            const target = revealMessage(m.uuid);
            if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }, 100);
        });
      }
      body.appendChild(item);
    }
  }
  if (!starred.sessions.length && !starred.messages.length) {
    body.innerHTML = '<div style="padding:20px;text-align:center;color:var(--text-muted);font-size:13px">スター付きアイテムがありません</div>';
  }
  document.getElementById('starred-panel').classList.add('open');
}

// ── Memory panel ──
// memory（~/.claude/projects/<p>/memory/*.md）と、それを Write / Edit した会話。索引は SessionVault が作る
const MEM = { data: null };

function projLabelOf(pid) {
  const projMeta = (S.meta.projects || {})[pid] || {};
  return projMeta.label || shortPath((S.projects.find(p => p.id === pid) || {}).cwd || pid);
}

async function openMemoryPanel() {
  MEM.data = await api('/api/memory');
  renderMemoryList();
  document.getElementById('memory-panel').classList.add('open');
}

function closeMemoryPanel() {
  document.getElementById('memory-panel').classList.remove('open');
}

function renderMemoryList() {
  const body = document.getElementById('memory-body');
  const d = MEM.data;
  document.getElementById('memory-title').textContent = '🧠 メモリ';
  body.innerHTML = '';
  if (!d.vault) {
    body.appendChild(textEl('div', 'starred-item-meta',
      'SessionVault を使っていないので、どの会話で書いたかは出せません（設定 → バックアップ）'));
  } else if (!d.generated) {
    body.appendChild(textEl('div', 'starred-item-meta', '索引はまだありません。次のバックアップのあとに出ます'));
  }
  if (!d.items.length) {
    body.innerHTML += '<div style="padding:20px;text-align:center;color:var(--text-muted);font-size:13px">memory がありません</div>';
    return;
  }
  let last = null;
  for (const it of d.items) {
    if (it.project !== last) {
      last = it.project;
      body.appendChild(textEl('div', 'starred-section-title', '📁 ' + projLabelOf(it.project)));
    }
    const item = el('div', 'starred-item');
    const state = it.exists ? '' : '<span class="memory-gone">（消えています。保管庫の版を表示）</span>';
    const n = it.writes.length;
    const latest = n ? it.writes[n - 1].timestamp : null;
    item.innerHTML = `
      <div class="starred-item-title">${esc(it.name)} ${state}</div>
      <div class="starred-item-meta">${n ? `書いた会話 ${new Set(it.writes.map(w => w.session)).size} 件・書き込み ${n} 回・最後 ${esc(fmtTime(latest))}` : '書いた会話は不明'}</div>`;
    item.addEventListener('click', () => openMemoryDetail(it));
    body.appendChild(item);
  }
}

function fmtTime(ts) {
  return ts ? new Date(ts).toLocaleString() : '';
}

async function openMemoryDetail(it) {
  const body = document.getElementById('memory-body');
  document.getElementById('memory-title').textContent = `🧠 ${it.name}`;
  body.innerHTML = '';
  const back = el('button', 'memory-back');
  back.textContent = '← 一覧へ';
  back.addEventListener('click', renderMemoryList);
  body.appendChild(back);
  body.appendChild(textEl('div', 'starred-item-meta', '📁 ' + projLabelOf(it.project)));

  const r = await fetch(`/api/memory/file?key=${encodeURIComponent(it.key)}`);
  const pre = el('div', 'memory-text');
  if (r.ok) {
    const f = await r.json();
    pre.textContent = (f.from_backup ? '（保管庫の版）\n' : '') + f.text;
  } else {
    pre.textContent = '本文が見つかりません';
  }
  body.appendChild(pre);

  body.appendChild(textEl('div', 'starred-section-title', `書いた会話（${it.writes.length}）`));
  // 新しい順。同じ会話の書き込みはまとめる
  const bySession = new Map();
  for (const w of [...it.writes].reverse()) {
    const k = `${w.project}/${w.session}`;
    if (!bySession.has(k)) bySession.set(k, { ...w, times: [] });
    bySession.get(k).times.push(`${w.tool}${w.ok ? '' : '（失敗）'} ${fmtTime(w.timestamp)}`);
  }
  // 会話のタイトルはプロジェクトごとのセッション一覧から引く
  const titles = {};
  await Promise.all([...new Set([...bySession.values()].map(w => w.project))].map(async pid => {
    for (const s of await api(`/api/sessions?project=${encodeURIComponent(pid)}`)) titles[`${pid}/${s.id}`] = s.title;
  }));
  for (const w of bySession.values()) {
    const item = el('div', 'starred-item');
    const title = titles[`${w.project}/${w.session}`] || `${w.session.slice(0, 8)}…（見つかりません）`;
    item.innerHTML = `
      <div class="starred-item-title">💬 ${esc(title)}${w.subagent ? '（サブエージェント）' : ''}</div>
      <div class="starred-item-meta">📁 ${esc(projLabelOf(w.project))}</div>
      <div class="starred-item-meta">${w.times.map(esc).join('<br>')}</div>`;
    item.addEventListener('click', async () => {
      closeMemoryPanel();
      await loadSession(w.project, w.session);
    });
    body.appendChild(item);
  }
  if (!it.writes.length) {
    body.appendChild(textEl('div', 'starred-item-meta', '索引に書き込みの記録がありません（手で書いたか、索引より前のもの）'));
  }
}

document.getElementById('btn-memory').addEventListener('click', openMemoryPanel);
document.getElementById('btn-memory-close').addEventListener('click', closeMemoryPanel);
document.getElementById('memory-panel').addEventListener('click', e => {
  if (e.target === document.getElementById('memory-panel')) closeMemoryPanel();
});

// ── Prev / Next session ──
document.getElementById('btn-prev-session').addEventListener('click', () => {
  if (!S.currentProject) return;
  const sl = document.getElementById('sl-' + S.currentProject);
  if (!sl) return;
  const sessions = JSON.parse(sl.dataset.sessions || '[]');
  const idx = sessions.findIndex(x => x.id === S.currentSession);
  if (idx > 0) loadSession(S.currentProject, sessions[idx - 1].id);
});
document.getElementById('btn-next-session').addEventListener('click', () => {
  if (!S.currentProject) return;
  const sl = document.getElementById('sl-' + S.currentProject);
  if (!sl) return;
  const sessions = JSON.parse(sl.dataset.sessions || '[]');
  const idx = sessions.findIndex(x => x.id === S.currentSession);
  if (idx >= 0 && idx < sessions.length - 1) loadSession(S.currentProject, sessions[idx + 1].id);
});

// ── Sidebar filter ──
document.getElementById('sidebar-search').addEventListener('input', e => {
  S.sidebarFilter = e.target.value;
  document.querySelectorAll('.session-list.open').forEach(sl => {
    const projId = sl.id.replace('sl-', '');
    renderSessionList(sl, projId, S.sidebarFilter.toLowerCase());
  });
});

// ── Event listeners ──
document.getElementById('btn-theme').addEventListener('click', () => {
  S.theme = S.theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('theme', S.theme);
  applyTheme();
});
document.getElementById('btn-ts').addEventListener('click', () => {
  S.showTs = !S.showTs;
  localStorage.setItem('showTs', S.showTs);
  applyTsBtn();
});
document.getElementById('btn-font-up').addEventListener('click', () => {
  S.fontSize = Math.min(22, S.fontSize + 1);
  localStorage.setItem('fontSize', S.fontSize);
  applyFontSize();
});
document.getElementById('btn-font-down').addEventListener('click', () => {
  S.fontSize = Math.max(10, S.fontSize - 1);
  localStorage.setItem('fontSize', S.fontSize);
  applyFontSize();
});
document.getElementById('font-select').addEventListener('change', e => {
  S.fontKey = e.target.value;
  localStorage.setItem('fontKey', S.fontKey);
  applyFont();
});
function openSearchPanel() {
  document.getElementById('search-panel').classList.add('open');
  const inp = document.getElementById('search-input');
  setTimeout(() => {
    inp.focus();
    if (inp.value.trim()) runSearch();
  }, 50);
}
document.getElementById('btn-search').addEventListener('click', openSearchPanel);
document.getElementById('btn-search-close').addEventListener('click', () => {
  document.getElementById('search-panel').classList.remove('open');
});
document.getElementById('search-panel').addEventListener('click', e => {
  if (e.target === document.getElementById('search-panel')) document.getElementById('search-panel').classList.remove('open');
});
document.getElementById('btn-starred').addEventListener('click', openStarredPanel);
document.getElementById('btn-help').addEventListener('click', () => {
  document.getElementById('help-modal').classList.toggle('open');
});
document.getElementById('btn-starred-close').addEventListener('click', () => {
  document.getElementById('starred-panel').classList.remove('open');
});
document.getElementById('starred-panel').addEventListener('click', e => {
  if (e.target === document.getElementById('starred-panel')) document.getElementById('starred-panel').classList.remove('open');
});
document.getElementById('btn-memo-cancel').addEventListener('click', () => {
  document.getElementById('memo-modal').classList.remove('open');
});
document.getElementById('btn-memo-save').addEventListener('click', saveMemo);
document.getElementById('lightbox').addEventListener('click', () => {
  document.getElementById('lightbox').classList.remove('open');
});

// ── Settings ──
// ビューアの設定（settings.json）。restart: true はビューアの再起動まで効かない
const VIEWER_FIELDS = [
  { group: '表示', key: 'collapse_lines', label: 'この行数を超えたら折りたたむ', type: 'int' },
  { group: '表示', key: 'collapse_chars', label: 'この文字数を超えたら折りたたむ', type: 'int' },
  { group: '表示', key: 'preview_chars', label: '折りたたみ時に見せる文字数', type: 'int' },
  { group: '表示', key: 'show_thinking', label: '思考プロセスを表示', type: 'bool' },
  { group: '表示', key: 'show_tool_chips', label: 'ツール呼び出しを表示', type: 'bool' },
  { group: '検索', key: 'max_search_results', label: '検索結果の最大件数', type: 'int' },
  { group: 'バックアップ', key: 'archive_enabled', label: 'セッションのバックアップを取る', type: 'bool', restart: true },
  { group: 'バックアップ', key: 'sessionvault_src', label: 'SessionVault の src フォルダ', type: 'str', restart: true,
    placeholder: '空なら同梱の vendor/SessionVault/src',
    help: '読み込めればバックアップを SessionVault に任せる（サブエージェント・memory も残り、前の版が世代として残る）。保存先は SessionVault の設定に従う' },
  { group: 'バックアップ', key: 'sessionvault_config', label: 'SessionVault の設定ファイル', type: 'str', restart: true,
    placeholder: '空なら SessionVault のリポジトリ直下の sessionvault.json',
    help: '単体で動かしている SessionVault と同じ保管庫を使うときは、その sessionvault.json を書く。設定に vault が無ければ、この設定ファイルの隣の vault/ を使う' },
  { group: 'バックアップ', key: 'archive_dir', label: '保存先（内蔵のバックアップ）', type: 'str', restart: true,
    placeholder: '~/.claude/chat-viewer-archive', help: '空なら ~/.claude/chat-viewer-archive。SessionVault を使うときも、前に写したものはここから読む' },
  { group: 'バックアップ', key: 'archive_interval_min', label: 'バックアップの間隔（分）', type: 'int', restart: true },
  { group: 'scratchpad の掃除', key: 'scratch_keep_days', label: 'この日数書かれていないものを消す', type: 'int', min: 0,
    help: 'Claude Code がセッションごとに作る一時フォルダ（途中の画像やスクリプト）。Claude Code は自分では消さない。0 なら消さない' },
  { group: 'scratchpad の掃除', key: 'scratch_dir', label: '場所', type: 'str',
    placeholder: '空なら %TEMP%\\claude', help: 'この下の s\\<番号>\\ と <16 進>\\<セッション ID>\\ だけを消す' },
  { group: '起動', key: 'port', label: 'ポート番号', type: 'int', restart: true },
  { group: '起動', key: 'auto_open_browser', label: '起動時にブラウザを開く', type: 'bool', restart: true },
];

const SET = { tab: 'viewer', data: null };

function textEl(tag, cls, text) {
  const e = el(tag, cls);
  e.textContent = text;
  return e;
}

async function openSettings() {
  [SET.data, SET.backup, SET.scratch] = await Promise.all([api('/api/config'), api('/api/backup-status'), api('/api/scratch-status')]);
  setSettingsStatus('');
  document.getElementById('settings-modal').classList.add('open');
  renderSettingsTab();
}

function closeSettings() {
  document.getElementById('settings-modal').classList.remove('open');
}

function setSettingsStatus(msg, isError = false) {
  const s = document.getElementById('settings-status');
  s.textContent = msg;
  s.classList.toggle('error', isError);
}

function renderSettingsTab() {
  document.querySelectorAll('.settings-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === SET.tab));
  const body = document.getElementById('settings-body');
  body.innerHTML = '';
  document.getElementById('btn-settings-save').style.display = SET.tab === 'raw' ? 'none' : '';
  if (SET.tab === 'viewer') renderViewerSettings(body);
  else if (SET.tab === 'claude') renderClaudeSettings(body);
  else renderRawSettings(body);
}

// 1 行ぶんの入力欄を作る。input.dataset.orig に元の値を持たせ、保存時に変わったものだけ送る
function settingRow(body, f, value, input) {
  const row = el('div', 'set-row');
  const label = document.createElement('label');
  label.innerHTML = esc(f.label)
    + (f.restart ? '<span class="set-restart">再起動後に反映</span>' : '')
    + (f.help ? `<span class="set-help">${esc(f.help)}</span>` : '');
  input.dataset.key = f.key;
  input.dataset.orig = JSON.stringify(value ?? null);
  input.addEventListener('input', () => input.classList.toggle('changed', JSON.stringify(readSettingInput(input)) !== input.dataset.orig));
  row.append(label, input);
  body.appendChild(row);
}

function makeInput(type, value, opts = {}) {
  let input;
  if (type === 'bool') {
    input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = !!value;
  } else if (type === 'int') {
    input = document.createElement('input');
    input.type = 'number';
    input.min = opts.min ?? 1;
    input.value = value ?? '';
    if (opts.placeholder) input.placeholder = opts.placeholder;
  } else {
    input = document.createElement('input');
    input.type = 'text';
    input.value = value ?? '';
    if (opts.placeholder) input.placeholder = opts.placeholder;
  }
  input.dataset.type = type;
  return input;
}

// 入力欄の値を JSON の値に戻す。空欄・「既定」は null（Claude Code 側では項目を消す）
function readSettingInput(input) {
  const t = input.dataset.type;
  if (t === 'bool') return input.checked;
  if (t === 'tri') return input.value === '' ? null : input.value === 'true';
  if (t === 'int') return input.value === '' ? null : Number(input.value);
  if (t === 'enum') return input.value === '' ? null : input.value;
  return input.value;
}

function groupHeader(body, group, state) {
  if (state.last === group) return;
  state.last = group;
  body.appendChild(textEl('div', 'set-group', group));
}

function renderViewerSettings(body) {
  const v = SET.data.viewer;
  body.appendChild(textEl('div', 'set-path', `保存先: ${v.path}`));
  const state = {};
  for (const f of VIEWER_FIELDS) {
    groupHeader(body, f.group, state);
    settingRow(body, f, v.values[f.key], makeInput(f.type, v.values[f.key], f));
  }
  const b = SET.backup;
  if (b && b.engine) {
    body.appendChild(textEl('div', 'set-group', 'バックアップの状況'));
    body.appendChild(textEl('div', 'set-note',
      `${b.engine} / ${b.store}\n最後の実行: ${b.last_run ? new Date(b.last_run).toLocaleString() : 'まだ'}（${b.summary || '—'}）`));
    for (const e of (b.errors || []).slice(0, 5)) body.appendChild(textEl('div', 'set-note memory-gone', e));
  }
  const c = SET.scratch;
  if (c && c.root) {
    body.appendChild(textEl('div', 'set-group', 'scratchpad の掃除の状況'));
    body.appendChild(textEl('div', 'set-note',
      `${c.root}\n最後の実行: ${c.last_run ? new Date(c.last_run).toLocaleString() : 'まだ'}（${c.summary || '—'}）`));
    for (const e of (c.errors || []).slice(0, 5)) body.appendChild(textEl('div', 'set-note memory-gone', e));
  }
}

function renderClaudeSettings(body) {
  const c = SET.data.claude;
  body.appendChild(textEl('div', 'set-path', `保存先: ${c.path}`));
  body.appendChild(textEl('div', 'set-note',
    'ここに無い項目（permissions / hooks / env など）はファイルに書かれたまま残ります。変更は次に起動する Claude Code から効きます。'));
  if (c.error) body.appendChild(textEl('div', 'set-note', c.error));
  const state = {};
  for (const [key, spec] of Object.entries(c.fields)) {
    groupHeader(body, spec.group, state);
    const value = c.values[key];
    const f = { ...spec, key };
    let input;
    if (spec.type === 'int') {
      input = makeInput('int', value, { min: spec.min, placeholder: `既定 ${spec.default}` });
    } else {
      // bool も「既定 / オン / オフ」の 3 択にして、項目を消して既定に戻せるようにする
      input = document.createElement('select');
      const opts = spec.type === 'bool'
        ? [['true', 'オン'], ['false', 'オフ']]
        : spec.values.map(x => [x, x]);
      if (spec.type === 'enum' && value != null && !spec.values.includes(value)) opts.push([value, value]);
      const defLabel = spec.type === 'bool' ? (spec.default ? 'オン' : 'オフ') : spec.default;
      input.innerHTML = `<option value="">既定（${esc(String(defLabel))}）</option>`
        + opts.map(([val, lab]) => `<option value="${esc(val)}">${esc(lab)}</option>`).join('');
      input.value = value == null ? '' : String(value);
      input.dataset.type = spec.type === 'bool' ? 'tri' : 'enum';
    }
    settingRow(body, f, value, input);
  }
}

function renderRawSettings(body) {
  const c = SET.data.claude;
  body.appendChild(textEl('div', 'set-path', c.path));
  body.appendChild(textEl('div', 'set-note', 'env の値と、token / key / secret などを含む名前の値は *** で伏せています。'));
  const pre = el('pre', 'set-raw');
  pre.textContent = c.error || c.raw;
  body.appendChild(pre);
}

async function saveSettings() {
  const changes = {};
  for (const input of document.querySelectorAll('#settings-body [data-key]')) {
    const v = readSettingInput(input);
    if (JSON.stringify(v) === input.dataset.orig) continue;
    // ビューアの数値は空欄にできない。Claude Code 側は空欄 = 既定に戻す
    if (input.dataset.type === 'int' && !(Number.isInteger(v) || (v === null && SET.tab === 'claude'))) {
      setSettingsStatus('整数を入れてください', true);
      input.focus();
      return;
    }
    changes[input.dataset.key] = v;
  }
  if (!Object.keys(changes).length) { setSettingsStatus('変更はありません'); return; }

  const r = await fetch(`/api/config/${SET.tab}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ changes }),
  });
  const res = await r.json();
  if (!res.ok) { setSettingsStatus(res.error || '保存できませんでした', true); return; }

  SET.data = await api('/api/config');
  renderSettingsTab();
  if (SET.tab === 'viewer') {
    S.cfg = await api('/api/settings');
    // 折りたたみ等の表示設定を今のセッションに反映する
    if (S.currentProject && S.currentSession) loadSession(S.currentProject, S.currentSession);
    setSettingsStatus(res.restart?.length ? '保存しました（一部はビューアの再起動後に反映）' : '保存しました');
  } else {
    setSettingsStatus('保存しました（次に起動する Claude Code から反映）');
  }
}

document.getElementById('btn-settings').addEventListener('click', openSettings);
document.getElementById('btn-settings-close').addEventListener('click', closeSettings);
document.getElementById('btn-settings-save').addEventListener('click', saveSettings);
document.getElementById('settings-modal').addEventListener('click', e => {
  if (e.target === document.getElementById('settings-modal')) closeSettings();
});
document.querySelectorAll('.settings-tab').forEach(b => b.addEventListener('click', () => {
  SET.tab = b.dataset.tab;
  setSettingsStatus('');
  renderSettingsTab();
}));

// Keyboard shortcuts
document.addEventListener('keydown', e => {
  const tag = document.activeElement?.tagName;
  const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
    e.preventDefault();
    openSearchPanel();
  }
  if (e.key === 'Escape') {
    document.getElementById('search-panel').classList.remove('open');
    document.getElementById('starred-panel').classList.remove('open');
    document.getElementById('memory-panel').classList.remove('open');
    document.getElementById('trash-panel').classList.remove('open');
    document.getElementById('suggest-panel').classList.remove('open');
    document.getElementById('memo-modal').classList.remove('open');
    document.getElementById('lightbox').classList.remove('open');
    document.getElementById('help-modal').classList.remove('open');
    closeSettings();
  }
  if (!inInput && e.key === '?') {
    document.getElementById('help-modal').classList.toggle('open');
  }
  if (!inInput && e.key === 'ArrowLeft') {
    document.getElementById('btn-prev-session').click();
  }
  if (!inInput && e.key === 'ArrowRight') {
    document.getElementById('btn-next-session').click();
  }
});
document.getElementById('btn-help-close').addEventListener('click', () => {
  document.getElementById('help-modal').classList.remove('open');
});
document.getElementById('help-modal').addEventListener('click', e => {
  if (e.target === document.getElementById('help-modal')) document.getElementById('help-modal').classList.remove('open');
});

// ── Resize handle ──
(function() {
  const handle = document.getElementById('resize-handle');
  const sidebar = document.getElementById('sidebar');
  let dragging = false, startX, startW;
  handle.addEventListener('mousedown', e => {
    dragging = true; startX = e.clientX; startW = sidebar.offsetWidth;
    handle.classList.add('dragging');
    document.body.style.userSelect = 'none';
  });
  document.addEventListener('mousemove', e => {
    if (!dragging) return;
    const w = Math.max(160, Math.min(500, startW + e.clientX - startX));
    sidebar.style.width = w + 'px';
  });
  document.addEventListener('mouseup', () => {
    if (dragging) { dragging = false; handle.classList.remove('dragging'); document.body.style.userSelect = ''; }
  });
})();

// ── Lightbox ──
function openLightbox(src) {
  document.getElementById('lightbox-img').src = src;
  document.getElementById('lightbox').classList.add('open');
}

// ── Helpers ──
function el(tag, cls) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
}
function esc(s) {
  return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function fmtDate(ts) {
  if (!ts) return '';
  try {
    const d = new Date(ts);
    return d.toLocaleDateString('ja-JP', { month:'2-digit', day:'2-digit' });
  } catch { return ''; }
}
function fmtTime(ts) {
  if (!ts) return '';
  try {
    const d = new Date(ts);
    return d.toLocaleString('ja-JP', { month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' });
  } catch { return ''; }
}
// ── Export ──
// エクスポートHTMLは単体ファイルとして配布されるため、数式が含まれる場合のみ
// KaTeX の CSS とフォントを data URI で丸ごと埋め込んで自己完結させる（約 +400KB）。
let _katexCssCache = null;
async function buildKatexEmbedCss() {
  if (_katexCssCache !== null) return _katexCssCache;
  const b64 = buf => {
    let bin = '';
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  };
  try {
    let css = await (await fetch('/vendor/katex/katex.min.css')).text();
    const names = [...new Set([...css.matchAll(/fonts\/([\w-]+)\.woff2/g)].map(m => m[1]))];
    const fonts = {};
    await Promise.all(names.map(async n => {
      const r = await fetch(`/vendor/katex/fonts/${n}.woff2`);
      if (r.ok) fonts[n] = b64(await r.arrayBuffer());
    }));
    // src の woff/ttf 候補は相対パスのままだと壊れるので woff2 の data URI 1本に置き換える
    css = css.replace(/src:url\(fonts\/([\w-]+)\.woff2\)[^;}]*/g, (m, n) =>
      fonts[n] ? `src:url(data:font/woff2;base64,${fonts[n]}) format("woff2")` : m);
    _katexCssCache = css;
  } catch (e) {
    console.warn('KaTeX CSS の埋め込みに失敗しました。数式はフォールバック表示になります', e);
    _katexCssCache = '';
  }
  return _katexCssCache;
}

async function exportHTML() {
  if (!S.currentSession) return;

  const title = document.getElementById('session-title').textContent;
  const dateStr = new Date().toLocaleString('ja-JP');

  // 画面は少しずつ描いているので、保存の前に全部と、折りたたんだ全文を描く
  renderMore(Infinity);
  document.querySelectorAll('#chat-messages details.msg-collapse').forEach(d => d._fill && d._fill());

  // クローンして操作UIを除去
  const clone = document.getElementById('chat-messages').cloneNode(true);
  clone.querySelectorAll('.msg-toolbar').forEach(el => el.remove());

  // 折りたたみを全展開し、プレビュー重複を解消
  clone.querySelectorAll('details.msg-collapse').forEach(details => {
    details.open = true;
    // プレビュー div（直前の兄弟）を削除
    const prev = details.previousElementSibling;
    if (prev && prev.classList.contains('bubble-text')) prev.remove();
    // 下部の折りたたむボタンを削除（JS不要のため）
    details.querySelectorAll('.collapse-bottom-btn').forEach(b => b.remove());
  });

  // 現在のテーマのCSS変数を取得
  const cs = getComputedStyle(document.documentElement);
  const vars = ['--bg','--sidebar-bg','--bubble-user','--bubble-user-text',
    '--bubble-ai','--bubble-ai-text','--thinking-bg','--thinking-text',
    '--border','--text','--text-muted','--accent','--chip-bg','--chip-text',
    '--font-family','--font-size','--radius','--shadow'];
  const varBlock = vars.map(v => `  ${v}:${cs.getPropertyValue(v)};`).join('\n');

  // 数式が1つでもあれば KaTeX のスタイル一式を埋め込む
  const katexCss = clone.querySelector('.katex, .math-raw')
    ? await buildKatexEmbedCss()
    : '';

  const html = `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
/* KaTeX（フォントを data URI で同梱）— 以降の .katex 上書きより先に置く */
${katexCss}
:root {
${varBlock}
}
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
body{font-family:var(--font-family);font-size:var(--font-size);background:var(--bg);color:var(--text);padding:16px}
.export-header{max-width:860px;margin:0 auto 20px;padding-bottom:12px;border-bottom:1px solid var(--border)}
.export-header h1{font-size:17px;font-weight:700;margin-bottom:4px}
.export-meta{font-size:12px;color:var(--text-muted)}
#chat-messages{max-width:860px;margin:0 auto;display:flex;flex-direction:column;gap:12px}
.compaction-notice{display:flex;align-items:center;justify-content:center;padding:6px 0 2px}
.compaction-notice span{font-size:12px;color:var(--text-muted);background:var(--bg);border:1px solid var(--border);border-radius:12px;padding:3px 12px}
.plan-block{margin:4px 0;border:1px solid var(--border);border-radius:var(--radius);overflow:hidden;background:var(--sidebar-bg)}
.plan-block summary{padding:8px 12px;cursor:pointer;font-size:12px;color:var(--text-muted);list-style:none}
.plan-block summary::marker{display:none}
.plan-block-body{padding:10px 14px;border-top:1px solid var(--border)}
.msg-row{display:flex;flex-direction:column;gap:4px}
.msg-row.user{align-items:flex-end}
.msg-row.assistant{align-items:flex-start}
.msg-ts{font-size:11px;color:var(--text-muted);padding:0 4px}
.msg-ts.hidden{display:none}
.bubble{max-width:72%;padding:10px 14px;border-radius:var(--radius);word-break:break-word}
.msg-row.user .bubble{background:var(--bubble-user);color:var(--bubble-user-text);border-bottom-right-radius:4px}
.msg-row.assistant .bubble{background:var(--bubble-ai);color:var(--bubble-ai-text);border-bottom-left-radius:4px;box-shadow:var(--shadow)}
.bubble-text{line-height:1.6;white-space:normal}
.bubble-text p{margin:0 0 .6em}.bubble-text p:last-child{margin-bottom:0}
.bubble-text code{background:rgba(0,0,0,.1);padding:1px 4px;border-radius:4px;font-size:.9em;font-family:monospace}
.msg-row.user .bubble-text code{background:rgba(255,255,255,.2)}
.bubble-text pre{background:rgba(0,0,0,.12);padding:8px 10px;border-radius:8px;overflow-x:auto;margin:.4em 0}
.msg-row.user .bubble-text pre{background:rgba(255,255,255,.15)}
.bubble-text pre code{background:none;padding:0}
.bubble-text h1{font-size:1.1em;font-weight:700;margin:.5em 0 .15em}.bubble-text h2{font-size:1.05em;font-weight:700;margin:.4em 0 .15em}.bubble-text h3{font-size:1em;font-weight:700;margin:.35em 0 .1em}.bubble-text h1:first-child,.bubble-text h2:first-child,.bubble-text h3:first-child{margin-top:.1em}
.bubble-text ul,.bubble-text ol{padding-left:1.4em;margin:.3em 0}
.bubble-text strong{font-weight:700}
.bubble-text em{font-style:italic}
.msg-collapse>summary{font-size:12px;color:var(--accent);cursor:pointer;list-style:none;padding:4px 0}
.msg-collapse>summary::marker{display:none}
.msg-collapse[open]>summary{display:none}
.thinking-block{margin-top:6px;background:var(--thinking-bg);border-radius:10px;overflow:hidden}
.thinking-summary{padding:6px 10px;font-size:12px;color:var(--thinking-text);cursor:pointer;display:flex;align-items:center;gap:6px}
.thinking-summary::marker{display:none}
.thinking-content{padding:8px 10px;font-size:12px;color:var(--thinking-text);white-space:pre-wrap;max-height:300px;overflow-y:auto;border-top:1px solid rgba(0,0,0,.08)}
.tool-chips{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
.tool-chip{display:inline-flex;align-items:center;gap:4px;font-size:11px;padding:3px 8px;border-radius:10px;background:var(--chip-bg);color:var(--chip-text);max-width:220px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.msg-images{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
.msg-images img{max-width:200px;max-height:150px;border-radius:8px;border:1px solid var(--border)}
.md-table-wrap{overflow-x:auto;margin:.5em 0;border-radius:6px}
.md-table{border-collapse:collapse;width:100%;font-size:.93em}
.md-table th,.md-table td{border:1px solid rgba(0,0,0,.15);padding:5px 10px;white-space:nowrap;line-height:1.4}
.md-table th{background:rgba(0,0,0,.06);font-weight:600}
.md-table tr:nth-child(even) td{background:rgba(0,0,0,.025)}
.msg-row.user .md-table th,.msg-row.user .md-table td{border-color:rgba(255,255,255,.3)}
.msg-row.user .md-table th{background:rgba(255,255,255,.18)}
.katex{font-size:1.05em;color:inherit}
.katex-display{margin:.6em 0;padding:2px 0;overflow-x:auto;overflow-y:hidden}
.katex-display>.katex{text-align:center}
.math-raw{font-family:monospace;font-size:.92em;opacity:.85}
div.math-raw{display:block;margin:.4em 0;text-align:center}
</style>
</head>
<body>
<div class="export-header">
  <h1>${esc(title)}</h1>
  <div class="export-meta">保存日時: ${dateStr}</div>
</div>
${clone.outerHTML}
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) + '.html';
  a.click();
  URL.revokeObjectURL(url);
}

function exportMarkdown() {
  if (!S.currentSession) return;
  const title = document.getElementById('session-title').textContent;
  const dateStr = new Date().toLocaleString('ja-JP');
  const lines = [`# ${title}`, `> 保存日時: ${dateStr}`, ''];

  for (const msg of S.messages) {
    if (!msg.text) continue;  // テキストのないメッセージ（ツールのみ等）はスキップ
    if (msg.role === 'system') {
      lines.push(`> ⚙ ${msg.text}`, '');
      continue;
    }
    const role = msg.role === 'user' ? '## 👤 あなた'
      : msg.role === 'summary' ? '## 📝 ここまでの会話の要約（Claude Code が作成）' : '## 🤖 Claude';
    const ts = msg.timestamp ? `  \`${new Date(msg.timestamp).toLocaleString('ja-JP')}\`` : '';
    lines.push(role + ts);
    lines.push('');
    lines.push(msg.text);
    lines.push('');
  }

  const md = lines.join('\n');
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) + '.md';
  a.click();
  URL.revokeObjectURL(url);
}

function shortPath(p) {
  if (!p) return '';
  const parts = p.replace(/\\/g,'/').split('/');
  return parts.slice(-2).join('/') || p;
}

// Start
init();
