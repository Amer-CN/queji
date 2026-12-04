import { STORAGE_KEY, importBackup, interval } from './ledger.js';

export const TABLE_STORAGE_KEY = 'queji.table.book.v2';
const PERSON_ID = /^p-[a-z0-9_-]{1,128}$/;
const PRESET_ID = /^t-[a-z0-9_-]{1,128}$/;
const fail = message => { throw new Error(message); };
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v,max,label,{empty=false}={}) => {
  if(typeof v!=='string') fail(`${label}必须是文字`);
  const s=v.trim();if((!empty&&!s)||s.length>max)fail(`${label}不能为空或超过 ${max} 个字符`);return s;
};

export function emptyBook(legacyBase=null){return {version:2,revision:0,legacyBase,people:[],presets:[],records:[]};}
function identity(value,pattern,label){if(typeof value!=='string'||!pattern.test(value))fail(`${label}编号无效`);return value;}
function digest(text){let a=0x811c9dc5,b=0x9e3779b9;for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);a=Math.imul(a^c,0x01000193)>>>0;b=Math.imul(b^(c+i),0x85ebca6b)>>>0;}return a.toString(16).padStart(8,'0')+b.toString(16).padStart(8,'0')}
function legacySignature(raw){if(raw===null)return null;const old=importBackup(raw);return {version:1,records:old.records.map(r=>[r.id,digest(JSON.stringify(r))])}}
function normalize(value){
  if(!object(value)||value.version!==2||!Number.isSafeInteger(value.revision)||value.revision<0)fail('新版账本结构或修订号无效');
  if(value.legacyBase!==null&&value.legacyBase!==undefined&&(!object(value.legacyBase)||value.legacyBase.version!==1||!Array.isArray(value.legacyBase.records)||value.legacyBase.records.length>10000||value.legacyBase.records.some(r=>!Array.isArray(r)||r.length!==2||typeof r[0]!=='string'||typeof r[1]!=='string'||!/^[a-f0-9]{16}$/.test(r[1]))))fail('旧版只读校验基线无效');
  if(!Array.isArray(value.people)||value.people.length>10000||!Array.isArray(value.presets)||value.presets.length>10000||!Array.isArray(value.records)||value.records.length>10000)fail('牌友、桌组或场次列表无效');
  const ids=new Set(),names=new Set(),people=[];
  for(const p of value.people){if(!object(p))fail('牌友资料无效');const id=identity(p.id,PERSON_ID,'牌友'),name=text(p.name,30,'牌友昵称');if(ids.has(id)||names.has(name))fail('牌友编号或昵称重复');if(typeof p.archived!=='boolean')fail('牌友归档状态无效');ids.add(id);names.add(name);people.push({id,name,archived:p.archived});}
  const presetIds=new Set(),presetNames=new Set(),presets=[];
  for(const p of value.presets){if(!object(p))fail('常用桌资料无效');const id=identity(p.id,PRESET_ID,'常用桌'),name=text(p.name,40,'常用桌名称');if(presetIds.has(id)||presetNames.has(name))fail('常用桌编号或名称重复');if(!Array.isArray(p.people)||p.people.length!==3||new Set(p.people).size!==3||p.people.some(x=>!ids.has(x)))fail('常用桌必须是三位不同的已登记牌友');presetIds.add(id);presetNames.add(name);presets.push({id,name,people:[...p.people]});}
  const recordIds=new Set(),records=[];
  for(const r of value.records){
    if(!object(r)||typeof r.id!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(r.id))fail('场次编号无效');if(recordIds.has(r.id))fail('场次编号重复');recordIds.add(r.id);
    interval(r.date,'day');
    if(!['morning','afternoon','evening','unknown'].includes(r.period))fail('打牌时段无效');
    if(r.net!==null&&(!Number.isSafeInteger(r.net)||Math.abs(r.net)>9999999999))fail('个人净额无效');
    if(!object(r.seats)||!['up','opposite','down'].every(k=>typeof r.seats[k]==='string'))fail('相对座次不完整');
    const refs=['up','opposite','down'].map(k=>r.seats[k]).filter(Boolean);if(refs.some(x=>!ids.has(x)))fail('牌局引用了不存在的牌友');
    if(new Set(refs).size!==refs.length)fail('同一牌友不能同时坐在两个位置');
    if(r.unseated!==undefined&&(!Array.isArray(r.unseated)||r.unseated.some(x=>typeof x!=='string'||!ids.has(x))||refs.length+r.unseated.length>3||new Set([...refs,...(r.unseated||[])]).size!==refs.length+(r.unseated||[]).length))fail('座次未记的牌友列表无效');
    if(typeof r.note!=='string'||r.note.length>240)fail('备注无效');
    records.push({id:r.id,date:r.date,period:r.period,net:r.net,seats:Object.fromEntries(['up','opposite','down'].map(k=>[k,r.seats[k]])),...(r.unseated?.length?{unseated:[...r.unseated]}:{}),note:r.note});
  }
  return {version:2,revision:value.revision,legacyBase:value.legacyBase??null,people,presets,records};
}
export const validateBook=value=>normalize(value);
function fromLegacy(raw){
  if(raw===null)return emptyBook();
  const old=importBackup(raw),legacyBase=legacySignature(raw),byName=new Map();
  for(const r of old.records)for(const n of [...Object.values(r.seats),...(r.unseated||[])])if(n&&!byName.has(n))byName.set(n,`p-legacy-${byName.size+1}`);
  const people=[...byName].map(([name,id])=>({id,name,archived:false}));
  const records=old.records.map(r=>({id:r.id,date:r.date,period:r.period==='morning'?'morning':r.period==='afternoon'?'afternoon':r.period==='evening'?'evening':'unknown',net:r.net,seats:Object.fromEntries(Object.entries(r.seats).map(([k,n])=>[k,n?byName.get(n):''])),...(r.unseated?.length?{unseated:r.unseated.map(n=>byName.get(n))}:{}),note:r.note||''}));
  return normalize({version:2,revision:0,legacyBase,people,presets:[],records});
}
function rawLegacy(storage){try{return storage.getItem(STORAGE_KEY)}catch{fail('无法读取本机存储。原始数据未更改。')}}
function changedLegacy(base,current){if(!base&&!current)return[];let a,b;try{a=new Map((base?.records||[]).map(([id,hash])=>[id,hash]));b=new Map((legacySignature(current)?.records||[]).map(([id,hash])=>[id,hash]))}catch{return[{id:'?',kind:'无法读取'}]}const out=[];for(const[id,hash]of a)if(!b.has(id))out.push({id,kind:'移除'});else if(hash!==b.get(id))out.push({id,kind:'改动'});for(const id of b.keys())if(!a.has(id))out.push({id,kind:'新增'});return out;}
export function snapshot(storage=globalThis.localStorage){const legacy=rawLegacy(storage);let book,raw;try{raw=storage.getItem(TABLE_STORAGE_KEY);book=raw===null?fromLegacy(legacy):normalize(JSON.parse(raw));}catch(e){if(e instanceof SyntaxError)fail('新版账本损坏；原始数据未更改。');throw e;}return {book,raw,legacyRaw:legacy,legacyChanges:changedLegacy(book.legacyBase,legacy)};}
export function legacyChanges(snap){return changedLegacy(snap.book.legacyBase,snap.legacyRaw);}
function newId(prefix){const c=globalThis.crypto;if(!c?.getRandomValues)fail('当前浏览器无法安全生成本机编号');return prefix+'-'+Array.from(c.getRandomValues(new Uint32Array(3)),n=>n.toString(36)).join('');}
export function addPerson(book,name){const next=normalize(book);if(next.people.some(p=>p.name===String(name).trim()))fail('已经有这个昵称');const value=text(name,30,'牌友昵称');let id=newId('p');return normalize({...next,people:[...next.people,{id,name:value,archived:false}]});}
export function changePerson(book,id,{name,archived}={}){const b=normalize(book),i=b.people.findIndex(p=>p.id===id);if(i<0)fail('找不到这位牌友');const next={...b,people:b.people.map((p,j)=>j!==i?p:{...p,...(name!==undefined?{name:text(name,30,'牌友昵称')}:{}),...(archived!==undefined?{archived:Boolean(archived)}:{})})};return normalize(next);}
export function setPreset(book,name,people,id=newId('t')){const b=normalize(book),label=text(name,40,'常用桌名称'),refs=people.map(x=>b.people.find(p=>p.id===x||p.name===x)?.id||'');if(refs.length!==3||refs.some(x=>!x)||new Set(refs).size!==3)fail('常用桌必须选择三位不同牌友');const existing=b.presets.findIndex(p=>p.id===id);const next=[...b.presets];if(existing<0)next.push({id,name:label,people:refs});else next[existing]={id,name:label,people:refs};return normalize({...b,presets:next});}
export function saveNamed(book,record){const b=normalize(book),byName=new Map(b.people.map(p=>[p.name,p.id]));function ref(raw){const name=text(raw,30,'牌友昵称',{empty:true});if(!name)return '';if(!byName.has(name)){const id=newId('p');b.people.push({id,name,archived:false});byName.set(name,id)}return byName.get(name)}const seats=Object.fromEntries(['up','opposite','down'].map(k=>[k,ref(record.seats[k])]));const unseated=(record.unseated||[]).map(ref);const r={id:record.id,date:record.date,period:record.period,net:record.net,seats,...(unseated.length?{unseated}:{}),note:record.note};const i=b.records.findIndex(x=>x.id===r.id);if(i<0)b.records.push(r);else b.records[i]=r;return normalize(b);}
export function settle(book,id,net){const b=normalize(book),r=b.records.find(x=>x.id===id);if(!r||r.net!==null||!Number.isSafeInteger(net)||net< -9999999999||net>9999999999)fail('无法结算这场牌局');return normalize({...b,records:b.records.map(x=>x.id===id?{...x,net}:x)});}
export function namedBook(book){const names=new Map(book.people.map(p=>[p.id,p.name]));return {records:book.records.map(r=>({...r,seats:Object.fromEntries(Object.entries(r.seats).map(([k,id])=>[k,id?names.get(id):''])),...(r.unseated?{unseated:r.unseated.map(id=>names.get(id))}:{})}))};}
export function exportBook(book){return JSON.stringify({...normalize(book),legacyBase:null},null,2);}
export function importBook(raw){if(typeof raw!=='string'||raw.length>32*1024*1024)fail('备份内容无效或文件过大');let value;try{value=JSON.parse(raw);}catch{fail('备份不是有效 JSON');}if(value?.version===1)return fromLegacy(raw);return normalize(value);}
export function commit(storage,previous,next){if(previous.legacyChanges.length)fail('旧版账本在另一页发生更改；请先导出两份账本并核对差异。');if(storage.getItem(TABLE_STORAGE_KEY)!==previous.raw||rawLegacy(storage)!==previous.legacyRaw)fail('账本已在其他页面更改，请重新打开后再保存。');const saved=normalize({...next,revision:previous.book.revision+1,legacyBase:previous.book.legacyBase});const raw=JSON.stringify(saved);try{storage.setItem(TABLE_STORAGE_KEY,raw);}catch{fail('账本未保存，请检查浏览器存储权限或空间。');}return {book:saved,raw,legacyRaw:previous.legacyRaw,legacyChanges:changedLegacy(saved.legacyBase,previous.legacyRaw)};}
export const removeGame=(b,id)=>normalize({...b,records:b.records.filter(r=>r.id!==id)});
export const removePreset=(b,id)=>normalize({...b,presets:b.presets.filter(p=>p.id!==id)});
export function localWrite(fn){const locks=globalThis.navigator?.locks;return locks?locks.request(TABLE_STORAGE_KEY,fn):Promise.resolve().then(fn)}
export const commitExclusive=(store,base,next)=>localWrite(()=>commit(store,base,next));
export function replaceAfterReview(store,base,next){
  if(store.getItem(TABLE_STORAGE_KEY)!==base.raw||rawLegacy(store)!==base.legacyRaw)fail('账本已在其他页面更改，请重新打开后再保存。');
  const b=normalize({...next,revision:(base.book?.revision||0)+1,legacyBase:legacySignature(base.legacyRaw)});
  try{store.setItem(TABLE_STORAGE_KEY,JSON.stringify(b))}catch{fail('账本未保存，请检查空间或存储权限。')}
  return snapshot(store);
}
