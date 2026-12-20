import { stats } from './ledger.js';
import { esc, money, icon, periods, seats, cnDate, cnMonth, resultKey } from './ui.js';
import {gameRow} from './table-view.js';

const count = s => s.settled + s.pending;
import {invoke} from './core.js';
const outcomeClass=n=>({loss:'ins-loss',win:'ins-win'}[resultKey(n)]||'');
const num=n=>`<span class="ins-num ${outcomeClass(n)}">${money(n)}</span>`;
const net = s => s.settled ? num(s.net) : '<span class="ins-muted">—</span>';
const avg = s => s.settled ? num(Math.sign(s.net) * Math.round(Math.abs(s.net) / s.settled)) : '<span class="ins-muted">—</span>';
const empty = (symbol, title, hint) => `<div class="ins-empty">${icon(symbol,32)}<h2>${title}</h2><p>${hint}</p></div>`;
const fullDate = d => cnDate(d, { year:'numeric', month:'long', day:'numeric' });
const tableScroll=(label,table)=>`<div class="ins-table-scroll" role="region" aria-label="${esc(label)}" tabindex="0">${table}</div>`;
const breakdown=(title,content,note='')=>`<details class="ins-breakdown"><summary><h3>${title}</h3>${note?`<span>${note}</span>`:''}</summary>${content}</details>`;

function summary(s) {
  return `<dl class="ins-summary"><div><dt>本人累计净额 · 已结 ${s.settled} 场</dt><dd>${net(s)} <small>元</small></dd></div><div><dt>已结场均（元）</dt><dd>${avg(s)}</dd></div></dl>
    <p class="ins-outcomes"><span class="ins-win">赢 ${s.wins}</span><span class="ins-loss">输 ${s.losses}</span><span>平 ${s.draws}</span><span class="ins-pending" aria-label="${s.pending} 场待结算">待结 ${s.pending}</span></p>`;
}

function friendDetail(records,name,seat,limit,options) {
  const sources=invoke('query.filterFriend',{records,name,seat});
  const total=stats(sources);
  const breakdown=Object.entries(options).filter(([key])=>key!=='all'&&(seat==='all'||seat===key)).map(([key,label])=>[label,stats(sources.filter(r=>key==='unknown'?r.unseated?.includes(name):r.seats[key]===name))]);
  const rows = breakdown.map(([label,s]) => {
    return `<tr><th scope="row">${label}</th><td>${count(s)} / ${s.settled}</td><td>${net(s)}</td><td>${avg(s)}</td></tr>`;
  }).join('');
  return `<section class="ins-profile"><a href="#friends">${icon('chevron-left',16)}返回牌友</a><header class="ins-heading"><span class="ins-initial" aria-hidden="true">${esc(Array.from(name)[0])}</span><div><h2>${esc(name)}</h2><small>${seatOptions[seat]} · ${sources.length} 场</small></div></header>
    <div class="ins-tools">${picker('friend-seat','座次',options,seat)}</div>${summary(total)}
    ${sources.length?`<h3>对方座次与我的结果</h3>${tableScroll('按牌友座次统计，可横向滚动',`<table class="ins-table"><thead><tr><th scope="col">座次</th><th scope="col">同桌 / 已结</th><th scope="col">净额（元）</th><th scope="col">场均（元）</th></tr></thead><tbody>${rows}</tbody></table>`)}
    <h3>相关牌局 · ${sources.length} 场</h3><ul class="records">${sources.slice(0,limit).map(gameRow).join('')}</ul>${sources.length>limit?'<button data-action="more">查看更多记录</button>':''}<p class="ins-note">只计本人在这些牌局中的结果。</p>`:`<p class="ins-note">暂无${seatOptions[seat]}记录。</p>`}</section>`;
}

