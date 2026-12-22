import {exportBook,importBook,validateBook} from './table-book.js';
import {canonicalPayload} from './sync-merge.js';
import {downloadJSON} from './table-backup.js';
import {icon,localISO} from './ui.js';

const previews=new WeakMap();
const fail=message=>{throw new Error(message)};
const previewKey=p=>canonicalPayload({book:p.book,summary:p.summary,filename:p.filename,baseLocalGeneration:p.baseLocalGeneration,baseSessionGeneration:p.baseSessionGeneration,baseRevision:p.baseRevision,baseEpoch:p.baseEpoch,localRevision:p.localRevision,localEpoch:p.localEpoch,remotePayload:p.remotePayload});
function invalidatePreview(preview){const proof=preview&&previews.get(preview);if(proof)proof.used=true}
const stateKey=s=>canonicalPayload({localGeneration:s.localGeneration,sessionGeneration:s.sessionGeneration,serverRevision:s.serverRevision,epoch:s.epoch,raw:s.raw??null,book:s.book??null,dirty:s.dirty,pendingOperation:s.pendingOperation??null,conflicts:s.conflicts??null});
export function accountBookSummary(book){const dates=[...book.records,...(book.noPlayDays||[])].map(r=>r.date).sort();return {count:book.records.length,people:book.people.length,presets:book.presets.length,start:dates[0]??null,end:dates.at(-1)??null,net:book.records.reduce((n,r)=>n+(r.net??0),0),pending:book.records.filter(r=>r.net===null).length,...(book.version===3?{noPlayDays:book.noPlayDays.length,remindersEnabled:book.reminders.enabled}:{})}}
export function summaryText(s){return `${s.count} 场 · ${s.people} 位牌友 · ${s.presets} 张常用桌；${s.start?`${s.start} 至 ${s.end}`:'空账本'}；已结算净额 ${(s.net/100).toFixed(2)} 元，${s.pending} 场待结算`+(s.noPlayDays!==undefined?'；'+s.noPlayDays+' 天未打说明；记账提醒'+(s.remindersEnabled?'已开启':'已关闭'):'')}
export function makeAccountExporter(repository,{raw=false}={}){return async()=>{const current=await repository.load();if(raw){if(typeof current.raw!=='string')fail('没有可导出的原始数据。');return current.raw}if(!current.book)fail('本机账本无法校验，请选择导出原始数据。');return exportBook(current.book)}}
export function makeRestoreArchiveExporter(archive){return source=>{const field={local:'localPayload',cloud:'remotePayload',request:'requestedPayload'}[source];if(!field||!archive[field])fail('该恢复来源不存在。');return exportBook(validateBook({...archive[field],revision:0,legacyBase:null}))}}
export async function deleteRestoreArchive(repository,operationId){return repository.store?.deleteRestoreArchive?repository.store.deleteRestoreArchive(operationId):repository.deleteRestoreArchive(operationId)}
export async function previewAccountImport(file,{repository,api}){
 if(!file||typeof file.text!=='function')fail('请选择备份文件。');
 if(file.size>32*1024*1024)fail('备份文件超过 32 MiB。');
 const raw=await file.text();if(new TextEncoder().encode(raw).byteLength>32*1024*1024)fail('备份文件超过 32 MiB。');
 const book=importBook(raw),local=await repository.load(),remote=await api.getBook();
 const preview={book,summary:accountBookSummary(book),filename:file.name||'JSON 备份',baseLocalGeneration:local.localGeneration,baseSessionGeneration:local.sessionGeneration,baseRevision:remote?.revision??null,baseEpoch:remote?.epoch??null,localRevision:local.serverRevision,localEpoch:local.epoch,remotePayload:remote?.payload??null};
 previews.set(preview,{repository,local:stateKey(local),remote:canonicalPayload(remote??null),book:exportBook(book),publicState:previewKey(preview),used:false,busy:false});return preview;
}
export async function confirmAccountImport(preview,{repository,api}){
 const proof=previews.get(preview);if(!proof||proof.repository!==repository||proof.used)fail('预览已失效，请重新选择文件后确认。');if(proof.busy)fail('正在处理恢复，请稍候。');proof.busy=true;
 try{
  if(exportBook(preview.book)!==proof.book||previewKey(preview)!==proof.publicState)fail('预览内容已更改，请重新选择文件。');
  const local=await repository.load();if(stateKey(local)!==proof.local)fail('本机账本已更改，请重新预览。');
  const remote=await api.getBook();if(canonicalPayload(remote??null)!==proof.remote)fail('云端账本已更改，请重新预览。');
  if(stateKey(await repository.load())!==proof.local)fail('本机账本已更改，请重新预览。');
  const saved=await repository.restore(preview);proof.used=true;return saved;
 }finally{proof.busy=false}
}
export function accountImportFlow(options){let sequence=0,candidate=null,busy=false;return {
 async choose(file){if(busy)fail('正在处理恢复。');const token=++sequence;invalidatePreview(candidate);candidate=null;try{const next=await previewAccountImport(file,options);if(token!==sequence){invalidatePreview(next);return null}candidate=next;return next}catch(e){if(token!==sequence)return null;throw e}},
 cancel(){if(busy)return false;sequence++;invalidatePreview(candidate);candidate=null;return true},
 async confirm(){if(busy)fail('正在处理恢复。');if(!candidate)fail('请先选择文件并核对预览。');busy=true;try{const saved=await confirmAccountImport(candidate,options);candidate=null;sequence++;return saved}finally{busy=false}}
}}

