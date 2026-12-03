import {exportBackup,importBackup} from './ledger.js';
import {esc,icon,localISO} from './ui.js';

export function makeExporter(book,getCurrentBook){
  return ()=>exportBackup(getCurrentBook?getCurrentBook():book);
}

export function restoreFlow(onRestore){
  let pending=null,revision=0;
  function cancel(){revision++;pending=null;}
  async function choose(file){
    cancel();const current=revision;
    try{
      if(file.size>32*1024*1024)throw Error('备份文件超过 32 MB。');
      const text=await file.text();if(current!==revision)return null;
      const next=importBackup(text);let start=null,end=null;
      for(const {date} of next.records){if(!start||date<start)start=date;if(!end||date>end)end=date;}
      pending=next;return {count:next.records.length,start,end};
    }catch(e){if(current!==revision)return null;throw e;}
  }
  function confirm(){if(!pending)throw Error('请先选择有效备份。');onRestore(pending);cancel();}
  return {choose,cancel,confirm};
}

function download(text,name,type){
  const url=URL.createObjectURL(new Blob([text],{type}));const a=document.createElement('a');
  a.href=url;a.download=`雀迹-${name}-${localISO(new Date())}.${type==='application/json'?'json':'txt'}`;
  document.body.append(a);try{a.click();}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
}

export function openBackup({book,readError='',raw=null,onRestore,trigger,onMessage,offlineReady=false,getCurrentBook}){
  const dialog=document.createElement('dialog');dialog.className='backup-dialog';dialog.setAttribute('aria-labelledby','backup-title');
  const flow=restoreFlow(onRestore);const rescue=Boolean(readError);const canExport=rescue?typeof raw==='string':typeof getCurrentBook==='function'||Boolean(book);
  const exportCurrent=makeExporter(book,getCurrentBook);
  dialog.innerHTML=`<header><h2 id="backup-title" tabindex="-1">备份与恢复</h2><button type="button" data-b="close" class="backup-close" aria-label="关闭备份与恢复" title="关闭">${icon('x')}</button></header>
    <div class="backup-content"><p class="backup-state">${icon('circle-dot',16)} ${rescue?'当前账本无法读取':`当前账本 · ${book.records.length} 场`}${offlineReady?' · 离线可用':''}</p>
    ${rescue?`<p class="backup-alert" role="alert">${esc(readError)}</p>`:''}
    <section><h3>${rescue?'保留原始数据':'导出账本'}</h3><p>${rescue?(canExport?'原始内容可能已损坏，可先下载留存。':'浏览器未提供可导出的原始内容。'):'备份包含全部场次、座次与备注。文件未加密，请妥善保管。'}</p>
    ${canExport?`<button type="button" data-b="download">${icon('download',18)} ${rescue?'导出原始数据':'导出备份'}</button>`:''}</section>
    <section><h3>从备份恢复</h3><p>选择本机 JSON 文件。确认恢复后，备份将覆盖当前账本，不会合并。</p>
    <input type="file" accept=".json,application/json" data-b="file" hidden><button type="button" data-b="choose">${icon('upload',18)} 选择备份文件</button>
    <p data-b="status" role="status" aria-live="polite"></p>
    <div class="backup-preview" data-b="preview" hidden><h4>恢复预览</h4><strong data-b="summary"></strong><p data-b="date"></p><p>确认后将覆盖本机现有记录。</p><div class="backup-actions"><button type="button" data-b="cancel">取消</button><button type="button" class="backup-primary" data-b="confirm">${icon('archive-restore',18)} 确认恢复</button></div></div>
    <p role="alert" class="backup-alert" data-b="error" hidden></p></section>
    <p class="backup-note">${icon('shield-check',16)} 文件只在本机处理，不会上传。${rescue?'导出的文件未加密。':''}</p></div>`;
  const $=key=>dialog.querySelector(`[data-b="${key}"]`);const input=$('file'),preview=$('preview'),error=$('error'),status=$('status');
  function clearError(){error.hidden=true;error.textContent='';}
  function showError(e){error.textContent=e?.message||'操作失败，请重试。';error.hidden=false;}
  $('close').onclick=()=>dialog.close();
  $('choose').onclick=()=>input.click();
  $('download')?.addEventListener('click',()=>{
    clearError();try{download(rescue?raw:exportCurrent(),rescue?'原始数据':'备份',rescue?'text/plain':'application/json');status.textContent='已请求下载，请查看浏览器下载列表。';}catch(e){showError(e);}
  });
  input.onchange=async()=>{
    const file=input.files[0];if(!file)return;
    input.value='';clearError();preview.hidden=true;status.textContent='正在校验文件…';
    try{const details=await flow.choose(file);if(!details||!dialog.open)return;
      $('summary').textContent=`${file.name} · ${details.count} 场`;
      $('date').textContent=details.start?`${details.start} 至 ${details.end}`:'此备份为空，恢复后本机将没有场次。';
      status.textContent='文件已通过校验。';preview.hidden=false;$('cancel').focus();
    }catch(e){status.textContent='';showError(e);}
  };
  $('cancel').onclick=()=>{flow.cancel();preview.hidden=true;status.textContent='已取消，账本未更改。';clearError();$('choose').focus();};
  $('confirm').onclick=()=>{clearError();try{flow.confirm();}catch(e){showError(e);return;}dialog.close();onMessage?.('已恢复备份');};
  dialog.addEventListener('close',()=>{flow.cancel();dialog.remove();const target=trigger?.isConnected?trigger:document.querySelector('[data-action="backup"]:not([hidden])');target?.focus({preventScroll:true});},{once:true});
  document.body.append(dialog);dialog.showModal();dialog.querySelector('h2').focus({preventScroll:true});return dialog;
}
