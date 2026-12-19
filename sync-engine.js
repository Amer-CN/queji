import {emptyBook} from './table-book.js';
import {canonicalPayload,payloadFromBook,mergePayloads} from './sync-merge.js';
import {inspectDeviceLedger} from './device-ledger-migration.js';

// In one realm, even two independent store handles share the same flight. Web
// Locks add the same exclusion between visible tabs; IDB + server receipts are
// still the authority when Web Locks are unavailable.
const flights=new Map();
const STALE=Symbol('stale'),RACE=Symbol('local-race'),MIGRATION_JOURNAL=Symbol('migration-journal');
const same=(a,b)=>canonicalPayload(a)===canonicalPayload(b);
const messages={owner_changed:'当前账号已切换，本机改动已保留，正在重新验证账号。',synced:'已与云端同步。',pending:'改动已保存在本机，等待同步。',offline:'离线，改动已保存在本机。',expired:'登录已过期，请重新登录。',conflict:'有改动需要核对，本机副本已保留。',unavailable:'云同步暂不可用，本机副本已保留。'};
const notify=(callback,value)=>{try{callback?.(value)}catch{/* A UI callback cannot undo a durable save. */}};

export function createSyncEngine({store,api,merge=mergePayloads,clock=globalThis,environment=globalThis,storage,isCurrent=()=>true,onState,onChange}){
  const key=JSON.stringify([store.projectRef,store.userId]);
  const document=environment.document,eventTarget=environment.window??environment;
  const visible=()=>document?.visibilityState!=='hidden';
  let token=0,halted=false,started=false,paused=false,timer=null,retries=0,session=null,migrationLater=null;
  const ownerCurrent=()=>{try{return isCurrent()===true}catch{return false}};
  const live=t=>t===token&&!halted&&!paused&&ownerCurrent();
  const migrationStorage=()=>storage??environment.localStorage??globalThis.localStorage;
  const cancel=()=>{if(timer!==null){clock.clearTimeout(timer);timer=null}};
  function publish(result,t){if(live(t))notify(onState,result);return result}
  const status=(name,extra={})=>({status:name,message:messages[name],...extra});
  async function read(t,s){
    if(!live(t))throw STALE;
    const context=store.loadMigrationContext?await store.loadMigrationContext():null;
    const snapshot=context?{...context.account,[MIGRATION_JOURNAL]:context.deviceMigration}:await store.load();
    if(!live(t)||(s!==undefined&&snapshot.sessionGeneration!==s))throw STALE;
    return snapshot;
  }
  async function mutate(name,args,snapshot,t,s){
    await read(t,s);
    let result;
    try{result=await store[name]({...args,expectedGeneration:snapshot.localGeneration,sessionGeneration:s})}catch(error){
      const latest=await read(t,s);
      if(latest.localGeneration!==snapshot.localGeneration||latest.serverRevision!==snapshot.serverRevision||latest.pendingOperation?.operationId!==snapshot.pendingOperation?.operationId)throw RACE;
      throw error;
    }
    if(!live(t))throw STALE;
    const snapshotResult=result?.book?result:await read(t,s);
    notify(onChange,snapshotResult);return result;
  }
  async function conflict(kind,snapshot,remote,t,s,details=[]){
    const sources={kind:kind==='unknown-baseline'?'baseline_unknown':kind,base:snapshot.baselinePayload,local:payloadFromBook(snapshot.book),remote:remote?.payload??null,remoteRevision:remote?.revision??null,remoteEpoch:remote?.epoch??null,conflicts:details};
    await mutate('persistConflicts',{conflicts:sources},snapshot,t,s);
    return status('conflict',{reason:kind});
  }
  async function synchronize(t){
    let snapshot=await read(t);const captured=snapshot.sessionGeneration;session=captured;
    if(snapshot.dirty||snapshot.pendingOperation)publish(status('pending'),t);
    let forcePull=false;
    for(let attempt=0;attempt<12;attempt++){
      try{
        snapshot=await read(t,captured);
        const journal=snapshot[MIGRATION_JOURNAL];
        if(journal?.userId===store.userId&&journal.status==='source_changed'&&!(migrationLater?.token===t&&migrationLater.sessionGeneration===captured&&migrationLater.sourceHash===journal.sourceHash))return status('conflict',{reason:'source_changed',sourceHash:journal.sourceHash,sessionGeneration:captured});
        if(snapshot.conflicts&&!(snapshot.pendingOperation?.migration===true&&snapshot.pendingOperation.sent!==true))return status('conflict',{reason:snapshot.conflicts.kind});
        if(environment.navigator?.onLine===false)return status('offline');
        if(snapshot.pendingOperation){
          const operation=snapshot.pendingOperation;
          let receipt;
          try{
            if(operation.migration===true){
              let fingerprint=null;
              if(operation.sent!==true){
                let inspected;try{inspected=await inspectDeviceLedger({storage:migrationStorage()})}catch{inspected={status:'blocked'}}
                if(!live(t)||!ownerCurrent()||captured!==session)throw STALE;
                if(inspected.sourceHash!==operation.sourceHash||inspected.sourceVersion!==operation.sourceVersion){
                  // The store first seals an account-row race. An invalid
                  // capability then cancels only an otherwise untouched seed.
                  fingerprint=null;
                }else fingerprint=inspected.fingerprint;
              }
              const authorization=await store.authorizeMigrationSend({operationId:operation.operationId,sourceHash:operation.sourceHash,sourceVersion:operation.sourceVersion,sessionGeneration:captured,fingerprint,storage:migrationStorage(),isCurrent:()=>live(t)&&ownerCurrent()});
              // Do not yield after authorization: the owner-bound API performs
              // its own current-session check while obtaining the access token.
              if(!live(t)||!ownerCurrent()||captured!==session)throw STALE;
              if(authorization.status==='conflict'){snapshot=await read(t,captured);return status('conflict',{reason:snapshot.conflicts?.kind??'device_migration'})}
              if(authorization.status==='cancelled'){snapshot=await read(t,captured);continue}
              if(!['send','retry'].includes(authorization.status))throw RACE;
              const request=api.commitBook(authorization.operation);
              receipt=await request;
            }else receipt=await (operation.kind==='restore'?api.restoreBook(operation):api.commitBook(operation));
          }catch(error){
            snapshot=await read(t,captured);
            if(error.code!=='conflict'||error.definite!==true)throw error;
            // Only a server-definite rejection can retire an uncertain intent.
            if(operation.kind==='restore'){
              const remote=await api.getBook();snapshot=await read(t,captured);
              const kind=remote&&snapshot.epoch!==remote.epoch?'epoch':'restore';
              const sources={kind,base:snapshot.baselinePayload,local:payloadFromBook(snapshot.book),remote:remote?.payload??null,remoteRevision:remote?.revision??null,remoteEpoch:remote?.epoch??null,conflicts:[],requestedPayload:operation.payload};
              await mutate('rejectOperation',{operationId:operation.operationId,code:'conflict',definite:true,conflicts:sources},snapshot,t,captured);
              return status('conflict',{reason:kind});
            }
            if(operation.migration===true){
              const remote=await api.getBook();snapshot=await read(t,captured);
              const kind=remote&&snapshot.serverRevision===null&&snapshot.epoch===null&&remote.epoch!=='0'?'epoch':'device_migration';
              const sources={kind,reason:kind,base:snapshot.baselinePayload,local:payloadFromBook(snapshot.book),remote:remote?.payload??null,remoteRevision:remote?.revision??null,remoteEpoch:remote?.epoch??null,conflicts:[],migrationSource:operation.payload,priorAccountConflicts:snapshot.conflicts,sourceHash:operation.sourceHash,sourceVersion:operation.sourceVersion,operationId:operation.operationId};
              await mutate('rejectOperation',{operationId:operation.operationId,code:'conflict',definite:true,reason:kind,conflicts:sources},snapshot,t,captured);
              return status('conflict',{reason:kind});
            }
            await mutate('rejectOperation',{operationId:operation.operationId,code:'conflict',definite:true},snapshot,t,captured);
            forcePull=true;continue;
          }
          snapshot=await read(t,captured);
          // Receipts deliberately contain no book: the exact persisted payload
          // is the known acknowledged baseline, even when this is an old receipt.
          const acknowledged=await mutate(operation.kind==='restore'?'acknowledgeRestore':'acknowledge',{operationId:operation.operationId,serverPayload:operation.payload,serverRevision:receipt.revision,epoch:receipt.epoch},snapshot,t,captured);
          if(acknowledged.conflicts)return status('conflict',{reason:acknowledged.conflicts.kind});
          forcePull=true;continue;
        }
        if(!forcePull&&snapshot.remoteKnown&&!snapshot.dirty){
          const meta=await api.getBookMeta();snapshot=await read(t,captured);
          if(!snapshot.pendingOperation&&!snapshot.conflicts&&!snapshot.dirty&&
            (meta===null?snapshot.serverRevision===null:meta.revision===snapshot.serverRevision&&meta.epoch===snapshot.epoch))return status('synced');
        }
        const remote=await api.getBook();snapshot=await read(t,captured);forcePull=false;
        // A different realm may have prepared an intent while this read ran.
        if(snapshot.pendingOperation||snapshot.conflicts)continue;
        if(remote===null){
          if(snapshot.serverRevision!==null)return await conflict('remote-absent',snapshot,null,t,captured);
          if(!snapshot.remoteKnown)snapshot=await mutate('markRemoteAbsent',{},snapshot,t,captured);
        }else{
          if((snapshot.epoch!==null&&snapshot.epoch!==remote.epoch)||
            (snapshot.remoteKnown&&snapshot.serverRevision===null&&snapshot.epoch===null&&remote.epoch!=='0'))return await conflict('epoch',snapshot,remote,t,captured);
          if(snapshot.serverRevision!==null&&BigInt(remote.revision)<BigInt(snapshot.serverRevision)){forcePull=true;continue}
          if(!snapshot.remoteKnown&&snapshot.dirty&&!same(remote.payload,payloadFromBook(emptyBook())))return await conflict('unknown-baseline',snapshot,remote,t,captured);
          if(!snapshot.remoteKnown||snapshot.serverRevision!==remote.revision||snapshot.epoch!==remote.epoch){
            if(snapshot.dirty){
              const merged=merge({base:snapshot.baselinePayload??payloadFromBook(emptyBook()),local:payloadFromBook(snapshot.book),remote:remote.payload});
              if(merged.conflicts.length)return await conflict('merge',snapshot,remote,t,captured,merged.conflicts);
              snapshot=await mutate('rebaseRemote',{serverPayload:remote.payload,mergedPayload:merged.payload,serverRevision:remote.revision,epoch:remote.epoch},snapshot,t,captured);
            }else snapshot=await mutate('acceptRemote',{serverPayload:remote.payload,serverRevision:remote.revision,epoch:remote.epoch},snapshot,t,captured);
          }
        }
        if(!snapshot.dirty)return status('synced');
        await mutate('prepareOperation',{},snapshot,t,captured);
        // Retry/send the persisted intent at the top without another remote read.
      }catch(error){if(error===RACE)continue;throw error}
    }
    return status('pending',{code:'retryable'});
  }
  function schedule(result,t){
    cancel();if(!started||!live(t)||!visible())return;
    let delay;
    if(['offline','pending'].includes(result.status)||result.code==='retryable')delay=Math.min(1000*2**Math.min(retries++,5),30000);
    else{retries=0;if(result.status!=='synced')return;delay=30000}
    timer=clock.setTimeout(()=>{timer=null;return runOnce()},delay);
  }
  function runOnce(){
    if(halted)return Promise.resolve(status('unavailable',{reason:'stopped'}));
    if(paused)return Promise.resolve(status('unavailable',{reason:'paused'}));
    if(flights.has(key)){
      const t=token,captured=read(t);
      return Promise.all([flights.get(key),captured]).then(async([result,before])=>{
        if(!live(t))return status('unavailable',{reason:'stopped'});
        // start() may have joined the tail of a stopped lifecycle. Its token
        // must get a fresh pass rather than inheriting that stale result.
        if(result.reason==='stopped')return runOnce();
        const snapshot=await read(t,before.sessionGeneration);session=before.sessionGeneration;
        if(result.status==='synced'&&(snapshot.dirty||snapshot.pendingOperation))return runOnce();
        notify(onChange,snapshot);publish(result,t);schedule(result,t);return result;
      }).catch(error=>{if(error===STALE)return status('unavailable',{reason:'stopped'});throw error});
    }
    const t=token;
    const execute=async()=>{
      let result;
      try{result=await synchronize(t)}catch(error){
        if(error===STALE)return status('unavailable',{reason:'stopped'});
        if(error.code==='owner_changed')result=status('owner_changed',{code:error.code});
        else if(error.code==='offline')result=status('offline',{code:error.code});
        else if(error.code==='unauthenticated')result=status('expired',{code:error.code});
        else result=status('unavailable',{code:error.code??'local-error',...(error.reason?{reason:error.reason}:{})});
      }
      publish(result,t);schedule(result,t);return result;
    };
    const locks=environment.navigator?.locks;
    // Defer execution until the flight is registered, including synchronous RPC doubles.
    const work=Promise.resolve().then(()=>locks?.request?locks.request('queji-sync:'+key,execute):execute());
    const flight=work.finally(()=>{if(flights.get(key)===flight)flights.delete(key)});
    flights.set(key,flight);return flight;
  }
  function kick(){cancel();return runOnce()}
  const online=()=>{if(started)void kick()},visibility=()=>{cancel();if(started&&visible())void kick()};
  return {
    runOnce,kick,
    pause(){if(halted||paused)return;paused=true;token++;cancel();retries=0},
    async resumeMigrationLater({sessionGeneration,sourceHash}){
      const t=token;let snapshot;
      try{snapshot=await read(t,sessionGeneration)}catch(error){if(error===STALE)return status('unavailable',{reason:'stopped'});throw error}
      const journal=snapshot[MIGRATION_JOURNAL];
      if(!Number.isSafeInteger(sessionGeneration)||!journal||journal.userId!==store.userId||journal.status!=='source_changed'||journal.sourceHash!==sourceHash)return status('conflict',{reason:'source_changed'});
      migrationLater={token:t,sessionGeneration,sourceHash};return kick();
    },
    start(){
      if(!started){halted=false;started=true;token++;eventTarget.addEventListener?.('online',online);document?.addEventListener?.('visibilitychange',visibility)}
      if(paused){paused=false;token++}
      return kick();
    },
    stop(){
      if(halted)return Promise.resolve();
      halted=true;started=false;token++;migrationLater=null;cancel();eventTarget.removeEventListener?.('online',online);document?.removeEventListener?.('visibilitychange',visibility);
      // Never let an old stop increment a newer account/session generation.
      return session===null?Promise.resolve():store.fenceSession({sessionGeneration:session}).catch(()=>{});
    }
  };
}
