import {stats} from './ledger.js';
import {invoke} from './core.js';
import {calendarCells,cnDate,cnMonth,esc,historyRows,ib,icon,money,periods,resultKey,seats,shortMoney,toDate} from './ui.js';
export {friends,report} from './insights.js';

function monthCover(records,{month}){
  const s=invoke('query.report',{records,anchor:month+'-01',unit:'month'}).stats;
  if(!s.settled&&!s.pending)return `<section class="cover empty-month-cover" aria-label="${cnMonth(month)}牌局概览"><p class="cover-empty">本月还没有牌局</p></section>`;
  const outcomes=[['赢',s.wins,'win'],['输',s.losses,'loss'],['平',s.draws,'draw'],['待结',s.pending,'pending']];
  return `<section class="cover" aria-label="${cnMonth(month)}输赢总览">
    <h2 class="balance-label">本人净额 · 已结 ${s.settled} 场</h2>
    <p class="balance month-total ${s.net<0?'loss':''} ${Math.abs(s.net)>99999999?'long-balance':''}">${s.settled?`<span>${money(s.net)}</span><small>元</small>`:'<span aria-label="暂无已结算金额">—</span>'}</p>
    <div class="cover-counts cover-outcome-bar" aria-label="本月结果统计">${outcomes.map(([label,n,kind])=>`<div class="outcome-count"><span class="${kind}">${label} <b>${n}</b></span></div>`).join('')}</div>
  </section>`;
}

function calendar(records,state){
  const cells=calendarCells(state.month,records);
  const notes=new Map((state.noPlayDays||[]).map(day=>[day.date,day]));
  return `<section class="calendar-section" aria-label="牌局日历"><div class="calendar-panel">
    <div class="cal-week" aria-hidden="true">${[...'一二三四五六日'].map(x=>`<span>${x}</span>`).join('')}</div><div class="cal-days">${cells.map(c=>{
      if(c.date.length!==10||c.date<'0001-01-01')return '<span></span>';
      const kind=c.settled?resultKey(c.net):'pending',today=c.date===state.today,selected=state.date===c.date;
      const note=notes.get(c.date);
      const describe=note?c.date+'，这天没打'+(note.reason?'，'+note.reason:''):`${c.date}${today?' 今天':''}，${c.settled}场已结算${c.settled?'，净额'+money(c.net):''}${c.pending?'，'+c.pending+'场待结算':''}`;
      const amount=c.settled?shortMoney(c.net):'待结';
      const caption=amount;
      return `<button type="button" class="cal-day ${c.inMonth?'':'other-month'} ${today?'today':''} ${selected?'selected':''}" data-action="day" data-date="${c.date}" aria-pressed="${selected}" ${today?'aria-current="date"':''} aria-label="${esc(describe)}" title="${esc(describe)}"><span>${c.day}</span>${c.count?`<small class="cal-amount ${kind}">${caption}${c.pending&&c.settled?'·':''}</small>`:note?'<small class="cal-no-play">未打</small>':''}</button>`;
    }).join('')}</div><p class="legend">金额为当天已结净额，圆点表示另有待结算牌局。「未打」表示已登记这天没打。点日期可查看明细或填写说明。</p></div></section>`;
}

