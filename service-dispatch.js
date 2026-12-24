/* Service intake and dispatch only; no ordinary marketplace operations. */
window.ServiceDispatchAdmin = (() => {
  'use strict';
  const $=id=>document.getElementById(id),esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money=x=>new Intl.NumberFormat('en-AU',{style:'currency',currency:'AUD'}).format((x??0)/100),time=x=>x?new Date(x).toLocaleString('zh-CN',{hour12:false}):'—',uid=()=>crypto.randomUUID();
  const labels={HOUSEHOLD:'整屋处理',MOVING:'单独搬运',BUYOUT:'回收',CONSIGN:'寄卖',STORE:'寄存',MOVE:'搬运',ADVICE:'需要建议',SUBMITTED:'待评估',NEEDS_INFO:'待补资料',QUOTED:'待接受报价',ACCEPTED:'已接受报价',REJECTED:'不承接 / 已拒绝',CANCELLED:'已取消',AWAITING_PLAN:'待安排时段',PLAN_OFFERED:'待客户确认时段',AWAITING_RESOURCES:'待确认资源',CONFIRMED:'预约已确认',CHANGE_REQUESTED:'待处理改约',CHANGE_OFFERED:'新时段待确认',RESOURCE_UNAVAILABLE:'资源无法安排',AWAITING_PAYMENT:'待预约款',PAYMENT_CHECKING:'付款待核实',SOURCE_UNAVAILABLE:'原申请已失效',UNPAID:'未付款',NOT_REQUIRED:'无需预约款',PENDING:'处理中',UNKNOWN:'结果待核实',FAILED:'已核实失败',PAID:'已核实到账',NONE:'无需退款',AWAITING_PAYMENT_CHECK:'先核对原付款',SUCCEEDED:'已核实成功'};
  const label=x=>labels[x]||x||'—',kv=(k,v)=>`<div class="sc-kv"><span>${esc(k)}</span><span>${esc(v)}</span></div>`,msg=t=>`<p class="sc-muted">${esc(t)}</p>`,card=(t,b)=>`<article class="sc-card"><h3>${esc(t)}</h3>${b}</article>`;
  const btn=(a,t,off=false,extra='')=>`<button type="button" data-sd-action="${a}" ${off?'disabled':''} ${extra}>${esc(t)}</button>`;
  let generation=0,photoGeneration=0,loadingDetail=false,active=false,busy=false,pending=null,selected=null,detail=null,booking=null,tab='request',mode='requests',listCursor=null,nextCursor=null,sequence=0,detailSequence=0;
  const controllers=new Set(),urls=new Set(),resourceRefs=new Set();
  const buyoutCostFields=['labourCost','tripCost','acquisitionCost'];
  const buyoutCalculations=new WeakMap();
  const current=(g,t)=>active&&generation===g&&authToken===t&&!!t&&state.currentSection==='serviceDispatch';
  function releasePhotos(){photoGeneration++;for(const u of urls)URL.revokeObjectURL(u);urls.clear();$('sdPhotos')?.replaceChildren();}
  function clear(){window.ServiceQuoteAssist?.close();generation++;active=false;for(const c of controllers)c.abort();controllers.clear();releasePhotos();detail=null;booking=null;selected=null;pending=null;busy=false;loadingDetail=false;resourceRefs.clear();const d=$('sdDialog');if(d?.open)d.close();$('serviceDispatchSection')?.replaceChildren();}
  const status=(t,error=false)=>{const e=$('sdStatus');if(e){e.textContent=t;e.className=error?'sc-error':'sc-muted';}};
  async function api(path,body){
    const g=generation,t=authToken,c=new AbortController();if(!current(g,t))throw Error('管理会话已变化。');controllers.add(c);const timer=setTimeout(()=>c.abort(),25000);
    try{const r=await fetch(API_BASE_URL+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+t,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:c.signal,cache:'no-store',credentials:'omit',redirect:'error'});
      if(!current(g,t))throw Error('管理会话已变化。');if(!r.ok){const j=await r.json().catch(()=>({})),e=Error(j.error||'暂时无法核对结果。');e.status=r.status;throw e;}const j=await r.json();if(!current(g,t))throw Error('管理会话已变化。');return j;
    }finally{clearTimeout(timer);controllers.delete(c);}
  }
  function localDate(t){const d=new Date(t);d.setMinutes(d.getMinutes()-d.getTimezoneOffset());return d.toISOString().slice(0,19);}
  function shell(){
    $('serviceDispatchSection').innerHTML=`<div class="sc-head"><div><h2>服务申请与取货调度</h2>${msg('免费评估 → 客户接受报价 → 确认时段与资源 → 现场验收')}</div>${btn('refresh','刷新')}</div><div class="sc-tabs"><button type="button" data-sd-mode="requests" aria-selected="true">申请与报价</button><button type="button" data-sd-mode="schedule" aria-selected="false">司机排班</button></div><p id="sdFlags" class="sc-notice"></p><p id="sdStatus" role="status" aria-live="polite"></p><div id="sdPending"></div>
    <form id="sdSearch" class="sc-tools"><input name="q" aria-label="区域、物品名称或申请编号" placeholder="区域、物品名称或完整申请编号" maxlength="120"><select name="status" aria-label="申请状态"><option value="">全部状态</option>${['SUBMITTED','NEEDS_INFO','QUOTED','ACCEPTED','REJECTED','CANCELLED'].map(s=>`<option value="${s}">${label(s)}</option>`).join('')}</select><select name="queue" aria-label="调度待办"><option value="">全部待办</option><option value="QUOTE">待评估报价</option><option value="BOOKING">待建立或确认预约</option><option value="CHANGE">待处理改约</option><option value="RESOURCES">待确认资源</option><option value="CONFIRMED">已确认取货</option></select><button class="sc-primary">检索</button></form>
    <div id="sdRequestBody" class="sc-layout"><div><div id="sdList" class="sc-list"></div><div id="sdPages" class="sc-tools"></div></div><div id="sdDetail">${card('选择服务申请',msg('从列表查看已提交的清单；未提交草稿不列入待办。'))}</div></div>
    <div id="sdSchedule" hidden><form id="sdScheduleFilter" class="sc-tools">${field('from','开始（本机时间）','datetime-local',localDate(Date.now()-3600000))}${field('to','结束（最多31天）','datetime-local',localDate(Date.now()+7*86400000))}${field('resource','司机 / 车辆 / 仓位编号','text','','maxlength="100"',false)}<button class="sc-primary">查看排班</button></form>${msg('已确认资源才占用排班；待客户确认的方案会标为暂占。改约期间仅显示仍保留的时段。仓位编号指具体预留位置，本表不计算长期仓储容量。')}<div id="sdScheduleRows"></div><div id="sdSchedulePages" class="sc-tools"></div></div><div id="sdPhotos" class="sc-photo-grid"></div><datalist id="sdResourceRefs"></datalist><dialog id="sdDialog" aria-labelledby="sdDialogTitle"></dialog>`;
    $('sdSearch').onsubmit=e=>{e.preventDefault();if(!blocked())loadList();};$('sdScheduleFilter').onsubmit=e=>{e.preventDefault();if(!blocked())loadSchedule();};
    $('serviceDispatchSection').querySelector('.sc-head').insertAdjacentHTML('beforeend',btn('pricing','收费设置'));
    $('sdDialog').addEventListener('cancel',e=>{if(busy||pending)e.preventDefault();});
  }
  const flags=d=>{$('sdFlags').textContent=`申请与报价${d.intakeEnabled?'已开放':'未开放'}；预约调度${d.fulfillmentEnabled?'已开放':'未开放'}。收款以每笔预约的核实记录为准，接受报价和登记资源均不代表已付款。`;};
  function blocked(){if(loadingDetail){status('正在核对最新记录，请稍候。');return true;}if(busy||pending){status('请先核对原操作结果，不要另建一笔。',true);return true;}return false;}
  async function open(){clear();active=true;mode='requests';tab='request';listCursor=null;nextCursor=null;shell();await loadList();}
  async function loadList(cursor){const g=generation,t=authToken,s=++sequence;status('正在读取申请…');try{
    const q=new URLSearchParams();for(const[k,v]of new FormData($('sdSearch')))if(v)q.set(k,v);if(cursor)q.set('cursor',cursor);
    const d=await api('/service-bookings/admin/requests?'+q);if(!current(g,t)||s!==sequence)return;flags(d);listCursor=cursor;nextCursor=d.nextCursor;
    $('sdList').innerHTML=d.items.map(i=>`<button type="button" class="sc-row" data-sd-open="${esc(i.id)}" aria-pressed="${i.id===selected}"><strong>${esc(i.names.join('、'))}</strong><p>${esc(label(i.status))} · ${i.quantity} 件</p>${msg(i.region+' · '+i.preferredDate+' '+i.preferredWindow)}${msg(i.bookingId?label(i.bookingStatus):'尚未建立预约')}</button>`).join('')||msg('没有符合条件的已提交申请。');
    $('sdPages').innerHTML=btn('first','回到首批')+(nextCursor?btn('next','下一批'):'');status(`已载入 ${d.items.length} 份申请${nextCursor?'，后面还有记录':''}。`);
    }catch(e){if(current(g,t)&&s===sequence)status(e.message,true);}}
  async function openDetail(id){if(blocked())return;selected=id;detail=null;booking=null;releasePhotos();$('sdDetail').innerHTML=msg('正在读取这份申请…');tab='request';await refreshDetail();}
  async function refreshDetail(){if(!selected)return;const g=generation,t=authToken,id=selected,s=++detailSequence;loadingDetail=true;status('正在核对最新记录…');try{
    const d=await api('/service-bookings/admin/requests/'+id),b=d.bookingId?await api('/service-bookings/admin/bookings/'+d.bookingId):null;
    if(!current(g,t)||s!==detailSequence||id!==selected)return;releasePhotos();detail=d;booking=b;flags(d);for(const r of $('sdList').querySelectorAll('[data-sd-open]'))r.setAttribute('aria-pressed',String(r.dataset.sdOpen===id));
    for(const p of [b?.activePlan,b?.offeredPlan])if(p?.resources)for(const ref of [p.resources.vehicleRef,...p.resources.crewRefs,p.resources.warehouseRef])if(ref)resourceRefs.add(ref);renderRefs();
    if(pending&&(pending.scope==='booking'?b?.operationIds:d.operationIds)?.includes(pending.body.operationId)){pending=null;status('原操作已在服务器确认。');}else status('记录已刷新。');renderDetail();renderPending();
    }catch(e){if(current(g,t)&&s===detailSequence)status(e.message,true);}finally{if(current(g,t)&&s===detailSequence)loadingDetail=false;}}
  function renderRefs(){$('sdResourceRefs').innerHTML=[...resourceRefs].map(r=>`<option value="${esc(r)}"></option>`).join('');}
  const action=(a,t,off=false,extra='')=>btn(a,t,busy||!!pending||off,extra);
  function renderDetail(){if(!detail)return;const d=detail,f=d.form,b=booking,canQuote=d.intakeEnabled&&['SUBMITTED','QUOTED'].includes(d.status)&&!b;
    let body='';
    if(tab==='request'){
      body=card('联系人与取货条件',kv('联系人',f.contactName)+kv('电话',f.contactPhone)+kv('取货地址',f.address)+kv('楼层 / 电梯',`${f.floor||'未填写'} / ${f.elevator?'有':'无'}`)+msg(f.accessNotes)+kv('期望日期 / 时段',`${f.preferredDate} / ${f.preferredWindow}`)+kv('最晚搬空日期',f.deadline||'未填写')+msg(f.notes));
      if(f.kind==='MOVING')body+=card('送达条件',kv('送达地址',f.destination)+kv('收货联系人',f.destinationContact)+kv('楼层 / 电梯',`${f.destinationFloor||'未填写'} / ${f.destinationElevator?'有':'无'}`)+msg(f.destinationAccessNotes));
      body+=f.items.map(i=>card(i.name,kv('类别 / 数量 / 意向',`${i.category} / ${i.quantity} 件 / ${label(i.disposition)}`)+kv('尺寸 / 拆装',`${i.dimensions||'未填'} / ${i.disassembly?'需拆装':'无需拆装'}`)+msg('已申报成色与问题：'+i.condition)+msg('配件：'+(i.accessories||'未填'))+kv('预计寄存 / 期望价格',`${i.storageDays} 天 / ${i.expectedPriceCents===null?'未填':money(i.expectedPriceCents)}`)+i.photoIds.map((pid,n)=>btn('photo','查看照片 '+(n+1),false,`data-id="${esc(pid)}"`)).join('')+(['BUYOUT','CONSIGN','STORE'].includes(i.disposition)&&i.photoIds.length?btn('marketAssessment','AI 估价与查价',false,`data-id="${esc(i.id)}"`):''))).join('');
      body+=`<div class="sc-tools">${action('quote','填写逐件报价',!canQuote)}${action('quoteAssist','车型与搬运测算',!canQuote)}${action('needsInfo','退回补充资料',!canQuote)}${action('decline','说明无法受理',!canQuote)}</div>`;
    }
    if(tab==='quote'){
      body=d.currentQuote?quoteView(d.currentQuote):msg('尚无有效报价。评估免费；客户接受报价后再安排预约。');body+=action('quote','提供新版逐件报价',!canQuote)+action('quoteAssist','车型与搬运测算',!canQuote);
      if(!canQuote)body+=msg('已接受、待补资料或已结束的申请不能直接覆盖报价。');
    }
    if(tab==='booking'){
      if(!b)body=msg(d.status==='ACCEPTED'?'客户已接受报价，请由客户在 App 点击“进入预约安排”。建立安排单后刷新本页，即可提供时段与排班。':'客户接受报价并建立预约后，在此安排取货。');
      else{
        const editable=d.fulfillmentEnabled&&!b.cancellation&&b.sourceAvailable&&!b.inspectionId;
        body=card('预约与资金状态',kv('预约编号',b.id)+kv('当前状态',label(b.status))+kv('建议车型',b.vehicle)+kv('预约款要求',money(b.requiredCents))+kv('已付预约款',b.payment.paidCents===null?'结果未知，待核实':money(b.payment.paidCents))+kv('收款状态',label(b.payment.status))+kv('退款状态',label(b.refund.status))+kv('应退 / 已退',`${b.refund.dueCents===null?'待核实':money(b.refund.dueCents)} / ${money(b.refund.refundedCents)}`)+msg(b.reservationTerms)+msg(b.resourceIssue||''));
        if(b.changeRequest)body+=card('客户改约申请',kv('期望新时段',`${time(b.changeRequest.startsAt)} → ${time(b.changeRequest.endsAt)}`)+msg(b.changeRequest.reason)+msg(b.originalSlotRetained?'新方案确认前保留原时段，不能直接覆盖客户已确认安排。':'原取货时段已释放。撤回申请后仍需重新安排。'));
        for(const[k,title]of [['activePlan','当前确认时段'],['offeredPlan','待客户确认的新方案']]){const p=b[k];if(p)body+=card(title,(new Date(p.startsAt).toLocaleDateString('en-CA',{timeZone:'Australia/Adelaide'})!==new Date(p.endsAt).toLocaleDateString('en-CA',{timeZone:'Australia/Adelaide'})?msg('原时段跨午夜，无法编入单日司机清单。请联系客户核对并重新安排。'):'')+kv('开始 → 结束',`${time(p.startsAt)} → ${time(p.endsAt)}`)+kv('确认有效至',time(p.expiresAt))+kv('人数',p.crewCount)+msg(p.policy.summary)+kv('免费取消提前小时数 / 费用上限',`${p.policy.freeBeforeHours} 小时 / ${money(p.policy.feeCapCents)}`)+(p.resources?kv('车辆',p.resources.vehicleRef)+kv('司机与搬运人员',p.resources.crewRefs.join('、'))+kv('预留仓位',p.resources.warehouseRef||'无需仓位')+msg('合作方确认依据：'+p.resources.supplierConfirmation):msg('资源尚未确认'))+action('resources','安排 / 更新本时段资源',!editable,`data-id="${p.id}"`));}
        body+=`<div class="sc-tools">${action('plan','提供预约 / 改约方案',!editable||!!b.activePlan&&!b.changeRequest)}${action('unavailable','登记资源无法安排',!editable)}${action('cost','登记已发生成本',!editable||!b.activePlan)}</div>`;
        body+=buttonResources(b.id);
        if(b.inspectionId)body+=msg('现场验收已开始，预约安排不能再直接修改。验收编号：'+b.inspectionId+(b.handoverConfirmed?'；货主已确认交接。':''));
        body+=card('实际成本记录',b.costs.map(c=>kv(c.description,money(c.amountCents))+msg(time(c.incurredAt)+' · 凭证编号：'+c.evidenceReference)).join('')||msg('没有已登记成本。'));
        if(b.cancellation)body+=card('取消记录',msg(b.cancellation.reason)+kv('取消时间',time(b.cancellation.at))+kv('保留费用',money(b.cancellation.retainedCents)));
      }
    }
    if(tab==='history')body=card('申请与预约记录',[...d.events,...(b?.events||[])].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)).map(e=>`<p>${esc(e.message)}</p>${msg(time(e.at))}${e.quote?`<details><summary>当时报价快照</summary>${quoteView(e.quote)}</details>`:''}<hr>`).join(''));
    $('sdDetail').innerHTML=card(f.items.map(i=>i.name).join('、'),kv('申请编号',d.id)+kv('货主 / 状态',`#${d.ownerId} / ${label(d.status)}`))+`<div class="sc-tabs" role="tablist">${[['request','申请资料'],['quote','逐件报价'],['booking','预约取货'],['history','操作记录']].map(([k,n])=>`<button type="button" role="tab" data-sd-tab="${k}" aria-selected="${tab===k}">${n}</button>`).join('')}</div><div role="tabpanel">${body}</div>`;
  }
  const buttonResources=id=>`<div class="sc-tools">${btn('resourceManager','工作端与仓位容量',false,`data-id="${id}"`)}${btn('fieldManager','现场验收与交接',false,`data-id="${id}"`)}</div>`;

  function transportFields(prior) {
    const t=prior||{};
    return `<fieldset class="sc-wide sc-card"><legend>本单搬运费用</legend>
      <p>出车 A$70。装卸单人 A$80／小时、双人 A$120／小时，按半小时进位。载物行驶金额逐单填写，返程免费。</p>
      <div class="sc-form-grid">${select('crew','装卸人数',[['1','单人'],['2','双人']],String(t.crew??1))}
      ${int('handlingMinutes','预计装卸合计（分钟）',t.handlingMinutes??'',0,720)}
      ${int('drivingMinutes','预计载物行驶（分钟）',t.drivingMinutes??'',0,720)}
      ${amount('driving','本单行驶金额（A$）',t.drivingCents==null?'':t.drivingCents/100)}
      ${int('pickupStairs','取货端需爬楼层数',t.pickupStairs??0)}
      ${int('destinationStairs','送达端需爬楼层数',t.destinationStairs??0)}
      <label class="sc-check"><input type="checkbox" name="simpleAssembly" ${t.simpleAssembly?'checked':''}>简单拆装整单 A$20</label></div></fieldset>`;
  }
  function previewTransport(t) {
    const stairs=floors=>floors?2000+Math.max(0,floors-3)*1000:0;
    return [
      {label:'出车费',amountCents:7000},
      {label:'装卸搬运费',amountCents:Math.ceil(t.handlingMinutes/30)*(t.crew===1?4000:6000)},
      {label:'行驶费（本单确认价）',amountCents:t.drivingCents},
      {label:'取货楼梯费',amountCents:stairs(t.pickupStairs)},
      {label:'送达楼梯费',amountCents:stairs(t.destinationStairs)},
      {label:'简单拆装',amountCents:t.simpleAssembly?2000:0},
    ].filter(fee=>fee.amountCents>0);
  }
  function buyoutFields(n) {
    return `<details class="sc-wide sd-buyout-input" hidden><summary>核算本件回收报价</summary>
      <div class="sc-form-grid">
        ${field('comparable'+n,'手动参考价（整行合计，空格隔开，留空使用已选估价）','text','','',false)}
        ${field('labourCost'+n,'分摊的人工搬运成本（A$）','number','','min="0" step="0.01"',false)}
        ${field('tripCost'+n,'分摊的出车与行驶成本（A$）','number','','min="0" step="0.01"',false)}
        ${field('acquisitionCost'+n,'整理、处置等其他直接成本（A$）','number','','min="0" step="0.01"',false)}
      </div>
      <input type="hidden" name="marketAssessment${n}">
      <input type="hidden" name="appliedMarketAssessment${n}">
      <p id="sdQuoteMarket${n}" class="sc-muted" hidden></p>
      ${btn('buyoutEstimate','计算建议回收价',false,`data-index="${n}"`)}
      <p id="sdBuyoutEstimate${n}" class="sc-muted"></p></details>`;
  }
  function invalidateBuyoutCalculation(form,n,keepPrice=false){
    const fields=form.elements,price=fields['price'+n];
    if(buyoutCalculations.get(price)?.applied&&!keepPrice)price.value='';
    buyoutCalculations.delete(price);
    fields['appliedMarketAssessment'+n].value='';
    $('sdBuyoutEstimate'+n).textContent='';
  }
  async function estimateBuyout(n){
    const dialog=$('sdForm'),fields=dialog.elements;
    const item=detail.form.items[n], requestId=detail.id, revision=detail.revision;
    const comparableTotals=fields['comparable'+n].value.trim().split(/[\s,，]+/).filter(Boolean).map(value=>number(value,100));
    const costs=buyoutCostFields.map(key=>fields[key+n].value.trim());
    if(!costs.some(Boolean))throw Error('请填写已核对的直接成本。没有费用可填 0。');
    const directCostsCents=costs.reduce((sum,value)=>sum+number(value||'0',100),0);
    const marketAssessmentId=comparableTotals.length?'':fields['marketAssessment'+n].value;
    const body={revision,itemId:item.id,directCostsCents,comparableTotals};
    if(marketAssessmentId)body.marketAssessmentId=marketAssessmentId;
    invalidateBuyoutCalculation(dialog,n);
    $('sdFormError').textContent='';
    const price=fields['price'+n],calculation={applied:false};
    buyoutCalculations.set(price,calculation);
    const isCurrent=()=>$('sdForm')===dialog&&detail?.id===requestId&&detail.revision===revision
      &&fields['kind'+n].value==='BUYOUT'&&fields['accept'+n].checked&&buyoutCalculations.get(price)===calculation;
    let result;
    try{result=await api('/service-bookings/admin/requests/'+requestId+'/buyout-estimate',body);}
    catch(error){if(isCurrent())throw error;return;}
    if(!isCurrent())return;
    const display=$('sdBuyoutEstimate'+n);
    if(result.suggestedCents===null){display.textContent='请先选一份按新品价折算的估价，或手动填写参考价。';return;}
    price.value=(result.suggestedCents/100).toFixed(2);
    calculation.applied=true;
    fields['appliedMarketAssessment'+n].value=result.source==='MARKET_NEW_RETAIL'?marketAssessmentId:'';
    const source=result.source==='MARKET_NEW_RETAIL'?'按同款新品价折算':'手动参考价';
    display.textContent=`${source} · 二手估值 ${money(result.resaleCents)}，直接成本 ${money(result.directCostsCents)}，利润与滞销预留 ${money(result.reserveCents)}，建议买断价 ${money(result.suggestedCents)}。`;
  }
  function quoteView(q){const f=detail.form,accepted=q.lines.filter(l=>l.accepted),buyout=accepted.filter(l=>l.disposition==='BUYOUT').reduce((s,l)=>s+l.amountCents,0),consign=accepted.filter(l=>l.disposition==='CONSIGN').reduce((s,l)=>s+l.amountCents,0),feeLines=q.transport?previewTransport(q.transport):q.fees,fees=feeLines.reduce((s,l)=>s+l.amountCents,0);
    return card('逐件金额 · 每行是该行全部数量的合计',q.lines.map(l=>kv(f.items.find(i=>i.id===l.itemId)?.name||l.itemId,`${l.accepted?label(l.disposition):'不承接'} / ${money(l.amountCents)}${l.disposition==='CONSIGN'?' / 成交佣金 '+l.commissionBasisPoints/100+'%':''}`)+msg(l.note)).join(''))+card('费用与预约款',feeLines.map(l=>kv(l.label,money(l.amountCents))).join('')+kv('回收报价合计',money(buyout))+kv('寄卖预计售价（尚未成交）',money(consign))+(q.consignmentPickup?kv('寄卖取件计费依据',q.consignmentPickup.quantity+' 件 / '+q.consignmentPickup.volumeLitres/1000+' m³'+(q.consignmentPickup.onRouteSmallItems?' · 顺路免费':' · 交接后整批另收')):kv('服务费合计',money(fees)))+kv('预约款（按下方规则抵扣或退还）',money(q.reservationCents))+msg(q.reservationTerms)+(accepted.length&&accepted.every(l=>l.disposition==='BUYOUT')?kv('回收款扣除服务费后的预计净额',money(Math.max(0,buyout-fees)))+(fees>buyout?kv('仍需支付服务费',money(fees-buyout)):''):'')+msg('回收款、寄卖预计收入、服务费和预约款分别列示；预约款不再重复计入服务费。'))+card('方案条件',kv('车型建议',q.vehicle)+kv('取货时段建议',q.pickupWindow)+kv('报价有效至',time(q.expiresAt))+msg('寄存 / 寄卖：'+q.storageTerms)+msg('改约与取消：'+q.cancellationTerms)+msg(q.notes));
  }
  function field(n,t,type='text',value='',extra='',required=true){return `<label class="sc-field ${type==='textarea'?'sc-wide':''}"><span>${esc(t)}</span>${type==='textarea'?`<textarea name="${n}" ${required?'required':''} rows="3" maxlength="2000">${esc(value)}</textarea>`:`<input name="${n}" type="${type}" value="${esc(value)}" ${required?'required':''} ${type==='datetime-local'?'step="1"':''} ${extra}>`}</label>`;}
  const select=(n,t,opts,value)=>`<label class="sc-field"><span>${esc(t)}</span><select name="${n}" required>${opts.map(([v,t])=>`<option value="${esc(v)}" ${v===value?'selected':''}>${esc(t)}</option>`).join('')}</select></label>`;
  const amount=(n,t,v='')=>field(n,t,'number',v,'min="0" max="1000000" step="0.01"');
  const int=(n,t,v='',min=0,max=100)=>field(n,t,'number',v,`min="${min}" max="${max}" step="1"`);
  function number(v,scale=1){const s=String(v??'').trim();if(!(scale===100?/^\d+(\.\d{1,2})?$/:/^\d+$/).test(s))throw Error('请填写非负金额（最多两位小数）或整数。');const[a,b='']=s.split('.'),n=Number(a)*scale+Number(b.padEnd(scale===100?2:0,'0')||0);if(!Number.isSafeInteger(n)||n>100000000)throw Error('数值超出范围。');return n;}
  async function openPricing(){
    if(blocked())return;
    const settings=await api('/service-requests/admin/pricing');
    const {consignment,storage,productInstantDiscount,consignmentExpiryReminder={enabled:true,localTime:'09:00'}}=settings.rules;
    const boxes=[['regularBox','普通箱'],['mediumBox','中型箱']];
    const sizes=[['lengthCm','长'],['widthCm','宽'],['heightCm','高']];
    const dialog=$('sdDialog');
    dialog.innerHTML=`<h3 id="sdDialogTitle">收费与交易立减</h3><form id="sdPricingForm">
      <div class="sc-form-grid">
        ${amount('promotion','寄卖活动佣金 (%)',consignment.promotionBasisPoints/100)}
        ${amount('standard','寄卖常规佣金 (%)',consignment.standardBasisPoints/100)}
        ${field('promotionEndsOn','活动最后一天（阿德莱德当地时间，含当天）','date',consignment.promotionEndsOn)}
        ${msg('客户确认报价时锁定费率。活动结束后未确认的优惠报价需重新报价。约定期内免仓租，取件费在交接时独立结算，不抵佣金。')}
        ${msg('顺路小件 1–2 件且合计不超过 1 m³ 可免取件费。其他按批取较高档。1 / 2 / 4 m³ 以内及超过 4 m³，或 1–3 / 4–5 / 6–7 / 8 件以上，依次收 A$30 / 50 / 70 / 100。')}
        ${boxes.map(([k,label])=>amount(k,label+'月价（A$／箱）',storage[k].monthlyCents/100)+sizes.map(([size,short])=>
          field(k+size,label+short+'（cm）','number',storage[k].dimensions?.[size]??'','min="1" max="300" step="1"',false)).join('')).join('')}
        ${amount('minimumFurniture','家具整单月价起点（A$）',storage.furnitureMinimumCents/100)}
        ${amount('furnitureRate','家具测量单价（A$／m³／30天）',storage.furnitureCentsPerM3Per30Days/100)}
        ${amount('instantDiscount','商品交易立减（A$，0 为关闭）',(productInstantDiscount?.amountCents??0)/100)}
        ${amount('instantDiscountMinimum','交易立减最低商品金额（A$）',(productInstantDiscount?.minimumCents??0)/100)}
        ${field('expiryReminderTime','寄卖到期提醒时间（阿德莱德）','time',consignmentExpiryReminder.localTime,'step="60"')}
        <label class="sc-field"><span>寄卖到期自动提醒</span><input name="expiryReminderEnabled" type="checkbox" ${consignmentExpiryReminder.enabled?'checked':''}></label>
      </div>
      ${msg('新寄卖和寄存报价使用已保存费率。商品交易立减与所选商品券择高，适用于之后生成的商品付款。箱子规格可留空，填时请填齐长、宽、高。')}
      ${msg('仓库寄卖的截止日仍有效。系统在到期次日的设定时间发送站内提醒（如已启用推送，也发送推送）；每份当前寄卖协议只发一次。')}
      <p id="sdPricingError" class="sc-error" role="alert"></p><div class="sc-footer">${btn('close','取消')}<button class="sc-primary">保存设置</button></div>
    </form>`;
    dialog.showModal();
    $('sdPricingForm').onsubmit=async event=>{
      event.preventDefault();
      if(busy)return;
      const form=event.currentTarget,data=new FormData(form);
      const value=(key,scale)=>number(data.get(key),scale);
      busy=true;
      const submit=form.querySelector('.sc-primary');
      submit.disabled=true;
      try{
        const storageBoxes=Object.fromEntries(boxes.map(([key])=>{
          const filled=sizes.some(([size])=>String(data.get(key+size)||'').trim());
          const dimensions=filled?Object.fromEntries(sizes.map(([size])=>[size,value(key+size)])):null;
          return [key,{monthlyCents:value(key,100),dimensions}];
        }));
        await api('/service-requests/admin/pricing',{revision:settings.revision,rules:{
          consignment:{promotionBasisPoints:value('promotion',100),standardBasisPoints:value('standard',100),
            promotionEndsOn:String(data.get('promotionEndsOn'))},
          storage:{...storageBoxes,furnitureMinimumCents:value('minimumFurniture',100),
            furnitureCentsPerM3Per30Days:value('furnitureRate',100)},
          productInstantDiscount:{amountCents:value('instantDiscount',100),minimumCents:value('instantDiscountMinimum',100)},
          consignmentExpiryReminder:{enabled:data.get('expiryReminderEnabled')==='on',localTime:String(data.get('expiryReminderTime'))},
        }});
        if($('sdPricingForm')!==form)return;
        dialog.close();
        dialog.replaceChildren();
        status('收费与寄卖到期提醒设置已保存。');
        if(selected)await refreshDetail();
      }catch(error){if($('sdPricingForm')===form)$('sdPricingError').textContent=error.message;}
      finally{if($('sdDialog')===dialog){busy=false;submit.disabled=false;}}
    };
  }
  function storageChoices(pricing){
    const rates=pricing?.storage;
    const box=(kind,name)=>{
      const r=rates?.[kind];
      return name+(r?` · ${money(r.monthlyCents)}／30天 · ${r.dimensions?`${r.dimensions.lengthCm} × ${r.dimensions.widthCm} × ${r.dimensions.heightCm} cm`:'实物尺寸待核对'}`:'');
    };
    return [['REGULAR_BOX',box('regularBox','普通箱')],['MEDIUM_BOX',box('mediumBox','中型箱')],
      ['FURNITURE',rates?`家具 · 整单 ${money(rates.furnitureMinimumCents)}／30天起`:'家具']];
  }
  function form(action,id){const d=detail,b=booking,f=d.form;let title='',body='',scope='request',revision=d.revision;
    if(action==='quote'){
      const q=d.currentQuote, moving=f.kind==='MOVING', rate=d.pricing?.commissionBasisPoints;
      title='逐件报价';
      body=msg('每行金额是该行全部件数合计。寄存及搬运物品的商品金额填零。');
      if(rate!=null)body+=msg(`本单寄卖成交佣金 ${rate/100}%，客户确认报价后锁定。`);
      if(d.pricing?.promotionEndsOn&&rate!==d.pricing.standardCommissionBasisPoints)
        body+=msg(`活动截至阿德时间 ${d.pricing.promotionEndsOn} 当天。逾期未确认须重新报价。`);
      if(!moving)body+=msg('寄存接受箱子和家具，每 30 天计一个月。寄卖家具按成交价抽成。');
      const estimate=d.events?.filter(e=>e.type==='SUBMIT').at(-1)?.storageEstimate;
      if(estimate)body+=msg(estimate);
      body+=f.items.map((i,n)=>{
        const l=q?.lines.find(l=>l.itemId===i.id);
        const choices=d.quoteDispositions?.[i.id]??(moving?['MOVE']:['BUYOUT','CONSIGN','STORE']);
        const previous=l?.disposition??i.disposition;
        const kind=choices.includes(previous)?previous:choices.includes('CONSIGN')?'CONSIGN':choices[0];
        const current=l?.accepted!==false&&kind==='CONSIGN'?(rate??l?.commissionBasisPoints??0)/100:0;
        return `<fieldset class="sc-card sc-wide sd-quote-line" data-item="${i.id}">
          <legend>${esc(i.name)} · ${i.quantity}件 · 已申报 ${esc(i.condition)}</legend>
          <label class="sc-check"><input type="checkbox" name="accept${n}" ${l?.accepted===false?'':'checked'}>可以承接</label>
          ${!moving && ['','其他','其它','other'].includes((i.category||'').trim().toLowerCase()) ? '<label class="sc-check"><input type="checkbox" name="verifiedFurniture'+n+'" '+(l?.furnitureConfirmed?'checked':'')+'>已查看照片，确认此件是家具（寄卖时填写）</label>':''}
          <div class="sc-form-grid">${select('kind'+n,'处理方式',choices.map(k=>[k,label(k)]),kind)}
          ${amount('price'+n,'该行合计金额（A$）',kind==='BUYOUT'?'':l?l.amountCents/100:['STORE','MOVE'].includes(kind)?0:'')}
          ${amount('commission'+n,'寄卖成交服务费 %',current)}
          ${!moving?select('storageKind'+n,'寄存计价类型',storageChoices(d.pricing),l?.storageKind??d.storageKinds?.[i.id]??'REGULAR_BOX'):''}
          ${!moving?amount('boxMonthly'+n,'人工报价 · 每箱每 30 天（A$）',l?.boxMonthlyCents!=null?l.boxMonthlyCents/100:''):''}
          ${!moving?field('estimatedVolume'+n,'每件家具体积（升，寄卖必填）','number',l?.estimatedVolumeLitres??'', 'min="1" max="8000000" step="1"',false):''}
          ${field('note'+n,'逐件说明 / 不承接原因','textarea',l?.note||'', '',false)}
          ${!moving?buyoutFields(n):''}</div></fieldset>`;
      }).join('');
      if(moving)body+=transportFields(q?.pricing?.transport);
      else {
        body+='<div id="sdPickupBlock" class="sc-wide" hidden><label class="sc-field"><span>已确认顺路小件取件（1–2 件且合计不超过 1 m³）</span><input type="checkbox" name="onRouteSmallItems" '+(q?.consignmentPickup?.onRouteSmallItems?'checked':'')+'></label><p id="sdPickupHint" role="status"></p></div>';
        const monthlyCents=q?.pricing?.commissionOnly ? q.furnitureMonthlyCents : undefined;
        const initialMonthlyCents=monthlyCents??d.pricing?.storage?.furnitureMinimumCents;
        body+=amount('furnitureMonthly','人工报价 · 本单全部寄存家具合计每 30 天（A$）',initialMonthlyCents==null?'':initialMonthlyCents/100);
      }
      body+=field('vehicle','建议车型','text',q?.vehicle||'')
        +field('pickupWindow','取货时段建议','text',q?.pickupWindow||'')
        +field('expires','报价有效至（本机时间）','datetime-local',localDate(Date.now()+86400000))
        +amount('reservation','预约款（A$，寄存预付由系统按月价和预计天数计算）',q?.reservationCents!=null?q.reservationCents/100:0)
        +field('reservationTerms','预约款抵扣 / 退款说明','textarea',q?.reservationTerms||'预约款依本单约定抵扣或退还。')
        +field('storageTerms','预计仓期与补充约定','textarea','以本次确认的委托期限为准。')
        +field('cancellationTerms','改期的补充约定','textarea','变更取件时间请提前联系 ReOwn。')
        +field('notes','其他说明（含现场差异处理）','textarea',q?.notes||'', '',false);
    }else if(['needsInfo','decline'].includes(action)){title=action==='needsInfo'?'退回补充资料':'说明无法受理';body=msg('本操作使旧报价失效，保留历史。只处理尚未接受且未预约的申请。')+field('reason','请明确告知客户需要补充的内容或无法受理的原因','textarea');
    }else{scope='booking';revision=b.revision;
      if(action==='plan'){title='提供预约 / 改约方案';body=(b.earliestServiceAt&&Date.parse(b.earliestServiceAt)>Date.now()?msg('寄卖和回收最早履约时间：'+time(b.earliestServiceAt)):'')+field('starts','开始（本机时间）','datetime-local',b.changeRequest?localDate(b.changeRequest.startsAt):'',b.earliestServiceAt?'min="'+esc(localDate(b.earliestServiceAt))+'"':'')+field('ends','结束（阿德莱德同一天，不超过12小时）','datetime-local',b.changeRequest?localDate(b.changeRequest.endsAt):'')+field('expires','客户确认截止（不得晚于取货开始）','datetime-local')+int('crewCount','司机与搬运人员总数','',1,6)+(b.pricingVersion
        ?msg('出车前免费。客户出车后取消，从当单预收款扣已约定出车费。')+amount('feeCap','取消费最高金额（不超过预收款和 A$70）',Math.min(7000,b.requiredCents)/100)
        :field('policyVersion','取消规则版本 / 标识')+int('freeHours','可免费取消的提前小时数','',0,168)+amount('feeCap','取消费最高金额（不超过预约款）')+field('summary','取消规则与成本说明','textarea'));}
      if(action==='resources'){const p=[b.activePlan,b.offeredPlan].find(p=>p?.id===id),r=p.resources;title='安排司机、车辆与仓位';body=msg(`${time(p.startsAt)} → ${time(p.endsAt)}；需要 ${p.crewCount} 名人员。请使用固定编号，同一资源不要换名字登记。`)+field('vehicleRef','车辆固定编号','text',r?.vehicleRef||'','maxlength="100" list="sdResourceRefs"')+field('crewRefs','司机与搬运人员固定编号（每行一人）','textarea',r?.crewRefs.join('\n')||'')+field('warehouseRef','预留仓位编号'+(b.requiresWarehouse?'（必填）':'（无需仓位可留空）'),'text',r?.warehouseRef||'','maxlength="100" list="sdResourceRefs"',b.requiresWarehouse)+field('confirmation','合作方确认依据 / 预约编号','text',r?.supplierConfirmation||'','maxlength="200"')+msg('只有已经与司机、车辆及仓位合作方确认后才提交。本页不向司机发消息，也不替客户确认预约。');}
      if(action==='unavailable'){title='登记资源无法安排';body=msg('释放本单原资源安排。客户仍需选择改约或取消；平台无法履约的取消不扣预约款。')+field('reason','无法安排的具体原因','textarea');}
      if(action==='cost'){title='登记实际发生成本';body=amount('amount','已发生金额（A$）')+field('description','成本说明')+field('reference','对应凭证编号（不填银行卡号）')+field('incurred','发生时间（本机时间）','datetime-local',localDate(Date.now()))+msg('登记实际成本不会直接扣客户费用。取消仍由客户核对当前规则下的费用预览。');}
    }
    const dialog=$('sdDialog');dialog.innerHTML=`<h3 id="sdDialogTitle">${title}</h3>${msg(f.items.map(i=>i.name).join('、'))}<form id="sdForm"><div class="sc-form-grid">${body}</div><label class="sc-check"><input type="checkbox" name="checked" required>我已核对清单、金额与实际安排。</label><p id="sdFormError" class="sc-error" role="alert"></p><div class="sc-footer">${btn('close','取消')}<button class="sc-primary">核对本次提交</button></div></form>`;
    if(action==='quote'){configureQuoteLines();loadQuoteTemplates(d.id,d.revision);}dialog.showModal();
    $('sdForm').onsubmit=async e=>{
      e.preventDefault();
      const f=e.currentTarget,button=e.submitter,requestId=selected,g=generation,t=authToken;
      if(button)button.disabled=true;
      try{
        const command=make(action,id,new FormData(f));
        let preview;
        // Both warehouse prepayments and consignment pickup are calculated by
        // the server. Never show the unpriced input as the final confirmation.
        if(command.quote?.lines.some(line=>line.accepted&&['STORE','CONSIGN'].includes(line.disposition))){
          const result=await api('/service-requests/'+requestId+'/quote-preview',{operationId:uid(),revision,...command});
          if(!current(g,t)||selected!==requestId||$('sdForm')!==f||!dialog.open)return;
          preview=result.currentQuote;
          if(!preview || (command.quote.lines.some(line=>line.accepted&&line.disposition==='CONSIGN')&&!preview.consignmentPickup)){
            throw new Error('未能核实本批取件费用，请刷新后再试。');
          }
        }
        confirmation({title,scope,revision,command,action,preview});
      }catch(error){if($('sdForm')===f)$('sdFormError').textContent=error.message;}
      finally{if(button)button.disabled=false;}
    };
  }
  function configureQuoteLines(){
    const f=$('sdForm'), rate=detail.pricing?.commissionBasisPoints;
    const refreshDeposit=()=>{
      const accepted=detail.form.items.map((_,n)=>n).filter(n=>f.elements['accept'+n].checked);
      const moving=detail.form.kind==='MOVING';
      f.elements.reservation.readOnly=!moving;
      if(!moving)f.elements.reservation.value=0;
      if(!moving) {
        const batch=accepted.filter(n=>f.elements['kind'+n].value==='CONSIGN');
        const route=f.elements.onRouteSmallItems;
        $('sdPickupBlock').hidden=!batch.length;
        const quantity=batch.reduce((n,k)=>n+detail.form.items[k].quantity,0);
        const litres=batch.reduce((n,k)=>n+detail.form.items[k].quantity*Number(f.elements['estimatedVolume'+k].value),0);
        const measured=batch.length && batch.every(k=>Number(f.elements['estimatedVolume'+k].value)>0);
        route.disabled=!measured||quantity>2||litres>1000;
        if(route.disabled)route.checked=false;
        const tier=Math.max(quantity<=3?0:quantity<=5?1:quantity<=7?2:3,litres<=1000?0:litres<=2000?1:litres<=4000?2:3);
        const fee=route.checked?0:[30,50,70,100][tier];
        $('sdPickupHint').textContent=measured?'整批寄卖 '+quantity+' 件，合计 '+litres/1000+' m³。交接后单独收取 A$'+fee+' 取件费。未售不收佣金。':'请填写全部寄卖行的每件搬运体积，1 m³ 为 1000 升。';
      }
      const hasStorage=accepted.some(n=>f.elements['kind'+n].value==='STORE');
      f.elements.reservation.closest('label').style.display=hasStorage?'none':'';
      const monthly=f.elements.furnitureMonthly;
      if(monthly){
        monthly.disabled=!accepted.some(n=>f.elements['kind'+n].value==='STORE'&&f.elements['storageKind'+n].value==='FURNITURE');
        monthly.closest('label').style.display=monthly.disabled?'none':'';
      }
    };
    f.addEventListener('change',refreshDeposit);
    f.addEventListener('input',e=>{if(e.target.name?.startsWith('estimatedVolume'))refreshDeposit();});
    detail.form.items.forEach((_,n)=>{
      const fields=f.elements,kind=fields['kind'+n],accept=fields['accept'+n],price=fields['price'+n],commission=fields['commission'+n];
      const applied=fields['appliedMarketAssessment'+n];
      const update=()=>{
        commission.value=accept.checked&&kind.value==='CONSIGN'?(rate==null?'':rate/100):0;
        commission.readOnly=true;
        const isPriced=accept.checked&&['BUYOUT','CONSIGN'].includes(kind.value);
        price.readOnly=!isPriced;
        if(!isPriced)price.value=0;
        if(applied&&(kind.value!=='BUYOUT'||!accept.checked)){
          if(applied.value)price.value=0;
          applied.value='';
          fields['marketAssessment'+n].value='';
          $('sdQuoteMarket'+n).hidden=true;
        }
        const storageKind=fields['storageKind'+n];
        if(storageKind){
          const storageType=detail.storageKinds?.[detail.form.items[n].id];
          const furniture=storageType==='FURNITURE';
          storageKind.disabled=!accept.checked||kind.value!=='STORE';
          storageKind.closest('label').style.display=storageKind.disabled?'none':'';
          for(const option of storageKind.options){
            option.disabled=(option.value==='FURNITURE')!==furniture;
            option.hidden=option.disabled;
          }
          if(storageKind.selectedOptions[0]?.disabled)storageKind.value=Array.from(storageKind.options).find(o=>!o.disabled).value;
          const boxMonthly=fields['boxMonthly'+n];
          boxMonthly.disabled=storageKind.disabled||furniture;
          if(!boxMonthly.disabled && !boxMonthly.value){
            const box=storageKind.value==='MEDIUM_BOX'?detail.pricing?.storage?.mediumBox:detail.pricing?.storage?.regularBox;
            if(box)boxMonthly.value=box.monthlyCents/100;
          }
          boxMonthly.closest('label').style.display=boxMonthly.disabled?'none':'';
          const volume=fields['estimatedVolume'+n];
          volume.required=accept.checked&&kind.value==='CONSIGN';
          volume.disabled=!volume.required&&(storageKind.disabled||storageKind.value!=='FURNITURE');
          volume.closest('label').style.display=volume.disabled?'none':'';
          refreshDeposit();
        }
        const estimate=kind.closest('fieldset').querySelector('.sd-buyout-input');
        if(estimate)estimate.hidden=kind.value!=='BUYOUT'||!accept.checked;
      };
      const change=()=>{if(applied)invalidateBuyoutCalculation(f,n);update();};
      kind.addEventListener('change',change);
      fields['storageKind'+n]?.addEventListener('change',()=>{fields['boxMonthly'+n].value='';update();});
      accept.addEventListener('change',change);
      if(applied){
        price.addEventListener('input',()=>invalidateBuyoutCalculation(f,n,true));
        for(const key of ['comparable',...buyoutCostFields]){
          fields[key+n].addEventListener('input',()=>invalidateBuyoutCalculation(f,n));
        }
      }
      update();
    });
    refreshDeposit();
  }
  function make(a,id,d){const s=k=>String(d.get(k)||'').trim(),n=k=>number(s(k)),m=k=>number(s(k),100),stamp=k=>{const v=new Date(s(k));if(!Number.isFinite(v.getTime()))throw Error('请填写有效时间。');return v.toISOString();};
    if(a==='quote'){
      const lines=[...$('sdForm').querySelectorAll('.sd-quote-line')].map((row,i)=>({itemId:row.dataset.item,
        accepted:d.has('accept'+i),disposition:s('kind'+i),amountCents:m('price'+i),
        commissionBasisPoints:m('commission'+i),note:s('note'+i),
        ...(s('kind'+i)==='CONSIGN' && d.has('verifiedFurniture'+i)?{furnitureConfirmed:true}:{}),
        ...(d.has('boxMonthly'+i)?{boxMonthlyCents:m('boxMonthly'+i)}:{}),
        ...(d.has('storageKind'+i)?{storageKind:s('storageKind'+i)}:{}),
        ...(s('estimatedVolume'+i)?{estimatedVolumeLitres:n('estimatedVolume'+i)}:{})}));
      const buyoutEstimates=lines.flatMap((line,i)=>{
        const assessmentId=s('appliedMarketAssessment'+i);
        return line.accepted&&line.disposition==='BUYOUT'&&assessmentId?[{itemId:line.itemId,assessmentId}]:[];
      });
      const transport=detail.form.kind==='MOVING'?{crew:n('crew'),handlingMinutes:n('handlingMinutes'),
        drivingMinutes:n('drivingMinutes'),drivingCents:m('driving'),pickupStairs:n('pickupStairs'),
        destinationStairs:n('destinationStairs'),simpleAssembly:d.has('simpleAssembly')}:null;
      if(transport?.drivingCents&&!transport.drivingMinutes)throw Error('有行驶费时请填写载物行驶时长。');
      return {quote:{id:uid(),currency:'AUD',expiresAt:stamp('expires'),lines,fees:[],...(transport?{transport}:{}),
        ...(d.has('onRouteSmallItems')?{onRouteSmallItems:true}:{}),
        ...(d.has('furnitureMonthly')?{furnitureMonthlyCents:m('furnitureMonthly')}:{}),
        ...(buyoutEstimates.length?{buyoutEstimates}:{}),
        ...(detail.pricing?.revision!==undefined?{pricingRevision:detail.pricing.revision}:{}),
        vehicle:s('vehicle'),pickupWindow:s('pickupWindow'),reservationCents:m('reservation'),
        reservationTerms:s('reservationTerms'),storageTerms:s('storageTerms'),cancellationTerms:s('cancellationTerms'),notes:s('notes')}};
    }
    if(['needsInfo','decline'].includes(a))return {action:a==='needsInfo'?'NEEDS_INFO':'DECLINE',reason:s('reason')};
    if(a==='plan'){
      const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Australia/Adelaide'});
      if(day.format(new Date(stamp('starts')))!==day.format(new Date(stamp('ends'))))throw Error('取货时段须在阿德莱德同一天内，不能跨午夜。');
    }
    if(a==='plan')return {action:'OFFER_PLAN',plan:{id:uid(),startsAt:stamp('starts'),endsAt:stamp('ends'),expiresAt:stamp('expires'),crewCount:n('crewCount'),policy:{version:booking?.pricingVersion??s('policyVersion'),freeBeforeHours:booking?.pricingVersion?0:n('freeHours'),feeCapCents:m('feeCap'),summary:booking?.pricingVersion?'已确认的出车取消规则':s('summary')}}};
    if(a==='resources')return {action:'CONFIRM_RESOURCES',planId:id,vehicleRef:s('vehicleRef'),crewRefs:s('crewRefs').split('\n').map(s=>s.trim()).filter(Boolean),warehouseRef:s('warehouseRef')||null,supplierConfirmation:s('confirmation')};
    if(a==='unavailable')return {action:'RESOURCE_UNAVAILABLE',reason:s('reason')};
    if(a==='cost')return {action:'RECORD_COST',costId:uid(),amountCents:m('amount'),description:s('description'),evidenceReference:s('reference'),incurredAt:stamp('incurred')};
  }
  async function loadQuoteTemplates(requestId,revision){
    const g=generation,t=authToken;
    try{const result=await api('/service-operations/management/templates');if(!current(g,t)||selected!==requestId||detail.revision!==revision||!$('sdForm'))return;const rows=result.items.filter(x=>x.serviceKind===detail.form.kind);if(!rows.length)return;
      const box=document.createElement('div');box.className='sc-card';box.id='sdTemplatePicker';box.innerHTML='<label>经营报价模板 <select id="sdTemplateId"><option value="">选择模板</option>'+rows.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.title)+' · '+esc(x.region)+'</option>').join('')+'</select></label><label class="sc-check"><input id="sdTemplateRegionConfirmed" type="checkbox">已核对本单区域、接收品类和模板适用范围</label><button id="sdApplyTemplate" type="button">带入条款与参考预约款</button><p>仅填写当前草稿；不改逐件估值，不预订资源，不向客户发送。</p>';$('sdForm').prepend(box);
      $('sdApplyTemplate').onclick=()=>{const x=rows.find(r=>r.id===$('sdTemplateId').value);if(!x||!$('sdTemplateRegionConfirmed').checked){$('sdFormError').textContent='请选择模板并核对适用范围。';return;}const form=$('sdForm');form.elements.vehicle.value=x.vehicle;if(!form.elements.reservation.readOnly)form.elements.reservation.value=x.reservationCents/100;for(const k of ['reservationTerms','storageTerms','cancellationTerms'])form.elements[k].value=x[k];form.elements.notes.value=[x.conditionTerms,x.damageTerms,x.unsoldTerms,x.pricingNote].join('；');$('sdFormError').textContent='已带入草稿。请核对所有收费和逐件估值，再通过原报价确认步骤发送。';};
    }catch(e){if(current(g,t)&&$('sdFormError'))$('sdFormError').textContent='模板暂未加载；可以手动填写报价。';}
  }
  function confirmation(c){const old=$('sdForm');old.hidden=true;const box=document.createElement('div');box.id='sdConfirm';const fields=[...old.querySelectorAll('.sc-field')].map(el=>kv(el.querySelector('span').textContent,el.querySelector('select')?.selectedOptions[0]?.textContent||el.querySelector('input,textarea')?.value||''));box.innerHTML=`<p class="sc-notice">核对后再提交；这一步不代表客户已接受、预约已付款或实际取货完成。</p>${c.command.quote?quoteView(c.preview??c.command.quote):fields.join('')}<div class="sc-footer">${btn('edit','返回修改')}<button type="button" class="sc-primary" id="sdCommit">确认提交</button></div>`;$('sdDialog').append(box);
    $('sdCommit').onclick=()=>{if(blocked())return;pending={scope:c.scope,title:c.title,path:c.scope==='booking'?`/service-bookings/${booking.id}/operator`:c.action==='quote'?`/service-requests/${selected}/quote`:`/service-bookings/admin/requests/${selected}/review`,body:{operationId:uid(),revision:c.revision,...c.command}};send();};
  }
  function renderPending(){const h=$('sdPending');if(h)h.innerHTML=pending?`<div class="sc-notice">${esc(pending.title)}：等待确认原操作结果。${btn('retry','重试原操作',busy)}${btn('refresh','刷新核对',busy)}</div>`:'';}
  async function send(){if(busy||loadingDetail||!pending)return;const g=generation,t=authToken,p=pending;busy=true;renderPending();for(const b of $('sdDialog').querySelectorAll('button'))b.disabled=true;let note='',definite=false;
    try{await api(p.path,p.body);if(!current(g,t))return;pending=null;$('sdDialog').close();$('sdDialog').replaceChildren();}
    catch(e){if(!current(g,t))return;definite=e.status&&e.status<500&&e.status!==408;if(definite){pending=null;note=e.message+(e.status===409?' 请关闭表单核对最新记录后重新打开，原内容仍保留供核对。':' 请修改原表单。');$('sdConfirm')?.remove();if($('sdForm'))$('sdForm').hidden=false;}else{note='结果未知，请刷新核对或重试原操作，不要另建一笔。';$('sdDialog').close();}}
    finally{if(current(g,t)){busy=false;await refreshDetail();if(!current(g,t))return;if(!pending)await loadList(listCursor);if(!current(g,t))return;renderPending();if(note&&pending||definite)status(note,true);else status('服务器已确认，列表和详情已刷新。');if(definite&&$('sdFormError'))$('sdFormError').textContent=note;for(const b of $('sdDialog').querySelectorAll('button'))b.disabled=false;}}
  }
  async function photo(pid){const g=generation,t=authToken,id=selected,c=new AbortController();controllers.add(c);const timer=setTimeout(()=>c.abort(),20000);releasePhotos();const pg=photoGeneration;try{const r=await fetch(`${API_BASE_URL}/service-requests/${id}/photos/${pid}`,{headers:{Authorization:'Bearer '+t},signal:c.signal,cache:'no-store',credentials:'omit',redirect:'error'});if(!r.ok||!/^image\/(png|jpeg)(;|$)/i.test(r.headers.get('Content-Type')||''))throw Error('照片读取失败。');const chunks=[];let size=0;const reader=r.body.getReader();try{while(true){const x=await reader.read();if(x.done)break;size+=x.value.length;if(size>2*1024*1024)throw Error('照片超过预览限制。');chunks.push(x.value);}}finally{await reader.cancel().catch(()=>{});}if(!current(g,t)||selected!==id||photoGeneration!==pg)return;const u=URL.createObjectURL(new Blob(chunks,{type:r.headers.get('Content-Type')}));urls.add(u);const img=new Image();img.alt='本申请的物品照片';img.src=u;await img.decode();if(!current(g,t)||selected!==id||photoGeneration!==pg){URL.revokeObjectURL(u);return;}$('sdPhotos').append(img);$('sdPhotos').scrollIntoView({block:'nearest'});}catch(e){if(current(g,t))status(e.message,true);}finally{clearTimeout(timer);controllers.delete(c);}}
  async function openMarketAssessment(itemId) {
    if (blocked() || !detail) return;
    const item = detail.form.items.find(row => row.id === itemId);
    if (!item) return;
    const dialog = $('sdDialog'), requestId = selected, session = authToken, opened = generation;
    const base = '/service-requests/admin/requests/' + requestId;
    const path = base + '/market-assessment/' + itemId;
    dialog.innerHTML = '<div id="sdMarket"><h3>AI 估价与市场比对 · ' + esc(item.name) + '</h3>'
      + '<p class="sc-muted" role="status" id="sdMarketStatus">正在读取记录…</p>'
      + '<form id="sdMarketSearch"><label class="sc-field"><span>补充品牌、型号或搜索词</span>'
      + '<input name="hint" maxlength="120" autocomplete="off"></label>'
      + '<div class="sc-tools"><button type="submit" disabled>重新查找</button>'
      + '<button id="sdMarketRefresh" type="button">刷新结果</button><button id="sdMarketClose" type="button">关闭</button></div></form>'
      + '<label class="sc-field" id="sdMarketHistory" hidden><span>查价记录</span><select id="sdMarketRun"></select></label>'
      + '<div id="sdMarketResult" aria-live="polite"></div><div class="sd-market-compare">'
      + '<section aria-label="申请图片"><h4>用户提交的照片</h4><div id="sdMarketOriginals"></div></section>'
      + '<section aria-label="比对图片"><h4>价格来源</h4><div id="sdMarketSources"></div></section></div></div>';
    const panel = $('sdMarket'), message = $('sdMarketStatus'), searchForm = $('sdMarketSearch'), choices = $('sdMarketRun');
    const photos = new Map(), loading = new Map();
    let timer, runs = [], sending = false, revision = 0, originals = '', requestedRun = '';
    const visible = () => dialog.open && panel.isConnected && selected === requestId && current(opened, session);
    dialog.addEventListener('close', () => {
      clearTimeout(timer);
      for (const url of photos.values()) URL.revokeObjectURL(url);
      if (panel.isConnected) panel.remove();
    }, { once: true });
    $('sdMarketClose').onclick = () => dialog.close();
    dialog.showModal();

    function picture(target, route, description) {
      const image = document.createElement('img');
      image.alt = description;
      image.decoding = 'async';
      target.append(image);
      if (!loading.has(route)) {
        const pending = fetch(API_BASE_URL + route, {
          headers: { Authorization: 'Bearer ' + session }, cache: 'no-store', credentials: 'omit',
          redirect: 'error', signal: AbortSignal.timeout(15_000),
        }).then(async response => {
          if (!response.ok || !/^image\/(png|jpeg|webp)$/.test(response.headers.get('content-type') ?? '')) throw Error('图片不可用。');
          const blob = await response.blob();
          if (!visible()) return '';
          const url = URL.createObjectURL(blob);
          photos.set(route, url);
          return url;
        });
        loading.set(route, pending);
      }
      void loading.get(route).then(url => {
        if (url && visible() && image.isConnected) image.src = url;
      }).catch(() => {
        loading.delete(route);
        if (visible() && image.isConnected) image.replaceWith(document.createTextNode('图片暂时无法读取。'));
      });
    }

    function render() {
      const run = runs.find(row => row.id === choices.value), report = run?.result;
      const output = $('sdMarketResult'), sources = $('sdMarketSources');
      sources.replaceChildren();
      output.innerHTML = run && !run.current ? msg('这份记录对应旧申请资料或已经结束的申请。') : '';
      if (!report) {
        sources.innerHTML = msg('暂无可比对的商品图片。');
        return;
      }
      if (report.modelName) output.innerHTML += kv('疑似型号', report.modelName);
      output.innerHTML += kv('照片分析', report.observations);
      if (run.searchHint) output.innerHTML += kv('查价线索', run.searchHint);
      if (report.buyoutScope === 'SMALL_GOODS' || report.buyoutScope === 'NEEDS_REVIEW') {
        const note = report.buyoutScope === 'SMALL_GOODS'
          ? '普通小件一般不回收。确有例外时，请逐件人工确认。'
          : '暂无法确认属于家具回收范围，请人工核对照片与申请资料。';
        output.innerHTML += msg(note);
        return;
      }
      if (report.query) output.innerHTML += kv('搜索词', report.query);
      const retail = report.priceSource === 'NEW_RETAIL';
      const estimate = report.estimate;
      const canApplyPrice = () => run.current && run.latestForIntake && run.retailVerificationCurrent
        && run.retailPriceFresh && Date.parse(run.retailPriceExpiresAt) > Date.now();
      if (retail && estimate && !canApplyPrice()) {
        output.innerHTML += msg('这份价格需重新核实后才能带入报价。');
      }
      if (retail) {
        const grades = { LIKE_NEW: '近新', GOOD: '轻微使用痕迹', FAIR: '明显使用痕迹', WORN: '外观磨损较多', NEEDS_REVIEW: '待核对' };
        output.innerHTML += kv('成色判断', grades[report.conditionGrade] || '待核对');
        if (estimate) {
          const priceLabel = canApplyPrice() ? '同款新品现价' : '历史新品参考价';
          output.innerHTML += kv(priceLabel, money(estimate.newUnitCents) + '／件')
            + kv('二手估价区间', money(estimate.lowCents) + ' – ' + money(estimate.highCents) + '／件')
            + kv('建议二手估值', report.quantity + ' 件合计 ' + money(estimate.suggestedTotalCents));
        } else {
          output.innerHTML += msg(report.newPriceCount
            ? '已找到同款新品价，成色待人工确认。'
            : '未找到可核验的同款新品现价。可补充品牌、型号或货号后重查。');
        }
      } else {
        output.innerHTML += msg('这是旧版查价记录。重新查找可按新品价折算。');
        if (estimate) output.innerHTML += kv('历史二手参考', money(estimate.suggestedTotalCents));
      }
      if (retail && estimate?.buyoutBeforeCostsCents != null) {
        output.innerHTML += kv('回收参考上限，待扣直接成本', money(report.estimate.buyoutBeforeCostsCents));
        if (canApplyPrice() && item.disposition === 'BUYOUT' && detail?.intakeEnabled
            && ['SUBMITTED','QUOTED'].includes(detail.status) && !booking) {
          const use = document.createElement('button');
          use.type = 'button';
          use.textContent = '用这份查价核算回收报价';
          use.onclick = () => {
            if (!visible() || blocked() || !detail.intakeEnabled || !['SUBMITTED','QUOTED'].includes(detail.status) || booking) return;
            if (!canApplyPrice()) { render(); return; }
            const n = detail.form.items.findIndex(candidate => candidate.id === itemId);
            if (n < 0) return;
            dialog.close();
            form('quote');
            const quote = $('sdForm');
            quote.elements['marketAssessment'+n].value = run.id;
            quote.elements['accept'+n].checked = true;
            quote.elements['kind'+n].value = 'BUYOUT';
            quote.elements['kind'+n].dispatchEvent(new Event('change'));
            const source = $('sdQuoteMarket'+n);
            source.hidden = false;
            source.textContent = '已选新品价折算结果，整行二手估值 ' + money(estimate.suggestedTotalCents) + '。';
            const cost = quote.elements['labourCost'+n];
            cost.closest('details').open = true;
            cost.focus();
          };
          output.append(use);
        }
      }
      const matchLabels = { LIKELY_SAME: '疑似同款', SIMILAR: '相似款', UNSURE: '待人工核对' };
      const priceLabels = { CONDITIONAL_ASKING: '附条件报价（待核对）', NEW_ASKING: '新品现价', USED_ASKING: '二手挂牌价', UNKNOWN_ASKING: '公开标价' };
      for (const candidate of report.comparisons) {
        const source = document.createElement('article');
        const url = new URL(candidate.url);
        const imageLabel = {
          SOURCE_PAGE: '已保存的商品原网页截图',
          PRODUCT_CAPTURE: '早期查价比对卡片',
          SOURCE_PHOTO: '已保存来源商品图，原网页截图不可用',
        }[candidate.evidenceKind] || '已保存的来源商品图';
        source.className = 'sc-card';
        source.innerHTML = '<h4>' + esc(candidate.title) + '</h4>'
          + (candidate.priceKind==='UNVERIFIED' ? msg('报价与商品不符，未采用金额。') : kv(priceLabels[candidate.priceKind] || '公开价格', money(candidate.priceCents)))
          + (candidate.evidenceId === estimate?.sourceEvidenceId ? msg('本次估价采用此价') : '')
          + kv(matchLabels[candidate.match] || '待核对', candidate.matchReason)
          + msg(imageLabel + ' · ' + time(candidate.observedAt))
          + (url.protocol === 'https:' ? '<a href="' + esc(url.href) + '" target="_blank" rel="noopener noreferrer">打开商品来源</a>' : '');
        sources.append(source);
        picture(source, base + '/market-evidence/' + candidate.evidenceId, imageLabel);
      }
      if (!report.comparisons.length) sources.innerHTML = msg('没有找到可核实价格和图片的商品。可以补充品牌或型号再查。');
    }

    function showOriginals(ids) {
      const key = ids.join(',');
      if (originals === key) return;
      originals = key;
      const container = $('sdMarketOriginals');
      container.replaceChildren();
      for (const id of ids) picture(container, '/service-requests/' + requestId + '/photos/' + id, item.name + '的申请照片');
    }

    async function refresh() {
      if (!visible()) return;
      const attempt = ++revision;
      clearTimeout(timer);
      try {
        const result = await api(path);
        if (!visible() || attempt !== revision) return;
        const selectedRun = requestedRun || choices.value;
        runs = result.runs;
        showOriginals(result.photoIds ?? item.photoIds);
        const latest = runs[0], working = latest?.current && ['QUEUED', 'RUNNING'].includes(latest.status);
        $('sdMarketHistory').hidden = !latest;
        const reports = { QUEUED: '已排队', RUNNING: '正在查价', READY: '已生成比对记录', FAILED: '本次查价失败，可重新查找', SUPERSEDED: '原资料已更新' };
        choices.innerHTML = runs.map(run => '<option value="' + esc(run.id) + '">' + esc(time(run.createdAt) + ' · ' + reports[run.status]) + '</option>').join('');
        if (runs.some(run => run.id === selectedRun)) choices.value = selectedRun;
        requestedRun = '';
        message.textContent = !result.providerReady ? '查价服务尚未接通，已排队的申请会保留。'
          : latest ? reports[latest.status] + (working && latest.searchHint ? ' · 线索 ' + latest.searchHint : '') : '还没有查价记录。';
        searchForm.querySelector('button[type="submit"]').disabled = sending || !result.canSearch;
        render();
        if (working && result.providerReady) timer = setTimeout(refresh, 4000);
      } catch (error) {
        if (visible() && attempt === revision) message.textContent = error.message;
      }
    }

    $('sdMarketRefresh').onclick = refresh;
    choices.onchange = render;
    searchForm.onsubmit = async event => {
      event.preventDefault();
      if (sending || !visible()) return;
      sending = true;
      searchForm.querySelector('button[type="submit"]').disabled = true;
      try {
        const receipt = await api(path, { searchHint: String(new FormData(searchForm).get('hint') ?? '') });
        requestedRun = receipt.id;
      } catch (error) {
        if (visible()) message.textContent = error.message;
      } finally {
        sending = false;
        if (visible()) await refresh();
      }
    };
    showOriginals(item.photoIds);
    await refresh();
  }
  async function loadSchedule(cursor){const g=generation,t=authToken,s=++sequence;status('正在读取排班…');try{const f=new FormData($('sdScheduleFilter')),q=new URLSearchParams({from:new Date(f.get('from')).toISOString(),to:new Date(f.get('to')).toISOString()});if(f.get('resource'))q.set('resource',String(f.get('resource')).trim());if(cursor)q.set('cursor',cursor);const d=await api('/service-bookings/admin/schedule?'+q);if(!current(g,t)||s!==sequence)return;flags(d);nextCursor=d.nextCursor;listCursor=cursor;
    $('sdScheduleRows').innerHTML=d.items.map(p=>{for(const x of [p.resources.vehicleRef,...p.resources.crewRefs,p.resources.warehouseRef])if(x)resourceRefs.add(x);return card(`${time(p.startsAt)} → ${time(p.endsAt)}`,kv('地区 / 货主',`${p.region} / #${p.ownerId}`)+kv('状态',!p.sourceAvailable?'原申请失效，需核对资源占用':p.originalSlotRetained?'改约处理中，原时段保留':p.customerAccepted?label(p.status):'已落实资源，暂占待客户确认')+kv('司机与搬运人员',p.resources.crewRefs.join('、'))+kv('车辆 / 车型',`${p.resources.vehicleRef} / ${p.vehicle}`)+kv('预留仓位',p.resources.warehouseRef||'无需仓位')+`<button type="button" data-sd-schedule-open="${p.sourceId}" ${p.sourceAvailable?'':'disabled'}>打开对应预约</button>`);}).join('')||msg('此时段内没有符合条件的已分配资源。未分配的预约请查看申请待办。');renderRefs();$('sdSchedulePages').innerHTML=btn('first','回到首批')+(nextCursor?btn('next','下一批'):'');status(`本批显示 ${d.items.length} 个资源占用时段${nextCursor?'；后面还有预约，请继续翻页':''}。本批按开始时间排序。`);
    }catch(e){if(current(g,t)&&s===sequence)status(e.message,true);}}
  async function changeMode(m){if(blocked())return;mode=m;sequence++;releasePhotos();$('sdSearch').hidden=m!=='requests';$('sdRequestBody').hidden=m!=='requests';$('sdSchedule').hidden=m!=='schedule';for(const b of document.querySelectorAll('[data-sd-mode]'))b.setAttribute('aria-selected',String(b.dataset.sdMode===m));listCursor=null;nextCursor=null;if(m==='requests')await loadList();else await loadSchedule();}
  document.addEventListener('click',async e=>{const x=e.target.closest('[data-sd-action],[data-sd-open],[data-sd-tab],[data-sd-mode],[data-sd-schedule-open]');if(!x||x.disabled||!$('serviceDispatchSection')?.contains(x))return;try{
    if(x.dataset.sdMode)return changeMode(x.dataset.sdMode);if(x.dataset.sdOpen)return openDetail(x.dataset.sdOpen);if(x.dataset.sdTab){if(!blocked()){tab=x.dataset.sdTab;renderDetail();}return;}
    if(x.dataset.sdScheduleOpen){if(blocked())return;await changeMode('requests');await openDetail(x.dataset.sdScheduleOpen);tab='booking';renderDetail();return;}
    const a=x.dataset.sdAction;if(a==='marketAssessment')return openMarketAssessment(x.dataset.id);
    if(a==='quoteAssist'){
      if(blocked())return;
      const id=selected,revision=detail.revision;
      return window.ServiceQuoteAssist.open({detail,api,onUse:(vehicle,result)=>{
        if(!detail||selected!==id||detail.revision!==revision)return;
        form('quote');
        const fields=$('sdForm').elements;
        fields.vehicle.value=vehicle.name;
        if(fields.crew&&[1,2].includes(vehicle.crew))fields.crew.value=vehicle.crew;
        for(const line of result.storageLines??[]){
          const index=detail.form.items.findIndex(item=>item.id===line.itemId);
          const kind=fields['storageKind'+index];
          if(!kind||kind.disabled)continue;
          kind.value=line.kind;
          kind.dispatchEvent(new Event('change'));
          if(line.kind==='FURNITURE')fields['estimatedVolume'+index].value=line.volumeLitres;
        }
        $('sdFormError').textContent='车型和仓储测算已带入草稿。请核对逐件类型和预计占用体积，再发给客户。';
      }});
    }
    if(a==='resourceManager'){if(blocked())return;const id=x.dataset.id;await showSection('serviceResources');return window.ServiceResourcesAdmin.selectBooking(id);}if(a==='fieldManager'){if(blocked())return;const id=x.dataset.id;await showSection('serviceField');return window.ServiceFieldAdmin.open(id);}if(a==='retry')return send();if(a==='refresh'){if(busy||loadingDetail)return;const g=generation,t=authToken;if(mode==='requests'){await refreshDetail();if(current(g,t))await loadList(listCursor);}else await loadSchedule(listCursor);return;}
    if(a==='pricing')return await openPricing();
    if(a==='first'||a==='next'){if(blocked())return;return mode==='requests'?loadList(a==='next'?nextCursor:undefined):loadSchedule(a==='next'?nextCursor:undefined);}
    if(a==='close'){if(!busy){$('sdDialog').close();$('sdDialog').replaceChildren();}return;}if(a==='edit'){$('sdConfirm').remove();$('sdForm').hidden=false;return;}if(a==='buyoutEstimate'){const f=$('sdForm');try{await estimateBuyout(Number(x.dataset.index));}catch(error){if($('sdForm')===f)$('sdFormError').textContent=error.message;}return;}if(a==='photo')return photo(x.dataset.id);if(!blocked())form(a,x.dataset.id);
    }catch(error){status(error.message,true);}});
  return {open,clear};
})();
