(()=>{'use strict';
const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),uid=()=>crypto.randomUUID();
const testHost='reown-staging-api-reown-test.up.railway.app';
const test=location.hostname===testHost||document.documentElement?.dataset?.reownEnvironment==='reown-test';
const local=['localhost','127.0.0.1'].includes(location.hostname);
const base=test?'https://'+testHost:local?(location.port==='8801'?location.origin:'http://localhost:8080'):'https://campus-reuse-backend-production.up.railway.app';
const labels={DISPATCH:'调度',FINANCE:'财务',APPROVER:'独立复核'},states={CONFIRMED:'预约已确认',PROPOSED:'待复核',APPROVED:'已批准',CLOSED:'已核清',PENDING:'待核对',UNKNOWN:'结果未明',PROOF_RECORDED:'凭证待确认',CANCELLED:'已取消',REJECTED:'已退回',ASSIGNED:'已派单',ACCEPTED:'已接受',DELIVERED:'已交付'};
let bookingMode=false;
let token=sessionStorage.getItem('reownStaffToken')||'',me=null,cursor=null,targetCursor=null,record=null,busy=false,epoch=0,receipt=null,photos=[],urls=[];
const message=s=>{$('status').textContent=s;if($('dialog').open&&$('dialogStatus'))$('dialogStatus').textContent=s;},receiptKey=()=>`reownStaffReceipt-${me?.id}`;
function controls(){
 for(const e of document.querySelectorAll('button'))e.disabled=busy||!!receipt;
 for(const e of $('dialog').querySelectorAll('input,select,textarea'))e.disabled=busy||!!receipt;
 $('logout').disabled=busy;$('reconcile').disabled=busy;$('reconcile').hidden=!receipt;
 if($('dialogReconcile')){
  $('dialogReconcile').disabled=busy;$('dialogReconcile').hidden=!receipt;
  $('close').disabled=busy;$('close').textContent=receipt?'稍后处理':'取消';
 }
}
function showForm(){
 $('dialog').insertAdjacentHTML('beforeend','<p id="dialogStatus" role="status"></p><button type="button" id="dialogReconcile" hidden>核对上次提交</button>');
 $('dialogReconcile').onclick=reconcile;
 $('close').onclick=()=>$('dialog').close();
 $('dialog').showModal();
}
async function api(path,body,method=body?'POST':'GET',type='application/json',blob=false){const t=token,g=epoch;const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+t,...(body?{'Content-Type':type}:{})},body:body?(type==='application/json'?JSON.stringify(body):body):undefined,credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(25000)});if(t!==token||g!==epoch)throw Error('工作会话已变化。');if(!r.ok){const j=await r.json().catch(()=>({})),e=Error(j.error||'暂时无法核对。');e.status=r.status;throw e;}return blob?r.blob():r.json();}
const staff=(p,b,m,t,blob)=>api('/service-operations/staff'+p,b,m,t,blob);
function forgetReceipt(){receipt=null;sessionStorage.removeItem(receiptKey());controls();}
async function write(path,body,recordId){if(busy||receipt)return;busy=true;receipt={recordId,operationId:body.operationId,revision:body.revision,creating:path==='/approvals'};sessionStorage.setItem(receiptKey(),JSON.stringify(receipt));controls();try{const d=await staff(path,body);forgetReceipt();$('dialog').close();await show(d.id);await list();message('本次提交已确认。');}catch(e){if(e.status>=400&&e.status<500&&e.status!==408&&e.status!==429)forgetReceipt();message(e.message+(receipt?' 请先核对上次提交，不另建一笔。':''));}finally{busy=false;controls();}}
async function reconcile(){
 if(!receipt||busy)return;
 busy=true;controls();
 const previous=receipt;
 const restore=description=>{
  forgetReceipt();
  if($('dialogReconcile')&&!$('dialog').open)$('dialog').showModal();
  message(description);
 };
 try{
  const d=await staff('/documents/'+previous.recordId);
  const committed=d.operationIds.includes(previous.operationId);
  render(d);
  if(!committed&&d.revision===previous.revision){
   restore('上次操作尚未写入，请核对原表单再提交。');
   return;
  }
  forgetReceipt();$('dialog').close();
  message(committed?'上次提交已成功。':'记录已变化，请核对最新进度后再填写。');
 }catch(e){
  if(e.status===404&&previous.creating)restore('未找到已建立的申请，请核对原表单再提交。');
  else message(e.message+' 仍保留原操作编号，请稍后再次核对。');
 }finally{busy=false;controls();}
}
async function start(){if(!token)return;try{me=await staff('/me');if(!me.roles.length)throw Error('当前账号没有调度、财务或复核权限，请联系管理员授权。');$('role').innerHTML=me.roles.map(r=>`<option value="${esc(r)}">${esc(labels[r])}</option>`).join('');$('workspace').hidden=false;$('login').hidden=true;$('logout').hidden=false;receipt=JSON.parse(sessionStorage.getItem(receiptKey())||'null');await list();controls();}catch(e){message(e.message);$('workspace').hidden=true;$('login').hidden=false;}}
async function list(next=false){try{const path=bookingMode&&$('role').value==='DISPATCH'?'/dispatch-bookings?':'/jobs?role='+$('role').value+'&q='+encodeURIComponent($('search').value);const r=await staff(path+(next&&cursor?'&cursor='+cursor:''));cursor=r.nextCursor;const html=r.items.map(x=>`<button class="row" data-record="${esc(x.id)}"><strong>${esc(x.title)}</strong><span>${esc(states[x.status]||x.status)}</span></button>`).join('')||'<p>暂无记录。</p>';if(next)$('list').insertAdjacentHTML('beforeend',html);else $('list').innerHTML=html;$('more').hidden=!cursor;$('targets').hidden=$('role').value!=='FINANCE';$('bookings').hidden=$('role').value!=='DISPATCH';$('deliveries').hidden=$('role').value!=='DISPATCH';controls();}catch(e){message(e.message);}}
function render(d){record=d;urls.forEach(URL.revokeObjectURL);urls=[];$('detail').innerHTML=`<h2>${esc(d.title)}</h2><p>${esc(d.statusTitle)}</p><dl>${d.summary.map(s=>`<dt>${esc(s.label)}</dt><dd>${esc(s.value)}</dd>`).join('')}</dl><div id="proofs"></div><div class="toolbar">${d.actions.map((a,n)=>`<button data-action="${n}">${esc(a.title)}</button>`).join('')}</div><details><summary>事件记录</summary>${d.events.map(e=>`<p>${esc(e.message)}<br><small>${esc(new Date(e.at).toLocaleString('zh-CN',{timeZone:'Australia/Adelaide'}))}（阿德莱德时间）</small></p>`).join('')}</details>`;for(const pid of d.photoIds)staff(`/documents/${d.id}/photos/${pid}`,null,'GET',null,true).then(b=>{if(record?.id!==d.id)return;const u=URL.createObjectURL(b);urls.push(u);const img=document.createElement('img');img.src=u;img.alt='本笔资金凭证';$('proofs').append(img);}).catch(()=>{});controls();}
async function show(id){try{render(await staff('/documents/'+id));}catch(e){message(e.message);}}
function form(a){if(busy||receipt)return;photos=[];const d=record;$('dialog').innerHTML=`<h2>${esc(a.title)}</h2><p>${esc(a.confirmation)}</p><form id="actionForm">${a.fields.map(f=>`<label>${esc(f.label)}${f.type==='choice'?`<select name="${esc(f.key)}" ${f.required===false?'':'required'}><option value="">请选择</option>${(f.choices||[]).map(v=>`<option value="${esc(v.value)}">${esc(v.label)}</option>`).join('')}</select>`:f.type==='photos'?'<input id="photoInput" type="file" accept="image/png,image/jpeg"><span id="photoState"></span>':f.type==='text'?`<textarea name="${esc(f.key)}" ${f.required===false?'':'required'}></textarea>`:`<input name="${esc(f.key)}" type="${f.type==='date'?'datetime-local':'number'}" ${f.required===false?'':'required'}>`}</label>`).join('')}<label><span><input name="confirm" type="checkbox" required> 已核对金额、对象及本次操作</span></label><button>确认本次提交</button><button id="close" type="button">取消</button></form>`;showForm();if($('photoInput'))$('photoInput').onchange=async e=>{const file=e.target.files[0];if(!file)return;if(!['image/png','image/jpeg'].includes(file.type)||file.size>1048576){message('请选择不超过1MB的PNG或JPEG凭证。');return;}if(photos.length>=6){message('每次最多6张凭证。');return;}busy=true;controls();try{const pid=uid();await staff('/documents/'+d.id+'/photos/'+pid+'?caption='+encodeURIComponent('资金核对凭证'),file,'PUT',file.type);photos.push(pid);$('photoState').textContent=`已上传 ${photos.length} 张`;message('凭证已保存，尚未确认资金。');}catch(e){message(e.message);}finally{busy=false;controls();}};
 $('actionForm').onsubmit=e=>{e.preventDefault();try{const v=new FormData(e.currentTarget),body={operationId:uid(),revision:d.revision,action:a.key};for(const f of a.fields){if(f.type==='photos'){if(f.required!==false&&!photos.length)throw Error('请先上传凭证照片。');body[f.key]=photos;continue;}const value=String(v.get(f.key)||'').trim();if(!value&&f.required===false)continue;body[f.key]=f.key==='workerId'||f.type==='number'?Number(value):f.type==='money'?Math.round(Number(value)*100):f.type==='date'?new Date(value).toISOString():value;}write('/documents/'+d.id+'/actions',body,d.id);}catch(e){message(e.message);}};}
