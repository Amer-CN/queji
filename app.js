import {emptyBook, readBook, writeBook, upsert, removeRecord, validateBook, STORAGE_KEY} from './ledger.js';
import {journal, friends, report} from './views.js';
import {cnDate, esc, icon, localISO, namesOf, shiftDate} from './ui.js';
import {openEditor} from './editor.js';
import {openBackup} from './backup.js';

const main=document.querySelector('#main'), toast=document.querySelector('#toast');
const navs={journal:['手账','book-open'],friends:['牌友','users-round'],report:['统计','chart-no-axes-column-increasing']};
const titles={journal:'我的手账',friends:'我的牌友',report:'输赢统计'};
const today=()=>localISO(new Date());
const state={today:today(),month:today().slice(0,7),date:null,filter:'all',limit:30,allPending:false,query:'',friend:'',seat:'all',sort:'count',anchor:today(),unit:'month'};
let book=emptyBook(),readError='',store=null,offlineReady=false,noticeTimer;
function load(){try{store=window.localStorage;book=readBook(store);readError='';}catch(e){readError=e.message||'本机账本无法读取';}}
load();
function route(){const [tab,name]=location.hash.slice(1).split('/');state.friend='';if(tab==='friends'&&name){try{state.friend=decodeURIComponent(name);}catch{}}return Object.hasOwn(navs,tab)?tab:'journal';}
function announce(message){toast.textContent=message;toast.classList.add('visible');clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>toast.classList.remove('visible'),3000);}
function render(){
  state.today=today();const tab=route();
  document.title=`${titles[tab]} · 雀迹`;
  const nav=Object.entries(navs).map(([key,[label,i]])=>`<a href="#${key}" ${key===tab?'aria-current="page"':''}>${icon(i,21)}<span>${label}</span></a>`).join('');
  for(const el of document.querySelectorAll('.desktop-nav,.mobile-nav'))el.innerHTML=nav;
  let secondary=cnDate(state.today,{year:'numeric',month:'long',day:'numeric',weekday:'long'});
  if(tab==='friends')secondary=`${namesOf(book.records).length} 位牌友`;
  if(tab==='report')secondary='按实际打牌日期汇总';
  main.innerHTML=`<div class="page-head"><div><h1>${titles[tab]}</h1><p>${esc(secondary)}</p></div><button type="button" class="primary new-entry" id="new-record" data-action="new">${icon('plus',18)}记一场</button></div>${readError?`<div class="read-error" role="alert"><strong>本机账本暂时无法读取。</strong><p>${esc(readError)}</p><button data-action="backup" type="button">备份与恢复</button></div>`:tab==='journal'?journal(book.records,state):tab==='friends'?friends(book.records,state):report(book.records,state)}`;
}
function edit(trigger,id){
  if(readError){backup(trigger);return;}
  const record=id?book.records.find(r=>r.id===id):null;
  if(id&&!record){load();render();announce('这场牌局已不存在');return;}
  const base=book;
  openEditor({book:base,record,date:!record&&route()==='journal'&&state.date?state.date:today(),trigger,
    onSave(r){const next=writeBook(store,upsert(base,r),base);book=next;
      if(!record&&route()==='journal'){state.month=r.date.slice(0,7);if(state.date)state.date=r.date;state.filter='all';state.allPending=false;}
      render();announce(r.net===null?'已留桌，散场后可结算':record?'本场记录已更新':'已记下这一场');},
    onDelete(deleteID){book=writeBook(store,removeRecord(base,deleteID),base);render();announce('已删除本场记录');}
  });
}
function backup(trigger){
  const base=book,initialError=readError;let raw=null;if(initialError&&store){try{raw=store.getItem(STORAGE_KEY);}catch{}}
  openBackup({book:base,getCurrentBook:()=>readBook(store),readError:initialError,raw,offlineReady,trigger,onMessage:announce,onRestore(next){
    if(initialError){if(!store)throw Error('本机存储不可用，请检查浏览器权限');if(store.getItem(STORAGE_KEY)!==raw)throw Error('账本已经更改，请重新打开后恢复');const valid=validateBook(next);store.setItem(STORAGE_KEY,JSON.stringify(valid));book=valid;readError='';}
    else book=writeBook(store,next,base);
    state.date=null;state.filter='all';state.allPending=false;state.limit=30;render();announce('账本已恢复');
  }});
}
const safeDate=date=>typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&date>='0001-01-01'&&date<='9999-12-31';
function moveMonth(step){const next=shiftDate(state.month+'-01','month',step);if(!safeDate(next))return;state.month=next.slice(0,7);state.date=null;state.allPending=false;state.limit=30;}
function selectDay(date){if(!safeDate(date))return;state.date=date;state.month=date.slice(0,7);state.allPending=false;state.filter='all';state.limit=30;}
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-action]');if(!b||b.closest('dialog'))return;const a=b.dataset.action;
  if(a==='new'||a==='edit'){edit(b,b.dataset.id);return;}
  if(a==='backup'){backup(b);return;}
  if(a==='month-back'||a==='month-forward')moveMonth(a==='month-back'?-1:1);
  else if(a==='day'){if(state.date===b.dataset.date){state.date=null;}else selectDay(b.dataset.date);}
  else if(a==='today'){selectDay(today());}
  else if(a==='clear-filter'){state.date=null;state.allPending=false;state.filter='all';state.limit=30;}
  else if(a==='all-pending'){state.allPending=true;state.limit=30;}
  else if(a==='more')state.limit+=30;
  else if(a==='friend'){location.hash=b.dataset.name?'friends/'+encodeURIComponent(b.dataset.name):'friends';return;}
  else if(a==='unit')state.unit=b.dataset.unit;
  else if(a==='report-move'){const next=shiftDate(state.anchor,state.unit,Number(b.dataset.step));if(safeDate(next))state.anchor=next;}
  else if(a==='report-today')state.anchor=today();
  else if(a==='show-day'){selectDay(b.dataset.date);location.hash='journal';return;}
  else return;
  render();
  if(a==='day'&&state.date&&window.matchMedia('(max-width:760px)').matches){
    const section=main.querySelector('.records-section');section.setAttribute('tabindex','-1');section.focus({preventScroll:true});section.scrollIntoView({block:'start'});return;
  }
  if(a==='day'||a==='month-back'||a==='month-forward'||a==='unit'||a==='report-move'){
    const target=[...main.querySelectorAll('[data-action]')].find(x=>x.dataset.action===a&&['date','unit','step'].every(key=>x.dataset[key]===b.dataset[key]));target?.focus({preventScroll:true});
  }
});
document.addEventListener('change',e=>{const f=e.target.dataset.field;if(f==='filter'){state.filter=e.target.value;state.limit=30;state.allPending=false;render();}else if(f==='report-date'&&safeDate(e.target.value)){state.anchor=e.target.value;render();}else if(f==='friend-seat'||f==='friend-sort'){state[f==='friend-seat'?'seat':'sort']=e.target.value;render();}});
function search(e){if(e.target.dataset.field!=='friend-query'||e.isComposing)return;const text=e.target.value,at=e.target.selectionStart;state.query=text;render();const n=main.querySelector('[data-field="friend-query"]');if(n){n.focus({preventScroll:true});if(at!==null)n.setSelectionRange(at,at);}}
document.addEventListener('input',search);document.addEventListener('compositionend',search);
window.addEventListener('hashchange',()=>{render();window.scrollTo(0,0);main.focus({preventScroll:true});});
window.addEventListener('storage',e=>{if(e.key===STORAGE_KEY||e.key===null){load();render();announce('已同步此设备其他页面的更改');}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&today()!==state.today)render();});
render();
if('serviceWorker' in navigator && window.isSecureContext){navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(()=>navigator.serviceWorker.ready).then(()=>{offlineReady=true;}).catch(()=>{offlineReady=false;});}
