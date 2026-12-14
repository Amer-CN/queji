import {canonicalPayload,payloadFromBook} from './sync-merge.js';
const snapshot=state=>({...state,raw:JSON.stringify(state.book),legacyRaw:null,legacyChanges:[]});

export async function createAccountRepository({store,api,engine,createEngine,isCurrent=()=>true,onState=()=>{}}){
  let closed=false,lastStatus=null;const listeners=new Set(),statusListeners=new Set();
  const active=()=>{if(closed||isCurrent()!==true)throw new Error('账号账本已关闭或账号会话已更改。')};
  const publish=state=>{if(!closed)for(const listener of listeners)listener(snapshot(state))};
  const publishStatus=value=>{if(closed)return;lastStatus=value;try{onState(value)}catch{}for(const listener of statusListeners)listener(value)};
  if(!engine){
    const factory=createEngine||(await import('./sync-engine.js')).createSyncEngine;
    active();
    engine=factory({store,api,isCurrent:()=>!closed&&isCurrent()===true,onState:publishStatus,onChange:publish});
  }
  return {
    mode:'account',store,engine,
    async load(){active();return snapshot(await store.load())},
    async refresh(){active();return snapshot(await store.load())},
    async commit(base,book){
      active();const saved=await store.commitLocal({book,expectedGeneration:base.localGeneration,sessionGeneration:base.sessionGeneration});
      active();publish(saved);engine.kick();return snapshot(saved);
    },
    async replace(){throw new Error('账号账本恢复需要在线预览并确认，请打开账号备份。')},
    async restore(preview){
      active();const current=await store.load();
      if(current.localGeneration!==preview.baseLocalGeneration||current.sessionGeneration!==preview.baseSessionGeneration||current.pendingOperation||current.conflicts||current.serverRevision!==preview.localRevision||current.epoch!==preview.localEpoch)throw new Error('本机账本或会话已更改，请重新在线预览。');
      const remote=await api.getBook();active();
      if((remote?.revision??null)!==preview.baseRevision||(remote?.epoch??null)!==preview.baseEpoch)throw new Error('云端账本已更改，请重新在线预览。');
      const latest=await store.load();
      if(latest.localGeneration!==preview.baseLocalGeneration||latest.sessionGeneration!==preview.baseSessionGeneration||latest.pendingOperation||latest.conflicts)throw new Error('本机账本已更改，请重新在线预览。');
      await store.prepareRestore({expectedGeneration:latest.localGeneration,sessionGeneration:latest.sessionGeneration,expectedRevision:preview.baseRevision,expectedEpoch:preview.baseEpoch,payload:payloadFromBook(preview.book),remotePayload:remote?.payload??null});
      active();await engine.kick();return snapshot(await store.load());
    },
    async resolveRestoreRace(args){
      active();const current=await store.load(),c=current.conflicts;
      if(!c||c.kind!=='restore_race'||current.localGeneration!==args.expectedGeneration||current.sessionGeneration!==args.sessionGeneration||current.serverRevision!==args.expectedRevision||current.epoch!==args.expectedEpoch||current.pendingOperation)throw new Error('本机账本或会话已更改，请重新核对恢复竞争来源。');
      if(c.remoteRevision!==args.remoteRevision||c.remoteEpoch!==args.remoteEpoch)throw new Error('恢复来源已更改，请重新核对。');
      if(!['local','remote'].includes(args.choice))throw new Error('必须明确选择整本来源。');
      const remote=await api.getBook();active();
      if(!remote||remote.revision!==c.remoteRevision||remote.epoch!==c.remoteEpoch||canonicalPayload(remote.payload)!==canonicalPayload(c.remote))throw new Error('云端账本已更改，请重新核对。');
      const latest=await store.load();active();
      if(latest.localGeneration!==args.expectedGeneration||latest.sessionGeneration!==args.sessionGeneration||latest.serverRevision!==args.expectedRevision||latest.epoch!==args.expectedEpoch||canonicalPayload(latest.conflicts)!==canonicalPayload(c)||latest.pendingOperation)throw new Error('本机账本或会话在核对期间已更改，请重新核对。');
      const saved=await store.resolveRestoreRace({...args,reviewSources:canonicalPayload(c)});active();publish(saved);if(args.choice==='local')await engine.kick();return snapshot(await store.load());
    },
    async resolveConflicts(args){
      active();const current=await store.load(),c=current.conflicts;
      if(!c||current.localGeneration!==args.expectedGeneration||current.sessionGeneration!==args.sessionGeneration||current.serverRevision!==args.expectedRevision||current.epoch!==args.expectedEpoch||current.pendingOperation)throw new Error('本机账本或会话已更改，请重新核对。');
      if(c.remoteRevision!==args.remoteRevision||c.remoteEpoch!==args.remoteEpoch||!c.remote)throw new Error('冲突来源已更改，请重新核对。');
      const remote=await api.getBook();active();
      if(!remote||remote.revision!==c.remoteRevision||remote.epoch!==c.remoteEpoch||canonicalPayload(remote.payload)!==canonicalPayload(c.remote))throw new Error('云端账本已更改，请重新核对。');
      const saved=await store.resolveConflicts({...args,expectedRevision:c.remoteRevision,expectedEpoch:c.remoteEpoch});active();publish(saved);await engine.kick();return snapshot(await store.load());
    },
    async adoptRemoteAfterReview(args){
      active();const current=await store.load(),c=current.conflicts;
      if(!c||!['epoch','baseline_unknown','restore'].includes(c.kind)||args.choices?.['whole:book']!=='remote'||current.localGeneration!==args.expectedGeneration||current.sessionGeneration!==args.sessionGeneration||current.serverRevision!==args.expectedRevision||current.epoch!==args.expectedEpoch||current.pendingOperation)throw new Error('请重新核对并明确确认采用云端完整账本。');
      if(c.remoteRevision!==args.remoteRevision||c.remoteEpoch!==args.remoteEpoch||!c.remote)throw new Error('云端代次来源已更改，请重新核对。');
      const remote=await api.getBook();active();
      if(!remote||remote.revision!==c.remoteRevision||remote.epoch!==c.remoteEpoch||canonicalPayload(remote.payload)!==canonicalPayload(c.remote))throw new Error('云端账本已更改，请重新核对。');
      const saved=await store.adoptRemoteAfterReview({...args,expectedRevision:c.remoteRevision,expectedEpoch:c.remoteEpoch});active();publish(saved);return snapshot(saved);
    },
    async resolveMigrationConflict(args){
      active();const current=await store.load();active();const c=current.conflicts,marker=current.deviceMigration;
      if(!c||!marker||marker.status!=='conflict'||!['device_migration','epoch'].includes(c.kind)||current.localGeneration!==args.expectedGeneration||current.sessionGeneration!==args.sessionGeneration||current.serverRevision!==args.expectedRevision||current.epoch!==args.expectedEpoch||current.pendingOperation||c.operationId!==args.operationId||c.sourceHash!==args.sourceHash)throw new Error('迁移冲突来源或账号会话已更改，请重新核对。');
      if(!['account','cloud'].includes(args.choice))throw new Error('必须明确选择继续使用账号当前数据或采用云端完整账本。');
      if(args.choice==='account'&&(c.reason!=='account_changed_before_send'||c.remote!==null))throw new Error('此冲突不能选择账号当前数据。');
      if(args.choice==='cloud'&&(!c.remote||c.remoteRevision!==args.remoteRevision||c.remoteEpoch!==args.remoteEpoch))throw new Error('缺少可核对的云端完整账本。');
      if(args.choice==='cloud'){
        const remote=await api.getBook();active();
        if(!remote||remote.revision!==c.remoteRevision||remote.epoch!==c.remoteEpoch||canonicalPayload(remote.payload)!==canonicalPayload(c.remote))throw new Error('云端账本已更改，请重新核对。');
      }
      const latest=await store.load();active();
      if(latest.localGeneration!==args.expectedGeneration||latest.sessionGeneration!==args.sessionGeneration||latest.serverRevision!==args.expectedRevision||latest.epoch!==args.expectedEpoch||latest.pendingOperation||canonicalPayload(latest.conflicts??null)!==canonicalPayload(c))throw new Error('迁移冲突期间账号账本已更改，请重新核对。');
      const saved=await store.resolveMigrationConflict({...args,expectedConflicts:canonicalPayload(c),isCurrent:()=>!closed&&isCurrent()===true});active();
      if(saved?.status!=='kept_account'&&saved?.status!=='kept_cloud')throw new Error('迁移冲突已更改，请重新核对。');
      publish(saved.account);
      if(args.choice==='account'){await engine.kick();active();const latest=await store.load();active();return snapshot(latest)}
      return snapshot(saved.account);
    },
    subscribe(fn){active();listeners.add(fn);return()=>listeners.delete(fn)},
    subscribeStatus(fn){active();statusListeners.add(fn);if(lastStatus!==null)fn(lastStatus);return()=>statusListeners.delete(fn)},
    publish,
    async dispose(){if(closed)return;closed=true;listeners.clear();await engine.stop();store.close()}
  };
}
