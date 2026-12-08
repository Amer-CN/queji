import {STORAGE_KEY} from './ledger.js';
import {journal} from './views.js';
import {friends,report} from './insights.js';
import {esc,icon,localISO,shiftDate} from './ui.js';
import {openEditor} from './editor.js';
import * as table from './table-book.js';
import {tableDashboard,seatChoices,unseatedChoices,lastTrio,defaultTrio} from './table-view.js';
import {directoryPage} from './directory.js';
import {openTableBackup,downloadJSON} from './table-backup.js';

const main=document.querySelector('#main'),toast=document.querySelector('#toast');
const tabs={table:['桌边','notebook-pen'],history:['牌局','book-open-text'],friends:['牌友','users-round'],report:['复盘','chart-no-axes-column-increasing']};
const today=()=>localISO(new Date());
const state={today:today(),month:today().slice(0,7),date:null,filter:'all',limit:30,allPending:false,query:'',friend:'',seat:'all',sort:'count',anchor:today(),unit:'month',tableSeat:'up',tablePersonId:null,tableTrio:null,directory:false};
const trio=()=>state.tableTrio??defaultTrio(table.namedBook(snap.book).records);
const route=()=>{const tab=location.hash.slice(1).split('/')[0];return Object.hasOwn(tabs,tab)?tab:'table'};
let store,snap,problem='',offlineReady=false,timer,legacyDownloaded=false,picker=null;
function load(){try{store=window.localStorage;snap=table.snapshot(store);problem=''}catch(e){snap=null;problem=e.message||'无法读取本机账本'}}
function announce(msg){toast.textContent=msg;toast.classList.add('visible');clearTimeout(timer);timer=setTimeout(()=>toast.classList.remove('visible'),3300)}
function migration(){return snap.raw===null&&Boolean(snap.legacyRaw)&&snap.book.records.length>0}
function heading(tab){return `<div class="page-head"><h1>${tabs[tab][0]}</h1>${tab==='friends'?'<button class="text-button" data-action="directory">管理牌友与常用桌</button>':'<button class="primary" data-action="new">记一场</button>'}</div>`}
function render(){
  state.today=today();const tab=route();document.title=tabs[tab][0]+' · 雀迹';
  document.querySelector('.mobile-nav').innerHTML=Object.entries(tabs).map(([key,[label,glyph]])=>`<a href="#${key}" ${key===tab?'aria-current="page"':''}>${icon(glyph,21)}<span>${label}</span></a>`).join('');
  if(!snap){main.innerHTML=`<section class="read-error" role="alert"><h1>账本暂时无法读取</h1><p>${esc(problem)}</p><button data-action="rescue">备份与恢复</button></section>`;return}
  if(migration()){main.innerHTML=`<section class="migration-page"><h1>保留首版账本</h1><p>本机有 ${snap.book.records.length} 场首版牌局。先下载原始备份，再复制到新版；原始数据会保留。</p><div class="migration-actions"><button data-action="export-legacy">导出首版备份</button><button class="primary" data-action="migrate" ${legacyDownloaded?'':'disabled'}>开始使用桌边</button></div></section>`;return}
  const {book}=snap,rs=table.namedBook(book).records;
  if(tab==='table')main.innerHTML=tableDashboard(rs,{...state,month:state.today.slice(0,7)},book.people,book.presets);
  if(tab==='history')main.innerHTML=heading(tab)+journal(rs,state);
  if(tab==='friends')main.innerHTML=state.directory?directoryPage(book):heading(tab)+friends(rs,state);
  if(tab==='report')main.innerHTML=heading(tab)+report(rs,{...state,people:book.people});
  if(snap.legacyChanges.length)main.insertAdjacentHTML('afterbegin','<aside class="legacy-conflict"><b>首版页面另有更改</b><button data-action="backup">查看差异与备份</button></aside>');
}
function accept(next,msg){snap=next;problem='';render();if(msg)announce(msg)}
async function write(next,msg,base=snap){const saved=await table.commitExclusive(store,base,next);accept(saved,msg)}
function backup(trigger){if(!snap){rescue(trigger);return}openTableBackup({store,initial:snap,offlineReady,trigger,onUpdated:s=>accept(s,'已更新本机账本')})}
function rescue(trigger){if(!store){announce('本机存储不可用，请先检查浏览器权限。');return}openTableBackup({store,initial:null,offlineReady,trigger,onUpdated:s=>accept(s,'已按确认恢复本机账本')})}
function edit(trigger,id=null,companions=[],seats={}){
  if(!snap||snap.legacyChanges.length){backup(trigger);return}
  const base=snap,view=table.namedBook(base.book),record=id?view.records.find(r=>r.id===id):null;
  if(id&&!record){load();render();announce('原场已不存在');return}
  openEditor({book:view,record,companions,seats,choicesOfNames:base.book.people.filter(p=>!p.archived).map(p=>p.name),checkPending:true,genderOf:n=>snap.book.people.find(p=>p.name===n)?.gender||'',pickSeat:(seat,{current,unseated,trigger:t})=>seat==='unseated'?chooseUnseated(unseated,t):choose(seat,t,current),trigger,date:!id&&route()==='history'&&state.date?state.date:today(),
    async onSave(r,match){const next=match?table.settle(snap.book,match,r.net):table.saveNamed(snap.book,r);await write(next,match?'已结算原场，场数不变':r.net===null?'已留桌，散场后可结算':'本场已保存');
      if(route()==='table'&&!record){state.tablePersonId=null;state.tableSeat=Object.keys(r.seats).find(k=>r.seats[k])||'up'}
      if(!record&&route()==='history'){state.month=r.date.slice(0,7);state.date=r.date;state.filter='all';state.allPending=false}render();},
    async onDelete(rid){await write(table.removeGame(snap.book,rid),'本场已删除')}
  });
}
let pickDone=null;
function showPicker(html,trigger){picker?.close();const host=document.createElement('template');host.innerHTML=html;const d=host.content.firstElementChild;picker=d;document.body.append(d);d.onclose=()=>{d.remove();if(picker===d)picker=null;const f=pickDone;pickDone=null;f?.(null);if(trigger?.isConnected)trigger.focus()};d.showModal()}
function finishPick(value){const f=pickDone;pickDone=null;f?.(value);picker?.close()}
async function ensurePerson(name,gender=''){const p=snap.book.people.find(x=>x.name===name);if(!p)await write(table.addPerson(snap.book,name,gender),'已添加牌友');else if((p.gender||'')!==gender||p.archived)await write(table.changePerson(snap.book,p.id,{gender,archived:false}),'已更新牌友')}
function choose(seat,trigger,current=trio()[seat]){return new Promise(res=>{showPicker(seatChoices(snap.book.people,seat,current),trigger);pickDone=res})}
function chooseUnseated(selected,trigger){return new Promise(res=>{showPicker(unseatedChoices(snap.book.people,selected),trigger);pickDone=res})}
function applyHome(v){if(!v)return;if(v.unseated){state.tableTrio={up:'',opposite:'',down:''};state.tableCompanions=v.unseated}else{state.tableTrio={...trio(),[v.seat]:v.name};if(v.name)state.tableCompanions=[]}render()}
const validDate=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&d>='0001-01-01'&&d<='9999-12-31';
function showDay(d){if(!validDate(d))return;Object.assign(state,{date:d,month:d.slice(0,7),allPending:false,filter:'all',limit:30})}
function navigate(key){if(location.hash==='#'+key)render();else location.hash=key}
function lookupFriend(){const [page,name]=location.hash.slice(1).split('/');if(page==='friends'&&name){try{state.friend=decodeURIComponent(name)}catch{state.friend=''}}else state.friend=''}
document.addEventListener('click',async e=>{
  const el=e.target.closest('[data-action]');if(!el||el.closest('dialog')&&!['select-seat','close-picker','unseated-mode','toggle-unseated'].includes(el.dataset.action))return;
  const {action:a,id,seat,person}=el.dataset;
  try{
    if(a==='backup'||a==='rescue'){backup(el);return}if(!snap)return;
    if(a==='export-legacy'){if(snap.legacyRaw!==null){downloadJSON(snap.legacyRaw,'雀迹-首版原始备份.json');legacyDownloaded=true;render()}return}
    if(a==='migrate'){if(legacyDownloaded)await write(snap.book,'原账已保留');return}
    if(a==='close-picker'){picker?.close();return}
    if(a==='new'){const c=state.tableCompanions||[];edit(el,null,c,c.length?{}:trio());return}
    if(a==='unseated-mode'){const keep=pickDone;pickDone=null;showPicker(unseatedChoices(snap.book.people,[]),el);pickDone=keep;return}
    if(a==='toggle-unseated'){const on=el.getAttribute('aria-pressed')==='true',count=picker?.querySelectorAll('[data-action="toggle-unseated"][aria-pressed="true"]').length||0;if(!on&&count>=3){announce('最多三位');return}el.setAttribute('aria-pressed',String(!on));return}
    if(a==='edit'){edit(el,id);return}
    if(a==='choose-seat'){choose(seat,el).then(applyHome);return}
    if(a==='seat-records'){state.seatFocus=state.seatFocus===el.dataset.seat?null:el.dataset.seat;render();return}
    if(a==='friend-records'){navigate('friends/'+encodeURIComponent(el.dataset.person||''));return}
    if(a==='select-seat'){finishPick({seat,name:person||''});return}
    if(a==='directory'||a==='directory-back'){state.directory=a==='directory';render();return}
    if(a==='directory-open'){if(route()==='friends'){state.directory=true;render()}else{state.openDirectory=true;navigate('friends')}return}
    if(a==='archive-person'||a==='unarchive-person'){await write(table.changePerson(snap.book,id,{archived:a==='archive-person'}),a==='archive-person'?'已归档，历史不变':'已恢复牌友');return}
    if(a==='remove-preset'){await write(table.removePreset(snap.book,id),'已移除常用桌，历史不变');return}
    if(a==='home-pending'){state.allPending=true;state.limit=30;navigate('history');return}
    if(a==='month-report'){state.anchor=today();state.unit='month';navigate('report');return}
    if(a==='show-day'){showDay(el.dataset.date);navigate('history');return}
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
  }catch(err){announce(err.message||'操作未完成')}
});
document.addEventListener('change',e=>{const f=e.target.dataset.field,v=e.target.value;if(f==='filter')Object.assign(state,{filter:v,allPending:false,limit:30});else if(f==='report-date'){if(validDate(v))state.anchor=v;else if(v==='')state.anchor=today();else return}else if(f==='friend-seat')state.seat=v;else if(f==='friend-sort')state.sort=v;else return;render()});
document.addEventListener('submit',async e=>{const f=e.target.closest('[data-seat-form]');if(!f||!snap)return;e.preventDefault();const seat=f.dataset.seatForm,d=new FormData(f),name=String(d.get('name')||'').trim(),gender=String(d.get('gender')||'');if(!name){announce('请输入名字');return}try{await ensurePerson(name,gender);finishPick({seat,name})}catch(err){announce(err.message)}});
document.addEventListener('submit',async e=>{const f=e.target.closest('[data-unseated-form]');if(!f||!snap)return;e.preventDefault();const d=new FormData(f),extra=String(d.get('name')||'').trim(),gender=String(d.get('gender')||'');const names=[...f.querySelectorAll('[data-action="toggle-unseated"][aria-pressed="true"]')].map(b=>b.dataset.person);if(extra&&!names.includes(extra))names.push(extra);if(!names.length){announce('请至少选一位');return}if(names.length>3){announce('最多三位');return}try{if(extra)await ensurePerson(extra,gender);finishPick({unseated:names})}catch(err){announce(err.message)}});
document.addEventListener('submit',async e=>{const f=e.target.closest('[data-directory-form]');if(!f)return;e.preventDefault();const d=new FormData(f);try{const k=f.dataset.directoryForm;if(k==='add-person')await write(table.addPerson(snap.book,d.get('name')),'已添加牌友');else if(k==='rename')await write(table.changePerson(snap.book,d.get('id'),{name:d.get('name'),gender:String(d.get('gender')||'')}),'已保存，原场未变');else if(k==='preset')await write(table.setPreset(snap.book,d.get('name'),[1,2,3].map(i=>d.get(`person${i}`))),'常用桌已保存')}catch(err){announce(err.message)}});
function search(e){if(e.target.dataset.field!=='friend-query'||e.isComposing)return;state.query=e.target.value;const pos=e.target.selectionStart;render();const input=main.querySelector('[data-field="friend-query"]');input?.focus({preventScroll:true});if(input&&pos!==null)input.setSelectionRange(pos,pos)}
document.addEventListener('input',search);document.addEventListener('compositionend',search);
window.addEventListener('hashchange',()=>{state.directory=!!state.openDirectory;state.openDirectory=false;lookupFriend();render();window.scrollTo(0,0);main.focus({preventScroll:true})});
function reload(){const before=snap?.raw,old=snap?.legacyRaw,day=state.today;load();if(before!==snap?.raw||old!==snap?.legacyRaw||day!==today()||problem)render()}
window.addEventListener('storage',e=>{if([STORAGE_KEY,table.TABLE_STORAGE_KEY,null].includes(e.key))reload()});document.addEventListener('visibilitychange',()=>{if(!document.hidden)reload()});
load();lookupFriend();render();
if('serviceWorker' in navigator&&window.isSecureContext)navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(()=>navigator.serviceWorker.ready).then(()=>{offlineReady=true}).catch(()=>{});
