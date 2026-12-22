import {validateBook} from './table-book.js';
import {canonicalPayload,mergePayloads,resolvePayloadConflicts,payloadFromBook} from './sync-merge.js';
import {createReviewDialog,accountBookSummary,summaryText,makeRestoreArchiveExporter} from './account-backup.js';
import {downloadJSON} from './table-backup.js';
import {localISO} from './ui.js';
const fail=message=>{throw new Error(message)};
const asBook=payload=>validateBook({...payload,revision:0,legacyBase:null});
const guards=s=>({expectedGeneration:s.localGeneration,sessionGeneration:s.sessionGeneration,expectedRevision:s.serverRevision,expectedEpoch:s.epoch,remoteRevision:s.conflicts.remoteRevision,remoteEpoch:s.conflicts.remoteEpoch});
export async function resolveConflictReview(snapshot,choices,repository){
 const c=snapshot.conflicts;if(!c)fail('没有待核对的分歧。');
 const current=await repository.load();
 if(current.localGeneration!==snapshot.localGeneration||current.sessionGeneration!==snapshot.sessionGeneration||current.serverRevision!==snapshot.serverRevision||current.epoch!==snapshot.epoch||canonicalPayload(current.conflicts??null)!==canonicalPayload(c)||canonicalPayload(current.pendingOperation??null)!==canonicalPayload(snapshot.pendingOperation??null))fail('账号账本已更改，请重新核对。');
   if(c.kind==='restore_race'){
   if(!['local','remote'].includes(choices?.['whole:book']))fail('请选择保留本机并发修改或采用刚恢复的云端备份。');
   return repository.resolveRestoreRace({...guards(snapshot),choice:choices['whole:book']});
   }
   const migration=c.kind==='device_migration'||(c.kind==='epoch'&&snapshot.deviceMigration?.status==='conflict');
   if(migration){
    const accountChoice=c.reason==='account_changed_before_send'&&c.remote===null;
    if(accountChoice){if(choices?.['whole:book']!=='local')fail('请选择继续使用账号当前数据。')}
    else if(choices?.['whole:book']!=='remote')fail('必须明确确认采用云端完整账本。');
    return repository.resolveMigrationConflict({...guards(snapshot),choice:accountChoice?'account':'cloud',operationId:c.operationId,sourceHash:c.sourceHash,expectedConflicts:canonicalPayload(c),...(accountChoice?{}:{remotePayload:payloadFromBook(c.remote),remoteRevision:c.remoteRevision,remoteEpoch:c.remoteEpoch})});
   }
   if(c.kind==='epoch'||c.kind==='baseline_unknown'||c.kind==='restore'){
  if(choices?.['whole:book']!=='remote')fail('云端账本代次或基线已更改，请明确确认采用云端完整账本。');
  const payload=payloadFromBook(c.remote);return repository.adoptRemoteAfterReview({...guards(snapshot),payload,choices:{'whole:book':'remote'}});
 }
 if(c.kind!=='merge')fail('分歧状态无法识别，请重新同步后核对。');
 const merge=mergePayloads({base:c.base,local:c.local,remote:c.remote}),payload=resolvePayloadConflicts({merge,choices});
 return repository.resolveConflicts({...guards(snapshot),choices:{...choices},payload});
}
function description(kind,row,payload){
 if(row===null||row===undefined)return '此项已删除';
 if(kind==='noPlayDays')return row.date+' · 这天没打'+(row.reason?' · '+row.reason:'');
 if(kind==='reminders')return row.enabled?'记账提醒已开启 · 从 '+row.since+' 开始':'记账提醒已关闭';
  if(kind==='people')return `牌友「${row.name}」`;
 const names=new Map((payload.people||[]).map(p=>[p.id,p.name]));
 if(kind==='presets')return `常用桌「${row.name}」 · ${(row.people||[]).map(id=>names.get(id)||'未命名牌友').join('、')||'未选牌友'}`;
 if(kind==='records'){const players=[...Object.values(row.seats||{}),...(row.unseated||[])].filter(Boolean).map(id=>names.get(id)||'未命名牌友');return `${row.date} · ${row.net===null?'待结算':`净额 ${(row.net/100).toFixed(2)} 元`}${players.length?' · '+players.join('、'):''}${row.note?' · '+row.note:''}`}
 return summaryText(accountBookSummary(asBook(row)));
}
export function openSyncConflict({snapshot,repository,trigger,onUpdated=()=>{},onMessage=()=>{}}){
 // Capture review sources, never a live mutable engine object.
 snapshot=structuredClone(snapshot);const c=snapshot.conflicts;if(!c)fail('没有待核对的分歧。');
 const ui=createReviewDialog('核对同步分歧',trigger),{content,dlg}=ui,merge=c.kind==='merge'?mergePayloads({base:c.base,local:c.local,remote:c.remote}):null;
  const migration=c.kind==='device_migration'||(c.kind==='epoch'&&snapshot.deviceMigration?.status==='conflict'),accountRace=migration&&c.reason==='account_changed_before_send'&&c.remote===null,special=migration||c.kind==='epoch'||c.kind==='baseline_unknown'||c.kind==='restore',race=c.kind==='restore_race',structural=merge?.conflicts.some(row=>row.kind==='structure');
  content.innerHTML=`<p class="account-warning">${accountRace?'账号账本在迁移发送前发生了变化。请导出当前账号账本和原设备来源；你可以明确继续使用账号当前数据，稍后会保留本次分歧。':migration?'首次迁移与云端完整账本发生竞争。本机账号账本、原设备来源和云端账本都会保留；请导出各份来源，再明确采用云端完整账本。':race?'恢复请求已在云端应用，但应用期间本机账本有并发修改。请核对恢复前基线、本机完整账本和已应用的云端备份，并导出需要保留的来源；不会自动上传。':c.kind==='restore'?'本次确认的备份与云端版本竞争失败，备份仍未应用。请导出本机、云端和本次请求的备份，再明确选择采用当前云端账本。':special?'云端完整账本已恢复或本机缺少可信基线。本机改动不会自动上传。请先导出保留副本，再明确选择采用云端。':structural?'关联资料存在结构分歧，须选择一份完整账本。另一侧的独立改动不会自动带入，需要导出后人工重做。':'两端对同一资料有不同改动。请逐项核对，选择后仍须通过完整账本校验。'}</p><section><h3>先保留来源副本</h3><div class="backup-actions"><button type="button" data-c="export-local">导出本机副本</button>${c.remote?'<button type="button" data-c="export-remote">导出云端副本</button>':''}${c.migrationSource?'<button type="button" data-c="export-migration">导出原设备来源</button>':''}${c.kind==='restore'||race?'<button type="button" data-c="export-request">导出本次恢复备份</button>':''}${race?'<button type="button" data-c="export-base">导出恢复前基线</button>':''}</div><p role="status" data-c="status"></p></section><form data-c="form"><div data-c="choices"></div><p class="backup-alert" role="alert" tabindex="-1" data-c="error" hidden></p><div class="backup-actions"><button type="button" data-c="cancel">稍后核对</button><button type="submit" class="backup-primary">${accountRace?'确认继续使用账号当前数据':special?'确认采用云端完整账本':race?'确认整本选择':'确认选择并继续同步'}</button></div></form>`;
 const $=key=>content.querySelector(`[data-c="${key}"]`),choices={},container=$('choices');
 const error=text=>{if(!ui.alive)return;$('error').textContent=text;$('error').hidden=false;$('error').focus()};
 const rows=special||race?[{kind:'whole',id:'book',base:c.base,local:c.local,remote:c.remote}]:structural?merge.conflicts.filter(row=>row.kind==='structure'):merge.conflicts;
  if(special&&!c.remote&&!accountRace)fail('缺少当前云端账本，无法提供明确采用选项。');
 rows.forEach((row,index)=>{
  const field=document.createElement('fieldset'),legend=document.createElement('legend'),key=`${row.kind}:${row.id}`;field.className='account-conflict';legend.textContent=row.kind==='whole'?(race?'选择保留的完整账本':'选择采用云端完整账本'):row.kind==='structure'?'选择保留的完整账本':`第 ${index+1} 项 · ${description(row.kind,row.local??row.remote,row.local?c.local:c.remote)}`;field.append(legend);
   for(const [side,label] of [['base',race?'恢复前基线':'共同基线'],['local',race?'本机并发完整账本':'本机改动'],['remote',race?'已应用的恢复云端整本':'云端改动']]){const p=document.createElement('p'),strong=document.createElement('strong');strong.textContent=label+'：';p.append(strong,document.createTextNode(row[side]===null?'无可用基线或此项已删除':description(['structure','whole'].includes(row.kind)?'book':row.kind,row[side],c[side]||{})));field.append(p)}
   if(migration&&c.migrationSource){const p=document.createElement('p'),strong=document.createElement('strong');strong.textContent='原设备迁移账本：';p.append(strong,document.createTextNode(description('book',c.migrationSource,c.migrationSource)));field.append(p)}
   for(const [side,label] of [['local',accountRace?'继续使用账号当前数据':race?'保留本机并发修改':'保留本机'],['remote',race?'采用刚恢复的云端备份':special?'采用云端完整账本':'保留云端']]){if(special&&side==='local'&&!accountRace)continue;if(accountRace&&side==='remote')continue;const l=document.createElement('label'),input=document.createElement('input');input.type='radio';input.name=`account-choice-${index}`;input.value=side;input.required=true;input.onchange=()=>{choices[key]=side};l.append(input,document.createTextNode(label));field.append(l)}container.append(field);
 });
 const ownerStore=repository.store,ownerId=ownerStore?.userId,projectRef=ownerStore?.projectRef;
  if(race&&!c.base){$('export-base').disabled=true;$('export-base').dataset.unavailable='true';const note=document.createElement('p');note.textContent='旧版待确认恢复未记录恢复前本机基线；历史来源不可用。本机、云端及恢复请求仍可导出。';$('choices').prepend(note)}
  const exportSources=race?['local','remote','request','base']:special?['local',...(c.remote?['remote']:[]),...(c.migrationSource?['migration']:[]),...(c.kind==='restore'?['request']:[])]:['local','remote'];for(const side of exportSources)$(`export-${side}`).onclick=async()=>{if(ui.busy||!ui.alive)return;try{const current=await repository.load();if(!ui.alive||repository.store!==ownerStore||ownerStore?.userId!==ownerId||ownerStore?.projectRef!==projectRef||current.sessionGeneration!==snapshot.sessionGeneration||canonicalPayload(current.conflicts??null)!==canonicalPayload(c))return;const chosen=side==='base'?c.base:side==='remote'?c.remote:side==='migration'?c.migrationSource:side==='request'?(c.requestedPayload||c.requested||null):c.local;if(!chosen)fail('没有可导出的来源账本。');const text=makeRestoreArchiveExporter({localPayload:chosen})('local');downloadJSON(text,`雀迹-${side==='local'?'本机':side==='migration'?'原设备来源':side==='request'?'本次恢复请求':'云端'}核对副本-${localISO(new Date())}.json`);$('status').textContent='已请求下载，请妥善保管。';onMessage('已请求下载。')}catch{error('此副本无法通过完整账本校验，未导出为有效备份。')}};
 $('cancel').onclick=ui.close;
 $('form').onsubmit=async e=>{e.preventDefault();if(ui.busy)return;ui.setBusy(true);$('error').hidden=true;try{const saved=await resolveConflictReview(snapshot,choices,repository);if(!ui.alive)return;await onUpdated(saved);ui.setBusy(false);ui.close()}catch{error('核对未完成。请确认所有选择；如账本、云端版本或登录状态已更改，请关闭后重新核对。')}finally{ui.setBusy(false)}};
 ui.open();return dlg;
}
