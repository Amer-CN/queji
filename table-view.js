import {invoke} from './core.js';
import {esc,icon,cnDate,money,shortMoney,periods,historyRows,resultKey} from './ui.js';
import {stats} from './ledger.js';
const positions={up:'上家',opposite:'对家',down:'下家'};
const sexMark={male:'♂',female:'♀'};
export const periodName=p=>p==='unknown'||!periods[p]?'时段未记':periods[p]+'场';
const amountClass=n=>({pending:'pending',loss:'loss',win:'win',draw:'draw'}[resultKey(n)]);
export function lastTrio(records){return invoke('query.lastTrio',{records});}
export function defaultTrio(records){const pending=historyRows(records,null,null,'pending'),ordered=historyRows(records,null),s=(pending[0]||ordered[0])?.seats||{};return {up:s.up||'',opposite:s.opposite||'',down:s.down||''}}
export function gameRow(r){const people=[...Object.entries(r.seats).filter(([,n])=>n).map(([k,n])=>positions[k]+' '+n),...(r.unseated||[]).map(n=>'同桌 '+n)];
 return `<li><button type="button" class="record-row" data-action="edit" data-id="${esc(r.id)}"><span class="rec-date"><b>${r.date.slice(-2)}</b><small>${Number(r.date.slice(5,7))}月</small></span><span class="rec-text"><strong>${periodName(r.period)}</strong><small>${esc(people.join(' · ')||'牌友未记')}</small>${r.note?`<small class="row-note">${esc(r.note)}</small>`:''}</span><span class="rec-net ${amountClass(r.net)}">${r.net===null?'待结算':shortMoney(r.net)}${r.net===0?'<small>平</small>':''}</span>${icon('chevron-right',16)}</button></li>`}

