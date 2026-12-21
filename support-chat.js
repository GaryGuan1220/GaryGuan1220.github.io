'use strict';

window.SupportChatAdmin = (() => {
  const el = id => document.getElementById(id);
  const base = '/admin/support-chat';
  let epoch = 0, selected = 0, timer, unreadThrough = 0, latest = null, older = null, moreThreads = null;
  let history = new Map(), threads = new Map(), drafts = new Map();
  let cycle = 0, badgeTimer, badgeVersion = 0;
  let firstUnread = null, reading = false, scheduled = false;
  const seen = new Set(), partial = new Map(), sentNeedsRefresh = new Map();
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

  function resetReadState() {
    unreadThrough=0; firstUnread=null; reading=false;
    seen.clear(); partial.clear();
    el('supportFirstUnread').hidden=true;
  }

  function updateUnread(id) {
    if (id !== null && (!Number.isSafeInteger(id) || id <= unreadThrough)) return;
    firstUnread=id;
    el('supportFirstUnread').hidden=!id;
  }

  function scheduleRead() {
    if (scheduled || document.hidden || !selected) return;
    scheduled=true;
    requestAnimationFrame(() => { scheduled=false; void readVisible(); });
  }

  async function readVisible() {
    const e=epoch, id=selected;
    if (!active(e,id) || !id || !firstUnread || document.hidden) return;
    const box=el('supportMessages'), bounds=box.getBoundingClientRect();
    const top=Math.max(0,bounds.top), bottom=Math.min(window.innerHeight,bounds.bottom);
    if (bottom<=top) return;
    const ids=[];
    for (const row of box.children) {
      const key=Number(row.dataset.messageId);
      if (key<firstUnread || history.get(key)?.fromStaff || seen.has(key)) continue;
      const rect=row.getBoundingClientRect();
      if (rect.bottom<=top || rect.top>=bottom || !rect.height) continue;
      if (document.elementFromPoint) {
        const left=Math.max(0,rect.left),right=Math.min(window.innerWidth,rect.right);
        const x=(left+right)/2;
        if (right<=left || !row.contains(document.elementFromPoint(x,Math.max(top,rect.top)+1)) ||
            !row.contains(document.elementFromPoint(x,Math.min(bottom,rect.bottom)-1))) continue;
      }
      // A long message may span several screens. Count only a continuous
      // visible segment starting at its top, never a jump to the last line.
      const through=partial.get(key) || 0;
      if (top-rect.top>through+1) continue;
      const end=bottom-rect.top;
      if (end>=rect.height-1) { seen.add(key); partial.delete(key); }
      else partial.set(key,Math.max(through,end));
    }
    if (reading || !seen.has(firstUnread)) return;
    for (const message of [...history.values()].sort((a,b)=>a.id-b.id)) {
      if (message.fromStaff || message.id<firstUnread) continue;
      if (!seen.has(message.id)) break;
      ids.push(message.id);
      if (ids.length===40) break;
    }
    if (!ids.length) return;
    reading=true;
    try {
      const result=await send(base+'/'+id+'/messages/read',{through:ids.at(-1),ids});
      if (!active(e,id)) return;
      unreadThrough=Math.max(unreadThrough,result.through || 0);
      updateUnread(result.firstUnreadId);
      if (result.through) {
        void updateBadge();
        void loadThreads().catch(()=>{});
        if (firstUnread && seen.has(firstUnread)) scheduleRead();
      }
    } catch { /* Keep the seen range for the next refresh. */ }
    finally { if (active(e,id)) reading=false; }
  }

  function renderMessages(prepend = false) {
    const box = el('supportMessages'), distance = box.scrollHeight-box.scrollTop-box.clientHeight;
    const previousHeight = box.scrollHeight, previousTop = box.scrollTop;
    box.replaceChildren();
    for (const m of [...history.values()].sort((a,b)=>a.id-b.id)) {
      const row = document.createElement('div'), who = document.createElement('strong'), body = document.createElement('p');
      row.dataset.messageId=String(m.id);
      who.textContent = (m.fromStaff?'客服':'用户')+' · '+new Date(m.createdAt).toLocaleString();
      body.textContent = m.body; body.style.whiteSpace = 'pre-wrap'; body.style.overflowWrap = 'anywhere';
      row.append(who,body); box.append(row);
    }
    box.scrollTop=prepend ? previousTop+box.scrollHeight-previousHeight : distance<60 ? box.scrollHeight : previousTop;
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
      updateUnread(page.firstUnreadId);
      if (past || after===null && latest===null) older = page.before;
      const size = history.size;
      for (const m of page.messages) history.set(m.id,m);
      if (!past) latest = Math.max(latest ?? 0,page.messages.at(-1)?.id ?? 0);
      if (history.size !== size || past) renderMessages(past);
      after = page.after;
    } while (after);
    scheduleRead();
  }

  function clear(discardDrafts = false) {
    ++epoch; ++cycle; clearTimeout(timer);
    selected=0; older=null; latest=null; moreThreads=null; resetReadState();
    history.clear(); threads.clear();
    if (discardDrafts) { drafts.clear(); sentNeedsRefresh.clear(); }
    el('supportBody').value=''; el('supportMessages').replaceChildren(); el('supportThreads').replaceChildren();
    el('supportTarget').textContent='选择用户开始对话'; el('supportComposer').hidden=true;
    el('supportOlder').hidden=true; el('supportMoreThreads').hidden=true; status('');
    el('supportRetryRefresh').hidden=true;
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
    const id=selected,e=epoch,receipt=sentNeedsRefresh.get(id);
    try {
      if (!document.hidden) {
        await loadHistory(); if (ticket===cycle) await loadThreads();
        if (ticket===cycle && active(e,id) && receipt && sentNeedsRefresh.get(id)===receipt) refreshResult(id,true);
      }
    } catch {
      if (ticket===cycle && active(e,id) && sentNeedsRefresh.get(id)===receipt && !drafts.get(id)?.uncertain) {
        if (sentNeedsRefresh.has(id)) refreshResult(id,false);
        else status('消息暂时无法刷新，正在重试。');
      }
    }
    if (ticket===cycle && state.currentSection==='supportChat') timer=setTimeout(()=>poll(ticket),4000);
  }

  async function select(id) {
    if (!Number.isSafeInteger(id) || id<=0) return;
    if (id !== selected) {
      ++epoch; selected=id; history=new Map(); older=null; latest=null; resetReadState();
      restoreComposer();
      el('supportTarget').textContent=threadTitle(id); el('supportComposer').hidden=false;
      el('supportRetryRefresh').hidden=!sentNeedsRefresh.has(id);
      status(drafts.get(id)?.uncertain ? '上次发送结果待核对，请使用原消息重试。' : ''); renderMessages();
    }
    await refreshConversation();
  }

  function restoreComposer() {
    const draft=drafts.get(selected), sending=!!draft?.sending;
    el('supportBody').value=draft?.body || '';
    el('supportBody').readOnly=sending || !!draft?.uncertain;
    el('supportSend').disabled=sending;
    el('supportSend').textContent=sending?'发送中…':draft?.uncertain?'核对并重试原消息':'发送';
  }

  function refreshResult(id,ok) {
    if (ok) sentNeedsRefresh.delete(id);
    if (selected!==id) return;
    el('supportRetryRefresh').hidden=ok;
    if (!drafts.get(id)?.uncertain) status(ok?'已发送':'已发送，列表暂未刷新。请仅刷新会话，无需重发。');
  }

  async function refreshConversation() {
    const e=epoch,id=selected,receipt=sentNeedsRefresh.get(id);
    try {
      await loadHistory();
      if (!active(e,id)) return;
      await loadThreads();
      if (active(e,id) && receipt && sentNeedsRefresh.get(id)===receipt) refreshResult(id,true);
    } catch {
      if (!active(e,id) || sentNeedsRefresh.get(id)!==receipt) return;
      if (sentNeedsRefresh.has(id)) refreshResult(id,false);
      else if (!drafts.get(id)?.uncertain) status('会话暂时无法加载，请重试。');
    }
  }

  el('supportMessages').addEventListener('scroll',scheduleRead,{passive:true});
  window.addEventListener('scroll',scheduleRead,{passive:true});
  window.addEventListener('resize',scheduleRead);
  document.addEventListener('visibilitychange',()=>{
    if (!document.hidden && active(epoch) && selected) void refreshConversation();
  });
  el('supportFirstUnread').onclick=async()=>{
    const e=epoch,id=selected,key=firstUnread;
    if (!key || !active(e,id)) return;
    try {
      while (active(e,id) && older && !history.has(key)) {
        const cursor=older;
        await loadHistory(true);
        if (cursor===older) break;
      }
      if (!active(e,id)) return;
      const box=el('supportMessages'),row=[...box.children].find(r=>Number(r.dataset.messageId)===key);
      if (row) {
        box.focus({preventScroll:true});
        box.scrollTop+=row.getBoundingClientRect().top-box.getBoundingClientRect().top;
        box.scrollIntoView({block:'nearest'});
        scheduleRead();
      }
    } catch { if(active(e,id))status('未读消息暂时无法定位，请重试。'); }
  };
  el('supportRetryRefresh').onclick=refreshConversation;
  el('supportBody').oninput=()=>{
    const draft=drafts.get(selected);
    if (selected && !draft?.sending && !draft?.uncertain) drafts.set(selected,{body:el('supportBody').value, requestId:crypto.randomUUID()});
  };
  el('supportOlder').onclick=()=>loadHistory(true).catch(()=>status('更早消息未加载，请重试。'));
  el('supportMoreThreads').onclick=()=>loadThreads(true).catch(()=>status('更早会话未加载，请重试。'));
  el('supportComposer').onsubmit=async event=>{
    event.preventDefault();
    const id=selected, draft=drafts.get(id), body=draft?.body.trim();
    if (!id || !body || draft.sending || !active(epoch,id)) return;
    // Sending belongs to this draft across conversation switches. Sign-out discards the draft.
    draft.sending=true; restoreComposer();
    let receipt;
    try {
      receipt=await send(base+'/'+id+'/messages',{body, requestId:draft.requestId});
      if (drafts.get(id)!==draft) return;
      if (!Number.isSafeInteger(receipt?.id) || receipt.id<=0 || receipt.fromStaff!==true || receipt.body!==body) throw Error('Invalid receipt');
      drafts.delete(id);
      sentNeedsRefresh.set(id,draft.requestId);
    } catch (error) {
      if (drafts.get(id)!==draft) return;
      draft.sending=false;
      draft.uncertain=![400,403,404,409,422].includes(error.status);
      if (active(epoch,id)) {
        restoreComposer();
        status(draft.uncertain?'发送结果待核对，请重试原消息，系统将沿用原编号。':'消息未发送，请检查内容或权限。');
      }
      return;
    }
    if (!active(epoch,id)) return;
    restoreComposer();
    status('已发送');
    history.set(receipt.id,receipt);
    renderMessages();
    await refreshConversation();
  };
  return {
    clear, watchUnread, stopUnread,
    open: async()=>{ clearTimeout(timer); await poll(++cycle); },
    contact: async id=>{ await showSection('supportChat'); if (state.currentSection==='supportChat') await select(id); }
  };
})();
