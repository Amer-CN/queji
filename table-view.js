import {invoke} from './core.js';
import {esc,icon,cnDate,money,shortMoney,periods,historyRows,resultKey,seats as positions} from './ui.js';
import {stats} from './ledger.js';
const sexMark={male:'♂',female:'♀'};
export const periodName=p=>p==='unknown'||!periods[p]?'时段未记':periods[p]+'场';
const amountClass=n=>({pending:'pending',loss:'loss',win:'win',draw:'draw'}[resultKey(n)]);
export function lastTrio(records){return invoke('query.lastTrio',{records});}
export function gameRow(r){const people=[...Object.entries(r.seats).filter(([,n])=>n).map(([k,n])=>positions[k]+' '+n),...(r.unseated||[]).map(n=>'同桌 '+n)];
 return `<li><button type="button" class="record-row" data-action="edit" data-id="${esc(r.id)}"><span class="rec-date"><b>${r.date.slice(-2)}</b><small>${Number(r.date.slice(5,7))}月</small></span><span class="rec-text"><strong>${periodName(r.period)}</strong><small>${esc(people.join(' · ')||'牌友未记')}</small>${r.note?`<small class="row-note">${esc(r.note)}</small>`:''}</span><span class="rec-net ${amountClass(r.net)}">${r.net===null?'待结算':shortMoney(r.net)}${r.net===0?'<small>平</small>':''}</span>${icon('chevron-right',16)}</button></li>`}

function monthLine(records,month){
 const s=stats(records.filter(r=>r.date.startsWith(month+'-')));
 const link=`<span class="home-month-go">复盘 ${icon('chevron-right',16)}</span>`;
 if(!s.settled&&!s.pending)return `<button type="button" class="home-month empty-month-home" data-action="month-report"><span>本月还没有牌局</span>${link}</button>`;
 const net=s.settled?(s.net===0?money(0):shortMoney(s.net)):'—';
 return `<button type="button" class="home-summary" data-action="month-report"${net.length>10?' data-wide="true"':''}>
   <span class="hs-side"><b>${Number(month.slice(5))}月净额</b><small>已结 ${s.settled} 场</small></span>
   <span class="hs-net ${amountClass(s.settled?s.net:null)}">${net}${s.settled?'<small>元</small>':''}</span>${link}</button>`;
}

function seat(key,spot,trio,byName){
 const name=trio[key],label=positions[key],gender=byName.get(name)?.gender;
 const marker=gender?`<i class="seat-sex" aria-hidden="true">${sexMark[gender]}</i>`:'';
 const content=name?`<button type="button" class="seat-tap" data-action="seat-records" data-seat="${key}" aria-label="查看${label} ${esc(name)}的记录">
    <span class="seat-position">${label}${marker}</span><span class="seat-identity"><b class="seat-name">${esc(name)}</b></span>
   </button><button type="button" class="seat-edit" data-action="choose-seat" data-seat="${key}" aria-label="换${label}" title="换人">${icon('chevron-down',16)}</button>`:
   `<button type="button" class="seat-tap seat-empty" data-action="choose-seat" data-seat="${key}" aria-label="${label}，点击选择牌友"><b>${icon('plus',15)}${label}</b></button>`;
 return `<div class="table-seat seat-${spot}">${content}</div>`;
}

function board(today,trio,companions,people){
 const byName=new Map(people.map(p=>[p.name,p]));
 const occupied=Object.values(trio).some(Boolean)||companions.length>0;
 const longNames=Object.keys(positions).filter(k=>[...(trio[k]||'')].length>(k==='opposite'?10:6));
 const hint=longNames.length?longNames.map(k=>`${positions[k]} ${esc(trio[k])}`).join('、'):
   occupied?'点名字查记录，点箭头换人':'点座位选牌友，可留空';
 const action=occupied?'<button type="button" class="text-button" data-action="reset-seats">清空</button>':
   `<button type="button" class="text-button" data-action="choose-unseated">只记同桌 ${icon('chevron-right',14)}</button>`;
 const date=cnDate(today,{month:'long',day:'numeric'})+'　'+cnDate(today,{weekday:'short'});
 return `<header class="table-title"><h1>本场座位</h1><time datetime="${esc(today)}">${date}</time></header>
  <section class="seat-world" aria-label="本场座位"><div class="table-felt" aria-hidden="true"><span class="felt-tiles"><i class="t-zhong">中</i><i class="t-fa">發</i><i class="t-bai"></i></span></div>
   ${seat('opposite','north',trio,byName)}${seat('up','west',trio,byName)}${seat('down','east',trio,byName)}<span class="seat-self">我</span>
  </section><div class="seat-hint"><span>${hint}</span>${action}</div>
  ${companions.length?`<section class="home-companions" aria-label="座次不详的同桌"><p>${companions.map(esc).join(' · ')}</p><button type="button" class="text-button" data-action="choose-unseated">编辑同桌名单</button></section>`:''}`;
}

