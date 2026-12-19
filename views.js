import {stats} from './ledger.js';
import {invoke} from './core.js';
import {calendarCells,cnDate,cnMonth,esc,historyRows,ib,icon,money,periods,resultKey,seats,shortMoney} from './ui.js';
export {friends,report} from './insights.js';

const tick = (label,n,cls) => `<div class="outcome-count"><span class="count-sign ${cls}">${label}</span><b>${n}</b><span class="count-unit">场</span></div>`;
function monthCover(records,state){
  const s=invoke('query.report',{records,anchor:state.month+'-01',unit:'month'}).stats;const large=Math.abs(s.net)>99999999,hasActivity=s.settled>0||s.pending>0;
  if(!hasActivity)return `<section class="cover empty-month-cover" aria-label="${cnMonth(state.month)}牌局概览"><div class="cover-head"><div class="cover-intro"><div class="cover-period"><span class="date-stamp">${state.month.replace('-',' / ')}</span><span class="cover-hair"></span></div><h2 class="balance-label">本月牌局</h2></div><div class="cover-art" aria-hidden="true"></div></div><p class="cover-empty">本月还没有牌局</p></section>`;
  return `<section class="cover" aria-label="${cnMonth(state.month)}输赢总览">
    <div class="cover-head"><div class="cover-intro"><div class="cover-period"><span class="date-stamp">${state.month.replace('-',' / ')}</span><span class="cover-hair"></span></div>
    <h2 class="balance-label">${state.month===state.today.slice(0,7)?'本月':'当月'}净输赢</h2></div><div class="cover-art" aria-hidden="true"></div></div>
    <p class="balance month-total ${large?'long-balance':''}">${s.pending&&!s.settled?'<span aria-label="暂无已结算金额">—</span>':`<span class="currency">¥</span><span>${money(s.net)}</span>`}</p>
    <div class="cover-counts cover-outcome-bar" aria-label="本月结果统计">${tick('赢',s.wins,'win')}${tick('输',s.losses,'loss')}${tick('平',s.draws,'draw')}</div>
  </section>`;
}

const markName=(cell)=>!cell.count?'':cell.settled===0?'pending':resultKey(cell.net);
function calendar(records,state){
  const cells=calendarCells(state.month,records);
  return `<section class="calendar-section" aria-label="牌局日历"><div class="section-title"><h2>${icon('calendar-days',19)}牌局日历</h2><button type="button" class="text-button" data-action="today">今天</button></div>
    <div class="calendar-panel"><div class="cal-top"><strong>${cnMonth(state.month)}</strong><div class="cal-nav">${ib('month-back','chevron-left','上个月')}${ib('month-forward','chevron-right','下个月')}</div></div>
    <div class="cal-grid"><div class="cal-week" aria-hidden="true">${[...'一二三四五六日'].map(x=>`<span>${x}</span>`).join('')}</div><div class="cal-days">${cells.map(c=>{
      if(c.date.length!==10||c.date<'0001-01-01')return '<span></span>';
      const kind=markName(c),today=c.date===state.today,selected=state.date===c.date;
      const describe=`${c.date}${today?' 今天':''}，${c.settled}场已结算${c.settled?'，净额'+money(c.net):''}${c.pending?'，'+c.pending+'场待结算':''}`;
       return `<button type="button" class="cal-day ${c.inMonth?'':'other-month'} ${today?'today':''} ${selected?'selected':''}" data-action="day" data-date="${c.date}" aria-pressed="${selected}" ${today?'aria-current="date"':''} aria-label="${esc(describe)}"><span>${c.day}</span>${kind?`<small class="cal-amount ${kind}">${c.settled?shortMoney(c.net):'待结'}${c.pending&&c.settled?'·':''}</small>`:''}</button>`;
     }).join('')}</div></div><p class="legend">金额为当日净额；「·」表示另有待结算牌局。</p></div></section>`;
}

