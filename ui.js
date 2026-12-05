export const periods = {morning:'上午',afternoon:'下午',evening:'晚上',unknown:'时段未记'};
export const seats = {up:'上家',opposite:'对家',down:'下家'};
export const esc = value => String(value ?? '').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
export function money(cents, sign=true) {
  const abs=(Math.abs(cents)/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  return (cents<0?'-':(sign && cents>0?'+':''))+abs;
}
export function shortMoney(cents) { return money(cents).replace(/\.00$/,''); }
export const localISO = d => `${String(d.getFullYear()).padStart(4,'0')}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
export const toDate = iso => new Date(`${iso}T12:00:00`);
export function shiftDate(iso,unit,delta) {return invoke('query.shiftDate',{value:iso,unit,delta});}
export const cnDate=(iso,opts={month:'long',day:'numeric'}) => toDate(iso).toLocaleDateString('zh-CN',opts);
export const cnMonth=ym => `${+ym.slice(0,4)}年${+ym.slice(5,7)}月`;
export const resultKey=net=>invoke('query.resultKey',{net});
export const outcome={pending:'待结算',win:'赢',loss:'输',draw:'平'};
import {invoke} from './core.js';
export function historyRows(records,month,date=null,filter='all') {
  return invoke('query.history',{records,month,date,filter});
}
export function calendarCells(month,records) {
  return invoke('query.calendar',{month,records});
}
export const icon=(name,size=20) => `<svg aria-hidden="true" focusable="false" class="ico" width="${size}" height="${size}" viewBox="0 0 24 24"><use href="./assets/icons.svg#${name}"></use></svg>`;
export const ib=(action,name,label,attrs='')=>`<button type="button" class="icon-button" data-action="${action}" aria-label="${esc(label)}" title="${esc(label)}" ${attrs}>${icon(name)}</button>`;
export function namesOf(records){const rows=invoke('query.namesOf',{records});const collator=new Intl.Collator('zh-CN');return rows.sort((a,b)=>b.count-a.count||collator.compare(a.name,b.name)).map(({name})=>name);}