const periodLabel=r=>periods[r.period]||'时段未记';
function row(r){
  const kind=resultKey(r.net), known=Object.entries(seats).filter(([pos])=>r.seats[pos]).map(([pos,label])=>`${label} ${esc(r.seats[pos])}`);
  if(r.unseated?.length)known.push(`同桌 ${r.unseated.map(esc).join('、')}`);
  const person=known.join('<span class="sep">·</span>');
  return `<li><button class="record-row" type="button" data-action="edit" data-id="${esc(r.id)}" id="rec-${esc(r.id)}"><span class="rec-text"><strong>${periodLabel(r)}</strong><small class="record-summary">${person||'未记牌友'}</small>${r.note?`<small class="row-note">${esc(r.note)}</small>`:''}</span><span class="rec-net rec-status ${kind}">${r.net===null?'待结算':shortMoney(r.net)}${r.net===0?'<small>打平</small>':''}</span>${icon('chevron-right',16)}</button></li>`;
}
function dayRows(rows,limit,global,notes=[]){
  const totals=new Map();
  for(const r of rows)totals.set(r.date,(totals.get(r.date)||0)+1);
  const items=[...rows.slice(0,limit).map(record=>({date:record.date,record})),...notes.map(note=>({date:note.date,note}))].sort((a,b)=>b.date.localeCompare(a.date));
  return items.map((item,i)=>{
    const r=item.record||item.note,markup=item.note?`<li><button type="button" class="no-play-row" data-action="no-play-day" data-date="${r.date}"><strong>这天没打</strong><span>${esc(r.reason||'未填写原因')}</span><small>修改说明</small></button></li>`:row(r);
    if(items[i-1]?.date===r.date)return markup;
    const date=r.date,day=`${global?Number(date.slice(0,4))+'年':''}${cnDate(date)} 周${'日一二三四五六'[toDate(date).getDay()]}`;
    return `<li class="day-heading"><time datetime="${date}">${day}</time><small>${item.note?'未打':totals.get(date)+' 场'}</small></li>${markup}`;
  }).join('');
}
function filterSelect(state){
  const options=[['all','全部结果'],['win','只看赢场'],['loss','只看输场'],['draw','只看打平'],['pending','待结算']];
  return `<label class="filter-select"><select data-field="filter" aria-label="筛选输赢结果">${options.map(([v,l])=>`<option value="${v}" ${(state.allPending?'pending':state.filter)===v?'selected':''}>${l}</option>`).join('')}</select></label>`;
}
function entries(records,state,calendarMode){
  const global=state.allPending,limit=state.limit??30;
  const rows=historyRows(records,global?null:state.month,global?null:state.date,global?'pending':state.filter);
  const filtered=!!(global||state.date||state.filter!=='all');
  const subtitle=global?'所有月份的待结算场次':state.date?cnDate(state.date):cnMonth(state.month);
  const dayNet=state.date&&!global?stats(rows):null;
  const notes=!global&&state.filter==='all'?(state.noPlayDays||[]).filter(day=>state.date?day.date===state.date:day.date.startsWith(state.month)):[];
  const selectedNote=state.date&&!global?(state.noPlayDays||[]).find(day=>day.date===state.date):null;
  const dayDetail=state.date&&!global&&!records.some(record=>record.date===state.date)&&state.date<=state.today?`<div class="no-play-detail" data-no-play-detail><h3>${selectedNote?'这天没打':'这天还没有登记'}</h3><p>${esc(selectedNote?(selectedNote.reason||'未填写原因'):'如果这天没有打麻将，可以留个说明。')}</p><button type="button" class="text-button" data-action="no-play-day" data-date="${state.date}">${selectedNote?'修改说明':'这天没打'}</button></div>`:'';
  const scope=`<div class="list-scope"><span>${subtitle}<i>·</i>${rows.length} 场${dayNet?.settled?`<i>·</i>净额 ${shortMoney(dayNet.net)} 元`:''}</span>${filtered?'<button class="scope-clear" data-action="clear-filter" type="button">清除筛选</button>':''}</div>`;
  const empty=`<div class="empty-entry"><h3>${filtered?'没有符合条件的牌局':'还没有牌局'}</h3><p>${filtered?'当前日期或结果下暂无记录。':'这一页，等你的第一场。'}</p>${filtered?'<button class="empty-link" type="button" data-action="clear-filter">查看本月记录</button>':`<button class="empty-link" type="button" data-action="new">记下第一场 ${icon('arrow-right',15)}</button>`}</div>`;
  return `<section class="records-section" aria-label="牌局记录">${calendarMode?filterSelect(state):''}${scope}
    ${dayDetail}${rows.length||(!state.date&&notes.length)?`<ul class="records">${dayRows(rows,limit,global,state.date?[]:notes)}</ul>${rows.length>limit?`<button class="more" type="button" data-action="more">再看 ${Math.min(30,rows.length-limit)} 场 ${icon('chevron-down',15)}</button>`:''}`:dayDetail?'':empty}</section>`;
}
export function journal(records,state){
  const pending=historyRows(records,null,null,'pending'),p=pending[0];
  const calendarMode=state.journalView==='calendar';
  const switcher=`<div class="journal-switch" role="group" aria-label="牌局视图"><button type="button" data-action="journal-view" data-view="list" aria-pressed="${!calendarMode}">${icon('list',16)}列表</button><button type="button" data-action="journal-view" data-view="calendar" aria-pressed="${calendarMode}">${icon('calendar-days',16)}日历</button></div>`;
  const monthNav=`<div class="cal-nav">${ib('month-back','chevron-left','上个月',state.month==='0001-01'?'disabled':'')}<strong>${cnMonth(state.month)}</strong>${ib('month-forward','chevron-right','下个月',state.month==='9999-12'?'disabled':'')}</div>`;
  const pendingLine=p&&!state.date&&!state.allPending?`<section class="pending-line"><span><b>共 ${pending.length} 场待结算</b><small>${cnDate(p.date)} · ${periodLabel(p)}</small></span><div>${pending.length>1?'<button class="text-button" data-action="all-pending" type="button">查看全部</button>':''}<button class="settle" data-action="edit" data-id="${esc(p.id)}" type="button">去结算 ${icon('arrow-right',14)}</button></div></section>`:'';
  return `<div class="journal-view">${monthNav}${monthCover(records,state)}
    <div class="journal-tools">${switcher}${calendarMode?'<button type="button" class="text-button" data-action="today">今天</button>':filterSelect(state)}</div>
    ${calendarMode?calendar(records,state):''}${!calendarMode||state.date||state.allPending?entries(records,state,calendarMode):''}${pendingLine}</div>`;
}