async function targets(next=false){try{const r=await staff('/finance-targets'+(next&&targetCursor?'?cursor='+targetCursor:''));targetCursor=r.nextCursor;const html=r.items.map((x,n)=>`<button class="row" data-target="${esc(x.id)}" data-purpose="${esc(x.purpose)}" data-cents="${x.amountCents}"><strong>${esc(x.title)} · ${esc(x.label)}</strong><span>A$${(x.amountCents/100).toFixed(2)} → 原收款账号 ${x.recipientId}</span></button>`).join('');if(!next)$('targetList').innerHTML='<section><h2>按原账单申请独立复核</h2><p>选择应付款项后填写依据，金额与收款人不能在这里修改。</p><div id="targetRows"></div><button id="moreTargets">继续查找应付款项</button></section>';$('targetRows').insertAdjacentHTML('beforeend',html||'<p>本批暂无应付款项。</p>');$('moreTargets').hidden=!targetCursor;$('moreTargets').onclick=()=>targets(true);controls();}catch(e){message(e.message);}}
function requestApproval(e){if(busy||receipt)return;const id=uid(),targetId=e.dataset.target,purpose=e.dataset.purpose,cents=Number(e.dataset.cents);$('dialog').innerHTML=`<h2>申请独立付款复核</h2><p>${esc(e.innerText)}</p><form id="approvalForm"><label>申请依据<textarea name="note" required maxlength="1000"></textarea></label><label><span><input type="checkbox" required> 已核对原业务与收款人</span></label><button>提交复核申请</button><button id="close" type="button">取消</button></form>`;showForm();$('approvalForm').onsubmit=ev=>{ev.preventDefault();write('/approvals',{id,operationId:uid(),revision:0,targetId,purpose,expectedAmountCents:cents,note:String(new FormData(ev.currentTarget).get('note')).trim()},id);};}
$('login').onsubmit=async e=>{e.preventDefault();if(busy)return;busy=true;controls();const f=e.currentTarget;try{const r=await fetch(base+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:f.email.value.trim(),password:f.password.value}),credentials:'omit',redirect:'error'}),j=await r.json();f.password.value='';if(!r.ok||!j.token)throw Error(j.error||'无法登录，请核对账号。');token=j.token;epoch++;sessionStorage.setItem('reownStaffToken',token);message('');await start();}catch(e){f.password.value='';message(e.message);}finally{busy=false;controls();}};
$('logout').onclick=()=>{if(busy)return;epoch++;token='';me=null;record=null;receipt=null;sessionStorage.removeItem('reownStaffToken');urls.forEach(URL.revokeObjectURL);urls=[];location.reload();};$('refresh').onclick=()=>{list();if(record)show(record.id);};$('more').onclick=()=>list(true);$('targets').onclick=()=>targets();$('bookings').onclick=()=>{bookingMode=true;list();};$('deliveries').onclick=()=>{bookingMode=false;list();};$('role').onchange=()=>{bookingMode=false;$('targetList').replaceChildren();$('detail').replaceChildren();record=null;list();};$('reconcile').onclick=reconcile;$('dialog').addEventListener('cancel',e=>{if(busy)e.preventDefault();});document.addEventListener('click',e=>{const r=e.target.closest('[data-record]'),a=e.target.closest('[data-action]'),t=e.target.closest('[data-target]');if(busy||receipt)return;if(r)show(r.dataset.record);if(a)form(record.actions[Number(a.dataset.action)]);if(t)requestApproval(t);});start();
})();
