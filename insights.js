import { friendStats, stats, interval } from './ledger.js';
import { esc, money, icon, periods, seats, cnDate, cnMonth, namesOf } from './ui.js';
import {gameRow} from './table-view.js';

const count = s => s.settled + s.pending;
const num = n => `<span class="ins-num ${n < 0 ? 'ins-loss' : n > 0 ? 'ins-win' : ''}">${money(n)}</span>`;
const net = s => s.settled ? num(s.net) : '<span class="ins-muted">—</span>';
const avg = s => s.settled ? num(Math.sign(s.net) * Math.round(Math.abs(s.net) / s.settled)) : '<span class="ins-muted">—</span>';
const empty = (symbol, title, hint) => `<div class="ins-empty">${icon(symbol,32)}<h2>${title}</h2><p>${hint}</p></div>`;
const fullDate = d => cnDate(d, { year:'numeric', month:'long', day:'numeric' });

function summary(s) {
  return `<dl class="ins-summary"><div><dt>本人累计净额（元）</dt><dd>${net(s)}</dd></div><div><dt>已结算场均（元）</dt><dd>${avg(s)}</dd></div></dl>
    <p class="ins-outcomes">赢 ${s.wins} 场 · 输 ${s.losses} 场 · 平 ${s.draws} 场 <span>${s.pending} 场待结算</span></p>`;
}

function friendDetail(records,name,seat,limit) {
  const totals = friendStats(records,name);
  const breakdown = Object.entries(seats).map(([key,label]) => [label,totals[key]]);
  const unknown = stats(records.filter(r=>r.unseated?.includes(name)));
  if (count(unknown)) breakdown.push(['座次未记',unknown]);
  const rows = breakdown.map(([label,s]) => {
    return `<tr><th scope="row">${label}</th><td>${count(s)} / ${s.settled}</td><td>${net(s)}</td><td>${avg(s)}</td></tr>`;
  }).join('');
  const sources=records.filter(r=>seat==='all'?[...Object.values(r.seats),...(r.unseated||[])].includes(name):seat==='unknown'?r.unseated?.includes(name):r.seats[seat]===name).reverse().sort((a,b)=>b.date.localeCompare(a.date));
  return `<section class="ins-profile"><header class="ins-heading"><h2>${esc(name)}</h2><span>同桌 ${count(totals.all)} 场</span></header>${summary(totals.all)}
    <h3>按牌友座次</h3><table class="ins-table"><thead><tr><th scope="col">座次</th><th scope="col">同桌 / 已结</th><th scope="col">净额（元）</th><th scope="col">场均（元）</th></tr></thead><tbody>${rows}</tbody></table>
    <h3>${seatOptions[seat]}记录 · ${sources.length} 场</h3><ul class="records">${sources.slice(0,limit).map(gameRow).join('')}</ul>${sources.length>limit?'<button data-action="more">查看更多记录</button>':''}<p class="ins-note">只计本人在这些牌局中的结果。</p></section>`;
}

