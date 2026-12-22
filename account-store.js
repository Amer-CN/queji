import {emptyBook,validateBook} from './table-book.js';
import {canonicalPayload,payloadFromBook,mergePayloads,resolvePayloadConflicts} from './sync-merge.js';
import {assertCloudPayloadSize} from './cloud-payload.js';
import {matchesDeviceLedgerFingerprint} from './device-ledger-migration.js';

const DB_NAME='queji-account-ledgers-v1',TABLE='accounts',ARCHIVES='restore_archives',MIGRATIONS='device_migrations';
export class RestoreArchiveError extends Error{constructor(message='无法保存恢复前安全副本，本次恢复未执行。请关闭确认，导出或删除本机空间后重新预览。'){super(message);this.name='RestoreArchiveError'}}
const clone=value=>structuredClone(value);
const fail=message=>{throw new Error(message)};
const version=value=>typeof value==='string'&&/^(0|[1-9][0-9]*)$/.test(value)&&BigInt(value)<=9223372036854775807n;
const equal=(a,b)=>canonicalPayload(a)===canonicalPayload(b);
const initial=()=>({book:emptyBook(),localGeneration:0,baselinePayload:null,serverRevision:null,epoch:null,pendingOperation:null,conflicts:null,sessionGeneration:0,remoteKnown:false,dirty:false,deviceMigration:null});

async function digest(text){
  const bytes=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
}