// Shared native dialog lifecycle; all callers own the content and operation state.
let dialogId=0;
export function createReviewDialog(title,trigger){
 const dlg=document.createElement('dialog'),id=`account-dialog-${++dialogId}`;dlg.className='backup-dialog account-dialog';dlg.setAttribute('aria-labelledby',id);
 dlg.innerHTML=`<header><h2 id="${id}" tabindex="-1"></h2><button type="button" class="backup-close" aria-label="关闭${title}">${icon('x')}</button></header><div class="backup-content"></div>`;dlg.querySelector('h2').textContent=title;
 const content=dlg.querySelector('.backup-content');let busy=false,alive=true;const close=()=>{if(!busy)dlg.close()};dlg.querySelector('header button').onclick=close;
 dlg.addEventListener('cancel',e=>{if(busy)e.preventDefault()});
 dlg.addEventListener('close',()=>{alive=false;dlg.querySelectorAll('input').forEach(input=>input.value='');dlg.remove();if(trigger?.isConnected)trigger.focus({preventScroll:true})},{once:true});
 return {dlg,content,close,get alive(){return alive&&dlg.open&&dlg.isConnected},get busy(){return busy},setBusy(value){busy=value;dlg.setAttribute('aria-busy',String(value));content.querySelectorAll('button,input').forEach(el=>{if(!el.dataset.unavailable)el.disabled=value});dlg.querySelector('header button').disabled=value},open(){document.body.append(dlg);dlg.showModal();dlg.querySelector('h2').focus()}}
}
export function openAccountBackup({repository,api,sync,trigger,onUpdated=()=>{},onMessage=()=>{}}){
 const ui=createReviewDialog('账号备份与恢复',trigger),{dlg,content}=ui;
 content.innerHTML=`<section><h3>导出本机账本</h3><p>可离线导出，也可在云端恢复冲突时保留本机副本。JSON 文件未加密，请妥善保管。</p><div class="backup-actions"><button type="button" data-a="export">导出完整备份</button><button type="button" data-a="raw">导出原始数据</button></div></section><section><h3>恢复安全副本</h3><p>按恢复操作保留的本机、云端和请求来源。文件未加密；仅在确认后导出或删除。</p><div data-a="archives"><p>正在读取本机副本…</p></div></section><section><h3>从 JSON 恢复</h3><p>支持首版及新版备份。需在线核对云端版本，明确确认后替换完整账号账本，其他设备需要重新核对。</p><label class="account-file">选择本机 JSON 文件<input type="file" accept=".json,application/json" data-a="file"></label><p role="status" data-a="status"></p><div class="backup-preview" data-a="preview" hidden><h4>恢复预览</h4><strong data-a="filename"></strong><p data-a="summary"></p><p>确认后会替换本机和云端完整账本；不会自动合并。</p><div class="backup-actions"><button type="button" data-a="cancel">取消恢复</button><button type="button" class="backup-primary" data-a="confirm">确认替换账号账本</button></div></div><button type="button" data-a="cancel-loading" hidden>取消预览</button><p role="alert" tabindex="-1" class="backup-alert" data-a="error" hidden></p></section>`;
 const $=key=>content.querySelector(`[data-a="${key}"]`),flow=accountImportFlow({repository,api,sync});let token=0;
 const error=message=>{if(!ui.alive)return;$('error').textContent=message;$('error').hidden=false;$('error').focus()};
  const archiveFailure=()=>{flow.cancel();$('preview').hidden=true;$('cancel-loading').hidden=true;for(const key of ['confirm','file']){$(key).dataset.unavailable='true';$(key).disabled=true}error('无法保存恢复前安全副本，本次恢复未执行。请关闭确认，导出或删除本机空间后重新预览。')};
  const ownerStore=repository.store,ownerId=ownerStore.userId,projectRef=ownerStore.projectRef;
  const archives=$('archives');async function refreshArchives(){try{const rows=await repository.store.listRestoreArchives();if(!ui.alive)return;archives.replaceChildren();if(!rows.length){archives.textContent='尚无保留的恢复副本。';return}for(const row of rows){const item=document.createElement('div');item.className='restore-archive';const label=document.createElement('p');label.textContent=`恢复操作 ${row.operationId} · ${new Date(row.createdAt).toLocaleString()}`;item.append(label);for(const [source,name] of [['local','导出本机来源'],['cloud','导出云端来源'],['request','导出恢复请求']]){const button=document.createElement('button');button.type='button';button.textContent=name;button.onclick=async()=>{if(ui.busy||!ui.alive)return;ui.setBusy(true);try{const before=await repository.load();if(!ui.alive)return;const archive=await repository.store.getRestoreArchive(row.operationId);if(!ui.alive)return;const current=await repository.load();if(!ui.alive||repository.store!==ownerStore||repository.store.userId!==ownerId||repository.store.projectRef!==projectRef||current.sessionGeneration!==before.sessionGeneration)return;downloadJSON(makeRestoreArchiveExporter(archive)(source),`雀迹-恢复副本-${source}-${row.operationId}.json`)}catch{error('无法导出所选恢复副本。')}finally{ui.setBusy(false)}};if(source==='cloud'&&row.remoteRevision===null){button.disabled=true;button.dataset.unavailable='true'}item.append(button)}const remove=document.createElement('button');remove.type='button';remove.textContent='删除此副本';remove.onclick=async()=>{if(ui.busy||!ui.alive||!confirm('确定删除此恢复安全副本？此操作不可撤销。'))return;ui.setBusy(true);try{await repository.load();if(!ui.alive||repository.store!==ownerStore||ownerStore.userId!==ownerId||ownerStore.projectRef!==projectRef)return;await deleteRestoreArchive(repository,row.operationId);if(!ui.alive)return;await refreshArchives()}catch{error('无法删除所选恢复副本。')}finally{ui.setBusy(false)}};item.append(remove);archives.append(item)}}catch{if(ui.alive)archives.textContent='无法读取本机恢复副本。'}}
 const clear=()=>{token++;flow.cancel();$('preview').hidden=true;$('cancel-loading').hidden=true;$('status').textContent='已取消，账本未更改。'};
 dlg.addEventListener('close',()=>{token++;flow.cancel()},{once:true});
 for(const key of ['export','raw'])$(key).onclick=async()=>{if(ui.busy)return;ui.setBusy(true);$('error').hidden=true;try{const text=await makeAccountExporter(repository,{raw:key==='raw'})();if(!ui.alive)return;downloadJSON(text,`雀迹-账号${key==='raw'?'原始数据':'完整备份'}-${localISO(new Date())}.json`);$('status').textContent='已请求下载。';onMessage('已请求下载。')}catch{error('无法导出当前本机账本。未使用旧缓存，请检查存储；损坏内容可尝试导出原始数据。')}finally{ui.setBusy(false)}};
 $('file').onchange=async()=>{const file=$('file').files?.[0];$('file').value='';if(!file||ui.busy)return;const current=++token;$('preview').hidden=true;$('error').hidden=true;$('status').textContent='正在校验备份并核对云端…';$('cancel-loading').hidden=false;try{const p=await flow.choose(file);if(!p||current!==token||!ui.alive)return;$('filename').textContent=p.filename;$('summary').textContent=summaryText(p.summary);$('preview').hidden=false;$('status').textContent='校验通过，尚未更改账本。'}catch(e){if(current===token){if(e?.name==='RestoreArchiveError')archiveFailure();else error('备份预览未完成。请检查文件格式、32 MiB 限额与网络连接后重新选择。')}}finally{if(current===token)$('cancel-loading').hidden=true}};
 $('cancel').onclick=clear;$('cancel-loading').onclick=clear;
 $('confirm').onclick=async()=>{if(ui.busy)return;ui.setBusy(true);$('error').hidden=true;try{const saved=await flow.confirm();if(!ui.alive)return;await onUpdated(saved);ui.setBusy(false);ui.close()}catch(e){if(e?.name==='RestoreArchiveError'){archiveFailure()}else error('恢复未确认完成。账本或登录状态可能已更改，请重新在线预览；若网络中断，请先核对同步状态。')}finally{ui.setBusy(false)}};
 ui.open();refreshArchives();return dlg;
}