const seatOptions={all:'同桌',...seats,unknown:'座次未记'};
const sortOptions={count:'场数',net:'净额',avg:'场均'};
function picker(field,label,options,current) {
  return `<label>${label} <select data-field="${field}">${Object.entries(options).map(([k,v])=>`<option value="${k}" ${k===current?'selected':''}>${v}</option>`).join('')}</select></label>`;
}
export function friends(records,{friend=null,query='',seat='all',sort='count',limit=30}={}) {
  const availableSeats=records.some(r=>r.unseated?.length)?seatOptions:{all:'同桌',...seats};
  if (!Object.hasOwn(availableSeats,seat)) seat='all';
  if (!Object.hasOwn(sortOptions,sort)) sort='count';
  const names = namesOf(records);
  if (!names.length) return `<div class="ins-root">${empty('users-round','还没有牌友','在牌局中记下一个昵称，这里就会留下同桌记录。')}</div>`;
  const key = query.trim().toLocaleLowerCase();
  const byName = new Map();
  for (const r of records) {
    const participants=seat==='all' ? [...Object.values(r.seats),...(r.unseated||[])] : seat==='unknown'?(r.unseated||[]):[r.seats[seat]];
    for (const n of participants) if(n) {
      if (!byName.has(n)) byName.set(n,[]);
      byName.get(n).push(r);
    }
  }
  const sums=new Map(Array.from(byName,([name,rs])=>[name,stats(rs)]));
  const score=s=>sort==='net' ? s.net : sort==='avg' ? s.net/(s.settled||1) : count(s);
  const matches = names.filter(n => sums.has(n) && n.toLocaleLowerCase().includes(key)).sort((a,b)=>{
    const x=sums.get(a), y=sums.get(b);
    return Number(!x.settled)-Number(!y.settled) || score(y)-score(x) || y.net-x.net || a.localeCompare(b,'zh-CN');
  });
  const selected = matches.includes(friend) ? friend : matches[0];
  return `<div class="ins-root ins-friends"><section class="ins-directory"><header class="ins-heading"><h2>牌友名册</h2><span>${names.length} 人</span></header>
    <label class="ins-search">${icon('search',18)}<input type="search" aria-label="搜索牌友" placeholder="搜索昵称" maxlength="30" data-field="friend-query" value="${esc(query)}"></label>
    <div class="ins-tools">${picker('friend-seat','座次',availableSeats,seat)}${picker('friend-sort','排序',sortOptions,sort)}</div>
    <p class="ins-note">${seatOptions[seat]}时的本人净额（元）</p>
    <div class="ins-names">${matches.map(n => { const s=sums.get(n); return `<button type="button" class="ins-name" data-action="friend" data-name="${esc(n)}" aria-pressed="${selected===n}"><span><b>${esc(n)}</b><br><small>${count(s)} 场</small> · <small>已结 ${s.settled} 场</small></span><span>${net(s)}${sort==='avg'?`<br><small>场均 ${avg(s)}</small>`:''}</span></button>`; }).join('')}</div></section>
    ${selected ? friendDetail(records,selected,seat,limit) : empty('search','没有符合条件的牌友','试试其他座次或昵称。')}</div>`;
}

const units = {day:'日',week:'周',month:'月'};
function controls(anchor,unit,today,start,end) {
  const title = unit==='month' ? cnMonth(anchor.slice(0,7)) : unit==='week' ? `${fullDate(start)} 至 ${start.slice(0,4)===end.slice(0,4) ? cnDate(end) : fullDate(end)}` : fullDate(anchor);
  const arrow = (step,glyph,text,disabled) => `<button type="button" data-action="report-move" data-step="${step}" title="${text}" aria-label="${text}" ${disabled?'disabled':''}>${icon(glyph,19)}</button>`;
  return `<div class="ins-tools"><div class="ins-units" role="group" aria-label="统计周期">${Object.entries(units).map(([k,label])=>`<button type="button" data-action="unit" data-unit="${k}" aria-pressed="${unit===k}">${label}</button>`).join('')}</div>
    <label class="ins-date"><input type="date" data-field="report-date" aria-label="统计日期" min="0001-01-01" max="9999-12-31" value="${esc(anchor)}"></label></div>
    <div class="ins-range"><h2>${esc(title)}</h2><div class="ins-arrows">${arrow(-1,'chevron-left',`上一${units[unit]}`,start==='0001-01-01')}<button type="button" data-action="report-today" ${today===anchor?'disabled':''}>今天</button>${arrow(1,'chevron-right',`下一${units[unit]}`,end==='9999-12-31')}</div></div>`;
}