function row(r){
  const kind=resultKey(r.net), known=Object.entries(seats).filter(([pos])=>r.seats[pos]).map(([pos,label])=>`${label} ${esc(r.seats[pos])}`);
  if(r.unseated?.length)known.push(`同桌 ${r.unseated.map(esc).join('、')}`);
  const person=known.join('<span class="sep">·</span>');
  const mon=+r.date.slice(5,7);const day=r.date.slice(-2);
  return `<li><button class="record-row" type="button" data-action="edit" data-id="${esc(r.id)}" id="rec-${esc(r.id)}"><time class="rec-date" datetime="${esc(r.date)}"><b>${day}</b><small>${mon}月</small></time><span class="rec-text"><strong>${r.period==='unknown'||!periods[r.period]?'时段未记':periods[r.period]+'场'}</strong><small class="record-summary">${person||'未记牌友'}</small>${r.note?`<small class="row-note">${esc(r.note)}</small>`:''}</span><span class="rec-net rec-status ${kind}">${r.net===null?'待结算':shortMoney(r.net)}${r.net===0?'<small>打平</small>':''}</span>${icon('chevron-right',16)}</button></li>`;
}
function entries(records,state){
  const global=state.allPending;const rows=historyRows(records,global?null:state.month,global?null:state.date,global?'pending':state.filter);
  const filtered=!!(global||state.date||state.filter!=='all');
  const subtitle=global?'所有月份的待结算场次':state.date?cnDate(state.date):cnMonth(state.month);
  const dayNet=state.date&&!global?stats(rows):null;
  return `<section class="records-section" aria-label="牌局记录"><div class="section-title"><h2>${icon('book-open-text',20)}牌局记录</h2><label class="filter-select">${icon('list-filter',16)}<select data-field="filter" aria-label="筛选输赢结果">${[['all','全部结果'],['win','只看赢场'],['loss','只看输场'],['draw','只看打平'],['pending','待结算']].map(([v,l])=>`<option value="${v}" ${(global?'pending':state.filter)===v?'selected':''}>${l}</option>`).join('')}</select>${icon('chevron-down',12)}</label></div>
    <div class="list-scope"><span>${subtitle}<i>·</i>${rows.length} 场${dayNet?.settled?`<i>·</i>净额 ${shortMoney(dayNet.net)} 元`:''}</span>${filtered?'<button class="scope-clear" data-action="clear-filter" type="button">清除筛选</button>':''}</div>
    ${rows.length?`<ul class="records">${rows.slice(0,state.limit).map(row).join('')}</ul>${rows.length>state.limit?`<button class="more" type="button" data-action="more">再看 ${Math.min(30,rows.length-state.limit)} 场 ${icon('chevron-down',15)}</button>`:''}`:`<div class="empty-entry"><div class="empty-mark" aria-hidden="true"><span></span><span>${icon('pencil-line',23)}</span></div><h3>${filtered?'没有符合条件的牌局':'还没有牌局'}</h3><p>${filtered?'当前日期或结果下暂无记录。':'这一页，等你的第一场。'}</p>${filtered?'<button class="empty-link" type="button" data-action="clear-filter">查看本月记录</button>':`<button class="empty-link" type="button" data-action="new">记下第一场 ${icon('arrow-right',15)}</button>`}</div>`}</section>`;
}
export function journal(records,state){
  const pending=historyRows(records,null,null,'pending');
  const p=pending[0];
  return `<div class="journal-view">${monthCover(records,state)}${p?`<section class="pending-line"><span class="pending-icon">${icon('hourglass',19)}</span><span><b>共 ${pending.length} 场待结算${(n=>n?`（本月 ${n} 场）`:'')(pending.filter(r=>String(r.date).slice(0,7)===state.today.slice(0,7)).length)}</b><small>${cnDate(p.date)} · ${p.period==='unknown'||!periods[p.period]?'时段未记':periods[p.period]+'场'}</small></span><div>${pending.length>1?'<button class="text-button" data-action="all-pending" type="button">查看全部</button>':''}<button class="settle" data-action="edit" data-id="${esc(p.id)}" type="button">去结算 ${icon('arrow-right',14)}</button></div></section>`:''}
   <div class="journal-grid">${entries(records,state)}${calendar(records,state)}</div></div>`;
}
