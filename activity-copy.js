/* Bilingual activity rules, rendered by the existing public rules endpoint. */
window.ActivityCopyAdmin = (() => {
  'use strict';
  const endpoint = '/admin/commercialization/launch-copy';
  const languages = { zh: '简体中文', en: 'English' };
  const sections = {
    intro: '活动概述', offer: '优惠说明', posting: '发布奖励', seller: '卖家成交奖励',
    buyer: '买家返券', handover: '付款与验货', withdrawal: '提现减免', footer: '页尾声明',
  };
  const tokenLabels = {
    posterLimit:'卖家名额', listingLimit:'件数', listingAmounts:'各件奖励', listingDays:'在售天数',
    repeatPublicationHours:'重复发布小时数', sellerTradeLimit:'成交名额', sellerTradesPerReward:'奖励所需笔数',
    amount:'奖励金额', buyerCouponLimit:'券总数', buyerCouponPerAccount:'每人上限',
    reviewDays:'评价天数', couponMonths:'有效月数', withdrawalWaiverLimit:'减免名额', waiverEnd:'减免截止日',
  };
  const byId = id => document.getElementById(id);
  const root = () => byId('activityCopySection');
  const esc = value => escapeHtml(value);
  let view = null;
  const current = v => view === v && state.currentSection === 'activityCopy' && authToken === v.token &&
    adminResponseGeneration === v.generation && adminUser?.id === v.adminId;

  function changes(v) {
    const list = [];
    for (const section of v.sections) for (const locale of Object.keys(languages)) {
      const saved = v.data[locale].current[section];
      const draft = v.draft[locale][section];
      const edit = { locale, section };
      for (const key of ['title','body']) {
        if (saved[key] === draft[key]) continue;
        edit[key] = draft[key] === v.data[locale].defaults[section][key] ? null : draft[key];
      }
      if ('title' in edit || 'body' in edit) list.push(edit);
    }
    return list;
  }

  function clear() {
    view?.controller.abort();
    view = null;
    byId('acPreview')?.close();
    root()?.replaceChildren();
  }
  function canLeave() {
    if (view?.publishing) { showError('正在核对发布结果，请稍候。'); return false; }
    return !view?.draft || !changes(view).length || window.confirm('当前修改还没有发布。要放弃修改吗？');
  }
  window.addEventListener('beforeunload', event => {
    if (view?.draft && changes(view).length) { event.preventDefault(); event.returnValue = ''; }
  });

  function updateStatus(v) {
    const edits = changes(v);
    byId('acPending').textContent = edits.length ? '有 ' + edits.length + ' 处修改未发布' : '当前为已发布内容';
    byId('acPending').classList.toggle('ac-pending', !!edits.length);
    byId('acReview').textContent = edits.length ? '预览并发布' : '预览全文';
    root().querySelectorAll('[data-ac-section]').forEach(button => {
      const section = button.dataset.acSection;
      button.setAttribute('aria-pressed', String(section === v.section));
      button.classList.toggle('ac-changed', edits.some(e => e.section === section));
    });
    for (const locale of Object.keys(languages)) {
      const field = byId('acBody-' + locale);
      byId('acLength-' + locale).textContent = field.value.length + ' / ' + field.maxLength;
      const block = v.draft[locale][v.section], defaults = v.data[locale].defaults[v.section];
      byId('acReset-' + locale).disabled = block.title === defaults.title && block.body === defaults.body;
      byId('acUndo-' + locale).disabled = !edits.some(e => e.locale === locale && e.section === v.section);
    }
  }

  function renderEditor(v) {
    const section = v.section;
    const intro = section === 'intro', offer = section === 'offer', footer = section === 'footer';
    const plain = intro || footer;
    byId('acHint').textContent = intro ? '显示在规则页最上方。活动日期和状态由系统维护。'
      : footer ? '显示在所有活动及实时名额下方。每种语言限一段，留空并发布可隐藏该语言的声明。'
      : offer ? '显示在概述下方。清空某个语言的正文并发布，即可隐藏该语言的优惠说明。'
      : '每行一段。双花括号内的标记会自动显示实际数值，请保留完整标记。';
    const region = byId('acEditors');
    region.innerHTML = Object.entries(languages).map(([locale,label]) => {
      const values = v.data[locale].values;
      const defaults = v.data[locale].defaults[section];
      const tokens = offer ? ['amount','buyerCouponLimit','buyerCouponPerAccount','reviewDays','couponMonths']
        : Object.keys(tokenLabels).filter(t => defaults.body.includes('{{' + t + '}}'));
      const inputs = tokens.map(t => `<button type="button" class="ac-token" data-ac-token="${t}"
        title="插入 {{${t}}}">${tokenLabels[t]} · ${esc(values[t])}</button>`).join('');
      return `<article class="ac-card" data-ac-locale="${locale}" aria-label="${label}">
        <div class="ac-row"><h3><span class="ac-lang">${locale.toUpperCase()}</span>${label}</h3>
          <div class="ac-tools"><button type="button" id="acUndo-${locale}">撤销修改</button>
            <button type="button" id="acReset-${locale}">恢复默认</button></div></div>
        ${plain ? '' : `<label for="acTitle-${locale}">章节标题</label>
          <input id="acTitle-${locale}" type="text" maxlength="80" autocomplete="off" lang="${locale}"/>`}
        <div class="ac-row"><label for="acBody-${locale}">${intro ? '概述' : footer ? '页尾声明' : '正文'}</label>
          <small id="acLength-${locale}"></small></div>
        <textarea id="acBody-${locale}" rows="${plain ? 6 : 10}" maxlength="${plain ? 600 : 1800}" lang="${locale}"
          placeholder="${offer ? (locale === 'zh' ? '填写本次活动的额外优惠说明…' : 'Describe this offer…') : ''}"></textarea>
        ${inputs ? `<div class="ac-insert">插入自动数值</div><div class="ac-tokens">${inputs}</div>` : ''}
      </article>`;
    }).join('');
    for (const locale of Object.keys(languages)) {
      const draft = v.draft[locale][section];
      const title = byId('acTitle-' + locale), body = byId('acBody-' + locale);
      let target = body;
      const update = () => {
        draft.body = body.value;
        if (title) draft.title = title.value;
        byId('acError').textContent = '';
        updateStatus(v);
      };
      if (title) title.value = draft.title;
      body.value = draft.body;
      for (const el of [title,body].filter(Boolean)) {
        el.oninput = update;
        el.onfocus = () => { target = el; };
      }
      body.closest('article').querySelectorAll('[data-ac-token]').forEach(button => {
        button.onclick = () => {
          const mark = '{{' + button.dataset.acToken + '}}';
          if (target.value.length - (target.selectionEnd - target.selectionStart) + mark.length > target.maxLength) {
            showError('已达到字数上限，请先删减文字。'); return;
          }
          target.setRangeText(mark,target.selectionStart,target.selectionEnd,'end');
          target.focus();
          update();
        };
      });
      byId('acUndo-' + locale).onclick = () => {
        v.draft[locale][section] = {...v.data[locale].current[section]};
        renderEditor(v);
      };
      byId('acReset-' + locale).onclick = () => {
        v.draft[locale][section] = {...v.data[locale].defaults[section]};
        renderEditor(v);
      };
    }
    updateStatus(v);
  }

  function previewHtml(lang, output) {
    return `<article lang="${lang}" data-ac-preview="${lang}"><h3>${languages[lang]}</h3>
      <p>${esc(output.period)}</p>
      ${output.sections.map(section => section.id === 'footer'
        ? `<footer>${esc(section.title)}</footer>`
        : `<section><h4>${esc(section.title)}</h4>
        ${section.paragraphs.map(p => `<p>${esc(p)}</p>`).join('')}</section>`).join('')}
    </article>`;
  }

  function editLabel(key) {
    const [locale,section] = key.split('.');
    return sections[section] + '（' + languages[locale] + '）';
  }
  function logEntry(log) {
    const changes = log.details?.changed;
    if (!Array.isArray(changes)) return null;
    return { title:'活动文案', action:'发布中英文文案', summary:changes.map(editLabel).join('、') };
  }

  async function preview(v) {
    if (!current(v) || v.busy) return;
    const payload = {revision:v.data.revision,changes:changes(v)};
    const dialog = byId('acPreview');
    v.busy = true;
    byId('acForm').disabled = true;
    byId('acError').textContent = '';
    try {
      const result = await apiRequest(endpoint + '/preview', {
        method:'POST',body:JSON.stringify(payload),signal:v.controller.signal,
      });
      if (!current(v)) return;
      const edits = payload.changes.map(e => editLabel(e.locale + '.' + e.section));
      byId('acSummary').textContent = edits.length ? '本次修改 · ' + edits.join('、') : '已发布版本 · ' + v.data.revision;
      byId('acPreviewText').innerHTML = previewHtml('zh',result.zh) + previewHtml('en',result.en);
      byId('acPublish').hidden = !edits.length;
      byId('acPublish').disabled = false;
      byId('acPublish').onclick = () => publish(v,payload);
      byId('acPublishError').textContent = '';
      dialog.oncancel = event => { if (v.publishing) event.preventDefault(); };
      dialog.showModal();
      byId('acPreviewText').scrollTop = 0;
    } catch (error) {
      if (!current(v)) return;
      const field = error.copyField;
      if (field && Object.hasOwn(sections,field.section) && Object.hasOwn(languages,field.locale)) {
        v.section = field.section;
        renderEditor(v);
        byId('acError').textContent = editLabel(field.locale + '.' + field.section) + ' · ' + error.message;
      } else byId('acError').textContent = error.message;
    } finally {
      if (current(v)) { byId('acForm').disabled = false; v.busy = false; }
    }
  }

  async function publish(v,payload) {
    if (!current(v) || v.publishing) return;
    v.publishing = true;
    byId('acPublish').disabled = byId('acBack').disabled = true;
    try {
      const result = await apiRequest(endpoint + '/publish', {
        method:'POST',body:JSON.stringify(payload),signal:v.controller.signal,
      });
      if (!current(v)) return;
      showSuccess('文案第 ' + result.revision + ' 版已发布，重新打开活动规则页即可查看。');
      await open(v.section);
    } catch (error) {
      if (!current(v)) return;
      byId('acPublishError').textContent = error.status && error.status < 500 ? error.message
        : '无法确认是否已发布。请保留修改内容，重新加载并核对版本。';
      byId('acBack').disabled = false;
      v.publishing = false;
    }
  }

  async function open(section = 'intro') {
    clear();
    const v = view = {section, controller:new AbortController(), generation:adminResponseGeneration,
      token:authToken, adminId:adminUser?.id};
    const page = root();
    page.innerHTML = '<div class="ac-row"><h2 class="title">文案管理</h2></div><p id="acLoading" role="status">正在加载活动文案…</p>';
    try {
      const data = await apiRequest(endpoint, {signal:v.controller.signal});
      if (!current(v)) return;
      v.data = data;
      v.sections = Object.keys(sections).filter(key => data.zh.current[key] && data.en.current[key]);
      if (!v.sections.includes(v.section)) v.section = 'intro';
      v.draft = structuredClone({zh:data.zh.current, en:data.en.current});
      const version = data.publishedAt ? '第 ' + data.revision + ' 版 · ' + formatDateTime(data.publishedAt,'Australia/Adelaide') + ' 发布（阿德莱德）'
        : '正在使用系统默认文案';
      page.innerHTML = `<fieldset id="acForm">
        <div class="ac-row ac-head"><div><h2 class="title">文案管理</h2>
          <p>App 活动规则页 · ${esc(version)}</p></div>
          <div class="ac-actions"><button type="button" id="acHistory" class="ac-link">发布记录</button>
            <button type="button" id="acReload" class="ac-secondary">重新加载</button>
            <button type="button" id="acReview" class="btn-dark"></button></div>
        </div>
        <div class="ac-tabs" role="group" aria-label="选择章节">
          ${v.sections.map(id =>
            `<button type="button" data-ac-section="${id}">${sections[id]}</button>`).join('')}
        </div>
        <div class="ac-row ac-sub"><span id="acHint"></span><strong id="acPending" role="status"></strong></div>
        <div id="acError" role="alert"></div>
        <div id="acEditors"></div>
        <p class="ac-footnote">可单独修改一种语言。预览后确认发布，用户重新打开活动规则页即可看到新内容。修改文字不会改变奖励金额、参与条件或发放时间。</p>
      </fieldset>
      <dialog id="acPreview" aria-labelledby="acDialogTitle">
        <div class="ac-preview-head"><h2 id="acDialogTitle">活动规则预览</h2><p id="acSummary"></p></div>
        <div id="acPreviewText"></div>
        <div id="acPublishError" role="alert"></div>
        <div class="ac-row ac-preview-actions"><span>预览包含公共名额，个人领取次数按登录账户显示。</span>
          <div class="ac-actions"><button type="button" id="acBack" class="ac-secondary">返回编辑</button>
            <button type="button" id="acPublish" class="btn-dark">确认发布</button></div></div>
      </dialog>`;
      page.querySelectorAll('[data-ac-section]').forEach(button => {
        button.onclick = () => {
          v.section = button.dataset.acSection;
          byId('acError').textContent = '';
          renderEditor(v);
        };
      });
      byId('acHistory').onclick = () => openSectionWithPreset('logs','activityCopy');
      byId('acReload').onclick = () => { if (canLeave()) open(v.section); };
      byId('acReview').onclick = () => preview(v);
      byId('acBack').onclick = () => byId('acPreview').close();
      renderEditor(v);
    } catch (error) {
      if (!current(v)) return;
      v.draft = null;
      page.innerHTML = '<p role="alert">暂时无法读取文案。请确认管理权限或稍后重试。</p><button type="button" id="acRetry" class="ac-secondary">重新加载</button>';
      byId('acRetry').onclick = () => open();
    }
  }
  return {open,clear,canLeave,logEntry};
})();
