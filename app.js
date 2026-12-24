// CReuse 管理后台前端逻辑（P0/P1 增强版）
const API_BASE_URL = (() => {
  const PROD_API_BASE_URL = 'https://campus-reuse-backend-production.up.railway.app';
  const LOCAL_API_BASE_URL = 'http://localhost:8080';
  const TEST_API_HOST = 'reown-staging-api-reown-test.up.railway.app';
  const hostname = String(window.location.hostname || '').toLowerCase();
  if (hostname === TEST_API_HOST || document.documentElement?.dataset?.reownEnvironment === 'reown-test') {
    return 'https://' + TEST_API_HOST;
  }
  if (['localhost', '127.0.0.1', '::1'].includes(hostname)) {
    return LOCAL_API_BASE_URL;
  }
  // Never let a query parameter select the API origin. This page holds an
  // administrator Bearer token, so `?apiBase=https://attacker.example` would
  // otherwise make the browser send that token to an untrusted host.
  return PROD_API_BASE_URL;
})();

let authToken = localStorage.getItem('adminToken') || '';
let adminUser = null;
try {
  adminUser = JSON.parse(localStorage.getItem('adminUser') || 'null');
} catch {
  localStorage.removeItem('adminUser');
}

const state = {
  currentSection: 'dashboard',
  currentPage: {
    users: 1,
    reports: 1,
    feedbacks: 1,
    items: 1,
    orders: 1,
    transactions: 1,
    disputes: 1,
    moving: 1,
    storage: 1,
    logs: 1,
    pinOrders: 1,
    memberships: 1,
    rewardRecords: 1,
    withdrawals: 1,
  },
  selectedReportIds: new Set(),
  reportTargetTypes: new Map(),
  selectedUserIds: new Set(),
  selectedItemIds: new Set(),
  selectedMovingIds: new Set(),
  selectedStorageIds: new Set(),
  movingServicesById: new Map(),
  withdrawalsById: new Map(),
  selectedMovingServiceId: null,
  movingWorkflowDefaultQuote: 0,
  movingWorkflowSubmitting: false,
  featureFlags: {
    loaded: false,
    legacyItemReviewEnabled: false,
    paymentsEnabled: false,
    withdrawalsEnabled: false,
    platformDeliveryEnabled: false,
    platformDeliveryMessage: '',
  },
};

const listingReviewState = { generation: 0, controllers: new Set(), urls: new Set(), busy: false, view: 'CURRENT' };
const paymentsUnavailableMessage = '普通线上支付和充值暂未开放。历史记录只读，赠送权益不收款。';

function clearListingReview() {
  listingReviewState.generation++;
  for (const controller of listingReviewState.controllers) controller.abort();
  for (const url of listingReviewState.urls) URL.revokeObjectURL(url);
  listingReviewState.controllers.clear(); listingReviewState.urls.clear(); listingReviewState.busy = false;
  listingReviewState.view = 'CURRENT';
  for (const id of ['listingReviewList', 'listingReviewDetail', 'listingReviewPages', 'listingReviewStatus',
    'privacyMaintenanceStatus','privacyMaintenanceJobs','privacyMaintenanceEvidence','privacyMaintenancePages','privacyEvidenceStatus']) {
    const node = document.getElementById(id); if (node) node.replaceChildren();
  }
}

function listingReviewContext(section = 'listingReview') {
  const token = authToken, generation = listingReviewState.generation;
  return { token, current: () => token && token === authToken && generation === listingReviewState.generation && state.currentSection === section };
}
async function listingReviewRequest(context, endpoint, command, bytes = false, prefix = '/admin/listing-reviews') {
  const controller = new AbortController(); listingReviewState.controllers.add(controller);
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    if (!context.current()) throw new Error('页面或账号已变化。');
    const response = await fetch(`${API_BASE_URL}${prefix}${endpoint}`, { method: command ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${context.token}`, ...(command ? { 'Content-Type': 'application/json' } : {}) },
      body: command ? JSON.stringify(command) : undefined, cache: 'no-store', credentials: 'omit', redirect: 'error', signal: controller.signal });
    if (!context.current()) throw new Error('页面或账号已变化。');
    if (!response.ok) {
      const failure = await response.json().catch(() => ({}));
      throw new Error(typeof failure.error === 'string' ? failure.error.slice(0, 500) : '读取未完成，请刷新后重试。');
    }
    if (bytes) {
      const type = response.headers.get('Content-Type')?.split(';')[0] || '', limit = 10485760;
      if (!['image/jpeg','image/png','image/gif','image/webp'].includes(type)) throw new Error('图片响应无效。');
      if (Number(response.headers.get('Content-Length')) > limit) throw new Error('图片响应过大。');
      let blob;
      if (response.body?.getReader) {
        const reader = response.body.getReader(), chunks = []; let size = 0;
        try {
          while (true) {
            const part = await reader.read(); if (part.done) break;
            size += part.value.byteLength;
            if (!context.current() || controller.signal.aborted || size > limit) throw new Error('图片读取未完成。');
            chunks.push(part.value);
          }
          blob = new Blob(chunks, { type });
        } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
      } else blob = await response.blob();
      if (!context.current() || controller.signal.aborted || !blob.size || blob.size > limit) throw new Error('图片读取未完成。');
      return blob;
    }
    return await response.json();
  } finally { clearTimeout(timer); listingReviewState.controllers.delete(controller); }
}
async function loadListingReviewImage(context, endpoint, alt, prefix) {
  const blob = await listingReviewRequest(context, endpoint, null, true, prefix);
  if (!context.current()) throw new Error('页面已变化。');
  const url = URL.createObjectURL(blob), image = document.createElement('img');
  const controller = new AbortController(); listingReviewState.controllers.add(controller);
  listingReviewState.urls.add(url);
  image.alt = alt; image.className = 'max-w-full max-h-80 object-contain'; image.src = url;
  let rejectDecode;
  const aborted = () => rejectDecode?.(new Error('图片显示未完成。'));
  controller.signal.addEventListener('abort', aborted, { once: true });
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    await Promise.race([image.decode(), new Promise((_, reject) => { rejectDecode = reject; })]);
    if (!context.current() || controller.signal.aborted || !image.naturalWidth || !image.naturalHeight) throw new Error();
    return image;
  } catch {
    image.removeAttribute('src'); URL.revokeObjectURL(url); listingReviewState.urls.delete(url);
    throw new Error('图片无法正常显示，请重试；全部图片可查看后才能通过审核或结案。');
  } finally {
    clearTimeout(timer); controller.signal.removeEventListener('abort', aborted); listingReviewState.controllers.delete(controller);
  }
}
function clearListingReviewImages(host) {
  for (const image of host.children) {
    if (listingReviewState.urls.delete(image.src)) URL.revokeObjectURL(image.src);
  }
  host.replaceChildren();
}

function recentSalePhotoSources(row) {
  const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
  if (row.source === 'CONSIGNMENT' && uuid(row.inventoryId) && Array.isArray(row.productPhotos)) {
    return row.productPhotos.slice(0, 6).filter(p => uuid(p.id) && Number.isInteger(p.index) && p.index >= 0 && p.index < 6)
      .map(p => ({ index:p.index, prefix:'/service-inventory', path:`/${row.inventoryId}/evidence/${p.id}` }));
  }
  if (!Number.isSafeInteger(row.orderId) || row.orderId <= 0 || !Array.isArray(row.photoIndices)
    || row.photoIndices.length > 5 || new Set(row.photoIndices).size !== row.photoIndices.length
    || row.photoIndices.some(index => !Number.isSafeInteger(index) || index < 0 || index > 4)) return [];
  return row.photoIndices.map(index => ({index, prefix:'/admin/orders', path:`/${row.orderId}/photos/item/${index}`}));
}

function missingSaleCoverMessage(row) {
  if (row.missingCoverReason==='SAME_APPLICATION') return '缺少可比首图，两次记录来自同一申请物品，请人工核对。';
  if (row.missingCoverReason==='TITLE_AND_SIZE') return '缺少可比首图，商品名称和三项尺寸相符，请人工核对。';
  return '请核对保留的成交照片。';
}

function comparisonPaths(listing) {
  return (listing.photoPaths || []).filter(path=>/^\/admin\/duplicate-photos\/(listing|inventory)\/[a-f0-9-]{36}\/(DIRECT|WAREHOUSE)\/[a-f0-9-]+\/[0-5]$/i.test(path));
}
function comparisonStatus(status) {
  return ({ACTIVE:'在售',PUBLISHED:'在售',HOLD:'已预留',SOLD:'已售',WITHDRAWN:'已下架',UNLISTED:'已下架',UNKNOWN:'状态待核实'})[status] || status || '';
}
function activeComparisonImages(listing) {
  return (listing.images || []).slice(0,5).flatMap(raw => {
    try {
      const url = new URL(raw, API_BASE_URL);
      if (url.username || url.password || !(url.protocol === 'https:' || (url.origin === new URL(API_BASE_URL).origin && url.protocol === 'http:'))) return [];
      return [url.href];
    } catch { return []; }
  });
}
function renderActiveComparison(host, listing, context) {
  const p = document.createElement('p');
  p.textContent = (listing.source === 'WAREHOUSE' ? '仓库寄卖' : '直接上架') + ' · ' + listing.title + ' · ' + comparisonStatus(listing.status);
  host.appendChild(p);
  for (const path of comparisonPaths(listing)) {
    const button=document.createElement('button'); button.type='button'; button.textContent='查看原商品照 '+(comparisonPaths(listing).indexOf(path)+1);
    button.onclick=async()=>{button.disabled=true;try{host.append(await loadListingReviewImage(context,path,'原商品照',''));button.remove();}
      catch{if(context.current()){button.textContent='重试查看原商品照';button.disabled=false;}}};
    host.appendChild(button);
  }
  for (const url of activeComparisonImages(listing)) {
    const img=document.createElement('img'); img.alt='在售商品公开照'; img.loading='lazy'; img.referrerPolicy='no-referrer';
    img.className='max-w-48 max-h-48 object-contain'; img.src=url; host.appendChild(img);
  }
}
function showRecentSaleComparisons(context, host, comparisons) {
  const paragraph = (target, text) => {
    const p = document.createElement('p'); p.className = 'mb-2'; p.textContent = text; target.appendChild(p); return p;
  };
  const rows = Array.isArray(comparisons) ? comparisons.slice(0, 5) : [];
  if (!rows.length) paragraph(host, '没有可显示的已售对照记录。');
  for (const row of rows) {
    if (!row || (row.source !== 'CONSIGNMENT' && !(Number.isSafeInteger(row.itemId) && row.itemId > 0)) || typeof row.title !== 'string') continue;
    const card = document.createElement('section'); card.className = 'card mb-3'; host.appendChild(card);
    paragraph(card, row.source==='CONSIGNMENT' ? '仓库寄卖 · '+row.title : row.title);
    if (row.soldAt) paragraph(card, `成交 ${formatDateTime(row.soldAt)}`);
    const front = row.frontMatch;
    const matchedPhoto = front && Number.isInteger(front.imageIndex) && front.imageIndex > 0 && front.imageIndex < 5
      ? `第 ${front.imageIndex + 1} 张与成交首图` : null;
    const cover = matchedPhoto && ['EXACT', 'HIGH'].includes(front.strength)
      ? matchedPhoto + (front.strength === 'EXACT' ? '相同' : '高度相似')
      : { EXACT: '首图相同', HIGH: '首图高度相似' }[row.cover];
    const supporting = { CORROBORATED: '补图也有相符细节', MISSING: '补图不足', INCONCLUSIVE: '补图不足以确认是否同一件' }[row.supplementary];
    paragraph(card, cover ? [cover, supporting].filter(Boolean).join(' · ') : missingSaleCoverMessage(row));
    const originals=recentSalePhotoSources(row);
    if (!originals.length) {
      paragraph(card, '暂无可读取的成交原图。');
      continue;
    }
    const photos = document.createElement('div'); photos.className = 'flex flex-wrap gap-3'; card.appendChild(photos);
    const button = document.createElement('button'); button.type = 'button'; button.className = 'btn-gray my-2';
    button.textContent = '打开成交原图'; card.appendChild(button);
    const status = paragraph(card, ''); status.setAttribute('role', 'status');
    button.addEventListener('click', async () => {
      if (!context.current() || button.disabled || listingReviewState.busy) return;
      button.disabled = true;
      status.textContent = '正在读取成交原图…';
      try {
        for (const photo of originals) {
          const img = await loadListingReviewImage(context, photo.path,
            photo.index === 0 ? '成交首图' : `成交补图 ${photo.index + 1}`, photo.prefix);
          if (!context.current()) return;
          photos.appendChild(img);
        }
        status.textContent = '可对比本次首图和同一角度的细节。';
      } catch {
        if (!context.current()) return;
        clearListingReviewImages(photos);
        status.textContent = '成交原图暂时无法读取，可重试。';
        button.disabled = false;
      }
    });
  }
}
async function loadListingReviews(page = 1) {
  clearListingReview();
  const context = listingReviewContext(); if (!context.current()) return;
  setText('listingReviewStatus', '正在读取待审核商品…');
  try {
    const data = await listingReviewRequest(context, `?page=${page}`);
    if (!context.current()) return;
    if (!Array.isArray(data.reviews) || data.reviews.length > 25 || !Number.isSafeInteger(data.total) || data.total < 0) throw new Error('审核列表响应无效。');
    const host = document.getElementById('listingReviewList');
    for (const row of data.reviews) {
      if (!/^[0-9a-f-]{36}$/i.test(row.id) || typeof row.title !== 'string') throw new Error('审核记录无效。');
      const button = document.createElement('button'); button.type = 'button'; button.className = 'card block w-full text-left';
      button.textContent = `${row.title} · ${row.status === 'APPEALED' ? '申诉待复核'
        : row.reasons?.includes('IMAGE_POLICY_SUSPECTED') ? '图片需复核' : '待审核'}`;
      button.addEventListener('click', () => openListingReview(row.id)); host.appendChild(button);
    }
    setText('listingReviewStatus', data.total ? `共有 ${data.total} 项待审核。` : '暂无待审核商品。');
    renderPagination('listingReviewPages', page, Math.max(1, Math.ceil(data.total / 25)), loadListingReviews);
  } catch (error) { if (context.current()) setText('listingReviewStatus', error.message); }
}
function refreshListingReviewView() {
  return listingReviewState.view === 'CURRENT' ? loadListingReviews() : loadExpiredListingAppeals(1, listingReviewState.view);
}

async function loadExpiredListingAppeals(page = 1, caseState = 'PENDING') {
  if (!['PENDING','CLOSED'].includes(caseState)) return;
  clearListingReview(); listingReviewState.view = caseState;
  const context = listingReviewContext(); if (!context.current()) return;
  setText('listingReviewStatus', caseState === 'CLOSED' ? '正在读取已结案申诉…' : '正在读取过期未决申诉…');
  try {
    const data = await listingReviewRequest(context, `/appeals?page=${page}&state=${caseState}`);
    if (!context.current()) return;
    if (!Array.isArray(data.cases) || data.cases.length > 25 || data.page !== page || data.pageSize !== 25
      || data.state !== caseState || !Number.isSafeInteger(data.total) || data.total < 0) throw new Error('申诉队列响应无效。');
    const labels = { READY: '待核查结案', CLOSED: '已结案', SELF_REVIEW_FORBIDDEN: '本人商品，需由其他管理员处理',
      SOURCE_REVIEW_REQUIRED: '原始记录需核查', POLICY_REVIEW_REQUIRED: '审核规则需核查', CURRENT_REVIEW_REQUIRED: '请使用当前审核入口' };
    const host = document.getElementById('listingReviewList');
    for (const row of data.cases) {
      if (!/^[0-9a-f-]{36}$/i.test(row.id) || typeof row.title !== 'string') throw new Error('申诉记录无效。');
      const button = document.createElement('button'); button.type = 'button'; button.className = 'card block w-full text-left';
      button.textContent = `${row.title} · ${labels[row.eligibility] || '状态待核查'}`;
      button.addEventListener('click', () => openExpiredListingAppeal(row.id)); host.appendChild(button);
    }
    setText('listingReviewStatus', `${caseState === 'CLOSED' ? '已结案' : '过期未决'}申诉共 ${data.total} 项。结案不会自动发布商品。`);
    renderPagination('listingReviewPages', page, Math.max(1, Math.ceil(data.total / 25)), value => loadExpiredListingAppeals(value, caseState));
  } catch (error) { if (context.current()) setText('listingReviewStatus', error.message); }
}

async function openExpiredListingAppeal(id) {
  listingReviewState.generation++;
  for (const controller of listingReviewState.controllers) controller.abort();
  for (const url of listingReviewState.urls) URL.revokeObjectURL(url);
  listingReviewState.urls.clear(); listingReviewState.busy = false;
  const context = listingReviewContext(), host = document.getElementById('listingReviewDetail'); host.replaceChildren();
  const paragraph = text => { const p = document.createElement('p'); p.className = 'whitespace-pre-wrap mb-2'; p.textContent = text; host.appendChild(p); return p; };
  try {
    const row = await listingReviewRequest(context, `/appeals/${id}`); if (!context.current()) return;
    if (row.id !== id || !Number.isSafeInteger(row.reviewRevision) || row.reviewRevision < 1 || !row.content
      || !Number.isSafeInteger(row.imageCount) || row.imageCount < 0 || row.imageCount > 5) throw new Error('申诉详情无效。');
    const fields = { title: '标题', category: '分类', description: '描述', conditionLabel: '成色', dimensions: '尺寸', pickupCity: '城市', pickupAddress: '取货位置' };
    for (const [field, label] of Object.entries(fields)) paragraph(`${label}：${String(row.content[field] ?? '')}`);
    paragraph(`原审核说明：${row.originalDecisionReason || '未记录'}`);
    paragraph(`申诉理由：${row.appeal || '需核查原始记录'}`);
    paragraph('本轮审核已失效。结案只处理原申诉；后续发布仍需重新提交审核。');
    if (row.closure) {
      const labels = { UPHELD: '维持原决定', OVERTURNED: '申诉成立' };
      if (!['UPHELD','OVERTURNED'].includes(row.closure.outcome) || row.closure.reviewId !== id || row.closure.publicationRestored !== false
        || row.closure.requiresNewReview !== true || typeof row.closure.reason !== 'string'
        || row.closure.reason.length < 5 || row.closure.reason.length > 500) throw new Error('结案结果需重新核查。');
      paragraph(`结案结果：${labels[row.closure.outcome]}`); paragraph(`结案理由：${row.closure.reason}`);
      paragraph(`结案时间：${formatDateTime(row.closure.closedAt)}`); return;
    }
    if (row.eligibility !== 'READY' || !Number.isSafeInteger(row.appealRevision) || row.appealRevision < 1) {
      const messages = { SELF_REVIEW_FORBIDDEN: '不能处理自己的商品申诉，请由其他管理员核查。',
        SOURCE_REVIEW_REQUIRED: '原始记录不完整，需先核查来源和证据；当前保留待处理。',
        POLICY_REVIEW_REQUIRED: '原审核规则尚需核查；当前保留待处理。',
        CURRENT_REVIEW_REQUIRED: '本轮仍在有效期，请通过当前审核入口处理。' };
      paragraph(messages[row.eligibility] || '申诉状态已变化，请刷新。'); return;
    }
    const imageHost = document.createElement('div'); imageHost.className = 'flex flex-wrap gap-3'; host.appendChild(imageHost);
    const imageButton = document.createElement('button'); imageButton.type = 'button'; imageButton.className = 'btn-gray my-3';
    imageButton.textContent = '核查原审核全部图片'; imageButton.hidden = row.imageCount === 0; host.appendChild(imageButton);
    const outcome = document.createElement('select'); outcome.className = 'input block my-3'; outcome.setAttribute('aria-label', '申诉结案结果');
    for (const [value, text] of [['','请选择结案结果'],['UPHELD','维持原决定'],['OVERTURNED','申诉成立']]) {
      const option = document.createElement('option'); option.value = value; option.textContent = text; outcome.appendChild(option);
    }
    host.appendChild(outcome);
    const reason = document.createElement('textarea'); reason.className = 'input w-full my-3'; reason.maxLength = 500;
    reason.setAttribute('aria-label', '结案理由'); reason.placeholder = '说明证据及结案依据（5–500 字，卖家可见）'; host.appendChild(reason);
    const label = document.createElement('label'); label.className = 'block my-3';
    const acknowledged = document.createElement('input'); acknowledged.type = 'checkbox'; label.appendChild(acknowledged);
    label.appendChild(document.createTextNode(' 已核查本轮申诉及原审核证据，确认此结案决定')); host.appendChild(label);
    const close = document.createElement('button'); close.type = 'button'; close.className = 'btn-gray'; close.textContent = '确认结案'; host.appendChild(close);
    const status = paragraph('证据不可读取或不完整时，请保留待处理。'); status.setAttribute('role', 'status');
    let imagesReady = row.imageCount === 0, imagesLoading = false;
    const update = () => {
      close.disabled = listingReviewState.busy || imagesLoading || !imagesReady || !acknowledged.checked || !outcome.value || reason.value.trim().length < 5 || reason.value.trim().length > 500;
      outcome.disabled = reason.disabled = acknowledged.disabled = listingReviewState.busy;
      imageButton.disabled = listingReviewState.busy || imagesLoading || imagesReady;
    };
    outcome.addEventListener('change', update); reason.addEventListener('input', update); acknowledged.addEventListener('change', update); update();
    imageButton.addEventListener('click', async () => {
      if (!context.current() || listingReviewState.busy || imagesLoading || imagesReady) return;
      imagesLoading = true; imagesReady = false; clearListingReviewImages(imageHost); update();
      try {
        for (let index = 0; index < row.imageCount; index++) {
          status.textContent = `正在打开原审核图片 ${index + 1}/${row.imageCount}…`;
          const img = await loadListingReviewImage(context, `/appeals/${id}/images/${index}`, `原审核图片 ${index + 1}`);
          if (!context.current()) return;
          imageHost.appendChild(img);
        }
        imagesReady = true; status.textContent = '请结合申诉理由核查全部证据，再填写结案决定。';
      } catch (error) { if (context.current()) { clearListingReviewImages(imageHost); status.textContent = `图片核查未完成，暂不能结案。${error.message}`; } }
      finally { if (context.current()) { imagesLoading = false; update(); } }
    });
    close.addEventListener('click', async () => {
      if (!context.current() || close.disabled || listingReviewState.busy) return;
      listingReviewState.busy = true; imageButton.disabled = true; update();
      try {
        const result = await listingReviewRequest(context, `/appeals/${id}/close`, { operationKey: crypto.randomUUID(),
          reviewRevision: row.reviewRevision, appealRevision: row.appealRevision, outcome: outcome.value, reason: reason.value.trim() });
        if (!context.current()) return;
        if (result.reviewId !== id || result.outcome !== outcome.value || result.reason !== reason.value.trim()
          || result.publicationRestored !== false || result.requiresNewReview !== true) throw new Error('结案响应需核查。');
        await openExpiredListingAppeal(id);
      } catch (error) {
        if (context.current()) status.textContent = `未确认结案结果，请刷新详情或查看已结案队列；不要重复提交。${error.message}`;
        // Remain disabled after uncertainty. A fresh GET observes the result.
      }
    });
  } catch (error) { if (context.current()) { host.replaceChildren(); setText('listingReviewStatus', error.message); } }
}
async function openListingReview(id) {
  // Replace the previous detail and invalidate its late image/decision calls.
  listingReviewState.generation++;
  for (const controller of listingReviewState.controllers) controller.abort();
  for (const url of listingReviewState.urls) URL.revokeObjectURL(url);
  listingReviewState.urls.clear(); listingReviewState.busy = false;
  const context = listingReviewContext(), host = document.getElementById('listingReviewDetail'); host.replaceChildren();
  try {
    const row = await listingReviewRequest(context, `/${id}`); if (!context.current()) return;
    if (row.id !== id || !Number.isSafeInteger(row.revision) || row.revision < 1 || !row.content || !Number.isSafeInteger(row.imageCount) || row.imageCount < 0 || row.imageCount > 5) throw new Error('审核详情无效。');
    if (row.canDecide !== true || row.validity !== 'CURRENT') {
      setText('listingReviewStatus', '本轮审核已失效或已处理，请刷新列表。'); return;
    }
    if (row.reasons?.includes('IMAGE_POLICY_SUSPECTED')) {
      const notice = document.createElement('p');
      notice.className = 'mb-2 font-semibold';
      notice.textContent = '图片初筛发现疑点。请查看原图后独立判断，再填写复核结果。';
      host.appendChild(notice);
    }
    for (const [label, value] of Object.entries(row.content)) {
      const p = document.createElement('p'); p.className = 'whitespace-pre-wrap mb-2';
      const labels = { title: '标题', category: '分类', description: '描述', conditionLabel: '成色', dimensions: '尺寸', pickupCity: '城市', pickupAddress: '取货位置' };
      p.textContent = label === 'damageDisclosure'
        ? '卖家损伤说明：' + (value?.status === 'KNOWN' ? (value.details || '有已知损伤') : value?.status === 'NONE' ? '未发现损伤' : '未填写')
        : `${labels[label] || '内容'}：${String(value ?? '')}`; host.appendChild(p);
    }
    if (row.appeal) { const p = document.createElement('p'); p.textContent = `申诉原因：${row.appeal}`; host.appendChild(p); }
    let currentPhotos = host;
    if (row.reasons?.some(r => ['RECENTLY_SOLD_DUPLICATE','ACTIVE_DUPLICATE'].includes(r))) {
      const comparison = document.createElement('div'); comparison.className = 'grid gap-4 lg:grid-cols-2 mt-3';
      currentPhotos = document.createElement('section');
      const earlierPhotos = document.createElement('section');
      for (const [column, title] of [[currentPhotos, '本次发布照片'], [earlierPhotos, '同一卖家的对比商品']]) {
        const heading = document.createElement('h4'); heading.className = 'font-semibold mb-2';
        heading.textContent = title; column.appendChild(heading); comparison.appendChild(column);
      }
      host.appendChild(comparison);
      for (const listing of row.activeListings || []) renderActiveComparison(earlierPhotos,listing,context);
      if (row.reasons.includes("RECENTLY_SOLD_DUPLICATE")) showRecentSaleComparisons(context, earlierPhotos, row.recentSaleComparisons);
    }
    const imageHost = document.createElement('div'); imageHost.className = 'flex flex-wrap gap-3'; currentPhotos.appendChild(imageHost);
    const imageButton = document.createElement('button'); imageButton.type = 'button'; imageButton.className = 'btn-gray my-3'; imageButton.textContent = '打开全部待审核图片';
    let imagesReady = row.imageCount === 0, imagesLoading = false;
    imageButton.hidden = imagesReady; currentPhotos.appendChild(imageButton);
    const status = document.createElement('p'); status.setAttribute('role', 'status'); host.appendChild(status);
    const reason = document.createElement('textarea'); reason.className = 'input w-full my-3'; reason.maxLength = 500;
    reason.setAttribute('aria-label', '审核决定理由'); reason.placeholder = '请说明审核决定（5–500 字，卖家可见）'; host.appendChild(reason);
    const approve = document.createElement('button'), reject = document.createElement('button');
    for (const [button, label] of [[approve, '通过审核'], [reject, '退回修改']]) { button.type = 'button'; button.className = 'btn-gray mr-3'; button.textContent = label; host.appendChild(button); }
    const updateButtons = () => {
      const invalidReason = reason.value.trim().length < 5 || reason.value.trim().length > 500;
      approve.disabled = listingReviewState.busy || imagesLoading || !imagesReady || invalidReason;
      reject.disabled = listingReviewState.busy || imagesLoading || invalidReason;
      reason.disabled = listingReviewState.busy;
      imageButton.disabled = listingReviewState.busy || imagesLoading || imagesReady;
    };
    reason.addEventListener('input', updateButtons);
    updateButtons();
    imageButton.addEventListener('click', async () => {
      if (!context.current() || listingReviewState.busy || imagesLoading || imagesReady) return;
      imagesLoading = true; imagesReady = false; clearListingReviewImages(imageHost); updateButtons();
      try {
        for (let index = 0; index < row.imageCount; index++) {
          status.textContent = `正在打开待审核图片 ${index + 1}/${row.imageCount}…`;
          const img = await loadListingReviewImage(context, `/${id}/images/${index}`, index === 0 ? '待审核首图' : `待审核补图 ${index + 1}`);
          if (!context.current()) return;
          imageHost.appendChild(img);
        }
        imagesReady = true; status.textContent = '请核查全部图片后作出决定。';
      } catch (error) { if (context.current()) { clearListingReviewImages(imageHost); status.textContent = error.message; } }
      finally { if (context.current()) { imagesLoading = false; updateButtons(); } }
    });
    const decide = async action => {
      if (!context.current() || listingReviewState.busy || imagesLoading || (action === 'APPROVE' && !imagesReady)) return;
      const explanation = reason.value.trim(); if (explanation.length < 5 || explanation.length > 500) { status.textContent = '请填写 5–500 字的审核理由。'; return; }
      listingReviewState.busy = true; updateButtons();
      try {
        const result = await listingReviewRequest(context, `/${id}/decision`, { operationKey: crypto.randomUUID(), revision: row.revision, action, reason: explanation });
        if (!context.current()) return;
        if (result.id !== id || result.revision !== row.revision + 1 || result.status !== (action === 'APPROVE' ? 'APPROVED' : 'REJECTED')
          || result.decisionReason !== explanation || (typeof result.published !== "boolean" || (result.published && (action !== "APPROVE" || !Number.isSafeInteger(result.publishedItemId)))) || result.canDecide !== false) throw new Error('审核回执不匹配，请核查结果。');
        await loadListingReviews();
        if (authToken === context.token && state.currentSection === 'listingReview') showSuccess(action === 'APPROVE' ? (result.published ? '复核已通过，商品已公开上架，发布奖励从本次上架开始计时。' : '审核已通过。商品尚未发布，卖家可继续发布。') : '已退回修改，卖家可查看审核理由。');
      } catch (error) {
        if (context.current()) status.textContent = `未确认操作结果，请先刷新审核状态。${error.message}`;
        // Keep writes disabled after uncertainty; refresh observes the result.
      }
    };
    approve.addEventListener('click', () => decide('APPROVE')); reject.addEventListener('click', () => decide('REJECT'));
  } catch (error) { if (context.current()) setText('listingReviewStatus', error.message); }
}

function validEvidenceMaintenanceReceipt(row) {
  return row && /^[a-f0-9-]{36}$/i.test(row.id) && Number.isSafeInteger(row.revision) && row.revision > 0 && row.attached === false
    && ['PENDING','VERIFY_REQUIRED','RECONCILING','AVAILABLE','MISSING','DELETE_PENDING','DELETE_UNCERTAIN','DELETED'].includes(row.status)
    && row.overallCompleted === false && row.backupVerification === 'PENDING'
    && Number.isFinite(Date.parse(row.createdAt)) && (row.cleanupEligibleAfter === null || Number.isFinite(Date.parse(row.cleanupEligibleAfter)));
}
async function loadPrivacyMaintenance(page = 1) {
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) return;
  clearListingReview();
  const context = listingReviewContext('privacyMaintenance'); if (!context.current()) return;
  setText('privacyMaintenanceStatus', '正在读取维护状态…');
  const request = (prefix, endpoint = '', command) => listingReviewRequest(context, endpoint, command, false, prefix);
  try {
    const data = await request('/admin/privacy-maintenance'); if (!context.current()) return;
    const names = { EXPIRY: '到期资料处理', EVIDENCE: '到期未提交附件', DELETION: '已排队注销任务', HEALTH: '维护状态核查' };
    if (!Array.isArray(data.jobs) || data.jobs.length < 2 || data.jobs.length > 4
      || new Set(data.jobs.map(row => row.name)).size !== data.jobs.length
      || data.jobs.some(row => !Object.prototype.hasOwnProperty.call(names, row.name))) throw new Error('维护状态响应无效。');
    const states = { NOT_STARTED: '未运行', RUNNING: '运行中', SUCCEEDED: '本次运行完成', FAILED: '运行未完成' };
    const host = document.getElementById('privacyMaintenanceJobs');
    for (const row of data.jobs) {
      const card = document.createElement('div'); card.className = 'card';
      const heading = document.createElement('p'); heading.textContent = `${names[row.name] || '维护任务'}：${states[row.state] || '状态待确认'}`; card.appendChild(heading);
      const detail = document.createElement('p'); detail.className = 'text-sm mt-2';
      detail.textContent = row.stale || row.leaseExpired ? '记录过期或任务可能中断，需要核查。' : `最近成功运行：${formatDateTime(row.lastSuccessAt)}`; card.appendChild(detail);
      if (row.name === 'HEALTH' && row.summary) {
        const dependency = document.createElement('p'); dependency.className = 'text-sm mt-2';
        const labels = { REACHABLE: '可连接', UNAVAILABLE: '不可连接', NOT_CONFIGURED: '未配置', NOT_PROBED: '未核查' };
        dependency.textContent = `数据库：${labels[row.summary.database] || '未知'}；缓存：${labels[row.summary.redis] || '未知'}；对象存储：${labels[row.summary.objectStorage] || '未知'}`;
        card.appendChild(dependency);
      }
      if (row.name === 'EXPIRY' && row.summary) {
        const reviews = document.createElement('p'); reviews.className = 'text-sm mt-2';
        const count = Number.isSafeInteger(row.summary.reviewSnapshotsRemoved) ? row.summary.reviewSnapshotsRemoved : 0;
        reviews.textContent = row.summary.reviewRetention === 'BATCH_COMPLETED'
          ? `本批清理 ${count} 条到期审核记录。图片对象和备份尚未清理。` : '审核到期清理尚未启用。';
        card.appendChild(reviews);
      }
      if (row.name === 'EVIDENCE' && row.summary) {
        const evidence = document.createElement('p'); evidence.className = 'text-sm mt-2';
        const count = key => Number.isSafeInteger(row.summary[key]) ? row.summary[key] : '待核查';
        evidence.textContent = `本批已清理 ${count('retired')} 个到期未提交附件；待确认 ${count('pending')} 个。已提交举报附件不在此任务内。`;
        card.appendChild(evidence);
      }
      if (row.name === 'HEALTH' && row.summary?.reviewRetention === 'ASSESSED') {
        const reviews = document.createElement('p'); reviews.className = 'text-sm mt-2';
        const count = key => Number.isSafeInteger(row.summary[key]) ? row.summary[key] : '待核查';
        reviews.textContent = `审核记录：到期 ${count('dueReviewSnapshots')}；受保全 ${count('heldReviewSnapshots')}；过期未决申诉 ${count('unresolvedExpiredAppeals')}；来源待核查 ${count('untrackedDueReviewSnapshots')}；待核实备份的回执 ${count('reviewReceiptsAwaitingBackupProof')}。`;
        card.appendChild(reviews);
      }
      if (row.summary?.attentionRequired) { const alert = document.createElement('p'); alert.textContent = '存在需处理的保全、备份证明、未确认附件或审核记录，请查看具体状态。'; card.appendChild(alert); }
      host.appendChild(card);
    }
    setText('privacyMaintenanceStatus', '任务运行完成不代表全部资料清理完成。外部告警送达与完整恢复仍待验收。');
  } catch (error) { if (context.current()) setText('privacyMaintenanceStatus', error.message); }
  if (!context.current()) return;
  try {
    const data = await request('/admin/evidence-maintenance', `?page=${page}`); if (!context.current()) return;
    if (!Array.isArray(data.rows) || data.rows.length > 25 || !Number.isSafeInteger(data.total) || data.total < 0 || data.page !== page || data.pageSize !== 25
      || data.rows.some(row => !validEvidenceMaintenanceReceipt(row)) || new Set(data.rows.map(row => row.id)).size !== data.rows.length) throw new Error('附件队列响应无效。');
    const host = document.getElementById('privacyMaintenanceEvidence');
    const labels = { PENDING: '上传待确认', VERIFY_REQUIRED: '需要核查', RECONCILING: '核查中', AVAILABLE: '已确认上传', MISSING: '未找到对象', DELETE_PENDING: '清理待确认', DELETE_UNCERTAIN: '清理结果不明', DELETED: '线上对象已清理' };
    for (const row of data.rows) {
      const card = document.createElement('div'); card.className = 'card';
      const p = document.createElement('p'); p.textContent = `${labels[row.status] || '状态待确认'} · ${formatDateTime(row.createdAt)}`; card.appendChild(p);
      const retiring = ['DELETE_PENDING','DELETE_UNCERTAIN'].includes(row.status);
      let busy = false; const buttons = [];
      const update = () => buttons.forEach(({ button, unavailable }) => { button.disabled = busy || unavailable; });
      const actions = row.status === 'DELETED' ? [] : retiring ? [['RETIRE','核查并继续清理']] : [['RECONCILE','核查上传结果'],['RETIRE','清理过期附件']];
      for (const [action, text] of actions) {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'btn-gray mr-3 mt-3'; button.textContent = text;
        const unavailable = action === 'RETIRE' && (!Number.isFinite(Date.parse(row.cleanupEligibleAfter)) || Date.parse(row.cleanupEligibleAfter) > Date.now());
        buttons.push({ button, unavailable }); update();
        button.addEventListener('click', async () => {
          if (!context.current() || busy || unavailable) return;
          busy = true; update();
          if (action === 'RETIRE') {
            const confirmation = await openAdminDialog({ title: '清理过期未提交附件', bodyHtml: '<p>仅处理这一个尚未提交的附件。已关联举报或存在保全时会停止。确认继续？</p>', confirmText: '确认处理', cancelText: '取消', presentation: 'drawer' });
            if (!context.current()) return;
            if (!confirmation.confirmed) { busy = false; update(); return; }
          }
          try {
            const result = await request('/admin/evidence-maintenance', `/${row.id}`, { revision: row.revision, action });
            if (!context.current()) return;
            if (!validEvidenceMaintenanceReceipt(result) || result.id !== row.id || result.revision < row.revision) throw new Error('处理回执不匹配。');
            await loadPrivacyMaintenance(page);
            if (authToken === context.token && state.currentSection === 'privacyMaintenance') setText('privacyEvidenceStatus',
              result.status === 'DELETED' ? '本次已确认线上附件清理，备份仍待核查。' : result.status === 'AVAILABLE' ? '本次已确认上传，附件继续保留。'
                : result.status === 'MISSING' ? '本次核查未找到对象；不代表全部资料已清理。' : '本次处理结果仍待确认。请刷新状态后再决定是否继续。');
          } catch (error) { if (context.current()) setText('privacyEvidenceStatus', `未确认处理结果，请先刷新；不要重复点击。${error.message}`); }
        });
        card.appendChild(button);
      }
      host.appendChild(card);
    }
    if (!data.rows.length) host.textContent = '本页没有待处理附件。';
    renderPagination('privacyMaintenancePages', page, Math.max(1, Math.ceil(data.total / 25)), loadPrivacyMaintenance);
  } catch (error) {
    if (context.current()) document.getElementById('privacyMaintenanceEvidence').textContent = error.message;
  }
}

function membershipGrantsAllowed() {
  return state.featureFlags.loaded && state.featureFlags.membershipGrantEnabled === true;
}

function syncBatchControls(batchAllowed = false, grants = false) {
  const checkbox = document.getElementById('flagBatchPublishEnabled');
  if (checkbox) {
    checkbox.disabled = !batchAllowed;
    if (!batchAllowed) checkbox.checked = false;
    checkbox.title = batchAllowed ? '' : '本版本暂未开放批量发布';
  }
  state.featureFlags.membershipGrantEnabled = grants;
  const grant = document.getElementById('grantMembership');
  if (grant) {
    grant.disabled = !grants;
    grant.hidden = !grants;
  }
}

function paymentsAreEnabled() {
  return state.featureFlags.paymentsEnabled === true;
}

function withdrawalsAreEnabled() {
  return state.featureFlags.withdrawalsEnabled === true;
}

function withdrawalReadOnlyMessage() {
  const reason = state.featureFlags.loaded ? state.featureFlags.withdrawalsMessage || '钱包提现未开放。' : '未能核对提现开关，请刷新。';
  return reason + '历史记录只读，可查看到账金额和处理记录。';
}

function renderPaymentsNoticeBanners() {
  for (const id of ['paymentsCommercializationBanner', 'paymentsWithdrawalsBanner', 'paymentsConfigBanner']) {
    const el = document.getElementById(id);
    if (!el) continue;
    const pins = state.featureFlags.paidPinEnabled;
    el.textContent = id === 'paymentsWithdrawalsBanner' ? withdrawalReadOnlyMessage() :
      (!state.featureFlags.loaded ? '正在核对支付和置顶状态，请稍后刷新。' :
        [paymentsAreEnabled() ? '普通线上支付已开放。' : '普通线上支付暂未开放。',
         pins ? 'Apple 付费置顶已开放。' : 'Apple 付费置顶暂未开放。',
         '置顶开关由发布配置管理。补偿时长不更改付款记录。'].join(' '));
    const enabled = id === 'paymentsWithdrawalsBanner' ? withdrawalsAreEnabled() : paymentsAreEnabled() && pins;
    el.className = enabled ? 'hidden' : 'rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 mb-4';
  }
  setText('withdrawalsHint', withdrawalsAreEnabled() ? '点击提现记录可展开到账金额、手续费和处理动作。' : '历史提现记录只读，当前不能打款、驳回或标记失败。');
}

const adminDialogState = {
  resolve: null,
  returnFocus: null,
  escHandler: null,
  config: null,
  fields: [],
  presentation: 'drawer',
};

const MOVING_WORKFLOW_TIME_WHEEL_IDS = ['movingWorkflowEstimatedPickupAt', 'movingWorkflowEstimatedDeliveryAt'];

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMoney(value) {
  const amount = Number(value || 0);
  if (!Number.isFinite(amount)) return 'A$0.00';
  return `A$${amount.toFixed(2)}`;
}

function formatDate(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleDateString('en-AU');
}

function formatDateTime(value, timeZone) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('en-AU', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone,
  });
}

function maskEmail(value) {
  const email = String(value || '').trim();
  if (!email) return '-';
  const atIndex = email.indexOf('@');
  if (atIndex <= 1) return email;
  const localPart = email.slice(0, atIndex);
  const domainPart = email.slice(atIndex + 1);
  const prefix = localPart.slice(0, 1);
  const suffix = localPart.length > 2 ? localPart.slice(-1) : '';
  return `${prefix}${localPart.length > 2 ? '***' : '*'}${suffix}@${domainPart}`;
}

function formatPaymentChannelLabel(channel) {
  const normalized = String(channel || '').trim().toUpperCase();
  switch (normalized) {
    case 'STRIPE':
      return 'Stripe';
    case 'APPLE_IAP':
      return 'Apple 内购';
    case 'OFFLINE':
      return '线下支付';
    case 'MOCK_WECHAT':
      return '模拟微信';
    case 'MOCK_ALIPAY':
      return '模拟支付宝';
    case 'MOCK_CARD':
      return '模拟银行卡';
    case 'MOCK_OFFLINE':
      return '模拟线下支付';
    case 'UNKNOWN':
      return '未知';
    default:
      return normalized || '-';
  }
}

function pinOrderActionLabel(action) {
  switch (String(action || '').toUpperCase()) {
    case 'CONFIRM':
      return '确认支付';
    case 'FAIL':
      return '标记失败';
    case 'CANCEL_PIN':
      return '取消置顶';
    case 'EXTEND_24H':
      return '延长24小时';
    case 'EXTEND_72H':
      return '延长72小时';
    case 'EXTEND_7D':
      return '延长7天';
    default:
      return String(action || '置顶操作');
  }
}

function normalizeMembershipGrantMode(value) {
  const normalized = String(value || '').trim().toUpperCase();
  if (normalized === 'PENDING' || normalized === '待处理') return 'PENDING';
  return 'CONFIRM';
}

function normalizeRewardType(value) {
  const normalized = String(value || '').trim().toUpperCase().replace(/\s+/g, '_');
  const compact = normalized.replace(/[^A-Z0-9_\u4e00-\u9fff]/g, '');
  if (compact === 'PIN_CREDIT' || compact === '置顶' || compact === '置顶时长') return 'PIN_CREDIT';
  if (compact === 'MEMBERSHIP_30D' || compact === 'MEMBERSHIP30D' || compact === '会员30天' || compact === '会员') {
    return 'MEMBERSHIP_30D';
  }
  if (compact === 'POINTS' || compact === '积分') return 'POINTS';
  if (compact === 'BALANCE' || compact === '余额') return 'BALANCE';
  return normalized;
}

function normalizeFeedbackRewardType(value) {
  const normalized = String(value || '').trim().toUpperCase().replace(/\s+/g, '_');
  const compact = normalized.replace(/[^A-Z0-9_\u4e00-\u9fff]/g, '');
  if (compact === 'NONE' || compact === '不发放' || compact === '无') return 'NONE';
  if (compact === 'PIN_CREDIT' || compact === '置顶' || compact === '置顶时长') return 'PIN_CREDIT';
  if (compact === 'COUPON' || compact === '代金券' || compact === '优惠券') return 'COUPON';
  if (compact === 'MEMBERSHIP_DAYS' || compact === 'MEMBERSHIPDAYS' || compact === '会员天数' || compact === '会员') {
    return 'MEMBERSHIP_DAYS';
  }
  if (compact === 'POINTS' || compact === '积分') return 'POINTS';
  if (compact === 'BALANCE' || compact === '余额') return 'BALANCE';
  return normalized;
}

function maskPhone(value) {
  const phone = String(value || '').trim();
  if (!phone) return '-';
  const digits = phone.replace(/\D/g, '');
  if (digits.length <= 4) return phone;
  return `${digits.slice(0, Math.min(4, digits.length - 3))}****${digits.slice(-3)}`;
}

function maskContact(value) {
  const contact = String(value || '').trim();
  if (!contact) return '-';
  if (contact.includes('@')) return maskEmail(contact);
  if (/\d/.test(contact)) return maskPhone(contact);
  return contact;
}

function maskAccountNumber(value) {
  const account = String(value || '').trim();
  if (!account) return '-';
  const digits = account.replace(/\D/g, '');
  if (digits.length <= 4) return account;
  return `${digits.slice(0, 2)}****${digits.slice(-4)}`;
}

function humanizeLogKey(key) {
  const map = {
    action: '操作',
    actionLabel: '操作名称',
    amount: '金额',
    adminNote: '管理员备注',
    adminEmail: '管理员邮箱',
    confirm: '二次确认',
    contactPhone: '联系电话',
    contactEmail: '联系邮箱',
    email: '邮箱',
    currentStatus: '当前状态',
    deliveryFee: '配送费',
    failedCount: '失败数量',
    ids: 'ID 列表',
    itemIds: '商品 ID 列表',
    mode: '模式',
    nextStatus: '变更后状态',
    note: '备注',
    orderId: '订单 ID',
    prevPriority: '变更前优先级',
    prevStatus: '变更前状态',
    priority: '优先级',
    quote: '报价',
    reason: '原因',
    requestedStatus: '请求状态',
    rewardType: '奖励类型',
    rewardValue: '奖励值',
    withdrawalRequestId: '提现申请 ID',
    payoutReference: '转账参考号',
    bankName: '银行名称',
    accountName: '收款户名',
    accountNumber: '银行卡号',
    bsb: 'BSB',
    withdrawableBalance: '可提现余额',
    salesTotal: '销售总额',
    sameStatus: '同状态提交',
    serviceId: '服务单 ID',
    source: '来源',
    status: '状态',
    successCount: '成功数量',
    targetId: '目标 ID',
    targetType: '目标类型',
    phone: '电话',
    mobile: '手机',
    sellerEmail: '卖家邮箱',
    buyerEmail: '买家邮箱',
    reporterEmail: '举报人邮箱',
    userEmail: '用户邮箱',
    userId: '用户 ID',
  };
  if (map[key]) return map[key];
  return String(key || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .trim()
    .replace(/\b\w/g, (match) => match.toUpperCase());
}

function formatLogValue(value, key = '') {
  if (value === null || value === undefined || value === '') return '-';
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (Array.isArray(value)) {
    return value.map((item) => formatLogValue(item, key)).filter(Boolean).join('，') || '-';
  }
  if (value instanceof Date) {
    return formatDateTime(value);
  }
  if (typeof value === 'string') {
    const normalizedKey = String(key || '').toLowerCase();
    if (normalizedKey.includes('email') || (value.includes('@') && !/\s/.test(value))) {
      return maskEmail(value);
    }
    if ((normalizedKey.includes('phone') || normalizedKey.includes('mobile') || normalizedKey.includes('tel')) && /\d/.test(value)) {
      return maskPhone(value);
    }
    if (normalizedKey.includes('accountnumber') || normalizedKey.includes('bankaccount')) {
      return maskAccountNumber(value);
    }
    return value;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value).slice(0, 6);
    return entries.length
      ? entries.map(([childKey, item]) => `${humanizeLogKey(childKey)}: ${formatLogValue(item, childKey)}`).join('；')
      : '-';
  }
  return String(value);
}

function renderLogDetailsSummary(details) {
  if (!details) return '<span class="text-gray-400">-</span>';
  if (typeof details === 'string') {
    return `<span class="break-all">${escapeHtml(details)}</span>`;
  }
  if (typeof details !== 'object') {
    return `<span>${escapeHtml(String(details))}</span>`;
  }

  const preferredOrder = [
    'reason',
    'status',
    'prevStatus',
    'nextStatus',
    'requestedStatus',
    'action',
    'ids',
    'itemIds',
    'serviceId',
    'orderId',
    'userId',
    'targetType',
    'targetId',
    'rewardType',
    'rewardValue',
    'priority',
    'confirm',
    'quote',
    'amount',
    'note',
    'adminNote',
    'source',
    'mode',
    'sameStatus',
    'successCount',
    'failedCount',
  ];

  const entries = Object.entries(details).filter(([key]) => key !== 'schema');
  entries.sort((left, right) => {
    const leftIndex = preferredOrder.indexOf(left[0]);
    const rightIndex = preferredOrder.indexOf(right[0]);
    if (leftIndex === -1 && rightIndex === -1) return left[0].localeCompare(right[0]);
    if (leftIndex === -1) return 1;
    if (rightIndex === -1) return -1;
    return leftIndex - rightIndex;
  });

  if (!entries.length) return '<span class="text-gray-400">-</span>';

  return `
    <div class="space-y-1">
      ${entries
        .slice(0, 8)
        .map(
          ([key, value]) => `
            <div>
              <span class="font-medium">${escapeHtml(humanizeLogKey(key))}：</span>
              <span class="break-all">${escapeHtml(formatLogValue(value, key))}</span>
            </div>
          `
        )
        .join('')}
    </div>
  `;
}

const adminDisplayLabels = {
  "normal": "正常",
  "banned": "已封禁",
  "user": "普通用户",
  "admin": "管理员",
  "PENDING": "待处理",
  "HANDLED": "已处理",
  "REVIEWING": "审核中",
  "REJECTED": "已拒绝",
  "ITEM": "商品",
  "USER": "用户",
  "ORDER": "订单",
  "TRADE": "买卖交易",
  "pending": "待处理",
  "in_progress": "处理中",
  "need_more_info": "待补充信息",
  "confirmed": "已确认",
  "duplicate": "重复",
  "invalid": "无效",
  "fixed": "已修复",
  "accepted": "已采纳",
  "closed": "已关闭",
  "low": "低",
  "medium": "中",
  "high": "高",
  "critical": "紧急",
  "none": "无奖励",
  "granted": "已发放",
  "not_granted": "未发放",
  "ACTIVE": "在售",
  "RESERVED": "交易占用",
  "SOLD": "已售出",
  "PAUSED": "已暂停",
  "WITHDRAWN": "已下架",
  "PENDING_REVIEW": "历史待审核",
  "REMOVED_BY_ADMIN": "管理员移除",
  "PAID": "已付款",
  "SHIPPED": "已发货",
  "COMPLETED": "已完成",
  "CANCELED": "已取消",
  "DISPUTED": "争议中",
  "PAYMENT": "付款",
  "REFUND": "退款",
  "FEE": "费用",
  "DEPOSIT": "入账",
  "FAILED": "失败",
  "CONFIRMED": "已确认",
  "IN_PROGRESS": "进行中",
  "CREATED": "已创建",
  "EXPIRED": "已过期",
  "CANCELLED": "已取消",
  "LOW": "低",
  "MEDIUM": "中",
  "HIGH": "高",
  "SELF_PICKUP": "自取",
  "PLATFORM_DELIVERY": "平台配送",
  "LEGACY_UNKNOWN": "历史记录，方式未确认",
  "OFFLINE_C2C": "双方自行交接（平台不收款）",
  "OFFLINE_GIFT": "免费赠送，无需付款",
  "UNKNOWN": "未确认",
  "CASH": "现金",
  "STRIPE": "Stripe",
  "MOCK_APPLE": "模拟 Apple 支付",
  "SERVICE": "平台配送",
  "MEMBERSHIP": "会员",
  "FEATURE": "虚拟功能",
  "RECHARGE": "充值",
  "ADMIN": "管理员发放",
  "SYSTEM": "系统事件",
  "OTHER": "其他",
  "BUG": "程序问题",
  "REPORT": "举报",
  "PAYMENT_PIN": "支付/置顶问题",
  "ACCOUNT": "账号问题",
  "ORDER_ISSUE": "自取交易问题"
};
function adminLabel(value) {
  const key = String(value ?? '');
  const warehouse={MIXED:"商品处理结果不同",REFUNDED:"已退款",RECEIVED:"已签收",ISSUE:"交接异常",DISPATCHED:"已出库",AWAITING_DEPOSIT:"待付仓储预付款",FUNDED:"预付款已到账",SETTLING:"待结清差额"};
  if(Object.hasOwn(warehouse,key))return warehouse[key];
  return Object.prototype.hasOwnProperty.call(adminDisplayLabels, key) ? adminDisplayLabels[key] : key || '-';
}
function formatStatusBadge(label, type = 'default') {
  const map = {
    success: 'bg-green-100 text-green-700',
    warning: 'bg-amber-100 text-amber-700',
    danger: 'bg-red-100 text-red-700',
    info: 'bg-blue-100 text-blue-700',
    default: 'bg-gray-100 text-gray-700',
  };
  return `<span class="px-2 py-1 rounded text-xs ${map[type] || map.default}">${escapeHtml(label || '-')}</span>`;
}

function resolveImageUrl(image) {
  const raw = String(image || '').trim();
  if (!raw) return '';

  try {
    const parsed = new URL(raw);
    if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password) {
      return parsed.href;
    }
    return '';
  } catch {
    // Local object identifiers are treated as opaque data rather than a path.
    // Encoding prevents a historical value from escaping the uploads route.
    return `${API_BASE_URL}/uploads/${encodeURIComponent(raw)}`;
  }
}

function getImages(images) {
  if (!images) return [];
  if (Array.isArray(images)) return images;
  if (typeof images === 'string') {
    try {
      const parsed = JSON.parse(images);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function parseJsonNotes(notes) {
  const raw = String(notes || '').trim();
  if (!raw || !raw.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function setInlineBanner(id, tone, message) {
  const el = document.getElementById(id);
  if (!el) return;
  const text = String(message || '').trim();
  if (!text) {
    el.className = 'hidden';
    el.textContent = '';
    return;
  }

  const toneClass =
    tone === 'warn'
      ? 'rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800'
      : tone === 'error'
      ? 'rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700'
      : 'rounded border border-sky-300 bg-sky-50 px-3 py-2 text-sm text-sky-700';

  el.className = toneClass;
  el.textContent = text;
}

function renderPlatformDeliveryNoticeBanners() {
  const enabled = Boolean(state.featureFlags.platformDeliveryEnabled);
  const backendMessage = String(state.featureFlags.platformDeliveryMessage || '').trim();
  const configMessage = enabled
    ? '平台配送已开放。管理员确认报价，买家付款后可指派配送员。'
    : backendMessage || '平台配送当前未启用。';
  const movingMessage = enabled
    ? '配送到货后由买家验货并确认收货，随后完成交易。'
    : '平台配送当前未启用。历史服务单只读。';

  setInlineBanner('platformDeliveryFlagBanner', enabled ? 'info' : 'warn', configMessage);
  setInlineBanner('movingPlatformDeliveryBanner', enabled ? 'info' : 'warn', movingMessage);
}

function formatRouteDistanceKm(value) {
  const distance = Number(value);
  if (!Number.isFinite(distance) || distance <= 0) return '未知距离';
  return `${distance.toFixed(2)} km`;
}

function formatRouteDurationMinutes(value) {
  const duration = Number(value);
  if (!Number.isFinite(duration) || duration <= 0) return '未知时长';
  return `${Math.max(1, Math.round(duration))} 分钟`;
}

function formatRouteQuoteSummary(quote) {
  if (!quote || typeof quote !== 'object') return '待平台估算';
  if (typeof quote.routeSummary === 'string' && quote.routeSummary.trim()) {
    return quote.routeSummary.trim();
  }
  const provider = String(quote.provider || 'ROUTE').trim() || 'ROUTE';
  return `${provider} · ${formatRouteDistanceKm(quote.distanceKm)} · 约 ${formatRouteDurationMinutes(quote.durationMinutes)}`;
}

function formatRouteQuoteBreakdown(quote) {
  if (!quote || typeof quote !== 'object') return '待平台估算';
  const parts = [];
  if (Number(quote.baseFee) > 0) parts.push(`基础${formatMoney(quote.baseFee)}`);
  if (Number(quote.distanceFee) > 0) parts.push(`距离${formatMoney(quote.distanceFee)}`);
  if (Number(quote.stairFee) > 0) parts.push(`楼层${formatMoney(quote.stairFee)}`);
  if (Number(quote.packingFee) > 0) parts.push(`搬运${formatMoney(quote.packingFee)}`);
  if (quote.confirmedBy && parts.length && Number.isFinite(Number(quote.totalFee))) {
    const subtotal = ['baseFee','distanceFee','stairFee','packingFee'].reduce((sum,key)=>sum+Math.round((Number(quote[key])||0)*100),0);
    const adjustment = Math.round(Number(quote.totalFee)*100)-subtotal;
    if (adjustment) parts.push('报价调整 '+(adjustment<0?'−':'+')+formatMoney(Math.abs(adjustment)/100));
  }
  const total = Number(quote.totalFee) > 0 ? formatMoney(quote.totalFee) : 'A$0.00';
  return parts.length ? `${parts.join(' · ')} · 总价 ${total}` : `总价 ${total}`;
}

function getReportEvidenceImages(report) {
  const direct = Array.isArray(report?.evidenceImages) ? report.evidenceImages : [];
  if (direct.length) return direct.filter(Boolean).slice(0, 3);

  const rawDescription = String(report?.description || '').trim();
  if (!rawDescription || !rawDescription.startsWith('{')) return [];
  try {
    const parsed = JSON.parse(rawDescription);
    if (Array.isArray(parsed?.evidenceImages)) {
      return parsed.evidenceImages.filter(Boolean).slice(0, 3);
    }
  } catch {
    // ignore
  }
  return [];
}

function trustedReportEvidenceUrl(raw) {
  try {
    if (typeof raw !== 'string' || raw.includes('%')) return null;
    const url = new URL(raw, API_BASE_URL);
    if (url.origin !== new URL(API_BASE_URL).origin || url.username || url.password || url.search || url.hash
      || !/^\/report-evidence\/[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(url.pathname)
      || (raw !== url.pathname && raw !== url.href)) return null;
    return url.href;
  } catch { return null; }
}

function renderReportEvidenceImages(report) {
  const images = getReportEvidenceImages(report);
  if (!images.length) return '';
  return `<div class="mt-2"><p class="text-xs text-gray-500 mb-1">私密证据图片（${images.length}）</p>
    <div class="flex gap-2 flex-wrap">${images.map((raw, index) => {
      const url = trustedReportEvidenceUrl(raw);
      if (!url) return '<span class="text-xs text-amber-700">历史附件待核查</span>';
      // Only the validated UUID enters markup; no external link or public image request.
      const id = new URL(url).pathname.split('/').pop();
      return `<button onclick="openPrivateReportEvidence('${id}')" class="btn-dark">查看证据 ${index + 1}</button>`;
    }).join('')}</div></div>`;
}

async function openPrivateReportEvidence(id) {
  const url = trustedReportEvidenceUrl('/report-evidence/' + id);
  await openAuthorizedPrivateImage(url, '举报附件');
}

function getInputValue(id) {
  const element = document.getElementById(id);
  return element ? String(element.value || '').trim() : '';
}

function pad2(value) {
  return String(Number(value) || 0).padStart(2, '0');
}

function parseMovingWorkflowDateTime(rawValue) {
  const text = String(rawValue || '').trim();
  if (!text) return null;

  const matched = text.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})/);
  if (matched) {
    return {
      inputValue: `${matched[1]}T${matched[2]}:${matched[3]}`,
      previewValue: `${matched[1]} ${matched[2]}:${matched[3]}`,
    };
  }

  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  const dateValue = toLocalDateKey(parsed);
  const hourValue = pad2(parsed.getHours());
  const minuteValue = pad2(parsed.getMinutes());
  return {
    inputValue: `${dateValue}T${hourValue}:${minuteValue}`,
    previewValue: `${dateValue} ${hourValue}:${minuteValue}`,
  };
}

function updateTimeWheelPreview(fieldId) {
  const preview = document.getElementById(`${fieldId}Preview`);
  if (!preview) return;
  const parsed = parseMovingWorkflowDateTime(getInputValue(fieldId));
  preview.textContent = parsed?.previewValue || '未选择';
}

function syncTimeWheelValue(fieldId) {
  const input = document.getElementById(fieldId);
  if (!input) return;
  const parsed = parseMovingWorkflowDateTime(input.value);
  input.value = parsed?.inputValue || '';
  updateTimeWheelPreview(fieldId);
}

function clearTimeWheel(fieldId) {
  const input = document.getElementById(fieldId);
  if (input) input.value = '';
  updateTimeWheelPreview(fieldId);
}

function setTimeWheelValue(fieldId, rawValue) {
  const parsed = parseMovingWorkflowDateTime(rawValue);
  const input = document.getElementById(fieldId);
  if (!input) return;
  input.value = parsed?.inputValue || '';
  updateTimeWheelPreview(fieldId);
}

function seedTimeWheelDate(fieldId, rawDateValue) {
  const input = document.getElementById(fieldId);
  if (!input || input.value) return;
  const dateValue = toLocalDateKey(rawDateValue);
  if (!dateValue) return;
  input.value = `${dateValue}T09:00`;
  updateTimeWheelPreview(fieldId);
}

function syncTimeWheelFromDate(fieldId) {
  syncTimeWheelValue(fieldId);
}

function initializeMovingWorkflowTimeWheels() {
  MOVING_WORKFLOW_TIME_WHEEL_IDS.forEach((fieldId) => {
    updateTimeWheelPreview(fieldId);
  });
}

function appendTextareaValues(id, values) {
  const el = document.getElementById(id);
  if (!el || !Array.isArray(values) || !values.length) return;
  const existing = String(el.value || '').trim();
  const merged = [existing, ...values.map((value) => String(value || '').trim()).filter(Boolean)].filter(Boolean).join('\n');
  el.value = merged;
}

async function uploadMovingWorkflowFile(file) {
  const formData = new FormData();
  formData.append('file', file, file.name || 'moving-workflow-upload');
  const result = await apiRequest('/upload', { method: 'POST', body: formData });
  if (typeof result === 'string') return result;
  if (result && typeof result === 'object') {
    return String(result.url || result.data?.url || result.fileUrl || '').trim();
  }
  return '';
}

async function handleMovingWorkflowPickupUpload(event) {
  const input = event?.target;
  const files = Array.from(input?.files || []);
  if (!files.length) return;

  try {
    setMovingWorkflowMessage('info', `正在上传 ${files.length} 个文件...`);
    const uploadedUrls = [];
    for (const file of files) {
      const url = await uploadMovingWorkflowFile(file);
      if (url) uploadedUrls.push(url);
    }

    appendTextareaValues('movingWorkflowPickupPhotos', uploadedUrls);
    setMovingWorkflowMessage('success', uploadedUrls.length ? `已上传 ${uploadedUrls.length} 个文件` : '未获取到有效上传结果');
  } catch (error) {
    console.error('❌ 上传搬运/配送取货文件失败:', error);
    setMovingWorkflowMessage('error', `上传失败：${error?.message || error}`);
  } finally {
    if (input) input.value = '';
  }
}

function setText(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = String(value);
}

function setHtml(id, html) {
  const element = document.getElementById(id);
  if (element) element.innerHTML = html;
  if (element?.tagName === 'TBODY') {
    const headers = element.closest('table')?.tHead?.rows[0]?.cells;
    if (!headers) return;
    for (const row of element.rows) {
      for (const cell of row.cells) {
        if (cell.colSpan === 1) cell.dataset.label = headers[cell.cellIndex]?.textContent.trim() || '选择';
      }
    }
  }
}

function setInputValue(id, value) {
  const element = document.getElementById(id);
  if (element) element.value = value ?? '';
}

function setCheckboxValue(id, checked) {
  const element = document.getElementById(id);
  if (element) element.checked = Boolean(checked);
}

function normalizePreviewText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function getCardPreviewLabel(card, selectors = []) {
  const list = Array.isArray(selectors) ? selectors : [selectors];
  for (const selector of list) {
    const element = card?.querySelector(selector);
    const text = normalizePreviewText(element?.textContent || '');
    if (text) return text;
  }

  return normalizePreviewText(card?.textContent || '').slice(0, 180);
}

function collectBatchPreview(checkboxSelector, labelSelectors, ids) {
  const labels = new Map();
  for (const checkbox of document.querySelectorAll(checkboxSelector)) {
    if (!checkbox.checked) continue;
    const label = getCardPreviewLabel(checkbox.closest('.card'), labelSelectors);
    labels.set(Number(checkbox.dataset?.id), label || '未命名对象');
  }
  return ids.map(id => '#' + id + ' ' + (labels.get(id) || '不在当前页，请核对编号'));
}

const adminListRequests = new Map();
function beginAdminList(resource, params, selection) {
  const filter = new URLSearchParams(params.toString());
  filter.delete('page');
  const request = { filter: filter.toString(), generation: adminResponseGeneration, token: authToken };
  const previous = adminListRequests.get(resource);
  adminListRequests.set(resource, request);
  if (previous && (previous.filter !== request.filter || previous.token !== authToken || previous.generation !== adminResponseGeneration)) {
    selection?.clear();
  }
  setHtml(resource + 'List', '');
  if (selection) updateSelectionCount();
  return () => adminListRequests.get(resource) === request &&
    request.token === authToken && request.generation === adminResponseGeneration;
}

function batchStillCurrent(resource, selection, ids) {
  const request = adminListRequests.get(resource), token = authToken, generation = adminResponseGeneration;
  return () => request === adminListRequests.get(resource) && token === authToken &&
    generation === adminResponseGeneration && ids.length === selection.size && ids.every(id => selection.has(id));
}

async function confirmBatchPreview(actionLabel, selectedCount, previewItems, context = '') {
  const lines = previewItems.length
    ? previewItems.map((item) => `<li class="break-words">${escapeHtml(item)}</li>`).join('')
    : '<li class="text-gray-400">未找到可预览对象</li>';
  const moreText =
    selectedCount > previewItems.length
      ? `<p class="mt-2 text-xs text-gray-500">另有 ${selectedCount - previewItems.length} 条未展示</p>`
      : '';

  const result = await openAdminDialog({
    title: '批量操作预览',
    subtitle: actionLabel,
    bodyHtml: `
      <div class="space-y-3 text-sm text-slate-700">
        <p><span class="font-semibold">操作：</span>${escapeHtml(actionLabel)}</p>
        <p><span class="font-semibold">已选择：</span>${selectedCount} 条${context ? ` · ${escapeHtml(context)}` : ''}</p>
        <div class="rounded-xl border border-slate-200 bg-slate-50 p-3">
          <p class="font-semibold mb-2">将处理的全部对象，请逐项核对</p>
          <ul class="list-disc pl-5 space-y-1">${lines}</ul>
          ${moreText}
        </div>
        <p class="text-gray-500">确认后将继续填写原因并执行。</p>
      </div>
    `,
    confirmText: '继续',
    cancelText: '取消',
    confirmVariant: 'danger',
  });

  return Boolean(result.confirmed);
}

function resetSectionFilters(sectionName) {
  switch (sectionName) {
    case 'users':
      setInputValue('userSearch', '');
      setInputValue('userBannedFilter', '');
      setInputValue('userRoleFilter', '');
      setInputValue('userMemberFilter', '');
      setInputValue('userHasReportFilter', '');
      setInputValue('userHasTradeFilter', '');
      setInputValue('userDateFrom', '');
      setInputValue('userDateTo', '');
      setInputValue('userSortBy', 'createdAt');
      setInputValue('userSortOrder', 'desc');
      break;
    case 'reports':
      setInputValue('reportStatus', '');
      setInputValue('reportTargetType', '');
      setInputValue('reportSearch', '');
      setInputValue('reportDateFrom', '');
      setInputValue('reportDateTo', '');
      setInputValue('reportSortBy', 'createdAt');
      setInputValue('reportSortOrder', 'desc');
      break;
    case 'feedbacks':
      setInputValue('feedbackType', '');
      setInputValue('feedbackStatus', '');
      setInputValue('feedbackPriority', '');
      setInputValue('feedbackRewardStatus', '');
      setInputValue('feedbackHasScreenshots', '');
      setInputValue('feedbackDateFrom', '');
      setInputValue('feedbackDateTo', '');
      setInputValue('feedbackSearch', '');
      break;
    case 'items':
      setInputValue('itemSearch', '');
      setInputValue('itemSeller', '');
      setInputValue('itemCategory', '');
      setInputValue('itemCity', '');
      setInputValue('itemStatus', '');
      setInputValue('itemPinned', '');
      setInputValue('itemUrgent', '');
      setInputValue('itemHasReports', '');
      setInputValue('itemMinPrice', '');
      setInputValue('itemMaxPrice', '');
      setInputValue('itemDateFrom', '');
      setInputValue('itemDateTo', '');
      break;
    case 'orders':
      setInputValue('orderSearch', '');
      setInputValue('orderItemKeyword', '');
      setInputValue('orderBuyer', '');
      setInputValue('orderSeller', '');
      setInputValue('orderStatus', '');
      setInputValue('orderHasDispute', '');
      setInputValue('orderMinAmount', '');
      setInputValue('orderMaxAmount', '');
      setInputValue('orderDateFrom', '');
      setInputValue('orderDateTo', '');
      break;
    case 'transactions':
      setInputValue('transactionType', '');
      setInputValue('transactionSource', '');
      setInputValue('transactionDateFrom', '');
      setInputValue('transactionDateTo', '');
      setInputValue('transactionMinAmount', '');
      setInputValue('transactionMaxAmount', '');
      break;
    case 'disputes':
      setInputValue('disputeReportStatus', 'PENDING');
      setInputValue('disputeDateFrom', '');
      setInputValue('disputeDateTo', '');
      break;
    case 'offline':
      setInputValue('movingKeyword', '');
      setInputValue('movingStatus', '');
      setInputValue('movingDateFrom', '');
      setInputValue('movingDateTo', '');
      setInputValue('movingSortBy', 'appointment_asc');
      setInputValue('movingScheduleDate', '');
      setCheckboxValue('movingGroupByScheduleDate', true);
      setInputValue('storageStatus', '');
      setInputValue('storageDateFrom', '');
      setInputValue('storageDateTo', '');
      resetMovingWorkflowPanel();
      break;
    case 'logs':
      setInputValue('logAction', '');
      setInputValue('logTargetType', '');
      setInputValue('logAdminId', '');
      setInputValue('logDateFrom', '');
      setInputValue('logDateTo', '');
      setInputValue('logKeyword', '');
      break;
    case 'commercialization':
      setInputValue('pinOrderSearch', '');
      setInputValue('pinOrderStatus', '');
      setInputValue('membershipSearch', '');
      setInputValue('membershipStatus', '');
      break;
    case 'withdrawals':
      setInputValue('withdrawalSearch', '');
      setInputValue('withdrawalStatus', '');
      setInputValue('withdrawalSortOrder', 'desc');
      setInputValue('withdrawalDateFrom', '');
      setInputValue('withdrawalDateTo', '');
      break;
    default:
      break;
  }
}

async function clearSectionFilters(sectionName) {
  resetSectionFilters(sectionName);
  clearSelections();

  switch (sectionName) {
    case 'users':
      await loadUsers(1);
      break;
    case 'reports':
      await loadReports(1);
      break;
    case 'feedbacks':
      await loadFeedbacks(1);
      break;
    case 'items':
      await loadItems(1);
      break;
    case 'orders':
      await loadOrders(1);
      break;
    case 'transactions':
      await loadTransactions(1);
      break;
    case 'orderSupplements':
      await loadSupplementReviewQueues();
      break;
    case 'disputes':
      await loadDisputes(1);
      break;
    case 'offline':
      await loadOfflineSection();
      break;
    case 'logs':
      await loadLogs(1);
      break;
    case 'commercialization':
      await loadCommercializationSection();
      break;
    case 'withdrawals':
      await loadWithdrawalsSection();
      break;
    default:
      break;
  }
}

async function openSectionWithPreset(sectionName, presetKey) {
  resetSectionFilters(sectionName);

  switch (`${sectionName}:${presetKey}`) {
    case 'reports:pending':
      setInputValue('reportStatus', 'unresolved');
      break;
    case 'feedbacks:pending':
      setInputValue('feedbackStatus', 'unresolved');
      break;
    case 'feedbacks:highPriorityBug':
      setInputValue('feedbackType', 'BUG');
      setInputValue('feedbackStatus', 'unresolved');
      setInputValue('feedbackPriority', 'urgent_group');
      break;
    case 'disputes:pending':
      setInputValue('disputeReportStatus', 'PENDING');
      break;
    case 'items:pendingReview':
      setInputValue('itemStatus', 'PENDING_REVIEW');
      break;
    case 'offline:pending':
      setInputValue('movingStatus', 'unresolved');
      setInputValue('storageStatus', 'PENDING');
      break;
    case 'withdrawals:pending':
      setInputValue('withdrawalStatus', 'PENDING');
      break;
    case 'orders:pendingDispute':
      setInputValue('orderHasDispute', 'open');
      break;
    case 'logs:campaigns':
      setInputValue('logTargetType', 'LaunchCampaign');
      break;
    case 'logs:activityCopy':
      setInputValue('logTargetType', 'LaunchCopy');
      break;
    case 'commercialization:undated':
      setInputValue('pinOrderStatus','UNDATED');
      setInputValue('membershipStatus','UNDATED');
      break;
    case 'commercialization:paymentExceptions':
      setInputValue('pinOrderStatus', 'EXCEPTIONS');
      break;
    default:
      break;
  }

  await showSection(sectionName);
}

function showError(message) {
  showToast(message, 'error');
}

function showSuccess(message) {
  showToast(message, 'success');
}

function recoverableLoadMessage(context, error) {
  const detail = String(error?.message || '').toLowerCase();

  if (/(401|403|登录|权限|unauthorized|forbidden)/.test(detail)) {
    return '登录状态或权限已变化，请重新登录后重试';
  }
  if (/(429|频繁|rate limit)/.test(detail)) {
    return '请求过于频繁，请稍后重试';
  }
  if (/(timeout|超时)/.test(detail)) {
    return '请求超时，请检查网络后重试';
  }
  if (/(network|failed to fetch|网络|连接)/.test(detail)) {
    return '网络连接不可用，请检查网络后重试';
  }

  return `${context}暂时无法加载，请稍后重试`;
}

function renderRecoverableLoadError(containerId, message, retryAction, options = {}) {
  const retryButtonId = `${containerId}RetryButton`;
  const retryButton = `
    <button
      id="${retryButtonId}"
      type="button"
      class="btn-red mt-3"
    >重新加载</button>
  `;
  const content = `
    <div class="card text-center text-gray-600" role="alert">
      <p>${escapeHtml(message)}</p>
      ${retryButton}
    </div>
  `;
  const tableColumnCount = Number(options.tableColumnCount || 0);

  setHtml(
    containerId,
    tableColumnCount > 0
      ? `<tr><td colspan="${tableColumnCount}" class="td">${content}</td></tr>`
      : content
  );

  document.getElementById(retryButtonId)?.addEventListener('click', async () => {
    const button = document.getElementById(retryButtonId);
    if (button?.disabled) return;
    if (button) {
      button.disabled = true;
      button.textContent = '加载中…';
    }
    try {
      await retryAction();
    } finally {
      if (button?.isConnected) {
        button.disabled = false;
        button.textContent = '重新加载';
      }
    }
  });
}

function ensureToastHost() {
  let host = document.getElementById('adminToastHost');
  if (host) return host;

  host = document.createElement('div');
  host.id = 'adminToastHost';
  host.className = 'fixed bottom-5 right-5 z-[95] flex w-full max-w-sm flex-col gap-3 px-4 pointer-events-none';
  document.body.appendChild(host);
  return host;
}

function showToast(message, type = 'info') {
  const host = ensureToastHost();
  const toast = document.createElement('div');
  const config = {
    success: {
      title: '成功',
      icon: 'fa-circle-check',
      container: 'border-emerald-200 bg-emerald-50 text-emerald-900 shadow-emerald-500/10',
      accent: 'from-emerald-500 to-teal-500',
    },
    error: {
      title: '错误',
      icon: 'fa-triangle-exclamation',
      container: 'border-rose-200 bg-rose-50 text-rose-900 shadow-rose-500/10',
      accent: 'from-rose-500 to-red-500',
    },
    info: {
      title: '提示',
      icon: 'fa-circle-info',
      container: 'border-slate-200 bg-slate-900 text-white shadow-slate-900/20',
      accent: 'from-slate-700 to-slate-900',
    },
  }[type] || {
    title: '提示',
    icon: 'fa-circle-info',
    container: 'border-slate-200 bg-slate-900 text-white shadow-slate-900/20',
    accent: 'from-slate-700 to-slate-900',
  };

  toast.className = `admin-toast pointer-events-auto overflow-hidden rounded-2xl border backdrop-blur-xl ${config.container}`;
  toast.innerHTML = `
    <div class="flex items-start gap-3 p-4">
      <div class="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${config.accent} text-white shadow-lg">
        <i class="fas ${config.icon}"></i>
      </div>
      <div class="min-w-0 flex-1">
        <p class="text-[11px] font-semibold uppercase tracking-[0.18em] ${type === 'error' ? 'text-rose-700' : type === 'success' ? 'text-emerald-700' : 'text-slate-300'}">${config.title}</p>
        <p class="mt-1 whitespace-pre-line text-sm leading-6 ${type === 'info' ? 'text-white/90' : 'text-inherit'}">${escapeHtml(message)}</p>
      </div>
      <button type="button" class="rounded-lg px-2 py-1 text-lg leading-none ${type === 'error' ? 'text-rose-700 hover:bg-rose-100' : type === 'success' ? 'text-emerald-700 hover:bg-emerald-100' : 'text-white/70 hover:bg-white/10'}" aria-label="关闭提示">×</button>
    </div>
  `;

  const close = () => {
    toast.classList.add('toast-leave');
    setTimeout(() => toast.remove(), 180);
  };
  toast.querySelector('button')?.addEventListener('click', close);
  host.appendChild(toast);
  setTimeout(close, 2800);
}

let adminResponseGeneration = 0;
async function apiRequest(endpoint, options = {}, expectBlob = false) {
  const requestToken = authToken, requestGeneration = adminResponseGeneration;
  const url = `${API_BASE_URL}${endpoint}`;
  const config = {
    method: options.method || 'GET',
    // Admin authentication is explicit Bearer auth. Omitting ambient cookies
    // keeps a cross-site request from acquiring any authentication context.
    credentials: 'omit',
    cache: 'no-store',
    headers: {
      'Authorization': authToken ? `Bearer ${authToken}` : '',
      'Cache-Control': 'no-cache',
      'Pragma': 'no-cache',
      ...(options.headers || {}),
    },
    body: options.body,
    ...(options.signal && {signal:options.signal}),
  };

  if (!(config.body instanceof FormData)) {
    config.headers['Content-Type'] = config.headers['Content-Type'] || 'application/json';
  }

  const response = await fetch(url, config);

  if (!response.ok) {
    let errorMessage = `请求失败 (${response.status})`;
    let errorCode, copyField;

    try {
      const payload = await response.json();
      if (payload?.error) errorMessage = payload.error;
      errorCode = payload?.code;
      if (errorCode === 'INVALID_ACTIVITY_COPY') copyField = {section:payload.section,locale:payload.locale};

    } catch (_) {
      // ignore json parse error
    }

    const error = new Error(errorMessage);
    error.status = response.status;
    error.code = errorCode;
    if (copyField) error.copyField = copyField;
    throw error;
  }

  const result = expectBlob ? await response.blob() : await response.json();
  if (requestToken !== authToken || requestGeneration !== adminResponseGeneration) throw new Error('登录状态已变化，请重新打开页面。');
  return result;
}

function ensureAdminDialog() {
  if (document.getElementById('adminActionModal')) return;

  const modal = document.createElement('div');
  modal.id = 'adminActionModal';
  modal.className = 'fixed inset-0 z-[80] hidden bg-slate-950/60 backdrop-blur-md';
  modal.innerHTML = `
    <div class="absolute inset-0" style="background: radial-gradient(circle at top, rgba(248,113,113,.25), rgba(15,23,42,.62));" data-admin-modal-close="true"></div>
    <div
      id="adminModalPanel" role="dialog" aria-modal="true" aria-labelledby="adminModalTitle"
      class="relative z-[81] flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-[28px] border border-white/10 bg-white shadow-[0_40px_120px_rgba(15,23,42,0.5)]"
    >
      <div class="relative overflow-hidden border-b border-white/10 bg-gradient-to-r from-slate-950 via-slate-900 to-rose-700 px-5 py-5 text-white">
        <div class="absolute inset-0 opacity-40" style="background: radial-gradient(circle at top right, rgba(255,255,255,.22), transparent 38%), radial-gradient(circle at bottom left, rgba(251,191,36,.12), transparent 30%);"></div>
        <div class="relative flex items-start justify-between gap-4">
          <div class="min-w-0 flex items-start gap-3">
            <div class="mt-1 flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-white/15 bg-white/10 text-xl shadow-lg shadow-black/10">
              <i class="fas fa-shield-halved"></i>
            </div>
            <div class="min-w-0">
              <p class="text-[11px] font-semibold uppercase tracking-[0.24em] text-white/70">ReOwn Admin Workflow</p>
              <h3 id="adminModalTitle" class="mt-1 text-2xl font-bold tracking-tight text-white">确认操作</h3>
              <p id="adminModalSubtitle" class="mt-1 text-sm leading-6 text-white/80"></p>
            </div>
          </div>
          <button
            type="button"
            class="rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-lg leading-none text-white/80 transition hover:bg-white/20 hover:text-white"
            data-admin-modal-close="true"
            aria-label="关闭弹窗"
          >
            ×
          </button>
        </div>
      </div>
      <div class="overflow-y-auto bg-slate-50 px-5 py-5">
        <div id="adminModalBody" class="rounded-2xl border border-slate-200 bg-white px-4 py-4 text-sm text-slate-700 shadow-sm"></div>
        <form id="adminModalForm" class="mt-4 space-y-3"></form>
        <p id="adminModalError" class="mt-4 hidden rounded-2xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"></p>
      </div>
      <div class="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-white px-5 py-4">
        <button type="button" id="adminModalCancel" class="rounded-xl border border-slate-300 bg-white px-4 py-2.5 font-semibold text-slate-700 transition hover:bg-slate-50">取消</button>
        <button type="button" id="adminModalConfirm" class="rounded-xl bg-gradient-to-r from-rose-600 to-orange-500 px-4 py-2.5 font-semibold text-white shadow-lg shadow-rose-500/20 transition hover:from-rose-500 hover:to-orange-400">确认</button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);
}

function buildAdminModalField(field, index) {
  const commonInputClass =
    'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm outline-none transition focus:border-red-500 focus:ring-2 focus:ring-red-500/20';
  const label = escapeHtml(field.label || `字段 ${index + 1}`);
  const placeholder = escapeHtml(field.placeholder || '');
  const value = field.value ?? '';
  const requiredBadge = field.required ? '<span class="ml-1 text-red-500">*</span>' : '';
  const helper = field.helperText
    ? `<p class="text-xs text-slate-500">${escapeHtml(field.helperText)}</p>`
    : '';

  if (field.type === 'select') {
    return `<label class="block space-y-2"><span class="block text-sm font-medium text-slate-700">${label}${requiredBadge}</span>
      <select data-admin-modal-field-index="${index}" class="${commonInputClass}">${(field.options || []).map(option =>
        `<option value="${escapeHtml(option.value)}" ${option.value === value ? 'selected' : ''}>${escapeHtml(option.label)}</option>`
      ).join('')}</select>${helper}</label>`;
  }

  if (field.type === 'textarea') {
    return `
      <label class="block space-y-2">
        <span class="block text-sm font-medium text-slate-700">${label}${requiredBadge}</span>
        <textarea
          data-admin-modal-field-index="${index}"
          rows="${field.rows || 4}"
          class="${commonInputClass} resize-y"
          placeholder="${placeholder}"
        >${escapeHtml(value)}</textarea>
        ${helper}
      </label>
    `;
  }

  if (field.type === 'checkbox') {
    return `
      <label class="flex items-center gap-3 rounded-xl border border-slate-200 px-3 py-2">
        <input data-admin-modal-field-index="${index}" type="checkbox" ${field.checked ? 'checked' : ''} class="h-4 w-4 rounded border-slate-300 text-red-600 focus:ring-red-500" />
        <div>
          <span class="block text-sm font-medium text-slate-700">${label}</span>
          ${helper}
        </div>
      </label>
    `;
  }

  return `
    <label class="block space-y-2">
      <span class="block text-sm font-medium text-slate-700">${label}${requiredBadge}</span>
      <input
        data-admin-modal-field-index="${index}"
        type="${escapeHtml(field.type || 'text')}"
        value="${escapeHtml(value)}"
        placeholder="${placeholder}"
        class="${commonInputClass}"
      />
      ${helper}
    </label>
  `;
}

function getAdminModalElements(options = {}) {
  const { ensure = true } = options;
  if (ensure) ensureAdminDialog();
  const modal = document.getElementById('adminActionModal');
  if (!modal) return null;
  return {
    modal,
    panel: modal.querySelector('#adminModalPanel'),
    title: modal.querySelector('#adminModalTitle'),
    subtitle: modal.querySelector('#adminModalSubtitle'),
    body: modal.querySelector('#adminModalBody'),
    form: modal.querySelector('#adminModalForm'),
    error: modal.querySelector('#adminModalError'),
    cancel: modal.querySelector('#adminModalCancel'),
    confirm: modal.querySelector('#adminModalConfirm'),
  };
}

function cycleAdminFocus(event, panel) {
  if (event.key !== 'Tab' || !panel) return;
  const controls = Array.from(panel.querySelectorAll('button, a[href], input, select, textarea, [tabindex]'))
    .filter(el => !el.disabled && !el.hidden && el.tabIndex >= 0 && el.getClientRects().length);
  if (!controls.length) return;
  const current = controls.indexOf(document.activeElement);
  if (current < 0 || (event.shiftKey ? current === 0 : current === controls.length - 1)) {
    event.preventDefault();
    controls[event.shiftKey ? controls.length - 1 : 0].focus();
  }
}

function closeAdminDialog(result = { confirmed: false }) {
  const elements = getAdminModalElements({ ensure: false });
  if (elements?.modal) {
    elements.modal.classList.add('hidden');
    elements.modal.classList.remove('flex');
  }
  document.body.classList.remove('overflow-hidden');
  if (adminDialogState.escHandler) {
    document.removeEventListener('keydown', adminDialogState.escHandler);
    adminDialogState.escHandler = null;
  }
  if (adminDialogState.resolve) {
    const resolve = adminDialogState.resolve;
    adminDialogState.resolve = null;
    adminDialogState.fields = [];
    adminDialogState.config = null;
    adminDialogState.returnFocus?.focus?.();
    adminDialogState.returnFocus = null;
    resolve(result);
  }
}

function showAdminDialogError(message) {
  const elements = getAdminModalElements();
  if (!elements?.error) return;
  elements.error.textContent = message;
  elements.error.classList.remove('hidden');
}

function clearAdminDialogError() {
  const elements = getAdminModalElements();
  if (!elements?.error) return;
  elements.error.textContent = '';
  elements.error.classList.add('hidden');
}

async function openAdminDialog(config = {}) {
  const elements = getAdminModalElements();
  if (!elements) return { confirmed: false };

  if (adminDialogState.resolve) {
    closeAdminDialog({ confirmed: false });
  }

  adminDialogState.returnFocus = document.activeElement;
  adminDialogState.config = {
    title: config.title || '确认操作',
    subtitle: config.subtitle || '',
    bodyHtml: config.bodyHtml || '',
    fields: Array.isArray(config.fields) ? config.fields : [],
    confirmText: config.confirmText || '确认',
    cancelText: config.cancelText || '取消',
    confirmVariant: config.confirmVariant || 'danger',
    presentation: config.presentation || 'drawer',
  };
  adminDialogState.fields = adminDialogState.config.fields;
  adminDialogState.presentation = adminDialogState.config.presentation;

  elements.title.textContent = adminDialogState.config.title;
  elements.subtitle.textContent = adminDialogState.config.subtitle;
  elements.body.innerHTML = adminDialogState.config.bodyHtml;
  elements.form.innerHTML = adminDialogState.config.fields.map((field, index) => buildAdminModalField(field, index)).join('');
  elements.confirm.textContent = adminDialogState.config.confirmText;
  elements.cancel.textContent = adminDialogState.config.cancelText;
  elements.confirm.className =
    adminDialogState.config.confirmVariant === 'dark'
      ? 'rounded-xl bg-slate-900 px-4 py-2.5 font-semibold text-white shadow-lg shadow-slate-900/20 transition hover:bg-slate-800'
      : 'rounded-xl bg-gradient-to-r from-rose-600 to-orange-500 px-4 py-2.5 font-semibold text-white shadow-lg shadow-rose-500/20 transition hover:from-rose-500 hover:to-orange-400';
  clearAdminDialogError();

  if (adminDialogState.presentation === 'modal') {
    elements.modal.className = 'fixed inset-0 z-[80] hidden items-center justify-center px-4 py-6 bg-slate-950/60 backdrop-blur-md';
    elements.panel?.classList.remove('h-full', 'max-h-none', 'max-w-xl', 'rounded-none', 'rounded-l-[28px]');
    elements.panel?.classList.add('max-h-[90vh]', 'max-w-2xl', 'rounded-[28px]');
  } else {
    elements.modal.className = 'fixed inset-0 z-[80] hidden flex items-stretch justify-end bg-slate-950/40 backdrop-blur-md';
    elements.panel?.classList.remove('max-h-[90vh]', 'max-w-2xl', 'rounded-[28px]');
    elements.panel?.classList.add('h-full', 'max-h-none', 'max-w-xl', 'rounded-none', 'rounded-l-[28px]');
  }

  elements.modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');

  return new Promise((resolve) => {
    adminDialogState.resolve = resolve;

    adminDialogState.escHandler = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeAdminDialog({ confirmed: false });
      }
      cycleAdminFocus(event, elements.panel);
    };
    document.addEventListener('keydown', adminDialogState.escHandler);

    const submit = () => {
      clearAdminDialogError();
      const values = {};

      for (const [index, field] of adminDialogState.fields.entries()) {
        const fieldElement = elements.form.querySelector(`[data-admin-modal-field-index="${index}"]`);
        if (!fieldElement) continue;

        let value;
        if (field.type === 'checkbox') {
          value = Boolean(fieldElement.checked);
        } else {
          value = String(fieldElement.value || '').trim();
        }

        if (field.required && field.type !== 'checkbox' && !value) {
          showAdminDialogError(field.requiredMessage || `${field.label || '该字段'}不能为空`);
          fieldElement.focus();
          return;
        }

        if (field.minLength && field.type !== 'checkbox' && value && String(value).length < field.minLength) {
          showAdminDialogError(field.minLengthMessage || `${field.label || '该字段'}至少需要 ${field.minLength} 个字符`);
          fieldElement.focus();
          return;
        }

        values[field.name || `field_${index}`] = value;
      }

      const validationError = config.validate?.(values);
      if (validationError) {
        showAdminDialogError(validationError);
        return;
      }
      closeAdminDialog({ confirmed: true, values });
    };

    elements.cancel.onclick = () => closeAdminDialog({ confirmed: false });
    elements.confirm.onclick = submit;
    elements.form.onsubmit = (event) => {
      event.preventDefault();
      submit();
    };

    elements.modal.querySelectorAll('[data-admin-modal-close="true"]').forEach((button) => {
      button.onclick = () => closeAdminDialog({ confirmed: false });
    });

    const firstField = elements.form.querySelector('input, textarea, select') || elements.cancel;
    setTimeout(() => { if (adminDialogState.resolve === resolve) firstField?.focus(); }, 0);
  });
}

async function promptText(message, defaultValue = '', options = {}) {
  const result = await openAdminDialog({
    title: options.title || message,
    subtitle: options.subtitle || '',
    bodyHtml: options.bodyHtml || `<p class="text-sm text-slate-600 whitespace-pre-line">${escapeHtml(message)}</p>`,
    fields: [
      {
        name: 'value',
        label: options.label || message,
        type: options.multiline ? 'textarea' : options.type || 'text',
        value: defaultValue,
        placeholder: options.placeholder || message,
        required: options.required !== false,
        minLength: options.minLength || 0,
        minLengthMessage: options.minLengthMessage,
        requiredMessage: options.requiredMessage,
        rows: options.rows || 4,
      },
    ],
    confirmText: options.confirmText || '确认',
    cancelText: options.cancelText || '取消',
    confirmVariant: options.confirmVariant || 'danger',
    presentation: options.presentation || 'drawer',
  });

  if (!result.confirmed) return null;
  const value = String(result.values?.value ?? '').trim();
  if (options.required === false && !value) return '';
  return value;
}

async function promptReason(actionLabel, required = true, minLength = 3) {
  const text = await promptText(`${actionLabel}\n请输入处理原因${required ? '（必填）' : '（可选）'}:`, '', {
    title: actionLabel,
    label: '处理原因',
    multiline: true,
    required,
    minLength,
    confirmText: '确认提交',
    confirmVariant: 'danger',
    placeholder: required ? '请输入处理原因' : '可选备注',
  });
  if (text === null) return null;
  return text;
}

async function confirmCriticalAction(actionLabel, reason) {
  const operator = adminUser?.nickname || adminUser?.email || '管理员';
  const result = await openAdminDialog({
    title: '确认操作',
    subtitle: actionLabel,
    bodyHtml: `
      <div class="space-y-3 text-sm text-slate-700">
        <p><span class="font-semibold">请确认操作：</span>${escapeHtml(actionLabel)}</p>
        <p><span class="font-semibold">操作人：</span>${escapeHtml(operator)}</p>
        <p><span class="font-semibold">原因：</span>${escapeHtml(reason || '无')}</p>
      </div>
    `,
    confirmText: '确认执行',
    cancelText: '返回修改',
    confirmVariant: 'danger',
    presentation: 'modal',
  });
  return Boolean(result.confirmed);
}

let detailReturnFocus = null;
function openDetailDrawer(title, html) {
  withdrawalDetail=null;
  clearOrderHistoryView();
  clearPrivateProofPreview();
  setText('detailDrawerTitle', title);
  setHtml('detailDrawerBody', html);
  document.getElementById('detailDrawerMask')?.classList.remove('hidden');
  if (document.getElementById('detailDrawer')?.classList.contains('hidden')) detailReturnFocus = document.activeElement;
  document.getElementById('detailDrawer')?.classList.remove('hidden');
  document.getElementById('detailDrawerClose')?.focus();
}

function closeDetailDrawer() {
  if (withdrawalDetail) setHtml('detailDrawerBody','');
  withdrawalDetail=null;
  clearOrderHistoryView();
  clearPrivateProofPreview();
  document.getElementById('detailDrawerMask')?.classList.add('hidden');
  document.getElementById('detailDrawer')?.classList.add('hidden');
  detailReturnFocus?.focus?.();
  detailReturnFocus = null;
}

function renderPagination(containerId, currentPage, totalPages, onPageChange) {
  const container = document.getElementById(containerId);
  if (!container) return;

  if (!totalPages || totalPages <= 1) {
    container.innerHTML = '';
    return;
  }

  container.innerHTML = '';

  const createButton = (label, page, active = false, disabled = false) => {
    const button = document.createElement('button');
    button.className = `page-btn ${active ? 'active' : ''}`;
    button.textContent = label;
    button.disabled = disabled;
    if (!disabled) {
      button.addEventListener('click', () => onPageChange(page));
    }
    return button;
  };

  if (currentPage > 1) {
    container.appendChild(createButton('上一页', currentPage - 1));
  }

  const pages = new Set([1, totalPages]);
  for (let i = currentPage - 2; i <= currentPage + 2; i += 1) {
    if (i >= 1 && i <= totalPages) pages.add(i);
  }

  const sortedPages = [...pages].sort((a, b) => a - b);
  let prev = 0;
  for (const page of sortedPages) {
    if (prev && page - prev > 1) {
      const dots = document.createElement('span');
      dots.className = 'px-2 text-gray-500';
      dots.textContent = '...';
      container.appendChild(dots);
    }
    container.appendChild(createButton(String(page), page, page === currentPage));
    prev = page;
  }

  if (currentPage < totalPages) {
    container.appendChild(createButton('下一页', currentPage + 1));
  }
}

const selectionHeaders = [
  ['selectAllUsers', '.user-checkbox'],
  ['selectAllItems', '.item-checkbox'],
  ['selectAllReports', '.report-checkbox'],
];

function togglePageSelection(selector, selection, checked) {
  for (const checkbox of document.querySelectorAll(selector)) {
    const id = Number(checkbox.dataset.id);
    if (!Number.isSafeInteger(id) || id <= 0 || checkbox.disabled) continue;
    checkbox.checked = checked;
    if (checked) selection.add(id);
    else selection.delete(id);
  }
  updateSelectionCount();
}

function updateSelectionCount() {
  setText('userSelectedCount', state.selectedUserIds.size);
  setText('reportSelectedCount', state.selectedReportIds.size);
  setText('itemSelectedCount', state.selectedItemIds.size);
  setText('movingSelectedCount', state.selectedMovingIds.size);
  setText('storageSelectedCount', state.selectedStorageIds.size);
  for (const [id, selector] of selectionHeaders) {
    const header = document.getElementById(id);
    if (!header) continue;
    const rows = [...document.querySelectorAll(selector)].filter(row => !row.disabled);
    const checked = rows.filter(row => row.checked).length;
    header.checked = rows.length > 0 && checked === rows.length;
    header.indeterminate = checked > 0 && checked < rows.length;
  }
}

function applyAdminBatchResult(result, requestedIds, failedKey, selection) {
  const requested = new Set(requestedIds), seen = new Set();
  if (!Array.isArray(result?.successIds) || !Array.isArray(result?.failed)) throw new Error('批量结果未确认，请刷新列表核查后再处理。');
  for (const id of result.successIds) {
    if (!requested.has(id) || seen.has(id)) throw new Error('批量结果与所选记录不匹配，请刷新核查。');
    seen.add(id);
  }
  for (const row of result.failed) {
    const id = row?.[failedKey];
    if (!requested.has(id) || seen.has(id) || typeof row.reason !== 'string') throw new Error('批量结果与所选记录不匹配，请刷新核查。');
    seen.add(id);
  }
  if (seen.size !== requested.size) throw new Error('批量结果不完整，请刷新列表核查，暂勿重复提交。');
  selection.clear();
  result.failed.forEach(row => selection.add(row[failedKey]));
  const summary = `成功 ${result.successIds.length} 条，失败 ${result.failed.length} 条。`;
  if (result.failed.length) showError(`${summary}已保留失败项选择：${result.failed.map(row => `#${row[failedKey]} ${row.reason}`).join('；')}`);
  else showSuccess(`批量处理完成：${summary}`);
}

function clearSelections() {
  state.selectedUserIds.clear();
  state.selectedReportIds.clear();
  state.reportTargetTypes.clear();
  state.selectedItemIds.clear();
  state.selectedMovingIds.clear();
  state.selectedStorageIds.clear();

  for (const [, selector] of selectionHeaders) {
    document.querySelectorAll(selector).forEach(row => { row.checked = false; });
  }
  ['selectAllMoving', 'selectAllStorage'].forEach((id) => {
    const element = document.getElementById(id);
    if (element) element.checked = false;
  });

  updateSelectionCount();
}

async function downloadExport(resource) {
  try {
    const blob = await apiRequest(`/admin/export/${resource}`, { method: 'GET' }, true);
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    const date = new Date().toISOString().slice(0, 10);
    anchor.href = url;
    anchor.download = `admin-${resource}-${date}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  } catch (error) {
    showError(`导出失败: ${error.message}`);
  }
}

let loginSubmitting = false;
async function login() {
  if (loginSubmitting || window.AdminRecovery?.isOpen()) return;
  const email = getInputValue('loginEmail');
  const password = document.getElementById('loginPassword')?.value || '';

  if (!email || !password) {
    showError('请填写完整登录信息');
    return;
  }

  loginSubmitting = true;
  const submitButton = document.getElementById('adminLoginSubmit');
  if (submitButton) submitButton.disabled = true;
  try {
    const response = await fetch(`${API_BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || '登录失败');
    }

    authToken = data.token;
    adminUser = data.user || {};

    if (data.user?.isAdmin === false) {
      throw new Error('该账户不是管理员');
    }

    localStorage.setItem('adminToken', authToken);
    localStorage.setItem('adminUser', JSON.stringify(adminUser));

    // 二次验证管理员权限（兼容老后端返回字段不完整）
    try {
      await apiRequest('/admin/stats');
    } catch (error) {
      throw new Error('该账户没有管理员接口权限');
    }

    renderAuthenticatedState();
    startSupplementReminderRefresh();
    window.SupportChatAdmin?.watchUnread();

    showSection('dashboard');
  } catch (error) {
    console.error('登录失败:', error);
    // 登录响应即使携带 token，也必须在管理员接口二次验证失败时立即丢弃，
    // 防止普通用户或过期权限会话残留在浏览器存储中。
    clearAdminSession();
    renderLoggedOutState({ replaceUrl: false });
    showError(`登录失败: ${error.message}`);
  } finally {
    loginSubmitting = false;
    if (submitButton) submitButton.disabled = false;
  }
}

function getAdminRootUrl() {
  const url = new URL(window.location.href);
  url.hash = '';
  // Clean up the legacy override parameter when navigating back to login. It
  // is intentionally ignored by API resolution and must not look functional.
  url.searchParams.delete('apiBase');
  return `${url.pathname}${url.search}` || '/';
}

function clearAdminSession() {
  window.AdminRecovery?.reset();
  window.ActivityCopyAdmin?.clear();
  clearLaunchCampaigns();
  toggleAdminNavigation(false);
  window.SupportChatAdmin?.stopUnread();
  window.SupportChatAdmin?.clear(true);
  clearSupplementReminderRefresh();
  window.ServiceResourcesAdmin?.clear();
  window.ServiceWarehouseAdmin?.clear();
  window.ServiceFieldAdmin?.clear();
  window.ServiceOperationsAdmin?.clear();
  window.ServiceDispatchAdmin?.clear();
  window.ServiceCommerceAdmin?.clear();
  clearOrderHistoryView();
  clearOrderListRefresh();
  adminResponseGeneration++;
  adminListRequests.clear();
  handoverRequests.clear();
  deliverySession=null;
  clearDailyRoute();
  movingQueryVersion++;
  state.movingServicesById.clear();
  state.selectedMovingServiceId=null;
  setHtml('movingServicesList','');
  pinOrderView=null;
  pinOrderActions.clear();
  balanceRewardBusy=null;
  withdrawalWrites.clear();
  state.withdrawalsById.clear();
  withdrawalDetail=null;
  closeAdminDialog({confirmed:false});
  for (const resource of ['withdrawals','transactions','pinOrders','memberships','rewardRecords']) {
    setHtml(resource+'List','');
    setHtml(resource+'Pagination','');
    setText(resource+'TotalCount','—');
  }
  for (const id of ['detailDrawerBody','adminModalBody','adminModalForm']) setHtml(id,'');
  for (const id of ['detailDrawerTitle','adminModalTitle','adminModalSubtitle','adminModalError','withdrawalsTotalCountFooter',
    'withdrawalsRequestCount','withdrawalsTotalAmount','withdrawalsSummaryLabel','bizPinRevenue','bizMembershipRevenue',
    'bizPinnedItems','bizActiveMembers','bizPendingOrders','bizRewardsCount','bizSandboxPinRevenue',
    'bizSandboxMembershipRevenue','bizUnverifiedEnvironmentAmount']) setText(id,'');
  state.featureFlags.paymentsEnabled = false;
  state.featureFlags.paidPinEnabled = false;
  state.featureFlags.loaded = false;
  state.featureFlags.withdrawalsEnabled = false;
  state.featureFlags.withdrawalsMessage = '';
  clearPrivateProofPreview();
  clearDeletionReview();
  clearListingReview();
  localStorage.removeItem('adminToken');
  localStorage.removeItem('adminUser');
  authToken = '';
  adminUser = null;
}

function renderLoggedOutState(options = {}) {
  const { replaceUrl = true, clearEmail = false } = options;

  state.currentSection = 'dashboard';
  closeDetailDrawer();
  closeAdminDialog({ confirmed: false });
  clearSelections();
  document.body.classList.remove('overflow-hidden');

  document.querySelectorAll('.section').forEach((section) => {
    section.classList.add('hidden');
  });
  document.querySelectorAll('.menu-item').forEach((item) => {
    item.classList.remove('active');
  });

  document.getElementById('mainContent')?.classList.add('hidden');
  document.getElementById('loginModal')?.classList.remove('hidden');
  setText('adminName', '管理员');

  if (clearEmail) {
    const emailInput = document.getElementById('loginEmail');
    if (emailInput) emailInput.value = '';
  }
  const passwordInput = document.getElementById('loginPassword');
  if (passwordInput) passwordInput.value = '';

  if (replaceUrl) {
    window.history.replaceState({ loggedOut: true }, '', getAdminRootUrl());
  }
}

function renderAuthenticatedState() {
  window.AdminRecovery?.reset();
  document.getElementById('loginModal')?.classList.add('hidden');
  document.getElementById('mainContent')?.classList.remove('hidden');
  setText('adminName', adminUser?.nickname || adminUser?.email || '管理员');
}

async function logout() {
  clearDailyRoute();
  const result = await openAdminDialog({
    title: '退出登录',
    subtitle: '确认后将清除本地管理员会话',
    bodyHtml: '<p class="text-sm text-slate-700">确定要退出登录吗？</p>',
    confirmText: '确认退出',
    cancelText: '取消',
    confirmVariant: 'dark',
    presentation: 'drawer',
  });
  if (!result.confirmed) return;
  clearAdminSession();
  renderLoggedOutState({ replaceUrl: true, clearEmail: true });
}

function toggleAdminNavigation(open) {
  const menu = document.getElementById('adminNavigation'), button = document.getElementById('adminNavToggle');
  if (!menu || !button) return;
  if (open === undefined) open = button.getAttribute('aria-expanded') !== 'true';
  button.setAttribute('aria-expanded', String(open));
  if (open) {
    menu.classList.add('is-open');
    const target=menu.querySelector('.menu-item.active') || menu.querySelector('.menu-item');
    const group=target?.closest('.nav-group');
    if(group)group.open=true;
    target?.focus();
  } else menu.classList.remove('is-open');
}

function adminPanelKeydown(event) {
  if (adminDialogState.resolve || document.querySelector?.('dialog[open]')) return;
  const detail = document.getElementById('detailDrawer');
  if (detail && !detail.classList.contains('hidden')) {
    if (event.key === 'Escape') { event.preventDefault(); closeDetailDrawer(); }
    else cycleAdminFocus(event, detail);
    return;
  }
  const button = document.getElementById('adminNavToggle');
  if (event.key === 'Escape' && button?.getAttribute('aria-expanded') === 'true') {
    event.preventDefault();
    toggleAdminNavigation(false);
    button.focus();
  }
}
document.addEventListener('keydown', adminPanelKeydown);
window.matchMedia?.('(max-width: 1023px)').addEventListener?.('change', () => toggleAdminNavigation(false));

async function showSection(sectionName) {
  if (window.ServiceOperationsAdmin?.hasPending()) { alert('配送整屋模块还有待确认操作，请先核对原结果。'); return; }
  if (state.currentSection === 'activityCopy' && window.ActivityCopyAdmin?.canLeave() === false) return;
  window.ActivityCopyAdmin?.clear();
  if (sectionName !== 'supportChat') window.SupportChatAdmin?.clear();
  if (sectionName !== 'serviceWarehouse') window.ServiceWarehouseAdmin?.clear();
  if (sectionName !== 'serviceResources') window.ServiceResourcesAdmin?.clear();
  if (sectionName !== 'serviceOperations') window.ServiceOperationsAdmin?.clear();
  if (sectionName !== 'serviceField') window.ServiceFieldAdmin?.clear();
  if (sectionName !== 'serviceDispatch') window.ServiceDispatchAdmin?.clear();
  if (sectionName !== 'serviceCommerce') window.ServiceCommerceAdmin?.clear();
  if (sectionName !== 'deletionReview') clearDeletionReview();
  if (sectionName !== 'listingReview') clearListingReview();
  if (sectionName !== 'orders') clearOrderListRefresh();
  if (sectionName !== 'commercialization') clearLaunchCampaigns();
  state.currentSection = sectionName;
  watchDispatchChanges(sectionName);
  closeDetailDrawer();
  closeAdminDialog({ confirmed: false });

  document.querySelectorAll('.section').forEach((section) => {
    section.classList.add('hidden');
  });

  const target = document.getElementById(`${sectionName}Section`);
  if (target) target.classList.remove('hidden');

  document.querySelectorAll('.menu-item').forEach((item) => {
    item.classList.remove('active');
  });

  const activeMenu = Array.from(document.querySelectorAll('.menu-item')).find((item) => {
    const handler = item.getAttribute('onclick') || '';
    return handler.includes(`'${sectionName}'`);
  });
  if (activeMenu) {
    activeMenu.classList.add('active');
    const group = activeMenu.closest('.nav-group'); if (group) group.open = true;
    const label = Array.from(activeMenu.childNodes || []).find(node => node.nodeType === 3 && node.textContent.trim());
    setText('adminNavCurrent', label?.textContent.trim() || activeMenu.textContent.trim());
  }
  if (document.getElementById('adminNavToggle')?.getAttribute('aria-expanded') === 'true') {
    toggleAdminNavigation(false);
    target?.setAttribute('tabindex', '-1');
    target?.focus();
  }

  clearSelections();

  switch (sectionName) {
    case 'supportChat':
      await window.SupportChatAdmin?.open();
      break;
    case 'serviceWarehouse':
      await window.ServiceWarehouseAdmin?.open();
      break;
    case 'serviceResources':
      await window.ServiceResourcesAdmin?.open();
      break;
    case 'serviceOperations':
      window.ServiceOperationsAdmin?.open();
      break;
    case 'serviceField':
      await window.ServiceFieldAdmin?.open();
      break;
    case 'serviceDispatch':
      await window.ServiceDispatchAdmin?.open();
      break;
    case 'serviceCommerce':
      await window.ServiceCommerceAdmin?.open();
      break;
    case 'privacyMaintenance':
      await loadPrivacyMaintenance();
      break;
    case 'listingReview':
      await loadListingReviews();
      break;
    case 'dashboard':
      await loadDashboard();
      break;
    case 'users':
      await loadUsers(1);
      break;
    case 'deletionReview':
      await Promise.all([loadErasureRequests(1),loadReviewRecordTypes()]);
      break;
    case 'reports':
      await loadReports(1);
      break;
    case 'feedbacks':
      await loadFeedbacks(1);
      break;
    case 'items':
      await loadItems(1);
      break;
    case 'orders':
      await loadOrders(1);
      break;
    case 'transactions':
      await loadTransactions(1);
      break;
    case 'disputes':
      await loadDisputes(1);
      break;
    case 'offline':
      await loadOfflineSection();
      break;
    case 'commercialization':
      await loadCommercializationSection();
      break;
    case 'activityCopy':
      await window.ActivityCopyAdmin?.open();
      break;
    case 'withdrawals':
      await loadWithdrawalsSection();
      break;
    case 'orderSupplements':
      await loadSupplementReviewQueues();
      break;
    case 'config':
      await loadFeatureFlags();
      break;
    case 'logs':
      await loadLogs(1);
      break;
    default:
      break;
  }
}

const deletionReview = { generation: 0, detailGeneration: 0, jobsGeneration: 0, holdsGeneration: 0, cleanupsGeneration: 0, mediaGeneration: 0, uploadsGeneration: 0, cleanups: new Map(), requests: new Map(), controllers: new Set(), policyVersion: '' };

function showReviewRecords(available = []) {
  document.querySelectorAll('[data-review-records]').forEach(section => {
    section.hidden = !available.includes(section.dataset.reviewRecords);
  });
}

async function loadReviewRecordTypes() {
  const token=authToken, generation=deletionReview.generation;
  const current=()=>token===authToken && generation===deletionReview.generation && state.currentSection==='deletionReview';
  try {
    const result=await readDeletionReview('/records',token);
    if (!current()) return;
    if (!Array.isArray(result.kinds)) throw new Error('Invalid review records response');
    showReviewRecords(result.kinds);
    setText('reviewHistoryStatus','');
  } catch {
    if (current()) setText('reviewHistoryStatus','历史核查记录暂时无法读取，请点页面上方的「刷新」重试。');
  }
}

function clearDeletionReview() {
  showReviewRecords();
  setText('reviewHistoryStatus','');
  erasureGeneration += 1;
  erasurePending = null;
  erasureRows.clear();
  for (const id of ['erasureRequests', 'erasurePagination']) document.getElementById(id)?.replaceChildren();
  setText('erasureStatus', '');
  deletionReview.generation += 1;
  deletionReview.detailGeneration += 1;
  deletionReview.jobsGeneration += 1;
  deletionReview.holdsGeneration += 1;
  deletionReview.cleanupsGeneration += 1;
  deletionReview.mediaGeneration += 1;
  deletionReview.uploadsGeneration += 1;
  deletionReview.cleanups.clear();
  deletionReview.requests.clear();
  deletionReview.policyVersion = '';
  for (const controller of deletionReview.controllers) controller.abort();
  deletionReview.controllers.clear();
  for (const id of ['deletionRequestsList', 'deletionRequestsPagination', 'deletionPlanDetail', 'deletionJobsList', 'deletionJobsPagination', 'retentionHoldsList', 'retentionHoldsPagination', 'contentCleanupsList', 'contentCleanupsPagination', 'contentMediaDetail', 'mediaUploadsList', 'mediaUploadsPagination']) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = '';
  }
  setText('deletionReviewStatus', '');
  setText('deletionJobsStatus', '');
  setText('retentionHoldsStatus', '');
  setText('contentCleanupsStatus', '');
  setText('mediaUploadsStatus', '');
  setText('contentMediaDetail', '');
}

function deletionReviewMessage(error) {
  if (error?.message === 'DELETION_DISABLED') return '注销申请登记尚未开放。当前没有执行任何清理。';
  if (error?.message === 'DELETION_CHANGED') return '申请状态已变化，请刷新申请列表后重新查看。';
  if (error?.message === 'DELETION_AUTH') return '当前登录已失效或没有核查权限，请重新登录。';
  if (error?.message === 'DELETION_LIMITED') return '核查请求较多，请稍后重试。';
  return '暂时无法读取核查信息，请稍后刷新重试。';
}

async function readDeletionReview(endpoint, token) {
  // Callers construct only fixed-origin review paths; no payload can supply a URL.
  const controller = new AbortController();
  deletionReview.controllers.add(controller);
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(`${API_BASE_URL}/admin/account-deletion-requests${endpoint}`, {
      method: 'GET', headers: { Authorization: `Bearer ${token}`, 'Cache-Control': 'no-store' },
      credentials: 'omit', cache: 'no-store', redirect: 'error', signal: controller.signal,
    });
    if (response.status === 401 || response.status === 403) throw new Error('DELETION_AUTH');
    if (response.status === 404 || response.status === 409) throw new Error('DELETION_CHANGED');
    if (response.status === 429) throw new Error('DELETION_LIMITED');
    const data = await response.json();
    if (!response.ok) {
      if (data?.code === 'ACCOUNT_DELETION_REQUESTS_DISABLED') throw new Error('DELETION_DISABLED');
      throw new Error('DELETION_UNAVAILABLE');
    }
    return data;
  } finally {
    clearTimeout(timeout);
    deletionReview.controllers.delete(controller);
  }
}

const deletionRequestIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const deletionCount = value => Number.isSafeInteger(value) && value >= 0;
const deletionDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));

async function loadDeletionRequests(page = 1) {
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) return;
  ++deletionReview.generation;
  ++deletionReview.detailGeneration;
  deletionReview.requests.clear();
  deletionReview.policyVersion='';
  const detail=document.getElementById('deletionPlanDetail');
  if(detail)detail.innerHTML='';
  const token = authToken, generation = deletionReview.generation;
  if (!token || state.currentSection !== 'deletionReview') return;
  setText('deletionReviewStatus', '正在读取申请…');
  try {
    const data = await readDeletionReview(`?page=${page}`, token);
    if (token !== authToken || generation !== deletionReview.generation || state.currentSection !== 'deletionReview') return;
    if (!Array.isArray(data.requests) || data.requests.length > 25 || !deletionCount(data.total)
      || data.total < data.requests.length || data.page !== page || data.pageSize !== 25 || data.executionEnabled !== false
      || typeof data.policyVersion !== 'string' || !data.policyVersion || data.policyVersion.length > 80
      || data.requests.some(row => !row || !deletionRequestIdPattern.test(row.id) || row.status !== 'PENDING_REVIEW'
        || !Number.isSafeInteger(row.revision) || row.revision < 1 || !deletionDate(row.submittedAt))
      || new Set(data.requests.map(row => row.id)).size !== data.requests.length) throw new Error('DELETION_INVALID_RESPONSE');
    deletionReview.policyVersion = data.policyVersion;
    for (const row of data.requests) deletionReview.requests.set(row.id, { id: row.id, revision: row.revision });
    const host = document.getElementById('deletionRequestsList');
    host.innerHTML = data.requests.map(row => `<div class="card flex flex-wrap items-center justify-between gap-3">
      <div><p class="font-medium">申请 ${escapeHtml(row.id)}</p><p class="text-sm text-gray-600 mt-1">${escapeHtml(formatDateTime(row.submittedAt))} · 待核查</p></div>
      <button type="button" class="btn-gray" onclick="openDeletionPlan('${row.id}')">查看核查预览</button></div>`).join('');
    setText('deletionReviewStatus', data.total === 0 ? '目前没有待核查申请。'
      : data.requests.length === 0 ? '本页已无待核查申请，请刷新列表。' : `共有 ${data.total} 份待核查申请。`);
    renderPagination('deletionRequestsPagination', page, Math.min(10000, Math.ceil(data.total / 25)), loadDeletionRequests);
  } catch (error) {
    if (token !== authToken || generation !== deletionReview.generation || state.currentSection !== 'deletionReview') return;
    setText('deletionReviewStatus', deletionReviewMessage(error));
  }
}

const deletionJobStatusLabels = {
  QUEUED: '等待处理', RUNNING: '正在处理', BLOCKED: '已暂停，待核查', CANCELLED: '任务已撤回',
  ONLINE_REMOVED: '线上资料已移除，备份待核实',
};
const deletionJobReasonLabels = {
  RETRY_EXHAUSTED: '多次尝试未完成，需要核查后再处理。', REQUEST_CHANGED: '申请已撤回或版本发生变化。',
  POLICY_CHANGED: '保留规则已变化，需要重新核查。', ACCOUNT_STATE_CHANGED: '账号状态已变化，需要重新核查。',
  REAUTHENTICATION_REQUIRED: '需要重新验证账号。', SCOPE_REVIEW_REQUIRED: '存在超出当前处理范围的关联资料。',
  BACKUP_VERIFICATION_PENDING: '尚未确认备份清除，全部处理尚未完成。', TRANSIENT_RETRY: '暂时未完成，任务已安排稍后重试。',
};
async function loadDeletionJobs(page = 1) {
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000 || !authToken || state.currentSection !== 'deletionReview') return;
  const token = authToken, generation = deletionReview.generation, jobsGeneration = ++deletionReview.jobsGeneration;
  const current = () => token === authToken && generation === deletionReview.generation
    && jobsGeneration === deletionReview.jobsGeneration && state.currentSection === 'deletionReview';
  document.getElementById('deletionJobsList').innerHTML = '';
  document.getElementById('deletionJobsPagination').innerHTML = '';
  setText('deletionJobsStatus', '正在读取任务记录…');
  try {
    const data = await readDeletionReview(`/jobs?page=${page}`, token);
    if (!current()) return;
    if (data.readOnly !== true || data.executionEnabled !== false || data.page !== page || data.pageSize !== 25
      || !deletionCount(data.total) || !Array.isArray(data.jobs) || data.jobs.length > 25 || data.total < data.jobs.length
      || data.jobs.some(job => !job || !deletionRequestIdPattern.test(job.id) || !deletionRequestIdPattern.test(job.requestId)
        || !Object.prototype.hasOwnProperty.call(deletionJobStatusLabels, job.status)
        || !Number.isSafeInteger(job.requestRevision) || job.requestRevision < 1
        || !deletionCount(job.attempts) || job.attempts > 5 || !deletionDate(job.createdAt)
        || job.overallCompleted !== false || job.backupVerification !== 'PENDING'
        || (job.status === 'ONLINE_REMOVED' && (!deletionDate(job.onlineRemovedAt) || !deletionDate(job.backupDueAt))))
      || new Set(data.jobs.map(job => job.id)).size !== data.jobs.length) throw new Error('DELETION_INVALID_RESPONSE');
    document.getElementById('deletionJobsList').innerHTML = data.jobs.map(job => {
      const reason = Object.prototype.hasOwnProperty.call(deletionJobReasonLabels, job.reason)
        ? deletionJobReasonLabels[job.reason] : '处理情况请结合申请核查。';
      return `<div class="card"><p class="font-medium">${deletionJobStatusLabels[job.status]}</p>
        <p class="text-sm mt-2">${reason}</p><p class="text-sm text-gray-600 mt-2">申请 ${escapeHtml(job.requestId)} · 版本 ${job.requestRevision}</p>
        <p class="text-sm text-gray-600 mt-1">${escapeHtml(formatDateTime(job.createdAt))} · 已尝试 ${job.attempts} 次</p>
        ${job.status === 'ONLINE_REMOVED' ? `<p class="text-sm mt-2">备份处理目标：${escapeHtml(formatDateTime(job.backupDueAt))}（尚未核实完成）</p>` : ''}</div>`;
    }).join('');
    setText('deletionJobsStatus', data.total === 0 ? '目前没有处理任务。' : data.jobs.length === 0
      ? '本页已无任务，请返回上一页。' : `共有 ${data.total} 项任务记录。`);
    renderPagination('deletionJobsPagination', page, Math.min(10000, Math.ceil(data.total / 25)), loadDeletionJobs);
  } catch (error) { if (current()) setText('deletionJobsStatus', deletionReviewMessage(error)); }
}

const holdTargetLabels = { User: '账号资料', Message: '聊天消息', OfferMessage: '议价消息', Item: '商品资料', MovingService: '交接证明', Feedback: '反馈资料' };
const holdFieldLabels = { nickname: '昵称', bio: '个人介绍', avatarUrl: '头像引用', content: '正文', metadata: '附加资料',
  title: '标题', description: '说明', images: '图片引用', inspectionProof: '验收证明引用', deliveryProof: '送达证明引用',
  reproduceSteps: '复现步骤', expectedResult: '预期结果', actualResult: '实际结果', screenshotUrls: '截图引用' };
const holdTargetFields = { User: ['nickname', 'bio', 'avatarUrl'], Message: ['content'], OfferMessage: ['content', 'metadata'],
  Item: ['title', 'description', 'images'], MovingService: ['inspectionProof', 'deliveryProof'],
  Feedback: ['description', 'reproduceSteps', 'expectedResult', 'actualResult', 'screenshotUrls'] };
const holdReasonLabels = { DISPUTE_EVIDENCE: '案件证据', DOCUMENTED_LEGAL_DUTY: '已登记的法律义务', SECURITY_INCIDENT: '安全事件调查' };

async function loadRetentionHolds(page = 1) {
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000 || !authToken || state.currentSection !== 'deletionReview') return;
  const token = authToken, generation = deletionReview.generation, holdsGeneration = ++deletionReview.holdsGeneration;
  const current = () => token === authToken && generation === deletionReview.generation
    && holdsGeneration === deletionReview.holdsGeneration && state.currentSection === 'deletionReview';
  document.getElementById('retentionHoldsList').innerHTML = '';
  document.getElementById('retentionHoldsPagination').innerHTML = '';
  setText('retentionHoldsStatus', '正在读取保全登记…');
  try {
    const data = await readDeletionReview(`/holds?page=${page}`, token);
    if (!current()) return;
    if (data.readOnly !== true || data.executionEnabled !== false || data.externalRegisterVerified !== false
      || data.page !== page || data.pageSize !== 25 || !deletionCount(data.total) || !Array.isArray(data.holds)
      || data.holds.length > 25 || data.total < data.holds.length
      || new Set(data.holds.map(row => row?.id)).size !== data.holds.length
      || data.holds.some(row => !row || !deletionRequestIdPattern.test(row.id)
        || !Object.prototype.hasOwnProperty.call(holdTargetLabels, row.targetModel)
        || !Object.prototype.hasOwnProperty.call(holdReasonLabels, row.reasonCode)
        || !['ACTIVE', 'RELEASED'].includes(row.status) || typeof row.reviewDue !== 'boolean' || typeof row.ownerAvailable !== 'boolean'
        || !Number.isSafeInteger(row.revision) || row.revision < 1 || !deletionDate(row.nextReviewAt)
        || !deletionDate(row.lastReviewedAt) || (row.originalDeadline !== null && !deletionDate(row.originalDeadline))
        || (row.status === 'ACTIVE' ? row.releasedAt !== null : !deletionDate(row.releasedAt) || row.reviewDue)
        || !Array.isArray(row.fields) || row.fields.length < 1 || row.fields.length > 5 || new Set(row.fields).size !== row.fields.length
        || row.fields.some(field => !holdTargetFields[row.targetModel].includes(field))
        || !Array.isArray(row.fieldAssessments) || row.fieldAssessments.length !== row.fields.length
        || new Set(row.fieldAssessments.map(value => value?.field)).size !== row.fields.length
        || row.fieldAssessments.some(value => !value || !row.fields.includes(value.field) || value.executionAuthorized !== false
          || !['PRESERVE', 'UNKNOWN', 'ASSESS_CLEANUP'].includes(value.state)
          || (row.status === 'ACTIVE' && value.state !== 'PRESERVE')
          || (value.state === 'ASSESS_CLEANUP' ? !deletionDate(value.deadline) : value.deadline !== null)))) {
      throw new Error('DELETION_INVALID_RESPONSE');
    }
    document.getElementById('retentionHoldsList').innerHTML = data.holds.map(row => {
      const status = row.status === 'RELEASED' ? '已解除，待核查后续处理' : row.reviewDue ? '保全中，需要复核' : '保全中';
      const fields = row.fieldAssessments.map(value => {
        const timing = value.state === 'PRESERVE' ? (row.status === 'RELEASED' ? '另有有效保全，继续保留' : '继续保留')
          : value.state === 'UNKNOWN' ? '原到期时间待核实' : `清理核查期限：${escapeHtml(formatDateTime(value.deadline))}（未执行清理）`;
        return `<li>${holdFieldLabels[value.field]}：${timing}</li>`;
      }).join('');
      return `<div class="card"><p class="font-medium">${status} · ${holdTargetLabels[row.targetModel]}</p>
        <p class="text-sm mt-2">${holdReasonLabels[row.reasonCode]}</p><ul class="text-sm mt-2 space-y-1">${fields}</ul>
        <p class="text-sm text-gray-600 mt-2">${row.status === 'ACTIVE' ? '下次复核' : '解除时间'}：${escapeHtml(formatDateTime(row.status === 'ACTIVE' ? row.nextReviewAt : row.releasedAt))}</p>
        ${!row.ownerAvailable && row.status === 'ACTIVE' ? '<p class="text-sm text-amber-800 mt-2">负责人员需要重新指派；保全仍然有效。</p>' : ''}
        <p class="text-xs text-gray-500 break-all mt-2">登记 ${escapeHtml(row.id)} · 版本 ${row.revision}</p></div>`;
    }).join('');
    setText('retentionHoldsStatus', data.total === 0 ? '目前没有系统内保全登记；仍需核对外部案件。'
      : data.holds.length === 0 ? '本页已无登记，请返回上一页。' : `共有 ${data.total} 项保全登记。复核逾期不会自动解除。`);
    renderPagination('retentionHoldsPagination', page, Math.min(10000, Math.ceil(data.total / 25)), loadRetentionHolds);
  } catch (error) { if (current()) setText('retentionHoldsStatus', deletionReviewMessage(error)); }
}

const deletionReasonLabels = {
  ACTIVE_RETENTION_HOLDS: '部分资料处于有效保全中，需继续保留；复核逾期不会自动解除。',
  ACTIVE_ORDERS: '仍有未完成或状态待核实的订单。',
  ORDER_PROVENANCE_REVIEW: '部分订单的资金来源或历史性质需要核实。',
  TRANSACTION_END_TIME_REQUIRES_VERIFICATION: '需要核实交易结束时间，才能计算交易记录保留期。',
  OPEN_CASES_REQUIRE_SCOPED_ASSESSMENT: '存在未结案件，需要确认应保全的具体证据。',
  OUTSTANDING_VALUE: '存在余额、待处理提现或其他权益。',
  GOVERNANCE_RELATIONSHIPS: '存在管理权限、限制状态或治理关联。',
  PROVIDER_REVOCATION_REQUIRED: '需要完成第三方登录授权撤销。',
  FINANCIAL_BASIS_REVIEW: '需要确认哪些记录属于依法应保留的账务。',
  FULFILLMENT_AND_MEDIA_REVIEW: '存在履约、寄存或交接资料，需要核实关联与归属。',
};

function deletionPlanMarkup(plan, receipt) {
  const groups = [
    ['账号及个人设置', ['User', 'UserBlock', 'DeviceToken', 'UserNotificationPreference', 'KeywordSubscription', 'ShoppingList', 'PasswordRecoveryGrant']],
    ['商品与估价资料', ['Item', 'ItemValuation', 'PriceValuationRecord']],
    ['聊天与议价消息', ['Message', 'OfferMessage']],
    ['交易与议价', ['Order', 'Trade', 'Offer']],
    ['账务及相关流水', ['WalletLog', 'Transaction', 'WithdrawalRequest', 'PaymentRecord', 'PaymentRefund', 'Settlement', 'PaymentWebhookEvent']],
    ['反馈、举报与评价', ['Feedback', 'FeedbackReward', 'Report', 'Review']],
    ['履约、寄存与交接', ['MovingService', 'StorageOrder', 'StoragePhoto', 'DeliveryDispute']],
    ['管理与通知记录', ['AdminLog', 'DeliveryAuditLog', 'PushNotificationLog', 'KeywordMatchNotification']],
    ['会话、收藏与浏览关联', ['Conversation', 'Favorite', 'ViewHistory']],
    ['注销申请与处理记录', ['AccountDeletionRequest', 'AccountDeletionJob', 'AccountDeletionTombstone']],
    ['保全登记与核查记录', ['RetentionHold', 'RetentionHoldEvent']],
    ['消息清理与待核查图片', ['MessageContentCleanup', 'OfferMessageContentCleanup', 'DetachedMediaReference']],
    ['图片上传、引用与核验登记', ['MediaUpload', 'MediaReference', 'MediaVerification']],
  ];
  if (deletionCount(plan?.records?.ListingInquiry)) groups.push(['商品咨询关联', ['ListingInquiry']]);
  if (!plan || plan.readOnly !== true || plan.executionEnabled !== false || plan.assessment !== 'PREVIEW_ONLY'
    || plan.request?.id !== receipt.id || plan.request?.revision !== receipt.revision || plan.request?.status !== 'PENDING_REVIEW'
    || plan.policyVersion !== deletionReview.policyVersion || !deletionDate(plan.generatedAt)
    || !plan.records || groups.some(([, keys]) => keys.some(key => !deletionCount(plan.records[key])))
    || !Array.isArray(plan.reviewReasons) || plan.reviewReasons.length > 30
    || plan.reviewReasons.some(reason => typeof reason !== 'string')
    || !deletionCount(plan.ordinaryMessages?.authored) || !deletionCount(plan.ordinaryMessages?.pastOperationalWindow)
    || !deletionCount(plan.ordinaryMessages?.otherParticipantMessages) || plan.ordinaryMessages?.deletionAuthorized !== false) {
    throw new Error('DELETION_INVALID_RESPONSE');
  }
  const rows = groups.map(([label, keys]) => {
    const total = keys.reduce((sum, key) => sum + plan.records[key], 0);
    if (!deletionCount(total)) throw new Error('DELETION_INVALID_RESPONSE');
    return `<tr><td class="td">${label}</td><td class="td">${total}</td></tr>`;
  }).join('');
  const reasons = plan.reviewReasons.length
    ? `<ul class="list-disc pl-5 space-y-2">${plan.reviewReasons.map(reason => `<li>${escapeHtml(deletionReasonLabels[reason] || '存在其他待核查事项。')}</li>`).join('')}</ul>`
    : '<p>当前结构化记录未发现上述待核查事项；图片归属、法律保全和备份仍需另外核实。</p>';
  return `<div class="card"><h3 class="text-xl font-semibold">资料范围与待核查事项</h3>
    <p class="text-sm break-all mt-2">申请 ${escapeHtml(receipt.id)}</p>
    <p class="text-sm text-gray-600 mt-2">核查时间：${escapeHtml(formatDateTime(plan.generatedAt))} · 规则：${escapeHtml(plan.policyVersion)}</p>
    <p class="mt-3 text-sm">以下数量包括共享和关联记录，不代表将删除的数量。当前未安排清理，也未确认任何法律保全、图片归属或备份处理已完成。</p>
    <div class="overflow-x-auto mt-4"><table class="w-full text-left"><thead><tr><th class="th">资料类别</th><th class="th">关联记录数</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="text-sm mt-3">本人普通消息 ${plan.ordinaryMessages.authored} 条，其中超过常规保留期 ${plan.ordinaryMessages.pastOperationalWindow} 条；其他参与者消息 ${plan.ordinaryMessages.otherParticipantMessages} 条。到期不代表已获准删除。</p>
    <h4 class="font-semibold mt-5 mb-3">后续处理前需要核实</h4>${reasons}
    ${deletionFieldPlanMarkup(plan.fieldPlan)}
    <p class="text-sm text-gray-600 mt-4">实际清理还需完成字段处理、图片共享引用保护、第三方撤销和备份恢复验证。</p></div>`;
}

function deletionFieldPlanMarkup(plan) {
  if (!plan || plan.executionAuthorized !== false || !Array.isArray(plan.rules) || plan.rules.length > 20) return '';
  const actions = {
    REMOVE_DIRECT_IDENTIFIERS: '移除昵称、联系方式等直接身份资料', REVOKE_ACCESS_AND_REMOVE_CREDENTIALS: '撤销登录并移除凭据',
    REVOKE_PROVIDER_THEN_UNLINK: '确认第三方授权撤销后再解除关联', CLEAR_OWN_ORDINARY_CONTENT: '清理本人普通消息正文',
    PARTITION_SHARED_FACTS_AND_PERSONAL_TEXT: '区分共享交易事实与个人文字', DETACH_THEN_REMOVE_UNSHARED_OWNED_OBJECT: '核查图片引用后再处理对象',
    VERIFY_THEN_RETIRE_UNSUBMITTED_OBJECT: '核查未提交附件后按期处理', PARTITION_CASE_EVIDENCE_AND_PUBLIC_ATTRIBUTION: '区分案件证据与公开身份信息',
    MINIMIZE_AND_RETAIN_ONLY_REQUIRED_FINANCIAL_FACTS: '只保留有明确依据的必要财务事实', SETTLE_OBLIGATIONS_THEN_MINIMIZE: '先处理履约义务再减少资料',
    EXPIRE_MINIMAL_RECEIPT: '按期处理最小化申请回执', SUPPRESS_RESTORE_UNTIL_BACKUP_PROOF: '核实备份前保留防恢复记录',
  };
  return `<h4 class="font-semibold mt-5 mb-3">分项处理范围</h4><ul class="list-disc pl-5 space-y-2">${plan.rules
    .map(rule => `<li>${escapeHtml(actions[rule.action] || '需要另行核查的资料')}。尚不代表已获准执行或已经完成。</li>`).join('')}</ul>`;
}

async function openDeletionPlan(requestId) {
  const receipt = deletionReview.requests.get(requestId);
  if (!receipt || !authToken || state.currentSection !== 'deletionReview') return;
  const token = authToken, generation = deletionReview.generation, detailGeneration = ++deletionReview.detailGeneration;
  const host = document.getElementById('deletionPlanDetail');
  host.textContent = '正在核查资料范围…';
  try {
    const response = await readDeletionReview(`/${receipt.id}/plan?revision=${receipt.revision}`, token);
    if (token !== authToken || generation !== deletionReview.generation || detailGeneration !== deletionReview.detailGeneration
      || state.currentSection !== 'deletionReview') return;
    if (response.code !== 'ACCOUNT_DELETION_PLAN_PREVIEW') throw new Error('DELETION_INVALID_RESPONSE');
    host.innerHTML = deletionPlanMarkup(response.plan, receipt);
  } catch (error) {
    if (token !== authToken || generation !== deletionReview.generation || detailGeneration !== deletionReview.detailGeneration
      || state.currentSection !== 'deletionReview') return;
    host.textContent = deletionReviewMessage(error);
  }
}

// The current review queue is the authority; legacy Item.status statistics are not.
async function readCurrentReviewSummary() {
  try {
    const data = await apiRequest('/admin/listing-reviews?page=1');
    if (!Number.isSafeInteger(data.total) || data.total < 0) throw new Error('审核队列响应无效');
    return { enabled: true, total: data.total };
  } catch (error) {
    if (error.status === 503 && error.code === 'LISTING_REVIEW_DISABLED') return { enabled: false, total: null };
    return { enabled: null, total: null };
  }
}
function reviewSummaryLabel(summary) {
  return summary.enabled === true ? String(summary.total) : summary.enabled === false ? '未启用' : '暂不可用，请刷新';
}
let dashboardLoadGeneration = 0;
async function loadDashboard() {
  const generation = ++dashboardLoadGeneration, token = authToken;
  setText('pendingReviewItems', '读取中…');
  setText('inquiredItemCount', '读取中…');
  setText('scheduledPickupItemCount', '读取中…');
  const range = getInputValue('dashboardRange') || 'today';
  const dateFrom = getInputValue('dashboardDateFrom');
  const dateTo = getInputValue('dashboardDateTo');
  const params = new URLSearchParams();
  if (range) params.set('range', range);
  if (dateFrom) params.set('dateFrom', dateFrom);
  if (dateTo) params.set('dateTo', dateTo);

  const listingActivity = apiRequest('/admin/stats/listing-activity')
    .catch(() => null)
    .then((activity) => {
      if (token !== authToken || generation !== dashboardLoadGeneration) return;
      setText('inquiredItemCount', activity?.inquiredItemCount ?? '暂不可用');
      setText('scheduledPickupItemCount', activity?.scheduledPickupItemCount ?? '暂不可用');
    });
  try {
    const stats = await apiRequest(`/admin/stats?${params.toString()}`);
    const review={enabled:Number.isSafeInteger(stats.pendingReviewItems)&&stats.pendingReviewItems>=0?true:null,total:stats.pendingReviewItems};
    if (token !== authToken || generation !== dashboardLoadGeneration) return;
    setText('totalUsers', stats.totalUsers || 0);
    setText('activeItems', stats.activeItems || 0);
    setText('totalOrders', stats.totalOrders || 0);
    setText('totalRevenue', formatMoney(stats.totalRevenue));
    setText('buyerDeliveryFees', formatMoney(stats.buyerDeliveryFees));
    setText('buyerPayableTotal', formatMoney(stats.buyerPayableTotal));
    setText('pendingReports', stats.pendingReports || 0);
    setText('pendingFeedbacks', stats.pendingFeedbacks || 0);
    setText('todayUsers', stats.todayUsers || 0);
    setText('todayOrders', stats.todayOrders || 0);
    setText('pendingDisputeOrders', stats.pendingDisputeOrders || 0);
    setText('todayItems', stats.todayItems || 0);
    setText('todayDealAmount', formatMoney(stats.todayDealAmount || 0));
    setText('todayCompletedTrades', stats.todayCompletedTrades || 0);
    setText('pendingDisputes', stats.pendingDisputes || 0);
    setText('pendingReviewItems', reviewSummaryLabel(review));
    setText('pinnedItems', stats.pinnedItems || 0);
    setText('pinRevenue', formatMoney(stats.pinRevenue || 0));
    renderNonProductionIncome(stats);
    setText('membershipRevenue', formatMoney(stats.membershipRevenue || 0));
    const pendingDate=document.getElementById('undatedIncome');
    if(pendingDate)pendingDate.hidden=!stats.undatedIncome?.count;
    setText('undatedIncome', stats.undatedIncome?.count
      ? '有 '+stats.undatedIncome.count+' 笔收入（'+formatMoney(stats.undatedIncome.amount)+'）待核对收款日，已计入历史总额。' : '');
    setText('offlineServicePendingCount', stats.offlineServicePendingCount || 0);
    setText('pendingWithdrawals', stats.pendingWithdrawals || 0);
    setText('pendingWithdrawalAmount', formatMoney(stats.pendingWithdrawalAmount || 0));

    const todos = stats.todos || {};
    const todoHtml = `
      <button onclick="openSectionWithPreset('reports', 'pending')" class="w-full text-left border rounded p-2 hover:bg-gray-50">待处理举报：${todos.pendingReports || 0}</button>
      <button onclick="openSectionWithPreset('feedbacks', 'pending')" class="w-full text-left border rounded p-2 hover:bg-gray-50">待处理反馈：${todos.pendingFeedbacks || 0}</button>
      <button onclick="openSectionWithPreset('disputes', 'pending')" class="w-full text-left border rounded p-2 hover:bg-gray-50">待处理纠纷：${todos.pendingDisputes || 0}</button>
      <button onclick="ServiceCommerceAdmin.openReviewQueue()" class="w-full text-left border rounded p-2 hover:bg-gray-50">待审核商品：${reviewSummaryLabel(review)}</button>
      <button onclick="openSectionWithPreset('offline', 'pending')" class="w-full text-left border rounded p-2 hover:bg-gray-50">待处理线下服务：${todos.pendingOfflineServices || 0}</button>
      <button onclick="openSectionWithPreset('orders', 'pendingDispute')" class="w-full text-left border rounded p-2 hover:bg-gray-50">待处理订单异常：${todos.pendingCancelOrders || 0}</button>
      <button onclick="openSectionWithPreset('withdrawals', 'pending')" class="w-full text-left border rounded p-2 hover:bg-gray-50">待处理提现：${todos.pendingWithdrawals || 0}</button>
      <button onclick="openSectionWithPreset('commercialization', 'paymentExceptions')" class="w-full text-left border rounded p-2 hover:bg-gray-50">置顶支付异常：${todos.paymentExceptions || 0}</button>
      <button onclick="openSectionWithPreset('feedbacks', 'highPriorityBug')" class="w-full text-left border rounded p-2 hover:bg-gray-50">高优先级 Bug：${todos.highPriorityBugs || 0}</button>
    `;
    setHtml('dashboardTodos', todoHtml);
  } catch (error) {
    if (token !== authToken || generation !== dashboardLoadGeneration) return;
    setText('pendingReviewItems', '暂不可用，请刷新');
    const message = recoverableLoadMessage('运营统计', error);
    showError(message);
    renderRecoverableLoadError('dashboardTodos', message, loadDashboard);
  }
  await listingActivity;
}

async function loadUsers(page = 1) {
  state.currentPage.users = page;

  const params = new URLSearchParams({ page: String(page), limit: '20' });
  const search = getInputValue('userSearch');
  const isBanned = getInputValue('userBannedFilter');
  const role = getInputValue('userRoleFilter');
  const isMember = getInputValue('userMemberFilter');
  const hasReport = getInputValue('userHasReportFilter');
  const hasTrade = getInputValue('userHasTradeFilter');
  const dateFrom = getInputValue('userDateFrom');
  const dateTo = getInputValue('userDateTo');
  const sortBy = getInputValue('userSortBy');
  const sortOrder = getInputValue('userSortOrder');

  if (search) params.set('search', search);
  if (isBanned) params.set('isBanned', isBanned);
  if (role) params.set('role', role);
  if (isMember) params.set('isMember', isMember);
  if (hasReport) params.set('hasReport', hasReport);
  if (hasTrade) params.set('hasTrade', hasTrade);
  if (dateFrom) params.set('dateFrom', dateFrom);
  if (dateTo) params.set('dateTo', dateTo);
  if (sortBy) params.set('sortBy', sortBy);
  if (sortOrder) params.set('sortOrder', sortOrder);

  const isCurrent = beginAdminList('users', params, state.selectedUserIds);
  try {
    const data = await apiRequest(`/admin/users?${params.toString()}`);
    if (!isCurrent()) return;
    setText('usersTotalCount', data.total || 0);

    if (!data.users?.length) {
      setHtml('usersList', '<tr><td colspan="13" class="td text-center text-gray-500">暂无用户</td></tr>');
      renderPagination('usersPagination', 1, 1, () => {});
      return;
    }

    setHtml(
      'usersList',
      data.users
        .map((user) => {
          const checked = state.selectedUserIds.has(user.id);
          const statusTag = user.isBanned
            ? '<span class="text-red-600 font-semibold">已封禁</span>'
            : '<span class="text-green-700 font-semibold">正常</span>';

          const roleTag = user.isOwnerAdmin
            ? '<span class="text-purple-700 font-semibold">最高管理员</span>'
            : user.isAdmin
            ? '<span class="text-purple-700 font-semibold">管理员</span>'
            : '<span class="text-gray-700 font-semibold">普通用户</span>';

          const memberTag =
            user.membershipLevel && !['', 'bronze', 'Bronze'].includes(user.membershipLevel)
              ? `<span class="text-blue-700 font-semibold">${escapeHtml(user.membershipLevel)}</span>`
              : '<span class="text-gray-500">普通</span>';

          const avatar = user.avatarUrl
            ? `<img src="${escapeHtml(resolveImageUrl(user.avatarUrl))}" class="w-9 h-9 rounded-full object-cover border border-gray-200" />`
            : '<div class="w-9 h-9 rounded-full bg-gray-100 text-gray-500 flex items-center justify-center text-xs">NA</div>';

          return `
            <tr>
              <td class="td">
                <input
                  aria-label="选择用户 ${user.id}"
                  type="checkbox"
                  ${user.isOwnerAdmin ? 'disabled title="最高管理员不参与批量操作"' : 'class="user-checkbox"'}
                  data-id="${user.id}"
                  ${checked ? 'checked' : ''}
                  onchange="toggleUserSelection(${user.id}, this.checked)"
                />
              </td>
              <td class="td">${user.id}</td>
              <td class="td">${avatar}</td>
              <td class="td">${escapeHtml(user.nickname || '未设置')}</td>
              <td class="td">${escapeHtml(maskEmail(user.email || '-'))}</td>
              <td class="td">${roleTag}</td>
              <td class="td">${user._count?.items || 0}</td>
              <td class="td">${user.completedTrades ?? 0}</td>
              <td class="td">${user.targetedReportCount || 0}</td>
              <td class="td">${memberTag}</td>
              <td class="td">${formatDate(user.createdAt)}</td>
              <td class="td">${statusTag}</td>
              <td class="td">
                <div class="flex flex-wrap items-center gap-2">
                  <button type="button" class="action-btn action-btn-blue" onclick="SupportChatAdmin.contact(${user.id})">发客服消息</button>
                  <button
                    type="button"
                    aria-label="查看用户 ${user.id} 详情"
                    title="查看详情"
                    onclick="openUserDetail(${user.id})"
                    class="action-btn action-btn-blue"
                  >详情</button>
                  ${user.isOwnerAdmin ? '<span class="text-gray-500 text-sm">账号受保护</span>' : `
                  <button
                    type="button"
                    aria-label="修改用户 ${user.id} 角色"
                    title="修改角色"
                    onclick="changeUserRole(${user.id}, '${user.isAdmin ? 'admin' : 'user'}')"
                    class="action-btn action-btn-blue"
                  >角色</button>
                  <button
                    type="button"
                    aria-label="修改用户 ${user.id} 的发布权限"
                    title="修改发布权限"
                    onclick="changeUserPublishPermission(${user.id}, '${(user.publishPermission?.status || 'ACTIVE')}')"
                    class="action-btn action-btn-amber"
                  >发布权限</button>`}
                  <button
                    type="button"
                    aria-label="添加用户 ${user.id} 管理员备注"
                    title="添加备注"
                    onclick="addUserAdminNote(${user.id})"
                    class="action-btn action-btn-blue"
                  >备注</button>
                  ${user.isAdmin
                    ? '<span class="action-btn action-btn-amber" aria-label="管理员账号，不能封禁">管理员</span>'
                    : `
                      <button
                        type="button"
                        aria-label="${user.isBanned ? `解封用户 ${user.id}` : `封禁用户 ${user.id}`}"
                        title="${user.isBanned ? '解封用户' : '封禁用户'}"
                        onclick="toggleUserBan(${user.id}, ${!user.isBanned})"
                        class="action-btn ${user.isBanned ? 'action-btn-green' : 'action-btn-red'}"
                      >${user.isBanned ? '解封' : '封禁'}</button>
                    `}
                </div>
              </td>
            </tr>
          `;
        })
        .join('')
    );

    renderPagination('usersPagination', page, data.totalPages || 1, loadUsers);
    updateSelectionCount();
  } catch (error) {
    if (!isCurrent()) return;
    const message = recoverableLoadMessage('用户列表', error);
    showError(message);
    renderRecoverableLoadError('usersList', message, () => loadUsers(page), { tableColumnCount: 13 });
  }
}

async function toggleUserBan(userId, willBan) {
  let reason = '';
  if (willBan) {
    reason = (await promptReason('封禁用户', true)) || '';
    if (!reason) return;
  } else {
    reason = await promptReason('解封用户（可选备注）', false);
    if (reason === null) return;
  }

  if (!(await confirmCriticalAction(willBan ? '封禁用户' : '解封用户', reason))) return;

  try {
    await apiRequest(`/admin/users/${userId}/ban`, {
      method: 'PATCH',
      body: JSON.stringify({ isBanned: willBan, reason }),
    });
    await loadUsers(state.currentPage.users);
  } catch (error) {
    showError(`${willBan ? '封禁' : '解封'}失败: ${error.message}`);
  }
}

function toggleUserSelection(userId, checked) {
  if (checked) state.selectedUserIds.add(userId);
  else state.selectedUserIds.delete(userId);
  updateSelectionCount();
}

function toggleSelectAllUsers(checked) {
  togglePageSelection('.user-checkbox', state.selectedUserIds, checked);
}

async function changeUserRole(userId, currentRole) {
  const nextRole = (await promptText('输入角色（admin/user）', currentRole || 'user', {
    title: '修改用户角色',
    label: '角色',
    confirmText: '继续',
    confirmVariant: 'dark',
  }))?.toLowerCase?.() || '';
  if (!nextRole) return;
  if (!['admin', 'user'].includes(nextRole)) {
    showError('角色仅支持 admin 或 user');
    return;
  }
  const reason = await promptReason('修改用户角色', true);
  if (reason === null) return;
  if (!(await confirmCriticalAction(`修改用户角色为 ${nextRole}`, reason))) return;

  try {
    await apiRequest(`/admin/users/${userId}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role: nextRole, reason }),
    });
    await loadUsers(state.currentPage.users);
  } catch (error) {
    showError(`角色修改失败: ${error.message}`);
  }
}

async function changeUserPublishPermission(userId, currentStatus) {
  const displayStatus = currentStatus === 'ALLOWED' ? 'ACTIVE' : (currentStatus || 'ACTIVE');
  const input = (await promptText('输入发布权限状态（ACTIVE/PAUSED）', displayStatus, {
    title: '修改发布权限',
    label: '发布权限状态',
    confirmText: '继续',
    confirmVariant: 'dark',
  }))?.toUpperCase?.() || '';
  if (!input) return;
  if (!['ACTIVE', 'PAUSED'].includes(input)) {
    showError('仅支持 ACTIVE / PAUSED');
    return;
  }
  const reason = await promptReason(input === 'PAUSED' ? '暂停发布权限' : '恢复发布权限', true);
  if (reason === null) return;
  if (!(await confirmCriticalAction(`发布权限改为 ${input}`, reason))) return;

  try {
    await apiRequest(`/admin/users/${userId}/publish-permission`, {
      method: 'PATCH',
      body: JSON.stringify({ status: input, reason }),
    });
    await loadUsers(state.currentPage.users);
  } catch (error) {
    showError(`发布权限更新失败: ${error.message}`);
  }
}

async function addUserAdminNote(userId) {
  const note = (await promptText('输入管理员备注：', '', {
    title: '添加管理员备注',
    label: '管理员备注',
    multiline: true,
    confirmText: '保存',
    confirmVariant: 'dark',
  })) || '';
  if (!note.trim()) return;
  if (!(await confirmCriticalAction('添加管理员备注', note.trim()))) return;

  try {
    await apiRequest(`/admin/users/${userId}/notes`, {
      method: 'POST',
      body: JSON.stringify({ note: note.trim() }),
    });
    showSuccess('备注已保存');
  } catch (error) {
    showError(`保存备注失败: ${error.message}`);
  }
}

function recentOrderLink(order) {
  const label=Array.isArray(order.outcomes) && order.outcomes.length
    ? order.outcomes.map(line=>escapeHtml(line.title || '商品')+' · '+escapeHtml(adminLabel(line.status))).join('，')
    : escapeHtml(order.item?.title || '商品')+' · '+escapeHtml(adminLabel(order.status));
  if (!order.kind && Number.isSafeInteger(order.id)) {
    return '<li><button class="btn-gray" onclick="openOrderDetail('+order.id+')">#'+order.id+' · '+label+'</button></li>';
  }
  const modules={CONSIGNMENT:'serviceCommerce',BUNDLE:'serviceOperations'};
  if (!Object.hasOwn(modules,order.kind) || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(order.targetId)) return '<li>'+label+'</li>';
  const identifier=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  const records=Array.isArray(order.records) && order.records.length ? order.records : [order];
  const buttons=records.filter(row=>identifier.test(row.targetId)).map((row,index)=>{
    const reservation=order.kind==='CONSIGNMENT' && identifier.test(row.reservationId)
      ? ' data-user-reservation="'+row.reservationId+'"' : '';
    const title=records.length===1?label:'查看第 '+(index+1)+' 件';
    return '<button class="btn-gray" data-user-order-module="'+modules[order.kind]+'" data-user-order-id="'+row.targetId+'"'+reservation+'>'+title+'</button>';
  });
  return '<li>'+(records.length>1?label+' ':'')+buttons.join(' ')+'</li>';
}
document.addEventListener('click',async event=>{
  const link=event.target.closest?.('[data-user-order-module]');
  if (!link) return;
  const section=link.dataset.userOrderModule;
  if (section!=='serviceCommerce' && section!=='serviceOperations') return;
  closeDetailDrawer();
  await showSection(section);
  const module=section==='serviceCommerce'?window.ServiceCommerceAdmin:window.ServiceOperationsAdmin;
  if (section==='serviceCommerce' && link.dataset.userReservation)
    await module.openRecord(link.dataset.userOrderId,'purchase',link.dataset.userReservation);
  else await module.openRecord(link.dataset.userOrderId);
});

async function openUserDetail(userId) {
  try {
    const data = await apiRequest(`/admin/users/${userId}`);
    const user = data.user;

    const recentBuy = (data.recentBuyOrders || []).map(recentOrderLink).join('');
    const recentSell = (data.recentSellOrders || []).map(recentOrderLink).join('');

    const reportsSubmitted = (data.reportsSubmitted || [])
      .map((report) => `<li>#${report.id} · ${escapeHtml(report.reason || '-')} · ${escapeHtml(adminLabel(report.status))}</li>`)
      .join('');

    const reportsTargeted = (data.reportsTargeted || [])
      .map((report) => `<li>#${report.id} · ${escapeHtml(report.reason || '-')} · ${escapeHtml(adminLabel(report.status))}</li>`)
      .join('');

    const feedbacks = (data.feedbacks || [])
      .map((feedback) => `<li>#${feedback.id} · ${escapeHtml(feedback.title || '-')} · ${escapeHtml(adminLabel(feedback.status))}</li>`)
      .join('');

    const publishPermission = data.publishPermission || {};
    const adminLogs = (data.adminLogs || [])
      .slice(0, 12)
      .map((log) => `<li>${formatDateTime(log.createdAt)} · ${escapeHtml(log.action)} · ${escapeHtml(log.admin?.nickname || maskEmail(log.admin?.email) || '-')}</li>`)
      .join('');

    const html = `
      <div class="space-y-3">
        <div><span class="font-semibold">用户ID：</span>${user.id}</div>
        <div><span class="font-semibold">已完成交易：</span>${Number(user.completedTrades ?? 0)} 笔</div>
        <div><span class="font-semibold">累计销售商品额：</span>${formatMoney(user.salesTotal ?? 0)}</div>
        <div><span class="font-semibold">昵称：</span>${escapeHtml(user.nickname || '-')}</div>
        <div><span class="font-semibold">邮箱：</span>${escapeHtml(maskEmail(user.email || '-'))}</div>
        <div><span class="font-semibold">注册时间：</span>${formatDateTime(user.createdAt)}</div>
        <div><span class="font-semibold">更新时间：</span>${formatDateTime(user.updatedAt)}</div>
        <div><span class="font-semibold">角色：</span>${user.isOwnerAdmin ? '最高管理员（受保护）' : user.isAdmin ? 'admin' : 'user'}</div>
        <div><span class="font-semibold">封禁状态：</span>${user.isBanned ? '已封禁' : '正常'}</div>
        <div><span class="font-semibold">发布权限：</span>${escapeHtml(publishPermission.status || 'ACTIVE')} ${publishPermission.reason ? `（${escapeHtml(publishPermission.reason)}）` : ''}</div>
        <div><span class="font-semibold">商品数：</span>${user._count?.items || 0}</div>
        <div><span class="font-semibold">收藏数：</span>${user._count?.favorites || 0}</div>
        <div><span class="font-semibold">反馈数：</span>${user._count?.feedbacks || 0}</div>
        <div><span class="font-semibold">会员等级：</span>${escapeHtml(user.membershipLevel || 'Bronze')}</div>
        <div><span class="font-semibold">积分：</span>${user.points || 0} · 余额：${formatMoney(user.balance || 0)}</div>
        <hr />
        <div>
          <p class="font-semibold mb-1">最近买单</p>
          <ul class="list-disc pl-5 text-gray-700">${recentBuy || '<li>暂无</li>'}</ul>
        </div>
        <div>
          <p class="font-semibold mb-1">最近卖单</p>
          <ul class="list-disc pl-5 text-gray-700">${recentSell || '<li>暂无</li>'}</ul>
        </div>
        <div>
          <p class="font-semibold mb-1">提交举报</p>
          <ul class="list-disc pl-5 text-gray-700">${reportsSubmitted || '<li>暂无</li>'}</ul>
        </div>
        <div>
          <p class="font-semibold mb-1">被举报记录</p>
          <ul class="list-disc pl-5 text-gray-700">${reportsTargeted || '<li>暂无</li>'}</ul>
        </div>
        <div>
          <p class="font-semibold mb-1">反馈记录</p>
          <ul class="list-disc pl-5 text-gray-700">${feedbacks || '<li>暂无</li>'}</ul>
        </div>
        <div>
          <p class="font-semibold mb-1">管理员操作日志</p>
          <ul class="list-disc pl-5 text-gray-700">${adminLogs || '<li>暂无</li>'}</ul>
        </div>
      </div>
    `;

    openDetailDrawer(`用户详情 #${user.id}`, html);
  } catch (error) {
    showError(`加载用户详情失败: ${error.message}`);
  }
}

function renderSlaBadge(status) {
  if (status === 'OVERDUE') return '<span class="px-2 py-1 rounded bg-red-100 text-red-700 text-xs">已逾期</span>';
  if (status === 'NEAR_DUE') return '<span class="px-2 py-1 rounded bg-amber-100 text-amber-700 text-xs">即将到期</span>';
  if (status === 'ON_TRACK') return '<span class="px-2 py-1 rounded bg-green-100 text-green-700 text-xs">期限内</span>';
  return '<span class="px-2 py-1 rounded bg-gray-100 text-gray-600 text-xs">未设截止时间</span>';
}

function feedbackStatusBadge(status) {
  const value = String(status || '').toLowerCase();
  const styleMap = {
    pending: 'bg-amber-100 text-amber-700',
    in_progress: 'bg-blue-100 text-blue-700',
    need_more_info: 'bg-purple-100 text-purple-700',
    confirmed: 'bg-emerald-100 text-emerald-700',
    duplicate: 'bg-slate-100 text-slate-700',
    invalid: 'bg-slate-100 text-slate-700',
    fixed: 'bg-green-100 text-green-700',
    accepted: 'bg-lime-100 text-lime-700',
    closed: 'bg-gray-100 text-gray-700',
  };
  const cls = styleMap[value] || 'bg-gray-100 text-gray-700';
  return `<span class="px-2 py-1 rounded text-xs ${cls}">${escapeHtml(adminLabel(value))}</span>`;
}

function feedbackPriorityBadge(priority) {
  const value = String(priority || '').toLowerCase();
  const styleMap = {
    low: 'bg-slate-100 text-slate-700',
    medium: 'bg-blue-100 text-blue-700',
    high: 'bg-orange-100 text-orange-700',
    critical: 'bg-red-100 text-red-700',
  };
  const cls = styleMap[value] || 'bg-gray-100 text-gray-700';
  return `<span class="px-2 py-1 rounded text-xs ${cls}">${escapeHtml(adminLabel(value))}</span>`;
}

function feedbackRewardBadge(rewardStatus) {
  const value = String(rewardStatus || '').toLowerCase();
  const styleMap = {
    granted: 'bg-green-100 text-green-700',
    not_granted: 'bg-gray-100 text-gray-700',
    none: 'bg-slate-100 text-slate-600',
  };
  const cls = styleMap[value] || 'bg-slate-100 text-slate-600';
  return `<span class="px-2 py-1 rounded text-xs ${cls}">${escapeHtml(adminLabel(value || 'none'))}</span>`;
}

function renderOrderActionButtons(order) {
  const status = String(order?.status || '').toUpperCase();
  if (status === 'PAID' || status === 'SHIPPED') {
    return `<button onclick="openOrderDispute(${order.id})" class="btn-red">转入纠纷处理</button>`;
  }
  if (status === 'DISPUTED') {
    return '<span class="text-xs text-amber-700">请在纠纷工作台使用具名处理动作</span>';
  }
  return '<span class="text-xs text-gray-500">订单状态由买家流程或受审计的纠纷流程管理</span>';
}

function renderStorageActionButtons(order) {
  const id=Number(order.id);
  const jobs=(order.work||[]).map(w=>/^[0-9a-f-]{36}$/i.test(w.id)
    ? '<button type="button" onclick="openStorageWork(\''+w.id+'\')">'+escapeHtml(w.title)+' · '+escapeHtml(adminLabel(w.status))+'</button>' : '').join('');
  const recover=order.status==='PENDING' && !order.pickupServiceId && order.storageIntake?.pickupAddress && order.storageIntake?.pickupDate && !(order.work||[]).some(w=>w.purpose==='INTAKE')
    ? '<button type="button" onclick="recoverStorageIntake('+id+')">按原申请补建取件任务</button>' : '';
  const register=['ACTIVE','EXPIRED'].includes(order.status)&&!order.boxesReleased&&(Number(order.standardBoxCount)||Number(order.largeBoxCount))
    ? '<button type="button" onclick="openBoxLocations('+id+')">登记在库箱位</button>' : '';
  const places=(order.boxLocations||[]).map(b=>escapeHtml(b.boxId)+' · '+escapeHtml(b.location||'待登记库位')).join('<br>');
  return '<p>'+escapeHtml(order.custodyStatus||'')+'</p><p>'+places+'</p>' +jobs+recover+register+'<button type="button" onclick="storageCustodyPanel('+id+')">查看或上传交接凭证</button><div id="storage-custody-'+id+'"></div>';
}

async function loadReports(page = 1) {
  state.currentPage.reports = page;

  const params = new URLSearchParams({ page: String(page), limit: '10' });
  const status = getInputValue('reportStatus');
  const targetType = getInputValue('reportTargetType');
  const search = getInputValue('reportSearch');
  const dateFrom = getInputValue('reportDateFrom');
  const dateTo = getInputValue('reportDateTo');
  const sortBy = getInputValue('reportSortBy');
  const sortOrder = getInputValue('reportSortOrder');

  if (status) params.set('status', status);
  if (targetType) params.set('targetType', targetType);
  if (search) params.set('search', search);
  if (dateFrom) params.set('dateFrom', dateFrom);
  if (dateTo) params.set('dateTo', dateTo);
  if (sortBy) params.set('sortBy', sortBy);
  if (sortOrder) params.set('sortOrder', sortOrder);

  const isCurrent = beginAdminList('reports', params, state.selectedReportIds);
  // Retain the target type for selected rows on other pages only.
  for (const id of state.reportTargetTypes.keys()) {
    if (!state.selectedReportIds.has(id)) state.reportTargetTypes.delete(id);
  }
  try {
    const data = await apiRequest(`/admin/reports?${params.toString()}`);
    if (!isCurrent()) return;
    setText('reportsTotalCount', data.total || 0);

    if (!data.reports?.length) {
      setHtml('reportsList', '<div class="card text-center text-gray-500">暂无举报</div>');
      renderPagination('reportsPagination', 1, 1, () => {});
      updateSelectionCount();
      return;
    }

    const reportHtml = data.reports
      .map((report) => {
        const pending = report.status === 'PENDING';
        if (pending) state.reportTargetTypes.set(report.id, report.targetType);
        else {
          state.selectedReportIds.delete(report.id);
          state.reportTargetTypes.delete(report.id);
        }
        const isChecked = state.selectedReportIds.has(report.id);
        const assignment = report.assignment
          ? `<div class="text-xs text-gray-700">负责人：${escapeHtml(report.assignment.assigneeName)} · 优先级：${escapeHtml(adminLabel(report.assignment.priority))} · 截止：${
              report.assignment.dueAt ? formatDateTime(report.assignment.dueAt) : '-'
            }</div>`
          : '<div class="text-xs text-gray-500">未指派</div>';

        return `
          <div class="card">
            <div class="flex justify-between items-start gap-3 mb-2">
              <div class="flex items-start gap-2">
                <input type="checkbox" class="report-checkbox mt-1" aria-label="选择举报 ${report.id}" data-id="${report.id}" ${pending ? '' : 'disabled'} ${isChecked ? 'checked' : ''} onchange="toggleReportSelection(${report.id}, this.checked)" />
                <div>
                  <p class="font-semibold">举报 #${report.id} · ${escapeHtml(adminLabel(report.targetType))}#${report.targetId}</p>
                  <p class="text-sm text-gray-700">举报理由：${escapeHtml(report.reason || '-')}</p>
                  <p class="text-sm text-gray-700">详情：${escapeHtml(report.description || '-')}</p>
                  <p class="text-sm text-gray-700">举报人：${escapeHtml(report.reporter?.nickname || '未知')} (${escapeHtml(
          maskEmail(report.reporter?.email || '-')
        )})</p>
                  <p class="text-xs text-gray-500 mt-1">创建于 ${formatDateTime(report.createdAt)}</p>
                </div>
              </div>
              <div class="flex flex-col gap-1 items-end">
                <span class="px-2 py-1 rounded text-xs ${
                  report.status === 'PENDING'
                    ? 'bg-amber-100 text-amber-700'
                    : report.status === 'HANDLED'
                    ? 'bg-green-100 text-green-700'
                    : 'bg-gray-100 text-gray-700'
                }">${escapeHtml(adminLabel(report.status))}</span>
                ${renderSlaBadge(report.slaStatus)}
              </div>
            </div>
            ${assignment}
            ${renderReportEvidenceImages(report)}
            <div class="flex flex-wrap gap-2 mt-3">
              <button onclick="openReportDetail(${report.id})" class="btn-gray">详情</button>
              ${pending || report.status === 'REVIEWING' ? `<button onclick="assignReport(${report.id})" class="btn-gray">指派</button>` : ''}
              ${pending && report.targetType === 'ITEM' ? `<button onclick="resolveReport(${report.id}, 'DELETE_CONTENT')" class="btn-red">下架商品</button>` : ''}
              ${pending && ['ITEM', 'USER'].includes(report.targetType) ? `<button onclick="resolveReport(${report.id}, 'BAN_USER')" class="btn-red">${report.targetType === 'ITEM' ? '封禁卖家' : '封禁用户'}</button>` : ''}
              ${pending ? `<button onclick="resolveReport(${report.id}, 'REJECT')" class="btn-gray">驳回</button>` : ''}
            </div>
          </div>
        `;
      })
      .join('');

    setHtml('reportsList', reportHtml);
    renderPagination('reportsPagination', page, data.totalPages || 1, loadReports);
    updateSelectionCount();
  } catch (error) {
    if (!isCurrent()) return;
    const message = recoverableLoadMessage('举报列表', error);
    showError(message);
    renderRecoverableLoadError('reportsList', message, () => loadReports(page));
  }
}

function toggleReportSelection(reportId, checked) {
  if (checked) state.selectedReportIds.add(reportId);
  else state.selectedReportIds.delete(reportId);
  updateSelectionCount();
}

function toggleSelectAllReports(checked) {
  togglePageSelection('.report-checkbox', state.selectedReportIds, checked);
}

async function requestAssignment(title) {
  const token = authToken;
  const result = await openAdminDialog({
    title, subtitle: '填写后一次提交；取消或关闭不会保存。', confirmText: '确认指派', confirmVariant: 'dark',
    fields: [
      { name: 'assignee', label: '管理员 ID', type: 'number', helperText: '留空指派给自己。' },
      { name: 'priority', label: '优先级', type: 'select', value: 'MEDIUM', required: true,
        options: [{ value: 'LOW', label: '低' }, { value: 'MEDIUM', label: '中' }, { value: 'HIGH', label: '高' }] },
      { name: 'dueAt', label: '处理截止时间（可选）', type: 'datetime-local', helperText: '按当前电脑的本地时间填写。' },
      { name: 'note', label: '指派备注（可选）', type: 'textarea' },
    ],
  });
  if (!result.confirmed || token !== authToken) return null;
  const { assignee = '', priority, dueAt: dueAtRaw = '', note = '' } = result.values;
  const assigneeAdminId = assignee ? Number(assignee) : undefined;
  if (assignee && (!Number.isSafeInteger(assigneeAdminId) || assigneeAdminId <= 0)) {
    showError('管理员 ID 必须为正整数。'); return null;
  }
  if (!['LOW', 'MEDIUM', 'HIGH'].includes(priority)) {
    showError('请选择有效的优先级。'); return null;
  }
  const dueAt = dueAtRaw ? new Date(dueAtRaw) : null;
  if (dueAt && Number.isNaN(dueAt.getTime())) {
    showError('截止时间格式无效。'); return null;
  }
  return { assigneeAdminId, priority, dueAt: dueAt?.toISOString(), note };
}

async function assignReport(reportId) {
  const assignment = await requestAssignment('指派举报');
  if (!assignment) return;
  try {
    await apiRequest(`/admin/reports/${reportId}/assign`, { method: 'PATCH', body: JSON.stringify(assignment) });
    showSuccess('举报已指派');
    await loadReports(state.currentPage.reports);
  } catch (error) { showError(`指派失败: ${error.message}`); }
}

async function resolveReport(reportId, action) {
  const type = state.reportTargetTypes.get(reportId);
  const label = action === 'DELETE_CONTENT' ? '下架商品' : action === 'BAN_USER' ? (type === 'ITEM' ? '封禁卖家' : '封禁被举报用户') : '驳回举报';
  const actionLabel = `${label}（举报 #${reportId}）`;
  const reason = await promptReason(actionLabel, true);
  if (reason === null) return;
  if (!(await confirmCriticalAction(actionLabel, reason))) return;

  try {
    await apiRequest(`/admin/reports/${reportId}/resolve`, {
      method: 'PATCH',
      body: JSON.stringify({ action, reason }),
    });

    state.selectedReportIds.delete(reportId);
    await loadReports(state.currentPage.reports);
  } catch (error) {
    showError(`处理失败: ${error.message}`);
  }
}

async function openReportDetail(reportId) {
  try {
    const data = await apiRequest(`/admin/reports/${reportId}`);
    const report = data.report;
    const target = data.target;
    const logs = data.logs || [];
    const evidenceHtml = renderReportEvidenceImages(report) || '<p class="text-gray-500">无证据图片</p>';

    const logsHtml = logs.length
      ? `<ul class="list-disc pl-5">${logs
          .map((log) => {
            const auditDetails = formatReportAuditDetails(log.details);
            return `<li>${formatDateTime(log.createdAt)} · ${escapeHtml(log.action)} · ${escapeHtml(
              log.admin?.nickname || maskEmail(log.admin?.email) || '-'
            )}${auditDetails ? ` · ${auditDetails}` : ''}</li>`;
          })
          .join('')}</ul>`
      : '<p class="text-gray-500">暂无日志</p>';

    openDetailDrawer(
      `举报详情 #${report.id}`,
      `
      <div class="space-y-3">
        <div><span class="font-semibold">状态：</span>${escapeHtml(adminLabel(report.status))}</div>
        <div><span class="font-semibold">举报类型：</span>${escapeHtml(report.reason || '-')}</div>
        <div><span class="font-semibold">对象：</span>${escapeHtml(adminLabel(report.targetType))}#${report.targetId}</div>
        <div><span class="font-semibold">描述：</span>${escapeHtml(report.description || '-')}</div>
        <div><span class="font-semibold">举报人：</span>${escapeHtml(data.reporter?.nickname || maskEmail(data.reporter?.email) || '-')}</div>
        <div><span class="font-semibold">被举报对象：</span>${escapeHtml(target?.title || target?.nickname || maskEmail(target?.email) || '-')}</div>
        <div><span class="font-semibold">创建时间：</span>${formatDateTime(report.createdAt)}</div>
        <div><span class="font-semibold">更新时间：</span>${formatDateTime(report.updatedAt)}</div>
        <hr />
        <div>
          <p class="font-semibold mb-1">证据</p>
          ${evidenceHtml}
        </div>
        <hr />
        <div>
          <p class="font-semibold mb-1">处理日志</p>
          ${logsHtml}
        </div>
      </div>
      `
    );
  } catch (error) {
    showError(`加载举报详情失败: ${error.message}`);
  }
}

function formatReportAuditDetails(details) {
  if (!details || typeof details !== 'object') return '';

  const parts = [];
  if (details.reason) parts.push(`原因：${details.reason}`);
  if (details.previousStatus || details.nextStatus) {
    parts.push(`举报状态：${details.previousStatus || '-'} → ${details.nextStatus || '-'}`);
  }

  const effect = details.effect;
  if (effect?.kind === 'ITEM_WITHDRAWN') {
    parts.push(`商品状态：${effect.previousStatus || '-'} → ${effect.nextStatus || '-'}`);
  } else if (effect?.kind === 'USER_BANNED') {
    parts.push(
      `用户封禁：${effect.previousState?.isBanned ? '已封禁' : '正常'} → ${
        effect.nextState?.isBanned ? '已封禁' : '正常'
      }`
    );
  }

  return parts.map((part) => escapeHtml(part)).join(' · ');
}

async function batchResolveReports(action) {
  const ids = [...state.selectedReportIds];
  if (!ids.length) {
    showError('请先勾选至少一条举报');
    return;
  }

  if (action === 'DELETE_CONTENT' && ids.some(id => state.reportTargetTypes.get(id) !== 'ITEM')) {
    return showError('批量下架仅适用于待处理的商品举报，请重新勾选。');
  }
  if (action === 'BAN_USER' && ids.some(id => !['USER', 'ITEM'].includes(state.reportTargetTypes.get(id)))) {
    return showError('批量封禁仅适用于待处理的用户或商品举报，请重新勾选。');
  }
  const actionLabel =
    action === 'DELETE_CONTENT' ? '批量下架商品' : action === 'BAN_USER' ? '批量封禁被举报用户或商品卖家' : '批量驳回举报';
  const stillCurrent = batchStillCurrent('reports', state.selectedReportIds, ids);
  const previewItems = collectBatchPreview('.report-checkbox', ['p.font-semibold'], ids);
  if (!(await confirmBatchPreview(actionLabel, ids.length, previewItems, '举报处理'))) return;

  const reason = await promptReason(actionLabel, true);
  if (reason === null) return;
  if (!(await confirmCriticalAction(`${actionLabel}（${ids.length}条）`, reason))) return;

  if (!stillCurrent()) return showError('列表或选择已改变，请重新核对后再操作。');
  try {
    const result = await apiRequest('/admin/reports/batch-resolve', {
      method: 'PATCH',
      body: JSON.stringify({ reportIds: ids, action, reason }),
    });

    if (!stillCurrent()) return;
    applyAdminBatchResult(result, ids, 'reportId', state.selectedReportIds);
    await loadReports(state.currentPage.reports);
  } catch (error) {
    showError(`批量处理失败: ${error.message}`);
  }
}

async function loadFeedbacks(page = 1) {
  state.currentPage.feedbacks = page;

  const params = new URLSearchParams({ page: String(page), limit: '10' });
  const type = getInputValue('feedbackType');
  const status = getInputValue('feedbackStatus');
  const priority = getInputValue('feedbackPriority');
  const rewardStatus = getInputValue('feedbackRewardStatus');
  const hasScreenshots = getInputValue('feedbackHasScreenshots');
  const search = getInputValue('feedbackSearch');
  const dateFrom = getInputValue('feedbackDateFrom');
  const dateTo = getInputValue('feedbackDateTo');

  if (type) params.set('type', type);
  if (status) params.set('status', status);
  if (priority) params.set('priority', priority);
  if (rewardStatus) params.set('rewardStatus', rewardStatus);
  if (hasScreenshots) params.set('hasScreenshots', hasScreenshots);
  if (search) params.set('search', search);
  if (dateFrom) params.set('dateFrom', dateFrom);
  if (dateTo) params.set('dateTo', dateTo);

  try {
    const data = await apiRequest(`/admin/feedbacks?${params.toString()}`);
    setText('feedbackTotalCount', data.total || 0);

    if (!data.items?.length) {
      setHtml('feedbackList', '<div class="card text-center text-gray-500">暂无反馈记录</div>');
      renderPagination('feedbackPagination', 1, 1, () => {});
      return;
    }

    const html = data.items
      .map((feedback) => {
        const latestReward = feedback.latestReward
          ? `<p class="text-xs text-gray-600 mt-1">最近奖励：${escapeHtml(feedback.latestReward.rewardType || '-')} ${
              feedback.latestReward.rewardValue ? `(${escapeHtml(feedback.latestReward.rewardValue)})` : ''
            }</p>`
          : '';

        return `
          <div class="card">
            <div class="flex justify-between items-start gap-3 mb-2">
              <div>
                <p class="font-semibold">#${feedback.id} · ${escapeHtml(feedback.title || '-')}</p>
                <p class="text-sm text-gray-700">${escapeHtml(adminLabel(feedback.type))} · 用户：${escapeHtml(
          feedback.user?.nickname || maskEmail(feedback.user?.email) || `#${feedback.user?.id || '-'}`
        )}</p>
                <p class="text-xs text-gray-500">提交时间：${formatDateTime(feedback.createdAt)} · App版本：${escapeHtml(
          feedback.appVersion || '-'
        )}</p>
              </div>
              <div class="flex flex-col items-end gap-1">
                ${feedbackStatusBadge(feedback.status)}
                ${feedbackPriorityBadge(feedback.priority)}
                ${feedbackRewardBadge(feedback.rewardStatus)}
              </div>
            </div>

            <div class="flex flex-wrap gap-2 text-xs mb-2">
              <span class="px-2 py-1 rounded bg-gray-100 text-gray-700">截图：${feedback.hasScreenshots ? `有 (${feedback.screenshotCount})` : '无'}</span>
              <span class="px-2 py-1 rounded bg-gray-100 text-gray-700">奖励状态：${escapeHtml(adminLabel(feedback.rewardStatus || 'none'))}</span>
            </div>

            ${latestReward}

            <div class="flex flex-wrap gap-2 mt-3">
              <button type="button" aria-label="查看反馈 ${feedback.id} 详情" onclick="openFeedbackDetail(${feedback.id})" class="btn-gray">详情</button>
              <button type="button" aria-label="修改反馈 ${feedback.id} 状态和优先级" onclick="updateFeedbackStatus(${feedback.id}, '${escapeHtml(feedback.status)}', '${escapeHtml(
          feedback.priority
        )}')" class="btn-gray">改状态/优先级</button>
              <button type="button" aria-label="管理员回复反馈 ${feedback.id}" onclick="replyFeedback(${feedback.id})" class="btn-gray">管理员回复</button>
              ${feedback.rewardStatus === 'granted' || feedback.latestReward
                ? '<span class="text-xs text-gray-600">已发放，请核对原记录</span>'
                : `<button type="button" aria-label="发放反馈 ${feedback.id} 奖励" onclick="rewardFeedback(${feedback.id})" class="btn-red">发放奖励</button>`}
            </div>
          </div>
        `;
      })
      .join('');

    setHtml('feedbackList', html);
    renderPagination('feedbackPagination', page, data.totalPages || 1, loadFeedbacks);
  } catch (error) {
    showError(`加载反馈失败: ${error.message}`);
  }
}

async function openFeedbackDetail(feedbackId) {
  try {
    const data = await apiRequest(`/admin/feedbacks/${feedbackId}`);
    const feedback = data.feedback;
    const screenshots = Array.isArray(feedback.screenshotUrls) ? feedback.screenshotUrls : [];
    const rewards = Array.isArray(feedback.rewards) ? feedback.rewards : [];

    const screenshotHtml = screenshots.length
      ? `<div class="mt-2">
          <p class="font-semibold mb-1">截图（${screenshots.length}）</p>
          <div class="flex gap-2 flex-wrap">
            ${screenshots
              .map((url) => {
                const src = resolveImageUrl(url);
                return src
                  ? `<a href="${escapeHtml(src)}" target="_blank" rel="noreferrer">
                      <img src="${escapeHtml(src)}" class="w-20 h-20 object-cover rounded border border-gray-200" />
                    </a>`
                  : '';
              })
              .join('')}
          </div>
        </div>`
      : '<p class="text-gray-500">无截图</p>';

    const rewardsHtml = rewards.length
      ? `<ul class="list-disc pl-5">${rewards
          .map(
            (reward) =>
              `<li>${formatDateTime(reward.createdAt)} · ${escapeHtml(reward.rewardType)} ${
                reward.rewardValue ? `(${escapeHtml(reward.rewardValue)})` : ''
              } · 操作人：${escapeHtml(reward.admin?.nickname || maskEmail(reward.admin?.email) || '-')} · 备注：${escapeHtml(
                reward.note || '-'
              )}</li>`
          )
          .join('')}</ul>`
      : '<p class="text-gray-500">暂无奖励记录</p>';

    const html = `
      <div class="space-y-3">
        <div><span class="font-semibold">反馈ID：</span>${feedback.id}</div>
        <div><span class="font-semibold">类型：</span>${escapeHtml(feedback.type)}</div>
        <div><span class="font-semibold">标题：</span>${escapeHtml(feedback.title)}</div>
        <div><span class="font-semibold">描述：</span>${escapeHtml(feedback.description || '-')}</div>
        <div><span class="font-semibold">发生页面：</span>${escapeHtml(feedback.occurredPage || '-')}</div>
        <div><span class="font-semibold">期望结果：</span>${escapeHtml(feedback.expectedResult || '-')}</div>
        <div><span class="font-semibold">实际结果：</span>${escapeHtml(feedback.actualResult || '-')}</div>
        <div><span class="font-semibold">复现步骤：</span>${escapeHtml(feedback.reproduceSteps || '-')}</div>
        <div><span class="font-semibold">重复出现：</span>${feedback.isRecurring === null || feedback.isRecurring === undefined ? '-' : feedback.isRecurring ? '是' : '否'}</div>
        <div><span class="font-semibold">联系方式：</span>${escapeHtml(maskContact(feedback.contact || '-'))}</div>
        <div><span class="font-semibold">状态：</span>${feedbackStatusBadge(feedback.status)}</div>
        <div><span class="font-semibold">优先级：</span>${feedbackPriorityBadge(feedback.priority)}</div>
        <div><span class="font-semibold">奖励状态：</span>${feedbackRewardBadge(feedback.rewardStatus)}</div>
        <div><span class="font-semibold">管理员回复：</span>${escapeHtml(feedback.adminReply || '-')}</div>
        <div><span class="font-semibold">管理员备注：</span>${escapeHtml(feedback.adminNote || '-')}</div>
        <hr />
        <div>
          <p class="font-semibold">设备与版本信息</p>
          <p>App版本：${escapeHtml(feedback.appVersion || '-')}</p>
          <p>iOS版本：${escapeHtml(feedback.iosVersion || '-')}</p>
          <p>设备型号：${escapeHtml(feedback.deviceModel || '-')}</p>
          <p>当前页面：${escapeHtml(feedback.currentPage || '-')}</p>
          <p>最近错误：${escapeHtml(feedback.recentErrorMessage || '-')}</p>
        </div>
        <hr />
        <div>
          <p class="font-semibold">关联信息</p>
          <p>用户：${escapeHtml(feedback.user?.nickname || '-')} (${escapeHtml(maskEmail(feedback.user?.email || '-'))})</p>
          <p>关联商品：${feedback.relatedItem ? `#${feedback.relatedItem.id} ${escapeHtml(feedback.relatedItem.title || '-')}` : '-'}</p>
          <p>关联订单：${feedback.relatedOrder ? `#${feedback.relatedOrder.id} ${feedback.relatedOrder.status}` : '-'}</p>
        </div>
        <hr />
        ${screenshotHtml}
        <hr />
        <div>
          <p class="font-semibold mb-1">奖励记录</p>
          ${rewardsHtml}
        </div>
      </div>
    `;

    openDetailDrawer(`反馈详情 #${feedback.id}`, html);
  } catch (error) {
    showError(`加载反馈详情失败: ${error.message}`);
  }
}

async function updateFeedbackStatus(feedbackId, currentStatus, currentPriority) {
  const status = await promptText(
    '输入新状态（pending/in_progress/need_more_info/confirmed/duplicate/invalid/fixed/accepted/closed）',
    currentStatus || 'pending',
    {
      title: '更新反馈状态',
      label: '新状态',
      confirmText: '继续',
      confirmVariant: 'dark',
    }
  );
  if (status === null) return;
  const priority = await promptText('输入优先级（low/medium/high/critical）', currentPriority || 'medium', {
    title: '更新反馈状态',
    label: '优先级',
    confirmText: '继续',
    confirmVariant: 'dark',
  });
  if (priority === null) return;
  const reason = await promptReason('更新反馈状态原因', true);
  if (reason === null) return;
  const adminNote = await promptText('管理员备注（可选）', '', {
    title: '更新反馈状态',
    label: '管理员备注',
    multiline: true,
    required: false,
    confirmText: '继续',
    confirmVariant: 'dark',
  });
  if (adminNote === null) return;
  if (!(await confirmCriticalAction(`更新反馈状态为 ${status.trim()}`, reason))) return;

  try {
    await apiRequest(`/admin/feedbacks/${feedbackId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        status: status.trim(),
        priority: priority.trim(),
        adminNote: adminNote.trim(),
        reason,
      }),
    });
    await loadFeedbacks(state.currentPage.feedbacks);
  } catch (error) {
    showError(`更新反馈失败: ${error.message}`);
  }
}

async function replyFeedback(feedbackId) {
  const adminReply = await promptText('请输入回复内容（会显示给用户）:', '', {
    title: '回复反馈',
    label: '回复内容',
    multiline: true,
    confirmText: '继续',
    confirmVariant: 'dark',
  });
  if (adminReply === null) return;
  if (!adminReply.trim()) {
    showError('回复内容不能为空');
    return;
  }
  const reason = await promptReason('管理员回复原因', true);
  if (reason === null) return;
  if (!(await confirmCriticalAction('回复反馈', reason))) return;

  try {
    await apiRequest(`/admin/feedbacks/${feedbackId}`, {
      method: 'PATCH',
      body: JSON.stringify({ adminReply: adminReply.trim(), reason }),
    });
    await loadFeedbacks(state.currentPage.feedbacks);
  } catch (error) {
    showError(`回复失败: ${error.message}`);
  }
}

async function rewardFeedback(feedbackId) {
  const options = ['不发放 / 置顶 / 代金券', ...(membershipGrantsAllowed() ? ['会员天数'] : []), '积分'];
  const rewardInput = await promptText('奖励类型（' + options.join(' / ') + (paymentsAreEnabled() ? ' / 余额）' : '，余额暂未开放）'), '不发放', {
    title: '发放反馈奖励',
    label: '奖励类型',
    confirmText: '继续',
    confirmVariant: 'dark',
  });
  if (rewardInput === null) return;
  const rewardType = normalizeFeedbackRewardType(rewardInput);
  if (rewardType === 'MEMBERSHIP_DAYS' && !membershipGrantsAllowed()) return showError('本版本暂未开放月卡。');
  if (!rewardType) return;
  if (rewardType === 'BALANCE' && !paymentsAreEnabled()) {
    showError(paymentsUnavailableMessage);
    return;
  }

  const fields = {
    PIN_CREDIT: ['可用于本人在售商品的置顶小时数（24 或 72）', '24'],
    COUPON: ['商品代金券面额（澳元，发放起三个月内有效，每单一张）', ''],
    MEMBERSHIP_DAYS: ['批量发布会员天数（1 至 365）', '7'],
    POINTS: ['积分数量（1 至 100000，仅计入积分记录）', '100'],
    BALANCE: ['商品抵扣余额（澳元，不可提现）', ''],
  };
  if (rewardType !== 'NONE' && !Object.hasOwn(fields, rewardType)) {
    showError('暂不支持该奖励类型，请从提示中的选项选择。');
    return;
  }
  const rewardValue = rewardType === 'NONE' ? '' : await promptText(...fields[rewardType], {
    title: '发放反馈奖励',
    label: '奖励值',
    required: true,
    confirmText: '继续',
    confirmVariant: 'dark',
  });
  if (rewardValue === null) return;
  if (rewardType === 'PIN_CREDIT' && !/^(24|72)h?$/i.test(rewardValue.trim())) {
    showError('置顶时长仅支持 24 或 72 小时。');
    return;
  }
  const note = await promptText('奖励备注（可选）', '', {
    title: '发放反馈奖励',
    label: '奖励备注',
    multiline: true,
    required: false,
    confirmText: '继续',
    confirmVariant: 'dark',
  });
  if (note === null) return;
  const reason = await promptReason('发放反馈奖励原因', true);
  if (reason === null) return;
  if (!(await confirmCriticalAction(`反馈 #${feedbackId} · ${rewardInput} ${rewardValue}`, reason))) return;

  try {
    await apiRequest(`/admin/feedbacks/${feedbackId}/rewards`, {
      method: 'POST',
      body: JSON.stringify({
        rewardType,
        rewardValue,
        note,
        confirm: true,
        reason,
      }),
    });
    showSuccess('奖励处理成功');
    await loadFeedbacks(state.currentPage.feedbacks);
  } catch (error) {
    showError(`奖励发放失败: ${error.message}`);
  }
}

function renderItemStatusActions(item) {
  const id = Number(item.id);
  if (!Number.isSafeInteger(id) || id <= 0) return '';
  if (item.status === 'ACTIVE') return `<button onclick="setItemStatus(${id}, 'WITHDRAWN')" class="btn-red">下架</button>`;
  if (item.status === 'WITHDRAWN') return `<button onclick="setItemStatus(${id}, 'ACTIVE')" class="btn-gray">恢复</button>`;
  if (['PENDING_REVIEW', 'REJECTED'].includes(item.status)) return `<span class="text-xs text-gray-500">历史审核状态；新提交请到发布审核处理。</span>`;
  return '<span class="text-xs text-gray-500">由交易流程管理状态</span>';
}

async function loadItems(page = 1) {
  state.currentPage.items = page;

  const params = new URLSearchParams({ page: String(page), limit: '12' });
  const status = getInputValue('itemStatus');
  const search = getInputValue('itemSearch');
  const category = getInputValue('itemCategory');
  const city = getInputValue('itemCity');
  const sellerKeyword = getInputValue('itemSeller');
  const minPrice = getInputValue('itemMinPrice');
  const maxPrice = getInputValue('itemMaxPrice');
  const isPinned = getInputValue('itemPinned');
  const isUrgent = getInputValue('itemUrgent');
  const hasReports = getInputValue('itemHasReports');
  const dateFrom = getInputValue('itemDateFrom');
  const dateTo = getInputValue('itemDateTo');

  if (status) params.set('status', status);
  if (search) params.set('search', search);
  if (category) params.set('category', category);
  if (city) params.set('city', city);
  if (sellerKeyword) params.set('sellerKeyword', sellerKeyword);
  if (minPrice) params.set('minPrice', minPrice);
  if (maxPrice) params.set('maxPrice', maxPrice);
  if (isPinned) params.set('isPinned', isPinned);
  if (isUrgent) params.set('isUrgent', isUrgent);
  if (hasReports) params.set('hasReports', hasReports);
  if (dateFrom) params.set('dateFrom', dateFrom);
  if (dateTo) params.set('dateTo', dateTo);

  const isCurrent = beginAdminList('items', params, state.selectedItemIds);
  try {
    const data = await apiRequest(`/admin/items?${params.toString()}`);
    if (!isCurrent()) return;
    setText('itemsTotalCount', data.total || 0);

    if (!data.items?.length) {
      setHtml('itemsList', '<div class="card text-center text-gray-500">暂无商品</div>');
      renderPagination('itemsPagination', 1, 1, () => {});
      updateSelectionCount();
      return;
    }

    setHtml(
      'itemsList',
      data.items
        .map((item) => {
          const images = getImages(item.images);
          const thumb = images[0] ? resolveImageUrl(images[0]) : '';
          const checked = state.selectedItemIds.has(item.id);

          return `
            <div class="card">
              <div class="flex justify-between items-start mb-2">
                <div class="flex items-start gap-2">
                  <input type="checkbox" class="item-checkbox mt-1" data-id="${item.id}" ${checked ? 'checked' : ''} onchange="toggleItemSelection(${item.id}, this.checked)" />
                  <div>
                    <h4 class="font-semibold">#${item.id} · ${escapeHtml(item.title)}</h4>
                    <p class="text-sm text-gray-600">${escapeHtml(item.category || '-')} · ${escapeHtml(item.pickupCity || '-')}</p>
                  </div>
                </div>
                <span class="px-2 py-1 rounded text-xs ${
                  item.status === 'ACTIVE'
                    ? 'bg-green-100 text-green-700'
                    : item.status === 'WITHDRAWN'
                    ? 'bg-gray-100 text-gray-700'
                    : 'bg-amber-100 text-amber-700'
                }">${escapeHtml(adminLabel(item.status))}</span>
              </div>
              ${
                thumb
                  ? `<img src="${escapeHtml(thumb)}" class="w-full h-36 object-cover rounded mb-3" />`
                  : '<div class="h-36 bg-gray-100 rounded mb-3 flex items-center justify-center text-gray-400">无图片</div>'
              }
              <p class="text-sm text-gray-700 mb-1">卖家：${escapeHtml(item.seller?.nickname || '未知')} (${escapeHtml(maskEmail(item.seller?.email || '-'))})</p>
              <p class="text-sm text-gray-700 mb-1">价格：${formatMoney(item.expectedPrice)} · 收藏 ${item.favoritesCount || 0}</p>
              <p class="text-sm text-gray-700 mb-3">置顶：${item.isPinned ? '是' : '否'} · 置顶到期：${formatDateTime(item.pinnedAt)} · 举报 ${item.reportCount || 0}</p>
              <div class="flex gap-2 flex-wrap">
                <button onclick="openItemDetail(${item.id})" class="btn-gray">详情</button>
                ${renderItemStatusActions(item)}
                <button onclick="adjustItemPin(${item.id}, 'EXTEND_24H')" class="btn-gray">补偿置顶</button>
              </div>
            </div>
          `;
        })
        .join('')
    );

    renderPagination('itemsPagination', page, data.totalPages || 1, loadItems);
    updateSelectionCount();
  } catch (error) {
    if (!isCurrent()) return;
    const message = recoverableLoadMessage('商品列表', error);
    showError(message);
    renderRecoverableLoadError('itemsList', message, () => loadItems(page));
  }
}

function toggleItemSelection(itemId, checked) {
  if (checked) state.selectedItemIds.add(itemId);
  else state.selectedItemIds.delete(itemId);
  updateSelectionCount();
}

function toggleSelectAllItems(checked) {
  togglePageSelection('.item-checkbox', state.selectedItemIds, checked);
}

async function batchUpdateItemsStatus(status) {
  const itemIds = [...state.selectedItemIds];
  if (!itemIds.length) {
    showError('请先勾选商品');
    return;
  }

  const stillCurrent = batchStillCurrent('items', state.selectedItemIds, itemIds);
  const previewItems = collectBatchPreview('.item-checkbox', ['h4.font-semibold'], itemIds);
  if (!(await confirmBatchPreview(`批量更新商品状态为 ${status}`, itemIds.length, previewItems, '商品管理'))) return;

  let reason = '';
  if (status === 'WITHDRAWN') {
    reason = (await promptReason('批量下架商品', true)) || '';
    if (!reason) return;
  } else {
    reason = await promptReason(`批量改状态为 ${status}（可选备注）`, false);
    if (reason === null) return;
  }

  if (!(await confirmCriticalAction(`批量更新商品状态为 ${status}（${itemIds.length}条）`, reason))) return;

  if (!stillCurrent()) return showError('列表或选择已改变，请重新核对后再操作。');
  try {
    const result = await apiRequest('/admin/items/batch-status', {
      method: 'PATCH',
      body: JSON.stringify({ itemIds, status, reason }),
    });

    if (!stillCurrent()) return;
    applyAdminBatchResult(result, itemIds, 'itemId', state.selectedItemIds);
    await loadItems(state.currentPage.items);
  } catch (error) {
    showError(`批量更新失败: ${error.message}`);
  }
}

async function deleteItem(itemId) {
  const reason = await promptReason('下架商品', true);
  if (reason === null) return;
  if (!(await confirmCriticalAction('下架商品', reason))) return;

  try {
    await apiRequest(`/admin/items/${itemId}`, {
      method: 'DELETE',
      body: JSON.stringify({ reason }),
    });
    state.selectedItemIds.delete(itemId);
    await loadItems(state.currentPage.items);
  } catch (error) {
    showError(`下架失败: ${error.message}`);
  }
}

async function setItemStatus(itemId, status) {
  const needsReason = ['WITHDRAWN', 'REJECTED', 'REMOVED_BY_ADMIN', 'DELETED', 'PAUSED'].includes(status);
  const reason = needsReason
    ? await promptReason(`将商品状态改为 ${status}`, true)
    : await promptReason(`将商品状态改为 ${status}（可选备注）`, false);
  if (reason === null) return;
  if (!(await confirmCriticalAction(`更新商品状态为 ${status}`, reason || '无'))) return;

  try {
    await apiRequest(`/admin/items/${itemId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, reason }),
    });
    await loadItems(state.currentPage.items);
  } catch (error) {
    showError(`更新商品状态失败: ${error.message}`);
  }
}

async function adjustItemPin(itemId, action) {
  const label = action === 'EXTEND_24H' ? '在最新有效期上增加 24 小时，未置顶则从现在开始' : pinOrderActionLabel(action);
  const reason = await promptReason(`商品 #${itemId} · ${label}`, true);
  if (reason === null) return;
  if (!(await confirmCriticalAction(`商品 #${itemId} · ${label}。不修改付款记录。`, reason))) return;

  try {
    await apiRequest(`/admin/items/${itemId}/pin-adjust`, {
      method: 'PATCH',
      body: JSON.stringify({ action, reason }),
    });
    await loadItems(state.currentPage.items);
  } catch (error) {
    showError(`调整置顶失败: ${error.message}`);
  }
}

async function openItemDetail(itemId) {
  try {
    const data = await apiRequest(`/admin/items/${itemId}`);
    const item = data.item;
    const reports = data.reports || [];
    const adminLogs = data.adminLogs || [];
    const orderRows = (item.orders || [])
      .map((order) => `<li>订单 #${order.id} · ${escapeHtml(adminLabel(order.status))} · ${formatMoney(order.amount)}</li>`)
      .join('');

    const reportRows = reports
      .map((report) => `<li>#${report.id} · ${escapeHtml(report.reason || '-')} · ${escapeHtml(adminLabel(report.status))} · ${formatDateTime(report.createdAt)}</li>`)
      .join('');

    const logRows = adminLogs
      .slice(0, 20)
      .map((log) => `<li>${formatDateTime(log.createdAt)} · ${escapeHtml(log.action)} · ${escapeHtml(log.admin?.nickname || maskEmail(log.admin?.email) || '-')}</li>`)
      .join('');

    const html = `
      <div class="space-y-2">
        <div><span class="font-semibold">商品ID：</span>${item.id}</div>
        <div><span class="font-semibold">标题：</span>${escapeHtml(item.title)}</div>
        <div><span class="font-semibold">分类：</span>${escapeHtml(item.category || '-')}</div>
        <div><span class="font-semibold">成色：</span>${escapeHtml(item.condition || '-')}</div>
        <div><span class="font-semibold">交付方式：</span>${escapeHtml(adminLabel(item.fulfillmentMethod))}</div>
        <div><span class="font-semibold">描述：</span><p class="whitespace-pre-wrap break-words">${escapeHtml(item.description || '暂无描述')}</p></div>
        <div class="grid grid-cols-2 gap-2">${getImages(item.images).map(resolveImageUrl).filter(Boolean).map((url, index) =>
          `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer"><img src="${escapeHtml(url)}" alt="商品图片 ${index + 1}" loading="lazy" referrerpolicy="no-referrer" class="w-full h-40 object-contain rounded border" /></a>`
        ).join('') || '<p class="text-gray-500">暂无图片</p>'}</div>
        <div><span class="font-semibold">状态：</span>${escapeHtml(adminLabel(item.status))}</div>
        <div><span class="font-semibold">卖家：</span>${escapeHtml(item.seller?.nickname || '-')} (${escapeHtml(maskEmail(item.seller?.email || '-'))})</div>
        <div><span class="font-semibold">城市：</span>${escapeHtml(item.pickupCity || '-')}</div>
        <div><span class="font-semibold">价格：</span>${formatMoney(item.expectedPrice)}</div>
        <div><span class="font-semibold">置顶：</span>${item.isPinned ? '是' : '否'}，到期：${formatDateTime(item.pinnedAt)}</div>
        <div><span class="font-semibold">收藏：</span>${item.favoritesCount || 0}，举报：${reports.length}</div>
        <div><span class="font-semibold">发布时间：</span>${formatDateTime(item.createdAt)}</div>
        <hr />
        <div>
          <p class="font-semibold mb-1">关联订单（最近10条）</p>
          <ul class="list-disc pl-5 text-gray-700">${orderRows || '<li>暂无</li>'}</ul>
        </div>
        <div>
          <p class="font-semibold mb-1">关联举报</p>
          <ul class="list-disc pl-5 text-gray-700">${reportRows || '<li>暂无</li>'}</ul>
        </div>
        <div>
          <p class="font-semibold mb-1">操作日志</p>
          <ul class="list-disc pl-5 text-gray-700">${logRows || '<li>暂无</li>'}</ul>
        </div>
      </div>
    `;

    openDetailDrawer(`商品详情 #${item.id}`, html);
  } catch (error) {
    showError(`加载商品详情失败: ${error.message}`);
  }
}

const orderListRefresh = { timer: null, request: 0, snapshot: '' };

function clearOrderListRefresh() {
  window.clearTimeout?.(orderListRefresh.timer);
  ++orderListRefresh.request;
  orderListRefresh.snapshot = '';
}

async function loadOrders(page = 1, background = false) {
  const request = ++orderListRefresh.request, token = authToken;
  const current = () => request === orderListRefresh.request && token === authToken;
  window.clearTimeout?.(orderListRefresh.timer);
  state.currentPage.orders = page;

  const params = new URLSearchParams({ page: String(page), limit: '10' });
  const status = getInputValue('orderStatus');
  const search = getInputValue('orderSearch');
  const itemKeyword = getInputValue('orderItemKeyword');
  const buyerKeyword = getInputValue('orderBuyer');
  const sellerKeyword = getInputValue('orderSeller');
  const hasDispute = getInputValue('orderHasDispute');
  const dateFrom = getInputValue('orderDateFrom');
  const dateTo = getInputValue('orderDateTo');
  const minAmount = getInputValue('orderMinAmount');
  const maxAmount = getInputValue('orderMaxAmount');

  if (status) params.set('status', status);
  if (search) params.set('search', search);
  if (itemKeyword) params.set('itemKeyword', itemKeyword);
  if (buyerKeyword) params.set('buyerKeyword', buyerKeyword);
  if (sellerKeyword) params.set('sellerKeyword', sellerKeyword);
  if (hasDispute === 'open') params.set('needsAttention', 'true');
  else if (hasDispute) params.set('hasDispute', hasDispute);
  if (dateFrom) params.set('dateFrom', dateFrom);
  if (dateTo) params.set('dateTo', dateTo);
  if (minAmount) params.set('minAmount', minAmount);
  if (maxAmount) params.set('maxAmount', maxAmount);

  try {
    const data = await apiRequest(`/admin/orders?${params.toString()}`);
    if (!current() || (background && state.currentSection !== 'orders')) return;
    const snapshot = JSON.stringify([params.toString(), data.total, data.orders?.map(order =>
      [order.id, order.status, order.updatedAt, order.hasDispute, order.transactionCount])]);
    if (background && snapshot === orderListRefresh.snapshot) return;
    orderListRefresh.snapshot = snapshot;
    setText('ordersTotalCount', data.total || 0);

    if (!data.orders?.length) {
      if (data.totalPages > 0 && page > data.totalPages) return loadOrders(data.totalPages, background);
      setHtml('ordersList', '<div class="card text-center text-gray-500">暂无订单</div>');
      renderPagination('ordersPagination', 1, 1, () => {});
      return;
    }

    setHtml(
      'ordersList',
      data.orders
        .map(
          (order) => `
            <div class="card">
              <div class="flex justify-between items-center mb-2">
                <div class="font-semibold">订单 #${order.id}</div>
                <span class="px-2 py-1 rounded text-xs ${
                  order.status === 'COMPLETED'
                    ? 'bg-green-100 text-green-700'
                    : order.status === 'CANCELED'
                    ? 'bg-gray-100 text-gray-700'
                    : 'bg-amber-100 text-amber-700'
                }">${escapeHtml(adminLabel(order.status))}</span>
              </div>
              <p class="text-sm text-gray-700">商品：${escapeHtml(order.item?.title || '-')}</p>
              <p class="text-sm text-gray-700">买家：${escapeHtml(order.buyer?.nickname || '-')}（${escapeHtml(maskEmail(order.buyer?.email || '-'))}）</p>
              <p class="text-sm text-gray-700">卖家：${escapeHtml(order.seller?.nickname || '-')}（${escapeHtml(maskEmail(order.seller?.email || '-'))}）</p>
              <p class="text-sm text-gray-700 mb-1">金额：${formatMoney(order.amount)} · 时间：${formatDateTime(order.createdAt)}</p>
              <p class="text-sm text-gray-700 mb-3">纠纷：${order.hasDispute ? '是' : '否'} · 交易流水：${order.transactionCount || 0}</p>
              <div class="flex flex-wrap gap-2">
                <button onclick="openOrderDetail(${order.id})" class="btn-gray">查看详情</button>
                ${renderOrderActionButtons(order)}
              </div>
            </div>
          `
        )
        .join('')
    );

    renderPagination('ordersPagination', page, data.totalPages || 1, loadOrders);
  } catch (error) {
    if (background || !current()) return;
    const message = recoverableLoadMessage('订单列表', error);
    showError(message);
    renderRecoverableLoadError('ordersList', message, () => loadOrders(page));
  } finally {
    const refresh = () => {
      if (!token || !current() || state.currentSection !== 'orders') return;
      if (document.hidden) orderListRefresh.timer = window.setTimeout?.(refresh, 15000);
      else return loadOrders(page, true);
    };
    if (token && current() && state.currentSection === 'orders')
      orderListRefresh.timer = window.setTimeout?.(refresh, 15000);
  }
}

const orderHistoryView = { generation: 0, orderId: null, token: null, controller: null,
  previewController: null, previewGeneration: 0, previewUrl: null, previewReturnFocus: null, cursor: null, busy: false, count: 0, evidence: new Map() };
function closeOrderEvidence(restoreFocus = false) {
  const returnTo = orderHistoryView.previewReturnFocus;
  orderHistoryView.previewReturnFocus = null;
  orderHistoryView.previewGeneration++;
  orderHistoryView.previewController?.abort(); orderHistoryView.previewController = null;
  if (orderHistoryView.previewUrl) URL.revokeObjectURL(orderHistoryView.previewUrl);
  orderHistoryView.previewUrl = null;
  document.getElementById('orderEvidenceImage')?.removeAttribute('src');
  document.getElementById('orderEvidencePreview')?.classList.add('hidden');
  setText('orderEvidenceStatus', '');
  if (restoreFocus && returnTo?.isConnected) {
    returnTo.focus(); returnTo.scrollIntoView?.({ block: 'nearest' });
  }
}
function clearOrderHistoryView() {
  window.clearTimeout?.(orderHistoryView.refreshTimer);
  orderHistoryView.generation++;
  orderHistoryView.controller?.abort(); orderHistoryView.controller = null;
  closeOrderEvidence();
  orderHistoryView.orderId = null; orderHistoryView.token = null; orderHistoryView.cursor = null;
  orderHistoryView.busy = false; orderHistoryView.count = 0; orderHistoryView.evidence.clear();
  for (const id of ['orderHistoryList','orderHistoryStatus','orderHistoryNotice','orderDeliveryEvidence','orderTransactionPhotos']) setHtml(id,'');
}
function orderHistoryCurrent(generation, token, orderId) {
  return generation === orderHistoryView.generation && token === authToken && !!token
    && token === orderHistoryView.token && orderId === orderHistoryView.orderId;
}
function watchPickupHandover(order) {
  if (order.fulfillmentMethod !== 'SELF_PICKUP' || !['PENDING','PAID','SHIPPED'].includes(order.status)) return;
  const { generation, token } = orderHistoryView;
  const current = () => orderHistoryCurrent(generation, token, order.id);
  const check = async () => {
    if (!current()) return;
    if (!document.hidden) {
      try {
        const latest = await apiRequest('/admin/orders/'+order.id+'/handover-status');
        if (!current() || latest.id !== order.id) return;
        if (latest.status !== order.status) {
          order.status = latest.status;
          setText('orderHandoverStatus', adminLabel(latest.status));
          const photos = document.getElementById('orderTransactionPhotos');
          if (photos) photos.dataset.completed = String(latest.status === 'COMPLETED');
          await loadOrderHistory(false);
          if (current() && state.currentSection === 'orders') await loadOrders(state.currentPage.orders);
        }
      } catch { /* A later refresh can pick up the confirmed handover. */ }
    }
    if (current() && ['PENDING','PAID','SHIPPED'].includes(order.status)) {
      orderHistoryView.refreshTimer = window.setTimeout?.(check, 8000);
    }
  };
  orderHistoryView.refreshTimer = window.setTimeout?.(check, 8000);
}
function orderEvidencePath(path, orderId) {
  if (typeof path !== 'string' || !Number.isSafeInteger(orderId) || orderId <= 0) return false;
  const prefix = `/admin/orders/${orderId}/`;
  if (!path.startsWith(prefix)) return false;
  const route = path.slice(prefix.length);
  return /^evidence\/(message|service)\/[1-9][0-9]*\/[0-7]$/.test(route)
    || /^photos\/item\/(0|[1-9][0-9]?)$/.test(route)
    || /^photos\/inspection\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(route);
}
function validateOrderHistory(data, orderId) {
  const str = (s, max = 4000) => typeof s === 'string' && s.length <= max;
  const proof = (e, max = 8) => e && Number.isInteger(e.index) && e.index >= 0 && e.index < max && str(e.label,100)
    && typeof e.available === 'boolean' && (e.available ? orderEvidencePath(e.path,orderId) : e.path === null && str(e.reason,300));
  const photoGroup = (photos, max, kind) => Array.isArray(photos) && photos.length <= max
    && photos.every(e => proof(e, max) && (!e.available || e.path.startsWith(`/admin/orders/${orderId}/photos/${kind}/`)));
  if (!data || data.orderId !== orderId || !Array.isArray(data.events) || data.events.length > 50
    || (data.transactionPhotos !== undefined && (!data.transactionPhotos || !photoGroup(data.transactionPhotos.item, 100, 'item')
      || !photoGroup(data.transactionPhotos.inspection, 8, 'inspection')))
    || !Array.isArray(data.notices) || data.notices.some(s=>!str(s,500))
    || (data.nextCursor !== null && (!str(data.nextCursor,512) || !/^[A-Za-z0-9_-]+$/.test(data.nextCursor)))
    || !Array.isArray(data.deliveryEvidence) || data.deliveryEvidence.some(s=>!Number.isSafeInteger(s.serviceId)||s.serviceId<=0||!Array.isArray(s.evidence)||s.evidence.length>8||s.evidence.some(e=>!proof(e)))
    || data.events.some(e=>!e || !str(e.key,100) || !/^(message|offer|admin|case|delivery):[a-z0-9-]+$/.test(e.key)
      || !str(e.title,100) || !str(e.actor,50) || !Number.isFinite(Date.parse(e.occurredAt))
      || !Array.isArray(e.fields) || e.fields.length>20 || e.fields.some(f=>!str(f.label,100)||!str(f.value))
      || !Array.isArray(e.evidence) || e.evidence.length>8 || e.evidence.some(p=>!proof(p)))) throw new Error('订单记录响应无效，请刷新。');
  return data;
}
function renderOrderEvidenceLinks(proofs, key) {
  return proofs.map(proof => {
    const handle = `${key}-${proof.index}`;
    if (!proof.available) return `<p class="text-xs text-amber-800">${escapeHtml(proof.label)}：${escapeHtml(proof.reason)}</p>`;
    orderHistoryView.evidence.set(handle, proof.path);
    return `<button type="button" class="btn-gray" onclick="openOrderEvidence('${handle}')">查看${escapeHtml(proof.label)}</button>`;
  }).join('');
}
function renderOrderHistoryEvent(event) {
  const actors = { BUYER:'买家', SELLER:'卖家', ADMIN:'管理员', SYSTEM:'系统', USER:'用户', DRIVER:'配送人员', UNKNOWN:'未记录' };
  return `<article class="border-l-2 border-slate-300 pl-3 py-2">
    <p class="font-semibold">${escapeHtml(event.title)}</p>
    <p class="text-xs text-gray-500">${escapeHtml(formatDateTime(event.occurredAt))} · ${escapeHtml(actors[event.actor] || '其他记录')}</p>
    ${event.fields.map(f=>`<p class="mt-1 whitespace-pre-wrap break-words"><span class="font-medium">${escapeHtml(f.label)}：</span>${escapeHtml(['当前状态','此前状态','处理后状态','优先级'].includes(f.label)?adminLabel(f.value):f.value)}</p>`).join('')}
    <div class="flex flex-wrap gap-2 mt-2">${renderOrderEvidenceLinks(event.evidence,event.key)}</div></article>`;
}
async function loadOrderHistory(next = false) {
  const { generation, token, orderId } = orderHistoryView;
  if (!orderHistoryCurrent(generation,token,orderId) || orderHistoryView.busy || (next && !orderHistoryView.cursor)) return;
  orderHistoryView.busy = true;
  if (!next) { closeOrderEvidence(); orderHistoryView.evidence.clear(); orderHistoryView.cursor=null; orderHistoryView.count=0;
    setHtml('orderHistoryList',''); setHtml('orderDeliveryEvidence',''); setHtml('orderTransactionPhotos',''); }
  const more = document.getElementById('orderHistoryMore'), refresh = document.getElementById('orderHistoryRefresh');
  if(more)more.disabled=true;if(refresh)refresh.disabled=true;
  setText('orderHistoryStatus','正在读取关联事件…');
  const controller = new AbortController(); orderHistoryView.controller=controller;
  const timer=setTimeout(()=>controller.abort(),20000);
  try {
    const suffix=next?`?cursor=${encodeURIComponent(orderHistoryView.cursor)}`:'';
    const response=await fetch(`${API_BASE_URL}/admin/orders/${orderId}/history${suffix}`,{headers:{Authorization:`Bearer ${token}`},cache:'no-store',credentials:'omit',redirect:'error',signal:controller.signal});
    if(!response.ok)throw new Error(response.status===401||response.status===403?'登录或权限已变化，请重新登录。':'事件暂时无法读取，请刷新重试。');
    const data=validateOrderHistory(await response.json(),orderId);
    if(controller.signal.aborted||!orderHistoryCurrent(generation,token,orderId))return;
    const list=document.getElementById('orderHistoryList'); if(!list)return;
    list.innerHTML+=(data.events.map(renderOrderHistoryEvent).join(''));
    orderHistoryView.count+=data.events.length; orderHistoryView.cursor=data.nextCursor;
    if(!next){
      const damage=data.damageDisclosureSnapshot;
      const disclosure=damage?.status==='KNOWN'?(damage.details || '有已知损伤'):damage?.status==='NONE'?'卖家声明未发现损伤':'当时未记录';
      const item=data.itemDetailsSnapshot;
      const listing=item?[item.title,item.description,item.category,item.conditionLabel,item.dimensions].filter(v=>typeof v==='string'&&v.trim()).join(' · '):'';
      setText('orderHistoryNotice',[listing,'下单时的损伤说明：'+disclosure+'。',...data.notices].filter(Boolean).join(' '));setHtml('orderDeliveryEvidence',data.deliveryEvidence.filter(s=>s.evidence.length).map(s=>
      `<div class="border rounded p-2"><p>关联配送验货资料</p>${renderOrderEvidenceLinks(s.evidence,`service:${s.serviceId}`)}</div>`).join(''));
      const photos = data.transactionPhotos;
      if (photos?.item.length || photos?.inspection.length || photos?.itemPhotoSource === 'MISSING') {
        const original = photos.itemPhotoSource === 'MISSING' ? '<p class="text-xs">成交原图未留存。</p>' : '';
        setHtml('orderTransactionPhotos', `<h5 class="font-semibold">${document.getElementById('orderTransactionPhotos')?.dataset.completed==='true'||photos.inspection.length?'已成交照片':'购买时的商品原图'}</h5>
          ${original}<div class="flex flex-wrap gap-2 mt-2">${renderOrderEvidenceLinks(photos.item,'transaction:item')}${renderOrderEvidenceLinks(photos.inspection,'transaction:inspection')}</div>`);
      } else if (document.getElementById('orderTransactionPhotos')?.dataset.completed === 'true') {
        setText('orderTransactionPhotos', '此订单没有已登记的成交照片。');
      }
    }
    setText('orderHistoryStatus',data.nextCursor?`已加载 ${orderHistoryView.count} 条，请继续加载后续事件。`:orderHistoryView.count?`已显示全部 ${orderHistoryView.count} 条已保存关联事件。`:'没有已保存的关联事件；不推断缺失历史。');
    more?.classList[data.nextCursor?'remove':'add']('hidden');
  } catch(error) { if(orderHistoryCurrent(generation,token,orderId))setText('orderHistoryStatus',error.message || '读取未完成，请刷新。'); }
  finally {clearTimeout(timer);if(orderHistoryCurrent(generation,token,orderId)){orderHistoryView.busy=false;orderHistoryView.controller=null;if(more)more.disabled=false;if(refresh)refresh.disabled=false;}}
}
async function openOrderEvidence(handle) {
  const {generation,token,orderId}=orderHistoryView, path=orderHistoryView.evidence.get(handle);
  if(!orderHistoryCurrent(generation,token,orderId)||!orderEvidencePath(path,orderId))return;
  closeOrderEvidence();const preview=orderHistoryView.previewGeneration;
  orderHistoryView.previewReturnFocus = document.activeElement;
  document.getElementById('orderEvidencePreview')?.classList.remove('hidden');
  setText('orderEvidenceStatus','正在核对访问权限并读取图片…');
  document.getElementById('orderEvidencePreview')?.scrollIntoView?.({ block: 'start' });
  const controller=new AbortController();orderHistoryView.previewController=controller;
  const timer=setTimeout(()=>controller.abort(),20000);
  const current=()=>orderHistoryCurrent(generation,token,orderId)&&preview===orderHistoryView.previewGeneration&&!controller.signal.aborted;
  try {
    const response=await fetch(API_BASE_URL+path,{headers:{Authorization:`Bearer ${token}`},cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal});
    const type=response.headers.get('content-type')?.split(';')[0],max=12*1024*1024;
    if(response.status!==200||!['image/jpeg','image/png','image/webp','image/gif'].includes(type)||Number(response.headers.get('content-length'))>max)throw new Error();
    let blob;
    if(response.body?.getReader){const reader=response.body.getReader(),chunks=[];let bytes=0;
      try{while(true){const chunk=await reader.read();if(chunk.done)break;bytes+=chunk.value.byteLength;if(!current()||bytes>max)throw new Error();chunks.push(chunk.value);}blob=new Blob(chunks,{type});}
      finally{await reader.cancel().catch(()=>{});reader.releaseLock();}}
    else blob=await response.blob();
    if(!blob.size||blob.size>max)throw new Error();if(!current())return;
    const url=URL.createObjectURL(blob);orderHistoryView.previewUrl=url;
    document.getElementById('orderEvidenceImage')?.setAttribute('src',url);setText('orderEvidenceStatus','');
    document.getElementById('orderEvidencePreview')?.scrollIntoView?.({ block: 'nearest' });
  } catch {if(orderHistoryCurrent(generation,token,orderId)&&preview===orderHistoryView.previewGeneration)setText('orderEvidenceStatus','图片无法读取。可能已清理、归属无法核验、登录权限变化或暂时断网；可重新点击查看。');}
  finally{clearTimeout(timer);}
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)closeOrderEvidence();});

function renderOrderProgress(order) {
  const isFreeGift = order.payMethod === 'OFFLINE_GIFT' && Number(order.amount) === 0;
  const isSelfPickup = order.fulfillmentMethod === 'SELF_PICKUP' && order.fundingSource === 'OFFLINE_C2C';
  const canonical = order.recordState === 'CANONICAL';
  const rows = [`创建订单：${formatDateTime(order.createdAt)}`];
  if (order.paidAt) rows.push(`${isSelfPickup && canonical ? '买家声明已线下付款' : '付款登记'}：${formatDateTime(order.paidAt)}`);
  rows.push(`最近更新：${formatDateTime(order.updatedAt)} · ${adminLabel(order.status)}`);
  const note = isFreeGift ? '免费赠送，无需付款；完成记录表示已确认交接。' : isSelfPickup
    ? canonical ? '线下付款由买家声明，平台未收取或核验款项。' : '历史记录不能据此核定验货或线下付款。'
    : '';
  return `<div class="rounded border p-3 my-3"><p class="font-semibold">处理进度</p>
    <ul class="list-disc pl-5">${rows.map(row => `<li>${escapeHtml(row)}</li>`).join('')}</ul>
    ${isSelfPickup && !isFreeGift && !order.paidAt ? '<p class="mt-2">尚无买家线下付款声明记录。</p>' : ''}
    ${note ? `<p class="text-sm text-gray-600 mt-2">${note}</p>` : ''}</div>`;
}

async function openOrderDetail(orderId) {
  if (!Number.isSafeInteger(orderId) || orderId <= 0) return;
  openDetailDrawer(`订单详情 #${orderId}`, '<p role="status">正在读取订单…</p>');
  const generation = orderHistoryView.generation, token = authToken;
  try {
    const data = await apiRequest(`/admin/orders/${orderId}`);
    if (generation !== orderHistoryView.generation || token !== authToken) return;
    const order = data.order;
    if (order?.id !== orderId) throw new Error('订单响应不匹配');

    const transactions = (order.transactions || [])
      .map((tx) => `<li>#${tx.id} · ${escapeHtml(adminLabel(tx.type))} · ${formatMoney(tx.amount)} · ${formatDateTime(tx.createdAt)}</li>`)
      .join('');

    const movingServices = (order.movingServices || [])
      .map((svc) => `<li>#${svc.id} · ${svc.status} · ${escapeHtml(svc.fromAddress)} → ${escapeHtml(svc.toAddress)}</li>`)
      .join('');

    const html = `
      <div class="space-y-2">
        <div><span class="font-semibold">订单ID：</span>${order.id}</div>
        <div><span class="font-semibold">状态：</span><span id="orderHandoverStatus" aria-live="polite">${escapeHtml(adminLabel(order.status))}</span></div>
        <div><span class="font-semibold">金额：</span>${formatMoney(order.amount)}</div>
        <div><span class="font-semibold">交付方式：</span>${escapeHtml(adminLabel(order.fulfillmentMethod))}</div>
        <div><span class="font-semibold">资金来源：</span>${escapeHtml(adminLabel(order.fundingSource))}</div>
        <div><span class="font-semibold">支付方式：</span>${escapeHtml(adminLabel(order.payMethod))}</div>
        <div><span class="font-semibold">约定取货时间：</span>${formatDateTime(order.pickupDate)}</div>
        <div><span class="font-semibold">约定取货地点：</span>${escapeHtml(order.pickupAddress || '未填写')}</div>
        ${renderOrderProgress(order)}
        <section class="border rounded p-3 my-4" aria-label="订单事件与验货证据">
          <div class="flex justify-between items-center gap-2"><h4 class="font-semibold">完整事件时间线</h4>
            <button type="button" class="btn-gray" id="orderHistoryRefresh" onclick="loadOrderHistory(false)">刷新记录</button></div>
          <p id="orderHistoryNotice" class="text-xs text-gray-600 mt-2"></p>
          <p id="orderHistoryStatus" class="text-sm my-2" role="status" aria-live="polite"></p>
          <div id="orderTransactionPhotos" class="my-3" data-completed="${order.status === 'COMPLETED'}"></div>
          <div id="orderDeliveryEvidence" class="my-3"></div>
          <div id="orderHistoryList" class="space-y-3"></div>
          <button type="button" id="orderHistoryMore" class="btn-gray hidden mt-3" onclick="loadOrderHistory(true)">加载后续事件</button>
          <div id="orderEvidencePreview" class="hidden mt-4 border rounded p-3">
            <button type="button" class="btn-gray mb-2" onclick="closeOrderEvidence(true)">关闭图片</button>
            <p id="orderEvidenceStatus" role="status" class="text-sm"></p>
            <img id="orderEvidenceImage" alt="订单验货证据" class="max-w-full max-h-[65vh] object-contain rounded" />
            <p class="text-xs text-gray-600 mt-2">图片是交易相关方提交的材料，不代表平台已核实商品质量或付款。</p>
          </div>
        </section>
        <div><span class="font-semibold">买家：</span>${escapeHtml(order.buyer?.nickname || '-')} (${escapeHtml(maskEmail(order.buyer?.email || '-'))})</div>
        <div><span class="font-semibold">卖家：</span>${escapeHtml(order.seller?.nickname || '-')} (${escapeHtml(maskEmail(order.seller?.email || '-'))})</div>
        <div><span class="font-semibold">商品：</span>${escapeHtml(order.item?.title || '-')}</div>
        <div><span class="font-semibold">创建时间：</span>${formatDateTime(order.createdAt)}</div>
        <hr />
        <div>
          <p class="font-semibold mb-1">交易流水</p>
          <ul class="list-disc pl-5 text-gray-700">${transactions || '<li>暂无</li>'}</ul>
        </div>
        <div>
          <p class="font-semibold mb-1">搬运服务</p>
          <ul class="list-disc pl-5 text-gray-700">${movingServices || '<li>暂无</li>'}</ul>
        </div>
      </div>
    `;

    setText('detailDrawerTitle', `订单详情 #${order.id}`);
    setHtml('detailDrawerBody', html);
    orderHistoryView.orderId = orderId;
    orderHistoryView.token = token;
    await loadOrderHistory(false);
    if (orderHistoryCurrent(generation, token, orderId)) watchPickupHandover(order);
  } catch (error) {
    if (generation !== orderHistoryView.generation || token !== authToken) return;
    setHtml('detailDrawerBody', '<p>订单详情暂时无法读取，请关闭后重新打开。</p>');
    showError(`加载订单详情失败: ${error.message}`);
  }
}

async function openOrderDispute(orderId) {
  const reason = await promptReason(`将订单 #${orderId} 转入争议处理`, true);
  if (reason === null) return;
  if (!(await confirmCriticalAction(`开启订单争议 #${orderId}`, reason))) return;

  try {
    await apiRequest(`/admin/disputes/orders/${orderId}/open`, {
      method: 'PATCH',
      body: JSON.stringify({ reason }),
    });
    await loadOrders(state.currentPage.orders);
    await loadDisputes(state.currentPage.disputes);
  } catch (error) {
    showError(`开启订单争议失败: ${error.message}`);
  }
}

function renderLedgerDescription(value) {
  const description = String(value || '-');
  if (description.length <= 100) return `<div class="ledger-description">${escapeHtml(description)}</div>`;
  return `<details><summary class="cursor-pointer">${escapeHtml(description.slice(0, 100))}… <span class="underline">展开</span></summary><div class="ledger-description mt-2">${escapeHtml(description)}</div></details>`;
}

async function loadTransactions(page = 1) {
  state.currentPage.transactions = page;

  const params = new URLSearchParams({ page: String(page), limit: '12' });
  const type = getInputValue('transactionType');
  const source = getInputValue('transactionSource');
  const dateFrom = getInputValue('transactionDateFrom');
  const dateTo = getInputValue('transactionDateTo');
  const minAmount = getInputValue('transactionMinAmount');
  const maxAmount = getInputValue('transactionMaxAmount');

  if (type) params.set('type', type);
  if (source) params.set('source', source);
  if (dateFrom) params.set('dateFrom', dateFrom);
  if (dateTo) params.set('dateTo', dateTo);
  if (minAmount) params.set('minAmount', minAmount);
  if (maxAmount) params.set('maxAmount', maxAmount);

  const current = beginAdminList('transactions',params);
  try {
    const data = await apiRequest(`/admin/transactions?${params.toString()}`);
    if (!current()) return;
    setText('transactionsTotalCount', data.total || 0);

    if (!data.transactions?.length) {
      setHtml('transactionsList', '<tr><td colspan="8" class="td text-center text-gray-500">暂无流水</td></tr>');
      renderPagination('transactionsPagination', 1, 1, () => {});
      return;
    }

    setHtml(
      'transactionsList',
      data.transactions
        .map(
          (tx) => `
            <tr>
              <td class="td">${escapeHtml(tx.ledgerId || String(tx.id || '-'))}</td>
              <td class="td">${escapeHtml(adminLabel(tx.source))}<br /><span class="text-xs text-gray-500">${escapeHtml(
            formatPaymentChannelLabel(tx.paymentChannel)
          )}</span></td>
              <td class="td">${escapeHtml(adminLabel(tx.type))}</td>
              <td class="td">${formatMoney(tx.amount)}</td>
              <td class="td">${escapeHtml(tx.user?.nickname || '-')}<br /><span class="text-xs text-gray-500">${escapeHtml(maskEmail(tx.user?.email || '-'))}</span></td>
              <td class="td">${tx.order ? `#${tx.order.id} (${tx.order.status})` : '-'}</td>
              <td class="td">${renderLedgerDescription(tx.description)}</td>
              <td class="td">${formatDateTime(tx.createdAt)}</td>
            </tr>
          `
        )
        .join('')
    );

    renderPagination('transactionsPagination', page, data.totalPages || 1, loadTransactions);
  } catch (error) {
    if (current()) showError(`加载交易流水失败: ${error.message}`);
  }
}

let disputeRefresh = 0;
async function loadDisputes(page = 1, list = '') {
  const generation = ++disputeRefresh;
  const pages = typeof page === 'object' ? page : list
    ? { ...state.currentPage.disputes, [list]:page }
    : { reportPage:page, orderPage:page, refundPage:page };
  state.currentPage.disputes = pages;
  const params = new URLSearchParams({ ...pages, limit: '10' });
  const status = getInputValue('disputeReportStatus');
  const dateFrom = getInputValue('disputeDateFrom');
  const dateTo = getInputValue('disputeDateTo');

  if (status) params.set('status', status);
  if (dateFrom) params.set('dateFrom', dateFrom);
  if (dateTo) params.set('dateTo', dateTo);

  try {
    const data = await apiRequest(`/admin/disputes?${params.toString()}`);
    if (generation !== disputeRefresh) return;
    const corrected = {...pages};
    for (const key of ['reportPage','orderPage','refundPage']) {
      if (data[key+'s'] > 0 && pages[key] > data[key+'s']) corrected[key] = data[key+'s'];
    }
    if (Object.keys(corrected).some(key => corrected[key] !== pages[key])) return loadDisputes(corrected);
    setText('disputesTotalCount', data.totalReports ?? data.reports?.length ?? 0);
    setText('disputesOrderCount', data.totalOrders ?? data.canceledOrders?.length ?? 0);
    setText('disputesRefundCount', data.totalRefunds ?? data.refunds?.length ?? 0);

    const reportsHtml = (data.reports || [])
      .map(
        (report) => `
          <div class="card">
            <div class="flex justify-between items-start gap-3 mb-2">
              <div>
                <p class="font-semibold">举报 #${report.id} · ${escapeHtml(adminLabel(report.targetType))}#${report.targetId}</p>
                <p class="text-sm text-gray-700">${escapeHtml(report.reason || '-')}</p>
                <p class="text-sm text-gray-700">${escapeHtml(report.description || '-')}</p>
                <p class="text-xs text-gray-500">${formatDateTime(report.createdAt)}</p>
              </div>
              <div class="text-right">
                <span class="px-2 py-1 rounded text-xs ${
                  report.status === 'PENDING' ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-700'
                }">${escapeHtml(adminLabel(report.status))}</span>
                <div class="mt-1">${renderSlaBadge(report.slaStatus)}</div>
              </div>
            </div>
            <p class="text-xs text-gray-600 mb-2">负责人：${escapeHtml(report.assignment?.assigneeName || '未指派')}</p>
            ${renderReportEvidenceImages(report)}
            <div class="flex gap-2 flex-wrap">
              <button onclick="assignReport(${report.id})" class="btn-gray">指派</button>
              <button onclick="resolveReport(${report.id}, 'DELETE_CONTENT')" class="btn-red">删内容</button>
              <button onclick="resolveReport(${report.id}, 'BAN_USER')" class="btn-red">封禁</button>
              <button onclick="resolveReport(${report.id}, 'REJECT')" class="btn-gray">驳回</button>
            </div>
          </div>
        `
      )
      .join('');

    setHtml('disputesReportsList', reportsHtml || '<div class="card text-gray-500 text-center">暂无举报纠纷</div>');

    const ordersHtml = (data.canceledOrders || [])
      .map(
        (order) => {
          const actionsHtml = renderDisputeOrderActions(order);
          const issuesHtml = (order.feedbacks || []).map((issue) => `
            <div class="border rounded p-2 my-2">
              <p class="text-sm font-semibold">自取问题 #${Number(issue.id)} · ${issue.userId === order.buyerId ? '买家' : '卖家'} · ${escapeHtml(issue.status)}</p>
              <p class="text-sm whitespace-pre-wrap">${escapeHtml(issue.description || '')}</p>
              ${issue.adminReply ? `<p class="text-xs">处理回复：${escapeHtml(issue.adminReply)}</p>` : ''}
            </div>`).join('');
          return `
          <div class="card">
            <div class="flex justify-between items-start gap-3 mb-2">
              <div>
                <p class="font-semibold">订单 #${order.id} · ${escapeHtml(adminLabel(order.status))}</p>
                <p class="text-sm text-gray-700">商品：${escapeHtml(order.item?.title || '-')}</p>
                <p class="text-sm text-gray-700">买家：${escapeHtml(order.buyer?.nickname || '-')} · 卖家：${escapeHtml(
            order.seller?.nickname || '-'
          )}</p>
              </div>
              <div class="text-right">
                ${renderSlaBadge(order.slaStatus)}
                <p class="text-xs text-gray-500 mt-1">${formatDateTime(order.updatedAt)}</p>
              </div>
            </div>
            <p class="text-xs text-gray-600 mb-2">负责人：${escapeHtml(order.assignment?.assigneeName || '未指派')}</p>
            ${issuesHtml}
            <div class="flex gap-2 flex-wrap">
              <button onclick="assignDisputeOrder(${order.id})" class="btn-gray">指派</button>
              ${actionsHtml}
            </div>
          </div>
        `;
        }
      )
      .join('');

    setHtml('disputesOrdersList', ordersHtml || '<div class="card text-gray-500 text-center">暂无订单纠纷</div>');

    const refundsHtml = (data.refunds || [])
      .map(
        (tx) => `
          <div class="card">
            <p class="font-semibold">退款 #${tx.id} · ${formatMoney(tx.amount)}</p>
            <p class="text-sm text-gray-700">用户：${escapeHtml(tx.user?.nickname || '-')} (${escapeHtml(maskEmail(tx.user?.email || '-'))})</p>
            <p class="text-sm text-gray-700">订单：${tx.order ? `#${tx.order.id} (${tx.order.status})` : '-'}</p>
            <p class="text-xs text-gray-500">${formatDateTime(tx.createdAt)}</p>
          </div>
        `
      )
      .join('');

    setHtml('disputesRefundsList', refundsHtml || '<div class="card text-gray-500 text-center">暂无退款流水</div>');

    renderPagination('disputesPagination', pages.reportPage, data.reportPages || 1, n => loadDisputes(n, 'reportPage'));
    renderPagination('disputesOrderPagination', pages.orderPage, data.orderPages || 1, n => loadDisputes(n, 'orderPage'));
    renderPagination('disputesRefundPagination', pages.refundPage, data.refundPages || 1, n => loadDisputes(n, 'refundPage'));
  } catch (error) {
    if (generation !== disputeRefresh) return;
    const message = recoverableLoadMessage('订单纠纷', error);
    showError(message);
    renderRecoverableLoadError('disputesReportsList', message, () => loadDisputes(pages));
    renderRecoverableLoadError('disputesOrdersList', message, () => loadDisputes(pages));
    renderRecoverableLoadError('disputesRefundsList', message, () => loadDisputes(pages));
  }
}

function renderDisputeOrderActions(order) {
  const actionDefinitions = {
    MARK_COMPLETED: { label: '核验后完成', className: 'btn-red' },
    CLOSE_CANCELED: { label: '取消结案（不执行退款）', className: 'btn-red' },
    KEEP_DISPUTED: { label: '保持争议', className: 'btn-gray' },
    KEEP_CANCELED: { label: '保持取消', className: 'btn-gray' },
  };
  const orderId = Number(order?.id);
  const allowedActions = Array.isArray(order?.allowedActions) ? order.allowedActions : [];

  if (!Number.isInteger(orderId) || orderId <= 0) return '';

  return allowedActions
    .filter((action) => Object.prototype.hasOwnProperty.call(actionDefinitions, action))
    .map((action) => {
      const definition = actionDefinitions[action];
      return `<button onclick="resolveDisputeOrder(${orderId}, '${action}', ${order.handoverRefused === true && !!order.paidAt})" class="${definition.className}">${definition.label}</button>`;
    })
    .join('');
}

async function assignDisputeOrder(orderId) {
  const assignment = await requestAssignment('指派纠纷订单');
  if (!assignment) return;
  try {
    await apiRequest(`/admin/disputes/orders/${orderId}/assign`, { method: 'PATCH', body: JSON.stringify(assignment) });
    showSuccess('纠纷订单已指派');
    await loadDisputes(state.currentPage.disputes);
  } catch (error) { showError(`指派失败: ${error.message}`); }
}

async function resolveDisputeOrder(orderId, action, needsPaymentReview = false) {
  const actionLabel =
    action === 'MARK_COMPLETED'
      ? '核验后完成争议订单：请确认买家已收到商品（补差另行复核）'
      : action === 'CLOSE_CANCELED'
        ? '取消结案（请填写给双方的处理说明；不执行退款，已声明付款的商品不会自动重新出售）'
      : action === 'KEEP_DISPUTED'
        ? '保持订单为争议中'
        : '保持订单为已取消';
  const reason = await promptReason(actionLabel, true);
  if (reason === null) return;
  if (action === 'CLOSE_CANCELED' && (reason.trim().length < 5 || reason.trim().length > 1000)) {
    showError('请填写 5–1000 个字的处理说明。');
    return;
  }
  let paymentReview;
  if (action === 'CLOSE_CANCELED' && needsPaymentReview) {
    const result = await openAdminDialog({
      title: '核对拒收订单的原付款',
      fields: [{ name: 'paymentReview', label: '填写已核实的未付款或实付款已退回记录', type: 'textarea', required: true, minLength: 5 }],
      confirmText: '保存核对结果',
    });
    if (!result.confirmed) return;
    paymentReview = result.values.paymentReview;
  }
  if (!(await confirmCriticalAction(actionLabel, reason))) return;

  try {
    await apiRequest(`/admin/disputes/orders/${orderId}/resolve`, {
      method: 'PATCH',
      body: JSON.stringify({ action, reason, paymentReview, ...(action === 'MARK_COMPLETED' ? { receiptVerified: true } : {}) }),
    });

    await loadDisputes(state.currentPage.disputes);
    await loadOrders(state.currentPage.orders);
  } catch (error) {
    showError(`处理失败: ${error.message}`);
  }
}

async function loadOfflineSection() {
  const moving = loadFeatureFlags().then(() => loadMovingServices(1));
  await Promise.all([moving, loadOfflineOverview(), loadStorageOrders(1), loadRecycleConsign()]);
}

async function loadOfflineOverview() {
  try {
    const data = await apiRequest('/admin/offline-services/overview');
    setText('offlineMovingCount', data.movingCount || 0);
    setText('offlineStorageCount', data.storageCount || 0);
    setText('offlineRecycleCount', data.recycleCount || 0);
    setText('offlineConsignmentCount', data.consignmentCount || 0);
  } catch (error) {
    showError(`加载线下服务总览失败: ${error.message}`);
  }
}

function formatMovingStatusLabel(rawStatus) {
  const status = String(rawStatus || '').toUpperCase();
  const labels = {
    WAITING_PLATFORM_DELIVERY_QUOTE: '待平台确认报价',
    DELIVERY_QUOTE_CONFIRMED: '待买家支付',
    BUYER_PAID_WAITING_DRIVER: '待分配配送员',
    DRIVER_ASSIGNED: '后台已安排配送员',
    PICKUP_WAITING_BUYER: '等待配送员现场确认取件',
    REFUNDED: '已原路退款',
    PICKED_UP: '已取货',
    IN_TRANSIT: '配送中',
    DELIVERED_WAITING_BUYER_INSPECTION: '待买家验货',
    BUYER_CONFIRMED_RECEIPT: '买家已确认收货',
    COMPLETED: '交易完成',
    DISPUTED: '纠纷中',
    CANCELED: '已取消',
    CONFIRMED: '已确认',
    PENDING: '待处理',
  };
  return labels[status] || status;
}

function movingStatusBadgeClass(rawStatus) {
  const status = String(rawStatus || '').toUpperCase();
  if (status === 'COMPLETED' || status === 'BUYER_CONFIRMED_RECEIPT') return 'bg-green-100 text-green-700';
  if (status === 'DISPUTED') return 'bg-red-100 text-red-700';
  if (status === 'CANCELED') return 'bg-gray-100 text-gray-600';
  if (status === 'PICKED_UP' || status === 'IN_TRANSIT' || status === 'DRIVER_ASSIGNED') return 'bg-blue-100 text-blue-700';
  if (status === 'DELIVERY_QUOTE_CONFIRMED' || status === 'DELIVERED_WAITING_BUYER_INSPECTION') return 'bg-indigo-100 text-indigo-700';
  return 'bg-amber-100 text-amber-700';
}

function isPlatformMovingServiceRecord(service, meta) {
  const status = String(service?.status || '').toUpperCase();
  return (
    meta?.schema === 'platform_delivery_trade_v1' ||
    [
      'WAITING_PLATFORM_DELIVERY_QUOTE',
      'DELIVERY_QUOTE_CONFIRMED',
      'BUYER_PAID_WAITING_DRIVER',
      'DRIVER_ASSIGNED',
      'PICKUP_WAITING_BUYER',
      'PICKED_UP',
      'IN_TRANSIT',
      'DELIVERED_WAITING_BUYER_INSPECTION',
      'BUYER_CONFIRMED_RECEIPT',
      'DISPUTED',
    ].includes(status)
  );
}

function isPlatformDeliveryManualHandlingState(service, meta) {
  return false;
}

function isPlatformDeliveryFrozenState(service, meta) {
  if (!isPlatformMovingServiceRecord(service, meta) || state.featureFlags.platformDeliveryEnabled) return false;
  return true;
}

function deliveryPayerLabel(payer) {
  const normalized = String(payer || '').toUpperCase();
  if (normalized === 'SELLER') return '卖家';
  if (normalized === 'SHARED') return '双方';
  return '买家';
}

function deliveryPayerResponsibilityText(payer) {
  const normalized = String(payer || '').toUpperCase();
  if (normalized === 'SELLER') return '卖家承担配送费';
  if (normalized === 'SHARED') return '双方分摊配送费';
  return '买家承担配送费';
}

function formatOptionalMoney(value, fallback = '待确认') {
  if (value === null || value === undefined || value === '') return fallback;
  const amount = Number(value);
  if (!Number.isFinite(amount)) return fallback;
  return formatMoney(amount);
}

function movingStatusActionLabel(status) {
  const map = {
    CONFIRMED: '确认服务',
    IN_PROGRESS: '开始服务',
    COMPLETED: '完成服务',
    CANCELED: '取消服务',
    DELIVERY_QUOTE_CONFIRMED: '确认配送报价',
    DRIVER_ASSIGNED: '分配配送员',
    PICKED_UP: '标记已取货',
    IN_TRANSIT: '标记配送中',
    DELIVERED_WAITING_BUYER_INSPECTION: '标记已送达（待买家验货）',
    BUYER_CONFIRMED_RECEIPT: '买家已确认收货',
  };
  return map[String(status || '').toUpperCase()] || String(status || '').toUpperCase();
}

function getMovingWorkflowSteps(isPlatform) {
  if (!isPlatform) return ['PENDING', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED'];
  return [
    'WAITING_PLATFORM_DELIVERY_QUOTE',
    'DELIVERY_QUOTE_CONFIRMED',
    'BUYER_PAID_WAITING_DRIVER',
    'DRIVER_ASSIGNED',
    'PICKED_UP',
    'IN_TRANSIT',
    'DELIVERED_WAITING_BUYER_INSPECTION',
    'BUYER_CONFIRMED_RECEIPT',
    'COMPLETED',
  ];
}

function getMovingNextActions(service, meta) {
  // Moving, delivery, and storage products are not writable V1 workflows.
  // Their historical records remain visible, but only a future approved,
  // dedicated workflow may re-enable state transitions.
  return [];
}

function renderMovingWorkflowTimeline(currentStatus, isPlatform) {
  const steps = getMovingWorkflowSteps(isPlatform);
  if (isPlatform && currentStatus === 'PICKUP_WAITING_BUYER') steps.splice(steps.indexOf('PICKED_UP'),0,'PICKUP_WAITING_BUYER');
  const normalizedCurrent = String(currentStatus || '').toUpperCase();
  const currentIndex = steps.indexOf(normalizedCurrent);

  return steps
    .map((step, index) => {
      const isCurrent = step === normalizedCurrent;
      const isDone = currentIndex >= 0 && index < currentIndex;
      const styleClass = isCurrent
        ? 'bg-red-100 border-red-300 text-red-700'
        : isDone
        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
        : 'bg-gray-50 border-gray-200 text-gray-500';
      return `<span class="inline-flex items-center px-2 py-1 rounded border text-xs ${styleClass}">${index + 1}. ${escapeHtml(
        formatMovingStatusLabel(step)
      )}</span>`;
    })
    .join('');
}

function setMovingWorkflowMessage(type, message) {
  const box = document.getElementById('movingWorkflowMessage');
  if (!box) return;
  const text = String(message || '').trim();
  if (!text) {
    box.className = 'hidden';
    box.textContent = '';
    return;
  }
  if (type === 'success') {
    box.className = 'mt-3 rounded border border-emerald-300 bg-emerald-50 text-emerald-700 px-3 py-2 text-sm';
  } else if (type === 'error') {
    box.className = 'mt-3 rounded border border-red-300 bg-red-50 text-red-700 px-3 py-2 text-sm';
  } else {
    box.className = 'mt-3 rounded border border-sky-300 bg-sky-50 text-sky-700 px-3 py-2 text-sm';
  }
  box.textContent = text;
}

function setFieldVisible(id, visible) {
  const field = document.getElementById(id);
  if (!field) return;
  if (visible) field.classList.remove('hidden');
  else field.classList.add('hidden');
}

function applyMovingWorkflowFieldVisibility(status) {
  const normalized = String(status || '').toUpperCase();
  const showMoverFields = ['CONFIRMED', 'DELIVERY_QUOTE_CONFIRMED', 'DRIVER_ASSIGNED'].includes(normalized);
  const showQuote = ['CONFIRMED', 'DELIVERY_QUOTE_CONFIRMED'].includes(normalized);
  const showSchedule = normalized === 'CONFIRMED';
  const showEstimate = ['DELIVERY_QUOTE_CONFIRMED', 'DRIVER_ASSIGNED'].includes(normalized);
  const showPickupPhotos = normalized === 'PICKED_UP';
  const showDeliveryPhotos = normalized === 'DELIVERED_WAITING_BUYER_INSPECTION';

  setFieldVisible('movingWorkflowMoverNameRow', showMoverFields);
  setFieldVisible('movingWorkflowMoverPhoneRow', showMoverFields);
  setFieldVisible('movingWorkflowQuoteRow', showQuote);
  setFieldVisible('movingWorkflowMovingDateRow', showSchedule);
  setFieldVisible('movingWorkflowMovingTimeRow', showSchedule);
  setFieldVisible('movingWorkflowEstimatedPickupAtRow', showEstimate);
  setFieldVisible('movingWorkflowEstimatedDeliveryAtRow', showEstimate);
  setFieldVisible('movingWorkflowPickupPhotosRow', showPickupPhotos);
  setFieldVisible('movingWorkflowDeliveryPhotosRow', showDeliveryPhotos);

  const hint = document.getElementById('movingWorkflowHint');
  if (hint) {
    hint.textContent = normalized ? `将执行：${movingStatusActionLabel(normalized)}。` : '请选择服务和动作后提交。';
  }
}

function clearMovingWorkflowInputs() {
  [
    'movingWorkflowReason',
    'movingWorkflowMoverName',
    'movingWorkflowMoverPhone',
    'movingWorkflowMovingDate',
    'movingWorkflowMovingTime',
    'movingWorkflowQuote',
    'movingWorkflowEstimatedPickupAt',
    'movingWorkflowEstimatedDeliveryAt',
    'movingWorkflowPickupPhotos',
    'movingWorkflowDeliveryPhotos',
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  const pickupUpload = document.getElementById('movingWorkflowPickupUploadFiles');
  if (pickupUpload) pickupUpload.value = '';
  MOVING_WORKFLOW_TIME_WHEEL_IDS.forEach((fieldId) => clearTimeWheel(fieldId));
}

function resetMovingWorkflowPanel() {
  state.selectedMovingServiceId = null;
  state.movingWorkflowDefaultQuote = 0;
  clearMovingWorkflowInputs();
  setMovingWorkflowMessage('info', '');
  renderMovingWorkflowPanel();
}

function renderMovingWorkflowPanel(preferredStatus = '') {
  const summary = document.getElementById('movingWorkflowSummary');
  const timeline = document.getElementById('movingWorkflowTimeline');
  const statusSelect = document.getElementById('movingWorkflowTargetStatus');
  const submitBtn = document.getElementById('movingWorkflowSubmitBtn');
  const serviceIdText = document.getElementById('movingWorkflowServiceId');
  const currentStatusText = document.getElementById('movingWorkflowCurrentStatus');
  if (!summary || !timeline || !statusSelect || !submitBtn || !serviceIdText || !currentStatusText) return;

  const selectedId = Number(state.selectedMovingServiceId || 0);
  const service = selectedId ? state.movingServicesById.get(selectedId) : null;

  if (!service) {
    summary.innerHTML = '<p class="text-gray-500 text-sm">请先在下方列表点击“进入流程”。</p>';
    timeline.innerHTML = '<p class="text-xs text-gray-400">未选择服务</p>';
    statusSelect.innerHTML = '<option value="">请选择服务后可操作</option>';
    statusSelect.disabled = true;
    submitBtn.disabled = true;
    serviceIdText.textContent = '-';
    currentStatusText.textContent = '-';
    applyMovingWorkflowFieldVisibility('');
    return;
  }

  const meta = parseJsonNotes(service.notes);
  const quoteInfo = service.quoteDetails ?? meta?.quoteInfo ?? null;
  const isPlatform = isPlatformMovingServiceRecord(service, meta);
  const actions = getMovingNextActions(service, meta);
  const currentStatus = String(service.status || '').toUpperCase();
  const orderDisplay=movingOrderDisplay(service,quoteInfo);
  const workflowReadOnlyNotice = service.recordState === 'CANONICAL' && service.tradeId
    ? '<p class="md:col-span-2 text-sm">运费由报价单指定的付款方承担。配送员按后台排定的时间取送；取件时将现场验货照片发给买家。</p>'
    : '<p class="md:col-span-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">历史服务记录可在此查看。</p>';

  summary.innerHTML = `
    <div class="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
      <div>
        <p class="font-semibold">服务 #${service.id} · ${escapeHtml(service.user?.nickname || '未知用户')}</p>
        <p class="text-gray-700 mt-1">${escapeHtml(service.fromAddress || '-')} → ${escapeHtml(service.toAddress || '-')}</p>
      </div>
      <div>
        <p class="text-gray-700">联系人：${escapeHtml(service.contactName || '-')} · ${escapeHtml(maskPhone(service.contactPhone || '-'))}</p>
        <p class="text-gray-500 mt-1">配送费：${formatMoney(meta?.deliveryFee || service.estimatedCost || 0)}</p>
        <p class="text-gray-500 mt-1">付款责任：${deliveryPayerResponsibilityText(service.deliveryFeePayer ?? meta?.deliveryFeePayer)}</p>
        <p class="text-gray-500 mt-1">买家优惠前合计：${formatOptionalMoney(service.buyerPayableTotal ?? meta?.buyerPayableTotal)}</p>
        ${movingPaymentHistory(service)}
        ${orderDisplay.detail?'<p>'+escapeHtml(orderDisplay.detail)+'</p>':''}
        <div data-moving-refunds="${Number(service.id)}">${freightCancellationHistory(quoteInfo,service.freightRefunds)}</div>
        ${service.failedDropoffContactNote?'<p>原单联系结果 · '+escapeHtml(service.failedDropoffContactNote)+'</p>':''}
        <p class="text-gray-500 mt-1">卖家商品应收：${formatOptionalMoney(service.sellerSettlementAmount ?? meta?.sellerSettlementAmount)}</p>
        ${quoteInfo ? `<p class="text-gray-500 mt-1">路线：${escapeHtml(formatRouteQuoteSummary(quoteInfo))}</p>` : ''}
        ${quoteInfo ? `<p class="text-gray-500 mt-1">费用拆分：${escapeHtml(formatRouteQuoteBreakdown(quoteInfo))}</p>` : ''}
        ${quoteInfo ? `<p class="text-gray-500 mt-1">距离/时长：${escapeHtml(formatRouteDistanceKm(quoteInfo.distanceKm))} · ${escapeHtml(formatRouteDurationMinutes(quoteInfo.durationMinutes))}</p>` : ''}
      </div>
      ${workflowReadOnlyNotice}
    </div>
  `;
  if(orderDisplay.status===formatMovingStatusLabel(currentStatus))timeline.innerHTML = renderMovingWorkflowTimeline(currentStatus, isPlatform);
  else timeline.textContent=orderDisplay.status;
  serviceIdText.textContent = String(service.id);
  currentStatusText.textContent = orderDisplay.status;

  if (!actions.length) {
    statusSelect.innerHTML = '<option value="">当前状态无需后台推进</option>';
    statusSelect.disabled = true;
    submitBtn.disabled = true;
    applyMovingWorkflowFieldVisibility('');
    const hint = document.getElementById('movingWorkflowHint');
    if (hint) hint.textContent = '当前 V1 中服务记录只读；不能通过后台修改状态。';
    return;
  }

  statusSelect.innerHTML = actions.map((next) => `<option value="${next}">${movingStatusActionLabel(next)}</option>`).join('');
  statusSelect.disabled = false;
  submitBtn.disabled = false;

  const normalizedPreferred = String(preferredStatus || '').toUpperCase();
  statusSelect.value = actions.includes(normalizedPreferred) ? normalizedPreferred : actions[0];

  const quoteInput = document.getElementById('movingWorkflowQuote');
  if (quoteInput && !quoteInput.value && Number(state.movingWorkflowDefaultQuote || 0) > 0) {
    quoteInput.value = String(state.movingWorkflowDefaultQuote);
  }

  setTimeWheelValue('movingWorkflowEstimatedPickupAt', quoteInfo?.estimatedPickupAt || '');
  setTimeWheelValue('movingWorkflowEstimatedDeliveryAt', quoteInfo?.estimatedDeliveryAt || '');
  if (!quoteInfo?.estimatedPickupAt) {
    seedTimeWheelDate('movingWorkflowEstimatedPickupAt', service.movingDate);
  }
  if (!quoteInfo?.estimatedDeliveryAt) {
    seedTimeWheelDate('movingWorkflowEstimatedDeliveryAt', service.movingDate);
  }

  applyMovingWorkflowFieldVisibility(statusSelect.value);
}

function handleMovingWorkflowStatusChange() {
  applyMovingWorkflowFieldVisibility(getInputValue('movingWorkflowTargetStatus'));
}

function openMovingWorkflow(serviceId, preferredStatus = '', defaultQuote = 0) {
  const id = Number(serviceId);
  if (!id || !state.movingServicesById.has(id)) {
    setMovingWorkflowMessage('error', '当前页未找到该服务，请先刷新列表。');
    return;
  }
  state.selectedMovingServiceId = id;
  state.movingWorkflowDefaultQuote = Number(defaultQuote || 0);
  clearMovingWorkflowInputs();
  const service = state.movingServicesById.get(id);
  renderMovingWorkflowPanel(preferredStatus);
  setMovingWorkflowMessage('info', `已打开服务 #${id} 的只读记录。`);
  document.getElementById('movingWorkflowPanel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

let dailyRoutePreview=null,routeQueryId=0,dispatchSubscription;
let deliverySession=null;
function deliveryOperationId(){
  if(globalThis.crypto?.randomUUID)return crypto.randomUUID();
  if(!globalThis.crypto?.getRandomValues)throw Error('浏览器无法生成安全操作编号，请用新版浏览器重新打开后台。');
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=(bytes[6]&15)|64;
  bytes[8]=(bytes[8]&63)|128;
  return Array.from(bytes,(n,i)=>([4,6,8,10].includes(i)?'-':'')+n.toString(16).padStart(2,'0')).join('');
}
function currentDeliverySession(){
  if(!deliverySession?.current()){
    const token=authToken,generation=adminResponseGeneration,adminId=adminUser?.id;
    const retries=new Map();
    const session={
      current:()=>deliverySession===session && generation===adminResponseGeneration && token===authToken && adminId===adminUser?.id,
      pending:new Set(), refundViews:new WeakMap(),
      operationId(key){
        if(!retries.has(key))retries.set(key,deliveryOperationId());
        return retries.get(key);
      },
      acknowledge(key){retries.delete(key);}
    };
    deliverySession=session;
  }
  return deliverySession;
}

// Never put notes or references in storage, logs or element attributes.
// Without SubtleCrypto compare the exact payload in this session's private map.
async function sendDeliveryOperation(session,scope,url,body,confirmed){
  if(!session.current() || session.pending.has(scope))return;
  session.pending.add(scope);
  try{
    let key=JSON.stringify([url,body]);
    if(globalThis.crypto?.subtle && typeof TextEncoder!=='undefined'){
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));
      key=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
    }
    if(!session.current())return;
    const operationId=session.operationId(key);
    const result=await apiRequest(url,{method:'POST',body:JSON.stringify({...body,operationId})});
    if(!session.current())return;
    if(!confirmed(result))throw Error('暂未确认保存结果，请核对原记录或重试原内容。');
    session.acknowledge(key);
    return result;
  }finally{
    session.pending.delete(scope);
  }
}
function watchDispatchChanges(section){
  dispatchSubscription?.abort();dispatchSubscription=null;
  const routeSection=document.getElementById('dailyRoutePanel')?.closest('.section')?.id;
  if(!authToken || (section!=='serviceOperations' && section+'Section'!==routeSection))return;
  const controller=new AbortController(),token=authToken;
  dispatchSubscription=controller;
  (async()=>{
    let cursor='',needsRefresh=true,lastRefundCheck=0;
    while(!controller.signal.aborted && authToken===token){
      try{
        const response=await fetch(API_BASE_URL+'/delivery/platform/admin/dispatch-updates?cursor='+encodeURIComponent(cursor),
          {headers:{Authorization:'Bearer '+token},credentials:'omit',cache:'no-store',signal:controller.signal});
        if(response.status===401 || response.status===403)return;
        if(!response.ok)throw Error('刷新失败');
        const {version}=await response.json();
        if(controller.signal.aborted || authToken!==token || state.currentSection!==section)return;
        if((cursor && cursor!==version)||needsRefresh){
          if(section==='serviceOperations')await window.ServiceOperationsAdmin?.refreshDispatch?.();
          else {
            const selected=!!dailyRoutePreview;
            await loadMovingServices(state.currentPage.moving||1,true);
            lastRefundCheck=Date.now();
            if(selected && state.currentSection===section)await previewDailyRoute();
          }
        }else if(section!=='serviceOperations' && Date.now()-lastRefundCheck>=10000){
          lastRefundCheck=Date.now();
          await refreshVisibleFreightRefunds(controller.signal);
        }
        cursor=version;needsRefresh=false;
      }catch(e){if(controller.signal.aborted)return;needsRefresh=true;await new Promise(resolve=>setTimeout(resolve,2500));}
    }
  })();
}
function clearDailyRoute() {
  dailyRoutePreview=null;routeQueryId++;
  document.getElementById('deliveryRouteResult')?.replaceChildren();
  const save=document.getElementById('saveDeliveryDayRoute');if(save)save.disabled=true;
}
async function loadDispatchHub(){
  const token=authToken, field=document.getElementById('dispatchHubAddress');
  if(!token || !field || field.closest('form').contains(document.activeElement))return;
  try{const {hub}=await apiRequest('/delivery/platform/admin/warehouse-hub');
    if(authToken!==token || field.closest('form').contains(document.activeElement))return;
    field.value=hub?.address??'';
    document.getElementById('dispatchHubLat').value=hub?.lat??'';
    document.getElementById('dispatchHubLon').value=hub?.lon??'';
    document.getElementById('dispatchHubStatus').textContent=hub?'':'请填写仓库出入口，供每日路线起点和跨日中转使用。';
  }catch(e){document.getElementById('dispatchHubStatus').textContent=e.message;}
}
document.getElementById('dispatchHubAddress')?.closest('details').addEventListener('toggle',e=>{if(e.target.open)loadDispatchHub();});
async function saveDispatchHub(e){
  e.preventDefault();
  const val=id=>document.getElementById(id).value;
  try{await apiRequest('/delivery/platform/admin/warehouse-hub',{method:'PUT',body:JSON.stringify({address:val('dispatchHubAddress'),lat:Number(val('dispatchHubLat')),lon:Number(val('dispatchHubLon'))})});
    document.getElementById('dispatchHubStatus').textContent='仓库位置已保存';clearDailyRoute();
  }catch(err){document.getElementById('dispatchHubStatus').textContent=err.message;}
}
function dispatchStopLabel(kind){return ({WAREHOUSE_IN:'中转入仓',WAREHOUSE_OUT:'中转出仓',PICKUP:'取件',DROPOFF:'送达'})[kind]??'站点';}
function dailyRouteSelection() {
  const day=document.getElementById('deliveryRouteDay').value;
  return {day,driverId:Number(document.getElementById('deliveryRouteDriver').value || 0),handling:Number(document.getElementById('deliveryRouteHandling').value)};
}
function drawAssignedRoute(container,stops){
  const lines=stops.map(s=>s.road||[]).filter(l=>l.length>1);
  if(!lines.length)return;
  const valid=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
  const points=lines.flat().filter(valid).concat(stops.filter(s=>s.point).map(s=>[s.point.lon,s.point.lat]).filter(valid));
  if(!points.length)return;
  const canvas=document.createElement('canvas');canvas.width=640;canvas.height=230;
  canvas.style.maxWidth='100%';canvas.setAttribute('aria-label','已派发行车轨迹，站点顺序见清单');
  const ctx=canvas.getContext('2d');if(!ctx)return;
  let left=Infinity,right=-Infinity,top=-Infinity,bottom=Infinity;
  for(const [x,y] of points){left=Math.min(left,x);right=Math.max(right,x);bottom=Math.min(bottom,y);top=Math.max(top,y);}
  const xFactor=Math.cos((top+bottom)*Math.PI/360),scale=Math.min(600/Math.max(.0001,(right-left)*xFactor),195/Math.max(.0001,top-bottom));
  const xy=([x,y])=>[320+(x-(right+left)/2)*xFactor*scale,115+((top+bottom)/2-y)*scale];
  ctx.strokeStyle='#165ca4';ctx.lineWidth=3;
  for(const line of lines){ctx.beginPath();line.filter(valid).forEach((p,i)=>i?ctx.lineTo(...xy(p)):ctx.moveTo(...xy(p)));ctx.stroke();}
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='13px sans-serif';
  stops.forEach((s,i)=>{if(!s.point)return;const [x,y]=xy([s.point.lon,s.point.lat]);ctx.fillStyle='#165ca4';ctx.beginPath();ctx.arc(x,y,10,0,Math.PI*2);ctx.fill();ctx.fillStyle='white';ctx.fillText(String(i+1),x,y);});
  container.prepend(canvas);
}
async function previewDailyRoute(replan=false) {
  clearDailyRoute();
  const queryId=++routeQueryId;
  const selection=dailyRouteSelection(), target=document.getElementById('deliveryRouteResult'), token=authToken, session=currentDeliverySession();
  if(!selection.day){target.textContent='请先选择日期。';return;}
  try {
    const plan=await apiRequest('/delivery/platform/admin/day-route?'+new URLSearchParams({...selection,...(replan?{mode:'preview'}:{})}));
    if(queryId!==routeQueryId || !session.current() || JSON.stringify(selection)!==JSON.stringify(dailyRouteSelection()))return;
    dailyRoutePreview={...selection,revision:plan.previewKey,version:plan.savedVersion};
    const originNote=plan.awaitingDispatch?'司机已提交新的出发位置，请重新规划并保存。':plan.origin?'司机实际出发 · '+escapeHtml(formatDateTime(plan.origin.departedAt,'Australia/Adelaide'))+'（阿德莱德时间）':plan.warehouseOrigin?'计划从仓库出发 · '+escapeHtml(plan.warehouseOrigin.address)+'，里程包含仓库到第一站。':'尚未设置仓库起点，里程仅含站点之间。';
    target.innerHTML='<p>'+originNote+'</p><p>'+plan.stops.length+' 个站点，计划 '+Number(plan.km)+' km · '+
      (plan.provider==='OSRM'?'行车距离':'距离粗估，需核对行车路线')+(plan.optimization==='HEURISTIC'?' · 已按时段和里程优化':plan.fixedOrder?' · 已派发的固定顺序':plan.optimization==='EXACT' && plan.provider==='OSRM'?' · 按可行时段最短里程':plan.provider==='OSRM'?' · 按取送时段和道路里程规划':'')+(plan.saved?(selection.driverId?(plan.awaitingDispatch?' · 上一版派车':plan.announced?' · 已派发路线，与司机端一致':' · 已预排，前一天 17:00 发送'):' · 已保存待派车'):' · 待保存')+(plan.stale?' · 订单已变化，请核对剩余站点':'')+'</p><ol>'+
      plan.stops.map((s,i)=>'<li>'+(i+1)+'. '+escapeHtml(s.arrival)+' · #'+escapeHtml(s.operationId??String(s.serviceId))+' '+dispatchStopLabel(s.kind)+' · '+escapeHtml(s.address)+' · '+(s.legKm==null?'首段待定位':Number(s.legKm)+' km')+'</li>').join('')+'</ol>'+
      (plan.estimates?.length?'<p>拼单试算 · 出车费均摊，站间里程按各单原里程分配，楼梯和打包费按单保留。最终运费由管理员确认。</p>'+
        plan.estimates.map(e=>'<p>#'+Number(e.serviceId)+' · '+Number(e.orders)+' 单拼车 · 分摊 '+Number(e.sharedKm)+' km · 原估 '+formatMoney(e.soloCents/100)+' · 拼单参考 '+formatMoney(e.suggestedCents/100)+'</p>').join(''):'')+
      (plan.pendingEstimateIds||[]).map(id=>'<p>#'+Number(id)+' · 跨日取送，运费待管理员核价</p>').join('')+
      plan.waiting.map(s=>'<p>#'+Number(s.serviceId)+' · '+escapeHtml(s.reason)+'</p>').join('')+
      (plan.connectivityEvents||[]).map(e=>{
        const when=escapeHtml(formatDateTime(e.occurredAt,'Australia/Adelaide'));
        const located=e.locatedAt && e.lat!=null && e.lon!=null;
        const recent=located && Date.parse(e.occurredAt)-Date.parse(e.locatedAt)<=25000;
        const coords=located?Number(e.lat).toFixed(5)+', '+Number(e.lon).toFixed(5):'';
        const where=recent?'断网位置 '+coords:located?'断网时位置未确认，最后定位 '+coords+' · '+escapeHtml(formatDateTime(e.locatedAt,'Australia/Adelaide')):'断网时位置未确认，无有效定位';
        const version=plan.savedVersion===e.routeVersion?'当前派车':'原派车 '+escapeHtml(formatDateTime(e.routeVersion,'Australia/Adelaide'));
        return '<p>司机断网 · '+version+' · '+when+'（阿德莱德时间） · '+where+' · 已补传</p>';
      }).join('')+(plan.dispatchHistory||[]).map(h=>'<details><summary>原派车路线 · '+escapeHtml(formatDateTime(h.changedAt,'Australia/Adelaide'))+' · '+escapeHtml(h.changeReason)+'</summary><ol>'+(h.snapshot||[]).map(s=>'<li>#'+Number(s.serviceId)+' '+dispatchStopLabel(s.kind)+'</li>').join('')+'</ol></details>').join('')+
      (plan.deviationEvents||[]).map(e=>'<p>'+((e.routeVersion===plan.savedVersion&&plan.saved)?'本版路线提醒':'历史路线提醒')+' · #'+Number(e.serviceId)+' · '+(e.reason==='WRONG_STOP'?'提前到达后续站点':'偏离已派发行车路线')+' · '+escapeHtml(formatDateTime(e.at,'Australia/Adelaide'))+'（阿德莱德时间）</p>').join('');
    if(plan.dispatchReviews?.length){
      const panel=document.createElement('fieldset'),legend=document.createElement('legend');
      legend.textContent='配送安排 · 待调度处理';panel.append(legend);
      for(const review of plan.dispatchReviews){
        const line=document.createElement('p'),button=document.createElement('button');
        button.type='button';button.textContent=review.label;
        button.onclick=async()=>{try{
          if(review.kind==='OPERATION'){await openStorageWork(review.id);return;}
          if(review.kind==='BOOKING'){
            await showSection('serviceResources');
            if(authToken===token)await window.ServiceResourcesAdmin.selectBooking(review.id);
            return;
          }
          const result=await apiRequest('/admin/offline-services/moving?serviceId='+encodeURIComponent(review.id));
          if(authToken!==token || queryId!==routeQueryId)return;
          const service=result.services?.[0];
          if(!service){showError('这笔配送单已更新，请刷新待调度列表。');return;}
          const list=document.getElementById('movingServicesList');
          const cardId='moving-service-card-'+service.id,card=document.getElementById(cardId);
          if(!state.movingServicesById.size)list.replaceChildren();
          state.movingServicesById.set(service.id,service);
          const html=renderMovingServiceCard(service);
          if(card)card.outerHTML=html;else list.insertAdjacentHTML('afterbegin',html);
          document.getElementById(cardId)?.scrollIntoView({behavior:'smooth',block:'center'});
        }catch(error){showError(error.message);}};
        line.append(button,document.createTextNode(' '+review.reason));panel.append(line);
      }
      target.append(panel);
    }
    if(plan.availabilityReviews?.length){
      const reviews=document.createElement('details'),heading=document.createElement('summary');
      const problems=plan.availabilityReviews.filter(check=>check.result==='TIME_CHANGED').length;
      heading.textContent='买家收货时间复查'+(problems?' · '+problems+' 项时间有变':'');reviews.append(heading);
      for(const check of plan.availabilityReviews){
        const line=document.createElement('p');
        line.textContent=check.hours+' 小时复查 · '+check.sourceId+' · '+(check.result==='MATCH'?'收货时段吻合':check.result==='TIME_CHANGED'?'时间有变，请重新排车':'待检查')+
          (check.checkedAt?' · '+formatDateTime(check.checkedAt,'Australia/Adelaide'):'');reviews.append(line);
      }
      target.append(reviews);
    }
    if(!plan.saved && !selection.driverId){
      const drop=new Set(plan.stops.filter(s=>s.kind==='DROPOFF').map(s=>s.serviceId));
      const quotes=plan.marketOffers ?? plan.stops.filter(s=>s.kind==='PICKUP' && drop.has(s.serviceId) && (plan.quotableIds||[]).includes(s.serviceId));
      const eligible=quotes.concat(plan.warehouseOffers||[]);
      if(eligible.length){
        const panel=document.createElement('fieldset'), legend=document.createElement('legend'), checks=[];
        legend.textContent='将选中的订单合为同一趟，确认买家报价';panel.append(legend);
        for(const s of eligible){
          const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.value=String(s.serviceId);
          label.append(check,document.createTextNode((s.serviceId<0?' 仓库 W'+(-s.serviceId)+' · '+s.label:' 直售 #'+s.serviceId)+(s.waitForPool || plan.waitingForPoolIds?.includes(s.serviceId)?'（愿意等拼单）':'')));panel.append(label);checks.push(check);
        }
        const amount=document.createElement('p'),button=document.createElement('button');
        const chosen=()=>checks.filter(c=>c.checked).map(c=>Number(c.value));
        const preview=()=>{const selection=chosen(),n=selection.length,price=plan.tripPriceTable?.[n-1];
          const singleWarehouse=n===1 && selection[0]<0;
          button.disabled=!price || singleWarehouse;
          amount.textContent=singleWarehouse?'仓库单已有单独报价，请再选一单合并配送。':price?'本趟 '+n+' 单，每单出车费 '+formatMoney(price.shareCents/100)+'，整趟 '+formatMoney(price.totalCents/100)+'。里程及附加费按各单报价另计。':'请选择同趟 1 至 12 个订单。';};
        for(const check of checks)check.onchange=preview;
        button.type='button';button.textContent='确认这一趟的报价';preview();
        button.onclick=async()=>{const serviceIds=chosen();button.disabled=true;
          try{await apiRequest('/delivery/platform/admin/confirm-trip',{method:'POST',body:JSON.stringify({day:selection.day,serviceIds,handling:Math.max(1,selection.handling)})});await previewDailyRoute();}
          catch(error){amount.textContent=error.message;button.disabled=false;}};
        panel.append(amount,button);target.append(panel);
      }
    }
    for(const incident of plan.incidents||[]){
      const entry=document.createElement('p'), observation=incident.payload||{};
      const position=observation.position;
      entry.textContent='司机 #'+incident.driverId+' · 路线记录待核对 · '+incident.reason+' · '+formatDateTime(observation.occurredAt,'Australia/Adelaide')+
        (observation.serviceId?' · 配送单 #'+observation.serviceId:'')+(position?' · '+position.lat+', '+position.lon:'')+(incident.resolution?' · 已结案 '+incident.resolution:'');
      if(!incident.resolvedAt){
        const close=document.createElement('button'); close.type='button';close.textContent='记录核对结果';
        close.onclick=async()=>{const resolution=window.prompt('填写调度核对结果')?.trim();if(!resolution)return;
          try{await apiRequest('/delivery/platform/admin/day-route/incidents/'+incident.driverId+'/'+incident.eventId,{method:'PATCH',body:JSON.stringify({resolution})});await previewDailyRoute();}
          catch(error){window.alert(error.message);}};
        entry.append(' ',close);
      }
      target.append(entry);
    }
    if(plan.saved)drawAssignedRoute(target,plan.stops);
    const saveButton=document.getElementById('saveDeliveryDayRoute');
    const tooEarly=selection.driverId>0 && !plan.savedVersion && plan.dispatchDay && selection.day!==plan.dispatchDay;
    saveButton.textContent=selection.driverId===0?'保存待派车计划':plan.announced?'确认并发送更新路线':'保存司机次日路线';
    if(tooEarly){const notice=document.createElement('p');notice.textContent='首次派发须在配送前一天由管理员确认。';target.append(notice);}
    saveButton.disabled=!!tooEarly||!!plan.committedMissing?.length||!!plan.saved||!plan.stops.length||((plan.origin||plan.warehouseOrigin||plan.stops.length>1) && plan.provider!=='OSRM');
  }catch(e){if(session.current() && queryId===routeQueryId)target.textContent=e.message;}
}
async function commitDailyRoute() {
  const preview=dailyRoutePreview,button=document.getElementById('saveDeliveryDayRoute');
  if(!authToken || !preview || !button || button.disabled)return;
  const session=currentDeliverySession(),scope='route/'+preview.day+'/'+preview.driverId;
  const current=()=>session.current() && dailyRoutePreview===preview &&
    Object.entries(dailyRouteSelection()).every(([field,value])=>preview[field]===value);
  if(!current() || session.pending.has(scope))return;
  const replacing=Number(preview.driverId)>0 && preview.version;
  const reason=replacing ? window.prompt('请填写本次改线的原因，例如道路封闭')?.trim() : undefined;
  if((replacing&&!reason) || !current())return;
  session.pending.add(scope);
  button.disabled=true;
  try{
    await apiRequest('/delivery/platform/admin/day-route',{method:'POST',body:JSON.stringify({...preview,reason})});
    if(current())await previewDailyRoute();
  }catch(e){
    if(current()){clearDailyRoute();document.getElementById('deliveryRouteResult').textContent=e.message;}
  }finally{
    session.pending.delete(scope);
  }
}
function submitMovingWorkflow() {
  setMovingWorkflowMessage('info', '当前 V1 中搬运/配送记录为只读，不能提交状态修改。');
}

// Retain only unacknowledged requests in this admin session, including across list refreshes.
const handoverRequests = new Map();
async function submitCanonicalDelivery(id, action, button) {
  if (!authToken || button.disabled || button.isConnected===false) return;
  const service = state.movingServicesById.get(id);
  if (!service || service.recordState !== 'CANONICAL' || (!state.featureFlags.platformDeliveryEnabled && action!=='close-failed-dropoff')) return;
  const input = document.getElementById('delivery-value-' + id);
  const value = input?.value.trim() || '';
  const session=currentDeliverySession(),key=id+'/'+action;
  let body, handoverFields,postponeFields;
  if (action === 'confirm-quote') {
    if (!/^\d+(\.\d{1,2})?$/.test(value)) { input?.reportValidity(); return; }
    body = { deliveryFeeCents: Math.round(Number(value) * 100) };
  } else if (action === 'assign-driver') {
    if (!/^\d+$/.test(value) || Number(value) < 1) { input?.reportValidity(); return; }
    body = { driverId: Number(value), assignmentVersion: button.dataset?.assignmentVersion || '' };
  } else if (action === 'postpone') {
    if(session.pending.has(key))return;
    const field=key=>document.getElementById('postpone-'+key+'-'+id);
    const fields=['day','start','end','note'].map(field);
    if(fields.some(el=>!el.reportValidity())) return;
    const [day,start,end,note]=fields.map(el=>el.value.trim());
    if(Boolean(start)!==Boolean(end)){
      document.getElementById('delivery-result-'+id).textContent='要指定时段，请同时填写开始和结束时间。';return;
    }
    postponeFields=fields;
    body={...(start?{windows:[{day,start,end}]}:{day}),note};
  } else if (action === 'check-handover-funds') {
    const form=button.closest('details');
    const fields=[...form.querySelectorAll('textarea')];
    if(fields.some(el=>!el.reportValidity()||el.value.trim().length<2))return;
    const [goods,freight]=fields.map(el=>el.value.trim());
    handoverFields=fields;
    body={goods,freight,photoId:form.dataset.photo,previous:form.dataset.previous||null};
  } else if (action === 'review-handover') {
    const reviewVersion=button.dataset?.reviewVersion;
    if(!reviewVersion?.trim() || reviewVersion!==service.handoverReviewVersion){
      const target=document.getElementById('handover-result-'+id);
      const warning='交付核查记录已更新或缺少版本，请刷新原单并重新核对。';
      if(target)target.textContent=warning;
      else showError(warning);
      return;
    }
    const outcome=document.getElementById('handover-outcome-'+id),note=document.getElementById('handover-note-'+id);
    if(!outcome.reportValidity() || !note.reportValidity() || !note.value.trim())return;
    handoverFields=[outcome,note];
    body={outcome:outcome.value,note:note.value.trim(),reviewVersion};
  } else if (action === 'close-failed-dropoff') {
    const note=document.getElementById('dropoff-contact-'+id);
    if(!note.reportValidity() || !note.value.trim())return;
    body={note:note.value.trim()};
  } else if (action === 'resolve-dispute') {
    if (value.length < 5 || !window.confirm(service.deliveryProof?.review?.outcome==='NOT_DELIVERED'?'已核对商品款和运费，确认按原付款退回剩余实付金额？':'确认拒收并将买家实付金额原路退回？')) return;
    body = { resolution: 'REFUND', resolutionNote: value };
  } else return;
  const token=authToken, generation=adminResponseGeneration;
  let request, saved=false;
  if(handoverFields){
    const signature=JSON.stringify([service.deliveryProof?.photoId,body]);
    request=handoverRequests.get(key);
    if(request?.inFlight)return;
    if(request?.signature!==signature){
      request={signature,operationId:crypto.randomUUID()};
      handoverRequests.set(key,request);
    }
    request.inFlight=true;
    body.operationId=request.operationId;
    handoverFields.forEach(field=>field.disabled=true);
  }
  button.disabled = true;
  postponeFields?.forEach(field=>field.disabled=true);
  const message = action==='check-handover-funds'?button.nextElementSibling:document.getElementById((action==='review-handover'?'handover-result-':'delivery-result-') + id);
  if((request || postponeFields) && message)message.textContent='正在保存…';
  try {
    const url='/delivery/platform/' + id + '/admin/' + action;
    if(postponeFields){
      const previousPreview=routeQueryId;
      const earliest=body.day??body.windows[0].day;
      const result=await sendDeliveryOperation(session,key,url,body,
        r=>typeof r?.day==='string' && /^\d{4}-\d{2}-\d{2}$/.test(r.day) && r.day>=earliest);
      if(!result || !session.current())return;
      if(message)message.textContent='已顺延至 '+result.day+'。如列表未更新，请刷新原单。';
      if(routeQueryId===previousPreview)clearDailyRoute();
      if(state.movingServicesById.get(id)===service)await loadMovingServices(state.currentPage.moving||1,true);
      return;
    }
    const result=await apiRequest(url, { method:'POST', body:JSON.stringify(body) });
    if(authToken!==token || generation!==adminResponseGeneration)return;
    if(request){
      if(action==='review-handover'?result?.review?.outcome!==body.outcome:result?.saved!==true)
        throw new Error('暂未确认保存结果，请核对原记录或重试原内容。');
      saved=true;
      handoverRequests.delete(key);
      if(message)message.textContent='已保存。如列表未更新，请刷新原单，无需重复提交。';
      if(state.movingServicesById.get(id)===service)await loadMovingServices(state.currentPage.moving||1);
      return;
    }
    if(action==='close-failed-dropoff'){
      const current=state.movingServicesById.get(id);
      if(current?.quoteDetails?.failedHandover){
        current.quoteDetails.failedHandover.closure={at:result.at,adminId:result.adminId};
        current.failedDropoffContactNote=result.note;
        const card=document.getElementById('moving-service-card-'+id);
        if(card)card.outerHTML=renderMovingServiceCard(current);
        if(state.selectedMovingServiceId===id)renderMovingWorkflowPanel();
      }
      if(dailyRoutePreview)await previewDailyRoute();
    }else await loadMovingServices();
  } catch (error) {
    if(!session.current() || saved)return;
    const text=error.message || '处理结果待核对，请刷新订单';
    if(action==='assign-driver' && error.status===409){
      await loadMovingServices();
      if(authToken!==token)return;
      const latest=document.getElementById('delivery-result-'+id);
      if(latest)latest.textContent=text;
      else setMovingWorkflowMessage('info',text);
    }else if(message)message.textContent=text;
  }
  finally {
    if(request)request.inFlight=false;
    if(!saved && session.current()){
      button.disabled=false;
      handoverFields?.forEach(field=>field.disabled=false);
      postponeFields?.forEach(field=>field.disabled=false);
    }
  }
}

const deliveryRefundProblems = new Map([
  ['STRIPE_REFUND_FAILED','渠道退款失败'],
  ['STRIPE_REFUND_CANCELED','渠道退款已取消'],
  ['STRIPE_REFUND_REQUIRES_ACTION','原退款仍需渠道处理'],
  ['REFUND_NEEDS_RECONCILIATION','原退款结果未确认'],
  ['STRIPE_REFUND_RETURNED_AFTER_SUCCESS','渠道报告原退款退回']
]);
function refundDetailMatches(detail, refundId, serviceId, before) {
  if(detail?.refundId!==refundId || typeof detail.needsReview!=='boolean' || !Array.isArray(detail.history) ||
      !Number.isSafeInteger(detail.amountCents) || detail.amountCents<0) return false;
  if(before && ['paymentReference','amountCents','currency','originalPaidCents','serviceId','orderId','freightOnly']
    .some(k=>before[k]!==detail[k]))return false;
  const service=state.movingServicesById.get(serviceId);
  if(detail.serviceId!==undefined && detail.serviceId!==serviceId)return false;
  if(detail.freightOnly!==undefined && (typeof detail.freightOnly!=='boolean'||!/^AUD$/i.test(detail.currency)||
    (detail.freightOnly && !detail.amountCents)))return false;
  if(detail.orderId!=null && (!Number.isSafeInteger(detail.orderId) || detail.orderId<=0 ||
    (service?.orderId!=null && Number(service.orderId)!==detail.orderId)))return false;
  if(detail.originalPaidCents!=null && (!Number.isSafeInteger(detail.originalPaidCents) || detail.amountCents>detail.originalPaidCents))return false;
  const quote=service?.quoteDetails;
  const entry=[...(quote?.freightAdjustments||[]),...(quote?.freightCancellations||[])].find(r=>r.refundId===refundId);
  if(entry && (detail.freightOnly===false || (entry.refundCents!=null && entry.refundCents!==detail.amountCents)))return false;
  return true;
}
async function openRefundReview(serviceId,refundId) {
  const target=document.getElementById('refund-review-'+serviceId+'-'+refundId);
  if(!target || !authToken)return;
  const session=currentDeliverySession(),scope='refund/'+serviceId+'/'+refundId;
  if(session.pending.has(scope))return;
  const view={};
  session.refundViews.set(target,view);
  const current=()=>session.current() && target.isConnected && session.refundViews.get(target)===view;
  const url='/delivery/platform/'+serviceId+'/admin/refund-review';
  let renderVersion=0;
  function draw(detail) {
    if(!current())return;
    const version=++renderVersion;
    target.replaceChildren();
    const line=text=>{const p=document.createElement('p');p.textContent=text;target.append(p);};
    const freightOnly=detail.freightOnly===true || Number.isSafeInteger(detail.retainedFreightCents);
    const identity='配送单 #'+serviceId+(detail.orderId?' · 订单 #'+detail.orderId:'');
    line(identity+(freightOnly?' · 仅退运费，商品款保持不变':''));
    line('原付款 '+(detail.paymentReference||'待核对'));
    if (Number.isSafeInteger(detail.originalPaidCents)) line('原付款实付 '+formatMoney(detail.originalPaidCents/100)+' '+detail.currency);
    if (Number.isSafeInteger(detail.retainedFreightCents)) line('扣留运费 '+formatMoney(detail.retainedFreightCents/100));
    const completed=detail.status==='COMPLETED' && !detail.needsReview;
    line((completed?'已退金额 ':'本次申请退款 ')+formatMoney(detail.amountCents/100));
    line('退款回执 '+(detail.reference||'尚未收到编号'));
    line(detail.needsReview?'退款异常待处理 · '+(deliveryRefundProblems.get(detail.exception)||'人工核对'):completed?'退款已完成':'退款处理中');
    if(freightOnly && detail.needsReview){
      line('请先核对原付款、运费明细和全部退款。结果未知、仍在处理或已退款时，不要重复退款。');
      line('仅在确认自动退款未成功、没有其他在途退款且人工审核通过后，由授权人员在原渠道退回应退运费。这里仅核对回执并记账。');
    }
    for(const h of detail.history)line(formatDate(h.createdAt)+' · 管理员 #'+h.actorId+' · '+({REFUND_REVIEW_NOTE:'跟进',REFUND_REVIEW_CHECK:'渠道核对',REFUND_REVIEW_CLOSE:'结案'}[h.action]||h.action)+' · '+h.reason+(h.metadata?.originalReference?' · 原回执 '+h.metadata.originalReference:'')+(h.metadata?.checkedReference && h.metadata.checkedReference!==h.metadata.originalReference?' · 核对回执 '+h.metadata.checkedReference:'')+(h.metadata?.channelStatus?' · '+h.metadata.channelStatus:''));
    if(!detail.needsReview)return;
    function field(caption,value){const label=document.createElement('label'),input=document.createElement('input');label.textContent=caption;input.value=value||'';label.append(input);target.append(label);return input;}
    const lastCheck=detail.history.find(h=>h.action==='REFUND_REVIEW_CHECK')?.metadata;
    const verified=freightOnly && lastCheck?.channelStatus==='succeeded' && lastCheck.amountCents===detail.amountCents &&
      lastCheck.currency===detail.currency && lastCheck.checkedReference;
    const ref=field('原路退款回执编号',verified||detail.reference),note=field('核对结果或跟进说明',''),status=document.createElement('p');status.setAttribute('role','status');
    if(freightOnly)line(verified?'已查到成功回执。结案前将再次核对。':'请填写退款回执编号并查询渠道，确认退款成功后才可结案。');
    const buttons=[];
    for(const [action,caption] of [['NOTE','保存跟进'],['CHECK','查询渠道回执'],['CLOSE',freightOnly?'核实运费已退回并结案':'验证实付已退回并结案']]){
      const b=document.createElement('button');b.type='button';b.textContent=caption;buttons.push(b);target.append(b);
      b.onclick=async()=>{
        if(!current() || version!==renderVersion || b.disabled || session.pending.has(scope))return;
        if(note.value.trim().length<5){status.textContent='请填写至少五个字的处理记录。';return;}
        if(action!=='NOTE' && !/^re_[A-Za-z0-9_]{1,200}$/.test(ref.value.trim())){status.textContent='请填写有效的原路退款回执编号。';return;}
        if(action==='CLOSE'){
          if(freightOnly && (!verified || ref.value.trim()!==verified || !detail.paymentReference || detail.serviceId!==serviceId)){
            status.textContent='请先按本单本次金额查询该笔退款，渠道确认成功后再结案。';return;
          }
          if(!window.confirm(identity+' · '+(freightOnly?'仅退运费 ':'退款 ')+formatMoney(detail.amountCents/100)+'。核实已退回并结案？此操作不发起退款。'))return;
        }
        const body={action,refundId,note:note.value.trim(),...(action!=='NOTE' && ref.value.trim()?{reference:ref.value.trim()}:{})};
        const controls=[ref,note,...buttons];
        for(const control of controls)control.disabled=true;
        status.textContent='正在保存…';
        try{
          const next=await sendDeliveryOperation(session,scope,url,body,r=>refundDetailMatches(r,refundId,serviceId,detail) &&
            (action!=='CLOSE'||(r.status==='COMPLETED'&&!r.needsReview&&r.reference===body.reference)));
          if(next && current())draw(next);
        }catch(e){
          if(current() && version===renderVersion){
            status.textContent=e.message;
            for(const control of controls)control.disabled=false;
          }
        }
      };
    }
    target.append(status);
  }
  target.replaceChildren();
  try{
    const detail=await apiRequest(url+'/'+encodeURIComponent(refundId));
    if(!refundDetailMatches(detail,refundId,serviceId))throw Error('退款详情与原单不符，请刷新后核对。');
    draw(detail);
  }
  catch(e){if(current())target.textContent=e.message;}
}
function renderMovingActionButtons(service, meta) {
  let separateRefundControl='';
  const seen = new Set();
  for (const row of service.freightRefunds || []) {
    for (const record of row.serviceRefundRecords || []) {
      if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(record.id) || seen.has(record.id)) continue;
      seen.add(record.id);
      separateRefundControl += `<button type="button" class="btn-secondary" onclick="openStorageWork('${record.id}')">查看退款核对记录 · ${formatMoney(record.amountCents / 100)}</button>`;
    }
  }
  let refundControl='';
  if (service.recordState === 'CANONICAL' && service.tradeId) {
    const q=service.quoteDetails||{};
    const freight=[...(q.freightAdjustments||[]),...(q.freightCancellations||[])];
    const refunds=(service.paymentRecords||[]).flatMap(p=>(p.refunds||[]).map(r=>{
      const line=freight.find(f=>f.refundId===r.id && f.paymentId===p.id);
      return {...r,freightOnly:!!line,amount:Number.isSafeInteger(line?.refundCents)?line.refundCents/100:r.amount};
    }));
    const cases=refunds.filter(r=>deliveryRefundProblems.has(r.failureCode) || (r.freightOnly && ['PENDING','COMPLETED'].includes(r.status)) || (r.status==='COMPLETED' && service.status==='REFUNDED'))
      .filter(r=>/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(r.id))
      .sort((a,b)=>Number(deliveryRefundProblems.has(b.failureCode))-Number(deliveryRefundProblems.has(a.failureCode)));
    if(cases.length){
      const id=Number(service.id);
      refundControl=cases.map(r=>'<button type="button" class="btn-secondary" onclick="openRefundReview('+id+',\''+r.id+'\')">'+
        (deliveryRefundProblems.has(r.failureCode)?'处理退款异常'+(r.freightOnly?' · 运费人工审核':''):'查看退款核对记录')+
        (r.amount!=null?' · '+formatMoney(r.amount):'')+(cases.length>1?' · '+r.id.slice(-8):'')+
        '</button><div id="refund-review-'+id+'-'+r.id+'"></div>').join('');
      if(cases.some(r=>!r.freightOnly) || service.status==='REFUNDED')return refundControl+separateRefundControl;
    }
  }
  return refundControl+separateRefundControl+renderMovingFulfillmentButtons(service,meta);
}

function renderMovingFulfillmentButtons(service, meta) {
  const canonical=service.recordState==='CANONICAL' && service.tradeId;
  const failure=service.quoteDetails?.failedHandover;
  if(canonical && failure?.kind==='DROPOFF' && !(service.itemAmount!=null && Number(service.itemAmount)===0) && !service.quoteDetails?.giftDisposalId){
    const id=Number(service.id);
    if(failure.closure){
      const {at,adminId}=failure.closure;
      return '<p>原单已结案 · '+escapeHtml(formatDateTime(at,'Australia/Adelaide'))+'（阿德莱德） · 管理员 #'+Number(adminId)+'</p><p>联系结果 · '+escapeHtml(service.failedDropoffContactNote)+'</p>';
    }
    return `<label>原单联系结果（管理员可见） <textarea id="dropoff-contact-${id}" maxlength="500" required></textarea></label>
      <button type="button" onclick="submitCanonicalDelivery(${id},'close-failed-dropoff',this)">记录联系结果并结案</button>
      <span role="status" id="delivery-result-${id}"></span>`;
  }
  if (canonical && state.featureFlags.platformDeliveryEnabled) {
    if(service.quoteDetails?.releasedAppointment?.source==='SELLER')return '<span>卖家已更改取货时段，等待核对新的取送路线。</span>';
    if(service.deliveryProof?.review?.outcome==='NOT_DELIVERED'){
      const follow=service.deliveryProof.buyerFollowUp;
      if(service.status==='REFUNDED')return '<span>原单已退款，请核对退款回执。</span>';
      if(service.dispute?.status==='REFUND_PENDING')return '<span>已发起原路退款，等待渠道核实。</span>';
      if(follow?.mode!=='ORIGINAL_PAYMENT' || service.deliveryProof.fundsReview?.state==='MANUAL' || service.status!=='DISPUTED')
        return '<span>请在原单付款明细逐笔核对商品款和单独支付的运费，并核对卖家入账。避免重复退款。</span>';
    }
    if(service.quoteDetails?.failedHandover?.kind==='DROPOFF' || service.quoteDetails?.handoverFailures?.some(stop=>stop.kind==='DROPOFF') || service.quoteDetails?.redeliveryOf)return '<span>本次交付结果已记录，请在原单查看凭证及核查记录。</span>';
    const recoverDropoff=!!service.pickedUpAt && !service.deliveredAt && !service.deliveryProof?.handedOverAt &&
      ['PICKED_UP','IN_TRANSIT'].includes(service.status) && service.quoteDetails?.releasedAppointment?.source==='BUYER' &&
      !!service.quoteDetails.releasedAppointment.id && !service.quoteDetails.giftDisposalHold && !service.quoteDetails.failedHandover;
    if(service.quoteDetails?.freightRebookingRequired || service.quoteDetails?.pendingDateChange || (service.quoteDetails?.releasedAppointment && !recoverDropoff))return '';
    if(service.status==='BUYER_PAID_WAITING_DRIVER' && (service.quoteDetails?.latePaymentReview || service.quoteDetails?.giftDisposalHold ||
       service.quoteDetails?.failedHandover || service.quoteDetails?.goodsOnly && !service.quoteDetails.activeFreight ||
       service.pickedUpAt || service.deliveredAt || service.deliveryProof?.handedOverAt))return '<span>请先核对原单付款与交接安排。</span>';
    if(paidAppointmentNeedsReview(service,service.quoteDetails))return '<span>请按卖家可取件和买家可收货的时段核对新安排。</span>';
    if(service.dispute?.status==='REFUND_PENDING')return '<span>退款处理中，渠道确认后自动更新订单及抵扣。</span>';
    const controls = {
      WAITING_PLATFORM_DELIVERY_QUOTE: ['确认买家运费（可按拼单数和里程调低，澳元）', 'confirm-quote', '确认报价', Number(service.estimatedCost || 0).toFixed(2)],
      BUYER_PAID_WAITING_DRIVER: ['配送员账号编号', 'assign-driver', '派单', Number(service.quoteDetails?.planningDriverId) || ''],
      DISPUTED: [service.deliveryProof?.review?.outcome==='NOT_DELIVERED'?'未交付核款说明（至少五字）':'拒收处理说明（至少五字）', 'resolve-dispute', '确认原路退款', ''],
    }[service.status];
    const serviceId=Number(service.id),q=service.quoteDetails||{};
    const pendingDay=service.pickedUpAt?q.agreedDropoff?.day:q.agreedPickup?.day;
    const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Australia/Adelaide',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    const canPostpone=recoverDropoff || !service.deliveredAt && ['BUYER_PAID_WAITING_DRIVER','DRIVER_ASSIGNED','PICKED_UP'].includes(service.status) &&
      pendingDay>today && !q.freightRebookingRequired && !q.warehouseReleasedAt && (service.pickedUpAt || !q.tripDepartedAt);
    const postpone=canPostpone?`<details><summary>${recoverDropoff?'重新安排原单送达':'特殊情况顺延配送'}</summary>
      ${recoverDropoff?'<p>商品已取走。请先核对货物位置，联系买家确认时段。若没有可用时段，请买家在原单重新选择收货日期。</p>':''}
      <label>从哪天起顺延 <input type="date" id="postpone-day-${serviceId}" required></label>
      <label>指定收货开始（选填） <input type="time" min="08:00" max="16:00" step="1800" id="postpone-start-${serviceId}"></label>
      <label>指定收货结束（选填） <input type="time" min="09:00" max="17:00" step="1800" id="postpone-end-${serviceId}"></label>
      <small>留空时，系统在双方已选时段内安排取送。</small>
      <label>顺延原因 <input id="postpone-note-${serviceId}" maxlength="1000" required></label>
      <button type="button" onclick="submitCanonicalDelivery(${serviceId},'postpone',this)">确认顺延并通知</button></details>`:'';
    if (!controls) return (service.driverId ? '<span>已派配送员 #' + Number(service.driverId) + '</span>' : '')+
      postpone+'<span role="status" id="delivery-result-'+serviceId+'"></span>';
    const [label, action, caption, value] = controls;
    const version=action==='assign-driver'?' data-assignment-version="'+escapeHtml(service.assignmentVersion||'')+'"':'';
    const id = Number(service.id);
    return `<label>${label} <input id="delivery-value-${id}" value="${escapeHtml(value)}" required></label>
      <button type="button"${version} onclick="submitCanonicalDelivery(${id},'${action}',this)" class="action-btn action-btn-blue">${caption}</button>
      ${postpone}<span role="status" id="delivery-result-${id}"></span>`;
  }
  const frozenLegacy = isPlatformDeliveryFrozenState(service, meta);
  return frozenLegacy
    ? '<span class="text-xs text-amber-700">这是一笔历史配送记录，可查看当时的取送和付款信息。</span>'
    : '<span class="text-xs text-gray-500">此记录可查看，当前没有可执行的配送操作。</span>';
}

function handoverAuditBy(actorId,createdAt,buyer=false){
  const by=Number.isSafeInteger(actorId) && actorId>0?(buyer?'买家 #':'管理员 #')+actorId:'操作人未记录';
  return by+(createdAt?' · '+escapeHtml(formatDateTime(createdAt,'Australia/Adelaide'))+'（阿德莱德）':'');
}
function renderHandoverFundHistory(history){
  if(!Array.isArray(history))return '';
  const actions=new Map([
    ['CHECK_HANDOVER_FUNDS','核对商品款与运费'],
    ['HANDOVER_CREDIT_PENDING','卖家入账待处理'],
    ['RECONCILE_HANDOVER_CREDIT','复核卖家入账'],
  ]);
  const states=new Map([['RECOVERED','已扣回'],['MANUAL','待人工核对'],['NO_CREDIT','无已入账货款']]);
  const entries=history.filter(entry=>actions.has(entry?.action));
  if(!entries.length)return '';
  const items=entries.map(({action,actorId,createdAt,metadata,reason})=>{
    const lines=[actions.get(action),handoverAuditBy(actorId,createdAt)];
    if(states.has(metadata?.state))lines.push('卖家货款 · '+states.get(metadata.state));
    if(metadata?.goods)lines.push('商品款 · '+escapeHtml(metadata.goods));
    if(metadata?.freight)lines.push('运费 · '+escapeHtml(metadata.freight));
    if(reason)lines.push('说明 · '+escapeHtml(reason));
    return '<li class="py-2 border-b">'+lines.join('<br>')+'</li>';
  });
  return '<details><summary>管理员核款记录（'+entries.length+' 条）</summary><ol>'+items.join('')+'</ol></details>';
}

function renderHandoverReview(service){
  if(service.recordState!=='CANONICAL')return '';
  const proof=service.deliveryProof,id=Number(service.id);
  const reviewable=['REPORTED','AUTO_CONFIRMED','BUYER_CONFIRMED'].includes(proof?.receiptState)||proof?.fundsReview?.state==='MANUAL';
  let prior='';
  if(proof?.review){
    const title={HANDOVER_VERIFIED:'已核实当面交付',NOT_DELIVERED:'未完成当面交付',BUYER_CONFIRMED:'买家本人已确认收货'}[proof.review.outcome]||'已核查';
    prior='<p>交付核查 · '+title+' · '+escapeHtml(proof.review.note)+'</p>';
    if(proof.review.reviewerId || proof.review.at)prior+='<p>'+handoverAuditBy(proof.review.reviewerId,proof.review.at,proof.review.outcome==='BUYER_CONFIRMED')+'</p>';
  }
  prior+=renderHandoverFundHistory(service.handoverFundHistory);
  if(proof?.fundsReview)prior+='<p>'+({RECOVERED:'已扣回本单卖家入账。',MANUAL:'货款待人工处理，请核对可用余额和原入账。',NO_CREDIT:'本单没有已入账的卖家货款。'}[proof.fundsReview.state]||'')+'</p>';
  if(proof?.review?.outcome==='NOT_DELIVERED'){
    const paid=service.buyerPayments;
    prior+='<p>原单核款负责人 #'+Number(proof.buyerFollowUp?.ownerId??proof.review.reviewerId)+'</p>';
    const last=proof.buyerFollowUp?.lastCheck;
    if(last)prior+='<p>上次核款 · 商品款 '+escapeHtml(last.goods)+' · 运费 '+escapeHtml(last.freight)+'</p>';
    if(service.status!=='REFUNDED' && state.featureFlags.platformDeliveryEnabled)prior+=`<details data-photo="${escapeHtml(proof.photoId)}" data-previous="${escapeHtml(last?.at||'')}">
      <summary>跟进原单款项</summary><label>商品款及凭据编号<textarea required maxlength="250"></textarea></label>
      <label>运费及凭据编号<textarea required maxlength="250"></textarea></label>
      <button type="button" onclick="submitCanonicalDelivery(${id},'check-handover-funds',this)">只记录核对进度，不发起退款</button><span role="status"></span></details>`;
    if(paid)prior+='<p>原始实付 · 商品 A$'+(paid.goodsCents/100).toFixed(2)+' · 运费 A$'+(paid.freightCents/100).toFixed(2)+' · 改期 A$'+(paid.changeFeeCents/100).toFixed(2)+'。退款须另查原渠道记录。</p>';
  }
  if(!reviewable)return prior;
  if(typeof service.handoverReviewVersion!=='string'||!service.handoverReviewVersion.trim())
    return prior+'<p role="status">交付核查缺少版本，请刷新原单并重新核对。</p>';
  return prior+`<details ${proof.reportedAt?'open':''}><summary>${proof.reportedAt?'核查未收货报告':'抽查交付照片'}</summary>
    ${proof.reportedAt?'<p>买家报告时间：'+escapeHtml(formatDateTime(proof.reportedAt,'Australia/Adelaide'))+'（阿德莱德）</p>':''}
    <p>请查看本单司机送达凭证、买家验货照片和说明。确认交付后按原订单结算。核实未交付将扣回已入账的商品款，可用余额不足转人工处理。</p>
    <label>核查结果 <select id="handover-outcome-${id}" required>
    ${proof?.fundsReview?.state==='MANUAL'?'<option value="NOT_DELIVERED">复核未交付订单的卖家入账</option>':'<option value="">请选择</option><option value="HANDOVER_VERIFIED">已核实当面交付</option><option value="NOT_DELIVERED">未完成当面交付</option>'}</select></label>
    <label>${proof?.fundsReview?.state==='MANUAL'?'核款说明（管理员可见）':'处理说明（买家可见）'} <textarea id="handover-note-${id}" maxlength="500" required></textarea></label>
    <button type="button" data-review-version="${escapeHtml(service.handoverReviewVersion)}" onclick="submitCanonicalDelivery(${id},'review-handover',this)">保存核查结果</button>
    <span role="status" id="handover-result-${id}"></span></details>`;
}

async function recoverStorageIntake(id) {
  try {
    const token=authToken;
    const result=await apiRequest('/storage/orders/'+Number(id)+'/recover-intake',{method:'POST'});
    if(authToken===token && result.workId)await openStorageWork(result.workId);
  }catch(error){showError(error.message);}
}
async function openBoxLocations(id){
  try{const token=authToken;const row=await apiRequest('/storage/orders/'+Number(id)+'/box-locations',{method:'POST'});
    if(authToken===token)await openStorageWork(row.workId);
  }catch(error){showError(error.message);}
}
async function openStorageWork(id) {
  await showSection('serviceOperations');
  await window.ServiceOperationsAdmin.openRecord(id);
}
async function storageCustodyPanel(id) {
  const panel=document.getElementById('storage-custody-'+id),token=authToken;
  try {
    const {photos}=await apiRequest('/storage/orders/'+id+'/photos');
    if(authToken!==token||!panel.isConnected)return;
    panel.replaceChildren();
    for(const photo of photos){
      const b=document.createElement('button');b.type='button';b.textContent=photo.description||'查看交接照片 #'+photo.id;
      b.onclick=()=>openAuthorizedPrivateImage(API_BASE_URL+'/storage/orders/'+id+'/photos/'+Number(photo.id),'仓储交接凭证',true);
      panel.append(b);
    }
    const f=document.createElement('input');f.type='file';f.accept='image/png,image/jpeg';f.setAttribute('aria-label','选择仓储交接照片');
    const upload=document.createElement('button');upload.type='button';upload.textContent='私有上传';
    upload.onclick=async()=>{const file=f.files[0];if(!file||file.size>1048576){showError('请选择 1 MB 以内的 JPEG 或 PNG。');return;}
      upload.disabled=true;
      try{const response=await fetch(API_BASE_URL+'/storage/orders/'+id+'/photos',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':file.type},body:file,redirect:'error',cache:'no-store'});
        if(!response.ok)throw Error('交接凭证上传失败。');if(authToken===token)await storageCustodyPanel(id);
      }catch(e){if(authToken===token)showError(e.message);}finally{upload.disabled=false;}};
    panel.append(f,upload);
  }catch(e){if(authToken===token&&panel.isConnected)panel.textContent=e.message;}
}
async function storageSaleDrafts(orderId){
  const panel=document.getElementById('storage-sale-'+orderId), token=authToken;
  try{
    const {drafts}=await apiRequest('/storage/orders/'+orderId+'/sale-drafts');
    if(authToken!==token || !panel.isConnected)return;
    panel.replaceChildren();
    if(!drafts.length)panel.textContent='等待货主提交公开商品照和损伤说明。';
    for(const draft of drafts){
      const row=document.createElement('p'), button=document.createElement('button');
      row.textContent=draft.title+' · '+(draft.published?'已上架':draft.validity!=='CURRENT'?'请货主重新提交':draft.status==='APPROVED'?'已通过审核':'等待复核或整改')+' ';
      if(!draft.published && draft.validity==='CURRENT' && draft.status==='APPROVED'){
        button.textContent='按货主资料上架';button.type='button';button.className='btn-secondary';
        button.onclick=async()=>{button.disabled=true;try{await apiRequest('/storage/orders/'+orderId+'/create-sale-items',{method:'POST',body:JSON.stringify({reviewIds:[draft.id]})});
          if(token===authToken)await storageSaleDrafts(orderId);
        }catch(e){if(token===authToken){button.disabled=false;row.append(document.createTextNode(e.message));}}};
        row.append(button);
      }
      panel.append(row);
    }
  }catch(e){if(authToken===token)panel.textContent=e.message;}
}

function parsePhotoUrlInput(rawText) {
  return String(rawText || '')
    .split(/[\n,]/)
    .map((v) => v.trim())
    .filter(Boolean)
    .slice(0, 8);
}

function toLocalDateKey(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatMovingScheduleGroupLabel(dateKey) {
  if (!dateKey) return '未设置预约日期';
  const dayDate = new Date(`${dateKey}T00:00:00`);
  if (Number.isNaN(dayDate.getTime())) return dateKey;
  const weekday = dayDate.toLocaleDateString('zh-CN', { weekday: 'short' });
  return `${dateKey}（${weekday}）`;
}

function deliveryWindowText(windows) {
  return Array.isArray(windows) && windows.length ? windows.map(w=>escapeHtml(w.day+' '+w.start+'–'+w.end)).join('，') : '待确认';
}
function movingPaymentHistory(service) {
  const paid=service.buyerPayments;
  if(!paid) return service.recordState!=='CANONICAL' && service.order?.paidAt
    ? '<p>买家实付：'+formatOptionalMoney(service.order.amount)+'</p>' : '';
  const amount=cents=>formatMoney(cents/100);
  return '<p>商品实付 '+amount(paid.goodsCents)+' · 运费实付 '+amount(paid.freightCents)+
    (paid.changeFeeCents?' · 改期费实付 '+amount(paid.changeFeeCents):'')+
    ' · 买家累计实付 '+amount(paid.totalCents)+'</p>';
}
function freightCancellationHistory(quote,progress) {
  const records=progress??(quote?.freightCancellations||[]).filter(entry=>!entry.reason);
  return records.map(entry=>{
    const refund=entry.refundCents+(entry.extraReturn?.refundCents??0);
    const when=entry.at?' · '+escapeHtml(formatDateTime(entry.at,'Australia/Adelaide'))+'（阿德莱德）':'';
    const labels={PENDING:'原路退款处理中',COMPLETED:'原渠道已确认退款',REVIEW:'运费退款待人工审核',FAILED:'运费退款待人工审核',NO_REFUND:'本次无应退运费'};
    const status=entry.status?' · '+(labels[entry.status]||'原路退款处理中'):'';
    if(entry.reason==='SELLER_RESCHEDULE')return '<p>卖家改期'+when+' · 应退运费差额 '+formatMoney(refund/100)+status+'</p>';
    const paid=entry.chargeCents+refund;
    const title=entry.reason==='GIFT_DISPOSAL'?'赠品弃收运费结算':'本次配送已取消';
    return '<p>'+title+when+' · 实付运费 '+formatMoney(paid/100)+' · 扣留运费 '+formatMoney(entry.chargeCents/100)+
      ' · 应退运费 '+formatMoney(refund/100)+status+'</p>';
  }).join('');
}
function paidAppointmentNeedsReview(service,quote){
  return ['BUYER_PAID_WAITING_DRIVER','DRIVER_ASSIGNED'].includes(service.status) &&
    (service.needsPaidReschedule || quote?.needsPaidReschedule);
}
function movingOrderDisplay(service,quote){
  if(quote?.buyerCancellation){
    const {chargeCents,refundCents}=quote.buyerCancellation;
    return {status:'已取消',detail:'买家收货前取消整单 · 出车费扣留 '+formatMoney(chargeCents/100)+' · 原路应退 '+formatMoney(refundCents/100)};
  }
  if(quote?.failedHandover?.kind==='DROPOFF')return {status:quote.failedHandover.closure?'送货失败 · 已结案':'送货失败 · 待处理'};
  const change=quote?.pendingDateChange;
  if(quote?.freightRebookingRequired){
    return change?{status:'商品已付款 · 待支付新运费',detail:'新预约应付运费 '+formatMoney(change.feeCents/100)+'，到账后安排取送。'}:
      {status:'商品已付款 · 待重新预约配送',detail:'商品保留给原买家，待重新预约并付清运费后排单。'};
  }
  if(change){
    const stage=change.reviewPending?'等待管理员审核改期申请':'等待支付改期费用 '+formatMoney(change.feeCents/100);
    return {status:change.reviewPending?'改期申请待审核':'改期已批准 · 待付费',detail:(quote.releasedAppointment?'原取送时段已释放 · ':'')+stage};
  }
  if(quote?.releasedAppointment)return {status:'原时段已释放 · 待重新安排'};
  if(paidAppointmentNeedsReview(service,quote))return {status:'已付款 · 取送时段待重排'};
  return {status:formatMovingStatusLabel(service.status),detail:quote?.lastDateChange?'买家已改期 · 改期费 '+formatMoney(quote.lastDateChange.feeCents/100):''};
}
function renderMovingServiceCard(svc) {
  const isActiveService = Number(state.selectedMovingServiceId || 0) === Number(svc.id);
  const meta = parseJsonNotes(svc.notes);
  const isPlatform = isPlatformMovingServiceRecord(svc, meta);
  const frozenLegacy = isPlatformDeliveryFrozenState(svc, meta);
  const quoteInfo = svc.quoteDetails ?? meta?.quoteInfo ?? null;
  const deliveryFeeText = formatMoney(svc.estimatedCost ?? meta?.deliveryFee ?? 0);
  const cancellation = quoteInfo?.buyerCancellation;
  const change = quoteInfo?.pendingDateChange;
  const rebooking=quoteInfo?.freightRebookingRequired;
  const {status:statusLabel,detail:changeInfo}=movingOrderDisplay(svc,quoteInfo);
  const scheduleLabel = w => w ? escapeHtml(w.day+' '+w.start+'–'+w.end) : '';
  const showAppointment=quoteInfo?.agreedDropoff && !paidAppointmentNeedsReview(svc,quoteInfo) && !quoteInfo.releasedAppointment && !change && !rebooking && !quoteInfo.failedHandover && !cancellation;
  const appointmentInfo = showAppointment ? `<p>司机取件作业 ${scheduleLabel(quoteInfo.agreedPickup)} · 司机送达作业 ${scheduleLabel(quoteInfo.agreedDropoff)}${quoteInfo.customerDeliveryWindow ? ' · 买家预计收货 '+scheduleLabel(quoteInfo.customerDeliveryWindow) : ''}${quoteInfo.appointmentAcceptedAt ? ' · 预约已确认' : ''}</p>` : '';
  const transitInfo = /^[a-f0-9-]{36}$/i.test(quoteInfo?.transitWorkId ?? '') ? `<button type="button" onclick="openStorageWork('${quoteInfo.transitWorkId}')">核对本单中转暂存</button>` : '';
  const actionButtonsHtml = appointmentInfo + transitInfo + renderHandoverReview(svc) + renderMovingActionButtons(svc, meta);
  const badges = [
    isPlatform ? '<span class="px-2 py-1 rounded text-xs bg-sky-100 text-sky-700">平台配送</span>' : '',
    frozenLegacy ? '<span class="px-2 py-1 rounded text-xs bg-amber-100 text-amber-700">历史只读</span>' : '',
  ]
    .filter(Boolean)
    .join('');

  return `
    <div id="moving-service-card-${Number(svc.id)}" class="card ${isActiveService ? 'ring-2 ring-red-200 border border-red-300' : ''}">
      ${svc.itemTitle ? '<p class="font-semibold">'+escapeHtml(svc.itemTitle)+'</p>' : ''}
      <div class="flex justify-between items-start mb-2">
        <div class="flex items-start gap-2">
          <div>
            <p class="font-semibold">服务 #${svc.id} · ${escapeHtml(svc.user?.nickname || '未知用户')}</p>
            <p class="text-sm text-gray-700">${escapeHtml(svc.fromAddress)} → ${escapeHtml(svc.toAddress)}</p>
            ${svc.recordState==='CANONICAL' ? '<p>卖家可取件时段 · '+deliveryWindowText(svc.pickupWindows)+'</p><p>买家可收货时段 · '+deliveryWindowText(svc.dropoffWindows)+'</p>' :
              '<p>预约 · '+(svc.plannedDropoffDay ? escapeHtml(svc.plannedDropoffDay) : formatDate(svc.movingDate))+' '+escapeHtml(svc.movingTime || '-')+'</p>'}
            <p class="text-xs text-gray-500">${svc.quoteConfirmedAt?'已确认运费报价':'预计配送费'} · ${deliveryFeeText}
            ${Number.isSafeInteger(quoteInfo?.originalEstimateCents)?' · 单程原估 '+formatMoney(quoteInfo.originalEstimateCents/100):''}</p>
            <p class="text-xs text-gray-500">付款责任：${escapeHtml(deliveryPayerResponsibilityText(svc.deliveryFeePayer ?? meta?.deliveryFeePayer))}</p>
            <p class="text-xs text-gray-500">买家优惠前合计：${escapeHtml(formatOptionalMoney(svc.buyerPayableTotal ?? meta?.buyerPayableTotal))}</p>
            ${movingPaymentHistory(svc)}
            <p class="text-xs text-gray-500">卖家商品应收：${escapeHtml(formatOptionalMoney(svc.sellerSettlementAmount ?? meta?.sellerSettlementAmount))}</p>
            ${quoteInfo ? `<p class="text-xs text-gray-500">路线：${escapeHtml(formatRouteQuoteSummary(quoteInfo))}</p>` : ''}
            ${changeInfo ? '<p class="text-sm">'+escapeHtml(changeInfo)+'</p>' : ''}
            <div data-moving-refunds="${Number(svc.id)}">${freightCancellationHistory(quoteInfo,svc.freightRefunds)}</div>
            ${quoteInfo ? `<p class="text-xs text-gray-500">费用拆分：${escapeHtml(formatRouteQuoteBreakdown(quoteInfo))}</p>` : ''}
            ${quoteInfo ? `<p class="text-xs text-gray-500">距离/时长：${escapeHtml(formatRouteDistanceKm(quoteInfo.distanceKm))} · ${escapeHtml(formatRouteDurationMinutes(quoteInfo.durationMinutes))}</p>` : ''}
            ${badges ? `<div class="mt-2 flex flex-wrap gap-2">${badges}</div>` : ''}
          </div>
        </div>
        <span class="px-2 py-1 rounded text-xs ${movingStatusBadgeClass(cancellation ? 'CANCELED' : svc.status)}">${escapeHtml(statusLabel)}</span>
      </div>
      <p class="text-sm text-gray-700 mb-3">费用：${formatMoney(svc.estimatedCost)} · 联系人：${escapeHtml(svc.contactName)} ${escapeHtml(maskPhone(svc.contactPhone || '-'))}</p>
      <div class="flex gap-2 flex-wrap">
        <button onclick="openMovingWorkflow(${svc.id})" class="btn-dark">查看记录</button>
        ${svc.deliveryProof?.handedOverAt ? `<p>送达现场 · ${escapeHtml(formatDateTime(svc.deliveryProof.handedOverAt,'Australia/Adelaide'))}（阿德莱德） · 纬度 ${escapeHtml(String(svc.deliveryProof.latitude))}，经度 ${escapeHtml(String(svc.deliveryProof.longitude))}</p>` : ''}
        ${privateInspectionProofs(svc).map((url, index) => `<button onclick="openPrivateInspectionProof(${Number(svc.id)}, ${index})" class="btn-dark">查看${inspectionProofTitle(svc, url, index)}</button>`).join('')}
        ${actionButtonsHtml}
      </div>
    </div>
  `;
}

let privateProofPreview = { generation: 0, url: null, controller: null };
function trustedPrivateProofUrl(raw) {
  try {
    const url = new URL(String(raw));
    if (url.origin !== new URL(API_BASE_URL).origin || url.username || url.password || url.search || url.hash
      || !/^\/private-proofs\/[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(url.pathname)) return null;
    return url.href;
  } catch { return null; }
}

function privateInspectionProofs(service) {
  if (service?.recordState === 'CANONICAL' && service.tradeId) {
    const orderId = Number(service.orderId), serviceId=Number(service.id);
    if (!Number.isSafeInteger(serviceId) || serviceId < 1) return [];
    const ids = values => Array.isArray(values) ? [...new Set(values.filter(id => typeof id === 'string' &&
      /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)))].slice(0,8) : [];
    const urls=[];
    for(const id of ids([service.deliveryProof?.photoId,...(service.quoteDetails?.handoverHistory||[]).map(proof=>proof.photoId)])) urls.push(API_BASE_URL+'/delivery/platform/'+serviceId+'/pickup-photos/'+id);
    if (['DISPUTED','REFUNDED','COMPLETED','PICKUP_WAITING_BUYER'].includes(service.status) ||
        service.deliveryProof?.receiptState==='REPORTED' || service.quoteDetails?.failedHandover?.kind==='DROPOFF') {
      for (const id of ids(service.pickupInspection?.photoIds))
        urls.push(API_BASE_URL + '/delivery/platform/' + serviceId + '/pickup-photos/' + id);
    }
    if (Number.isSafeInteger(orderId) && orderId > 0 && ['DISPUTED','REFUNDED','COMPLETED'].includes(service.status)) {
      const kind=service.status === 'COMPLETED' ? 'inspection' : 'delivery-dispute';
      for (const id of ids(service.inspectionProof?.inspectionPhotoIds))
        urls.push(API_BASE_URL + '/admin/orders/' + orderId + '/photos/' + kind + '/' + id);
    }
    return urls;
  }
  const notes = parseJsonNotes(service?.notes);
  const values = notes?.inspectionProof?.photoUrls;
  return Array.isArray(values) ? values.map(trustedPrivateProofUrl).filter(Boolean).slice(0, 2) : [];
}

function clearPrivateProofPreview() {
  privateProofPreview.generation++;
  privateProofPreview.controller?.abort();
  privateProofPreview.controller = null;
  if (privateProofPreview.url) URL.revokeObjectURL(privateProofPreview.url);
  privateProofPreview.url = null;
  const image = document.getElementById('privateProofImage');
  if (image) image.removeAttribute('src');
}

function inspectionProofTitle(service, url, index) {
  if (service?.deliveryProof?.photoId && url === API_BASE_URL+'/delivery/platform/'+Number(service.id)+'/pickup-photos/'+service.deliveryProof.photoId) return '司机送达凭证';
  const pickup=(service?.pickupInspection?.photoIds||[]).findIndex(id=>url===API_BASE_URL+'/delivery/platform/'+Number(service.id)+'/pickup-photos/'+id);
  if(pickup>=0)return '司机取货验货照 '+(pickup+1);
  return '验收凭证 ' + (index + 1);
}
async function openPrivateInspectionProof(serviceId, index) {
  const service = state.movingServicesById.get(Number(serviceId));
  const url = privateInspectionProofs(service)[index];
  await openAuthorizedPrivateImage(url, inspectionProofTitle(service, url, index), true);
}

function trustedDeliveryPhotoUrl(raw) {
  try {
    const url = new URL(raw);
    return url.origin === new URL(API_BASE_URL).origin && !url.username && !url.password && !url.search && !url.hash &&
      (/^\/storage\/orders\/[1-9]\d*\/photos\/[1-9]\d*$/.test(url.pathname) || /^\/(?:delivery\/platform\/[1-9]\d*\/pickup-photos|admin\/orders\/[1-9]\d*\/photos\/(?:inspection|delivery-dispute))\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(url.pathname));
  } catch { return false; }
}
async function openAuthorizedPrivateImage(url, title, delivery = false) {
  if ((!trustedPrivateProofUrl(url) && !trustedReportEvidenceUrl(url) && !(delivery && trustedDeliveryPhotoUrl(url))) || !authToken || !adminUser) { showError('凭证暂时无法查看，请重新登录后重试。'); return; }
  openDetailDrawer(title, '<p id="privateProofStatus">正在核验访问权限…</p><img id="privateProofImage" alt="私密附件" class="max-w-full rounded" />');
  const token = authToken, generation = privateProofPreview.generation;
  const controller = new AbortController(); privateProofPreview.controller = controller;
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(url, { method: 'GET', headers: { Authorization: `Bearer ${token}`, 'Cache-Control': 'no-store' },
      cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: controller.signal });
    const imageTypes=['image/jpeg','image/png'];
    if (delivery && new URL(url).pathname.startsWith('/storage/orders/')) imageTypes.push('image/gif','image/webp');
    if (response.status !== 200 || !imageTypes.includes(response.headers.get('content-type')?.split(';')[0])) throw new Error();
    const maxBytes = 12 * 1024 * 1024;
    if (Number(response.headers.get('content-length')) > maxBytes) throw new Error();
    let blob;
    if (response.body?.getReader) {
      const reader = response.body.getReader(), chunks = []; let count = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          count += value.byteLength;
          if (controller.signal.aborted || count > maxBytes) throw new Error();
          chunks.push(value);
        }
        blob = new Blob(chunks, { type: response.headers.get('content-type').split(';')[0] });
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    } else { blob = await response.blob(); }
    if (!blob.size || blob.size > maxBytes) throw new Error();
    if (controller.signal.aborted || generation !== privateProofPreview.generation || authToken !== token || !adminUser) return;
    privateProofPreview.url = URL.createObjectURL(blob);
    document.getElementById('privateProofImage')?.setAttribute('src', privateProofPreview.url);
    setText('privateProofStatus', '');
  } catch {
    if (generation === privateProofPreview.generation) setText('privateProofStatus', '凭证暂时无法查看，可能是登录或访问权限已变化。');
  } finally { clearTimeout(timeout); }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden && privateProofPreview.controller) closeDetailDrawer();
});

function renderMovingServicesWithGrouping(services) {
  const groupBy = document.getElementById('movingGroupByScheduleDate')?.checked !== false;
  if (!groupBy) {
    return services.map((svc) => renderMovingServiceCard(svc)).join('');
  }

  const groups = [];
  const groupedMap = new Map();
  services.forEach((svc) => {
    const key = svc.appointmentDay || '__UNSCHEDULED__';
    if (!groupedMap.has(key)) {
      groupedMap.set(key, []);
      groups.push(key);
    }
    groupedMap.get(key).push(svc);
  });

  return groups
    .map((key) => {
      const entries = groupedMap.get(key) || [];
      const label = key === '__UNSCHEDULED__' ? '未设置预约日期' : formatMovingScheduleGroupLabel(key);
      return `
        <div class="mb-3">
          <div class="px-3 py-2 rounded border bg-gray-50 text-sm font-semibold text-gray-700">${escapeHtml(label)} · ${entries.length} 单</div>
          <div class="space-y-3 mt-2">
            ${entries.map((svc) => renderMovingServiceCard(svc)).join('')}
          </div>
        </div>
      `;
    })
    .join('');
}

function setMovingScheduleDateToday() {
  const input = document.getElementById('movingScheduleDate');
  if (!input) return;
  input.value = new Intl.DateTimeFormat('en-CA',{timeZone:'Australia/Adelaide',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  loadMovingServices(1);
}

function clearMovingScheduleDateFilter() {
  const input = document.getElementById('movingScheduleDate');
  if (input) input.value = '';
  loadMovingServices(1);
}

let movingQueryVersion=0;
function movingListParameters(page) {
  const params = new URLSearchParams({ page: String(page), limit: '10' });
  const status = getInputValue('movingStatus');
  const keyword = getInputValue('movingKeyword');
  const dateFrom = getInputValue('movingDateFrom');
  const dateTo = getInputValue('movingDateTo');
  const sortBy = getInputValue('movingSortBy') || 'appointment_asc';
  const scheduleDate = getInputValue('movingScheduleDate');

  if (status) params.set('status', status);
  if (keyword) params.set('keyword', keyword);
  if (dateFrom) params.set('dateFrom', dateFrom);
  if (dateTo) params.set('dateTo', dateTo);
  if (sortBy) params.set('sortBy', sortBy);
  if (scheduleDate) params.set('scheduleDate', scheduleDate);
  return params;
}

async function refreshVisibleFreightRefunds(signal) {
  const visible=state.movingServicesById;
  const pending=[...visible.values()].filter(s=>s.freightRefunds?.some(entry=>['PENDING','REVIEW','FAILED'].includes(entry.status)));
  if(!pending.length)return;
  const version=movingQueryVersion,token=authToken;
  const params=movingListParameters(state.currentPage.moving||1);
  if(pending.length===1){
    params.set('serviceId',String(pending[0].id));
    params.set('page','1');
  }
  const {services}=await apiRequest('/admin/offline-services/moving?'+params,{signal});
  if(signal.aborted || token!==authToken || version!==movingQueryVersion || visible!==state.movingServicesById)return;
  for(const row of services){
    const current=visible.get(row.id);
    if(!current || !row.freightRefunds)continue;
    current.freightRefunds=row.freightRefunds;
    document.querySelectorAll('[data-moving-refunds="'+Number(row.id)+'"]').forEach(el=>{
      el.innerHTML=freightCancellationHistory(current.quoteDetails,row.freightRefunds);
    });
  }
}

async function loadMovingServices(page = 1,keepRoute=false) {
  const version=++movingQueryVersion;
  if(!keepRoute)clearDailyRoute();
  const routePanel=document.getElementById('dailyRoutePanel');
  if(routePanel)routePanel.hidden=!state.featureFlags.platformDeliveryEnabled;
  state.currentPage.moving = page;
  const params=movingListParameters(page);

  try {
    const data = await apiRequest(`/admin/offline-services/moving?${params.toString()}`);
    if(version!==movingQueryVersion)return;
    const services = data.services || [];
    setText('movingTotalCount', data.total || 0);
    state.movingServicesById = new Map(services.map((svc) => [Number(svc.id), svc]));

    if (!services.length) {
      setHtml('movingServicesList', '<div class="card text-center text-gray-500">暂无配送/搬运记录</div>');
      renderPagination('movingPagination', 1, 1, () => {});
      state.selectedMovingServiceId = null;
      renderMovingWorkflowPanel();
      updateSelectionCount();
      return;
    }

    setHtml(
      'movingServicesList',
      renderMovingServicesWithGrouping(services)
    );

    renderPagination('movingPagination', page, data.totalPages || 1, loadMovingServices);
    if (!state.movingServicesById.has(Number(state.selectedMovingServiceId || 0))) {
      state.selectedMovingServiceId = null;
    }
    renderMovingWorkflowPanel();
    updateSelectionCount();
  } catch (error) {
    showError(`加载搬运服务失败: ${error.message}`);
  }
}

function toggleMovingSelection(serviceId, checked) {
  if (checked) state.selectedMovingIds.add(serviceId);
  else state.selectedMovingIds.delete(serviceId);
  updateSelectionCount();
}

function toggleSelectAllMoving(checked) {
  document.querySelectorAll('.moving-checkbox').forEach((checkbox) => {
    checkbox.checked = checked;
    const card = checkbox.closest('.card');
    const title = card?.querySelector('p.font-semibold')?.textContent || '';
    const idMatch = title.match(/服务 #(\d+)/);
    if (!idMatch) return;
    const id = Number(idMatch[1]);
    if (checked) state.selectedMovingIds.add(id);
    else state.selectedMovingIds.delete(id);
  });
  updateSelectionCount();
}

function batchUpdateMovingStatus() {
  setMovingWorkflowMessage('info', '当前 V1 中搬运/配送记录为只读，不能批量修改状态。');
}

function updateMovingStatus() {
  setMovingWorkflowMessage('info', '当前 V1 中搬运/配送记录为只读，不能修改状态。');
}

async function loadStorageOrders(page = 1) {
  state.currentPage.storage = page;

  const params = new URLSearchParams({ page: String(page), limit: '10' });
  const status = getInputValue('storageStatus');
  const dateFrom = getInputValue('storageDateFrom');
  const dateTo = getInputValue('storageDateTo');

  if (status) params.set('status', status);
  if (dateFrom) params.set('dateFrom', dateFrom);
  if (dateTo) params.set('dateTo', dateTo);

  try {
    const data = await apiRequest(`/admin/offline-services/storage?${params.toString()}`);
    setText('storageTotalCount', data.total || 0);

    if (!data.orders?.length) {
      setHtml('storageOrdersList', '<div class="card text-center text-gray-500">暂无仓储订单</div>');
      renderPagination('storagePagination', 1, 1, () => {});
      updateSelectionCount();
      return;
    }

    setHtml(
      'storageOrdersList',
      data.orders
        .map((order) => {
          return `
            <div class="card">
              <div class="flex justify-between items-start mb-2">
                <div class="flex items-start gap-2">
                  <div>
                    <p class="font-semibold">仓储单 #${order.id} · ${escapeHtml(order.user?.nickname || '未知用户')}</p>
                    <p class="text-sm text-gray-700">仓库：${escapeHtml(order.storageLocation || '-')}</p>
                    <p class="text-sm text-gray-700">开始：${formatDate(order.storageStartDate)} · 约定月价：${formatMoney(order.monthlyFee)}</p>
                    ${order.convertedToSale?'<button type="button" class="btn-secondary" onclick="storageSaleDrafts('+Number(order.id)+')">查看货主上架资料</button><div id="storage-sale-'+Number(order.id)+'" role="status"></div>':''}
                    ${order.storageIntake?'<p>申请取件：'+escapeHtml(order.storageIntake.pickupAddress??'')+' · '+formatDate(order.storageIntake.pickupDate)+'</p>':''}
                  </div>
                </div>
                <span class="px-2 py-1 rounded text-xs ${
                  order.status === 'ACTIVE'
                    ? 'bg-green-100 text-green-700'
                    : order.status === 'COMPLETED'
                    ? 'bg-blue-100 text-blue-700'
                    : 'bg-amber-100 text-amber-700'
                }">${escapeHtml(order.custodyStatus || ({ACTIVE:"在库",COMPLETED:"已交接出库",EXPIRED:"仓期已到",CANCELED:"已取消"})[order.status] || adminLabel(order.status))}</span>
              </div>
              <div class="flex gap-2 flex-wrap">
                ${renderStorageActionButtons(order)}
              </div>
            </div>
          `;
        })
        .join('')
    );

    renderPagination('storagePagination', page, data.totalPages || 1, loadStorageOrders);
    updateSelectionCount();
  } catch (error) {
    showError(`加载仓储订单失败: ${error.message}`);
  }
}

function toggleStorageSelection(orderId, checked) {
  if (checked) state.selectedStorageIds.add(orderId);
  else state.selectedStorageIds.delete(orderId);
  updateSelectionCount();
}

function toggleSelectAllStorage(checked) {
  document.querySelectorAll('.storage-checkbox').forEach((checkbox) => {
    checkbox.checked = checked;
    const card = checkbox.closest('.card');
    const title = card?.querySelector('p.font-semibold')?.textContent || '';
    const idMatch = title.match(/仓储单 #(\d+)/);
    if (!idMatch) return;
    const id = Number(idMatch[1]);
    if (checked) state.selectedStorageIds.add(id);
    else state.selectedStorageIds.delete(id);
  });
  updateSelectionCount();
}

function batchUpdateStorageStatus() {
  showError('当前 V1 中仓储记录为只读，不能批量修改状态。');
}

function updateStorageStatus() {
  showError('当前 V1 中仓储记录为只读，不能修改状态。');
}

async function loadRecycleConsign() {
  try {
    const data = await apiRequest('/admin/offline-services/recycle-consign');

    const cards=(rows,render,empty)=>rows.map(r=>'<div class="card">'+render(r)+'</div>').join('')||'<p>'+empty+'</p>';
    for(const [kind,target,label] of [['STORE','storageCandidatesList','寄存候选单'],['CONSIGN','consignApplicationsList','寄卖单'],['BUYOUT','buyoutApplicationsList','回收单']]){
      setHtml(target,cards((data.queue||[]).filter(r=>r.kind===kind),r=>'<strong>'+label+' · '+escapeHtml(r.title)+'</strong><p>'+escapeHtml(r.reference)+' · '+escapeHtml(adminLabel(r.status))+'</p>','暂无'+label));
    }
    setHtml('recycleItemsList',cards(data.recycleItems||[],r=>'#'+Number(r.id)+' · '+escapeHtml(r.title),'暂无已回收商品'));
    const consignmentOrderHtml = (data.consignmentOrders || [])
      .map(
        (order) => `
          <div class="card">
            <p class="font-semibold">仓储单 #${order.id}</p>
            <p class="text-sm text-gray-700">用户：${escapeHtml(order.user?.nickname || '-')} (${escapeHtml(maskEmail(order.user?.email || '-'))})</p>
          </div>
        `
      )
      .join('');

    setHtml('consignmentOrdersList', consignmentOrderHtml || '<div class="card text-center text-gray-500">暂无寄卖授权订单</div>');

    const consignedItemsHtml = (data.consignedItems || [])
      .map(
        (item) => `
          <div class="card">
            <p class="font-semibold">#${item.id} · ${escapeHtml(item.title)}</p>
            <p class="text-sm text-gray-700">来源仓储单：${item.sourceStorageOrderId || '-'}</p>
            <p class="text-sm text-gray-700">状态：${escapeHtml(adminLabel(item.status))}</p>
          </div>
        `
      )
      .join('');

    setHtml('consignedItemsList', consignedItemsHtml || '<div class="card text-center text-gray-500">暂无寄卖商品</div>');
  } catch (error) {
    showError(`加载回收/寄卖失败: ${error.message}`);
  }
}

async function loadLogs(page = 1) {
  state.currentPage.logs = page;

  const params = new URLSearchParams({ page: String(page), limit: '20' });
  const action = getInputValue('logAction');
  const targetType = getInputValue('logTargetType');
  const adminId = getInputValue('logAdminId');
  const keyword = getInputValue('logKeyword');
  const dateFrom = getInputValue('logDateFrom');
  const dateTo = getInputValue('logDateTo');

  if (action) params.set('action', action);
  if (targetType) params.set('targetType', targetType);
  if (adminId) params.set('adminId', adminId);
  if (keyword) params.set('keyword', keyword);
  if (dateFrom) params.set('dateFrom', dateFrom);
  if (dateTo) params.set('dateTo', dateTo);

  try {
    const data = await apiRequest(`/admin/logs?${params.toString()}`);
    setText('logsTotalCount', data.total || 0);

    if (!data.logs?.length) {
      setHtml('logsList', '<tr><td colspan="5" class="td text-center text-gray-500">暂无日志</td></tr>');
      renderPagination('logsPagination', 1, 1, () => {});
      return;
    }

    setHtml(
      'logsList',
      data.logs
        .map((log) => {
          const campaign = log.targetType === 'LaunchCopy' ? window.ActivityCopyAdmin?.logEntry(log)
            : log.targetType === 'LaunchCampaign' ? campaignLogEntry(log) : null;
          const detailText = campaign ? escapeHtml(campaign.summary) : log.details ? renderLogDetailsSummary(log.details) : '<span class="text-gray-400">-</span>';
          return `
            <tr>
              <td class="td">${formatDateTime(log.createdAt)}</td>
              <td class="td">${escapeHtml(log.admin?.nickname || '-')}<br /><span class="text-xs text-gray-500">${escapeHtml(maskEmail(log.admin?.email || '-'))}</span></td>
              <td class="td">${escapeHtml(campaign?.action || log.action)}</td>
              <td class="td">${escapeHtml(campaign?.title || log.targetType || '-')} ${log.targetId ? `#${log.targetId}` : ''}</td>
              <td class="td text-xs break-all">${detailText}</td>
            </tr>
          `;
        })
        .join('')
    );

    renderPagination('logsPagination', page, data.totalPages || data.pagination?.totalPages || 1, loadLogs);
  } catch (error) {
    showError(`加载日志失败: ${error.message}`);
  }
}

const launchCampaignPath = '/admin/commercialization/launch-campaigns';
const campaignTypes = {
  posting: { title: '发布奖励', unit: '已占卖家名额', usage: 'launchPostingUsage',
    rule: '每人前 5 件依次奖励 A$1 至 A$5。连续上架满 5 天或提前付费成交，零元赠品除外。' },
  seller: { title: '卖家成交奖励', unit: '已计入成交', usage: 'launchSellerUsage',
    rule: '同一卖家本轮每完成 2 笔符合条件的付费交易，奖励 A$2 到余额。' },
  buyer: { title: '买家返券', unit: '已发商品券', usage: 'launchBuyerUsage',
    rule: '未用券的付费成交有验货照，任一方在 7 天内评价，返 A$2 商品券。每人每轮最多 3 张。' },
};
const campaignStatusLabels = { DRAFT:'未开启', SCHEDULED:'待开始', ACTIVE:'进行中', PAUSED:'已暂停', ENDED:'已结束' };
const campaignActions = {
  START:'定时开启', START_NOW:'立即开启', SAVE:'修改时间', PAUSE:'暂停', RESUME:'恢复', END:'结束', NEW_ROUND:'新建下一轮',
};
let launchCampaignView = null;

function campaignLogEntry(log) {
  const {kind, before, after} = log.details || {};
  const action = log.action?.replace(/^LAUNCH_CAMPAIGN_/, '');
  if (!campaignTypes[kind]?.title || !before || !after || !campaignActions[action]) return null;
  const when = c => [c.startsLocal,c.endsLocal].join(' 至 ').replaceAll('T',' ');
  const stateText = c => '第 ' + c.round + ' 轮 ' + campaignStatusLabels[c.status];
  const timing = action === 'SAVE' ? when(before) + ' → ' + when(after) : when(after);
  return { title: campaignTypes[kind].title, action: campaignActions[action],
    summary: stateText(before) + ' → ' + stateText(after) + ' · 计划时间（阿德莱德）' + timing };
}

function clearLaunchCampaigns() {
  if (launchCampaignView?.timer) clearTimeout(launchCampaignView.timer);
  launchCampaignView = null;
  const refresh = document.getElementById('launchCampaignRefresh');
  if (refresh) refresh.disabled = false;
  setHtml('launchCampaignCards', '');
  setText('launchCampaignUpdated', '');
  setText('launchWithdrawalUsage', '—');
}

function campaignViewCurrent(view) {
  return !!view && launchCampaignView === view && view.section === state.currentSection &&
    view.token === authToken && view.generation === adminResponseGeneration && view.adminId === adminUser?.id;
}

function availableCampaignActions(c, now) {
  switch (c.status) {
    case 'DRAFT':
      if (Date.parse(c.endsAt) <= now) return ['SAVE'];
      return Date.parse(c.startsAt) > now ? ['START','SAVE','START_NOW'] : ['START_NOW','SAVE'];
    case 'SCHEDULED': return ['START_NOW','SAVE','PAUSE','END'];
    case 'ACTIVE': return ['PAUSE','SAVE','END'];
    case 'PAUSED': return ['RESUME','SAVE','END'];
    case 'ENDED': return ['NEW_ROUND'];
    default: return [];
  }
}

function renderCampaignCard(kind, data) {
  const c = data.campaigns[kind], quota = data[kind], type = campaignTypes[kind];
  const actions = availableCampaignActions(c, Date.parse(data.serverTime));
  const button = (action, i) => {
    const style = action === 'END' ? 'campaign-end' : i === 0 ? 'btn-dark' : 'campaign-edit';
    return `<button type="button" class="${style}" data-action="${action}"
      onclick="editLaunchCampaign('${kind}', '${action}')">${campaignActions[action]}</button>`;
  };
  const date = value => escapeHtml(value.replace('T',' '));
  const expiredDraft = c.status === 'DRAFT' && actions.length === 1;
  const full = quota.used >= quota.limit ? '（已满）' : '';
  return `<article class="campaign-card" data-kind="${kind}" data-status="${escapeHtml(c.status)}" aria-label="${type.title}">
    <div class="campaign-heading"><h4>${type.title}<small>第 ${Number(c.round)} 轮</small></h4>
      <span class="campaign-status">${campaignStatusLabels[c.status]}</span></div>
    <p class="campaign-rule">${type.rule}</p>
    <div class="campaign-quota"><div class="campaign-row"><span>${type.unit}</span>
      <strong id="${type.usage}">${Number(quota.used)} / ${Number(quota.limit)}${full}</strong></div>
      <progress value="${Number(quota.used)}" max="${Number(quota.limit)}" aria-label="${type.unit}"></progress>
    </div>
    <div class="campaign-dates">
      <div class="campaign-row"><span>计划开始</span><time>${date(c.startsLocal)}</time></div>
      <div class="campaign-row"><span>计划截止</span><time>${date(c.endsLocal)}</time></div>
      ${c.endedAt && c.endedAt !== c.endsAt ? `<div class="campaign-row"><span>实际结束</span><time>${escapeHtml(formatDateTime(c.endedAt,'Australia/Adelaide'))}</time></div>` : ''}
    </div>
    ${expiredDraft ? '<p class="campaign-warning">原截止时间已过，请先修改时间。</p>' : ''}
    <div class="campaign-actions">${actions.map(button).join('')}</div>
  </article>`;
}

async function loadLaunchCampaigns(overview) {
  if (launchCampaignView?.busy) return;
  clearLaunchCampaigns();
  const view = launchCampaignView = { section:state.currentSection, token:authToken, adminId:adminUser?.id,
    generation:adminResponseGeneration, busy:false };
  setText('launchCampaignCards','正在读取优惠活动…');
  try {
    const initial = await overview;
    if (!campaignViewCurrent(view)) return;
    const data = initial?.campaigns ? initial : await apiRequest(launchCampaignPath);
    if (!campaignViewCurrent(view)) return;
    const now = Date.parse(data.serverTime);
    const kinds = Object.keys(campaignTypes);
    if (!Number.isFinite(now) || kinds.some(kind => !Number.isInteger(data.campaigns?.[kind]?.revision) ||
        !campaignStatusLabels[data.campaigns[kind].status] || !data[kind]?.limit)) throw new Error('无法核实活动状态');
    const html = kinds.map(kind => renderCampaignCard(kind, data)).join('');
    view.data = data;
    setHtml('launchCampaignCards',html);
    setText('launchCampaignUpdated','更新于 ' + formatDateTime(data.serverTime,'Australia/Adelaide'));
    if (data.withdrawal) setText('launchWithdrawalUsage', data.withdrawal.used + ' / ' + data.withdrawal.limit);
    const boundaries = kinds.flatMap(kind => {
      const c = data.campaigns[kind];
      return c.status === 'ENDED' ? [] : [Date.parse(c.startsAt), Date.parse(c.endsAt)];
    }).filter(time => time > now);
    if (boundaries.length) {
      view.timer = setTimeout(() => {
        if (!campaignViewCurrent(view)) return;
        if (view.busy) view.refreshPending = true;
        else loadLaunchCampaigns();
      }, Math.min(2147483000, Math.min(...boundaries) - now + 200));
    }
  } catch (error) {
    if (campaignViewCurrent(view)) setText('launchCampaignCards', '活动状态加载失败，请点「刷新活动」重试。');
  }
}

function campaignDialog(kind, action, c) {
  const title = campaignTypes[kind].title;
  const timing = c.startsLocal.replace('T',' ') + ' 至 ' + c.endsLocal.replace('T',' ');
  const explanation = {
    START: '到设定时间自动开启。若确认时开始时间已过，将从确认时起计入。',
    START_NOW: '确认后立即计入新资格，原计划开始时间将更新为现在。不会补算之前的发布或成交。',
    SAVE: c.status === 'DRAFT' ? '保存后仍未开启，请再选择立即开启或定时开启。'
      : c.status === 'PAUSED' ? '保存后仍保持暂停，恢复后按新时间执行。'
      : '保存后立即按新时间执行。开始时间改到未来会停止新参与，到时自动开启。不会追溯补算。',
    PAUSE: '暂停后不再计入新资格，已有资格和已用名额保留。到截止时间仍会自动结束。',
    RESUME: '沿用本轮名额和截止时间。若开始时间还没到，将按计划开启。暂停期间的发布或成交不补算。',
    END: '立即结束本轮，结束后无法恢复。已有资格继续按规则结算，已发的券仍按原有效期使用。',
    NEW_ROUND: '新一轮名额、每人上限和成交计数重新计算。默认预填 30 天，创建后可修改时间，需另行开启。',
  };
  return {
    title: title + ' · ' + campaignActions[action],
    subtitle: '第 ' + c.round + ' 轮 · 阿德莱德时间',
    presentation: 'modal',
    confirmText: action === 'SAVE' ? '保存时间' : '确认' + campaignActions[action],
    confirmVariant: action === 'END' ? 'danger' : 'dark',
    bodyHtml: `<p class="text-sm text-slate-700">${escapeHtml(explanation[action])}</p>` +
      (action === 'NEW_ROUND' || action === 'SAVE' ? '' : `<p class="mt-3 text-sm text-slate-600">原计划 ${escapeHtml(timing)}</p>`),
    fields: action === 'SAVE' ? [
      {type:'datetime-local', name:'startsLocal', label:'开始时间', value:c.startsLocal, required:true},
      {type:'datetime-local', name:'endsLocal', label:'截止时间', value:c.endsLocal, required:true,
        helperText:'截止时刻起停止计入。若要包含一整天，请填次日 00:00。'},
    ] : [],
    validate: action === 'SAVE' ? values => values.endsLocal <= values.startsLocal ? '截止时间必须晚于开始时间。' : '' : undefined,
  };
}

async function editLaunchCampaign(kind, action) {
  const view = launchCampaignView;
  if (!campaignViewCurrent(view) || !view.data || view.busy || state.currentSection !== 'commercialization') return;
  const c = view.data.campaigns[kind];
  if (!c || !availableCampaignActions(c, Date.parse(view.data.serverTime)).includes(action)) return;
  view.busy = true;
  let submitted = false;
  try {
    const result = await openAdminDialog(campaignDialog(kind, action, c));
    if (!campaignViewCurrent(view) || !result.confirmed) return;
    submitted = true;
    document.querySelectorAll('#launchCampaignCards button,#launchCampaignRefresh').forEach(button => {button.disabled = true;});
    const updated = await apiRequest(launchCampaignPath + '/' + kind, {
      method:'POST', body:JSON.stringify({action, revision:c.revision, ...(action === 'SAVE' ? result.values : {})}),
    });
    if (!campaignViewCurrent(view)) return;
    showSuccess(campaignTypes[kind].title + '已更新 · ' + campaignStatusLabels[updated.status]);
  } catch (error) {
    if (campaignViewCurrent(view)) showError(error.status && error.status < 500 ? error.message : '未能确认操作结果，请核对最新活动状态。');
  } finally {
    if (campaignViewCurrent(view)) {
      view.busy = false;
      document.querySelectorAll('#launchCampaignCards button,#launchCampaignRefresh').forEach(button => {button.disabled = false;});
      if (submitted || view.refreshPending) await loadLaunchCampaigns();
    }
  }
}

async function loadCommercializationSection() {
  await loadFeatureFlags();
  if (state.currentSection !== 'commercialization') return;
  await Promise.all([
    loadLaunchCampaigns(loadCommercializationOverview()),
    loadPinOrders(1),
    loadMemberships(1),
    loadRewardRecords(1),
  ]);
}

function renderNonProductionIncome(data, business = false) {
  const label = value => value ? '沙盒与演示 ' + formatMoney(value) + '（未计入收入）' : '';
  setText(business ? 'bizSandboxPinRevenue' : 'sandboxPinRevenue', label(data.sandboxPinRevenue));
  setText(business ? 'bizSandboxMembershipRevenue' : 'sandboxMembershipRevenue', label(data.sandboxMembershipRevenue));
  setText(business ? 'bizUnverifiedEnvironmentAmount' : 'unverifiedEnvironmentAmount', data.unverifiedEnvironmentAmount
    ? '置顶与会员渠道环境待核对 ' + formatMoney(data.unverifiedEnvironmentAmount) + '（未计入收入）' : '');
}

function paymentEnvironmentLabel(row) {
  return row.paymentEnvironment === 'SANDBOX' && row.amount ? ' · 沙盒或演示，未计入收入' :
    row.paymentEnvironment === 'UNVERIFIED' ? ' · 渠道环境待核对，未计入收入' : '';
}

async function loadCommercializationOverview() {
  const quotaFields = { buyer: 'launchBuyerUsage', seller: 'launchSellerUsage', withdrawal: 'launchWithdrawalUsage' };
  if (!launchCampaignView) for (const id of Object.values(quotaFields)) setText(id, '—');
  try {
    const data = await apiRequest('/admin/commercialization/overview');
    setText('bizPinnedItems', data.pinnedItems || 0);
    setText('bizPinRevenue', formatMoney(data.pinRevenue || 0));
    renderNonProductionIncome(data, true);
    setText('bizMembershipRevenue', formatMoney(data.membershipRevenue || 0));
    setText('bizActiveMembers', data.activeMembershipUsers || 0);
    setText('bizPendingOrders', data.pendingFeatureOrders || 0);
    setText('bizRewardsCount', data.rewardsCount || 0);
    if (!launchCampaignView) for (const [key, id] of Object.entries(quotaFields)) {
      const quota = data.launchQuotas?.[key];
      setText(id, quota ? `${quota.used} / ${quota.limit}${quota.used >= quota.limit ? '（名额已用完）' : ''}` : '暂时无法核对');
    }
    return data.launchQuotas;
  } catch (error) {
    showError(`加载商业化总览失败: ${error.message}`);
  }
}

let pinOrderView=null;
const pinOrderActions=new Map();
function pinOrderViewCurrent(view){
  return !!view && pinOrderView===view && view.generation===adminResponseGeneration &&
    view.token===authToken && view.adminId===adminUser?.id && view.section===state.currentSection;
}
function commercialRefundLabel(row) {
  if (row?.refundReview === true || row?.status === 'REFUND_REVIEW') return '退款待核查';
  return row?.status === 'REFUNDED' ? '已退款' : '';
}
function commercialRefundBadge(row) {
  const label = commercialRefundLabel(row);
  return label && formatStatusBadge(label, label === '已退款' ? 'default' : 'warning');
}
function canAdjustPaidPin(order) {
  return order?.status === 'PAID' && !commercialRefundLabel(order) && order.canAdjustPin === true &&
    Number.isFinite(Date.parse(order.item?.pinnedAt));
}
function manualPinPaymentAllowed(order){
  return order?.status==='PENDING' && !commercialRefundLabel(order) && order.manualPaymentAllowed===true && !order.deliveryPending && paymentsAreEnabled();
}
async function loadPinOrders(page = 1) {
  state.currentPage.pinOrders = page;
  const view=pinOrderView={generation:adminResponseGeneration,token:authToken,adminId:adminUser?.id,
    section:state.currentSection,orders:new Map()};
  setHtml('pinOrdersList','');

  const params = new URLSearchParams({ page: String(page), limit: '8' });
  const search = getInputValue('pinOrderSearch');
  const status = getInputValue('pinOrderStatus');
  if(status==='EXCEPTIONS') {
    params.set('range',getInputValue('dashboardRange') || 'today');
    for(const [key,input] of [['dateFrom','dashboardDateFrom'],['dateTo','dashboardDateTo']]) {
      if(getInputValue(input))params.set(key,getInputValue(input));
    }
  }
  if (search) params.set('search', search);
  if (status) params.set('status', status);

  try {
    const data = await apiRequest(`/admin/commercialization/pin-orders?${params.toString()}`);
    if(!pinOrderViewCurrent(view))return;
    setText('pinOrdersTotalCount', data.total || 0);

    if (!data.items?.length) {
      setHtml('pinOrdersList', '<div class="text-gray-500 text-sm">暂无置顶订单</div>');
      renderPagination('pinOrdersPagination', 1, 1, () => {});
      return;
    }

    view.orders=new Map(data.items.map(order=>[order.id,order]));
    setHtml(
      'pinOrdersList',
      data.items
        .map((order) => {
          const statusType = order.status === 'PAID' ? 'success' : order.status === 'PENDING' ? 'warning' : 'default';
          const refund = commercialRefundBadge(order);
          return `
            <div class="border rounded p-3">
              <div class="flex justify-between items-start gap-2 mb-1">
                <p class="font-semibold">#${order.id} · ${escapeHtml(order.packageName || order.packageCode)}</p>
                ${refund || formatStatusBadge(order.status, statusType)}
              </div>
              <p class="text-xs text-gray-600">用户：${escapeHtml(order.user?.nickname || maskEmail(order.user?.email) || `#${order.user?.id || '-'}`)}</p>
              <p class="text-xs text-gray-600">商品：${escapeHtml(order.item?.title || `#${order.item?.id || '-'}`)}</p>
              <p class="text-xs text-gray-600">金额：${formatMoney(order.amount)} · 时长：${order.durationHours || 0}h${paymentEnvironmentLabel(order)}</p>
              <p class="text-xs text-gray-600">创建：${formatDateTime(order.createdAt)} · ${refund ? '原定到期' : '到期'}：${formatDateTime(order.expectedExpiresAt)}</p>
              ${order.status==='PAID'?'<p class="text-xs">收款：'+(order.paymentDateMissing?'日期待核对':formatDateTime(order.paidAt))+'</p>':''}
              <div class="flex gap-2 mt-2 flex-wrap">
                ${manualPinPaymentAllowed(order) ? `
                <button type="button" aria-label="确认置顶订单 ${order.id} 支付" onclick="updatePinOrder(${order.id}, 'CONFIRM')" class="action-btn action-btn-green">确认支付</button>
                <button type="button" aria-label="将置顶订单 ${order.id} 标记失败" onclick="updatePinOrder(${order.id}, 'FAIL')" class="action-btn action-btn-red">标记失败</button>
                ` : !refund && order.deliveryPending?'<span>Apple 已核实，权益待恢复。请核对原单，不要重复购买。</span>':'<span class="text-xs text-gray-500">历史支付记录只读</span>'}
                ${canAdjustPaidPin(order) ? `
                <p class="text-xs w-full">当前置顶至 ${formatDateTime(order.item.pinnedAt)}。取消仅移除本单时长，不退款。</p>
                <button type="button" aria-label="取消置顶订单 ${order.id}" onclick="updatePinOrder(${order.id}, 'CANCEL_PIN', ${Date.parse(order.item.pinnedAt)}, ${Date.parse(order.appliedBaseFrom)})" class="action-btn action-btn-red">取消本单置顶</button>
                <button type="button" aria-label="将置顶订单 ${order.id} 延长 24 小时" onclick="updatePinOrder(${order.id}, 'EXTEND_24H', ${Date.parse(order.item.pinnedAt)})" class="action-btn action-btn-blue">延长24小时</button>
                ` : !refund && order.status === 'PAID' ? '<span class="text-xs text-gray-500">该笔权益已结束或已被后续调整覆盖</span>' : ''}
              </div>
            </div>
          `;
        })
        .join('')
    );

    renderPagination('pinOrdersPagination', page, data.totalPages || 1, loadPinOrders);
  } catch (error) {
    if(!pinOrderViewCurrent(view))return;
    showError(`加载置顶订单失败: ${error.message}`);
  }
}

async function updatePinOrder(orderId, action, expiresAt, baseFrom) {
  const manual=['CONFIRM','FAIL','CANCEL'].includes(action);
  if (manual && !paymentsAreEnabled()) {
    showError(paymentsUnavailableMessage);
    return;
  }
  const view=pinOrderView,order=view?.orders.get(orderId);
  const allowed=()=>pinOrderViewCurrent(view) && !!view.token && (manual?manualPinPaymentAllowed(order):
    ['CANCEL_PIN','EXTEND_24H'].includes(action) && canAdjustPaidPin(order) &&
    Date.parse(order.item?.pinnedAt)===expiresAt);
  if(!allowed()){showError('置顶订单状态或操作权限已变化，请刷新原单核对。');return;}
  if(pinOrderActions.has(orderId))return;
  const actionLabel = pinOrderActionLabel(action);
  const expectedPinnedAt = Number.isFinite(expiresAt) ? new Date(expiresAt).toISOString() : undefined;
  const change = action === 'CANCEL_PIN' ? (baseFrom > Date.now() ? '保留至 ' + formatDateTime(baseFrom) : '立即结束') :
    action === 'EXTEND_24H' ? '延长至 ' + formatDateTime(expiresAt + 86400000) : '';
  if (change && !expectedPinnedAt) { showError('请刷新置顶订单后操作。'); return; }
  const impact = change ? `。原截止 ${formatDateTime(expectedPinnedAt)}，${change}。付款记录不变，不退款。` : '';
  pinOrderActions.set(orderId,view);
  try {
    const reason = await promptReason(`置顶订单 #${orderId} · ${actionLabel}`, true);
    if (reason === null || !allowed()) return;
    if (!(await confirmCriticalAction(`置顶订单 #${orderId} · ${actionLabel}${impact}`, reason)) || !allowed()) return;
    await apiRequest(`/admin/commercialization/pin-orders/${orderId}`, {
      method: 'PATCH',
      body: JSON.stringify({ action, reason, expectedPinnedAt }),
    });
    if(!pinOrderViewCurrent(view))return;
    await loadPinOrders(state.currentPage.pinOrders);
    if(view.generation===adminResponseGeneration && view.token===authToken)await loadCommercializationOverview();
  } catch (error) {
    if(!pinOrderViewCurrent(view))return;
    showError(`置顶订单操作失败: ${error.message}`);
    if(error.code==='APPLE_VERIFICATION_REQUIRED' || error.status===409)await loadPinOrders(state.currentPage.pinOrders);
  } finally {
    if(pinOrderActions.get(orderId)===view)pinOrderActions.delete(orderId);
  }
}

async function loadMemberships(page = 1) {
  state.currentPage.memberships = page;
  const params = new URLSearchParams({ page: String(page), limit: '8' });
  const search = getInputValue('membershipSearch');
  const status = getInputValue('membershipStatus');
  if (search) params.set('search', search);
  if (status) params.set('status', status);

  const current = beginAdminList('memberships',params);
  try {
    const data = await apiRequest(`/admin/commercialization/memberships?${params.toString()}`);
    if (!current()) return;
    setText('membershipsTotalCount', data.total || 0);

    if (!data.items?.length) {
      setHtml('membershipsList', '<div class="text-gray-500 text-sm">暂无会员记录</div>');
      renderPagination('membershipsPagination', 1, 1, () => {});
      return;
    }

    setHtml(
      'membershipsList',
      data.items
        .map(
          (item) => `
          <div class="border rounded p-3">
            <div class="flex justify-between items-start gap-2">
              <p class="font-semibold">订单 #${item.id} · 用户 #${item.user?.id || '-'}</p>
              ${commercialRefundBadge(item) || formatStatusBadge(item.isActive ? 'active' : 'inactive', item.isActive ? 'success' : 'default')}
            </div>
            <p class="text-xs text-gray-600">用户：${escapeHtml(item.user?.nickname || maskEmail(item.user?.email) || '-')}</p>
            <p class="text-xs text-gray-600">来源：${escapeHtml(item.source || '-')} · 金额：${formatMoney(item.amount)}${paymentEnvironmentLabel(item)}</p>
            ${item.status==='PAID'?'<p class="text-xs">收款：'+(item.paymentDateMissing?'日期待核对':formatDateTime(item.paidAt))+'</p>':''}
            <p class="text-xs text-gray-600">开始：${formatDateTime(item.startAt)} · ${commercialRefundLabel(item) ? '原定到期' : '到期'}：${formatDateTime(item.expiresAt)}</p>
          </div>
        `
        )
        .join('')
    );

    renderPagination('membershipsPagination', page, data.totalPages || 1, loadMemberships);
  } catch (error) {
    if (current()) showError(`加载会员记录失败: ${error.message}`);
  }
}

async function openGrantMembershipPrompt() {
  if (!membershipGrantsAllowed()) return showError('本版本暂未开放月卡。');
  const userId = Number((await promptText('输入用户ID：', '', {
    title: '赠送会员（不收款）',
    label: '用户ID',
    confirmText: '继续',
    confirmVariant: 'dark',
  })) || 0);
  if (!userId) return;
  let mode = 'CONFIRM';
  if (paymentsAreEnabled()) {
    const modeInput = await promptText('发放方式（立即发放 / 待处理）', '立即发放', {
      title: '赠送会员（不收款）', label: '发放方式', confirmText: '继续', confirmVariant: 'dark',
    });
    if (modeInput === null) return;
    mode = normalizeMembershipGrantMode(modeInput);
  }
  const reason = await promptReason('赠送会员原因（不收款）', true);
  if (reason === null) return;

  try {
    await apiRequest('/admin/commercialization/memberships/grant', {
      method: 'POST',
      body: JSON.stringify({ userId, mode, reason }),
    });
    showSuccess('会员发放成功');
    await loadMemberships(state.currentPage.memberships);
    await loadCommercializationOverview();
  } catch (error) {
    showError(`发放会员失败: ${error.message}`);
  }
}

async function loadRewardRecords(page = 1) {
  state.currentPage.rewardRecords = page;
  const params = new URLSearchParams({ page: String(page), limit: '8' });
  const current = beginAdminList('rewardRecords',params);
  try {
    const data = await apiRequest(`/admin/commercialization/rewards?${params.toString()}`);
    if (!current()) return;
    setText('rewardRecordsTotalCount', data.total || 0);
    if (!data.items?.length) {
      setHtml('rewardRecordsList', '<div class="text-gray-500 text-sm">暂无奖励记录</div>');
      renderPagination('rewardRecordsPagination', 1, 1, () => {});
      return;
    }

    setHtml(
      'rewardRecordsList',
      data.items
        .map(
          (item) => `
          <div class="border rounded p-3">
            <div class="flex justify-between items-start gap-2">
              <p class="font-semibold">奖励 #${item.id} · ${escapeHtml(item.rewardType || '-')}</p>
              <p class="text-xs text-gray-500">${formatDateTime(item.createdAt)}</p>
            </div>
            <p class="text-xs text-gray-600">反馈：#${item.feedbackId} · 用户：#${item.userId || '-'}</p>
            <p class="text-xs text-gray-600">奖励值：${escapeHtml(item.rewardValue || '-')} · 管理员：${escapeHtml(item.admin?.nickname || maskEmail(item.admin?.email) || '-')}</p>
            <p class="text-xs text-gray-600">备注：${escapeHtml(item.note || '-')}</p>
          </div>
        `
        )
        .join('')
    );
    renderPagination('rewardRecordsPagination', page, data.totalPages || 1, loadRewardRecords);
  } catch (error) {
    if (current()) showError(`加载奖励记录失败: ${error.message}`);
  }
}

let balanceRewardBusy = null;
async function grantBalanceReward(userId, token) {
  if (balanceRewardBusy || !token || token !== authToken || !paymentsAreEnabled()) return;
  if (!Number.isSafeInteger(adminUser?.id) || !Number.isSafeInteger(userId) || userId <= 0) {
    showError('请核对管理员登录状态和收款用户编号。');
    return;
  }
  const attempt=balanceRewardBusy={adminId:adminUser.id,generation:adminResponseGeneration};
  const current=()=>balanceRewardBusy===attempt && token===authToken &&
    adminUser?.id===attempt.adminId && adminResponseGeneration===attempt.generation;
  const slot = `reown.balanceReward.${attempt.adminId}.${userId}`;
  let original;
  try {
    // Persist before the first POST so reloading this tab cannot turn a lost receipt into a second credit.
    const saved = sessionStorage.getItem(slot);
    if (saved) {
      original = JSON.parse(saved);
    } else {
      const value = await promptText('请输入余额奖励金额（澳元）', '', {
        title: '发放余额奖励', label: '金额（A$）', confirmText: '继续',
      });
      if (!current() || value === null) return;
      const rewardValue = value.trim();
      if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(rewardValue) || Number(rewardValue) <= 0) {
        showError('请输入正数金额，最多保留两位小数。');
        return;
      }
      const reason = await promptReason('余额奖励发放原因', true);
      if (!current() || reason === null) return;
      original = { requestKey: crypto.randomUUID(), rewardValue, reason };
    }
    const action = saved ? '重试上次未收到回执的申请，已发放的奖励不会重复入账' : '发放余额奖励';
    if (!(await confirmCriticalAction(`${action} · 用户 #${userId} · ${formatMoney(original.rewardValue)}`, original.reason))) return;
    if (!current() || !paymentsAreEnabled()) return;
    sessionStorage.setItem(slot, JSON.stringify(original));
    const result = await apiRequest('/admin/commercialization/rewards/grant', {
      method: 'POST',
      body: JSON.stringify({
        userId, rewardType: 'BALANCE', source: 'admin_dashboard',
        requestKey: original.requestKey, rewardValue: original.rewardValue, reason: original.reason,
      }),
    });
    if(!current())return;
    const receipt=result?.payload;
    if(result?.success!==true || receipt?.requestKey!==original.requestKey ||
       receipt.amount!==Number(original.rewardValue) || !Number.isSafeInteger(receipt.walletLogId) ||
       receipt.walletLogId<=0 || typeof receipt.replayed!=='boolean')throw new Error('未收到对应的奖励回执。');
    sessionStorage.removeItem(slot);
    showSuccess(receipt.replayed ? '已核对原奖励，余额未重复增加。' : '余额奖励已发放。');
    await Promise.allSettled([loadRewardRecords(state.currentPage.rewardRecords), loadCommercializationOverview()]);
  } catch (error) {
    if (!current()) return;
    if (['INVALID_REWARD_AMOUNT', 'INVALID_REWARD_KEY', 'REWARD_ACCOUNT_UNAVAILABLE'].includes(error.code)) {
      sessionStorage.removeItem(slot);
      showError(error.message);
    } else if (error.code === 'REWARD_KEY_CONFLICT') {
      showError(error.message);
    } else {
      showError('余额奖励未能核实。请在本页为同一用户重试原申请，并核对回执。');
    }
  } finally {
    if(balanceRewardBusy===attempt)balanceRewardBusy=null;
  }
}

async function openGrantRewardPrompt() {
  const token = authToken;
  const generation=adminResponseGeneration,adminId=adminUser?.id;
  const current=()=>generation===adminResponseGeneration && token===authToken && adminId===adminUser?.id;
  const userId = Number((await promptText('输入用户ID：', '', {
    title: '发放奖励',
    label: '用户ID',
    confirmText: '继续',
    confirmVariant: 'dark',
  })) || 0);
  if (!current() || !userId) return;
  const options = ['置顶', ...(membershipGrantsAllowed() ? ['会员30天'] : []), '积分'];
  const rewardInput = await promptText('奖励类型（' + options.join(' / ') + (paymentsAreEnabled() ? ' / 余额）' : '，余额暂未开放）'), '置顶', {
    title: '发放奖励',
    label: '奖励类型',
    confirmText: '继续',
    confirmVariant: 'dark',
  });
  if (!current() || rewardInput === null) return;
  const rewardType = normalizeRewardType(rewardInput);
  if (rewardType === 'MEMBERSHIP_30D' && !membershipGrantsAllowed()) return showError('本版本暂未开放月卡。');
  if (!rewardType) return;
  if (rewardType === 'BALANCE' && !paymentsAreEnabled()) {
    showError(paymentsUnavailableMessage);
    return;
  }
  if (rewardType === 'BALANCE') return grantBalanceReward(userId, token);
  if (!['PIN_CREDIT','POINTS','MEMBERSHIP_30D'].includes(rewardType)) {
    showError('暂不支持该奖励类型，请从提示中的选项选择。');
    return;
  }
  const rewardValue = rewardType === 'MEMBERSHIP_30D' ? '30' : await promptText(
    rewardType === 'PIN_CREDIT' ? '本人在售商品的置顶小时数（24 或 72）' : '积分数量（仅计入积分记录）',
    rewardType === 'PIN_CREDIT' ? '24' : '100', {
    title: '发放奖励',
    label: '奖励值',
    required: false,
    confirmText: '继续',
    confirmVariant: 'dark',
  });
  if (!current() || rewardValue === null) return;
  if (rewardType === 'PIN_CREDIT' && !/^(24|72)h?$/i.test(rewardValue.trim())) {
    showError('置顶时长仅支持 24 或 72 小时。');
    return;
  }
  const reason = await promptReason('奖励发放原因', true);
  if (!current() || reason === null) return;

  try {
    await apiRequest('/admin/commercialization/rewards/grant', {
      method: 'POST',
      body: JSON.stringify({
        userId,
        rewardType,
        rewardValue,
        reason,
        source: 'admin_dashboard',
      }),
    });
    if (!current()) return;
    showSuccess('奖励发放成功');
    await loadRewardRecords(state.currentPage.rewardRecords);
    await loadCommercializationOverview();
  } catch (error) {
    if(current())showError(`奖励发放失败: ${error.message}`);
  }
}


function withdrawalStatusLabel(status) {
  switch (String(status || '').trim().toUpperCase()) {
    case 'PENDING':
      return '待处理';
    case 'PAID':
      return '已打款';
    case 'REJECTED':
      return '已驳回';
    case 'FAILED':
      return '失败';
    default:
      return String(status || '-');
  }
}

const supplementStatusText = {
  RESERVED: '待确认收货',
  PENDING_REVIEW: '待人工复核',
  APPROVED: '已入卖家账户',
  REFUNDED: '已退回',
  RECOVERY_REQUIRED: '已退款，卖家补差待追回',
};

const supplementRefundReasons = [
  { value: '', label: '请选择已核实的退款依据' },
  { value: 'DELIVERY_DAMAGE', label: '已核实配送损坏' },
  { value: 'NOT_AS_DESCRIBED', label: '已核实商品与约定严重不符' },
  { value: 'STATUTORY_REMEDY', label: '按适用法定权利处理' },
];

function supplementDueMessage(row) {
  if (!row.reviewDueAt || typeof row.reviewDueAt !== 'string') return '';
  const date = new Date(row.reviewDueAt);
  if (!Number.isFinite(date.getTime())) return '';
  const local = new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Australia/Adelaide',
  }).format(date);
  return `<p class="text-xs ${row.reviewOverdue ? 'font-semibold text-red-700' : 'text-slate-500'}">
    ${row.reviewOverdue ? '补差复核已逾期 · ' : ''}复核截止 ${escapeHtml(local)}（阿德莱德时间）
  </p>`;
}

let supplementReminderTimer;
let supplementReminderRequest = 0;
function renderSupplementReminderCount(count) {
  const badge = document.getElementById('supplementReminderBadge');
  const banner = document.getElementById('supplementReminderBanner');
  if (badge) {
    badge.hidden = !count;
    badge.textContent = count ? `${count} 逾期` : '';
  }
  if (banner) {
    banner.hidden = !count;
    banner.textContent = count ? `有 ${count} 笔卖家补差已逾期。请在下方待复核队列优先核对。` : '';
  }
}

async function refreshSupplementReminderCount() {
  if (!authToken || !adminUser) return;
  const token = authToken, request = ++supplementReminderRequest;
  const current = () => token === authToken && request === supplementReminderRequest;
  try {
    const result = await apiRequest('/admin/supplement-reminders');
    if (current()) renderSupplementReminderCount(Number.isSafeInteger(result.count) && result.count > 0 ? result.count : 0);
  } catch (error) {
    if (current() && [401, 403, 404].includes(error.status)) renderSupplementReminderCount(0);
  }
}

function startSupplementReminderRefresh() {
  clearSupplementReminderRefresh();
  void refreshSupplementReminderCount();
  supplementReminderTimer = window.setInterval?.(() => { if (!document.hidden) void refreshSupplementReminderCount(); }, 60_000);
}

function clearSupplementReminderRefresh() {
  ++supplementReminderRequest;
  if (supplementReminderTimer !== undefined) window.clearInterval?.(supplementReminderTimer);
  supplementReminderTimer = undefined;
  renderSupplementReminderCount(0);
}

async function loadSupplementReviewQueues() {
  await Promise.all([loadOrderSupplements(), loadConsignmentSupplements(), refreshSupplementReminderCount()]);
}

async function loadOrderSupplements(page = 1) {
  const token = authToken;
  const params = new URLSearchParams({ page: String(page), status: getInputValue('supplementStatus') || 'PENDING_REVIEW' });
  const orderId = getInputValue('supplementOrderId');
  if (orderId) params.set('orderId', orderId);
  const host = document.getElementById('orderSupplementRows');
  if (!host) return;
  host.textContent = '正在读取…';
  try {
    const result = await apiRequest(`/admin/order-supplements?${params}`);
    if (token !== authToken || state.currentSection !== 'orderSupplements') return;
    const items = result.items || [];
    const money = cents => formatMoney(Number(cents) / 100);
    host.innerHTML = items.map(row => `
      <article class="border rounded p-3 bg-white">
        <p class="font-semibold">订单 #${Number(row.orderId)} · ${escapeHtml(row.order?.item?.title || '商品')}</p>
        <p class="text-sm">${escapeHtml(supplementStatusText[row.status] || row.status)} · 卖家 #${Number(row.order?.sellerId)}</p>
        <p class="text-sm">商品 ${money(row.grossCents)} · 买家线下实付 ${money(row.cashCents)} · 补差 ${money(row.supplementCents)}</p>
        <p class="text-xs text-slate-500">券 ${money(row.couponCents)}${row.instantDiscountCents ? ' · 立减 '+money(row.instantDiscountCents) : ''} · 余额 ${money(row.rewardCents)} · 收货 ${row.receiptConfirmedAt ? formatDateTime(row.receiptConfirmedAt) : '待确认'}</p>
        ${row.status === 'PENDING_REVIEW' ? supplementDueMessage(row) : ''}
        ${row.refundReason ? `<p class="text-xs text-slate-500">退款依据 · ${escapeHtml(supplementRefundReasons.find(reason => reason.value === row.refundReason)?.label || row.refundReason)}</p>` : ''}
        ${row.reviewNote ? `<p class="text-xs text-slate-500">${escapeHtml(row.reviewNote)}</p>` : ''}
        <div class="flex flex-wrap gap-2 mt-2">
          ${row.status === 'PENDING_REVIEW' ? '<button data-action="APPROVE" class="action-btn action-btn-green">通过并入账</button>' : ''}
          ${row.order?.paidAt && row.order.status === 'COMPLETED' && !row.receiptConfirmedAt
            && row.status === 'RESERVED' ? '<button data-action="CONFIRM_RECEIPT" class="action-btn action-btn-dark">核实已收货，送补差复核</button>' : ''}
          ${row.order?.paidAt && row.order.status === 'CANCELED' && !row.receiptConfirmedAt && !row.order.completedAt
            && row.status === 'RESERVED' ? '<button data-action="REFUND" class="action-btn action-btn-dark">核对取消单付款并释放抵扣</button>' : ''}
        </div>
      </article>`).join('');
    if (!items.length) host.textContent = '暂无符合筛选条件的订单。';
    Array.from(host.children).forEach((article, index) => {
      article.querySelectorAll('button[data-action]').forEach(button => {
        button.addEventListener('click', () => reviewOrderSupplement(items[index], button.dataset.action, page, token));
      });
    });
    renderPagination('orderSupplementPages', page, result.totalPages, loadOrderSupplements);
  } catch (error) {
    if (token === authToken && state.currentSection === 'orderSupplements') host.textContent = error.message;
  }
}

async function reviewOrderSupplement(row, action, page, token) {
  const titles = { APPROVE: '确认将补差存入卖家账户', REFUND: '核对取消单付款并恢复买家抵扣',
    CONFIRM_RECEIPT: '确认买家已收到商品，将补差送入复核' };
  const fields = [{ name: 'reason', label: '核对说明', type: 'textarea', required: true, minLength: 3 }];
  if (action === 'REFUND' && row.cashCents > 0) {
    fields.push({ name: 'cashRefundReference', label: '已退还买家实付金额的线下凭证', type: 'text', required: true });
  }
  const answer = await openAdminDialog({
    title: titles[action], subtitle: `订单 #${row.orderId} · ${formatMoney(row.supplementCents / 100)}`,
    fields, confirmText: '确认处理', confirmVariant: action === 'APPROVE' ? 'dark' : 'red',
  });
  if (!answer.confirmed || token !== authToken || state.currentSection !== 'orderSupplements') return;
  try {
    await apiRequest(`/admin/order-supplements/${row.orderId}`, {
      method: 'PATCH', body: JSON.stringify({ action, ...answer.values }),
    });
    showSuccess('复核结果已保存');
    await Promise.all([loadOrderSupplements(page), refreshSupplementReminderCount()]);
  } catch (error) {
    showError(error.message);
  }
}

async function loadConsignmentSupplements(page = 1) {
  const host = document.getElementById('consignmentSupplementRows');
  if (!host) return;
  const token = authToken;
  const params = new URLSearchParams({ page: String(page), status: getInputValue('consignmentSupplementStatus') || 'PENDING_REVIEW' });
  host.textContent = '正在读取…';
  try {
    const result = await apiRequest(`/admin/consignment-supplements?${params}`);
    if (token !== authToken || state.currentSection !== 'orderSupplements') return;
    const items = result.items || [];
    host.innerHTML = items.map(row => `<article class="border rounded p-3 bg-white">
      <p class="font-semibold">仓库寄卖 · ${escapeHtml(row.title || '')}</p>
      <p class="text-sm">货主 #${Number(row.sellerId)} · 补差 ${formatMoney(Number(row.amountCents) / 100)}</p>
      ${row.settledWithoutReview ? '<p class="text-xs text-slate-500">已结清，无需补差</p>' : row.reviewedAt ? `<p class="text-xs text-slate-500">已通过复核 · ${formatDateTime(row.reviewedAt)}</p>` : supplementDueMessage(row)}
      ${row.canApprove ? '<button type="button" class="action-btn action-btn-green mt-2">复核通过并安排结算</button>' : ''}
      ${!row.canApprove && !row.reviewedAt && !row.settledWithoutReview && (row.amountCents > 0 || row.saleMoneyNeedsReview) ? (row.saleMoneyNeedsReview ? '<p class="text-xs text-slate-500">请先到仓库的「寄卖历史流水待核账」核实原成交，再审核补差。</p>' : '<p class="text-xs text-slate-500">等待结算条件核实</p>') : ''}
    </article>`).join('');
    if (!items.length && !result.classificationPending) host.textContent = '暂无对应的寄卖补差。';
    Array.from(host.children).forEach((article, index) => {
      article.querySelector('button')?.addEventListener('click', () => reviewConsignmentSupplement(items[index], page, token));
    });
    if (result.classificationPending) {
      const notice = document.createElement('p');
      notice.textContent = '部分历史补差正在核对。本页和总数仅包括已核实的记录。';
      const refresh = document.createElement('button');
      refresh.type = 'button';
      refresh.className = 'action-btn mt-2';
      refresh.textContent = '刷新核对进度';
      refresh.addEventListener('click', () => loadConsignmentSupplements(page));
      host.appendChild(notice);
      host.appendChild(refresh);
    }
    renderPagination('consignmentSupplementPages', page, result.totalPages, loadConsignmentSupplements);
  } catch (error) {
    if (token === authToken && state.currentSection === 'orderSupplements') host.textContent = error.message;
  }
}

async function reviewConsignmentSupplement(row, page, token) {
  const answer = await openAdminDialog({
    title: '复核寄卖抵扣补差', subtitle: `${row.title} · ${formatMoney(Number(row.amountCents) / 100)}`,
    fields: [{ name: 'reason', label: '核对说明', type: 'textarea', required: true, minLength: 3 }],
    confirmText: '通过复核',
  });
  if (!answer.confirmed || token !== authToken || state.currentSection !== 'orderSupplements') return;
  try {
    await apiRequest(`/admin/consignment-supplements/${encodeURIComponent(row.kind)}/${encodeURIComponent(row.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ ...answer.values, saleId: row.saleId, amountCents: row.amountCents }),
    });
    showSuccess('已通过寄卖补差复核');
    await Promise.all([loadConsignmentSupplements(page), refreshSupplementReminderCount()]);
  } catch (error) {
    showError(error.message);
  }
}

function withdrawalStatusBadgeType(status) {
  switch (String(status || '').trim().toUpperCase()) {
    case 'PAID':
      return 'success';
    case 'PENDING':
      return 'warning';
    case 'REJECTED':
    case 'FAILED':
      return 'danger';
    default:
      return 'default';
  }
}

function formatWithdrawalBankSnapshot(snapshot) {
  if (!snapshot) return '-';
  let data = snapshot;
  if (typeof snapshot === 'string') {
    try {
      data = JSON.parse(snapshot);
    } catch {
      return String(snapshot);
    }
  }
  if (!data || typeof data !== 'object') return '-';
  const parts = [];
  if (data.bankName) parts.push(`银行：${data.bankName}`);
  if (data.accountName) parts.push(`户名：${data.accountName}`);
  if (data.bsb) parts.push(`BSB：${data.bsb}`);
  if (data.accountNumber) parts.push(`账号：${maskAccountNumber(data.accountNumber)}`);
  return parts.length ? parts.join(' · ') : '-';
}

function withdrawalActionLabel(action) {
  switch (String(action || '').trim().toUpperCase()) {
    case 'PAID':
      return '确认已打款';
    case 'REJECT':
      return '驳回提现';
    case 'FAILED':
      return '标记失败';
    default:
      return String(action || '-');
  }
}

function renderWithdrawalListItem(request) {
  const statusType = withdrawalStatusBadgeType(request.status);
  return `
    <div class="border rounded p-3 bg-white">
      <div class="flex justify-between items-start gap-2 mb-1">
        <div>
          <p class="font-semibold">提现 #${request.id}</p>
          <p class="text-xs text-gray-500">${escapeHtml(withdrawalStatusLabel(request.status))}</p>
        </div>
        ${formatStatusBadge(request.status, statusType)}
      </div>
      <p class="text-xs text-gray-600">用户：${escapeHtml(request.user?.nickname || maskEmail(request.user?.email) || `#${request.user?.id || '-'}`)} · ${escapeHtml(request.user?.email || '-')}</p>
      <p class="text-xs text-gray-600">金额：${formatMoney(request.amount)} ${escapeHtml(request.currency || 'AUD')} · 可提现余额：${formatMoney(request.user?.withdrawableBalance || 0)}</p>
      <p class="text-xs text-gray-600">到账 ${formatMoney(Number(request.netCents ?? request.amount * 100) / 100)} · 手续费 ${formatMoney(Number(request.feeCents || 0) / 100)}${request.feeWaivedCents && ['PENDING', 'PAID'].includes(request.status) ? ' · 减免 ' + formatMoney(request.feeWaivedCents / 100) : ''}${request.processing ? ' · Stripe 处理中' : ''}</p>
      <p class="text-xs text-gray-600">Stripe 提现流水手续费：${request.providerFeeCents != null ? formatMoney(request.providerFeeCents / 100) : (request.payoutMode === 'MANUAL' ? '人工打款' : '待渠道对账')}</p>
      <p class="text-xs text-gray-600">收款信息：${escapeHtml(formatWithdrawalBankSnapshot(request.bankSnapshot))}</p>
      <p class="text-xs text-gray-600">提交：${formatDateTime(request.createdAt)}${request.reviewedAt ? ` · 处理：${formatDateTime(request.reviewedAt)}` : ''}${request.paidAt ? ` · 打款：${formatDateTime(request.paidAt)}` : ''}</p>
      <div class="flex gap-2 mt-2 flex-wrap">
        <button type="button" aria-label="查看提现申请 ${request.id} 详情" onclick="openWithdrawalDetail(${request.id})" class="action-btn action-btn-blue">查看详情</button>
        ${
          withdrawalsAreEnabled() && String(request.status || '').toUpperCase() === 'PENDING' && !request.processing
            ? `<button type="button" aria-label="处理提现申请 ${request.id}" onclick="openWithdrawalDetail(${request.id})" class="action-btn action-btn-dark">处理提现</button>`
            : ''
        }
      </div>
    </div>
  `;
}

function buildWithdrawalDetailHtml(request) {
  const user = request.user || {};
  const admin = request.admin || {};
  const isPending = String(request.status || '').toUpperCase() === 'PENDING';
  const snapshotText = formatWithdrawalBankSnapshot(request.bankSnapshot);
  return `
    <div class="space-y-4 text-sm">
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div class="rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <p class="text-xs uppercase tracking-wide text-slate-500">提现信息</p>
          <div class="mt-2 space-y-1">
            <p><span class="font-semibold">提现ID：</span>#${request.id}</p>
            <p><span class="font-semibold">状态：</span>${escapeHtml(withdrawalStatusLabel(request.status))}</p>
            <p><span class="font-semibold">金额：</span>${formatMoney(request.amount)} ${escapeHtml(request.currency || 'AUD')}</p>
            <p><span class="font-semibold">提交时间：</span>${formatDateTime(request.createdAt)}</p>
            <p><span class="font-semibold">更新时间：</span>${formatDateTime(request.updatedAt)}</p>
          </div>
        </div>
        <div class="rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <p class="text-xs uppercase tracking-wide text-slate-500">申请用户</p>
          <div class="mt-2 space-y-1">
            <p><span class="font-semibold">用户：</span>${escapeHtml(user.nickname || user.email || `#${user.id || '-'}`)}</p>
            <p><span class="font-semibold">邮箱：</span>${escapeHtml(user.email || '-')}</p>
            <p><span class="font-semibold">销售总额：</span>${formatMoney(user.salesTotal || 0)}</p>
            <p><span class="font-semibold">可提现余额：</span>${formatMoney(user.withdrawableBalance || 0)}</p>
            <p><span class="font-semibold">账户余额：</span>${formatMoney(user.balance || 0)}</p>
          </div>
        </div>
      </div>

      <div class="rounded-2xl border border-slate-200 bg-white p-4">
        <p class="text-xs uppercase tracking-wide text-slate-500">收款信息</p>
        <div class="mt-2 space-y-1">
          <p><span class="font-semibold">银行名称：</span>${escapeHtml(request.bankName || '-')}</p>
          <p><span class="font-semibold">收款户名：</span>${escapeHtml(request.accountName || '-')}</p>
          <p><span class="font-semibold">BSB：</span>${escapeHtml(request.bsb || '-')}</p>
          <p><span class="font-semibold">银行卡号：</span>${escapeHtml(request.accountNumber || '-')}</p>
          <p><span class="font-semibold">备注：</span>${escapeHtml(request.note || '-')}</p>
          <p><span class="font-semibold">银行快照：</span>${escapeHtml(snapshotText)}</p>
        </div>
      </div>

      <div class="rounded-2xl border border-slate-200 bg-white p-4">
        <p class="text-xs uppercase tracking-wide text-slate-500">处理记录</p>
        <div class="mt-2 space-y-1">
          <p><span class="font-semibold">审核管理员：</span>${escapeHtml(admin.nickname || admin.email || '-')}</p>
          <p><span class="font-semibold">管理员备注：</span>${escapeHtml(request.adminNote || '-')}</p>
          <p><span class="font-semibold">审核时间：</span>${formatDateTime(request.reviewedAt)}</p>
          <p><span class="font-semibold">打款时间：</span>${formatDateTime(request.paidAt)}</p>
          <p><span class="font-semibold">转账参考号：</span>${escapeHtml(request.payoutReference || '-')}</p>
        </div>
      </div>

      ${
        !withdrawalsAreEnabled()
          ? `<div class="rounded border border-amber-200 bg-amber-50 p-4">${escapeHtml(withdrawalReadOnlyMessage())} 当前记录状态：${escapeHtml(withdrawalStatusLabel(request.status))}。</div>`
          : (request.processing || request.receiptReviewAvailable)
          ? (request.receiptReviewAvailable ? `<button type="button" class="action-btn" onclick="openWithdrawalActionDialog(${request.id}, 'CHECK_STRIPE')">核对原打款回执</button>` : '<p class="rounded border border-amber-200 bg-amber-50 p-4">Stripe 正在处理。等待银行渠道回执。</p>')
          : isPending
          ? `
        <div class="rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <p class="text-sm font-semibold text-amber-900">当前提现仍在等待管理员处理</p>
          <p class="mt-1 text-xs text-amber-800">请在操作前再次核对银行卡信息、金额和原因。</p>
          <div class="mt-3 flex flex-wrap gap-2">
            ${request.payoutMode?.startsWith('STRIPE')
              ? `<button type="button" onclick="openWithdrawalActionDialog(${request.id}, 'START_STRIPE')" class="action-btn action-btn-green">批准 Stripe 提现</button>`
              : `<button type="button" onclick="openWithdrawalActionDialog(${request.id}, 'PAID')" class="action-btn action-btn-green">确认已打款</button>`}
            <button type="button" onclick="openWithdrawalActionDialog(${request.id}, 'REJECT')" class="action-btn action-btn-red">驳回提现</button>
            <button type="button" onclick="openWithdrawalActionDialog(${request.id}, 'FAILED')" class="action-btn action-btn-red">标记失败</button>
          </div>
        </div>
      `
          : `
        <div class="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
          该提现当前状态为 <span class="font-semibold">${escapeHtml(withdrawalStatusLabel(request.status))}</span>，已完成或已结束处理。
        </div>
      `
      }
    </div>
  `;
}

let withdrawalDetail=null;
const withdrawalWrites=new Map();

function canManageWithdrawal(row, action) {
  if (!withdrawalsAreEnabled() || !row) return false;
  if (action==='CHECK_STRIPE') return row.receiptReviewAvailable === true &&
    row.payoutMode?.startsWith('STRIPE') && ['PENDING','PAID'].includes(row.status);
  if (row.status!=='PENDING' || row.processing || row.receiptReviewAvailable) return false;
  if (action==='START_STRIPE') return row.payoutMode?.startsWith('STRIPE') === true;
  if (action==='PAID') return row.payoutMode==='MANUAL';
  return action==='REJECT' || action==='FAILED';
}

function withdrawalConfirmation(row, action, result) {
  const receipt=result?.withdrawal;
  const expected={PAID:['PAID'], REJECT:['REJECTED'], FAILED:['FAILED'],
    START_STRIPE:['PENDING','PAID','FAILED'], CHECK_STRIPE:['PENDING','PAID','FAILED']};
  if (result?.success!==true || receipt?.id!==row.id || !Number.isFinite(row.amount) || receipt.amount!==row.amount ||
      receipt.currency!==row.currency || receipt.payoutMode!==row.payoutMode ||
      receipt.feeCents!==row.feeCents || receipt.netCents!==row.netCents ||
      !expected[action]?.includes(receipt.status) || receipt.processing!==(receipt.status==='PENDING')) {
    throw new Error('未收到与原提现申请一致的回执，请核对最新状态。');
  }
  if (receipt.status==='FAILED' && action==='START_STRIPE') throw new Error('原渠道回执显示打款失败，请核对原申请。');
  if (action==='CHECK_STRIPE') return '原渠道已核对，当前状态为'+withdrawalStatusLabel(receipt.status);
  if (receipt.status==='PENDING') return '提现已批准，等待银行回执。';
  return {PAID:'提现已打款。',REJECTED:'提现已驳回。',FAILED:'提现已标记失败。'}[receipt.status];
}

function openWithdrawalDetail(withdrawalId) {
  const request = state.withdrawalsById.get(Number(withdrawalId));
  if (!request) {
    showError('未找到提现记录');
    return;
  }
  openDetailDrawer(`提现详情 #${request.id}`, buildWithdrawalDetailHtml(request));
  withdrawalDetail=request;
}

async function openWithdrawalActionDialog(withdrawalId, action) {
  if (!withdrawalsAreEnabled()) {
    showError(withdrawalReadOnlyMessage());
    return;
  }
  const request = state.withdrawalsById.get(Number(withdrawalId));
  if (!request) {
    showError('未找到提现记录');
    return;
  }

  const id=request.id, token=authToken, generation=adminResponseGeneration;
  const sessionCurrent=()=>authToken===token && generation===adminResponseGeneration;
  const current=()=>sessionCurrent() && state.withdrawalsById.get(id)===request;
  if (!token || !canManageWithdrawal(request,action)) return;
  if (withdrawalWrites.has(id)) {
    showError('这笔提现正在核对，请等待本次处理结果。');
    return;
  }
  const actionLabel = action === 'CHECK_STRIPE' ? '核对原打款回执' : action === 'START_STRIPE' ? '批准 Stripe 提现' : withdrawalActionLabel(action);
  const result = await openAdminDialog({
    title: actionLabel,
    subtitle: `提现 #${request.id} · ${formatMoney(request.amount)} ${request.currency || 'AUD'}`,
    bodyHtml: `
      <div class="space-y-3 text-sm text-slate-700">
        <p><span class="font-semibold">收款户名：</span>${escapeHtml(request.accountName || '-')}</p>
        <p><span class="font-semibold">银行卡号：</span>${escapeHtml(request.accountNumber || '-')}</p>
        <p><span class="font-semibold">BSB：</span>${escapeHtml(request.bsb || '-')}</p>
        <p><span class="font-semibold">银行：</span>${escapeHtml(request.bankName || '-')}</p>
        <p><span class="font-semibold">当前状态：</span>${escapeHtml(withdrawalStatusLabel(request.status))}</p>
      </div>
    `,
    fields: [
      {
        name: 'reason',
        label: '处理原因',
        type: 'textarea',
        value: '',
        placeholder: '请输入处理原因',
        required: true,
        minLength: 3,
        rows: 4,
      },
      ...(action==='CHECK_STRIPE' && request.status==='PENDING' ? [{name:'releaseIfUnsent',label:'若渠道完整核实尚未付款，退回原钱包并释放本次减免',type:'checkbox',value:false}] : []),
      ...(String(action).toUpperCase() === 'PAID'
        ? [
            {
              name: 'payoutReference',
              label: '转账参考号（可选）',
              type: 'text',
              value: '',
              placeholder: '银行流水号 / 转账参考号',
              required: false,
            },
          ]
        : []),
    ],
    confirmText:
      action==='CHECK_STRIPE' ? '核对原流水' : action==='START_STRIPE' ? '批准提现' : String(action).toUpperCase() === 'PAID'
        ? '确认已打款'
        : String(action).toUpperCase() === 'REJECT'
        ? '确认驳回'
        : '确认失败',
    cancelText: '取消',
    confirmVariant: String(action).toUpperCase() === 'PAID' ? 'dark' : 'danger',
    presentation: 'drawer',
  });

  if (!result.confirmed || !current() || withdrawalWrites.has(id)) return;
  if (!canManageWithdrawal(request,action)) {
    showError(withdrawalReadOnlyMessage());
    return;
  }
  const reason = String(result.values?.reason || '').trim();
  if (reason.length < 3) {
    showError('处理原因至少 3 个字符');
    return;
  }

  const attempt={};
  withdrawalWrites.set(id,attempt);
  if (withdrawalDetail===request) closeDetailDrawer();
  try {
    const outcome=await apiRequest(`/admin/withdrawals/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        action,
        reason,
        releaseIfUnsent: result.values?.releaseIfUnsent === true || result.values?.releaseIfUnsent === 'on',
        payoutReference: String(result.values?.payoutReference || '').trim(),
      }),
    });
    if (!current()) return;
    showSuccess(withdrawalConfirmation(request,action,outcome));
  } catch (error) {
    if (current()) showError(`提现处理结果需核对：${error.message}`);
  } finally {
    // The bank may have received a command even when the HTTP result was lost.
    // Re-read the original page before showing any more actions on this request.
    if (withdrawalWrites.get(id)===attempt) {
      withdrawalWrites.delete(id);
      if (sessionCurrent() && state.withdrawalsById.has(id)) {
        await loadWithdrawals(state.currentPage.withdrawals || 1);
        if (sessionCurrent() && state.currentSection==='dashboard') await loadDashboard();
      }
    }
  }
}

async function loadWithdrawalsSection() {
  await loadFeatureFlags();
  await loadWithdrawals(state.currentPage.withdrawals || 1);
}

async function loadWithdrawals(page = 1) {
  state.currentPage.withdrawals = page;
  state.withdrawalsById.clear();
  if (withdrawalDetail) closeDetailDrawer();
  setHtml('withdrawalsPagination','');
  for (const id of ['withdrawalsTotalCount','withdrawalsTotalCountFooter','withdrawalsRequestCount','withdrawalsTotalAmount']) setText(id,'—');

  const params = new URLSearchParams({ page: String(page), limit: '8' });
  const search = getInputValue('withdrawalSearch');
  const status = getInputValue('withdrawalStatus');
  const dateFrom = getInputValue('withdrawalDateFrom');
  const dateTo = getInputValue('withdrawalDateTo');
  const sortOrder = getInputValue('withdrawalSortOrder') || 'desc';

  if (search) params.set('search', search);
  if (status) params.set('status', status);
  if (dateFrom) params.set('dateFrom', dateFrom);
  if (dateTo) params.set('dateTo', dateTo);
  if (sortOrder) params.set('sortOrder', sortOrder);

  const current = beginAdminList('withdrawals',params);
  try {
    const data = await apiRequest(`/admin/withdrawals?${params.toString()}`);
    if (!current()) return;
    const items = Array.isArray(data.items) ? data.items : [];
    state.withdrawalsById = new Map(items.map((item) => [item.id, item]));

    setText('withdrawalsTotalCount', data.total || 0);
    setText('withdrawalsTotalCountFooter', data.total || 0);
    setText('withdrawalsRequestCount', data.summary?.requestCount || 0);
    setText('withdrawalsTotalAmount', formatMoney(data.summary?.totalAmount || 0));
    setText('withdrawalsSummaryLabel', status ? `当前筛选：${withdrawalStatusLabel(status)}` : '当前筛选：全部状态');
    setText('withdrawalsHint', items.length ? '点击“查看详情”展开银行卡、用户与处理记录' : '暂无提现申请');

    if (!items.length) {
      setHtml('withdrawalsList', '<div class="text-gray-500 text-sm">暂无提现申请</div>');
      renderPagination('withdrawalsPagination', 1, 1, () => {});
      return;
    }

    setHtml('withdrawalsList', items.map((request) => renderWithdrawalListItem(request)).join(''));
    renderPagination('withdrawalsPagination', page, data.totalPages || 1, loadWithdrawals);
  } catch (error) {
    if (current()) showError(`加载提现申请失败: ${error.message}`);
  }
}

let featureFlagsLoadGeneration = 0;
async function loadFeatureFlags() {
  const generation = ++featureFlagsLoadGeneration, token = authToken;
  state.featureFlags.loaded = false;
  state.featureFlags.withdrawalsEnabled = false;
  state.featureFlags.paymentsEnabled = false;
  syncBatchControls();
  setText('listingReviewFlagStatus', '正在读取审核状态…');
  try {
    const [data, review] = await Promise.all([apiRequest('/admin/feature-flags'), readCurrentReviewSummary()]);
    if (token !== authToken || generation !== featureFlagsLoadGeneration) return;
    const flags = data.flags || {};
    state.featureFlags.paymentsEnabled = flags.paymentsEnabled === true;
    state.featureFlags.withdrawalsEnabled = flags.withdrawalsEnabled === true;
    state.featureFlags.withdrawalsMessage = String(flags.withdrawalsMessage || '').trim();
    const setCheckbox = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.checked = Boolean(value);
    };
    const setValue = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.value = value ?? '';
    };

    syncBatchControls(flags.batchPublishAllowed === true, flags.membershipGrantEnabled === true);
    setCheckbox('flagBatchPublishEnabled', flags.batchPublishAllowed === true && flags.batchPublishEnabled === true);
    state.featureFlags.paidPinEnabled = flags.paidPinEnabled === true;
    setCheckbox('flagPaidPinEnabled', state.featureFlags.paidPinEnabled);
    const pinCheckbox = document.getElementById('flagPaidPinEnabled');
    if (pinCheckbox) { pinCheckbox.disabled = true; pinCheckbox.indeterminate = typeof flags.paidPinEnabled !== 'boolean'; }
    setCheckbox('flagMembershipPurchaseEnabled', paymentsAreEnabled() && flags.membershipPurchaseEnabled === true);
    setCheckbox('flagFeedbackRewardEnabled', flags.feedbackRewardEnabled);
    setCheckbox('flagOfflineServiceEnabled', flags.offlineServiceEnabled);
    state.featureFlags.legacyItemReviewEnabled = flags.itemReviewEnabled === true;
    state.featureFlags.loaded = true;
    setCheckbox('flagItemReviewEnabled', review.enabled === true);
    const reviewCheckbox = document.getElementById('flagItemReviewEnabled');
    if (reviewCheckbox) { reviewCheckbox.disabled = true; reviewCheckbox.indeterminate = review.enabled === null; }
    setText('listingReviewFlagStatus', review.enabled === true ? '发布审核已启用。状态由发布配置管理，此处只读。' : review.enabled === false ? '发布审核未启用。状态由发布配置管理，此处只读。' : '审核状态读取失败，当前状态未知，请刷新。');
    setCheckbox('flagReportEnabled', flags.reportEnabled);
    setCheckbox('flagTradeFlowCardEnabled', flags.tradeFlowCardEnabled);
    setValue('flagPin24hPrice', flags.pinPricing?.pin24h ?? 1.99);
    setValue('flagPin3dPrice', flags.pinPricing?.pin3d ?? 4.99);
    setValue('flagPin7dPrice', flags.pinPricing?.pin7d ?? 8.99);
    setValue('flagFreeBatchQuota', flags.freeBatchQuota ?? 1);
    setValue('flagFeedbackDailyLimit', flags.feedbackDailyLimit ?? 5);
    state.featureFlags.platformDeliveryEnabled = flags.platformDeliveryEnabled === true;
    state.featureFlags.platformDeliveryMessage = String(flags.platformDeliveryMessage || '').trim();
    renderPlatformDeliveryNoticeBanners();
    renderPaymentsNoticeBanners();
  } catch (error) {
    if (token !== authToken || generation !== featureFlagsLoadGeneration) return;
    state.featureFlags.loaded = false;
    syncBatchControls();
    setText('listingReviewFlagStatus', '配置读取失败，请刷新后再操作。');
    const reviewCheckbox = document.getElementById('flagItemReviewEnabled');
    if (reviewCheckbox) { reviewCheckbox.checked = false; reviewCheckbox.indeterminate = true; }
    state.featureFlags.paymentsEnabled = false;
    state.featureFlags.withdrawalsEnabled = false;
    state.featureFlags.platformDeliveryEnabled = false;
    state.featureFlags.paidPinEnabled = false;
    const pinCheckbox = document.getElementById('flagPaidPinEnabled');
    if (pinCheckbox) pinCheckbox.indeterminate = true;
    for (const id of ['flagPaidPinEnabled', 'flagMembershipPurchaseEnabled']) {
      const el = document.getElementById(id);
      if (el) el.checked = false;
    }
    renderPlatformDeliveryNoticeBanners();
    renderPaymentsNoticeBanners();
    showError(`加载功能开关失败: ${error.message}`);
  }
}

async function saveFeatureFlags() {
  if (!state.featureFlags.loaded) { showError('请先成功读取系统配置，再保存。'); return; }
  const reason = await promptReason('保存功能开关', true);
  if (reason === null) return;
  const getCheckbox = (id) => Boolean(document.getElementById(id)?.checked);
  const getNumber = (id, fallback = 0) => {
    const value = Number(document.getElementById(id)?.value);
    return Number.isFinite(value) ? value : fallback;
  };

  const flags = {
    batchPublishEnabled: getCheckbox('flagBatchPublishEnabled'),
    feedbackRewardEnabled: getCheckbox('flagFeedbackRewardEnabled'),
    offlineServiceEnabled: getCheckbox('flagOfflineServiceEnabled'),
    itemReviewEnabled: state.featureFlags.legacyItemReviewEnabled,
    reportEnabled: getCheckbox('flagReportEnabled'),
    tradeFlowCardEnabled: getCheckbox('flagTradeFlowCardEnabled'),
    pinPricing: {
      pin24h: getNumber('flagPin24hPrice', 1.99),
      pin3d: getNumber('flagPin3dPrice', 4.99),
      pin7d: getNumber('flagPin7dPrice', 8.99),
    },
    freeBatchQuota: getNumber('flagFreeBatchQuota', 1),
    feedbackDailyLimit: getNumber('flagFeedbackDailyLimit', 5),
  };

  if (!(await confirmCriticalAction('保存系统配置', reason))) return;

  try {
    await apiRequest('/admin/feature-flags', {
      method: 'PATCH',
      body: JSON.stringify({ flags, reason }),
    });
    showSuccess('系统配置已保存');
    await loadFeatureFlags();
  } catch (error) {
    showError(`保存系统配置失败: ${error.message}`);
  }
}

window.onload = async () => {
  initializeMovingWorkflowTimeWheels();

  // An incomplete saved session must not block access to password recovery.
  if (authToken && !adminUser) {
    authToken = '';
    localStorage.removeItem('adminToken');
  }
  if (authToken && adminUser) {
    renderAuthenticatedState();

    try {
      await apiRequest('/admin/stats');
      startSupplementReminderRefresh();
      window.SupportChatAdmin?.watchUnread();
      await showSection('dashboard');
    } catch (error) {
      showError('管理员会话已失效，请重新登录');
      clearAdminSession();
      renderLoggedOutState({ replaceUrl: true, clearEmail: true });
    }
    return;
  }

  renderLoggedOutState({ replaceUrl: false });
};

async function loadContentCleanups(page = 1) {
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000 || !authToken || state.currentSection !== 'deletionReview') return;
  const token = authToken, generation = deletionReview.generation, cleanupsGeneration = ++deletionReview.cleanupsGeneration;
  deletionReview.mediaGeneration += 1;
  deletionReview.cleanups.clear();
  const current = () => token === authToken && generation === deletionReview.generation
    && cleanupsGeneration === deletionReview.cleanupsGeneration && state.currentSection === 'deletionReview';
  for (const id of ['contentCleanupsList', 'contentCleanupsPagination', 'contentMediaDetail']) document.getElementById(id).innerHTML = '';
  setText('contentMediaDetail', '');
  setText('contentCleanupsStatus', '正在读取消息清理记录…');
  try {
    const data = await readDeletionReview(`/content-cleanups?page=${page}`, token);
    if (!current()) return;
    if (data.readOnly !== true || data.executionEnabled !== false || data.page !== page || data.pageSize !== 25
      || !deletionCount(data.total) || !Array.isArray(data.cleanups) || data.cleanups.length > 25 || data.total < data.cleanups.length
      || new Set(data.cleanups.map(row => row?.id)).size !== data.cleanups.length
      || data.cleanups.some(row => !row || !deletionRequestIdPattern.test(row.id) || !['TEXT', 'IMAGE'].includes(row.contentKind)
        || row.contentRemoved !== true || row.overallCompleted !== false || row.backupVerification !== 'PENDING'
        || row.mediaDisposition !== (row.contentKind === 'IMAGE' ? 'PENDING_REVIEW' : 'NOT_APPLICABLE')
        || !deletionDate(row.originalDeadline) || !deletionDate(row.processedAt) || Date.parse(row.originalDeadline) > Date.parse(row.processedAt))) {
      throw new Error('DELETION_INVALID_RESPONSE');
    }
    for (const row of data.cleanups) deletionReview.cleanups.set(row.id, { contentKind: row.contentKind });
    document.getElementById('contentCleanupsList').innerHTML = data.cleanups.map(row => `<div class="card">
      <p class="font-medium">${row.contentKind === 'IMAGE' ? '图片消息正文已清理，图片保留待核查' : '普通消息正文已清理'}</p>
      <p class="text-sm text-gray-600 mt-2">处理时间：${escapeHtml(formatDateTime(row.processedAt))}</p>
      <p class="text-sm text-amber-800 mt-2">缓存与备份待核查；账号注销尚未完成。</p>
      ${row.contentKind === 'IMAGE' ? `<button type="button" class="btn-gray mt-3" onclick="openContentMedia('${row.id}')">核查关联图片</button>` : ''}
      </div>`).join('');
    setText('contentCleanupsStatus', data.total === 0 ? '目前没有消息内容清理记录。'
      : data.cleanups.length === 0 ? '本页已无记录，请返回上一页。' : `共有 ${data.total} 项正文清理记录。此页面只供核查。`);
    renderPagination('contentCleanupsPagination', page, Math.min(10000, Math.ceil(data.total / 25)), loadContentCleanups);
  } catch (error) { if (current()) setText('contentCleanupsStatus', deletionReviewMessage(error)); }
}

async function openContentMedia(cleanupId) {
  if (deletionReview.cleanups.get(cleanupId)?.contentKind !== 'IMAGE' || !authToken || state.currentSection !== 'deletionReview') return;
  const token = authToken, generation = deletionReview.generation, mediaGeneration = ++deletionReview.mediaGeneration;
  const current = () => token === authToken && generation === deletionReview.generation
    && mediaGeneration === deletionReview.mediaGeneration && state.currentSection === 'deletionReview';
  setText('contentMediaDetail', '正在核查图片关联…');
  try {
    const data = await readDeletionReview(`/content-cleanups/${encodeURIComponent(cleanupId)}/assets`, token);
    if (!current()) return;
    if (data.readOnly !== true || data.executionEnabled !== false || data.objectDeletionAuthorized !== false || data.ownershipVerified !== false
      || data.externalReferencesVerified !== false || data.objectRead !== false || data.referenceCoverage !== 'NOT_PROVEN_ABSENT'
      || !['RECORDED', 'MISSING'].includes(data.uploadRegistration) || !deletionCount(data.registeredActiveReferences)
      || (data.uploadRegistration === 'MISSING' ? data.uploadStatus !== null || data.registeredActiveReferences !== 0
        : !['PENDING', 'AVAILABLE', 'VERIFY_REQUIRED'].includes(data.uploadStatus))
      || !deletionCount(data.knownReferenceRows) || !deletionCount(data.heldReferenceRows) || data.heldReferenceRows > data.knownReferenceRows
      || data.disposition !== (data.heldReferenceRows ? 'RETAIN_HELD' : data.knownReferenceRows ? 'RETAIN_REFERENCED' : 'RETAIN_UNVERIFIED')) {
      throw new Error('DELETION_INVALID_RESPONSE');
    }
    const description = data.disposition === 'RETAIN_HELD' ? '关联资料有有效保全，图片继续保留。'
      : data.disposition === 'RETAIN_REFERENCED' ? '图片仍有其他资料引用，继续保留。' : '暂未发现其他引用，归属及外部引用仍未核实，图片继续保留。';
    setText('contentMediaDetail', `${description} 检测到 ${data.knownReferenceRows} 条关联记录。${data.uploadRegistration === 'RECORDED' ? '已有上传来源登记，仍需核查文件及外部引用。' : '尚无上传来源登记。'} 尚未读取或删除图片文件。`);
    document.getElementById('contentMediaDetail')?.scrollIntoView?.({ block: 'nearest' });
  } catch (error) {
    if (current()) {
      setText('contentMediaDetail', deletionReviewMessage(error));
      document.getElementById('contentMediaDetail')?.scrollIntoView?.({ block: 'nearest' });
    }
  }
}


function mediaVerificationValid(value, createdAt) {
  if (value === null || value === undefined) return true;
  if (!value || !deletionRequestIdPattern.test(value.id) || value.observationOnly !== true
    || value.uploadStateChanged !== false || value.objectDeletionAuthorized !== false
    || !deletionDate(value.startedAt) || Date.parse(value.startedAt) < Date.parse(createdAt)) return false;
  if (value.state === 'RUNNING') return value.outcome === null && value.completedAt === null;
  if (!deletionDate(value.completedAt) || Date.parse(value.completedAt) < Date.parse(value.startedAt)) return false;
  return value.state === 'ABANDONED' ? value.outcome === null
    : value.state === 'COMPLETED' && ['MATCHED', 'DIFFERENT', 'NOT_FOUND', 'UNAVAILABLE'].includes(value.outcome);
}

function mediaVerificationLabel(value) {
  if (!value) return '尚无文件核验记录。';
  const label = value.state === 'RUNNING' ? '正在核验' : value.state === 'ABANDONED' ? '核验已中止'
    : { MATCHED: '核验时内容一致', DIFFERENT: '核验内容不一致', NOT_FOUND: '核验时未找到文件', UNAVAILABLE: '核验未完成' }[value.outcome];
  return `${label} · ${formatDateTime(value.completedAt || value.startedAt)}。核验结果仅反映当时状态。`;
}

async function loadMediaUploads(page = 1) {
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000 || !authToken || state.currentSection !== 'deletionReview') return;
  const token = authToken, generation = deletionReview.generation, uploadsGeneration = ++deletionReview.uploadsGeneration;
  const current = () => token === authToken && generation === deletionReview.generation
    && uploadsGeneration === deletionReview.uploadsGeneration && state.currentSection === 'deletionReview';
  for (const id of ['mediaUploadsList', 'mediaUploadsPagination']) document.getElementById(id).innerHTML = '';
  setText('mediaUploadsStatus', '正在读取图片上传登记…');
  try {
    const data = await readDeletionReview(`/media-uploads?page=${page}`, token);
    if (!current()) return;
    if (data.readOnly !== true || data.executionEnabled !== false || data.objectDeletionAuthorized !== false
      || data.page !== page || data.pageSize !== 25 || !deletionCount(data.total)
      || !Array.isArray(data.uploads) || data.uploads.length > 25 || data.total < data.uploads.length
      || new Set(data.uploads.map(row => row?.id)).size !== data.uploads.length
      || data.uploads.some(row => !row || !deletionRequestIdPattern.test(row.id)
        || !['PENDING', 'AVAILABLE', 'VERIFY_REQUIRED'].includes(row.status)
        || !['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/heif'].includes(row.contentType)
        || !deletionCount(row.byteSize) || row.byteSize < 1 || row.byteSize > 10485760 || !deletionCount(row.activeReferences)
        || !deletionDate(row.createdAt) || (row.status === 'AVAILABLE'
          ? !deletionDate(row.confirmedAt) || Date.parse(row.confirmedAt) < Date.parse(row.createdAt) : row.confirmedAt !== null)
        || !mediaVerificationValid(row.verification, row.createdAt)
        || row.disposition !== 'RETAIN_PENDING_RECONCILIATION')) throw new Error('DELETION_INVALID_RESPONSE');
    const labels = { PENDING: '上传结果待确认', AVAILABLE: '上传已确认', VERIFY_REQUIRED: '上传结果待核查' };
    document.getElementById('mediaUploadsList').innerHTML = data.uploads.map(row => `<div class="card">
      <p class="font-medium">${labels[row.status]}</p>
      <p class="text-sm text-gray-600 mt-2">登记时间：${escapeHtml(formatDateTime(row.createdAt))} · 图片大小：${Math.ceil(row.byteSize / 1024)} KB</p>
      <p class="text-sm text-gray-600 mt-2">已登记的使用位置：${row.activeReferences} 处</p>
      <p class="text-sm text-gray-600 mt-2">${escapeHtml(mediaVerificationLabel(row.verification))}</p>
      <p class="text-sm text-amber-800 mt-2">图片继续保留；清理前仍需核查其他引用、保全、缓存与备份。</p></div>`).join('');
    setText('mediaUploadsStatus', data.total === 0 ? '目前没有图片上传登记；历史图片来源仍需另行核查。'
      : data.uploads.length === 0 ? '本页已无记录，请返回上一页。' : `共有 ${data.total} 项上传登记。此页面只供核查。`);
    renderPagination('mediaUploadsPagination', page, Math.min(10000, Math.ceil(data.total / 25)), loadMediaUploads);
  } catch (error) { if (current()) setText('mediaUploadsStatus', deletionReviewMessage(error)); }
}

// Separate execution queue: only user-confirmed erasures, never generic
// "approve deletion" checkboxes on a read-only dependency preview.
let erasureGeneration = 0;
let erasurePending = null;
const erasureRows = new Map();
function validErasure(row) {
  return row && deletionRequestIdPattern.test(row.id) && ['PROCESSING','MEDIA_PENDING','COMPLETE'].includes(row.state)
    && typeof row.onlineRemoved === 'boolean' && (row.state === 'PROCESSING' || row.onlineRemoved === true) && row.onlineCompleted === (row.state === 'COMPLETE')
    && row.backups === 'POLICY_WINDOW_UNVERIFIED'
    && deletionDate(row.deadlineAt) && typeof row.message === 'string' && row.message.length <= 1000;
}
async function loadErasureRequests(page = 1) {
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000 || state.currentSection !== 'deletionReview') return;
  const token = authToken, marker = ++erasureGeneration;
  const current = () => !!token && authToken === token && erasureGeneration === marker && state.currentSection === 'deletionReview';
  erasurePending = null;
  erasureRows.clear();
  document.getElementById('erasureRequests').replaceChildren();
  document.getElementById('erasurePagination').replaceChildren();
  setText('erasureStatus', '正在读取图片处理进度…');
  try {
    const data = await readDeletionReview(`/erasures?page=${page}`, token);
    if (!current()) return;
    if (!Array.isArray(data.rows) || data.rows.length > 25 || !deletionCount(data.total) || data.page !== page
      || data.pageSize !== 25 || data.rows.some(row => !validErasure(row))
      || new Set(data.rows.map(row => row.id)).size !== data.rows.length) throw new Error('DELETION_INVALID_RESPONSE');
    for (const row of data.rows) if (row.state === 'MEDIA_PENDING') erasureRows.set(row.id, { row, page, token, marker });
    document.getElementById('erasureRequests').innerHTML = data.rows.map(row => `<div class="border rounded p-3">
      <p>申请 ${escapeHtml(row.id)}</p>
      <p class="text-sm ${Date.parse(row.deadlineAt) < Date.now() ? 'text-red-600' : 'text-gray-600'}">目标日期：${escapeHtml(formatDateTime(row.deadlineAt))}</p>
      <p class="text-sm">${row.state === 'PROCESSING' ? '账号注销正在处理中，请稍后刷新，当前无需再次提交。' : row.state === 'COMPLETE' ? '线上处理已完成，备份仍按保留政策处理。' : row.code === 'UPLOAD_SETTLING' ? '正在等待刚才的上传结束，请两分钟后继续。' : row.code === 'MEDIA_RETRY_REQUIRED' ? '存储处理未确认完成，请检查存储配置后继续。' : '登记图片待清理。'}</p>
      ${row.state === 'MEDIA_PENDING' ? `<button type="button" class="btn-red mt-2" data-erasure="${row.id}" onclick="processErasureRequest('${row.id}')">处理下一批图片</button>` : ''}
      </div>`).join('');
    setText('erasureStatus', data.total ? `共 ${data.total} 份待处理；此操作会实际删除对应用户的登记图片。` : '没有待处理的图片清理。');
    renderPagination('erasurePagination', page, Math.min(10000, Math.ceil(data.total / 25)), loadErasureRequests);
  } catch (error) { if (current()) setText('erasureStatus', '图片清理队列未确认，可能是网络、权限或服务状态变化。请刷新；这不代表已经清理完成。'); }
}
async function processErasureRequest(id) {
  const selected = erasureRows.get(id);
  if (!selected || selected.token !== authToken || selected.marker !== erasureGeneration || state.currentSection !== 'deletionReview'
    || erasurePending?.marker === erasureGeneration) return;
  const { token, marker, page } = selected;
  const current = () => token === authToken && marker === erasureGeneration && state.currentSection === 'deletionReview';
  erasurePending = { token, marker };
  document.querySelectorAll('[data-erasure]').forEach(button => { button.disabled = true; });
  const confirmation = await openAdminDialog({ title: '处理已注销账号的登记图片',
    bodyHtml: '<p>此用户已确认注销。本次实际清理下一批本人登记图片，不删除其他账号的图片；结果不明时先刷新核查。</p>',
    confirmText: '确认处理下一批', cancelText: '取消', presentation: 'drawer' });
  if (!current()) return;
  if (!confirmation.confirmed) {
    erasurePending = null; document.querySelectorAll('[data-erasure]').forEach(button => { button.disabled = false; }); return;
  }
  const controller = new AbortController(); deletionReview.controllers.add(controller);
  const timeout = setTimeout(() => controller.abort(), 60000);
  try {
    const response = await fetch(`${API_BASE_URL}/admin/account-deletion-requests/erasures/${id}/process`, {
      method: 'POST', body: '{}', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      credentials: 'omit', cache: 'no-store', redirect: 'error', signal: controller.signal,
    });
    const data = await response.json();
    if (!current()) return;
    if (!response.ok || !validErasure(data.receipt) || data.receipt.id !== id) throw new Error('ERASURE_UNKNOWN');
    await loadErasureRequests(page);
    if (token === authToken && state.currentSection === 'deletionReview') setText('erasureStatus', data.receipt.state === 'COMPLETE'
      ? '本次已确认线上内容和登记图片处理完成。备份仍按保留政策处理，未标记为已清除。'
      : '本次仍有图片待处理或待核查，请查看刷新后的队列；无需再次注销账号。');
  } catch {
    if (current()) setText('erasureStatus', '本次结果未确认，可能已有部分图片处理完成。请先“查看待处理”刷新结果，再决定是否继续。');
  } finally { clearTimeout(timeout); deletionReview.controllers.delete(controller); }
}
