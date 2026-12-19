import {icon} from './icons.js';
const P='pass'+'word';
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const cap=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
const message='注销请求暂未完成，请保留此设备并查询或重试。';
const pendingIds=(current,legacy)=>[...new Set([...(Array.isArray(current)?current:[]),...(typeof legacy==='string'?[legacy]:[])].filter(id=>typeof id==='string'))];
const sameReceipt=(a,b)=>Boolean(a&&b&&a.userId===b.userId&&a.operationId===b.operationId&&a.capability===b.capability);
function changedOwner(){const error=Error('当前账号已切换，请关闭后重新打开注销。');error.code='owner_changed';return error}
function randomCapability(){const bytes=new Uint8Array(32);crypto.getRandomValues(bytes);return [...bytes].map(v=>v.toString(16).padStart(2,'0')).join('')}
function idbStorage(project){
 let dbPromise;
 function open(){return dbPromise??=new Promise((resolve,reject)=>{const request=indexedDB.open(`queji-delete-receipt:${project}`,1);request.onupgradeneeded=()=>request.result.createObjectStore('receipt');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(Error('无法保存注销回执，请检查本机存储。'))})}
 async function transact(mode,run){const db=await open();return new Promise((resolve,reject)=>{const tx=db.transaction('receipt',mode),request=run(tx.objectStore('receipt'));let result;request.onsuccess=()=>result=request.result;tx.oncomplete=()=>resolve(result);tx.onerror=tx.onabort=()=>reject(Error('无法保存注销回执，请检查本机存储。'))})}
  async function mutateIndex(action,record,isCurrent=()=>true,replace){
   if(action==='claim'&&!isCurrent())throw changedOwner();
   const db=await open();if(action==='claim'&&!isCurrent())throw changedOwner();return new Promise((resolve,reject)=>{
    const tx=db.transaction('receipt','readwrite'),s=tx.objectStore('receipt'),legacy=s.get('pending'),current=s.get('pendingUserIds'),receipt=record?s.get(`receipt:${record.userId}`):null;
    let result,ready=0;
    tx.oncomplete=()=>resolve(result);tx.onerror=tx.onabort=()=>reject(Error('无法保存注销回执，请检查本机存储。'));
    const apply=()=>{
     if(++ready!==(receipt?3:2))return;
     const ids=pendingIds(current.result,legacy.result);
     if(action==='claim'){
      if(!isCurrent()){reject(changedOwner());tx.abort();return}
      if(replace&&!sameReceipt(receipt.result,replace)){reject(Error('此注销回执已更改，请关闭后重新选择。'));tx.abort();return}
      result=replace?record:receipt.result??record;
      if(replace||receipt.result===undefined)s.put(record,`receipt:${record.userId}`);
      if(!ids.includes(record.userId))ids.push(record.userId);
     }else if(action==='clear'){
      result=false;
      // The network response and the stored receipt must still describe the
      // same operation. Recheck the view fence inside this atomic write too.
      if(isCurrent()&&sameReceipt(receipt.result,record)){
       s.delete(`receipt:${record.userId}`);ids.splice(0,ids.length,...ids.filter(id=>id!==record.userId));result=true;
      }
     }else result=ids;
     s.put(ids,'pendingUserIds');if(legacy.result!==undefined)s.delete('pending');
    };
    legacy.onsuccess=apply;current.onsuccess=apply;if(receipt)receipt.onsuccess=apply;
   });
  }
  return {get:key=>transact('readonly',s=>s.get(key)),index:()=>mutateIndex('list'),claim:(record,isCurrent,replace)=>mutateIndex('claim',record,isCurrent,replace),clear:(record,isCurrent)=>mutateIndex('clear',record,isCurrent)};
}
// The injected key/value adapter is for callers without IndexedDB (unit tests).
// Serialize its read/modify/write operations across flow instances as well.
const storageQueues=new WeakMap();
function injectedStorage(storage){
 function mutate(action,record,isCurrent=()=>true,replace){
  const work=async()=>{
   const guard=()=>{if(action==='claim'&&!isCurrent())throw changedOwner()};guard();
   const currentIds=await storage.get('pendingUserIds');guard();const legacy=await storage.get('pending');guard();const ids=pendingIds(currentIds,legacy);let result=ids;
   if(action==='claim'){
    const current=await storage.get(`receipt:${record.userId}`);guard();
    if(replace&&!sameReceipt(current,replace))throw Error('此注销回执已更改，请关闭后重新选择。');
    result=replace?record:current??record;
    await storage.set(`receipt:${record.userId}`,result);guard();if(!ids.includes(record.userId))ids.push(record.userId);
   }else if(action==='clear'){
    const current=await storage.get(`receipt:${record.userId}`);result=false;
    if(isCurrent()&&sameReceipt(current,record)){await storage.delete(`receipt:${record.userId}`);ids.splice(0,ids.length,...ids.filter(id=>id!==record.userId));result=true}
   }
   guard();await storage.set('pendingUserIds',ids);guard();await storage.delete('pending');guard();return result;
  };
  const result=(storageQueues.get(storage)??Promise.resolve()).then(work);storageQueues.set(storage,result.catch(()=>{}));return result;
 }
 return {get:key=>storage.get(key),index:()=>mutate('list'),claim:(record,isCurrent,replace)=>mutate('claim',record,isCurrent,replace),clear:(record,isCurrent)=>mutate('clear',record,isCurrent)};
}
/** Dedicated IDB contains only account ID + random operation/capability receipt. It is
 * independent of login so an Auth-deleted user can still retry/status. It never
 * stores credentials, sessions, email, ledger data or authorization timestamps. */
