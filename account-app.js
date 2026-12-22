import {updateAccountStatus} from './account-status.js';
import {addUpdateGuard} from './app-update.js';
import {STORAGE_KEY,TABLE_STORAGE_KEY} from './storage-keys.js';

export function createDeletionCompletion({owner,isCurrent,getSession,signOut}){
 return async()=>{
  if(!isCurrent())return false;
  let result;try{result=await getSession()}catch{return false}
  if(!isCurrent()||result?.error)return false;
  const currentUserId=result?.data?.session?.user?.id;
  if(currentUserId&&currentUserId!==owner.userId)return false;
  return (await signOut({preserveUnsynced:true,expectedOwner:owner}))!==false;
 };
}

export async function startAccountApp(config,dependencies={}){
 const main=document.querySelector('#main'),nav=document.querySelector('.mobile-nav');
 function showOpening(text){
  const area=document.createElement('section');area.className='startup-screen';area.setAttribute('role','status');area.setAttribute('aria-live','polite');
  const heading=document.createElement('h1');heading.textContent='雀迹';const message=document.createElement('p');message.textContent=text;
  area.append(heading,message);main.replaceChildren(area);
 }
 showOpening('正在确认登录状态…');
 const auth=dependencies.auth||(await import('./auth-client.js')).createAuthClient(config);
 const mount=dependencies.mountAuthUI||(await import('./auth-ui.js')).mountAuthUI;
 const projectRef=new URL(config.supabaseUrl).origin;
  let accountModulesPromise,accountModulesFailed=false,inspectDeviceLedger,matchesDeviceLedgerFingerprint,canonicalPayload,payloadFromBook;
   let disposed=false,generation=0,active=null,forms=null,pendingLogout=null,logoutUnresolved=false,bootstrapping=true,bootAuthChanged=false,bootOwnerId=null,bootAuthChangeResolver,lastVerifiedSession=null,status={status:'syncing'};
    const bootAuthChangeSignal=new Promise(resolve=>bootAuthChangeResolver=resolve);
  const MIGRATION_RETRY=Symbol('migration-retry');
  const cleanups=[];
  const updateGuardController=new AbortController();
  cleanups.push(()=>updateGuardController.abort());
  cleanups.push(addUpdateGuard(()=>{
   if(pendingLogout||logoutUnresolved)return 'busy';
   if(!active){
    const form=document.querySelector('#main form:not([hidden])');if(!form)return true;
    if(form.getAttribute('aria-busy')==='true')return 'busy';
    const entered=[...form.querySelectorAll('input,textarea,select')].some(field=>String(field.value||'').length>0);
    return !entered||window.confirm('更新会清除正在填写的登录信息，确定继续吗？')||'unsaved';
   }
   return active.starting||active.migrationFence?'busy':true;
  },{signal:updateGuardController.signal}));
  async function loadAccountModules(){
   if(!accountModulesPromise){
    accountModulesFailed=false;
    const loading=(async()=>{
     const {coreInfo}=await import('./core.js'),core=coreInfo();
     if(core.abi!==1||core.schema!==3)throw new Error('WASM 核心版本与当前账本格式不兼容。');
     const [store,repository,app,migration,merge]=await Promise.all([
      import('./account-store.js'),import('./account-repository.js'),import('./app.js'),
      import('./device-ledger-migration.js'),import('./sync-merge.js')
     ]);
     inspectDeviceLedger=migration.inspectDeviceLedger;
     matchesDeviceLedgerFingerprint=migration.matchesDeviceLedgerFingerprint;
     canonicalPayload=merge.canonicalPayload;payloadFromBook=merge.payloadFromBook;
     return {
      openStore:dependencies.openStore||store.openAccountStore,
      createRepository:dependencies.createRepository||repository.createAccountRepository,
     startBookApp:dependencies.startApp||app.startApp
     };
    })();
    accountModulesPromise=loading;
    try{return await loading}catch(error){if(accountModulesPromise===loading)accountModulesPromise=null;accountModulesFailed=true;throw error}
   }
   return accountModulesPromise;
  }
 document.body.classList.add('account-mode');
  const settingsButton=document.querySelector('.mobile-head [data-action="settings"]');
  const openSettings=()=>void settings(settingsButton);
  if(settingsButton){settingsButton.addEventListener('click',openSettings);cleanups.push(()=>{settingsButton.removeEventListener('click',openSettings);settingsButton.dataset.tone='none';settingsButton.setAttribute('title','本机账本');for(const node of document.querySelectorAll('[data-settings-status]'))node.textContent='本机';for(const node of document.querySelectorAll('[data-account-status]'))node.textContent=''})}
 for(const file of ['auth.css','account-settings.css','feedback.css','account-mode.css']){
  if(!document.querySelector(`link[data-account-style="${file}"]`)){const link=document.createElement('link');link.rel='stylesheet';link.href='./'+file;link.dataset.accountStyle=file;document.head.append(link)}
 }
 let messageTimer;
 function message(text){const toast=document.querySelector('#toast');if(!toast)return;toast.textContent=text;toast.classList.add('visible');clearTimeout(messageTimer);messageTimer=setTimeout(()=>toast.classList.remove('visible'),3300)}
  const authStorageKey=`queji-auth:${new URL(config.supabaseUrl).host}`;
  function sessionOwnerIsActive(owner){
   if(disposed||logoutUnresolved||active!==owner||generation!==owner.generation||owner.session?.user?.id!==owner.userId)return false;
   return true;
  }
  function sessionOwnerIsCurrent(owner){return sessionOwnerIsActive(owner)&&storedSessionOwnerIsCurrent(owner)}
  function storedSessionOwnerIsCurrent(owner){
   try{const raw=globalThis.localStorage?.getItem(authStorageKey);return Boolean(raw&&JSON.parse(raw)?.user?.id===owner.userId)}catch{return false}
  }
  const localOnlyStorageKey=userId=>`queji-account-local-only:${JSON.stringify([projectRef,userId])}`;
  function localOnlyPreferenceFor(userId){try{return globalThis.localStorage?.getItem(localOnlyStorageKey(userId))==='1'}catch{return false}}
 const migrationOwnerIsCurrent=owner=>sessionOwnerIsCurrent(owner)&&storedSessionOwnerIsCurrent(owner);
 async function verifiedOwnerSnapshot(owner,expectedSessionGeneration=owner.sessionGeneration){
  if(!migrationOwnerIsCurrent(owner))return null;
   let result;try{result=await auth.getSession()}catch{return MIGRATION_RETRY}
   if(!migrationOwnerIsCurrent(owner))return null;
   const current=result?.data?.session?.user?.id,user=result?.data?.user?.id||current;
   if(current&&current!==owner.userId||user&&user!==owner.userId)return null;
   if(result?.error||result?.data?.verified!==true)return MIGRATION_RETRY;
   owner.session=result.data.session;
    let row;try{row=await owner.store.load()}catch{return MIGRATION_RETRY}
   if(!migrationOwnerIsCurrent(owner))return null;
   if(expectedSessionGeneration!==undefined&&row.sessionGeneration!==expectedSessionGeneration)return MIGRATION_RETRY;
  return row;
 }
 function hidePrivate(){for(const dialog of document.querySelectorAll('dialog'))dialog.remove();main.replaceChildren();if(nav){nav.innerHTML='';nav.hidden=true}}
 async function release({preserve=true}={}){
  const old=active;active=null;if(!old)return;
   old.cancelMigrationChoice?.();
   if(!old.repository){old.store?.close?.();return}
  old.app?.dispose({disposeRepository:false});
  try{
   await old.repository.engine?.stop?.();
   if(!preserve&&old.store.removeLocal){
    const state=await old.store.load();
    await old.store.removeLocal({sessionGeneration:state.sessionGeneration,onlyIfClean:true});
   }
   }finally{old.app?.dispose({disposeRepository:false});await old.repository.dispose()}
 }
  function showAuth(){
   if(disposed||logoutUnresolved)return;if(forms&&!active)return;forms?.destroy();hidePrivate();updateAccountStatus({message:'登录账号'});
  const ticket=generation;
   forms=mount({container:main,auth,config,onMessage:message,onAuthenticated:session=>{if(session?.user?.id&&session.user.email_confirmed_at)lastVerifiedSession=session;void reloadSession()},
    loadDeletionReceipts:async()=>{const {createAccountDeletion}=await import('./account-deletion.js');if(disposed||ticket!==generation||active)return [];const flow=createAccountDeletion({auth,config}),receipts=await flow.getPendingReceipts();return !disposed&&ticket===generation&&!active?receipts:[]},
   onDeletionRecovery:async receipt=>{if(disposed||ticket!==generation||active||forms===null)return;const currentForms=forms;const {createAccountDeletion,openDeletionRecovery}=await import('./account-deletion.js');if(disposed||ticket!==generation||active||forms!==currentForms)return;const flow=createAccountDeletion({auth,config});openDeletionRecovery({config,receipt,isCurrent:()=>!disposed&&ticket===generation&&!active&&forms===currentForms,onResolved:async selected=>{if(disposed||ticket!==generation||active||forms!==currentForms)return;const cleared=await flow.clearCompleted({userId:selected.userId,operationId:selected.operationId,isCurrent:()=>!disposed&&ticket===generation&&!active&&forms===currentForms});if(disposed||ticket!==generation||active||forms!==currentForms||!cleared)return;forms?.destroy();forms=null;showAuth()}})}
  });
 }
  function showUnavailable(text,expectedSession=null,reloadPage=false){
   expectedSession=expectedSession||active?.session||lastVerifiedSession;
   hidePrivate();const area=document.createElement('section');area.className='read-error';
  const heading=document.createElement('h1');heading.textContent='需要联网读取账本';
  const explanation=document.createElement('p');explanation.textContent=text;
   const retry=document.createElement('button');retry.className='primary';retry.textContent='重新读取';retry.onclick=()=>reloadPage?globalThis.location.reload():void reloadSession();
   const logout=document.createElement('button');logout.textContent='退出账号';logout.onclick=()=>expectedSession?void signOut({preserveUnsynced:true,expectedSession}):void sealUnresolvedSession();
  area.append(heading,explanation,retry,logout);main.append(area);updateAccountStatus({status:'unavailable'});
 }
 function sealChangedOwner(repository){
  const ticket=++generation;forms?.destroy();forms=null;hidePrivate();
  // Stop/fence A before re-reading Auth. Never sign out B or clear either copy.
  const closing=active?.repository===repository?release({preserve:true}):repository.dispose();
  void Promise.resolve(closing).catch(()=>{}).then(()=>{if(ticket===generation&&!disposed&&!logoutUnresolved)void reloadSession()});
 }
 const readLocalSession=()=>auth.client?.auth?.getSession?.()??auth.getSession();
 const knownLocalSession=result=>!result?.error&&Object.hasOwn(result?.data||{},'session')&&(result.data.session===null||Boolean(result.data.session?.user?.id));
 function showUnresolvedLogout(text='退出未完成，无法确认本机登录状态。本机副本已保留，确认前不能打开账号。'){
  hidePrivate();const area=document.createElement('section');area.className='read-error';
  const heading=document.createElement('h1');heading.textContent='退出状态待确认';
  const explanation=document.createElement('p');explanation.textContent=text;
  const retry=document.createElement('button');retry.textContent='重新确认本机登录状态';retry.onclick=async()=>{
   const ticket=generation;let current;try{current=await readLocalSession()}catch{}
   if(disposed||ticket!==generation||!logoutUnresolved)return;
   if(!knownLocalSession(current)){message(explanation.textContent);return}
   logoutUnresolved=false;await reloadSession();
  };
  area.append(heading,explanation,retry);main.append(area);updateAccountStatus({status:'unavailable',message:'退出状态待确认'});
 }
 async function sealUnresolvedSession(){
  logoutUnresolved=true;const ticket=++generation;forms?.destroy();forms=null;hidePrivate();
  try{await release({preserve:true})}catch{}
  if(ticket===generation&&!disposed)showUnresolvedLogout();
 }
 async function signOut({preserveUnsynced=false,expectedOwner=null,expectedSession=null}={}){
  const previous=active,startGeneration=generation,capturedSession=expectedSession||previous?.session||null;
  const ownerIsCurrent=()=>!disposed&&active===previous&&generation===startGeneration&&(!expectedOwner||(active===expectedOwner&&generation===expectedOwner.generation));
  if(pendingLogout||logoutUnresolved||!ownerIsCurrent())return false;
  if(!capturedSession?.user?.id||!capturedSession.access_token||!capturedSession.refresh_token){
   logoutUnresolved=true;const ticket=++generation;forms?.destroy();forms=null;hidePrivate();
   if(ticket===generation&&!disposed){showUnresolvedLogout('退出未完成，无法确认当前账号。本机副本已保留，确认前不能调用退出。');message('退出未完成，无法确认当前账号。本机副本已保留。')}
   return false;
  }
  let settle;const operation={owner:previous,settled:new Promise(resolve=>{settle=resolve})};pendingLogout=operation;
  try{
   let result;try{result=await auth.signOut({scope:'local',expectedSession:capturedSession})}catch{}finally{settle()}
   if(!ownerIsCurrent())return false;
   let current;try{current=await readLocalSession()}catch{}
   if(!ownerIsCurrent())return false;
   if(!knownLocalSession(current)){
    logoutUnresolved=true;const ticket=++generation;forms?.destroy();forms=null;hidePrivate();
    try{await release({preserve:true})}catch{}
    if(ticket===generation&&!disposed){showUnresolvedLogout();message('退出未完成，无法确认本机登录状态，本机副本已保留。')}
    return false;
   }
    const session=current.data.session;
   if(session){
    if(session.user.id===previous?.userId){previous.session=session;message('退出未完成，当前账号仍保持打开，本机副本已保留。');return false}
    // The SDK belongs to B now: seal A, preserve both caches, and never sign out B.
    if(pendingLogout===operation)pendingLogout=null;
    const ticket=++generation;hidePrivate();try{await release({preserve:true})}catch{}
    if(ticket===generation&&!disposed)await reloadSession();return false;
   }
    const remoteConfirmed=Boolean(result&&Object.hasOwn(result,'error')&&!result.error);
    if(previous?.userId)auth.setLocalOnly?.(previous.userId,false);
    const ticket=++generation;hidePrivate();let cacheCleared=true;
   try{await release({preserve:preserveUnsynced})}catch{cacheCleared=false}
   if(ticket!==generation||disposed)return false;
   const warning=remoteConfirmed?'':'本机已退出；服务器会话撤销未确认，其他设备可能仍保持登录。';
   if(!cacheCleared){logoutUnresolved=true;showUnresolvedLogout('本机已退出，但本机副本清理未能确认。为保护数据，账号页面已锁定；请重新读取确认后再继续。');message(warning?warning+' 本机副本未能确认清除。':'已退出账号，但本机副本未能确认清除。');return true}
   showAuth();if(warning)message(warning);return true;
  }finally{if(pendingLogout===operation)pendingLogout=null}
 }
 async function backup(trigger){if(!active)return;const a=active;const {openAccountBackup}=await import('./account-backup.js');if(a!==active)return;openAccountBackup({repository:a.repository,api:a.api,sync:a.repository.engine,trigger,onUpdated:next=>a.repository.publish(next),onMessage:message})}
 async function conflict(trigger){if(!active)return;const a=active,snapshot=await a.repository.load();const {openSyncConflict}=await import('./sync-conflict.js');if(a!==active)return;openSyncConflict({snapshot,repository:a.repository,trigger,onUpdated:next=>a.repository.publish(next),onMessage:message})}
  async function settings(trigger){
   if(logoutUnresolved){showUnresolvedLogout();return}if(!active){showAuth();return}const a=active;if(a.starting){message('请先完成账号账本核对，再打开账号设置。');return}const ticket=generation,repository=a.repository,userId=a.userId,isCurrent=()=>!disposed&&active===a&&active.repository===repository&&active.userId===userId&&generation===ticket&&a.generation===ticket;const {openSettingsPanel}=await import('./settings-panel.js');if(!isCurrent())return;
   const onlineReady=!a.localOnly&&!a.identityPending;
   openSettingsPanel({mode:'account',trigger,account:{auth,repository,session:a.session,expectedUserId:userId,isCurrent,onReview:button=>a.app?.reviewMissingDays(button),localOnly:a.localOnly,identityPending:a.identityPending,onLocalOnlyChange:async enabled=>{
    if(!isCurrent())return false;
     if(enabled){if(auth.setLocalOnly?.(userId,true)!==true)return false;a.localOnly=true;a.identityPending=false;repository.engine.pause?.();status={status:'local_only'};updateAccountStatus(status);return true}
    let checked;try{checked=await auth.getSession()}catch{return false}if(!isCurrent())return false;
     if(checked?.data?.verified!==true||checked.data.session?.user?.id!==userId){if(checked?.data?.session?.user?.id&&checked.data.session.user.id!==userId)void activate(checked,++generation);return false}
     if(!sessionOwnerIsCurrent(a)||auth.setLocalOnly?.(userId,false,{requireCurrentOwner:true})!==true)return false;a.localOnly=false;await completeFastOwner(a,checked,generation);return isCurrent()
   },onSessionUpdated:session=>{if(isCurrent()&&session?.user?.id===userId)a.session=session},status,getStatus:()=>status,trigger,onMessage:message,onLogout:options=>signOut({...options,expectedOwner:a}),onBackup:backup,onConflict:onlineReady?conflict:null,
    onFeedback:onlineReady?async button=>{const {openFeedback}=await import('./feedback.js');if(a!==active)return;openFeedback({api:a.api,trigger:button,appVersion:'1.1.0',onMessage:message,getDiagnostics:()=>({appVersion:'1.1.0',platform:innerWidth<600?'phone':'desktop',syncStatus:status.status,online:navigator.onLine,protocolVersion:1})})}:null,
    onDelete:onlineReady?async button=>{const ticket=generation,repository=a.repository,userId=a.userId,isCurrent=()=>!disposed&&active===a&&active.repository===repository&&active.userId===userId&&generation===ticket&&a.generation===ticket;const {openAccountDeletion}=await import('./account-deletion.js');if(!isCurrent())return;openAccountDeletion({auth,repository,expectedUserId:userId,isCurrent,config,trigger:button,onMessage:message,onDeleted:createDeletionCompletion({owner:a,isCurrent,getSession:()=>auth.client.auth.getSession(),signOut})})}:null
  }});
 }
 const migrationTerminal=status=>['complete','kept_account','kept_cloud'].includes(status);
 const cleanMigrationAccount=row=>{
  const empty={version:2,people:[],presets:[],records:[]},bookEmpty=canonicalPayload(payloadFromBook(row.book))===canonicalPayload(empty);
  const baselineEmpty=row.remoteKnown===false?row.baselinePayload===null:row.remoteKnown===true&&row.baselinePayload!==null&&canonicalPayload(row.baselinePayload)===canonicalPayload(empty);
  return bookEmpty&&baselineEmpty&&!row.dirty&&!row.pendingOperation&&!row.conflicts&&!row.deviceMigration&&row.serverRevision===null&&row.epoch===null;
 };
 function matchingMigration(row,journal,userId){
  const marker=row.deviceMigration,operation=row.pendingOperation;
  if(!marker)return !operation?.migration;
  if(!journal||journal.userId!==userId||journal.sourceHash!==marker.sourceHash||journal.sourceVersion!==marker.sourceVersion||journal.status!==marker.status||journal.operationId!==marker.operationId)return false;
    if(['prepared','sent'].includes(marker.status)){
    const sent=marker.status==='sent';
    if(!operation||operation.migration!==true||operation.kind!=='commit'||operation.operationId!==marker.operationId||operation.sourceHash!==marker.sourceHash||operation.sourceVersion!==marker.sourceVersion||operation.sent!==sent||operation.localGeneration!==marker.seedGeneration||(!sent&&row.localGeneration!==marker.seedGeneration)||operation.baseRevision!==null||operation.baseEpoch!==null||!/^[0-9a-f]{64}$/.test(operation.payloadHash||''))return false;
   try{return canonicalPayload(payloadFromBook(operation.payload))===operation.canonicalPayload}catch{return false}
  }
  if(marker.status==='conflict')return !operation&&row.conflicts?.operationId===marker.operationId&&row.conflicts?.sourceHash===marker.sourceHash;
  return migrationTerminal(marker.status)&&!operation?.migration;
 }
 async function migrationChoice(owner,{sourceChanged=false,cloudPresent=false,account,journal}={}){
  const ticket=owner.generation,isCurrent=()=>migrationOwnerIsCurrent(owner)&&generation===ticket;
  if(!isCurrent())return 'stale';
  if(!account||!journal)return 'stale';
  if(!journal||journal.userId!==owner.userId||account.deviceMigration||!['claimed','source_changed'].includes(journal.status))throw new Error('首次同步状态已更改，请重新读取。');
  const area=document.createElement('section');area.className='read-error device-migration-choice';
  const heading=document.createElement('h1');heading.textContent='旧本机账本不会自动导入';
  const explanation=document.createElement('p');explanation.textContent=sourceChanged?'本机账本来源已更改，原始副本已保留。请选择本次如何继续。':cloudPresent?'此账号已有云端账本，请明确选择继续使用账号。本机旧账本仍保留在此设备。':'此账号已有本机改动，旧本机账本不会自动导入。';
  const keep=document.createElement('button');keep.className='primary';keep.textContent=cloudPresent?'继续账号（不导入旧本机账本）':'继续使用账号';
  const later=document.createElement('button');later.textContent='稍后';
  const notice=document.createElement('p');notice.setAttribute('role','status');
  area.append(heading,explanation,keep,later,notice);main.replaceChildren(area);
  return new Promise(resolve=>{
    let finished=false;const finish=value=>{if(finished)return;finished=true;if((value?.kind==='ordinary'||value?.kind==='later')&&isCurrent())owner.migrationFence=false;if(owner.cancelMigrationChoice===cancel)owner.cancelMigrationChoice=null;area.remove();resolve(value)},cancel=()=>finish('stale');owner.cancelMigrationChoice=cancel;
   keep.onclick=async()=>{
    if(!isCurrent())return finish('stale');keep.disabled=true;later.disabled=true;
    try{const latest=await verifiedOwnerSnapshot(owner,account.sessionGeneration);if(latest===MIGRATION_RETRY&&isCurrent()){notice.textContent='暂时无法安全确认当前账号，请检查网络后重试。';keep.disabled=false;later.disabled=false;return}if(!latest||!isCurrent())return finish('stale');if(latest.localGeneration!==account.localGeneration)throw new Error('账号账本已更改，请重新读取。');const result=await owner.store.keepDeviceMigration({userId:owner.userId,sourceHash:journal.sourceHash,expectedJournalStatus:journal.status,expectedGeneration:account.localGeneration,sessionGeneration:account.sessionGeneration,isCurrent});if(!isCurrent())return finish('stale');if(result!=='kept_account')throw new Error('账号账本或首次同步状态已更改，请重新读取。');finish({kind:'ordinary'})}catch(error){if(!isCurrent())return finish('stale');notice.textContent=error.message;keep.disabled=false;later.disabled=false}
   };
   later.onclick=async()=>{const latest=await verifiedOwnerSnapshot(owner,account.sessionGeneration);if(latest===MIGRATION_RETRY&&isCurrent()){notice.textContent='暂时无法安全确认当前账号，请检查网络后重试。';keep.disabled=false;later.disabled=false;return}if(!latest||!isCurrent()||latest.localGeneration!==account.localGeneration)return finish('stale');finish(journal.status==='source_changed'?{kind:'later',sessionGeneration:account.sessionGeneration,sourceHash:journal.sourceHash}:{kind:'ordinary'})};
  });
 }
 async function prepareDeviceMigration(owner){
  const ticket=owner.generation,isCurrent=()=>migrationOwnerIsCurrent(owner)&&generation===ticket;
  const context=await owner.store.loadMigrationContext();if(!isCurrent())return 'stale';
  let row=context.account,journal=context.deviceMigration;
  owner.sessionGeneration=row.sessionGeneration;
  if(journal&&journal.userId!==owner.userId){owner.migrationFence=false;message('此设备的旧本机账本已由其他账号处理，本次仅打开当前账号。');return {kind:'ordinary'}}
  if(!matchingMigration(row,journal,owner.userId))throw new Error('首次同步记录与待确认操作不一致，本机副本已保留。请重新读取后核对。');
  if(row.deviceMigration){if(['prepared','sent','conflict'].includes(row.deviceMigration.status)){owner.migrationFence=true;return {kind:row.deviceMigration.status==='conflict'?'conflict':'resume'}}owner.migrationFence=false;return {kind:'ordinary'}}
  if(journal&&migrationTerminal(journal.status)){owner.migrationFence=false;return {kind:'ordinary'}}
  owner.migrationFence=true;
  if(!journal&&!row.deviceMigration){
   try{if(globalThis.localStorage.getItem(STORAGE_KEY)===null&&globalThis.localStorage.getItem(TABLE_STORAGE_KEY)===null){owner.migrationFence=false;return {kind:'ordinary'}}}catch{}
  }
  if(journal?.status==='source_changed')return migrationChoice(owner,{sourceChanged:true,account:row,journal});
  if(journal&&journal.status!=='claimed')throw new Error('首次同步记录不完整，本机副本已保留。');
   const verifiedBefore=await verifiedOwnerSnapshot(owner,row.sessionGeneration);if(verifiedBefore===MIGRATION_RETRY)throw new Error('暂时无法安全确认当前账号，请检查网络后重试。');if(!verifiedBefore)return 'stale';
   const inspected=await inspectDeviceLedger();if(!isCurrent())return 'stale';
   const afterInspection=await verifiedOwnerSnapshot(owner,row.sessionGeneration);if(afterInspection===MIGRATION_RETRY)throw new Error('暂时无法安全确认当前账号，请检查网络后重试。');if(!afterInspection)return 'stale';
   if(afterInspection.localGeneration!==row.localGeneration){row=afterInspection;if(journal?.status==='claimed')return migrationChoice(owner,{account:row,journal});owner.migrationFence=false;return {kind:'ordinary'}}
  if(inspected.status!=='ready'){owner.migrationFence=false;if(inspected.status==='blocked')message('旧本机账本暂不能导入，原始数据已保留。本次继续使用账号。');return {kind:'ordinary'}}
  const claim=await owner.store.claimDeviceMigration({userId:owner.userId,sourceHash:inspected.sourceHash,sourceVersion:inspected.sourceVersion,expectedGeneration:row.localGeneration,sessionGeneration:row.sessionGeneration,isCurrent});if(!isCurrent()||claim==='stale')return 'stale';
   if(claim==='other_owner'){owner.migrationFence=false;return {kind:'ordinary'}}
  if(claim==='source_changed')return migrationChoice(owner,{sourceChanged:true,account:row,journal:{...journal,status:'source_changed',userId:owner.userId}});
  if(!['claimed','resume'].includes(claim))throw new Error('首次同步状态已更改，请重新读取。');
  if(!journal)journal={version:1,userId:owner.userId,sourceHash:inspected.sourceHash,sourceVersion:inspected.sourceVersion,status:'claimed',operationId:null};
  if(!cleanMigrationAccount(row))return migrationChoice(owner,{account:row,journal});
   const latest=await verifiedOwnerSnapshot(owner,row.sessionGeneration);if(latest===MIGRATION_RETRY)throw new Error('暂时无法安全确认当前账号，请检查网络后重试。');if(!latest)return 'stale';
  if(latest.localGeneration!==row.localGeneration)return migrationChoice(owner,{account:latest,journal});
  if(!matchesDeviceLedgerFingerprint({fingerprint:inspected.fingerprint})){
   const changed=await inspectDeviceLedger();if(!isCurrent())return 'stale';
   if(changed.status==='ready'&&changed.sourceHash!==inspected.sourceHash){const changedClaim=await owner.store.claimDeviceMigration({userId:owner.userId,sourceHash:changed.sourceHash,sourceVersion:changed.sourceVersion,expectedGeneration:latest.localGeneration,sessionGeneration:latest.sessionGeneration,isCurrent});if(!isCurrent()||changedClaim==='stale')return 'stale';return migrationChoice(owner,{sourceChanged:true,account:latest,journal:{...journal,status:'source_changed'}})}
   if(changed.status!=='ready'){owner.migrationFence=false;message('本机账本来源已更改或无法校验，未自动导入。将继续使用当前账号；如需迁移，请先检查或恢复本机账本。');return {kind:'ordinary'}}
   throw new Error('本机账本来源已更改，原始数据已保留。请重新读取。');
  }
  const remote=await owner.api.getBook();const afterPreflight=await verifiedOwnerSnapshot(owner,row.sessionGeneration);if(afterPreflight===MIGRATION_RETRY)throw new Error('暂时无法安全确认当前账号，请检查网络后重试。');if(!afterPreflight)return 'stale';
  if(afterPreflight.localGeneration!==row.localGeneration)return migrationChoice(owner,{account:afterPreflight,journal});
  if(remote!==null)return migrationChoice(owner,{cloudPresent:true,account:afterPreflight,journal});
  row=await owner.store.markRemoteAbsent({expectedGeneration:afterPreflight.localGeneration,sessionGeneration:afterPreflight.sessionGeneration,isCurrent});if(!isCurrent())return 'stale';
  const afterAbsent=await verifiedOwnerSnapshot(owner,row.sessionGeneration);if(afterAbsent===MIGRATION_RETRY)throw new Error('暂时无法安全确认当前账号，请检查网络后重试。');if(!afterAbsent)return 'stale';
   let seeded;try{seeded=await owner.store.seedDeviceMigration({sourceHash:inspected.sourceHash,sourceVersion:inspected.sourceVersion,payload:inspected.payload,fingerprint:inspected.fingerprint,expectedGeneration:afterAbsent.localGeneration,sessionGeneration:afterAbsent.sessionGeneration,isCurrent})}catch(error){if(error?.code==='payload-too-large'){owner.migrationFence=false;message('本机账本超过账号迁移容量限制，原始数据已保留。');return {kind:'ordinary'}}if(/本机账本来源已更改/.test(error?.message||'')){
    const changedJournal=await owner.store.markMigrationSourceChanged({userId:owner.userId,sourceHash:journal.sourceHash,sourceVersion:journal.sourceVersion,expectedGeneration:afterAbsent.localGeneration,sessionGeneration:afterAbsent.sessionGeneration,isCurrent});if(!isCurrent())return 'stale';if(changedJournal!=='source_changed')throw new Error('首次同步状态已更改，请重新读取后核对。');
    return migrationChoice(owner,{sourceChanged:true,account:afterAbsent,journal:{...journal,status:'source_changed'}});
   }throw error}if(!isCurrent()||seeded?.status==='stale')return 'stale';
  return {kind:'resume'};
 }
 async function showMigrationConflict(owner){
    const ticket=owner.generation,isCurrent=()=>migrationOwnerIsCurrent(owner)&&generation===ticket;
   const snapshot=await owner.repository.load();if(!isCurrent())return;
  if(snapshot.deviceMigration?.status!=='conflict'||!snapshot.conflicts)return;
  const {openSyncConflict}=await import('./sync-conflict.js');if(!isCurrent())return;
  openSyncConflict({snapshot,repository:owner.repository,onUpdated:resolved=>{
   if(isCurrent()&&(resolved.deviceMigration===null||migrationTerminal(resolved.deviceMigration?.status)))owner.migrationFence=false;
  }});
 }
  async function activate(result,ticket){
  if(logoutUnresolved)return;
  const data=result?.data||{},session=data.session;
   if(result?.error||!session){await release();if(ticket===generation)showAuth();return}
   const user=data.user||session.user;if(!user?.id){showAuth();return}
   if(data.verified===true&&session.user?.id===user.id)lastVerifiedSession=session;
   const localOnly=data.localOnly===true||localOnlyPreferenceFor(user.id);
    if(!active?.starting&&active?.userId===user.id){
      const owner=active;owner.session=session;owner.generation=ticket;
      if(localOnly&&!owner.localOnly){owner.localOnly=true;owner.identityPending=false;owner.fastOpen=true;owner.repository?.engine?.pause?.();status={status:'local_only'};updateAccountStatus(status)}
      if(!main.querySelector('.table-page')&&owner.repository&&sessionOwnerIsCurrent(owner)){
       const startBookApp=dependencies.startApp||(await import('./app.js')).startApp;if(!sessionOwnerIsCurrent(owner)||ticket!==generation)return;
       owner.app?.dispose({disposeRepository:false});owner.app=await startBookApp({repository:owner.repository,account:{onSettings:settings,onBackup:backup}});
       if(!sessionOwnerIsCurrent(owner)||ticket!==generation){owner.app?.dispose({disposeRepository:false});if(active===owner)hidePrivate();return}
       owner.starting=false;if(nav)nav.hidden=false;
      }
      if(owner.fastOpen&&!owner.localOnly)await completeFastOwner(owner,result,ticket);
      return;
     }
  await release();if(ticket!==generation||disposed)return;
   forms?.destroy();forms=null;hidePrivate();showOpening('正在读取账本…');updateAccountStatus({status:'syncing'});
   let store,repository,owner;
   try{
    const {openStore,createRepository,startBookApp}=await loadAccountModules();
    if(ticket!==generation||disposed)return;
    store=await openStore({indexedDB:globalThis.indexedDB,projectRef,userId:user.id});
    const cached=data.verified&&!localOnly?null:await store.load();
    if(ticket!==generation||disposed){store.close();return}
    if(!data.verified&&!(data.offline&&cached?.remoteKnown)){store.close();showUnavailable('此设备还没有可用的账号副本。请联网验证登录并下载账本后使用。',session);return}
    if(localOnly&&!cached?.remoteKnown){store.close();showUnavailable('此设备还没有可用的账号副本。请联网验证登录并下载账本后使用。',session);return}
    const isAllowed=()=>Boolean(owner&&owner.userId===user.id&&(owner.migrationFence?migrationOwnerIsCurrent(owner):sessionOwnerIsCurrent(owner))&&!owner.localOnly&&!localOnlyPreferenceFor(user.id)&&!owner.identityPending);
    const apiClient=dependencies.createDataClient?dependencies.createDataClient({config,auth,ownerId:user.id,isAllowed}):(await import('./owner-data-client.js')).createOwnerDataClient({config,auth,ownerId:user.id,isAllowed});
    const api=dependencies.createApi?dependencies.createApi(apiClient):(await import('./cloud-api.js')).createCloudApi({supabaseClient:apiClient});
    if(ticket!==generation||disposed){store.close();return}
    owner={userId:user.id,generation:ticket,session,store,repository:null,api,app:null,starting:true,localOnly,identityPending:data.verified!==true&&!localOnly,fastOpen:false};active=owner;
    repository=await createRepository({store,api,isCurrent:()=>owner.migrationFence?migrationOwnerIsCurrent(owner):sessionOwnerIsCurrent(owner),onState:next=>{
     if(disposed||(active?active.repository!==repository:ticket!==generation))return;status=next;updateAccountStatus(next);
     if(next.code==='owner_changed'||next.status==='owner_changed'){sealChangedOwner(repository)}
     else if(next.code==='forbidden'||next.error?.code==='forbidden'){generation++;hidePrivate();void release().then(showAuth)}
    }});
    owner.repository=repository;
    if(!sessionOwnerIsCurrent(owner)||ticket!==generation){await repository.dispose();return}
    const mountBook=async()=>{
     owner.app=await startBookApp({repository,account:{onSettings:settings,onBackup:backup}});
     if(!sessionOwnerIsCurrent(owner)||ticket!==generation){owner.app?.dispose({disposeRepository:false});return false}
     owner.starting=false;if(nav)nav.hidden=false;return true;
    };
    let decision=null,exposeCachedWhileVerifying=false;
    if(data.verified&&!owner.localOnly){
     decision=await prepareDeviceMigration(owner);if(!sessionOwnerIsCurrent(owner)||ticket!==generation||decision==='stale')return;
     const local=await store.load();if(!sessionOwnerIsCurrent(owner)||ticket!==generation)return;
      if((decision.kind==='ordinary'||decision.kind==='later'||decision.kind==='source_changed')&&!owner.migrationFence&&local.remoteKnown){exposeCachedWhileVerifying=true;if(!await mountBook())return}
     let synchronized=await repository.engine.start();if(!sessionOwnerIsCurrent(owner)||ticket!==generation)return;
     if(decision.kind==='later'){synchronized=await repository.engine.resumeMigrationLater({sessionGeneration:decision.sessionGeneration,sourceHash:decision.sourceHash});if(!sessionOwnerIsCurrent(owner)||ticket!==generation)return}
     if(synchronized.reason==='source_changed'){
      exposeCachedWhileVerifying=true;
      const current=await store.load();if(!sessionOwnerIsCurrent(owner)||ticket!==generation)return;
      decision=await migrationChoice(owner,{sourceChanged:true,account:current,journal:{userId:owner.userId,sourceHash:synchronized.sourceHash,status:'source_changed'}});if(!sessionOwnerIsCurrent(owner)||ticket!==generation||decision==='stale')return;
       if(decision.kind==='later'){synchronized=await repository.engine.resumeMigrationLater({sessionGeneration:decision.sessionGeneration,sourceHash:decision.sourceHash});if(!sessionOwnerIsCurrent(owner)||ticket!==generation)return}
     }
     const fetched=await store.load();if(!sessionOwnerIsCurrent(owner)||ticket!==generation)return;if(!fetched.remoteKnown)throw new Error('尚未取得云端账本，请联网后重试。');if(fetched.deviceMigration&&migrationTerminal(fetched.deviceMigration.status)&&fetched.sessionGeneration===owner.sessionGeneration&&migrationOwnerIsCurrent(owner))owner.migrationFence=false;
    }
    if(!owner.app&&!await mountBook())return;else if(owner.app&&exposeCachedWhileVerifying)owner.starting=false;
    if(owner.localOnly){owner.fastOpen=true;repository.engine.pause?.();status={status:'local_only'};updateAccountStatus(status)}
    else if(!data.verified&&data.offline&&cached?.remoteKnown){owner.fastOpen=true;repository.engine.pause?.();status={status:'identity_pending'};updateAccountStatus(status)}
    if(data.verified&&!owner.localOnly){const latest=await store.load();if(!sessionOwnerIsCurrent(owner)||ticket!==generation)return;if(latest.deviceMigration?.status==='conflict')await showMigrationConflict(owner)}
   }catch(error){
   if(active?.repository===repository)active=null;
   if(repository)await repository.dispose();else store?.close();
    if(ticket===generation&&!disposed){const text=error.message||'云端暂不可用，本机数据已保留。';if(owner&&!owner.localOnly&&cached?.remoteKnown){owner.fastOpen=true;owner.identityPending=true;owner.starting=false;if(nav)nav.hidden=false;status={status:'identity_pending'};updateAccountStatus(status);message(text);if(!owner.app){owner.app=await startBookApp({repository,account:{onSettings:settings,onBackup:backup}});if(sessionOwnerIsCurrent(owner))owner.starting=false}return}showUnavailable(text,session,accountModulesFailed)}
  }
  }
  async function completeFastOwner(owner,result,ticket){
    if(!sessionOwnerIsActive(owner)||ticket!==generation)return;
   if(owner.localOnly)return;
    const data=result?.data||{},session=data.session,user=data.user||session?.user,errorCode=result?.error?.code;
    if(['network','rate_limit','service_unavailable'].includes(errorCode)||data.offline===true){owner.identityPending=true;status={status:'offline'};updateAccountStatus(status);return}
    if(data.verified!==true||session?.user?.id!==owner.userId||user?.id!==owner.userId){
     if(session?.user?.id&&session.user.id!==owner.userId){const next=++generation;await activate(result,next);return}
     const next=++generation;await release({preserve:true});if(next===generation&&!disposed)showAuth();return;
    }
    if(!sessionOwnerIsCurrent(owner)||ticket!==generation)return;
   owner.session=session;owner.identityPending=false;owner.starting=true;
   try{
    let decision=await prepareDeviceMigration(owner);if(!sessionOwnerIsCurrent(owner)||ticket!==generation||decision==='stale')return;
    let synchronized=await owner.repository.engine.start();if(!sessionOwnerIsCurrent(owner)||ticket!==generation)return;
    if(decision.kind==='later'){synchronized=await owner.repository.engine.resumeMigrationLater({sessionGeneration:decision.sessionGeneration,sourceHash:decision.sourceHash});if(!sessionOwnerIsCurrent(owner)||ticket!==generation)return}
    if(synchronized.reason==='source_changed'){
     const current=await owner.store.load();if(!sessionOwnerIsCurrent(owner)||ticket!==generation)return;
     decision=await migrationChoice(owner,{sourceChanged:true,account:current,journal:{userId:owner.userId,sourceHash:synchronized.sourceHash,status:'source_changed'}});if(!sessionOwnerIsCurrent(owner)||ticket!==generation||decision==='stale')return;
     synchronized=decision.kind==='later'?await owner.repository.engine.resumeMigrationLater({sessionGeneration:decision.sessionGeneration,sourceHash:decision.sourceHash}):await owner.repository.engine.kick();if(!sessionOwnerIsCurrent(owner)||ticket!==generation)return;
    }
    const fetched=await owner.store.load();if(!sessionOwnerIsCurrent(owner)||ticket!==generation)return;if(!fetched.remoteKnown)throw new Error('尚未取得云端账本，请联网后重试。');if(fetched.deviceMigration&&migrationTerminal(fetched.deviceMigration.status)&&fetched.sessionGeneration===owner.sessionGeneration&&migrationOwnerIsCurrent(owner))owner.migrationFence=false;
    if(!main.querySelector('.table-page')){const startBookApp=dependencies.startApp||(await import('./app.js')).startApp;owner.app?.dispose({disposeRepository:false});owner.app=await startBookApp({repository:owner.repository,account:{onSettings:settings,onBackup:backup}});if(!sessionOwnerIsCurrent(owner)||ticket!==generation){owner.app?.dispose();return}if(nav)nav.hidden=false}
    owner.fastOpen=false;owner.starting=false;status=synchronized;updateAccountStatus(status);
    if(fetched.deviceMigration?.status==='conflict')await showMigrationConflict(owner);
   }catch(error){if(sessionOwnerIsCurrent(owner)&&ticket===generation){owner.starting=false;status={status:'unavailable'};updateAccountStatus(status);message(error.message||'身份确认后同步暂不可用，本机数据已保留。')}}
  }
   async function settleFastIdentity(owner,promise,ticket){
    if(owner.verificationPromise)return owner.verificationPromise;
    owner.verificationPromise=(async()=>{try{const result=await promise;if(ticket!==generation||!sessionOwnerIsCurrent(owner))return;await completeFastOwner(owner,result,ticket)}
    catch{if(ticket===generation&&sessionOwnerIsCurrent(owner)){status={status:'offline'};updateAccountStatus(status)}}finally{owner.verificationPromise=null}})();return owner.verificationPromise;
   }
   function retryFastIdentity(owner){if(owner?.fastOpen&&!owner.localOnly&&!owner.verificationPromise)void settleFastIdentity(owner,Promise.resolve().then(()=>auth.getSession()),generation)}
   async function reloadSession(){
    if(logoutUnresolved||disposed)return;
    const ticket=++generation;try{const result=await auth.getSession();if(ticket!==generation||disposed)return;if(active?.fastOpen){const owner=active;owner.generation=ticket;await completeFastOwner(owner,result,ticket);if(active===owner&&ticket===generation&&!disposed&&!main.querySelector('.table-page'))showUnavailable('当前账号暂时无法验证，请联网后重试。',owner.session);return}await activate(result,ticket)}catch(error){if(ticket===generation&&!disposed)showUnavailable('暂时无法验证账号，请检查网络后重试。',active?.session??null)}
   }
  const onlineRetry=()=>{if(!active||active.localOnly||!(active.fastOpen||active.identityPending))return;const owner=active;void auth.getSession().then(result=>{const session=result?.data?.session,user=result?.data?.user||session?.user;if(active!==owner||!session||result?.error||result?.data?.verified!==true||user?.id!==owner.userId||!sessionOwnerIsCurrent(owner))return;owner.session=session;owner.identityPending=false;void owner.repository?.engine?.start?.()}).catch(()=>{})};globalThis.addEventListener?.('online',onlineRetry);cleanups.push(()=>globalThis.removeEventListener?.('online',onlineRetry));
   function queueBootAuthChange(nextOwner){
    bootAuthChanged=true;
    if((active?.userId??bootOwnerId)!==nextOwner){bootAuthChangeResolver();generation++;hidePrivate()}
  }
   const authStorageChanged=event=>{
     const preferenceOwner=active;if(preferenceOwner&&event?.key===localOnlyStorageKey(preferenceOwner.userId)&&event.newValue==='1'){
      preferenceOwner.localOnly=true;preferenceOwner.identityPending=false;preferenceOwner.fastOpen=true;preferenceOwner.repository?.engine?.pause?.();status={status:'local_only'};updateAccountStatus(status);return;
     }
     if(event?.key!==authStorageKey)return;
    let nextOwner=null;try{nextOwner=JSON.parse(event.newValue||'null')?.user?.id??null}catch{}
    if(bootstrapping){queueBootAuthChange(nextOwner);return}
    if(!nextOwner){if(!active)return;const ticket=++generation;hidePrivate();void release({preserve:true}).then(()=>{if(ticket===generation&&!disposed)showAuth()});return}
     if(!active){void reloadSession();return}
     if(nextOwner===active.userId){retryFastIdentity(active);return}
    if(active.localOnly){const ticket=++generation;hidePrivate();void release({preserve:true}).then(()=>{if(ticket===generation&&!disposed)showAuth()});return}
    const owner=active;if(owner.storageVerification)return;const ticket=++generation;hidePrivate();
   owner.storageVerification=(async()=>{
    try{
     const result=await auth.getSession();if(disposed||generation!==ticket||active!==owner)return;
     const user=result?.data?.session?.user;
      if(result?.data?.verified!==true||!user?.id){showUnavailable('当前账号暂时无法验证，请联网后重试。');return}
     if(user.id!==owner.userId){await activate(result,ticket);return}
     owner.session=result.data.session;owner.generation=ticket;
     if(owner.fastOpen)await completeFastOwner(owner,result,ticket);
     }catch{if(!disposed&&generation===ticket&&active===owner)showUnavailable('当前账号暂时无法验证，请联网后重试。')}
    finally{owner.storageVerification=null}
   })();
  };
  globalThis.addEventListener?.('storage',authStorageChanged);cleanups.push(()=>globalThis.removeEventListener?.('storage',authStorageChanged));
  const unsubscribe=auth.onAuthStateChange((event,session)=>{
   if(disposed||logoutUnresolved||event==='INITIAL_SESSION'||event==='PASSWORD_RECOVERY')return;
  if(pendingLogout){
   if(session?.user?.id&&session.user.id!==pendingLogout.owner?.userId){
    const operation=pendingLogout,ticket=++generation;hidePrivate();void release({preserve:true}).catch(()=>{}).then(async()=>{
     // The captured logout keeps its storage owner fence until its SDK call settles.
     // Preserve both copies and wait before reading the replacement account.
     await operation.settled;if(ticket===generation&&!disposed)void reloadSession();
    });
   }else if(session?.user?.id&&active===pendingLogout.owner)active.session=session;
   return;
    }
   if(bootstrapping){let eventOwner=session?.user?.id??null;if(!eventOwner){try{eventOwner=auth.getCachedSession?.()?.data?.session?.user?.id??null}catch{}}queueBootAuthChange(eventOwner);return}
     if(event==='SIGNED_OUT'||event==='USER_DELETED'){
    const observedGeneration=generation;
     void Promise.resolve().then(readLocalSession).then(async result=>{
      if(disposed||observedGeneration!==generation)return;
      if(!knownLocalSession(result)){await sealUnresolvedSession();return}
     const current=result.data.session;
     if(current){if(active?.userId===current.user.id){active.session=current;return}void reloadSession();return}
     const ticket=++generation;hidePrivate();void release().catch(()=>{}).then(()=>{if(ticket===generation&&!disposed&&!active)showAuth()});
     }).catch(async()=>{if(disposed||observedGeneration!==generation)return;await sealUnresolvedSession()});
    return;
   }
     if(active?.fastOpen&&!active.localOnly&&!session?.user?.id){retryFastIdentity(active);return}
      if(!active||active.userId!==session?.user?.id){if(active)hidePrivate();void reloadSession()}
   else if(session?.user?.id===active.userId){active.session=session;retryFastIdentity(active)}
  });
   async function reconcileBootAuthChange(){
   if(!bootAuthChanged||disposed)return;bootAuthChanged=false;
   let cached=null;try{cached=auth.getCachedSession?.()?.data??null}catch{}
   const candidate=cached?.session?.user?.id&&cached.user?.id===cached.session.user.id?cached:null,userId=candidate?.user?.id??null;
   if(active?.userId!==userId){
    const ticket=++generation;forms?.destroy();forms=null;hidePrivate();await release({preserve:true});if(ticket!==generation||disposed)return;
    if(!candidate){showAuth();return}
    if(candidate.localOnly){await activate({data:{...candidate,verified:false,offline:true},error:null},ticket);return}
    await reloadSession();return;
   }
    if(candidate&&active&&!candidate.localOnly)await reloadSession();
   }
   async function settleInitialSession(ticket){
    const outcome=await Promise.race([Promise.resolve(initialSession).then(result=>({result}),error=>({error})),bootAuthChangeSignal.then(()=>({changed:true}))]);
    if(outcome.changed||bootAuthChanged||ticket!==generation||disposed)return;
    if(outcome.error){showUnavailable('暂时无法验证账号，请检查网络后重试。');return}
    await activate(outcome.result,ticket);
   }
  const cachedSession=dependencies.cachedSession?.data||auth.getCachedSession?.()?.data||null;
  const candidate=cachedSession?.session?.user?.id&&cachedSession.user?.id===cachedSession.session.user.id?cachedSession:null;
  bootOwnerId=candidate?.user?.id??null;
   const initialSession=dependencies.initialSession===undefined?auth.getSession():dependencies.initialSession;
    if(candidate){
     const ticket=++generation;await activate({data:{...candidate,verified:false,offline:true},error:null},ticket);
     if(active?.userId===candidate.user.id&&active.fastOpen){if(!candidate.localOnly&&initialSession)void settleFastIdentity(active,initialSession,ticket)}
     else if(initialSession!==null)await settleInitialSession(ticket);
    }else{
     showAuth();
     if(initialSession!==null)await settleInitialSession(generation);
    }
   bootstrapping=false;await reconcileBootAuthChange();
 return {auth,async dispose(){if(disposed)return;disposed=true;generation++;forms?.destroy();unsubscribe?.();clearTimeout(messageTimer);for(const fn of cleanups)fn();await release();hidePrivate()}};
}
