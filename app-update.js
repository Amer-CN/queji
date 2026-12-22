// User-controlled app updates. The service worker downloads a new version in the
// background and keeps it waiting; open pages switch only after the user chooses
// 更新, so one page never mixes modules from two versions.
const ACTIVATE_UPDATE='queji:activate-update';
const CHECK_GAP_MS=60000,SETTLE_MS=5000,TAKEOVER_MS=10000;
const sharedGuards=new Set(),sharedPending=new Set();
let instance=null;

export function parseCacheVersion(text){const match=/"version"\s*:\s*"([0-9a-f]{64})"/.exec(String(text));return match?match[1]:null}
export const shortVersion=version=>typeof version==='string'?version.slice(0,8):'';

function track(pending,promise){const entry=Promise.resolve(promise).then(()=>{},()=>{});pending.add(entry);void entry.then(()=>pending.delete(entry));return promise}
function guard(guards,fn,{signal}={}){
 if(signal?.aborted)return()=>{};
 guards.add(fn);const remove=()=>{guards.delete(fn)};signal?.addEventListener('abort',remove,{once:true});return remove;
}
// Pages report saves they start and unsaved work they hold; both stop an update from reloading them.
export const trackWrite=promise=>track(sharedPending,promise);
export const addUpdateGuard=(fn,options)=>guard(sharedGuards,fn,options);

