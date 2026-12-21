/* New household operations only. No changes to ordinary marketplace transactions. */
window.ServiceOperationsAdmin=(()=>{
'use strict';
const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let epoch=0,active=false,busy=false,record=null,list=null,pending=null,formAction=null,photoIds=[],rates=[],urls=[],controllers=new Set();
const receiptKey=()=>{try{return 'reown-service-pending-'+JSON.parse(localStorage.getItem('adminUser')||'{}').id;}catch{return 'reown-service-pending-anonymous';}};
function remember(p){const parts=p.path.split('/'),warehouse=parts[1]==='warehouse';const recordId=p.body.id||parts[warehouse?3:1],operationId=p.photo?parts[warehouse?5:3].split('?')[0]:p.body.operationId;sessionStorage.setItem(receiptKey(),JSON.stringify({recordId,operationId,warehouse,...(p.photo?{photoId:operationId}:{})}));}
let sessionToken=null,sessionKey=null;
const currentSession=(version=epoch)=>active && version===epoch && sessionToken && sessionToken===authToken &&
 sessionKey===receiptKey() && state.currentSection==='serviceOperations';
const changedSession='管理会话已变化，请刷新页面并重新核对。';
async function reconcile(){
 const session=epoch;
 if(busy||!currentSession(session))return;
 const raw=sessionStorage.getItem(sessionKey);
 if(!raw)return;
 let j;
 try{
   j=JSON.parse(raw);
   if(!/^[a-f0-9-]{36}$/i.test(j.recordId)||!/^[a-f0-9-]{36}$/i.test(j.operationId))throw Error('INVALID');
 }catch{sessionStorage.removeItem(sessionKey);return;}
 busy=true;
 try{
   const r=await api((j.warehouse?'/warehouse':'')+'/reconcile/'+j.operationId+'?recordId='+j.recordId+(j.photoId?'&photoId='+j.photoId:''));
   if(!currentSession(session))return;
   if(typeof r?.committed!=='boolean'||r.recordId!=null&&r.recordId!==j.recordId)throw Error('未收到本单核对结果。');
   sessionStorage.removeItem(sessionKey);
   $('soPending').replaceChildren();
   status(r.committed?'已核对：上次提交成功，可查看原记录。':'已核对：上次操作未写入，可以重新填写。');
   busy=false;
   if(r.committed)await choose(j.recordId,j.warehouse);
 }catch(e){
   if(!currentSession(session))return;
   busy=false;
   status('仍需核对上次提交：'+e.message);
   $('soPending').innerHTML=button('reconcile','核对上次提交');
 }finally{if(session===epoch)busy=false;}
}
const status=(s)=>{$('soStatus')?.replaceChildren(document.createTextNode(s));};
function closeForm(){
 formAction=null;photoIds=[];rates=[];
 const dialog=$('soDialog');
 if(dialog?.open)dialog.close();
 dialog?.replaceChildren();
}
function releasePhotos(){urls.forEach(URL.revokeObjectURL);urls=[];}
function clear(){
 epoch++;detailVersion++;listVersion++;active=false;sessionToken=null;sessionKey=null;loadingDetail=false;
 controllers.forEach(c=>c.abort());controllers.clear();releasePhotos();closeForm();
 record=null;list=null;pending=null;busy=false;$('serviceOperationsSection')?.replaceChildren();
}
async function api(path,body,method='GET',blob=false){
 const session=epoch,c=new AbortController();
 if(!currentSession(session))throw Error(changedSession);
 controllers.add(c);
 const timer=setTimeout(()=>c.abort(),25000);
 try{
   const r=await fetch(API_BASE_URL+'/service-operations'+path,{
     method,headers:{Authorization:'Bearer '+sessionToken,...(body?{'Content-Type':body instanceof Blob?body.type:'application/json'}:{})},
     body:body instanceof Blob?body:body?JSON.stringify(body):undefined,
     credentials:'omit',cache:'no-store',redirect:'error',signal:c.signal
   });
   if(!currentSession(session))throw Error(changedSession);
   const data=r.ok?(blob?await r.blob():await r.json()):await r.json().catch(()=>({}));
   if(!currentSession(session))throw Error(changedSession);
   if(!r.ok){
     const err=Error(data.error||'操作暂时无法确认。');err.status=r.status;throw err;
   }
   return data;
 }finally{clearTimeout(timer);controllers.delete(c);}
}
const button=(key,title,extra='')=>`<button type="button" data-so-action="${esc(key)}" ${busy?'disabled':''} ${extra}>${esc(title)}</button>`;
async function open(){clear();const session=epoch;sessionToken=authToken;sessionKey=receiptKey();active=true;$('serviceOperationsSection').innerHTML=`<div class="sc-head"><h2>配送、整屋与结算</h2>${button('refresh','刷新')}${button('calendar','租赁占用与缓冲日历')}</div><div id="soCalendar"></div><p class="sc-notice">新服务的实物、资金与授权分别核对。上传流水凭证不会自动转账；原普通二手交易不在本页更改。</p><p id="soStatus" role="status"></p><div id="soPending"></div><div id="soCreate" class="sc-tools"></div><form id="soSearch"><label>查找记录 <input name="q" maxlength="120" placeholder="物品或活动名称"></label><button>查找</button></form><label>记录类别 <select id="soKind"><option value="">全部</option>${Object.entries({STORAGE_WORK:'仓储取件、提货与续存',RENTAL_RESERVATION:'未来租赁预约',CONSIGN_SPLIT:'逐件寄卖方案',DELIVERY:'配送',WAREHOUSE_DELIVERY_QUEUE:'仓库配送预约（按提交时间）',GIFT_DISPOSAL:'零元赠品处置',DELIVERY_TRANSIT:'配送中转暂存',CASE:'问题处理',BUYOUT:'回收结算',STOCK:'平台库存',BUNDLE:'整屋购买',RENTAL:'租赁',PAYMENT:'收退款',ACCOUNT:'预约与仓储账务',CLOSURE:'整批服务结案',CAMPAIGN:'优惠活动',COUPON:'已发优惠券',DISPOSAL:'实物处置授权',COLLECTION_AUTH:'代取授权',TEMPLATE:'经营报价模板',INTAKE_PAUSE:'接单暂停记录',FOLLOWUP:'异常跟进',FOLLOWUP_OVERDUE:'已逾期的跟进',SUPPLIER_COST:'合作方成本'}).map(([v,t])=>`<option value="${v}">${t}</option>`).join('')}</select></label><div class="sc-layout"><div><div id="soList" class="sc-list"></div><div id="soMore"></div></div><div id="soDetail"></div></div><dialog id="soDialog"></dialog>`;
$('soSearch').onsubmit=e=>{e.preventDefault();if(!pending&&!busy)refreshSelection();};$('soKind').onchange=()=>{if(!pending&&!busy)refreshSelection();};$('soDialog').addEventListener('cancel',e=>{e.preventDefault();if(!pending&&!busy)closeForm();});await loadList();if(currentSession(session))await reconcile();}
let listVersion=0,detailVersion=0,loadingDetail=false;
async function loadList(cursor){const version=++listVersion;try{const r=await api('?scope=admin&q='+encodeURIComponent($('soSearch').elements.q.value)+($('soKind').value==='FOLLOWUP_OVERDUE'?'&kind=FOLLOWUP&overdue=true':$('soKind').value?'&kind='+$('soKind').value:'')+(cursor?'&cursor='+cursor:''));if(version!==listVersion)return;list=r;$('soCreate').innerHTML=r.createActions.map((a,n)=>button('create',a.title,`data-index="${n}"`)).join('');const content=r.items.map(r=>`<button class="sc-row" type="button" data-so-id="${r.id}"><strong>${esc(r.title)}</strong><span>${esc(r.statusTitle||(r.kind==='SUPPLIER_COST'&&r.status==='PAID'?'已登记实际付款凭证':labels[r.status]||r.status))}</span></button>`).join('')||'<p>暂无记录。</p>';if(cursor)$('soList').insertAdjacentHTML('beforeend',content);else $('soList').innerHTML=content;$('soMore').innerHTML=r.nextCursor?button('more','加载更多'):'';}catch(e){if(version===listVersion)status(e.message);}}
const labels={OFFERED:"待确认报价",CONVERTED:"已转租赁订单",SPLIT:'已拆为独立库存',REPLACEMENT_PENDING:'替换物品交接中',PARTIAL_DISPATCH:'逐项交付与处理',PARTIAL_RECEIPT:'部分物品已确认收到',APPROVED:'已核对',USED:'已使用',EXPIRED:'已过期',REJECTED:'未接受',RESOLVING:'方案执行中',STOPPED:'已停止发放',COLLECTION_OFFERED:'待确认取货安排',READY:'待实际交出',DISPATCHED:'已交出 · 待确认',RETURN_REQUESTED:'待安排归还',RETURN_PARTIAL:'部分物品已归还',QUARANTINED:'隔离待核对',ON_RENT:'租赁中',SOLD:'已售出',RETURN_ARRIVED:'已送回 · 待确认',PAID:'渠道已确认',PROPOSED:'待确认',ACCEPTED:'已接受',ASSIGNED:'已派单',PICKED_UP:'运输中',ARRIVED:'待客户签收',DELIVERED:'已签收',RETURNING:'退回中',RETURNED:'已退回',CLOSED:'已结案',CANCELLED:'已取消',ISSUE:'问题待处理',OPEN:'待处理',DRAFT:'草稿',AVAILABLE:'可选',RESERVED:'已预留',CONFIRMED:'已确认',ACTIVE:'进行中',PENDING:'待核账',PROOF_RECORDED:'凭证待独立核对',UNKNOWN:'结果未明',FUNDS_CONFIRMED:'到账已确认',RETURN_RECEIVED:'退回待结清'};
let calendarCursor=null;
async function showCalendar(next=false){try{const until=$('soCalendarUntil')?.value,query=until?'&until='+encodeURIComponent(new Date(until).toISOString()):'';const r=await api('/rental-calendar?'+(next&&calendarCursor?'cursor='+calendarCursor:'')+query);calendarCursor=r.nextCursor;const time=v=>v?new Date(v).toLocaleString('zh-CN',{timeZone:'Australia/Adelaide'}):'尚未确认';if(!next)$('soCalendar').innerHTML=`<section class="sc-card"><h3>租赁占用与检查缓冲</h3><p>${esc(r.note)}</p><label>排期截止 <input id="soCalendarUntil" type="datetime-local" value="${esc(until||'')}"></label>${button('calendar','查询')}<div id="soCalendarRows"></div><div id="soCalendarMore"></div></section>`;$('soCalendarRows').insertAdjacentHTML('beforeend',r.items.map(v=>`<button type="button" class="sc-row" style="display:flex;flex-direction:column;gap:6px;align-items:flex-start;text-align:left" data-so-id="${esc(v.id)}"><strong>${esc(v.title)}${v.overdue?' · 已逾期，待核对':''}</strong><span>${esc(time(v.startsAt))} → ${esc(time(v.endsAt))}</span><small>${esc(v.description)}</small></button>`).join('')||(next?'':'<p>本页暂无匹配占用；如有更多记录请继续加载。</p>'));$('soCalendarMore').innerHTML=r.nextCursor?button('calendarMore','加载更多日历记录'):'';}catch(e){status(e.message);}}
const recordPath=target=>target.kind.startsWith('WAREHOUSE_')?'/warehouse/documents/':'/';
function refreshSelection(){
 const target=record?{id:record.id,warehouse:record.kind.startsWith('WAREHOUSE_')}:loadingDetail;
 return target?choose(target.id,target.warehouse,true):loadList();
}
function listedRevision(id){
 return list?.items.find(item=>item.id===id)?.revision??0;
}
async function readDetail(id,warehouse,minimum=0){
 const path=(warehouse?'/warehouse/documents/':'/')+id,version=detailVersion;
 // A refund may settle between the list and detail snapshots. Never revive older actions.
 for(let attempt=0;attempt<2;attempt++){
   const fresh=await api(path);
   if(version!==detailVersion)throw Error('所选记录已变化。');
   if(fresh.id!==id || typeof fresh.kind!=='string' || fresh.kind.startsWith('WAREHOUSE_')!==warehouse)
     throw Error('返回的记录与所选记录不符，请重新打开。');
   const revision=Math.max(minimum,warehouse?0:listedRevision(id));
   if(!revision||fresh.revision>=revision)return fresh;
 }
 throw Error('详情尚未同步到最新版本，请刷新后重新核对。');
}
async function choose(id,warehouse=false,refresh=false){
 if(!active||busy||pending||sessionStorage.getItem(receiptKey()))return;
 const version=++detailVersion,minimum=record?.id===id?record.revision:0;
 // Remove all controls for the previous record before waiting for its replacement.
 closeForm();releasePhotos();record=null;loadingDetail={id,warehouse};
 $('soCreate').inert=true;
 $('soDetail').innerHTML='<p role="status">正在读取记录…</p>';
 try{
   if(refresh)await loadList();
   if(version!==detailVersion)return;
   const fresh=await readDetail(id,warehouse,minimum);
   if(version!==detailVersion)return;
   record=fresh;render();
 }catch(e){
   if(version!==detailVersion)return;
   record=null;$('soDetail').replaceChildren();status(e.message);
 }finally{
   if(version===detailVersion){loadingDetail=false;$('soCreate').inert=false;}
 }
}
function purchaseDetails(listings) {
 return (listings||[]).map(item=>{
   const damage=item.damageDisclosure;
   const details=[item.category,item.conditionLabel,item.dimensions,item.region,item.quantity!=null?'数量 '+item.quantity:'',
     item.isDisassemblable===true?'可拆卸':item.isDisassemblable===false?'不可拆卸':'',item.description,damage?.status==='KNOWN'?(damage.details || '有已知损伤'):damage?.status==='NONE'?'卖家声明未发现损伤':''];
   return '<section><h4>购买时的商品资料</h4><strong>'+esc(item.title)+'</strong><p>'+esc(['A$'+(item.amountCents/100).toFixed(2),...details].filter(Boolean).join(' · '))+'</p>'+
     (item.historicalPartial?'<p>早期订单只保留了以上商品资料。</p>':'')+'<div class="sc-photo-grid" id="purchase-'+esc(item.id)+'"></div></section>';
 }).join('');
}
function render(){releasePhotos();const d=record;if(!d)return;$('soDetail').innerHTML=`<article class="sc-card"><h3>${esc(d.title)}</h3><strong>${esc(d.statusTitle)}</strong>${d.summary.map(s=>`<div class="sc-kv"><span>${esc(s.label)}</span><span>${esc(s.value)}</span></div>`).join('')}<div class="sc-tools">${d.actions.map((a,n)=>button('form',a.title,`data-index="${n}"`)).join('')}</div>${(d.relatedRecords??[]).map(r=>`<button class="sc-row" type="button" data-so-id="${esc(r.id)}">查看关联记录 · ${esc(r.title)}</button>`).join('')}${(d.relatedInventories??[]).map(r=>`<button class="sc-row" type="button" data-so-inventory="${esc(r.id)}">查看逐件库存 · ${esc(r.title)}</button>`).join('')}${purchaseDetails(d.purchasedListings)}<div id="soPhotos" class="sc-photo-grid"></div><details><summary>完整事件记录</summary>${d.events.map(e=>`<p>${esc(e.message)}<br><small>${esc(new Date(e.at).toLocaleString('zh-CN'))}</small></p>`).join('')}</details></article>`;const e=epoch;const photos=d.photoIds.map(pid=>({path:'/photos/'+pid,grid:'soPhotos',label:pid===d.dropoffPhotoId?'司机送达凭证':'本单证据照片',dropoff:pid===d.dropoffPhotoId}));
for(const item of d.purchasedListings||[])for(const pid of item.photoIds)photos.push({path:'/purchased-items/'+item.id+'/photos/'+pid,grid:'purchase-'+item.id,label:'购买时的商品原图'});
Promise.allSettled(photos.map(async photo=>{const blob=await api(recordPath(d)+d.id+photo.path,undefined,'GET',true);if(e!==epoch||record!==d)return;if(blob.size>1048576||!/^image\/(jpeg|png)$/.test(blob.type))return;const url=URL.createObjectURL(blob);urls.push(url);const im=document.createElement('img');im.src=url;im.alt=photo.label;if(photo.dropoff){const figure=document.createElement('figure'),caption=document.createElement('figcaption');caption.textContent=photo.label;figure.append(im,caption);$(photo.grid).append(figure);}else{$(photo.grid).append(im);}}));}
function formDate(v){if(!v)return '';const d=new Date(v);if(!Number.isFinite(d.getTime()))return '';d.setMinutes(d.getMinutes()-d.getTimezoneOffset());return d.toISOString().slice(0,16);}
function field(f){const required=f.required===false?'':'required',value=f.value??'',name=esc(f.key);let input='';if(f.type==='choice')input=`<select name="${name}" ${required}><option value="">${f.required===false?'不选择':'请选择'}</option>${(f.choices||[]).map(c=>`<option value="${esc(c.value)}" ${String(c.value)===String(value)?'selected':''}>${esc(c.label)}</option>`).join('')}</select>`;else if(f.type==='boolean')input=`<input type="checkbox" name="${name}" ${required} ${value===true?'checked':''}>`;else if(f.type==='photos')input=`<div id="soUploaded"></div><input id="soPhoto" type="file" accept="image/jpeg,image/png"><p>仅上传本单授权照片，最大 1 MB；最多 6 张。</p>`;else if(f.type==='rates')input=`<div id="soRates"></div><input id="soDays" type="number" min="1" max="365" placeholder="租期天数"><input id="soRate" type="number" min="0" step="0.01" placeholder="整期澳元租金">${button('addRate','添加租期')}`;else if(['number','money','date'].includes(f.type))input=`<input name="${name}" type="${f.type==='date'?'datetime-local':'number'}" ${required} ${f.type!=='date'?`min="${f.min??0}" ${f.max==null?'':'max="'+f.max+'"'} step="${f.type==='money'?'0.01':'1'}"`:''} value="${esc(f.type==='money' && f.value!==''?Number(value||0)/100:f.type==='date'?formDate(value):value)}">`;else input=`<textarea name="${name}" ${required} maxlength="2000">${esc(value)}</textarea>`;return `<label class="sc-field"><span>${esc(f.label)}</span>${input}</label>`;}
function currentForm(a){
 if(!active || !a || a!==formAction || !$('soDialog')?.open || loadingDetail)return false;
 if(!currentSession()){$('soError').textContent=changedSession;return false;}
 const t=a.target;
 // Availability can change independently of the record, for example when the
 // original refund provider stops accepting receipt lookups.
 const available=(t?record?.actions:list?.createActions)?.some(candidate=>
   candidate.key===a.key && candidate.createKind===a.createKind &&
   JSON.stringify(candidate.defaults)===JSON.stringify(a.defaults));
 if(available && (t?t.id===record?.id && t.kind===record.kind && t.revision===record.revision && t.revision>=listedRevision(t.id) &&
   t.version===detailVersion:!!a.createKind))return true;
 $('soError').textContent='此记录已更新，请关闭表单并核对最新内容。';
 return false;
}
function form(a,source=null){
 if(!a||busy||pending||loadingDetail||sessionStorage.getItem(receiptKey())||$('soDialog').open)return;
 if(!source&&!a.createKind)return;
 if(source&&listedRevision(source.id)>source.revision){status('记录已变化，请刷新后重新核对。');return;}
 // Some actions create a related record. Keep their source distinct from the new id.
 const target=source?Object.freeze({id:source.id,kind:source.kind,revision:source.revision,version:detailVersion}):null;
 const opened=formAction={...a,target};
 photoIds=[...(a.fields.find(f=>f.type==="photos")?.value||[])];rates=structuredClone(a.fields.find(f=>f.type==='rates')?.value||[]);$('soDialog').innerHTML=`<h3>${esc(a.title)}</h3>${target?'<p class="sc-muted">'+esc(source.title)+' · '+esc(target.id)+'</p>':''}<p>${esc(a.confirmation)}</p><form id="soForm"><div class="sc-form-grid">${a.fields.map(field).join('')}${a.createKind==='DELIVERY'?'<p id="soDeliveryPrice" class="sc-wide sc-muted" aria-live="polite"></p>':''}</div><label><input type="checkbox" required>我已核对上述实际情况</label><p id="soError" role="alert"></p><div class="sc-footer">${button('close','取消')}<button>确认提交</button></div></form>`;renderRates();renderFormPhotos();$('soDialog').showModal();
 $('soPhoto')?.addEventListener('change',e=>upload(e,opened));
 $('soForm').onsubmit=e=>submit(e,opened);
 if(a.createKind==='DELIVERY')configureDeliveryForm($('soForm'));
 if(a.key==='RECEIVE')configureBoxReceipt($('soForm'));
}
function renderFormPhotos(){const box=$('soUploaded');if(box)box.innerHTML=photoIds.map((id,n)=>'<p>已选照片 '+(n+1)+' '+button('removePhoto','移除',`data-index="${n}"`)+'</p>').join('');}
function renderRates(){if($('soRates'))$('soRates').innerHTML=rates.map((r,n)=>`<p>${r.days} 天 · A$${(r.amountCents/100).toFixed(2)} ${button('removeRate','移除',`data-index="${n}"`)}</p>`).join('');}
function set(obj,key,value){
 const parts=key.split('.');
 if(parts.some(part=>!part||['__proto__','prototype','constructor'].includes(part)))throw Error('字段名称无效，请刷新。');
 const last=parts.pop();
 for(const part of parts)obj=(obj[part]??={});
 obj[last]=value;
}
function configureBoxReceipt(form){
 const field=key=>form.elements.namedItem('receipt.'+key);
 const sides=['lengthCm','widthCm','heightCm'].map(key=>field('boxDimensions.'+key)).filter(Boolean);
 if(!sides.length)return;
 const sync=()=>{
  const measure=Number(field('quantity').value)>0&&field('condition').value==='MATCH'&&field('storageSafety')?.value!=='REFUSED';
  for(const input of sides){
   input.disabled=!measure;
   input.closest('label').hidden=!measure;
  }
 };
 form.addEventListener('input',sync);
 form.addEventListener('change',sync);
 sync();
}
function amount(raw,scale){if(!/^\d+(\.\d{1,2})?$/.test(raw))throw Error('请核对金额或数量。');const v=Number(raw)*scale;if(Math.abs(v-Math.round(v))>0.000001||!Number.isSafeInteger(Math.round(v)))throw Error('金额最多两位小数，数量须整数。');return Math.round(v);}
function configureDeliveryForm(form){
 const source=form.elements.sourceKind;
 const sourceKind=()=>source?.value||formAction?.defaults?.sourceKind;
 const parts=Array.from(form.elements).filter(el=>el.name.startsWith('transport.'));
 const agreed=form.elements.feeCents;
 const sync=()=>{
  const structured=['RELEASE','ORDER'].includes(sourceKind());
  parts.forEach(el=>{el.disabled=!structured;el.closest('label').style.display=structured?'':'none';});
  agreed.disabled=structured;agreed.closest('label').style.display=structured?'none':'';
  const display=$('soDeliveryPrice');
  if(!structured){display.textContent=sourceKind()==='MOVING'?'已确认新版搬运报价的预约，本处保持 A$0。':'';return;}
  const values=new FormData(form);
  if(parts.some(el=>el.required&&!el.value)){display.textContent='出车 A$70。请填全装卸、行驶及楼梯明细，返程免费。';return;}
  try{
   const fee=deliveryFee(readDelivery(values));
   display.textContent='客户确认总价 A$'+(fee/100).toFixed(2)+'，含出车、装卸、本单行驶和适用附加费。';
  }catch(error){display.textContent=error.message;}
 };
 form.addEventListener('input',sync);source?.addEventListener('change',sync);sync();
}
function readDelivery(fields){
 const whole=key=>amount(String(fields.get('transport.'+key)||''),1);
 return {
  crew:whole('crew'),handlingMinutes:whole('handlingMinutes'),drivingMinutes:whole('drivingMinutes'),
  drivingCents:amount(String(fields.get('transport.drivingCents')||''),100),
  pickupStairs:whole('pickupStairs'),destinationStairs:whole('destinationStairs'),
  simpleAssembly:fields.has('transport.simpleAssembly'),
 };
}
function deliveryFee(t){
 if(!t.drivingMinutes&&t.drivingCents)throw Error('有行驶费用时请填写载物行驶分钟。');
 const stairs=floors=>floors?2000+Math.max(0,floors-3)*1000:0;
 return 7000+Math.ceil(t.handlingMinutes/30)*(t.crew===1?4000:6000)+t.drivingCents+
  stairs(t.pickupStairs)+stairs(t.destinationStairs)+(t.simpleAssembly?2000:0);
}
function submit(e,a){
 e.preventDefault();
 if(busy||pending||sessionStorage.getItem(receiptKey())||!currentForm(a))return;
 try{
   const f=new FormData(e.currentTarget);
   const body={...(a.defaults||{}),operationId:crypto.randomUUID(),revision:a.createKind?0:a.target.revision};
   if(a.createKind)body.id=crypto.randomUUID();
   else body.action=a.key;
   for(const item of a.fields){
     if(item.key.startsWith('transport.')||e.currentTarget.elements.namedItem(item.key)?.disabled)continue;
     const raw=String(f.get(item.key)||'').trim();
     let value;
     if(item.type==='photos'){
       if(item.required!==false&&!photoIds.length)throw Error('请上传本单照片。');
       value=photoIds.slice();
     }else if(item.type==='rates')value=structuredClone(rates);
     else if(item.type==='boolean')value=f.has(item.key);
     else if(!raw&&item.required===false)continue;
     else if(item.type==='money')value=amount(raw,100);
     else if(item.type==='number'||item.key==='workerId')value=amount(raw,1);
     else if(item.type==='date')value=new Date(raw).toISOString();
     else if(item.type==='userList')value=raw.split(/[\s,，]+/).map(n=>amount(n,1));
     else value=raw;
     set(body,item.key,value);
   }
   if(a.createKind==='DELIVERY'&&['RELEASE','ORDER'].includes(body.sourceKind)){
     body.transport=readDelivery(f);
     body.feeCents=deliveryFee(body.transport);
   }
   const path=a.createKind?'/create/'+a.createKind:recordPath(a.target)+a.target.id+'/actions';
   pending={path,body,method:'POST',title:a.title,photo:false};
   return send();
 }catch(e){$('soError').textContent=e.message;}
}
async function upload(e,a){
 const file=e.target.files[0];
 if(!file||busy||pending||sessionStorage.getItem(receiptKey())||!currentForm(a)||!a.target)return;
 if(file.size>1048576||!['image/jpeg','image/png'].includes(file.type)||photoIds.length>=6){
   $('soError').textContent='请选择不超过 1 MB 的 JPG 或 PNG，最多6张。';return;
 }
 const path=recordPath(a.target)+a.target.id+'/photos/'+crypto.randomUUID()+'?caption='+encodeURIComponent('本单操作凭证');
 pending={path,body:file,method:'PUT',title:'上传本单照片',photo:true};
 await send();
}
async function send(){
 if(busy||!pending)return;
 if(!currentSession()){
   status(changedSession);
   if($('soError'))$('soError').textContent=changedSession;
   return;
 }
 busy=true;
 const p=pending,session=epoch;
 $('soPending').innerHTML='<p>正在提交；如断网，请保留本页并重试原操作。</p>';
 if($('soError'))$('soError').textContent='';
 const fields='#soDialog button,#soDialog input,#soDialog select,#soDialog textarea';
 const controls=[...document.querySelectorAll(fields)];
 // Retries keep the same payload and the same conditional fields disabled.
 p.originallyDisabled??=new Set(controls.filter(control=>control.disabled));
 controls.forEach(control=>control.disabled=true);
 try{
   remember(p);
   const r=await api(p.path,p.body,p.method);
   if(!currentSession(session)||pending!==p)return;
   pending=null;sessionStorage.removeItem(receiptKey());
   if(p.photo){
     photoIds.push(r.id);renderFormPhotos();
   }else{
     closeForm();record=r;render();await loadList();
     if(record===r && listedRevision(r.id)>r.revision && !await syncDetail(r))return;
   }
   if(session===epoch)status('操作已确认。');
 }catch(e){
   if(!currentSession(session))return;
   status(e.message);
   if($('soError'))$('soError').textContent=e.message;
   if(e.status>=400&&e.status<500&&e.status!==408&&e.status!==429){
     pending=null;sessionStorage.removeItem(receiptKey());
     // A 409 may also be a business rule. Preserve editable inputs only if still current.
     if(e.status===409&&!p.photo&&formAction?.target&&!formAction.createKind){
       const original=record;
       await loadList();
       if(currentSession(session)){
         const fresh=await syncDetail(original,e.message);
         if(fresh&&record===fresh&&!currentForm(formAction))closeForm();
       }
     }
   }
 }finally{
   if(session===epoch){
     busy=false;
     if(!pending)document.querySelectorAll(fields+',#soDetail button,#soCreate button,#soMore button').forEach(control=>{
       control.disabled=p.originallyDisabled.has(control);
     });
     $('soPending').innerHTML='';
     const target=$('soDialog')?.open?$('soError'):$('soPending');
     if(pending)target.innerHTML=`<p class="sc-error">${esc(p.title)}结果待确认。保留本页，不能另建一笔。</p>${button('retry','重试原操作')}`;
   }
 }
}
document.addEventListener('click',e=>{
 if(!active)return;
 const row=e.target.closest('[data-so-id]');
 if(row){choose(row.dataset.soId);return;}
 const b=e.target.closest('[data-so-action]');
 if(!b)return;
 const a=b.dataset.soAction,n=Number(b.dataset.index);
 if(a==='reconcile'){reconcile();return;}
 if(a==='retry'){send();return;}
 if(busy||pending){status('请先核对原提交结果。');return;}
 if(a==='refresh')refreshSelection();
 if(a==='calendar')showCalendar();
 if(a==='calendarMore')showCalendar(true);
 if(a==='more')loadList(list.nextCursor);
 if(a==='create')form(list?.createActions[n]);
 if(a==='form' && record && $('soDetail').contains(b))form(record.actions[n],record);
 if(a==='close')closeForm();
 if(a==='removePhoto'){photoIds.splice(n,1);renderFormPhotos();return;}
 if(a==='removeRate'){rates.splice(n,1);renderRates();}
 if(a==='addRate'){
   try{
     const days=amount($('soDays').value,1),cents=amount($('soRate').value,100);
     if(days<1||days>365||rates.length>=6||rates.some(r=>r.days===days))throw Error('租期须在1—365天内且不重复，最多6档。');
     rates.push({days,amountCents:cents});renderRates();$('soDays').value='';$('soRate').value='';
   }catch(e){$('soError').textContent=e.message;}
 }
});
window.addEventListener('beforeunload',e=>{if(pending||busy){e.preventDefault();e.returnValue='';}});
async function syncDetail(original,conflict=''){
 const writing=busy,session=epoch;
 const current=()=>currentSession(session)&&record===original&&busy===writing&&!pending;
 if(!current())return false;
 try{
   const fresh=await readDetail(original.id,original.kind.startsWith('WAREHOUSE_'),original.revision);
   if(!current())return false;
   if(fresh.kind!==original.kind)throw Error('记录类别不匹配，请刷新。');
   record=fresh;render();
   return fresh;
 }catch(error){
   if(!current())return false;
   if(!conflict&&listedRevision(original.id)<=original.revision)throw error;
   closeForm();releasePhotos();record=null;$('soDetail').replaceChildren();
   status((conflict||(writing?'操作已确认。':''))+error.message);
   return false;
 }
}
async function refreshDispatch(){
 if(!active || busy || pending)return;
 const original=record;
 await loadList();
 if(!original || record!==original || busy || pending)return;
 const fresh=await syncDetail(original);
 if(!fresh||record!==fresh)return;
 if(formAction?.key==='DISPATCH'){
   const current=fresh.actions.find(action=>action.key==='DISPATCH');
   if(!current || current.defaults?.flowRevision!==formAction.defaults?.flowRevision){
     closeForm();status('取回安排已取消或已更新，请按当前记录办理。');return;
   }
 }
 if(formAction?.target && fresh.revision!==formAction.target.revision)
   $('soError').textContent='此订单已更新。请关闭表单并核对最新日期和报价，再提交。';
}
return {open,clear,refreshDispatch,openWarehouseRecord:id=>choose(id,true),openRecord:id=>choose(id),hasPending:()=>active&&(!!pending||busy||!!sessionStorage.getItem(receiptKey()))};
})();

document.addEventListener('click',async e=>{const x=e.target.closest('[data-so-inventory]');if(!x||!document.getElementById('soDetail')?.contains(x))return;const id=x.dataset.soInventory;await showSection('serviceCommerce');await ServiceCommerceAdmin.openRecord(id);});