const seatOptions={all:'同桌',...seats,unknown:'座次未记'};
const sortOptions={count:'场数',net:'净额',avg:'场均'};
function picker(field,label,options,current) {
  return `<label><select data-field="${field}" aria-label="${label}">${Object.entries(options).map(([k,v])=>`<option value="${k}" ${k===current?'selected':''}>${k==='all'?'全部座次':field==='friend-sort'?'按'+v:v}</option>`).join('')}</select></label>`;
}
export function friends(records,{friend=null,query='',seat='all',sort='count',limit=30,people=[]}={}) {
  const availableSeats=records.some(r=>r.unseated?.length)?seatOptions:{all:'同桌',...seats};
  if(!Object.hasOwn(availableSeats,seat))seat='all';
  if(!Object.hasOwn(sortOptions,sort))sort='count';
  const knownPeople=new Map(people.map(person=>[person.name,person]));
  if(friend){
    const known=knownPeople.has(friend)||records.some(r=>Object.values(r.seats).includes(friend)||r.unseated?.includes(friend));
    return `<div class="ins-root ins-friends">${known?friendDetail(records,friend,seat,limit,availableSeats):`<a href="#friends">返回牌友</a>${empty('search','没有找到这位牌友','请返回名册重新选择。')}`}</div>`;
  }
  const activePeople=people.filter(person=>!person.archived);
  if(records.length===0&&activePeople.length===0)
    return `<div class="ins-root ins-friends"><section class="ins-directory ins-directory-empty" aria-label="牌友名册">${empty('users','还没有牌友','记一场时填上昵称，或点右上角「管理牌友」先添加。')}</section></div>`;
  const queryResult=invoke('query.friendDirectory',{records,seat,sort});
  const key=query.trim().toLocaleLowerCase();
  const sums=new Map(queryResult.entries.map(entry=>[entry.name,entry.stats]));
  if(seat==='all')for(const person of people)if(!person.archived&&!sums.has(person.name))sums.set(person.name,{settled:0,pending:0});
  const matches=[...sums.keys()].filter(name=>name.toLocaleLowerCase().includes(key));
  const genderMark=name=>knownPeople.has(name)?`<span class="ins-gender">${({male:'男',female:'女'})[knownPeople.get(name).gender]||'不记'}</span>`:'';
  return `<div class="ins-root ins-friends"><section class="ins-directory" aria-label="牌友名册">
    <label class="ins-search">${icon('search',18)}<input type="search" aria-label="搜索牌友" placeholder="搜索昵称" maxlength="30" data-field="friend-query" value="${esc(query)}"></label>
    <div class="ins-tools">${picker('friend-seat','座次',availableSeats,seat)}${picker('friend-sort','排序',sortOptions,sort)}</div>
    <p class="ins-note"><span>${matches.length} 位牌友</span><span>${seatOptions[seat]}时我的净额（元）</span></p>
    <div class="ins-names">${matches.map(n => { const s=sums.get(n); return `<button type="button" class="ins-name" data-action="friend" data-name="${esc(n)}"><span><span class="ins-name-identity"><b>${esc(n)}</b>${genderMark(n)}</span><small>${count(s)} 场同桌 · 已结 ${s.settled} 场${s.pending?` · ${s.pending} 场待结`:''}</small></span><span>${net(s)}${sort==='avg'?`<br><small>场均 ${avg(s)}</small>`:''}</span>${icon('chevron-right',16)}</button>`; }).join('')}</div></section>
    ${matches.length?'':key||seat!=='all'?empty('search','没有符合条件的牌友','试试其他座次或昵称。'):empty('users','还没有牌友','记一场时填上昵称，或点右上角「管理牌友」先添加。')}</div>`;
}