export function createAppUpdates({container=null,secure=true,win=null,doc=null,base=doc?.baseURI,now=Date.now,online=()=>true,reload,setTimer=(fn,ms)=>setTimeout(fn,ms),fetchImpl=null,guards=new Set(),pending=new Set()}){
 let registration=null,started=null,lastCheck=-Infinity,reloading=false,requestId=null,preparedId=null,hadController=Boolean(container?.controller);
 const pendingPreparations=new Map();
 let state=Object.freeze({supported:false,version:null,checking:false,downloading:false,ready:false,applying:false,reloadNeeded:false,blocked:'',notice:''});
 const listeners=new Set(),watched=new WeakSet();
 const set=patch=>{state=Object.freeze({...state,...patch});for(const fn of listeners){try{fn(state)}catch{}}};
 function lockPage(locked){
  const main=doc?.querySelector?.('.main-wrap'),nav=doc?.querySelector?.('.mobile-nav');
  if(main)main.inert=locked;if(nav)nav.inert=locked;
  if(doc?.body)doc.body.classList.toggle('update-preparing',locked);
 }
 function evaluate(){
  if(!registration)return;
  const controlled=Boolean(container.controller),installing=registration.installing,waiting=registration.waiting;
  const failed=state.downloading&&!installing&&!waiting;
  set({downloading:controlled&&Boolean(installing),ready:controlled&&Boolean(waiting)&&!state.reloadNeeded,...(failed?{notice:'新版本下载未完成，请稍后重试。'}:{})});
 }
 function watch(worker){if(!worker||watched.has(worker))return;watched.add(worker);worker.addEventListener('statechange',evaluate)}
 function reloadNow(){if(reloading)return;reloading=true;reload()}
 async function blockReason(interactive){
  // Dialog actions are only checked from their own panel; version sections never activate.
  if(doc?.querySelector?.('dialog[open]'))return 'busy';
  for(const fn of guards){let result=false;try{result=await fn({interactive})}catch{}if(result!==true)return typeof result==='string'?result:'unsaved'}
  return '';
 }
 async function idle(){
  while(pending.size){
   const timeout=new Promise(resolve=>setTimer(()=>resolve(false),SETTLE_MS));
   if(!await Promise.race([Promise.all([...pending]).then(()=>true),timeout]))return false;
  }
  return true;
 }
 // Saves settle before guards run, so a guard that asks to discard drafts is followed by the reload.
 const readiness=async interactive=>await idle()?await blockReason(interactive):'saving';
 async function reloadWhenSafe(){if(!reloading&&!await readiness(false))reloadNow()}
 function onControllerChange(){
  if(!hadController){hadController=true;evaluate();return}
  if(requestId||preparedId){reloadNow();return}
  // Another page activated the update; this page still runs the old modules.
  set({reloadNeeded:true,ready:false});void reloadWhenSafe();
 }
 function autoCheck(){
  if(!registration||state.applying||reloading||!online()||doc?.visibilityState==='hidden'||now()-lastCheck<CHECK_GAP_MS)return;
  lastCheck=now();try{Promise.resolve(registration.update()).catch(()=>{})}catch{}
 }
 async function readVersion(){
  if(typeof fetchImpl!=='function'||!base)return;
  try{const response=await fetchImpl(new URL('./cache-files.js',base).href);if(response?.ok)set({version:parseCacheVersion(await response.text())})}catch{}
 }
 async function onWorkerMessage(event){
  const data=event.data;
  if(data?.type==='queji:prepare-update'){
   const preparation=Symbol(data.id);pendingPreparations.set(data.id,preparation);
   const alreadyPrepared=requestId===data.id&&preparedId===data.id;
   const reason=alreadyPrepared?'':await readiness(false);
   if(pendingPreparations.get(data.id)!==preparation)return;
   pendingPreparations.delete(data.id);
   if(!reason&&!alreadyPrepared){preparedId=data.id;lockPage(true);set({applying:true,blocked:''})}
   else set({blocked:reason});
   try{event.source?.postMessage({type:'queji:prepare-update-result',id:data.id,ready:!reason,reason})}catch{}
   return;
  }
  if(data?.type==='queji:cancel-update'){
   pendingPreparations.delete(data.id);
   if(preparedId===data.id){preparedId=null;lockPage(false);set({applying:false,blocked:state.blocked==='unsaved'||state.blocked==='busy'?state.blocked:'',ready:Boolean(registration?.waiting),reloadNeeded:false})}
   return;
  }
  if(data?.type==='queji:activation-blocked'&&data.id===requestId){
   requestId=null;if(preparedId===data.id){preparedId=null;lockPage(false)}
   const reason=data.reason==='saving'?'saving':data.reason==='unsaved'&&state.blocked==='unsaved'?'unsaved':'other-page';
   const notice=reason==='other-page'?'其他页面有未完成操作，请先保存或关闭后再更新。':reason==='unsaved'?'有未保存的修改，保存后再更新。':'正在保存，请稍后再更新。';
   set({applying:false,blocked:reason,ready:Boolean(registration?.waiting),notice});
   return;
  }
  if(data?.type==='queji:activation-started'&&data.id===requestId)setTimer(reloadNow,TAKEOVER_MS);
 }
 function start(){
  if(started)return started;
  started=(async()=>{
   const version=readVersion();
   if(container&&secure&&typeof container.register==='function'){
    container.addEventListener('controllerchange',onControllerChange);
    container.addEventListener('message',onWorkerMessage);
    let found=null;try{found=await container.register('./sw.js',{updateViaCache:'none'})}catch{}
    // Browsers that block workers may resolve without a registration.
    if(found){
     registration=found;lastCheck=now();
     found.addEventListener('updatefound',()=>{watch(found.installing);evaluate()});watch(found.installing);watch(found.waiting);
     doc?.addEventListener('visibilitychange',()=>{if(doc.visibilityState==='visible')autoCheck()});
     win?.addEventListener('online',autoCheck);win?.addEventListener('pageshow',event=>{if(event.persisted)autoCheck()});
     set({supported:true});evaluate();
    }
   }
   await version;
  })();
  return started;
 }
 async function check(){
  if(!registration||state.checking||state.applying||reloading)return;
  set({checking:true,notice:'',blocked:''});lastCheck=now();
  try{await registration.update()}catch{set({checking:false,notice:'暂时无法检查更新，请联网后重试。'});return}
  watch(registration.installing);
  set({checking:false,notice:registration.installing||registration.waiting?'':'暂未发现新版本。'});evaluate();
 }
 async function apply(){
  if(state.applying||reloading)return;
  const update=Boolean(registration?.waiting&&container.controller&&!state.reloadNeeded);
  if(!update&&!state.reloadNeeded&&registration){await check();return}
  set({applying:true,blocked:'',notice:''});
  const waiting=registration?.waiting;
  if(update&&waiting&&!state.reloadNeeded){
   const reason=await readiness(true);
   if(reason){set({applying:false,blocked:reason,notice:reason==='unsaved'?'有未保存的修改，保存后再更新。':reason==='saving'?'正在保存，请稍后再更新。':'请先完成当前操作再更新'});return}
   requestId=String(now())+'-'+Math.random().toString(36).slice(2);
   preparedId=requestId;lockPage(true);
   try{waiting.postMessage({type:ACTIVATE_UPDATE,id:requestId})}catch{requestId=null;preparedId=null;lockPage(false);set({applying:false,notice:'更新未完成，请稍后重试。'});return}
   setTimer(()=>{if(requestId&&!reloading){const id=requestId;requestId=null;if(preparedId===id){preparedId=null;lockPage(false)}set({applying:false,blocked:'other-page',ready:Boolean(registration?.waiting),notice:'其他页面尚未准备好，请先保存或关闭后再更新。'})}},TAKEOVER_MS-1000);return;
  }
  const reason=await readiness(true);
  if(reason){set({applying:false,blocked:reason});return}
  reloadNow();
 }
 return {start,check,apply,
  subscribe(fn){listeners.add(fn);try{fn(state)}catch{}return()=>{listeners.delete(fn)}},
  addGuard:(fn,options)=>guard(guards,fn,options),trackWrite:promise=>track(pending,promise),
  get state(){return state}};
}