export function report(records,{anchor,unit='month',today=anchor}) {
  const {start,end} = interval(anchor,unit);
  const current = records.filter(r => r.date>=start && r.date<=end);
  const overview = stats(current);
  const days = new Map();
  for (const r of current) { if (!days.has(r.date)) days.set(r.date,[]); days.get(r.date).push(r); }
  const gross=[['赢场合计',current.filter(r=>r.net>0)],['输场合计',current.filter(r=>r.net<0)]];
  const proof=gross.map(([label,list])=>`<details class="gross-proof"><summary>${label} · ${list.length} 场 <b>${money(Math.abs(stats(list).net),false)} 元</b></summary><ul class="records">${list.map(gameRow).join('')}</ul></details>`).join('');
  let running=0;const points=Array.from(days.keys()).sort().filter(d=>days.get(d).some(r=>r.net!==null)).map(d=>({d,v:running+=stats(days.get(d)).net}));
  const ys=[0,...points.map(p=>p.v)],hi=Math.max(...ys),lo=Math.min(...ys),span=hi-lo||1;
  const y=v=>hi===lo?49:12+(hi-v)*75/span,serial=d=>Date.parse(d+'T12:00:00Z')/86400000,x=d=>20+260*(serial(d)-serial(start))/Math.max(1,serial(end)-serial(start));
  const trend=unit!=='day'&&points.length?`<section class="period-trend"><h3>期内累计</h3><svg viewBox="0 0 300 104" aria-label="期内累计净额，基线为零"><line x1="12" x2="289" y1="${y(0)}" y2="${y(0)}" stroke="#9caa9c"/><text x="0" y="${y(0)+4}" font-size="10">0</text><polyline points="${[[12,y(0)],...points.map(p=>[x(p.d),y(p.v)])].map(p=>p.join(',')).join(' ')}" fill="none" stroke="#25543e" stroke-width="2"/>${points.map(p=>`<a href="#history" data-action="show-day" data-date="${p.d}" aria-label="${cnDate(p.d)}累计 ${money(p.v)} 元，查看当天牌局"><circle cx="${x(p.d)}" cy="${y(p.v)}" r="6" fill="#25543e"/><title>${cnDate(p.d)}累计 ${money(p.v)} 元</title></a>`).join('')}</svg><p class="ins-note">${cnDate(start)}起算 · 截至${cnDate(points.at(-1).d)} ${money(points.at(-1).v)} 元</p></section>`:'';
  const periodIcons = {morning:'sunrise',afternoon:'sun',evening:'moon',unknown:'clock-3'};
  const byPeriod = Object.entries(periods).map(([key,label]) => {
    const s=stats(current.filter(r=>r.period===key));
    return `<tr><th scope="row"><span class="ins-period">${icon(periodIcons[key],17)}${label}</span></th><td>${count(s)}</td><td>${s.pending}</td><td>${net(s)}</td></tr>`;
  }).join('');
  const daily = Array.from(days.keys()).sort().reverse().map(d => {
    const s=stats(days.get(d));
    return `<button class="ins-day" type="button" data-action="show-day" data-date="${esc(d)}"><span><b>${esc(cnDate(d))}</b><small>${count(s)} 场${s.pending ? ` · ${s.pending} 场待结算` : ''}</small></span>${net(s)}${icon('chevron-right',16)}</button>`;
  }).join('');
  const dayTotals=Array.from(days,([d,rs])=>[d,stats(rs).net]);
  const lowest=Math.min(0,...dayTotals.map(([,n])=>n));
  const losses=unit!=='day' && lowest<0 ? `<p class="ins-note">净亏最多：${dayTotals.filter(([,n])=>n===lowest).map(([d])=>d).sort().map(d=>esc(cnDate(d))).join('、')}（${money(lowest)} 元）</p>` : '';
  return `<div class="ins-root ins-report">${controls(anchor,unit,today,start,end)}${current.length ? `<section>${summary(overview)}${proof}${losses}</section>${trend}
    <section><header class="ins-heading"><h3>分时段</h3><span>共 ${current.length} 场</span></header><table class="ins-table"><thead><tr><th scope="col">时段</th><th scope="col">场数</th><th scope="col">待结算</th><th scope="col">净额（元）</th></tr></thead><tbody>${byPeriod}</tbody></table></section>
    <section><header class="ins-heading"><h3>每日明细</h3><span>${days.size} 个打牌日</span></header>${daily}</section>` : empty('calendar-days','本期没有牌局','这个日期范围内还没有记录。')}</div>`;
}