const units = {day:'日',week:'周',month:'月'};
function controls(anchor,unit,today,start,end) {
  const title = unit==='month' ? cnMonth(anchor.slice(0,7)) : unit==='week' ? `${fullDate(start)} 至 ${start.slice(0,4)===end.slice(0,4) ? cnDate(end) : fullDate(end)}` : fullDate(anchor);
  const arrow = (step,glyph,text,disabled) => `<button type="button" data-action="report-move" data-step="${step}" title="${text}" aria-label="${text}" ${disabled?'disabled':''}>${icon(glyph,19)}</button>`;
  return `<div class="ins-tools"><div class="ins-units" role="group" aria-label="统计周期">${Object.entries(units).map(([k,label])=>`<button type="button" data-action="unit" data-unit="${k}" aria-pressed="${unit===k}">${label}</button>`).join('')}</div>
    <label class="ins-date"><input type="date" data-field="report-date" aria-label="统计日期" min="0001-01-01" max="9999-12-31" value="${esc(anchor)}"></label></div>
    <div class="ins-range"><h2>${esc(title)}</h2><div class="ins-arrows">${arrow(-1,'chevron-left',`上一${units[unit]}`,start==='0001-01-01')}<button type="button" data-action="report-today" ${today===anchor?'disabled':''}>今天</button>${arrow(1,'chevron-right',`下一${units[unit]}`,end==='9999-12-31')}</div></div>`;
}