const barMessage=s=>s.applying?'正在准备更新…':s.blocked==='unsaved'?'有未保存的修改，保存后再更新':s.blocked==='saving'?'正在保存，请稍后再更新':s.blocked==='busy'?'请先完成当前操作再更新':s.blocked==='other-page'?s.notice||'其他页面有未完成操作，请先保存或关闭后再更新。':s.reloadNeeded?'新版本已启用，刷新后生效':'新版本已准备好';
function sectionNotice(s){
 if(s.blocked==='unsaved')return '有未保存的修改，保存后再更新。';
 if(s.blocked==='saving')return '正在保存，请稍后再更新。';
 if(s.applying)return '';
 if(s.ready)return '新版本已准备好。';
 if(s.reloadNeeded)return '新版本已启用，刷新后生效。';
 if(!s.supported)return '此浏览器未启用离线缓存，刷新页面即可载入最新版本。';
 return s.notice;
}
function bindBar(doc,updates){
 const bar=doc.querySelector('[data-update-bar]');if(!bar)return;
 const text=bar.querySelector('[data-update-text]'),button=bar.querySelector('[data-update-apply]'),live=doc.querySelector('[data-update-live]');
 button.addEventListener('click',()=>{void updates.apply()});
 updates.subscribe(s=>{
  const visible=s.ready||s.applying||s.reloadNeeded,message=barMessage(s);
  bar.hidden=!visible;text.textContent=message;button.textContent=s.reloadNeeded?'刷新':'更新';button.disabled=s.applying;
  const said=visible?message:'';if(live&&live.textContent!==said)live.textContent=said;
 });
}

export function startAppUpdates(){
 if(instance)return instance;
 const container='serviceWorker' in navigator?navigator.serviceWorker:null;
 instance=createAppUpdates({container,secure:window.isSecureContext,win:window,doc:document,online:()=>navigator.onLine!==false,
  reload:()=>location.reload(),fetchImpl:url=>fetch(url),guards:sharedGuards,pending:sharedPending});
 bindBar(document,instance);
 // Register immediately; a stalled boot must still be able to discover a fixed version.
 void instance.start();
 return instance;
}

// The 版本 section in settings. Pages that never started updates (test fixtures) show nothing.
export function mountUpdateSection(section){
 if(!section)return()=>{};
 if(!instance){section.hidden=true;return()=>{}}
 section.innerHTML='<h3>版本</h3><p class="backup-state" data-u="version"></p><button type="button" data-u="action"></button><p role="status" data-u="notice"></p>';
 const version=section.querySelector('[data-u="version"]'),action=section.querySelector('[data-u="action"]'),notice=section.querySelector('[data-u="notice"]'),updates=instance;
 action.addEventListener('click',()=>{void updates.check()});
 return updates.subscribe(s=>{
  version.textContent=s.version?`当前版本 ${shortVersion(s.version)}`:'当前版本未知';
  action.textContent=s.checking?'正在检查…':s.downloading?'正在下载新版本…':'检查更新';
  action.disabled=s.applying||s.checking||s.downloading;notice.textContent=sectionNotice(s);
  if(s.ready)notice.textContent='新版本已准备好，请关闭此窗口后点页面顶部的「更新」。';
 });
}