export function createAccountDeletion({auth,config,fetchImpl=fetch,storage}){
 const url=new URL(config.supabaseUrl),endpoint=`${url.origin}${url.pathname.replace(/\/$/,'')}/functions/v1/delete-account`;
 const receipts=storage?injectedStorage(storage):idbStorage(url.host);let inFlight=null;
 const recordKey=userId=>`receipt:${userId}`;
 async function pending(userId,operationId){
  const ids=await receipts.index();
  if(userId===undefined&&ids.length>1)throw Error('请选择此设备保存的注销请求。');
  const selected=userId??ids[0];if(typeof selected!=='string')return null;
  const record=await receipts.get(recordKey(selected));
  if(record&&operationId&&record.operationId!==operationId)throw Error('此注销回执已更改，请关闭后重新选择。');
  return record;
 }
 async function send(action,record,token,proof,check=()=>{}){
  check();let response;try{response=await fetchImpl(endpoint,{method:'POST',cache:'no-store',credentials:'omit',headers:{'Content-Type':'application/json',apikey:config.publishableKey,...(token?{Authorization:`Bearer ${token}`}:{})},body:JSON.stringify({action,operationId:record.operationId,capability:record.capability,...(action==='begin'?{[P]:proof}:{})})})}catch{check();throw Error(message)}check();
  let value;try{value=await response.json()}catch{check();throw Error(message)}check();
  if(!response.ok){const error=Error(response.status===401?'请重新输入当前密码并验证登录状态。':message);error.code=response.status===401?'reauth_required':response.status===404?'receipt_unavailable':'retryable';throw error}
  if(value?.operationId!==record.operationId||!['deleting','deleted'].includes(value.state)||Object.keys(value).some(k=>!['operationId','state'].includes(k)))throw Error(message);
  return value;
 }
 function once(work){if(inFlight)return inFlight;inFlight=Promise.resolve().then(work).finally(()=>{inFlight=null});return inFlight}
  return {
   getPending:({userId,operationId}={})=>pending(userId,operationId),
   async getPendingReceipts(){const ids=await receipts.index(),result=[];for(const userId of ids){const r=await receipts.get(recordKey(userId));if(r?.userId===userId&&uuid(r.operationId)&&cap(r.capability))result.push({userId,operationId:r.operationId})}return result},
   // expectedUserId/isCurrent are internal caller fences, never request identity.
   begin({operationId,capability,currentPassword,expectedUserId,isCurrent=()=>true}={}){return once(async()=>{
    const check=session=>{if(!isCurrent()||expectedUserId!==undefined&&(!uuid(expectedUserId)||session&&session.user?.id!==expectedUserId))throw changedOwner()};check();
    if(typeof currentPassword!=='string'||!currentPassword)throw Error('请输入当前密码。');
    const sessionResult=await auth.getSession();const session=sessionResult?.data?.session;check(session);if(!session?.access_token||sessionResult.error||sessionResult.data?.verified!==true)throw Error('请先登录后注销账号。');
    const userId=session.user?.id;if(!uuid(userId))throw Error('无法确认当前账号。');
    const current=()=>isCurrent()&&(expectedUserId===undefined||session.user?.id===expectedUserId);
    let record=await receipts.get(recordKey(userId));check(session);let replace;
    if(record){if((operationId&&operationId!==record.operationId)||(capability&&capability!==record.capability))throw Error('有待确认的注销请求，请先查询或重试。');let previous;check(session);try{previous=await send('status',record,undefined,undefined,()=>check(session))}catch(error){check(session);if(error.code!=='receipt_unavailable')throw error}check(session);if(previous?.state==='deleting')throw Error('该账号已有注销操作，请查询状态或重试。');if(previous?.state==='deleted'){replace=record;record=null}}
    record=record??{userId,operationId:operationId??crypto.randomUUID(),capability:capability??randomCapability()};if(!uuid(record.operationId)||!cap(record.capability))throw Error('注销请求编号无效。');
    check(session);record=await receipts.claim(record,current,replace);check(session);
    return send('begin',record,session.access_token,currentPassword,()=>check(session));
   })},
   async retry({userId,operationId}={}){const record=await pending(userId,operationId);if(!record)throw Error('此设备没有待确认的注销请求。');return send('retry',record)},
   async status({userId,operationId}={}){const record=await pending(userId,operationId);if(!record)throw Error('此设备没有待确认的注销请求。');return send('status',record)},
   async clearCompleted({userId,operationId,isCurrent=()=>true}={}){if(!uuid(userId)||!isCurrent())return false;const record=await receipts.get(recordKey(userId));if(!isCurrent()||!record||operationId&&record.operationId!==operationId)return false;const result=await send('status',record);if(!isCurrent()||result.state!=='deleted')return false;return receipts.clear(record,isCurrent)}
  };
}
export function openAccountDeletion({auth,repository,config,trigger,onDeleted,onMessage,receiptContext,expectedUserId=repository?.userId,isCurrent=()=>true}){
 const dialog=document.createElement('dialog');dialog.className='feedback-dialog account-deletion-dialog';dialog.setAttribute('aria-labelledby','account-deletion-title');
 dialog.innerHTML=`<header><h2 id="account-deletion-title" tabindex="-1">注销账号</h2><button type="button" data-d="close" class="feedback-close" aria-label="关闭账号注销">${icon('x',20)}</button></header><p>注销会删除此账号的云端账本、反馈和联系许可。建议先在备份入口导出账本。</p><p>其他设备离线副本和已导出的文件无法远程抹除。本机尚未上传的改动不会被自动清除。</p><form><label class="feedback-option"><input type="checkbox" name="confirm" required> 我已了解并确认注销此账号</label><label class="feedback-label" for="account-delete-proof">当前密码</label><input id="account-delete-proof" type="${P}" name="proof" autocomplete="current-${P}" required><p class="feedback-error" role="alert" data-d="error"></p><p data-d="status" role="status" aria-live="polite"></p><div class="feedback-actions"><button type="submit" data-d="begin" class="feedback-primary">验证并注销</button></div></form><div class="feedback-actions"><button type="button" data-d="status-button" hidden>查询注销状态</button><button type="button" data-d="retry" hidden>重试注销</button></div>`;
 const flow=createAccountDeletion({auth,config}),$=key=>dialog.querySelector(`[data-d="${key}"]`),form=dialog.querySelector('form');let busy=false,delivered=false;
 const scope=expectedUserId!==undefined?Promise.resolve(expectedUserId):Promise.resolve().then(()=>auth?.getSession?.()).then(result=>{
  const current=result?.data?.session?.user?.id;
  // An active account always wins over any restored receipt context. Unknown
  // or failed Auth state never selects an arbitrary other account's receipt.
  if(current)return current;
  if(result?.error)throw Error('无法确认当前账号，请重新登录或使用明确的注销回执。');
  if(uuid(receiptContext?.userId))return receiptContext.userId;
  throw Error('请先登录，或从此设备保存的明确注销回执继续。');
 });
 const receiptOptions=async()=>({userId:await scope});
 // Recovery hides only credential entry, never the live result/error regions.
 form.after($('error'),$('status'));
 function recovery(){form.hidden=true;$('status-button').hidden=false;$('retry').hidden=false}
 const current=()=>dialog.isConnected&&isCurrent();
 async function act(work){
  if(busy||!current())return;busy=true;let stale=false;$('error').textContent='';for(const b of dialog.querySelectorAll('button'))b.disabled=true;
  try{
   const result=await work();if(!current())return;
   if(result.state==='deleted'){$('status').textContent='云端账号及关联数据已删除。';form.hidden=false;form.querySelector('[name=confirm]').closest('label').hidden=true;form.querySelector('[for=account-delete-proof]').hidden=true;form.elements.proof.hidden=true;$('begin').hidden=true;$('retry').hidden=true;$('status-button').hidden=true;if(!delivered){delivered=true;await onDeleted?.(result);if(current())onMessage?.('账号已注销')}}
   else{recovery();$('status').textContent='账号正在注销，云端读写已停用。可查询状态或重试。'}
  }catch(e){
   stale=e?.code==='owner_changed';if(stale||!current())return;$('error').textContent=e?.message||message;
   try{const options=await receiptOptions();if(!current())return;const record=await flow.getPending(options);if(record&&current()){$('status-button').hidden=false;$('retry').hidden=false}}catch{}
  }finally{busy=false;if(!stale&&current()){form.elements.proof.value='';for(const b of dialog.querySelectorAll('button'))b.disabled=false}}
 }
 form.onsubmit=event=>{event.preventDefault();if(!form.elements.confirm.checked)return;const proof=form.elements.proof.value;form.elements.proof.value='';void act(()=>flow.begin({currentPassword:proof,expectedUserId,isCurrent:current}))};$('retry').onclick=()=>void act(async()=>flow.retry(await receiptOptions()));$('status-button').onclick=()=>void act(async()=>flow.status(await receiptOptions()));$('close').onclick=()=>dialog.close();
 dialog.addEventListener('close',()=>{form.elements.proof.value='';dialog.remove();if(trigger?.isConnected)trigger.focus({preventScroll:true})},{once:true});document.body.append(dialog);dialog.showModal();dialog.querySelector('h2').focus({preventScroll:true});void(async()=>{try{const options=await receiptOptions();if(!current())return;const record=await flow.getPending(options);if(record&&current()){$('status-button').hidden=false;$('retry').hidden=false}}catch{if(current())$('error').textContent='无法读取本机注销回执。'}})();return dialog;
}