export async function openAccountStore({indexedDB=globalThis.indexedDB,projectRef,userId}){
  if(!indexedDB?.open)fail('浏览器不支持账号本机存储。');
  if(typeof projectRef!=='string'||!projectRef||typeof userId!=='string'||!userId)fail('账号存储身份无效。');
  const key=JSON.stringify([projectRef,userId]);
  const db=await new Promise((resolve,reject)=>{
    let settled=false;const rejectArchive=()=>{if(settled)return;settled=true;reject(new RestoreArchiveError())};
    let request;try{request=indexedDB.open(DB_NAME,3)}catch{rejectArchive();return}
    request.onupgradeneeded=()=>{try{if(!request.result.objectStoreNames.contains(TABLE))request.result.createObjectStore(TABLE);if(!request.result.objectStoreNames.contains(ARCHIVES))request.result.createObjectStore(ARCHIVES);if(!request.result.objectStoreNames.contains(MIGRATIONS))request.result.createObjectStore(MIGRATIONS)}catch{rejectArchive();request.transaction?.abort()}};
    request.onsuccess=()=>{if(settled){request.result.close();return}settled=true;resolve(request.result)};
    request.onerror=rejectArchive;
    request.onblocked=rejectArchive;
  });
  let closed=false;
  db.onversionchange=()=>{closed=true;db.close()};

  function transaction(mode,change){
    if(closed)return Promise.reject(new Error('账号存储已关闭。'));
    return new Promise((resolve,reject)=>{
      let tx,value,error;
      try{
        tx=db.transaction(TABLE,mode);
        const table=tx.objectStore(TABLE),read=table.get(key);
        tx.oncomplete=()=>resolve(clone(value));
        tx.onabort=()=>reject(error||new Error('本机事务已中断，账本与同步状态未保存。'));
        tx.onerror=()=>{error??=new Error('账号本机事务失败，未保存。')};
        read.onerror=()=>{error=new Error('无法读取账号本机账本。')};
        read.onsuccess=()=>{
          try{
            const current=read.result===undefined?initial():read.result;
            value=change(current);
            if(value&&typeof value.then==='function')fail('账号存储事务不允许等待网络或异步操作。');
            if(mode==='readwrite')table.put(current,key);
          }catch(cause){error=cause;tx.abort()}
        };
      }catch(cause){reject(cause)}
    });
  }

  function migrationTransaction(mode,change){
    if(closed)return Promise.reject(new Error('账号存储已关闭。'));
    return new Promise((resolve,reject)=>{
      let tx,value,error,current,journal,accountReady=false,journalReady=false,ran=false;
      try{
        tx=db.transaction([TABLE,MIGRATIONS],mode);
        const accounts=tx.objectStore(TABLE),migrations=tx.objectStore(MIGRATIONS),accountRead=accounts.get(key),journalRead=migrations.get(projectRef);
        tx.oncomplete=()=>resolve(clone(value));tx.onabort=()=>reject(error||new Error('本机迁移事务已中断，账本与迁移状态未保存。'));tx.onerror=()=>{error=new Error('账号迁移事务失败，未保存。')};
        const apply=()=>{
          if(!accountReady||!journalReady||ran)return;ran=true;
          try{
            const outcome=change(current,journal,accounts,migrations)||{};
            if(outcome&&typeof outcome.then==='function')fail('账号存储事务不允许等待网络或异步操作。');
            value=outcome.result;
            if(mode==='readwrite'){
              if(outcome.accountChanged)accounts.put(current,key);
              if(outcome.journalChanged){if(outcome.journal===null)migrations.delete(projectRef);else migrations.put(outcome.journal,projectRef)}
            }
          }catch(cause){error=cause;tx.abort()}
        };
        accountRead.onerror=()=>{error=new Error('无法读取账号本机账本。');tx.abort()};
        journalRead.onerror=()=>{error=new Error('无法读取迁移记录。');tx.abort()};
        accountRead.onsuccess=()=>{current=accountRead.result===undefined?initial():accountRead.result;accountReady=true;apply()};
        journalRead.onsuccess=()=>{journal=journalRead.result??null;journalReady=true;apply()};
      }catch(cause){reject(cause)}
    });
  }

  function restoreTransaction(change){
    if(closed)return Promise.reject(new RestoreArchiveError());
    return new Promise((resolve,reject)=>{
      let tx,value,error;
      try{
        tx=db.transaction([TABLE,ARCHIVES],'readwrite');const table=tx.objectStore(TABLE),archives=tx.objectStore(ARCHIVES),read=table.get(key);
        tx.oncomplete=()=>resolve(clone(value));tx.onabort=()=>reject(error instanceof RestoreArchiveError?error:new RestoreArchiveError());tx.onerror=()=>{error=new RestoreArchiveError()};
        read.onerror=()=>{error=new RestoreArchiveError();tx.abort()};read.onsuccess=()=>{
          try{value=change(read.result===undefined?initial():read.result,archives,table);if(value&&typeof value.then==='function')fail('账号存储事务不允许等待网络或异步操作。')}
          catch(cause){error=cause;tx.abort()}
        };
      }catch(cause){reject(cause instanceof RestoreArchiveError?cause:new RestoreArchiveError())}
    });
  }
  function guard(current,{expectedGeneration,sessionGeneration},checkLocal=true){
    if(!Number.isSafeInteger(sessionGeneration)||sessionGeneration!==current.sessionGeneration)fail('登录会话已更改，请重新读取账号账本。');
    if(checkLocal&&expectedGeneration!==current.localGeneration)fail('账本已在其他页面更改，请重新读取。');
  }
  function remoteVersion(serverRevision,epoch){
    if(!version(serverRevision)||!version(epoch))fail('云端修订版本无效。');
  }

  const emptyPayload=()=>payloadFromBook(emptyBook());
  const cleanAbsent=current=>current.remoteKnown===true&&current.serverRevision===null&&current.epoch===null&&equal(current.baselinePayload,emptyPayload())&&!current.dirty&&!current.pendingOperation&&!current.conflicts&&!current.deviceMigration&&equal(payloadFromBook(current.book),emptyPayload());
  const validSource=(sourceHash,sourceVersion)=>/^[0-9a-f]{64}$/.test(sourceHash||'')&&['v1','v2'].includes(sourceVersion);
  const isMigrationOperation=operation=>operation?.kind==='commit'&&operation.migration===true;

  function resetPrepared(current,journal){
    const generation=current.localGeneration+1,baseline=emptyPayload();
    current.book=validateBook({...baseline,revision:generation,legacyBase:null});current.localGeneration=generation;current.baselinePayload=baseline;current.serverRevision=null;current.epoch=null;current.pendingOperation=null;current.conflicts=null;current.remoteKnown=true;current.dirty=false;current.deviceMigration=null;
    journal.status='source_changed';journal.operationId=null;
  }

  const api={
    projectRef,userId,
    load:()=>transaction('readonly',current=>current),
    loadMigrationContext:()=>migrationTransaction('readonly',(current,journal)=>({result:{account:current,deviceMigration:journal}})),
     claimDeviceMigration:args=>migrationTransaction('readwrite',(current,journal)=>{
      if(typeof args.isCurrent!=='function'||args.isCurrent()!==true)return {result:'stale'};
      if(args.userId!==userId||!validSource(args.sourceHash,args.sourceVersion))return {result:'stale'};
      if(!Number.isSafeInteger(args.sessionGeneration)||args.sessionGeneration!==current.sessionGeneration||args.expectedGeneration!==current.localGeneration)return {result:'stale'};
      if(journal){
        if(journal.userId!==userId)return {result:'other_owner'};
        if(journal.sourceHash!==args.sourceHash||journal.sourceVersion!==args.sourceVersion){
          if(journal.status==='claimed'&&current.deviceMigration==null){journal.status='source_changed';return {result:'source_changed',journalChanged:true,journal}}
          return {result:'source_changed'};
        }
        if(journal.status==='claimed')return {result:'resume'};
        if(['prepared','sent','conflict','complete','kept_account','kept_cloud','source_changed'].includes(journal.status))return {result:journal.status};
        return {result:'stale'};
      }
      if(current.deviceMigration!=null)return {result:'stale'};
      const claimed={version:1,userId,sourceHash:args.sourceHash,sourceVersion:args.sourceVersion,status:'claimed',operationId:null};
       return {result:'claimed',journalChanged:true,journal:claimed};
     }),
     markMigrationSourceChanged:args=>migrationTransaction('readwrite',(current,journal)=>{
       if(typeof args.isCurrent!=='function'||args.isCurrent()!==true)return {result:'stale'};
       if(args.userId!==undefined&&args.userId!==userId)return {result:'stale'};
       if(!Number.isSafeInteger(args.sessionGeneration)||args.sessionGeneration!==current.sessionGeneration||args.expectedGeneration!==current.localGeneration)return {result:'stale'};
       if(current.deviceMigration||!journal||journal.userId!==userId||journal.sourceHash!==args.sourceHash||journal.sourceVersion!==args.sourceVersion||journal.status!=='claimed')return {result:'stale'};
       journal.status='source_changed';journal.operationId=null;
       return {result:'source_changed',journalChanged:true,journal};
     }),
     keepDeviceMigration:args=>migrationTransaction('readwrite',(current,journal)=>{
      if(typeof args.isCurrent!=='function'||args.isCurrent()!==true)return {result:'rejected'};
      if(args.userId!==undefined&&args.userId!==userId)return {result:'rejected'};
      if(!Number.isSafeInteger(args.sessionGeneration)||args.sessionGeneration!==current.sessionGeneration||args.expectedGeneration!==current.localGeneration)return {result:'rejected'};
      if(current.deviceMigration!=null||!journal||journal.userId!==userId||journal.sourceHash!==args.sourceHash||!['claimed','source_changed'].includes(journal.status)||journal.status!==args.expectedJournalStatus)return {result:'rejected'};
      journal.status='kept_account';journal.operationId=null;
      return {result:'kept_account',journalChanged:true,journal};
    }),
    seedDeviceMigration:async args=>{
      if(!validSource(args.sourceHash,args.sourceVersion))fail('账号迁移来源无效。');
      assertCloudPayloadSize(args.payload);
      const normalized=payloadFromBook(args.payload),canonical=canonicalPayload(normalized);
      assertCloudPayloadSize(normalized);
      const payloadHash=await digest(canonical),operationId=globalThis.crypto.randomUUID();
      return migrationTransaction('readwrite',(current,journal)=>{
        if(typeof args.isCurrent==='function'&&args.isCurrent()!==true)return {result:{status:'stale'}};
        guard(current,args);
        if(!matchesDeviceLedgerFingerprint({fingerprint:args.fingerprint,storage:args.storage}))fail('本机账本来源已更改，请重新检查后再迁移。');
        if(!cleanAbsent(current)||!journal||journal.userId!==userId||journal.status!=='claimed'||journal.sourceHash!==args.sourceHash||journal.sourceVersion!==args.sourceVersion)fail('账号迁移状态已更改，请重新检查。');
        const generation=current.localGeneration+1,payload=normalized;
        const operation={operationId,kind:'commit',payload,canonicalPayload:canonical,payloadHash,baseRevision:null,baseEpoch:null,localGeneration:generation,sent:false,migration:true,sourceHash:args.sourceHash,sourceVersion:args.sourceVersion};
        current.book=validateBook({...payload,revision:generation,legacyBase:null});current.localGeneration=generation;current.baselinePayload=emptyPayload();current.remoteKnown=true;current.serverRevision=null;current.epoch=null;current.pendingOperation=clone(operation);current.conflicts=null;current.dirty=!equal(payload,current.baselinePayload);current.deviceMigration={status:'prepared',sourceHash:args.sourceHash,sourceVersion:args.sourceVersion,seedGeneration:generation,operationId};
        journal.status='prepared';journal.operationId=operationId;
        return {result:current,accountChanged:true,journalChanged:true,journal};
      });
    },
    cancelDeviceMigration:args=>migrationTransaction('readwrite',(current,journal)=>{
      if(typeof args.isCurrent!=='function'||args.isCurrent()!==true)return {result:{status:'stale'}};
      if(args.sessionGeneration!==current.sessionGeneration||!Number.isSafeInteger(args.expectedGeneration)||args.expectedGeneration!==current.localGeneration)return {result:{status:'stale'}};
      const marker=current.deviceMigration,op=current.pendingOperation;
      if(marker?.operationId!==args.operationId||marker?.sourceHash!==args.sourceHash||!isMigrationOperation(op)||op.operationId!==args.operationId||op.sourceVersion!==marker.sourceVersion||!journal||journal.userId!==userId||journal.operationId!==args.operationId||journal.sourceHash!==args.sourceHash)return {result:{status:'stale'}};
      if(marker.status==='sent'||journal.status==='sent')return {result:{status:'already_sent'}};
      if(marker.status!=='prepared'||journal.status!=='prepared'||op.sent!==false)return {result:{status:'stale'}};
      if(current.localGeneration!==marker.seedGeneration||current.conflicts||!equal(payloadFromBook(current.book),op.payload)||!equal(current.baselinePayload,emptyPayload())||current.serverRevision!==null||current.epoch!==null)return {result:{status:'conflict'}};
      resetPrepared(current,journal);return {result:{status:'cancelled'},accountChanged:true,journalChanged:true,journal};
    }),
    authorizeMigrationSend:async args=>{
      const before=await api.load(),beforeOp=before.pendingOperation;
      if(!isMigrationOperation(beforeOp))return {status:'stale'};
      let canonical,payloadHash;
      try{canonical=canonicalPayload(payloadFromBook(beforeOp.payload));payloadHash=await digest(canonical)}catch{return {status:'stale'}}
      if(canonical!==beforeOp.canonicalPayload||payloadHash!==beforeOp.payloadHash)return {status:'stale'};
      return migrationTransaction('readwrite',(current,journal)=>{
      if(typeof args.isCurrent!=='function'||args.isCurrent()!==true||args.sessionGeneration!==current.sessionGeneration)return {result:{status:'stale'}};
      const marker=current.deviceMigration,op=current.pendingOperation;
      if(!marker||marker.operationId!==args.operationId||marker.sourceHash!==args.sourceHash||marker.sourceVersion!==args.sourceVersion||!isMigrationOperation(op)||!equal(op,beforeOp)||op.operationId!==args.operationId||op.sourceHash!==args.sourceHash||op.sourceVersion!==args.sourceVersion||!journal||journal.userId!==userId||journal.sourceHash!==args.sourceHash||journal.sourceVersion!==args.sourceVersion||journal.operationId!==args.operationId||journal.status!==marker.status)return {result:{status:'stale'}};
      if(marker.status==='sent')return {result:op.sent===true?{status:'retry',operation:op}:{status:'stale'}};
      if(marker.status!=='prepared'||op.sent!==false)return {result:{status:'stale'}};
      if(current.localGeneration!==marker.seedGeneration||!equal(payloadFromBook(current.book),op.payload)||current.conflicts!==null||!equal(current.baselinePayload,emptyPayload())||current.serverRevision!==null||current.epoch!==null||current.remoteKnown!==true){
        const conflicts={kind:'device_migration',reason:'account_changed_before_send',base:current.baselinePayload,local:payloadFromBook(current.book),remote:null,migrationSource:op.payload,priorAccountConflicts:current.conflicts,sourceHash:marker.sourceHash,sourceVersion:marker.sourceVersion,operationId:op.operationId};
        current.pendingOperation=null;current.conflicts=conflicts;marker.status='conflict';journal.status='conflict';
        return {result:{status:'conflict',conflicts},accountChanged:true,journalChanged:true,journal};
      }
      if(!matchesDeviceLedgerFingerprint({fingerprint:args.fingerprint,storage:args.storage})){
        resetPrepared(current,journal);return {result:{status:'cancelled',reason:'source_changed'},accountChanged:true,journalChanged:true,journal};
      }
      current.pendingOperation=clone({...op,sent:true});marker.status='sent';journal.status='sent';
      return {result:{status:'send',operation:current.pendingOperation},accountChanged:true,journalChanged:true,journal};
      });
    },
    commitLocal:async args=>{
      const normalized=validateBook(args.book);
      return transaction('readwrite',current=>{
        guard(current,args);
        if(current.deviceMigration?.status==='prepared')fail('首次同步正在处理，请稍后重试保存。');
        if(current.conflicts)fail('账本有分歧需要先核对，暂不能保存新改动。');
        const revision=current.localGeneration+1;
        current.book=validateBook({...normalized,revision,legacyBase:null});
        current.localGeneration=revision;
        current.dirty=current.baselinePayload===null||!equal(payloadFromBook(current.book),current.baselinePayload);
        // An uncertain sent operation must survive even if user edits back to base.
        return current;
      });
    },
    prepareOperation:async args=>{
      const before=await api.load();
      guard(before,args);
      if(before.deviceMigration?.status==='prepared')fail('首次同步正在处理，请稍后重试。');
      if(before.pendingOperation)return before.pendingOperation;
      if(before.conflicts)fail('改动需要核对，暂不能上传。');
      if(!before.remoteKnown)fail('尚未确认云端账本，不能上传。');
      if(!before.dirty)return null;
      const payload=payloadFromBook(before.book);assertCloudPayloadSize(payload);const canonical=canonicalPayload(payload),payloadHash=await digest(canonical);
      const operation={operationId:globalThis.crypto.randomUUID(),kind:'commit',payload,canonicalPayload:canonical,payloadHash,baseRevision:before.serverRevision,baseEpoch:before.epoch,localGeneration:before.localGeneration,sent:true};
      return transaction('readwrite',current=>{
        guard(current,args);
        if(current.pendingOperation)return current.pendingOperation;
        if(current.conflicts)fail('改动需要核对，暂不能上传。');
        if(current.serverRevision!==before.serverRevision||current.epoch!==before.epoch)fail('云端基线已更改，请重新同步。');
        current.pendingOperation=clone(operation);return current.pendingOperation;
      });
    },
    acknowledge:async args=>{
      remoteVersion(args.serverRevision,args.epoch);
      const serverPayload=payloadFromBook(args.serverPayload);
      const before=await api.load(),beforeOperation=before.pendingOperation;
      let checkedHash=null;
      if(isMigrationOperation(beforeOperation)){
        const canonical=canonicalPayload(payloadFromBook(beforeOperation.payload));checkedHash=await digest(canonical);
        if(canonical!==beforeOperation.canonicalPayload||checkedHash!==beforeOperation.payloadHash)fail('迁移回执内容摘要与发送内容不符。');
      }
      return migrationTransaction('readwrite',(current,journal)=>{
        guard(current,args,false);
        const op=current.pendingOperation;
        if(!op||op.kind!=='commit'||op.operationId!==args.operationId)fail('同步回执不属于当前操作。');
        if(!equal(op.payload,serverPayload))fail('同步回执内容与发送内容不符。');
        if(isMigrationOperation(op)){
          const marker=current.deviceMigration;
          if(op.sent!==true||!equal(op,beforeOperation)||checkedHash!==op.payloadHash||!marker||marker.status!=='sent'||marker.operationId!==op.operationId||marker.sourceHash!==op.sourceHash||marker.sourceVersion!==op.sourceVersion||!journal||journal.status!=='sent'||journal.operationId!==op.operationId||journal.userId!==userId||journal.sourceHash!==op.sourceHash||journal.sourceVersion!==op.sourceVersion)fail('迁移回执状态不匹配。');
          if(op.baseRevision===null?(args.serverRevision!=='1'||args.epoch!=='0'):op.baseEpoch!==args.epoch)fail('迁移回执版本或代次无效。');
          current.baselinePayload=serverPayload;current.serverRevision=args.serverRevision;current.epoch=args.epoch;current.remoteKnown=true;current.pendingOperation=null;current.dirty=!equal(payloadFromBook(current.book),serverPayload);
          marker.status='complete';marker.operationId=op.operationId;journal.status='complete';
          return {result:current,accountChanged:true,journalChanged:true,journal};
        }
        if(op.baseRevision!==null&&BigInt(args.serverRevision)<=BigInt(op.baseRevision))fail('同步回执版本未推进。');
        if(op.baseEpoch!==null&&args.epoch!==op.baseEpoch)fail('同步回执账本代次不符，请核对。');
        current.baselinePayload=serverPayload;
        current.serverRevision=args.serverRevision;current.epoch=args.epoch;current.remoteKnown=true;
        current.pendingOperation=null;
        current.dirty=!equal(payloadFromBook(current.book),serverPayload);
        return {result:current,accountChanged:true};
      });
    },
    acceptRemote:async args=>{
      remoteVersion(args.serverRevision,args.epoch);
      const serverPayload=payloadFromBook(args.serverPayload);
      return transaction('readwrite',current=>{
        guard(current,args);
        if(current.dirty||current.pendingOperation||current.conflicts)fail('本机有未同步改动，请先核对。');
        if(current.serverRevision!==null&&BigInt(args.serverRevision)<BigInt(current.serverRevision))fail('云端版本回退，请重新同步。');
        const generation=current.localGeneration+1;
        current.book=validateBook({...serverPayload,revision:generation,legacyBase:null});
        current.localGeneration=generation;
        current.baselinePayload=serverPayload;current.serverRevision=args.serverRevision;current.epoch=args.epoch;
        current.remoteKnown=true;current.dirty=false;
        return current;
      });
    },
    markRemoteAbsent:args=>transaction('readwrite',current=>{
      if(typeof args.isCurrent==='function'&&args.isCurrent()!==true)fail('账号会话已更改，请重新读取账号账本。');
      guard(current,args);
      if(current.pendingOperation||current.conflicts||current.serverRevision!==null)fail('云端基线不能清空，请先核对。');
      const baseline=payloadFromBook(emptyBook());
      current.baselinePayload=baseline;current.remoteKnown=true;current.epoch=null;
      // A deliberate local save, including an empty book, is user intent.
      current.dirty=current.dirty||!equal(payloadFromBook(current.book),baseline);
      return current;
    }),
    persistConflicts:args=>transaction('readwrite',current=>{
      guard(current,args);
      if(current.pendingOperation)fail('尚有未确定的同步操作，请先重试回执。');
      if(!args.conflicts||typeof args.conflicts!=='object')fail('缺少需要核对的改动来源。');
      current.conflicts=clone(args.conflicts);
      return current;
    }),
    rebaseRemote:async args=>{
      remoteVersion(args.serverRevision,args.epoch);
      const serverPayload=payloadFromBook(args.serverPayload),mergedPayload=payloadFromBook(args.mergedPayload);
      return transaction('readwrite',current=>{
        guard(current,args);
        if(current.pendingOperation||current.conflicts)fail('尚有同步操作或分歧需要核对。');
        if(current.epoch!==null&&current.epoch!==args.epoch)fail('云端账本已恢复，请先核对本机副本。');
        if(current.serverRevision!==null&&BigInt(args.serverRevision)<BigInt(current.serverRevision))fail('云端版本回退，请重新同步。');
        const generation=current.localGeneration+1;
        current.book=validateBook({...mergedPayload,revision:generation,legacyBase:null});
        current.localGeneration=generation;
        current.baselinePayload=serverPayload;current.serverRevision=args.serverRevision;current.epoch=args.epoch;
        current.remoteKnown=true;current.dirty=!equal(mergedPayload,serverPayload);
        return current;
      });
    },
    rejectOperation:args=>migrationTransaction('readwrite',(current,journal)=>{
      guard(current,args);
      if(args.code!=='conflict'||args.definite!==true)fail('同步结果尚未确定，必须保留原操作后重试。');
      const operation=current.pendingOperation;
      if(!operation||operation.operationId!==args.operationId)fail('冲突回执不属于当前操作。');
      if(isMigrationOperation(operation)){
        const marker=current.deviceMigration;
        if(operation.sent!==true||!marker||marker.status!=='sent'||marker.operationId!==operation.operationId||!journal||journal.status!=='sent'||journal.operationId!==operation.operationId||journal.userId!==userId)fail('迁移冲突状态不匹配。');
        const remote=args.conflicts?.remote==null?null:payloadFromBook(args.conflicts.remote);
        const kind=args.reason==='epoch'||args.conflicts?.kind==='epoch'?'epoch':'device_migration';
        const sources={kind,reason:args.reason??args.conflicts?.kind??'cloud_conflict',base:current.baselinePayload,local:payloadFromBook(current.book),remote,remoteRevision:args.conflicts?.remoteRevision??args.revision??null,remoteEpoch:args.conflicts?.remoteEpoch??args.epoch??null,migrationSource:operation.payload,priorAccountConflicts:current.conflicts,sourceHash:operation.sourceHash,sourceVersion:operation.sourceVersion,operationId:operation.operationId};
        current.conflicts=sources;current.pendingOperation=null;marker.status='conflict';marker.operationId=operation.operationId;journal.status='conflict';
        return {result:current,accountChanged:true,journalChanged:true,journal};
      }
      if(operation.kind==='restore'){
        if(!args.conflicts||typeof args.conflicts!=='object')fail('恢复冲突必须保留已选择的来源。');
        current.conflicts=clone({...args.conflicts,requestedPayload:operation.payload});
      }
      current.pendingOperation=null;
      return {result:current,accountChanged:true};
    }),
    resolveMigrationConflict:args=>migrationTransaction('readwrite',(current,journal)=>{
      if(typeof args.isCurrent!=='function'||args.isCurrent()!==true||args.sessionGeneration!==current.sessionGeneration||args.expectedGeneration!==current.localGeneration)return {result:{status:'stale'}};
      const marker=current.deviceMigration,sources=current.conflicts;
      if(!marker||marker.status!=='conflict'||marker.operationId!==args.operationId||marker.sourceHash!==args.sourceHash||!journal||journal.userId!==userId||journal.status!=='conflict'||journal.operationId!==args.operationId||journal.sourceHash!==args.sourceHash||!sources||!['device_migration','epoch'].includes(sources.kind)||sources.operationId!==args.operationId||sources.sourceHash!==args.sourceHash)return {result:{status:'stale'}};
      let reviewed;try{reviewed=canonicalPayload(sources)}catch{return {result:{status:'stale'}}}
      if(reviewed!==args.expectedConflicts)return {result:{status:'stale'}};
      if(args.choice==='account'){
        if(sources.reason!=='account_changed_before_send'||sources.remote!==null)return {result:{status:'rejected'}};
        current.conflicts=clone(sources.priorAccountConflicts??null);current.deviceMigration=null;
        journal.status='kept_account';journal.operationId=null;
        return {result:{status:'kept_account',account:current},accountChanged:true,journalChanged:true,journal};
      }
      if(args.choice!=='cloud')return {result:{status:'rejected'}};
      if(sources.remote===null||!version(sources.remoteRevision)||!version(sources.remoteEpoch)||sources.remoteRevision!==args.remoteRevision||sources.remoteEpoch!==args.remoteEpoch)return {result:{status:'rejected'}};
      let selected;try{selected=payloadFromBook(args.remotePayload)}catch{return {result:{status:'rejected'}}}
      if(!equal(selected,sources.remote))return {result:{status:'rejected'}};
      const generation=current.localGeneration+1;
      current.book=validateBook({...selected,revision:generation,legacyBase:null});current.localGeneration=generation;
      current.baselinePayload=selected;current.serverRevision=args.remoteRevision;current.epoch=args.remoteEpoch;current.remoteKnown=true;current.dirty=false;current.pendingOperation=null;current.conflicts=null;
      current.deviceMigration={status:'kept_cloud',sourceHash:marker.sourceHash,sourceVersion:marker.sourceVersion,seedGeneration:marker.seedGeneration,operationId:args.operationId};
      journal.status='kept_cloud';journal.operationId=args.operationId;
      return {result:{status:'kept_cloud',account:current},accountChanged:true,journalChanged:true,journal};
    }),
    listRestoreArchives:()=>new Promise((resolve,reject)=>{
      if(closed)return reject(new Error('账号存储已关闭。'));
      const tx=db.transaction(ARCHIVES,'readonly'),store=tx.objectStore(ARCHIVES),items=[];let error;
      const cursor=store.openCursor();cursor.onerror=()=>{error=new Error('无法读取恢复安全副本。')};cursor.onsuccess=()=>{const c=cursor.result;if(!c)return;if(Array.isArray(c.key)&&c.key[0]===projectRef&&c.key[1]===userId)items.push({operationId:c.value.operationId,createdAt:c.value.createdAt,remoteRevision:c.value.remoteRevision,remoteEpoch:c.value.remoteEpoch});c.continue()};
      tx.oncomplete=()=>resolve(items);tx.onabort=()=>reject(error||new Error('无法读取恢复安全副本。'));
    }),
    getRestoreArchive:operationId=>new Promise((resolve,reject)=>{
      if(closed)return reject(new Error('账号存储已关闭。'));
      const tx=db.transaction(ARCHIVES,'readonly'),request=tx.objectStore(ARCHIVES).get([projectRef,userId,operationId]);let value,error;
      request.onsuccess=()=>{value=request.result;if(value===undefined)error=new Error('找不到该恢复安全副本。')};request.onerror=()=>{error=new Error('无法读取恢复安全副本。')};tx.oncomplete=()=>error?reject(error):resolve(clone(value));tx.onabort=()=>reject(error||new Error('无法读取恢复安全副本。'));
    }),
    deleteRestoreArchive:operationId=>new Promise((resolve,reject)=>{
      if(closed)return reject(new Error('账号存储已关闭。'));
      const tx=db.transaction(ARCHIVES,'readwrite');tx.objectStore(ARCHIVES).delete([projectRef,userId,operationId]);tx.oncomplete=()=>resolve();tx.onabort=()=>reject(new Error('无法删除所选恢复安全副本。'));
    }),
    prepareRestore:async args=>{
      const providedRemote=args.remotePayload==null?null:payloadFromBook(args.remotePayload),before=await api.load();
      const payload=payloadFromBook({...args.payload,...(before.book.version===3||providedRemote?.version===3?{version:3}:{})});
      guard(before,args);
      const check=current=>{
        if(current.pendingOperation){
          const op=current.pendingOperation;
          if(op.kind!=='restore'||op.baseRevision!==args.expectedRevision||op.baseEpoch!==args.expectedEpoch||!equal(op.payload,payload))fail('另有同步操作尚待确认，不能替换恢复内容。');
          return op;
        }
        if(!current.remoteKnown||current.serverRevision!==args.expectedRevision||current.epoch!==args.expectedEpoch||(current.serverRevision===null)!==(current.epoch===null))fail('云端基线版本已更改，请重新预览恢复。');
        if(current.conflicts)fail('账本有分歧需要核对，暂不能恢复。');
        return null;
      };
      const previous=check(before);if(previous){try{await api.getRestoreArchive(previous.operationId);return previous}catch{return Promise.reject(new RestoreArchiveError())}}
      const remotePayload=providedRemote??(before.serverRevision===null?null:before.baselinePayload);
      const canonical=canonicalPayload(payload),payloadHash=await digest(canonical);
      const operation={operationId:globalThis.crypto.randomUUID(),kind:'restore',payload,canonicalPayload:canonical,payloadHash,baseRevision:before.serverRevision,baseEpoch:before.epoch,localGeneration:before.localGeneration,baseLocalPayload:payloadFromBook(before.book),sent:true};
      const localPayload=payloadFromBook(before.book),archive={operationId:operation.operationId,createdAt:new Date().toISOString(),localPayload,remotePayload,requestedPayload:payload,remoteRevision:before.serverRevision,remoteEpoch:before.epoch};
      return restoreTransaction((current,archives,table)=>{
        guard(current,args);const existing=check(current);if(existing)fail('另有恢复操作尚待确认，请重新读取。');
        current.pendingOperation=clone(operation);try{table.put(current,key);archives.put(archive,[projectRef,userId,operation.operationId])}catch{throw new RestoreArchiveError()}return operation;
      });
    },
    acknowledgeRestore:async args=>{
      remoteVersion(args.serverRevision,args.epoch);
      const serverPayload=payloadFromBook(args.serverPayload);
      return transaction('readwrite',current=>{
        guard(current,args,false);const op=current.pendingOperation;
        if(!op||op.kind!=='restore'||op.operationId!==args.operationId)fail('恢复回执不属于当前操作。');
        if(!equal(op.payload,serverPayload))fail('恢复回执内容与发送内容不符。');
        if(op.baseRevision===null?args.serverRevision!=='1':BigInt(args.serverRevision)<=BigInt(op.baseRevision))fail('恢复回执版本未推进。');
        if(op.baseEpoch===null?args.epoch!=='1':BigInt(args.epoch)!==BigInt(op.baseEpoch)+1n)fail('恢复回执账本代次不符，请核对。');
        const raced=current.localGeneration!==op.localGeneration;
        const concurrentPayload=payloadFromBook(current.book);
        if(!raced){
          const generation=current.localGeneration+1;
          current.book=validateBook({...serverPayload,revision:generation,legacyBase:null});
          current.localGeneration=generation;
        }
        current.baselinePayload=serverPayload;current.serverRevision=args.serverRevision;current.epoch=args.epoch;
        current.remoteKnown=true;current.pendingOperation=null;
        current.dirty=raced||!equal(payloadFromBook(current.book),serverPayload);
        if(raced){current.conflicts={kind:'restore_race',base:op.baseLocalPayload?payloadFromBook(op.baseLocalPayload):null,local:concurrentPayload,remote:serverPayload,remoteRevision:args.serverRevision,remoteEpoch:args.epoch,requestedPayload:op.payload,operationId:op.operationId,...(op.baseLocalPayload?{}:{compatibility:'legacy-pending-restore-without-baseLocalPayload'})}}
        return current;
      });
    },
    resolveRestoreRace:async args=>{
      const before=await api.load(),review=canonicalPayload(before.conflicts);guard(before,args);
      const selected=before.conflicts?.[args.choice];let operation=null;
      if(args.choice==='local'&&selected){const payload=payloadFromBook(selected),canonical=canonicalPayload(payload);operation={operationId:globalThis.crypto.randomUUID(),kind:'commit',payload,canonicalPayload:canonical,payloadHash:await digest(canonical),baseRevision:before.serverRevision,baseEpoch:before.epoch,localGeneration:before.localGeneration+1,sent:true}}
      return transaction('readwrite',current=>{
      guard(current,args);const c=current.conflicts;
      if(canonicalPayload(c)!==review||(args.reviewSources&&canonicalPayload(c)!==args.reviewSources))fail('恢复竞争来源已更改，请重新核对。');
      if(current.pendingOperation||!c||c.kind!=='restore_race'||current.serverRevision!==args.expectedRevision||current.epoch!==args.expectedEpoch||c.remoteRevision!==args.remoteRevision||c.remoteEpoch!==args.remoteEpoch||current.serverRevision!==c.remoteRevision||current.epoch!==c.remoteEpoch||!equal(current.baselinePayload,c.remote))fail('恢复竞争基线、来源或版本已更改，请重新核对。');
      remoteVersion(c.remoteRevision,c.remoteEpoch);
      if(!equal(payloadFromBook(current.book),c.local))fail('本机并发改动已更改，请重新核对。');
      const selected=args.choice==='remote'?c.remote:args.choice==='local'?c.local:null;if(!selected)fail('必须明确选择采用本机或云端整本账本。');
      const generation=current.localGeneration+1;current.book=validateBook({...selected,revision:generation,legacyBase:null});current.localGeneration=generation;
      current.baselinePayload=payloadFromBook(c.remote);current.serverRevision=c.remoteRevision;current.epoch=c.remoteEpoch;current.remoteKnown=true;current.conflicts=null;current.dirty=args.choice==='local';current.pendingOperation=operation;
      return current;
      });
    },
    resolveConflicts:args=>transaction('readwrite',current=>{
      guard(current,args);const sources=current.conflicts;
      if(current.pendingOperation||!sources||sources.kind!=='merge')fail('账本代次或来源有变化，请核对后再决定恢复。');
      if(sources.remoteRevision!==args.expectedRevision||sources.remoteEpoch!==args.expectedEpoch)fail('核对的云端版本已更改。');
      if(!equal(payloadFromBook(current.book),sources.local))fail('本机改动已更改，请重新核对来源。');
      remoteVersion(sources.remoteRevision,sources.remoteEpoch);
      const merged=mergePayloads({base:sources.base,local:sources.local,remote:sources.remote});
      const selected=merged.conflicts.length?resolvePayloadConflicts({merge:merged,choices:args.choices}):merged.payload;
      const baseline=payloadFromBook(sources.remote),generation=current.localGeneration+1;
      current.book=validateBook({...selected,revision:generation,legacyBase:null});current.localGeneration=generation;
      current.baselinePayload=baseline;current.serverRevision=sources.remoteRevision;current.epoch=sources.remoteEpoch;
      current.remoteKnown=true;current.conflicts=null;current.dirty=!equal(selected,baseline);
      return current;
    }),
    adoptRemoteAfterReview:args=>transaction('readwrite',current=>{
      guard(current,args);const sources=current.conflicts;
      if(current.pendingOperation||!sources||sources.remote===null)fail('缺少已核对的云端来源。');
      if(sources.remoteRevision!==args.expectedRevision||sources.remoteEpoch!==args.expectedEpoch)fail('核对的云端版本已更改。');
      remoteVersion(sources.remoteRevision,sources.remoteEpoch);
      const payload=payloadFromBook(sources.remote),generation=current.localGeneration+1;
      current.book=validateBook({...payload,revision:generation,legacyBase:null});current.localGeneration=generation;
      current.baselinePayload=payload;current.serverRevision=sources.remoteRevision;current.epoch=sources.remoteEpoch;
      current.remoteKnown=true;current.conflicts=null;current.dirty=false;
      return current;
    }),
    removeLocal:args=>transaction('readwrite',current=>{
      guard(current,args,false);
      if(args.onlyIfClean!==true||current.dirty||current.pendingOperation||current.conflicts)fail('本机账本仍有改动或待确认操作，不能清除。');
      current.book=emptyBook();current.localGeneration++;
      current.baselinePayload=null;current.serverRevision=null;current.epoch=null;
      current.remoteKnown=false;current.dirty=false;current.conflicts=null;current.pendingOperation=null;
      // Keep an identity row so an old same-origin tab cannot come back with
      // generation zero after a clean cache reset.
      current.sessionGeneration++;
      return current;
    }),
    // A stopped older engine may fence only the generation it captured. Calling
    // without arguments retains the explicit account-switch API from Task 3.
    fenceSession:args=>transaction('readwrite',current=>{
      if(args&&(!Number.isSafeInteger(args.sessionGeneration)||args.sessionGeneration!==current.sessionGeneration))return current.sessionGeneration;
      current.sessionGeneration++;return current.sessionGeneration;
    }),
    close:()=>{closed=true;db.close()}
  };
  return api;
}