function pendingLine(rows,today){
 if(!rows.length)return '';
 const first=rows[0],single=rows.length===1;
 const date=cnDate(first.date,first.date.slice(0,4)===today.slice(0,4)?undefined:{year:'numeric',month:'long',day:'numeric'});
 const action=single?`data-action="edit" data-id="${esc(first.id)}"`:'data-action="home-pending"';
 return `<button type="button" class="pending-line" ${action}>${icon('hourglass',20)}<span><b>${rows.length} 场待结</b><small>${date} · ${periods[first.period]||'时段未记'}</small></span><span class="settle">${single?'去结算':'查看待结'} ${icon('chevron-right',16)}</span></button>`;
}

export function tableDashboard(records,state,people=[]){
 const today=state.today||state.month+'-01',month=state.month||today.slice(0,7);
 const pending=historyRows(records,null,null,'pending');
 return `<div class="table-page">${board(today,state.tableTrio||{},state.tableCompanions||[],people)}
   <button type="button" class="primary table-add" data-action="new">${icon('plus',18)}记一场</button>
   ${pendingLine(pending,today)}${monthLine(records,month)}</div>`;
}

function pickerForm(people,{seat,current='',currentId='',selected=[],selectedIds=[]}){
 const active=people.filter(person=>!person.archived),byName=new Map(active.map(person=>[person.name,person])),byId=new Map(people.map(person=>[person.id,person]));
 const selectedArchived=new Map(selectedIds.map((id,index)=>[selected[index],byId.get(id)]).filter(([name,person])=>name&&person?.archived&&person.name===name));
 const staleNames=new Set(selectedIds.flatMap((id,index)=>{const oldName=selected[index],person=byId.get(id);return oldName&&!byName.has(oldName)&&person&&!person.archived&&person.name!==oldName?[oldName]:[]}));
 const names=[...new Set([...selected.filter(name=>!selectedArchived.has(name)),...byName.keys(),...selectedArchived.keys()])];
 const currentPerson=byId.get(currentId)||byName.get(current)||selectedArchived.get(current),gender=currentPerson?.gender||'';
 const choice=(value,label)=>`<label class="qe-choice"><input type="radio" name="gender" value="${value}" ${gender===value?'checked':''}><span>${label}</span></label>`;
 const options=names.map(name=>{
   const person=byName.get(name)||selectedArchived.get(name),g=person?.gender,id=person?.id,pressed=seat?(id?id===currentId:name===current):selectedIds.length?(id?selectedIds.includes(id):false):selected.includes(name),archived=Boolean(person?.archived);
   return `<button type="button" data-action="${seat?'select-seat':'toggle-unseated'}" ${seat?`data-seat="${seat}"`:''} data-person="${esc(name)}" ${id?`data-person-id="${esc(id)}"`:''} aria-pressed="${pressed}" ${staleNames.has(name)?'disabled title="牌友已改名，请重新打开编辑"':''}><span>${esc(name)}</span>${g?`<small>${g==='male'?'男':'女'}</small>`:''}${archived?'<small>已归档</small>':''}</button>`;
 }).join('');
 const nameRow=`<div class="picker-name-row"><label class="qe-field">${names.length?'或者新建':'名字'}<input name="name" maxlength="30" autocomplete="off" placeholder="输入名字" value="${esc(current)}"></label>${names.length?'<button type="button" data-action="open-picker-list">选已有牌友</button>':''}</div>`;
 const genderChoices=`<div class="qe-choices seat-gender" role="group" aria-label="性别">${choice('male','男')}${choice('female','女')}${choice('','不记')}</div>`;
 const links=seat?`<button type="button" class="text-button" data-action="unseated-mode">记不清座位？只记谁在桌上 ›</button><button type="button" class="text-button picker-clear" data-action="select-seat" data-seat="${seat}" data-person="">清空这个座位</button>`:selected.length?'<button class="text-button picker-clear" type="button" data-action="clear-unseated">清空座次不详名单</button>':'';
 const existing=`<section class="picker-existing-view" hidden><div class="picker-list-head"><b tabindex="-1">${seat?'选择已有牌友':'选择同桌牌友'}</b><button type="button" data-action="back-to-picker-new">返回输入</button></div><label class="qe-field picker-search">搜索牌友<input type="search" data-field="picker-query" placeholder="输入昵称搜索" autocomplete="off"></label><div class="seat-list picker-search-results">${options}</div><p class="picker-no-match" hidden>没有找到匹配的牌友</p><p class="picker-error" data-form-error role="alert"></p>${seat?'':'<button class="primary" type="submit">确定已选牌友</button>'}</section>`;
 return `<dialog class="seat-picker" aria-labelledby="picker-title"><form method="dialog" ${seat?`data-seat-form="${seat}"`:'data-unseated-form'}><header><h2 id="picker-title" tabindex="-1">${seat?'选择'+positions[seat]:'同桌有谁'}</h2><button type="button" data-action="close-picker" aria-label="关闭" title="关闭">${icon('x',20)}</button></header>${seat?'':'<p>可多选，和已定座的牌友合计最多三位。</p>'}<section class="picker-new-view">${nameRow}<p class="picker-error" data-form-error role="alert"></p>${genderChoices}<button class="primary" type="submit">确定</button>${links}</section>${existing}</form></dialog>`;
}
export function unseatedChoices(people,selected=[],selectedIds=[]){return pickerForm(people,{selected,selectedIds})}
export function seatChoices(people,seat,current='',currentId=''){return pickerForm(people,{seat,current,currentId})}
