const datePattern=/^\d{4}-\d{2}-\d{2}$/;
const dayTime=iso=>{
 if(typeof iso!=='string'||!datePattern.test(iso))throw new TypeError('日期必须是有效的年-月-日');
 const [year,month,day]=iso.split('-').map(Number),value=new Date(0);value.setUTCHours(0,0,0,0);value.setUTCFullYear(year,month-1,day);
 if(value.getUTCFullYear()!==year||value.getUTCMonth()!==month-1||value.getUTCDate()!==day)throw new TypeError('日期必须是有效的年-月-日');
 return value;
};
const format=value=>`${String(value.getUTCFullYear()).padStart(4,'0')}-${String(value.getUTCMonth()+1).padStart(2,'0')}-${String(value.getUTCDate()).padStart(2,'0')}`;
const nextDay=iso=>{const value=dayTime(iso);value.setUTCDate(value.getUTCDate()+1);return format(value)};
export function nextReminderSettings(current,enabled,today){
 if(typeof enabled!=='boolean')throw new TypeError('提醒开关无效');
 if(!enabled)return{enabled:false,since:null};
 return{enabled:true,since:current?.enabled&&current.since?current.since:format(dayTime(today))};
}
export function findUnreviewedPlayDays({today,settings,noPlayDays=[],records=[]}){
 const end=dayTime(today);
 if(!settings?.enabled||!settings.since)return[];
 const start=dayTime(settings.since);if(start>=end)return[];
 const hasActivity=new Set([...records.map(record=>record.date),...noPlayDays.map(day=>day.date)]),days=[];
 let date=settings.since;
 for(let count=0;date<today;count++){
  if(count>=10000)throw new RangeError('提醒日期范围不能超过一万天');
  if(!hasActivity.has(date))days.push(date);
  date=nextDay(date);
 }
 return days;
}
function previousDay(today){const date=dayTime(today);date.setUTCDate(date.getUTCDate()-1);return format(date)}
export function reminderCopy(days,today){
 if(!days.length)return'';
 if(days.length===1&&days[0]===previousDay(today))return'昨天你一场都没登记，是漏记了还是昨天没打麻将？';
 let consecutive=days.at(-1)===previousDay(today);for(let i=1;i<days.length;i++)if(nextDay(days[i-1])!==days[i]){consecutive=false;break}
 return consecutive?`已经连续 ${days.length} 天没有登记牌局；你可以补记，或说明这些天没有打。`:`有 ${days.length} 天没有登记牌局；你可以补记，或说明这些天没有打。`;
}