function monthLine(records,month){
 const rep=invoke('query.report',{records,anchor:month+'-01',unit:'month'}),s=rep.stats,gw=rep.grossWins.total,gl=rep.grossLosses.total;
 if(!s.settled&&!s.pending)return `<button type="button" class="home-month empty-month-home" data-action="month-report"><span class="empty-month-copy"><b>本月牌局</b><small>本月还没有牌局</small></span><span class="home-month-go">复盘 ${icon('chevron-right',14)}</span></button>`;
 return `<section class="home-summary"><div class="hs-top"><div><p class="hs-label">${Number(month.slice(5,7))}月 · 本人净额</p><p class="hs-net ${amountClass(s.settled?s.net:null)}">${s.settled?shortMoney(s.net):'—'}<small>元</small></p></div><div class="hs-side"><span>已结 <b>${s.settled}</b> 场</span>${s.pending?`<button type="button" class="hs-pending" data-action="home-pending">待结 ${s.pending} 场</button>`:''}</div></div><div class="hs-count-bar"><div class="result-strip" role="list" aria-label="本月结果分类">${[['win','赢',s.wins,gw],['loss','输',s.losses,-gl],['draw','平',s.draws,null]].map(([kind,label,count,amount])=>`<span class="result-cell ${kind}" role="listitem" aria-label="${label} ${count} 场${amount?` ${shortMoney(amount)}`:''}"><b class="result-label">${label}</b><b class="result-value">${count}</b><small>场</small>${amount?`<span class="result-amount">${shortMoney(amount)}</span>`:''}</span>`).join('')}${s.pending?`<span class="result-cell pending" role="listitem" aria-label="待结 ${s.pending} 场"><b class="result-label">待结</b><b class="result-value">${s.pending}</b><small>场</small></span>`:''}</div><button type="button" class="home-month-go" data-action="month-report">复盘 ${icon('chevron-right',14)}</button></div></section>`;
}
function seatPanel(records,trio,focus){
 if(!focus||!trio[focus])return '';
 const name=trio[focus],rows=invoke('query.filterFriend',{records,name,seat:focus}),s=stats(rows);
 const head=`<header class="sp-head"><h2>${esc(name)} · ${positions[focus]}</h2><button type="button" class="text-button" data-action="friend-records" data-person="${esc(name)}" data-seat="${focus}">全部牌局</button></header>`;
 if(!rows.length)return `<section class="seat-panel">${head}<p class="sp-empty">${esc(name)}还没有坐${positions[focus]}的记录。</p></section>`;
 return `<section class="seat-panel">${head}<p class="sp-sum"><span>${s.settled}场已结${s.pending?`，${s.pending}场待结`:''}</span><b class="${amountClass(s.settled?s.net:null)}">${s.settled?shortMoney(s.net):'—'}</b></p><ul class="records">${rows.slice(0,5).map(gameRow).join('')}</ul></section>`;
}
function board(trio,byName,focus){
 const mark=n=>{const g=byName.get(n)?.gender;return g?`<i class="seat-sex" aria-label="${g==='male'?'男':'女'}">${sexMark[g]}</i>`:''};
 const seat=(k,spot)=>trio[k]?`<div class="table-seat seat-${spot}"><button type="button" class="seat-tap" data-action="seat-records" data-seat="${k}" aria-pressed="${focus===k}" aria-label="查看${positions[k]} ${esc(trio[k])}的记录"><span>${positions[k]}</span><span class="seat-identity"><b class="seat-name">${esc(trio[k])}</b>${mark(trio[k])}</span></button><button type="button" class="seat-edit" data-action="choose-seat" data-seat="${k}" aria-label="换${positions[k]}" title="换人">${icon('chevron-down',16)}</button></div>`:`<div class="table-seat seat-${spot}"><button type="button" class="seat-tap seat-empty" data-action="choose-seat" data-seat="${k}" aria-label="${positions[k]}，点击选择牌友"><b>${positions[k]}</b></button></div>`;
 return `<header class="table-title"><h1>本场座位</h1></header><section class="seat-world" aria-label="本场座位"><div class="table-felt" aria-hidden="true"><span class="felt-tiles"><i class="t-zhong">中</i><i class="t-fa">發</i><i class="t-bai"></i></span></div>${[['opposite','north'],['up','west'],['down','east']].map(([k,spot])=>seat(k,spot)).join('')}<span class="seat-self">我</span></section>${Object.values(trio).some(Boolean)?'<p class="seat-hint">点名字查记录，点旁边的箭头换人。</p>':''}`;
}
function companionPanel(names=[]){return names.length?`<section class="home-companions" aria-label="座次不详的同桌"><h2>座次不详的同桌</h2><p>${names.map(esc).join(' · ')}</p><button type="button" class="text-button" data-action="choose-unseated">编辑同桌名单</button></section>`:''}
function panelIds(records,trio,focus){if(!focus||!trio[focus])return new Set();return new Set(invoke('query.filterFriend',{records,name:trio[focus],seat:focus}).slice(0,5).map(r=>r.id))}
function todayTable(records,today,hide=new Set()){
 const all=historyRows(records,null,today);if(!all.length)return '';
 const rows=all.filter(r=>!hide.has(r.id)),s=stats(all);
 return `<section class="home-today"><h2>今天这桌 <small>· ${all.length} 场${s.settled?` · <b class="${amountClass(s.net)}">${shortMoney(s.net)}</b>`:''}</small></h2>${rows.length?`<ul class="records">${rows.map(gameRow).join('')}`+'</ul>':'<p class="today-shown">本日记录已在上方座位明细中显示。</p>'}</section>`;
}
function pendingLine(pending,today){
 if(!pending.length)return '';const n=pending.filter(r=>String(r.date).slice(0,7)===today.slice(0,7)).length,p=pending[0];
 return `<section class="pending-line"><span class="pending-icon">${icon('hourglass',20)}</span><span><b>共 ${pending.length} 场待结算${n?`（本月 ${n} 场）`:''}</b><small>${cnDate(p.date)} · ${periodName(p.period)}</small></span><div><button class="settle" data-action="${pending.length===1?'edit':'home-pending'}" data-id="${esc(p.id)}">${pending.length===1?'去结算':'查看待结'} ${icon('chevron-right',16)}</button></div></section>`;
}
export function tableDashboard(records,state,people=[],presets=[]){
 const today=state.today||state.month+'-01',month=state.month||today.slice(0,7);
 const pending=historyRows(records,null,null,'pending'),byName=new Map(people.map(p=>[p.name,p]));
 const trio=state.tableTrio||defaultTrio(records);
 const focus=state.seatFocus&&trio[state.seatFocus]?state.seatFocus:null;
 return `<div class="table-page">${board(trio,byName,focus)}${monthLine(records,month)}${companionPanel(state.tableCompanions||[])}${seatPanel(records,trio,focus)}${todayTable(records,today,panelIds(records,trio,focus))}${pendingLine(pending,today)}<button type="button" class="primary table-add" data-action="new">${icon('plus',18)}记一场</button></div>`;
}
export function unseatedChoices(people,selected=[]){
 const active=people.filter(p=>!p.archived),byName=new Map(active.map(p=>[p.name,p])),names=[...new Set([...selected,...active.map(p=>p.name)])];
 const radio=(v,l)=>`<label class="qe-choice"><input type="radio" name="gender" value="${v}" ${v===''?'checked':''}><span>${l}</span></label>`;
 return `<dialog class="seat-picker" aria-labelledby="picker-title"><form method="dialog" data-unseated-form><header><h2 id="picker-title">同桌有谁</h2><button type="button" data-action="close-picker" aria-label="关闭" title="关闭">${icon('x',20)}</button></header><p>想不起谁坐哪？选出同桌的人就行，最多三位，不会猜座位。</p>${names.length?`<p class="picker-label">点选同桌</p><div class="seat-list">${names.map(n=>{const g=byName.get(n)?.gender;return `<button type="button" data-action="toggle-unseated" data-person="${esc(n)}" aria-pressed="${selected.includes(n)}">${esc(n)}${g?' '+sexMark[g]:''}</button>`}).join('')}</div>`:''}<label class="qe-field">或者新建<input name="name" maxlength="30" autocomplete="off" placeholder="输入名字"></label><div class="qe-choices seat-gender" role="group" aria-label="性别">${radio('male','男')}${radio('female','女')}${radio('','不记')}</div><p class="picker-error" data-form-error role="alert"></p><button class="primary" type="submit">确定</button>${selected.length?'<button class="text-button picker-clear" type="button" data-action="clear-unseated">清空座次不详名单</button>':''}</form></dialog>`;
}
export function seatChoices(people,seat,current=''){
 const active=people.filter(p=>!p.archived),cur=active.find(p=>p.name===current);
 const radio=(v,l)=>`<label class="qe-choice"><input type="radio" name="gender" value="${v}" ${(cur?.gender||'')===v?'checked':''}><span>${l}</span></label>`;
 return `<dialog class="seat-picker" aria-labelledby="picker-title"><form method="dialog" data-seat-form="${seat}"><header><h2 id="picker-title">${positions[seat]}</h2><button type="button" data-action="close-picker" aria-label="关闭" title="关闭">${icon('x',20)}</button></header>${active.length?`<p class="picker-label">常一起打的</p><div class="seat-list">${active.map(p=>`<button type="button" data-action="select-seat" data-seat="${seat}" data-person="${esc(p.name)}" aria-pressed="${p.name===current}">${esc(p.name)}${p.gender?' '+sexMark[p.gender]:''}</button>`).join('')}</div>`:''}<label class="qe-field">${active.length?'或者新建':'名字'}<input name="name" maxlength="30" autocomplete="off" placeholder="输入名字" value="${esc(current)}"></label><div class="qe-choices seat-gender" role="group" aria-label="性别">${radio('male','男')}${radio('female','女')}${radio('','不记')}</div><p class="picker-error" data-form-error role="alert"></p><button class="primary" type="submit">确定</button><button type="button" class="text-button" data-action="unseated-mode">记不清座位？只记谁在桌上 ›</button><button type="button" class="text-button picker-clear" data-action="select-seat" data-seat="${seat}" data-person="">清空这个座位</button></form></dialog>`}