export function openDeletionRecovery({config,receipt,isCurrent=()=>true,onResolved=()=>{},onClose=()=>{}}){
 const dialog=document.createElement('dialog');dialog.className='feedback-dialog account-deletion-dialog';dialog.setAttribute('aria-labelledby','deletion-recovery-title');
 dialog.innerHTML='<header><h2 id="deletion-recovery-title" tabindex="-1">继续注销请求</h2><button type="button" data-r="close" class="feedback-close" aria-label="关闭">关闭</button></header><p data-r="status" role="status" aria-live="polite">可查询状态或重试此设备保存的请求。</p><p data-r="error" role="alert"></p><div class="feedback-actions"><button type="button" data-r="status-button">查询状态</button><button type="button" data-r="retry">重试注销</button></div>';
 const flow=createAccountDeletion({auth:null,config}),status=dialog.querySelector('[data-r="status"]'),error=dialog.querySelector('[data-r="error"]'),buttons=[...dialog.querySelectorAll('button')];let busy=false;
 async function act(action){if(busy||!dialog.isConnected||!isCurrent())return;busy=true;buttons.forEach(b=>b.disabled=true);error.textContent='';try{const result=await flow[action]({userId:receipt.userId,operationId:receipt.operationId});if(!dialog.isConnected||!isCurrent())return;if(result.state==='deleted'){status.textContent='云端已确认注销完成。';await onResolved({userId:receipt.userId,operationId:receipt.operationId,state:'deleted'});if(dialog.isConnected&&isCurrent())dialog.close()}else status.textContent='注销仍在处理中；此回执会保留，可稍后重试。'}catch(e){if(dialog.isConnected&&isCurrent())error.textContent=e?.message||message}finally{busy=false;if(dialog.isConnected&&isCurrent())buttons.forEach(b=>b.disabled=false)}}
 dialog.querySelector('[data-r="status-button"]').onclick=()=>void act('status');dialog.querySelector('[data-r="retry"]').onclick=()=>void act('retry');dialog.querySelector('[data-r="close"]').onclick=()=>dialog.close();dialog.addEventListener('close',()=>{dialog.remove();onClose()},{once:true});document.body.append(dialog);dialog.showModal();dialog.querySelector('h2').focus({preventScroll:true});return dialog;
}