export function report(records,{anchor,unit='month',today=anchor,people=[]}) {
  const data=invoke('query.report',{records,anchor,unit});
  const g=invoke('query.genderReport',{records,people,anchor,unit});
  const sexLabels={male:'男',female:'女',unknown:'未记'},seatLabels={up:'上家',opposite:'对家',down:'下家'};
  const rate=s=>s.settled?Math.round(s.wins*100/s.settled)+'%':'—';
  const few=s=>count(s)&&s.settled<5?' <small class="ins-muted">样本少</small>':'';
  const sexRows=Object.entries(sexLabels).map(([k,l])=>{const s=g.bySex[k];return `<tr><th scope="row">${l}</th><td>${count(s)}</td><td>${net(s)}</td><td>${rate(s)}${few(s)}</td></tr>`}).join('');
  const seatRows=Object.entries(seatLabels).map(([k,l])=>`<tr><th scope="row">${l}</th>${Object.keys(sexLabels).map(x=>{const s=g.bySeat[k][x];return `<td>${count(s)?`${count(s)} 场<br>${net(s)}${few(s)}`:'<span class="ins-muted">—</span>'}</td>`}).join('')}</tr>`).join('');
  const genderSection=breakdown('按对手性别',tableScroll('按对手性别统计，可横向滚动',`<table class="ins-table"><thead><tr><th scope="col">对手</th><th scope="col">场数</th><th scope="col">净额（元）</th><th scope="col">胜率</th></tr></thead><tbody>${sexRows}</tbody></table>`),'一场里同性别只算一次')+breakdown('性别 × 座位',tableScroll('性别与座位统计，可横向滚动',`<table class="ins-table"><thead><tr><th scope="col">座位</th><th scope="col">男</th><th scope="col">女</th><th scope="col">未记</th></tr></thead><tbody>${seatRows}</tbody></table>`)+`<p class="ins-note">胜率 = 赢的场数 ÷ 已结场数，平局不算赢。到「牌友」页可以补记性别。</p>`);
  const {start,end}=data;
  const overview=data.stats,recordCount=data.recordCount,days=data.days;
  const byId=new Map(records.filter(r=>typeof r.id==='string').map(r=>[r.id,r]));
  const sources=ids=>ids.map(id=>byId.get(id)).filter(Boolean);
  const winningRows=sources(data.grossWins.ids),losingRows=sources(data.grossLosses.ids);
  const gross=`<dl class="ins-gross"><div><dt>赢场合计（元）</dt><dd>${num(data.grossWins.total)}</dd></div><div><dt>输场合计（元）</dt><dd>${num(-data.grossLosses.total)}</dd></div></dl>`;
  const proof=[['赢场',winningRows],['输场',losingRows]].map(([label,rows])=>`<details class="gross-proof"><summary>${label}来源 <span>${rows.length} 场</span></summary>${rows.length?`<ul class="records">${rows.map(gameRow).join('')}</ul>`:`<p class="ins-note">本期没有${label}。</p>`}</details>`).join('');
  const points=data.cumulative.map(p=>({d:p.date,v:p.net}));
  const ys=[0,...points.map(p=>p.v)],hi=Math.max(...ys),lo=Math.min(...ys),span=hi-lo||1;
  const trendState=points.length?(points.at(-1).v>0?'positive':points.at(-1).v<0?'negative':'zero'):'zero';
  const y=v=>hi===lo?49:12+(hi-v)*75/span,serial=d=>Date.parse(d+'T12:00:00Z')/86400000,x=d=>20+260*(serial(d)-serial(start))/Math.max(1,serial(end)-serial(start));
  // Reserve room for the latest date without dropping any interactive points.
  const ticks=[];
  for(const point of points){
    if(point===points.at(-1)||(x(points.at(-1).d)-x(point.d)>=40&&(!ticks.length||x(point.d)-x(ticks.at(-1).d)>=40)))ticks.push(point);
  }
  const trend=unit!=='day'&&points.length?`<section class="period-trend ins-trend-${trendState}"><header class="ins-heading"><h3>累计净额</h3><span>${cnDate(start)} — ${cnDate(points.at(-1).d)}</span></header>
    <svg viewBox="0 0 300 116" aria-label="期内累计净额，基线为零"><line x1="12" x2="289" y1="${y(0)}" y2="${y(0)}"/><text x="0" y="${y(0)+4}" font-size="11">0</text>
    <polyline points="${[[12,y(0)],...points.map(p=>[x(p.d),y(p.v)])].map(p=>p.join(',')).join(' ')}" fill="none" stroke="currentColor" stroke-width="2.5"/>
    ${ticks.map(p=>`<text text-anchor="middle" x="${x(p.d)}" y="110" font-size="11">${Number(p.d.slice(-2))}日</text>`).join('')}
    ${points.map(p=>`<a href="#history" data-action="show-day" data-date="${p.d}" aria-label="${cnDate(p.d)}累计 ${money(p.v)} 元，查看当天牌局"><circle cx="${x(p.d)}" cy="${y(p.v)}" r="22" fill="transparent"/><circle cx="${x(p.d)}" cy="${y(p.v)}" r="3.5" fill="currentColor" stroke-width="1.5"/><title>${cnDate(p.d)}累计 ${money(p.v)} 元</title></a>`).join('')}</svg></section>`:'';
  const periodIcons={morning:'sunrise',afternoon:'sun',evening:'moon',unknown:'clock-3'};
  const byPeriod=Object.entries(periods).map(([key,label])=>{const s=data.byPeriod[key];return `<tr><th scope="row"><span class="ins-period">${icon(periodIcons[key],17)}${label}</span></th><td>${count(s)}</td><td>${s.pending}</td><td>${net(s)}</td></tr>`}).join('');
  const daily=days.slice().reverse().map(({date:d,stats:s})=>`<button class="ins-day" type="button" data-action="show-day" data-date="${esc(d)}"><span><b>${esc(cnDate(d))}</b><small>${count(s)} 场${s.pending?` · ${s.pending} 场待结算`:''}</small></span>${net(s)}${icon('chevron-right',16)}</button>`).join('');
  const losses=data.worstNet!==null?`<p class="ins-note">净亏最多：${data.worstDays.slice().sort().map(d=>esc(cnDate(d))).join('、')}（${money(data.worstNet)} 元）</p>`:'';
  return `<div class="ins-root ins-report">${controls(anchor,unit,today,start,end)}${recordCount?`<section class="ins-report-results">${summary(overview)}${trend}</section>${gross}
    <details class="ins-daily"><summary>每日明细<span>${days.length} 天</span></summary>${daily}</details>${proof}${losses}
    ${breakdown('分时段',tableScroll('分时段统计，可横向滚动',`<table class="ins-table"><thead><tr><th scope="col">时段</th><th scope="col">场数</th><th scope="col">待结算</th><th scope="col">净额（元）</th></tr></thead><tbody>${byPeriod}</tbody></table>`),`共 ${recordCount} 场`)}${genderSection}`:empty('calendar-days','本期没有牌局','这个日期范围内还没有记录。')}</div>`;
}
