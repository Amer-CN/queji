import {STORAGE_KEY} from './ledger.js';
import {journal} from './views.js';
import {friends,report} from './insights.js';
import {esc,icon,localISO,shiftDate} from './ui.js';
import {openEditor} from './editor.js';
import * as table from './table-book.js';
import {tableDashboard,seatChoices,unseatedChoices,lastTrio} from './table-view.js';
import {directoryPage} from './directory.js';
import {openTableBackup,downloadJSON} from './table-backup.js';
import {addUpdateGuard,trackWrite} from './app-update.js';
import {openSettingsPanel} from './settings-panel.js';
import {findUnreviewedPlayDays} from './missed-play-reminder.js';
import {openNoPlayDay,openMissingPlayDays} from './play-reminder-ui.js';

export const isDirectoryConflict=error=>/账本已在其他页面更改|旧版账本.*更改|首版账本.*更改|并行更改|写入期间发生更改/.test(error?.message||'');

export async function startApp({repository,account=null}={}){
if(!repository){const {createLocalRepository}=await import('./local-repository.js');repository=createLocalRepository()}
let alive=true,loadSequence=0;const controller=new AbortController();
const listen=(target,name,handler)=>target.addEventListener(name,handler,{signal:controller.signal});
const main=document.querySelector('#main'),toast=document.querySelector('#toast');
const tabs={table:['桌边','notebook-pen'],history:['牌局','book-open-text'],friends:['牌友','users-round'],report:['复盘','chart-no-axes-column-increasing']};
const today=()=>localISO(new Date());
const state={today:today(),month:today().slice(0,7),date:null,filter:'all',limit:30,allPending:false,query:'',friend:'',seat:'all',sort:'count',anchor:today(),unit:'month',journalView:'list',directory:false,directoryBase:null,directoryDrafts:Object.create(null),directoryOpenIds:new Set(),directoryError:'',directorySaving:false,directoryConflict:false};
// Keep an explicit, in-memory selection per mounted ledger. Follow renames by ID.
const party={seats:{},companions:[]};
function resetSeats(){party.seats={};party.companions=[]}
function currentParty(){
   const byId=new Map(snap.book.people.map(p=>[p.id,p.name]));
  const seatIds=Object.fromEntries(Object.entries(party.seats).filter(([,id])=>byId.has(id)));
  const companionIds=party.companions.filter(id=>byId.has(id));
  const seats=Object.fromEntries(Object.entries(seatIds).map(([key,id])=>[key,byId.get(id)]));
  return {seats,companions:companionIds.map(id=>byId.get(id)),seatIds,companionIds};
}
const route=()=>{const tab=location.hash.slice(1).split('/')[0];return Object.hasOwn(tabs,tab)?tab:'table'};
let store,snap,problem='',offlineReady=false,timer,legacyDownloaded=false,picker=null;
let reminderTimer=null,remindedDay=null;
const reminderSeenKey='queji-play-reminder-seen:'+JSON.stringify([repository.store?.projectRef||'local',repository.store?.userId||null]);
function missingDays(){return snap?findUnreviewedPlayDays({today:today(),settings:snap.book.reminders,records:snap.book.records,noPlayDays:snap.book.noPlayDays||[]}):[]}
function reviewMissingDays(trigger){if(!alive||!snap)return;return openMissingPlayDays({today:today(),getDays:missingDays,trigger,onMakeup:(date,button)=>edit(button,null,date),onNoPlay:editNoPlayDay})}
function editNoPlayDay(date,trigger,afterSaved){
 if(!alive||!snap||!validDate(date)||date>today())return;
 const base=snap,day=base.book.noPlayDays?.find(item=>item.date===date);
 const dlg=openNoPlayDay({date,day,trigger,
  onSave:async reason=>{await write(table.markNoPlayDay(base.book,{date,reason}),'已保存这天没打的说明',base);afterSaved?.()},
  onRemove:async()=>{await write(table.removeNoPlayDay(base.book,date),'已删除未打说明',base);afterSaved?.()}
 });
 dlg.addEventListener('close',()=>{
  if(!alive||trigger?.isConnected)return;
  const focus=document.querySelector('dialog.play-reminder-dialog[open] h2')||document.querySelector('[data-action="no-play-day"][data-date="'+date+'"]')||document.querySelector('[data-action="day"][data-date="'+date+'"]')||main;
  focus?.focus({preventScroll:true});
 },{once:true});return dlg;
}
function queueReminder(){
 clearTimeout(reminderTimer);reminderTimer=setTimeout(()=>{
  if(!alive||!snap||document.hidden||state.directory||snap.legacyChanges.length||migration()||document.querySelector('dialog[open]')||remindedDay===today())return;
  try{if(localStorage.getItem(reminderSeenKey)===today())return}catch{}
  try{if(!missingDays().length)return;reviewMissingDays(document.querySelector('.mobile-head [data-action="settings"]'));remindedDay=today();try{localStorage.setItem(reminderSeenKey,remindedDay)}catch{}}catch{announce('记账提醒暂时无法读取，可在设置中重试。')}
 },0);
}
async function load(){const token=++loadSequence;try{store=repository.storage;const next=await repository.load();if(!alive||token!==loadSequence)return;snap=next;problem=''}catch(e){if(alive&&token===loadSequence){snap=null;problem=e.message||'无法读取账本'}}}
function announce(msg){if(!alive)return;toast.textContent=msg;toast.classList.add('visible');clearTimeout(timer);timer=setTimeout(()=>toast.classList.remove('visible'),3300)}
function migration(){return snap.raw===null&&Boolean(snap.legacyRaw)&&snap.book.records.length>0}
function heading(tab){return `<div class="page-head"><h1>${tabs[tab][0]}</h1>${tab==='friends'?'<button class="primary" data-action="directory">管理牌友</button>':''}</div>`}
function render(){
  if(!alive)return;
  state.today=today();const tab=route();document.title=tabs[tab][0]+' · 雀迹';
  document.querySelector('.mobile-nav').innerHTML=Object.entries(tabs).map(([key,[label,glyph]])=>`<a href="#${key}" ${key===tab?'aria-current="page"':''}>${icon(glyph,21)}<span>${label}</span></a>`).join('');
  if(!snap){main.innerHTML=`<section class="read-error" role="alert"><h1>账本暂时无法读取</h1><p>${esc(problem)}</p><button data-action="rescue">备份与恢复</button></section>`;return}
  if(migration()){main.innerHTML=`<section class="migration-page"><h1>保留首版账本</h1><p>本机有 ${snap.book.records.length} 场首版牌局。先下载原始备份，再复制到新版；原始数据会保留。</p><div class="migration-actions"><button data-action="export-legacy">导出首版备份</button><button class="primary" data-action="migrate" ${legacyDownloaded?'':'disabled'}>开始使用桌边</button></div></section>`;return}
  const {book}=snap,rs=table.namedBook(book).records;
  if(tab==='table'){
    const {seats,companions}=currentParty();
    main.innerHTML=tableDashboard(rs,{...state,tableTrio:seats,tableCompanions:companions,month:state.today.slice(0,7)},book.people);
  }
  if(tab==='history')main.innerHTML=heading(tab)+journal(rs,{...state,noPlayDays:book.noPlayDays||[]});
    if(tab==='friends')main.innerHTML=state.directory?directoryPage(state.directoryBase?.book||book,{query:state.query,drafts:state.directoryDrafts,openIds:state.directoryOpenIds,error:state.directoryError,saving:state.directorySaving,conflict:state.directoryConflict,accountMode:Boolean(account)}):heading(tab)+friends(rs,{...state,people:book.people});
  if(tab==='report')main.innerHTML=heading(tab)+report(rs,{...state,people:book.people});
  if(snap.legacyChanges.length)main.insertAdjacentHTML('afterbegin','<aside class="legacy-conflict"><b>首版页面另有更改</b><button data-action="backup">查看差异与备份</button></aside>');
  queueReminder();
}
 function accept(next,msg){if(!alive)return;if(state.directory&&state.directoryBase&&(state.directoryBase.raw!==next.raw||state.directoryBase.legacyRaw!==next.legacyRaw)){if(directoryChanges().length){state.directoryConflict=true;state.directoryError='账本已在其他页面更新；当前草稿已保留。请返回牌友页后重新打开管理牌友。'}else{state.directoryBase=next;state.directoryConflict=false}}snap=next;problem='';render();if(msg)announce(msg)}
 async function write(next,msg,base=snap,afterCommit=()=>{}){if(!alive)throw new Error('账本已关闭，请重新登录。');const saved=await trackWrite(repository.commit(base,next));if(!alive)throw new Error('账本已关闭。');afterCommit(saved);accept(saved,msg)}
 function directoryChanges(){
   const book=state.directoryBase?.book||snap?.book;if(!book)return [];
   return book.people.flatMap(person=>{
     const draft=state.directoryDrafts[person.id];if(!draft)return [];
     const name=String(draft.name??person.name).trim(),gender=String(draft.gender??'');
     return name===person.name&&gender===(person.gender||'')?[]:[{id:person.id,name,gender}];
   });
 }
 function directoryErrorMessage(error){const message=error?.message||'批量保存失败，请检查修改后重试。';return /昵称重复|已经有这个昵称/.test(message)?'牌友昵称不能重复，请调整后再保存。':message}
 const directoryConflictMessage='账本已在其他页面更新；当前草稿已保留。请返回牌友页后重新打开管理牌友。';
 function confirmDirectoryLeave(){
   if(state.directorySaving)return false;
   if(directoryChanges().length&&!window.confirm('有未保存的牌友修改，确定放弃吗？'))return false;
   state.directoryDrafts=Object.create(null);state.directoryError='';state.directoryOpenIds.clear();state.directoryBase=null;state.directoryConflict=false;return true;
 }
 function openDirectoryPage(){if(!state.directory){state.directoryBase=snap;state.directoryDrafts=Object.create(null);state.directoryOpenIds.clear();state.directoryConflict=false}state.directory=true;state.directoryError=''}
 function updateDirectorySaveBar(){
   if(!state.directory)return;
   const count=directoryChanges().length,status=main.querySelector('[data-directory-status]'),button=main.querySelector('[data-action="save-directory"]');
   if(status)status.textContent=count?`未保存修改：${count} 位`:'没有未保存的修改';
   if(button){button.textContent=state.directorySaving?'保存中…':count?`保存修改（${count}）`:'保存修改';button.disabled=state.directorySaving||state.directoryConflict||!count}
 }
 function rememberDirectoryEdit(event){
   const field=event.target?.dataset?.field;if(!['directory-name','directory-gender'].includes(field)||!state.directory||!snap)return;
   const row=event.target.closest('.directory-person'),id=event.target.dataset.personId,person=(state.directoryBase?.book||snap.book).people.find(item=>item.id===id);if(!row||!person)return;
   const name=row.querySelector('[data-field="directory-name"]')?.value??person.name,gender=row.querySelector('[data-field="directory-gender"]')?.value??person.gender??'';
   if(name.trim()===person.name&&gender===(person.gender||''))delete state.directoryDrafts[id];
   else state.directoryDrafts[id]={name,gender};
   if(!state.directoryConflict)state.directoryError='';row.classList.toggle('is-dirty',Boolean(state.directoryDrafts[id]));
   const shownName=row.querySelector('[data-directory-summary-name]');if(shownName)shownName.textContent=name.trim()||person.name;
   const shownGender=row.querySelector('[data-directory-summary-gender]');if(shownGender)shownGender.textContent=({male:'男',female:'女'})[gender]||'不记';
   const marker=row.querySelector('.directory-dirty-mark');
   if(state.directoryDrafts[id]&&!marker){const badge=document.createElement('small');badge.className='directory-dirty-mark';badge.textContent='未保存';row.querySelector('.directory-person-name')?.append(badge)}
   else if(!state.directoryDrafts[id])marker?.remove();
   const error=main.querySelector('[data-directory-error]');if(error&&!state.directoryConflict)error.textContent='';updateDirectorySaveBar();
 }
 main.addEventListener('toggle',event=>{
   const details=event.target;if(!(details instanceof HTMLDetailsElement)||!details.matches('[data-person-details]'))return;
   const id=details.dataset.personDetails;if(details.open)state.directoryOpenIds.add(id);else state.directoryOpenIds.delete(id);
 },{signal:controller.signal,capture:true});
 listen(document,'click',event=>{
   const link=event.target.closest('.mobile-nav a');if(!link||!state.directory)return;
   const target=(link.getAttribute('href')||'').slice(1).split('/')[0];if(target==='friends')return;
   if(state.directorySaving){event.preventDefault();announce('正在保存牌友修改，请稍候');return}
   if(!confirmDirectoryLeave())event.preventDefault();else state.directory=false;
 });
 // Unsaved friend edits block an update reload; the user decides when they chose 更新 on this page.
 addUpdateGuard(({interactive})=>{
   if(!state.directory)return true;
   if(state.directorySaving)return false;
   if(!directoryChanges().length)return true;
   if(!interactive||!confirmDirectoryLeave())return false;
   state.directory=false;render();return true;
 },{signal:controller.signal});
 listen(window,'beforeunload',event=>{
   if(!state.directory||(!state.directorySaving&&!directoryChanges().length))return;
   event.preventDefault();event.returnValue='';
 });
 function backup(trigger){if(account){Promise.resolve(account.onBackup?.(trigger)||account.onSettings?.(trigger)).catch(error=>announce(error.message));return}if(!snap){rescue(trigger);return}openTableBackup({store,initial:snap,offlineReady,trigger,onUpdated:s=>accept(s,'已更新本机账本')})}
function rescue(trigger){if(!store){announce('本机存储不可用，请先检查浏览器权限。');return}openTableBackup({store,initial:null,offlineReady,trigger,onUpdated:s=>accept(s,'已按确认恢复本机账本')})}
async function edit(trigger,id=null,dateOverride=null){
  if(!snap||snap.legacyChanges.length){backup(trigger);return}
  const base=snap,view=table.namedBook(base.book),record=id?view.records.find(r=>r.id===id):null;
  function unchangedGame(book,gameId){
    const find=records=>records.find(item=>item.id===gameId);
    const before=find(base.book.records),after=find(book.records);
    return before&&after&&JSON.stringify(before)===JSON.stringify(after)&&
      JSON.stringify(find(view.records))===JSON.stringify(find(table.namedBook(book).records));
  }
  if(id&&!record){await load();render();announce('原场已不存在');return}
  const fromTable=!record&&!dateOverride&&route()==='table';
  const preset=fromTable?currentParty():{};
  const rawRecord=id?base.book.records.find(item=>item.id===id):null;
  const trio=!record?lastTrio(view.records):null;
   const activeIds=new Map(base.book.people.map(p=>[p.name,p.id]));
  const recent=trio?.names.every(n=>activeIds.has(n))?{...trio,ids:trio.names.map(n=>activeIds.get(n))}:null;
  openEditor({book:view,record,...preset,recent,checkPending:true,
    seatIds:rawRecord?.seats??preset.seatIds,companionIds:rawRecord?.unseated??preset.companionIds,
    genderOf:(_name,personId)=>snap.book.people.find(p=>p.id===personId)?.gender||'',
    pickSeat:choose,trigger,date:dateOverride||(!id&&route()==='history'&&state.date?state.date:today()),
    async onSave(r,match,{seatIds={},unseatedIds=[]}={}){
      const latest=await repository.refresh();if(!alive)throw new Error('账本已关闭。');
      const target=record?.id||match;
      if(target&&!unchangedGame(latest.book,target))throw new Error('原场已在其他页面更改或删除；当前输入保留，请重新打开后再编辑。');
      if(!match){
        // saveNamed resolves names, so confirm every selected ID against the same snapshot first.
        const people=new Map(latest.book.people.map(p=>[p.id,p]));
        const selected=[...Object.entries(r.seats).map(([seat,name])=>[name,seatIds[seat]]),
          ...(r.unseated||[]).map((name,i)=>[name,unseatedIds[i]])];
        for(const [name,personId] of selected){
          if(!name)continue;
          const person=people.get(personId);
           if(!personId||!person||person.name!==name)
            throw new Error('牌友资料已在其他页面更改，当前输入保留，请重新打开后核对姓名。');
        }
      }
      snap=latest;
      const next=match?table.settle(latest.book,match,r.net):table.saveNamed(latest.book,r);
      await write(next,match?'已结算原场，场数不变':r.net===null?'已留桌，散场后可结算':'本场已保存',latest);
      if(fromTable&&!match)resetSeats();
      if(!record&&route()==='history'){state.month=r.date.slice(0,7);state.date=r.date;state.filter='all';state.allPending=false}render();},
    async onDelete(rid){
      const latest=await repository.refresh();if(!alive)throw new Error('账本已关闭。');
      if(!unchangedGame(latest.book,rid))throw new Error('原场已在其他页面更改或删除；当前未删除。');
      snap=latest;await write(table.removeGame(latest.book,rid),'本场已删除',latest);
    }
  });
}
function showPicker(seat,trigger,complete,{current='',currentId='',knownSeats=[],knownSeatIds=[],unseated=[],unseatedIds=[]}){
  const html=seat==='unseated'?unseatedChoices(snap.book.people,unseated,unseatedIds):seatChoices(snap.book.people,seat,current,currentId);
  picker?.close();const host=document.createElement('template');host.innerHTML=html;const d=host.content.firstElementChild;
  const returnHome=Boolean(trigger?.closest('.table-page'));
  let finished=false,transferred=false,saving=false,disabledBeforeBusy=null,focusAfter=null;
  const finish=value=>{
    if(finished)return;finished=true;
    if(returnHome)focusAfter=value?.unseated?()=>document.querySelector('.home-companions [data-action="choose-unseated"]')||document.querySelector('.seat-hint [data-action="choose-unseated"]'):value?.seat?()=>[...document.querySelectorAll('.seat-tap[data-seat]')].find(button=>button.dataset.seat===value.seat):null;
    complete(value);d.close();
  };
  const setBusy=busy=>{
    saving=busy;d.setAttribute('aria-busy',String(busy));
    if(busy){disabledBeforeBusy=new Map([...d.querySelectorAll('button,input,select,textarea')].map(control=>[control,control.disabled]));for(const control of disabledBeforeBusy.keys())control.disabled=true}
    else{for(const [control,wasDisabled] of disabledBeforeBusy||[])if(control.isConnected)control.disabled=wasDisabled;disabledBeforeBusy=null}
  };
  d.addEventListener('cancel',e=>{if(saving)e.preventDefault()});
  const seatValue=(seat,name,personId)=>{
    if(name&&(knownSeats.includes(name)||unseated.includes(name)||knownSeatIds.includes(personId)||unseatedIds.includes(personId))){pickerError(d,'同一牌友不能重复选择');return null}
    if(knownSeats.length+unseated.length+(name?1:0)>3){pickerError(d,'最多三位同桌牌友');return null}
    return {seat,name,personId};
  };
  d.addEventListener('click',e=>{
    const el=e.target.closest('[data-action]');if(!el||!d.contains(el))return;
    const {action,seat,person,personId}=el.dataset;if(saving){e.preventDefault();return}
    if(action==='close-picker'){e.preventDefault();d.close();return}
    if(action==='open-picker-list'){e.preventDefault();pickerError(d,'');d.querySelector('.picker-new-view').hidden=true;d.querySelector('.picker-existing-view').hidden=false;const search=d.querySelector('[data-field="picker-query"]');search.value='';search.dispatchEvent(new Event('input',{bubbles:true}));d.querySelector('.picker-list-head b')?.focus({preventScroll:true});return}
    if(action==='back-to-picker-new'){e.preventDefault();pickerError(d,'');d.querySelector('.picker-existing-view').hidden=true;d.querySelector('.picker-new-view').hidden=false;d.querySelector('[data-action="open-picker-list"]')?.focus({preventScroll:true});return}
    if(action==='select-seat'){e.preventDefault();const value=seatValue(seat,person||'',personId);if(value)finish(value);return}
    if(action==='unseated-mode'){
      e.preventDefault();transferred=true;
      // Switching to companions keeps the current seat occupied.
      showPicker('unseated',trigger,complete,{unseated,unseatedIds,
        knownSeats:current?[...knownSeats,current]:knownSeats,knownSeatIds:currentId?[...knownSeatIds,currentId]:knownSeatIds});return;
    }
    if(action==='clear-unseated'){e.preventDefault();finish({unseated:[],unseatedIds:[]});return}
    if(action==='toggle-unseated'){
      e.preventDefault();const on=el.getAttribute('aria-pressed')==='true',count=d.querySelectorAll('[data-action="toggle-unseated"][aria-pressed="true"]').length;
      if(!on&&count+knownSeats.length>=3){pickerError(d,'最多三位同桌牌友');return}
      el.setAttribute('aria-pressed',String(!on));pickerError(d,'');
    }
  });
  const filterPickerNames=input=>{const query=input.value.trim().toLocaleLowerCase();let count=0;for(const button of d.querySelectorAll('.picker-search-results [data-person]')){const shown=button.dataset.person.toLocaleLowerCase().includes(query);button.hidden=!shown;if(shown)count++}const empty=d.querySelector('.picker-no-match');if(empty)empty.hidden=count>0};
  d.addEventListener('input',e=>{if(e.target.matches('[data-field="picker-query"]')){if(!e.isComposing)filterPickerNames(e.target)}if(e.target.matches('input[name="name"], [data-field="picker-query"]'))pickerError(d,'')});
  d.addEventListener('compositionend',e=>{if(e.target.matches('[data-field="picker-query"]'))filterPickerNames(e.target)});
  d.addEventListener('submit',async e=>{
    const form=e.target.closest('[data-seat-form],[data-unseated-form]');if(!form)return;e.preventDefault();if(saving)return;pickerError(d,'');
    const data=new FormData(form),creating=!d.querySelector('.picker-new-view').hidden,name=creating?String(data.get('name')||'').trim():'',gender=creating?String(data.get('gender')||''):'';
    if(form.matches('[data-seat-form]')){
      if(!name){pickerError(d,'请输入名字');return}
      const existing=snap.book.people.find(person=>person.name===name);
      if(currentId&&name===current&&existing?.id!==currentId){pickerError(d,'牌友资料已在其他页面更改，请重新选择。');return}
      if(existing&&existing.id!==currentId){pickerError(d,duplicatePersonMessage(name));return}
      const value=seatValue(form.dataset.seatForm,name,existing?.id);if(!value)return;
      setBusy(true);try{value.personId=await ensurePerson(name,gender);saving=false;finish(value)}catch(err){setBusy(false);pickerError(d,err.message)}
      return;
    }
    const selected=[...form.querySelectorAll('[data-action="toggle-unseated"][aria-pressed="true"]')];
    const names=selected.map(button=>button.dataset.person),ids=selected.map(button=>button.dataset.personId);
    if(name&&snap.book.people.some(person=>person.name===name)){pickerError(d,duplicatePersonMessage(name));return}
    if(name)names.push(name);
    if(!names.length){pickerError(d,'请至少选一位牌友');return}
    if(new Set(names).size!==names.length||names.some(n=>knownSeats.includes(n))||new Set(ids).size!==ids.length||ids.some(id=>knownSeatIds.includes(id))){pickerError(d,'同一牌友不能重复选择');return}
    if(names.length+knownSeats.length>3){pickerError(d,'最多三位同桌牌友');return}
    setBusy(true);try{if(name)ids.push(await ensurePerson(name,gender));saving=false;finish({unseated:names,unseatedIds:ids})}catch(err){setBusy(false);pickerError(d,err.message)}
  });
  d.addEventListener('close',()=>{
    if(saving&&!finished){d.showModal();return}
    clearTimeout(d.pickerErrorTimer);d.remove();if(picker===d)picker=null;if(!finished&&!transferred){finished=true;complete(null)}
    if(!transferred)queueMicrotask(()=>{const target=trigger?.isConnected?trigger:focusAfter?.();target?.focus({preventScroll:true})})
  });
  picker=d;document.body.append(d);d.showModal();d.querySelector('#picker-title')?.focus({preventScroll:true});
}
function pickerError(dialog,message){clearTimeout(dialog.pickerErrorTimer);const boxes=dialog.querySelectorAll('[data-form-error]');if(boxes.length)for(const box of boxes)box.textContent=message||'';else if(message)announce(message);if(message)dialog.pickerErrorTimer=setTimeout(()=>{if(dialog.isConnected)for(const box of dialog.querySelectorAll('[data-form-error]'))box.textContent=''},2800)}
 function duplicatePersonMessage(){return '该牌友已存在，请从已有牌友中选择'}
 async function ensurePerson(name,gender=''){
   const person=snap.book.people.find(p=>p.name===name);
  if(!person){
    const next=table.addPerson(snap.book,name,gender);
    await write(next,'已添加牌友');return next.people.find(p=>p.name===name).id;
  }
  if((person.gender||'')!==gender)await write(table.changePerson(snap.book,person.id,{gender}),'已更新牌友');
  return person.id;
}
function choose(seat,{trigger,...context}){return new Promise(resolve=>showPicker(seat,trigger,resolve,context))}
function applyHome(v){
  if(!alive||!v||!snap)return;
  if(v.unseated)party.companions=v.unseatedIds;
  else if(v.personId)party.seats[v.seat]=v.personId;
  else delete party.seats[v.seat];
  render();
}
const validDate=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&d>='0001-01-01'&&d<='9999-12-31';
function nearestChartDay(svg,clientX,clientY){const matrix=svg?.getScreenCTM();if(!matrix)return null;const point=svg.createSVGPoint();point.x=clientX;point.y=clientY;const local=point.matrixTransform(matrix.inverse());let nearest=null,distance=Infinity;for(const link of svg.querySelectorAll('a[data-action="show-day"]')){const dot=link.querySelector('circle');if(!dot)continue;const dx=local.x-Number(dot.getAttribute('cx')),dy=local.y-Number(dot.getAttribute('cy')),next=dx*dx+dy*dy;if(next<distance){distance=next;nearest=link.dataset.date}}return nearest}
function showDay(d){if(!validDate(d))return;Object.assign(state,{date:d,month:d.slice(0,7),allPending:false,filter:'all',limit:30})}
function navigate(key){if(location.hash==='#'+key)render();else location.hash=key}
function lookupFriend(){const [page,name]=location.hash.slice(1).split('/');if(page==='friends'&&name){try{state.friend=decodeURIComponent(name)}catch{state.friend=''}}else state.friend=''}
 listen(document,'click',async e=>{
    const el=e.target.closest('[data-action]');if(!el||el.closest('dialog'))return;
    const {action:a,id,seat,person}=el.dataset;
    try{
    if(state.directorySaving){announce('正在保存牌友修改，请稍候');return}
    if(a==='account'){account?.onSettings?.(el);return}if(a==='settings'){if(!account)openSettingsPanel({mode:'local',trigger:el,local:{onBackup:backup,repository,isCurrent:()=>alive,onUpdated:next=>accept(next),onReview:reviewMissingDays}});return}if(a==='backup'||a==='rescue'){backup(el);return}if(!snap)return;
    if(a==='no-play-day'){editNoPlayDay(el.dataset.date,el);return}
    if(a==='export-legacy'){if(snap.legacyRaw!==null){downloadJSON(snap.legacyRaw,'雀迹-首版原始备份.json');legacyDownloaded=true;render()}return}
    if(a==='migrate'){if(legacyDownloaded)await write(snap.book,'原账已保留');return}
    if(a==='new'){await edit(el);return}
    if(a==='edit'){edit(el,id);return}
    if(a==='choose-seat'||a==='choose-unseated'){
      const {seats,companions,seatIds,companionIds}=currentParty();
      const others=Object.keys(seats).filter(key=>key!==seat);
      const picked=await choose(seat||'unseated',{trigger:el,current:seats[seat],currentId:seatIds[seat],
        knownSeats:others.map(k=>seats[k]),knownSeatIds:others.map(k=>seatIds[k]),unseated:companions,unseatedIds:companionIds});
      applyHome(picked);return;
    }
    if(a==='reset-seats'){resetSeats();render();main.querySelector('.seat-empty')?.focus({preventScroll:true});return}
    if(a==='seat-records'){
      const name=currentParty().seats[seat];if(!name)return;
      Object.assign(state,{seat,query:'',limit:30});navigate('friends/'+encodeURIComponent(name));return;
    }
    if(a==='journal-view'){
      state.journalView=el.dataset.view==='calendar'?'calendar':'list';render();
      main.querySelector('[data-action="journal-view"][aria-pressed="true"]')?.focus({preventScroll:true});return;
    }
    if(a==='friend-records'){navigate('friends/'+encodeURIComponent(el.dataset.person||''));return}
    if(a==='directory'){openDirectoryPage();render();return}
    if(a==='directory-back'){if(!confirmDirectoryLeave())return;state.directory=false;render();return}
    if(a==='save-directory'){
      const changes=directoryChanges();if(!changes.length)return;
      if(state.directoryConflict){state.directoryError='账本已在其他页面更新；请返回牌友页后重新打开管理牌友。';render();return}
      const base=state.directoryBase||snap;state.directorySaving=true;state.directoryError='';
      for(const control of main.querySelectorAll('.directory-management input,.directory-management select,.directory-management button'))control.disabled=true;
      updateDirectorySaveBar();
      try{
        const next=table.changePeople(base.book,changes);
        await write(next,`已保存 ${changes.length} 位牌友修改`,base,saved=>{state.directoryDrafts=Object.create(null);state.directoryError='';state.directorySaving=false;state.directoryBase=saved;state.directoryConflict=false});
      }catch(err){state.directorySaving=false;if(isDirectoryConflict(err))state.directoryConflict=true;state.directoryError=state.directoryConflict?directoryConflictMessage:directoryErrorMessage(err);render()}
      return;
    }
    if(a==='directory-query-clear'){state.query='';render();return}
    if(a==='directory-open'){if(route()==='friends'){openDirectoryPage();render()}else{state.directoryBase=snap;state.directoryDrafts=Object.create(null);state.directoryOpenIds.clear();state.directoryConflict=false;state.openDirectory=true;navigate('friends')}return}
    if(a==='delete-person'){
      if(state.directoryConflict){announce('牌友名单已在其他页面更新，请返回后重新打开管理牌友');return}
      const discardDraft=directoryChanges().some(change=>change.id===id);
      if(discardDraft&&!window.confirm('这位牌友有未保存修改。删除会放弃此修改，继续吗？'))return;
      if(!window.confirm('删除后无法恢复这位牌友。只有没有历史牌局或常用桌引用的人才能删除，确定继续吗？'))return;
      const base=state.directoryBase||snap;
      state.directorySaving=true;render();
      try{await write(table.removePerson(base.book,id),'已删除牌友',base,saved=>{delete state.directoryDrafts[id];state.directoryBase=saved;state.directoryError='';state.directoryConflict=false;state.directorySaving=false})}
      catch(err){state.directorySaving=false;if(isDirectoryConflict(err))state.directoryConflict=true;state.directoryError=state.directoryConflict?directoryConflictMessage:directoryErrorMessage(err);render()}
      return;
    }
    if(a==='remove-preset'){await write(table.removePreset(snap.book,id),'已移除常用桌，历史不变');return}
    if(a==='home-pending'){Object.assign(state,{allPending:true,limit:30,date:null,filter:'all',journalView:'list'});navigate('history');return}
    if(a==='month-report'){state.anchor=today();state.unit='month';navigate('report');return}
    if(a==='show-day'){const svg=el.closest('.period-trend svg'),date=svg&&e.detail?nearestChartDay(svg,e.clientX,e.clientY):el.dataset.date;state.journalView='list';showDay(date);navigate('history');return}
    if(a==='friend'){navigate('friends/'+encodeURIComponent(el.dataset.name||''));return}
    if(a==='unit')state.unit=el.dataset.unit;
    else if(a==='report-move'){const d=shiftDate(state.anchor,state.unit,Number(el.dataset.step));if(validDate(d))state.anchor=d}
    else if(a==='report-today')state.anchor=today();
    else if(a==='month-back'||a==='month-forward'){const d=shiftDate(state.month+'-01','month',a==='month-back'?-1:1);if(!validDate(d))return;Object.assign(state,{month:d.slice(0,7),date:null,allPending:false,filter:'all',limit:30})}
    else if(a==='day'){if(state.date===el.dataset.date)state.date=null;else showDay(el.dataset.date)}
    else if(a==='today')showDay(today());
    else if(a==='clear-filter')Object.assign(state,{date:null,allPending:false,filter:'all',limit:30});
    else if(a==='all-pending')Object.assign(state,{allPending:true,limit:30});
    else if(a==='more')state.limit+=30;else return;render();
    if(a==='day'&&state.date)main.querySelector('.records-section')?.scrollIntoView({block:'start'});
     }catch(err){if(state.directory&&isDirectoryConflict(err)){state.directoryConflict=true;state.directoryError=directoryConflictMessage;render();return}announce(err.message||'操作未完成')}
});
 listen(document,'change',e=>{const f=e.target.dataset.field,v=e.target.value;if(f==='directory-name'||f==='directory-gender'){rememberDirectoryEdit(e);return}if(f==='filter')Object.assign(state,{filter:v,allPending:false,limit:30});else if(f==='report-date'){if(validDate(v))state.anchor=v;else if(v==='')state.anchor=today();else return}else if(f==='friend-seat')state.seat=v;else if(f==='friend-sort')state.sort=v;else return;render()});
 listen(document,'submit',async e=>{
   const f=e.target.closest('[data-directory-form]');if(!f)return;e.preventDefault();f.querySelectorAll('[data-form-error]').forEach(box=>box.textContent='');
   const d=new FormData(f),gender=String(d.get('gender')||'');
   try{const k=f.dataset.directoryForm;if(k==='add-person'){
     if(state.directoryConflict)throw new Error('牌友名单已在其他页面更新，请返回后重新打开管理牌友。');
     state.directoryError='';const base=state.directoryBase||snap;
     await write(table.addPerson(base.book,d.get('name'),gender),'已添加牌友',base,saved=>{state.directoryBase=saved;state.directoryConflict=false});
   }else if(k==='preset')await write(table.setPreset(snap.book,d.get('name'),[1,2,3].map(i=>d.get(`person${i}`))),'常用桌已保存')}
   catch(err){if(state.directory&&isDirectoryConflict(err)){state.directoryConflict=true;state.directoryError=directoryConflictMessage;const status=main.querySelector('[data-directory-error]');if(status)status.textContent=directoryConflictMessage}const box=f.querySelector('[data-form-error]');if(box)box.textContent=err.message||'保存失败，请重试。';else announce(err.message)}
 });
function search(e){const field=e.target.dataset.field;if(!['friend-query','directory-query'].includes(field)||e.isComposing)return;state.query=e.target.value;const pos=e.target.selectionStart;render();const input=main.querySelector(`[data-field="${field}"]`);input?.focus({preventScroll:true});if(input&&pos!==null)input.setSelectionRange(pos,pos)}
 listen(document,'input',e=>{rememberDirectoryEdit(e);search(e)});listen(document,'compositionend',search);
 let previousHash=location.hash;
 listen(window,'hashchange',()=>{
   if(state.directory&&route()!=='friends'){
     if(state.directorySaving||!confirmDirectoryLeave()){location.hash=previousHash;return}
     state.directory=false;
   }
   previousHash=location.hash;if(state.openDirectory)state.directory=true;state.openDirectory=false;lookupFriend();render();window.scrollTo(0,0);main.focus({preventScroll:true});
 });
async function reload(){const before=snap?.raw,old=snap?.legacyRaw,day=state.today;await load();if(before!==snap?.raw||old!==snap?.legacyRaw||day!==today()||problem)render();else queueReminder()}
document.addEventListener('close',queueReminder,{signal:controller.signal,capture:true});
listen(window,'storage',e=>{if([STORAGE_KEY,table.TABLE_STORAGE_KEY,null].includes(e.key))reload()});listen(document,'visibilitychange',()=>{if(!document.hidden)reload()});
await load();if(!alive)return;lookupFriend();render();
const unsubscribe=repository.subscribe?.(next=>accept(next));
if('serviceWorker' in navigator&&window.isSecureContext)navigator.serviceWorker.ready.then(()=>{offlineReady=true}).catch(()=>{});

return {reload,reviewMissingDays,dispose({disposeRepository=true}={}){if(!alive)return;alive=false;loadSequence++;controller.abort();unsubscribe?.();clearTimeout(timer);clearTimeout(reminderTimer);picker?.remove();for(const dialog of document.querySelectorAll('dialog')){dialog.remove()}if(disposeRepository)void repository.dispose?.()}};
}
