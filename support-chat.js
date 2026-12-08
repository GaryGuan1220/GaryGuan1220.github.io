'use strict';

window.SupportChatAdmin = (() => {
  const el = id => document.getElementById(id);
  const base = '/admin/support-chat';
  let epoch = 0, selected = 0, timer, unreadThrough = 0, latest = null, older = null, moreThreads = null;
  let history = new Map(), threads = new Map(), drafts = new Map();
  let sending = false, cycle = 0, badgeTimer, badgeVersion = 0;
  const active = (e, id = selected) => e === epoch && state.currentSection === 'supportChat' && selected === id;
  const status = message => { el('supportStatus').textContent = message; };
  const send = (path, body) => apiRequest(path, {method:'POST', body:JSON.stringify(body)});
  const threadTitle = id => (threads.get(id)?.name || '用户') + ' #' + id;

  function renderThreads() {
    const box = el('supportThreads');
    box.replaceChildren();
    if (!threads.size) box.textContent = '暂无会话';
    for (const row of [...threads.values()].sort((a,b) => b.latest.id - a.latest.id)) {
      const button = document.createElement('button');
      button.className = 'block text-left w-full border-b py-2';
      button.textContent = threadTitle(row.userId) + (row.unread ? ' · ' + row.unread + ' 条未读' : '') + '  ' + row.latest.body.slice(0,64);
      button.onclick = () => select(row.userId);
      box.append(button);
    }
    el('supportMoreThreads').hidden = !moreThreads;
    if (selected) el('supportTarget').textContent = threadTitle(selected);
  }

  async function loadThreads(append = false) {
    const e = epoch, cursor = append ? moreThreads : null;
    const page = await apiRequest(base + (cursor ? '?before=' + cursor : ''));
    if (e !== epoch) return;
    const first = threads.size === 0;
    for (const item of page.items) threads.set(item.userId, item);
    if (first || append || !moreThreads) moreThreads = page.before;
    renderThreads();
  }

  function renderMessages() {
    const box = el('supportMessages'), distance = box.scrollHeight-box.scrollTop-box.clientHeight;
    const previousHeight = box.scrollHeight;
    box.replaceChildren();
    for (const m of [...history.values()].sort((a,b)=>a.id-b.id)) {
      const row = document.createElement('div'), who = document.createElement('strong'), body = document.createElement('p');
      who.textContent = (m.fromStaff?'客服':'用户')+' · '+new Date(m.createdAt).toLocaleString();
      body.textContent = m.body; body.style.whiteSpace = 'pre-wrap'; body.style.overflowWrap = 'anywhere';
      row.append(who,body); box.append(row);
    }
    if (distance < 60) box.scrollTop = box.scrollHeight;
    else if (box.scrollHeight > previousHeight) box.scrollTop += box.scrollHeight-previousHeight;
    el('supportOlder').hidden = !older;
  }

  async function loadHistory(past = false) {
    const id = selected, e = epoch;
    if (!id || past && !older) return;
    let after = past ? null : latest;
    do {
      const query = past ? '?before='+older : after!==null ? '?after='+after : '';
      const page = await apiRequest(base+'/'+id+'/messages'+query);
      if (!active(e,id)) return;
      if (past || after===null && latest===null) older = page.before;
      const size = history.size;
      for (const m of page.messages) history.set(m.id,m);
      if (!past) latest = Math.max(latest ?? 0,page.messages.at(-1)?.id ?? 0);
      if (history.size !== size || past) renderMessages();
      after = page.after;
    } while (after);
    if (!document.hidden && !past) {
      let through = unreadThrough;
      for (const m of history.values()) if (!m.fromStaff && m.id>through) through=m.id;
      if (through > unreadThrough) {
        await send(base+'/'+id+'/messages/read',{through});
        if (active(e,id)) { unreadThrough=Math.max(unreadThrough,through); void updateBadge(); }
      }
    }
  }

  function clear(discardDrafts = false) {
    ++epoch; ++cycle; clearTimeout(timer);
    selected=0; older=null; latest=null; moreThreads=null; unreadThrough=0; sending=false;
    history.clear(); threads.clear();
    if (discardDrafts) drafts.clear();
    el('supportBody').value=''; el('supportMessages').replaceChildren(); el('supportThreads').replaceChildren();
    el('supportTarget').textContent='选择用户开始对话'; el('supportComposer').hidden=true;
    el('supportOlder').hidden=true; el('supportMoreThreads').hidden=true; status('');
  }

  async function updateBadge(version = badgeVersion) {
    if (document.hidden || !authToken) return;
    try {
      const {unread} = await apiRequest(base+'/unread');
      if (version!==badgeVersion || !authToken) return;
      const badge=el('supportUnreadBadge');
      badge.hidden=!unread; badge.textContent=unread?unread+' 条未读':'';
    } catch { /* The next refresh retries using the current session. */ }
  }
  function stopUnread() {
    ++badgeVersion; clearInterval(badgeTimer);
    el('supportUnreadBadge').hidden=true; el('supportUnreadBadge').textContent='';
  }
  function watchUnread() {
    stopUnread(); const version=badgeVersion;
    void updateBadge(version);
    badgeTimer=setInterval(()=>updateBadge(version),15000);
  }

  async function poll(ticket) {
    try {
      if (!document.hidden) { await loadHistory(); if (ticket===cycle) await loadThreads(); }
    } catch { if (ticket===cycle) status('消息暂时无法刷新，正在重试。'); }
    if (ticket===cycle && state.currentSection==='supportChat') timer=setTimeout(()=>poll(ticket),4000);
  }

  async function select(id) {
    if (!Number.isSafeInteger(id) || id<=0) return;
    if (id !== selected) {
      ++epoch; selected=id; history=new Map(); older=null; latest=null; unreadThrough=0; sending=false;
      el('supportBody').value=drafts.get(id)?.body || ''; el('supportSend').disabled=false;
      el('supportTarget').textContent=threadTitle(id); el('supportComposer').hidden=false;
      status(''); renderMessages();
    }
    try { await loadHistory(); await loadThreads(); }
    catch { if (selected===id) status('会话暂时无法加载，请重试。'); }
  }

  el('supportBody').oninput=()=> drafts.set(selected,{body:el('supportBody').value, requestId:crypto.randomUUID()});
  el('supportOlder').onclick=()=>loadHistory(true).catch(()=>status('更早消息未加载，请重试。'));
  el('supportMoreThreads').onclick=()=>loadThreads(true).catch(()=>status('更早会话未加载，请重试。'));
  el('supportComposer').onsubmit=async event=>{
    event.preventDefault();
    const id=selected, e=epoch, draft=drafts.get(id), body=draft?.body.trim();
    if (!id || !body || sending) return;
    sending=true; el('supportSend').disabled=true;
    try {
      await send(base+'/'+id+'/messages',{body, requestId:draft.requestId});
      if (drafts.get(id)===draft) drafts.delete(id);
      if (active(e,id)) {
        el('supportBody').value=drafts.get(id)?.body || ''; status('已发送');
        await loadHistory(); await loadThreads();
      }
    } catch { if (active(e,id)) status('发送结果未确认，可再次点发送。'); }
    finally { if (active(e,id)) {sending=false; el('supportSend').disabled=false;} }
  };
  return {
    clear, watchUnread, stopUnread,
    open: async()=>{ clearTimeout(timer); await poll(++cycle); },
    contact: async id=>{ await showSection('supportChat'); if (state.currentSection==='supportChat') await select(id); }
  };
})();
