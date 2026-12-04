export const periods = {morning:'上午',afternoon:'下午',evening:'晚上',unknown:'时段未记'};
export const seats = {up:'上家',opposite:'对家',down:'下家'};
const nth = {unknown:-1,morning:0,afternoon:1,evening:2};
export const esc = value => String(value ?? '').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
export function money(cents, sign=true) {
  const abs=(Math.abs(cents)/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  return (cents<0?'-':(sign && cents>0?'+':''))+abs;
}
export function shortMoney(cents) { return money(cents).replace(/\.00$/,''); }
export const localISO = d => `${String(d.getFullYear()).padStart(4,'0')}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
export const toDate = iso => new Date(`${iso}T12:00:00`);
export function shiftDate(iso,unit,delta) {
  const d=toDate(iso);
  if(unit==='month') {const day=d.getDate();d.setDate(1);d.setMonth(d.getMonth()+delta);const end=new Date(d.getFullYear(),d.getMonth()+1,0).getDate();d.setDate(Math.min(day,end));}
  else d.setDate(d.getDate()+delta*(unit==='week'?7:1));
  return localISO(d);
}
export const cnDate=(iso,opts={month:'long',day:'numeric'}) => toDate(iso).toLocaleDateString('zh-CN',opts);
export const cnMonth=ym => `${+ym.slice(0,4)}年${+ym.slice(5,7)}月`;
export const resultKey=net => net===null?'pending':net>0?'win':net<0?'loss':'draw';
export const outcome={pending:'待结算',win:'赢',loss:'输',draw:'平'};
export function historyRows(records,month,date=null,filter='all') {
  return records.filter(r=>(!month||r.date.startsWith(month))&&(!date||r.date===date)&&(filter==='all'||resultKey(r.net)===filter)).reverse().sort((a,b)=>b.date.localeCompare(a.date)||nth[b.period]-nth[a.period]);
}
export function calendarCells(month,records) {
  const ds=new Map();
  for(const r of records){const s=ds.get(r.date)||{net:0,count:0,settled:0,pending:0};s.count++;if(r.net===null)s.pending++;else{s.net+=r.net;s.settled++;}ds.set(r.date,s);}
  const first=month+'-01'; const offset=(toDate(first).getDay()+6)%7;
  const last=toDate(first);last.setMonth(last.getMonth()+1,0);const num=last.getDate();
  return Array.from({length:Math.ceil((offset+num)/7)*7},(_,i)=>{const date=shiftDate(first,'day',i-offset);return {date,day:+date.slice(-2),inMonth:date.startsWith(month),...(ds.get(date)||{net:0,count:0,settled:0,pending:0})};});
}
export const icon=(name,size=20) => `<svg aria-hidden="true" focusable="false" class="ico" width="${size}" height="${size}" viewBox="0 0 24 24"><use href="./assets/icons.svg#${name}"></use></svg>`;
export const ib=(action,name,label,attrs='')=>`<button type="button" class="icon-button" data-action="${action}" aria-label="${esc(label)}" title="${esc(label)}" ${attrs}>${icon(name)}</button>`;
export function namesOf(records){const counts=new Map();for(const r of records){for(const n of [...Object.values(r.seats),...(r.unseated||[])]){if(n)counts.set(n,(counts.get(n)||0)+1);}}return [...counts.keys()].sort((a,b)=>counts.get(b)-counts.get(a)||a.localeCompare(b,'zh-CN'));}
