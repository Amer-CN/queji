import {invoke} from './core.js';
import {STORAGE_KEY,TABLE_STORAGE_KEY} from './storage-keys.js';
export {TABLE_STORAGE_KEY} from './storage-keys.js';

const fail=message=>{throw new Error(message)};
const randomId=prefix=>{
  const cryptoApi=globalThis.crypto;
  if(!cryptoApi?.getRandomValues)fail('当前浏览器无法安全生成本机编号');
  return prefix+'-'+Array.from(cryptoApi.getRandomValues(new Uint32Array(3)),n=>n.toString(36)).join('');
};
const normalized=book=>invoke('v2.validate',book);

export const emptyBook=legacyBase=>invoke('v2.empty',legacyBase===undefined?{}:{legacyBase});
export const validateBook=normalized;
export function snapshot(storage=globalThis.localStorage){
  let legacyRaw;
  try{legacyRaw=storage.getItem(STORAGE_KEY)}catch{fail('无法读取本机存储。原始数据未更改。')}
  let raw;
  try{raw=storage.getItem(TABLE_STORAGE_KEY)}catch{fail('新版账本损坏；原始数据未更改。')}
  let book;
  if(raw===null)book=legacyRaw===null?emptyBook():invoke('v2.importLegacyRaw',{raw:legacyRaw});
  else book=invoke('v2.validateRaw',{raw});
  const changes=legacyChanges({book,legacyRaw});
  return {book,raw,legacyRaw,legacyChanges:changes};
}
export const legacyChanges=snap=>invoke('v2.legacyChanges',{base:snap.book.legacyBase,currentRaw:snap.legacyRaw});

export function addPerson(book,name){return invoke('v2.addPerson',{book,id:randomId('p'),name});}
export function changePerson(book,id,changes={}){
  return invoke('v2.changePerson',{book,id,...(changes.name!==undefined?{name:changes.name}:{}),...(changes.archived!==undefined?{archived:Boolean(changes.archived)}:{})});
}
export function setPreset(book,name,people,id=randomId('t')){return invoke('v2.setPreset',{book,id,name,people});}
export function saveNamed(book,record){
  const existing=new Set(book.people.map(p=>p.name));
  const names=[...Object.values(record.seats||{}),...(record.unseated||[])].map(name=>typeof name==='string'?name.trim():'').filter(Boolean);
  const seen=new Set(),newPeople=[];
  for(const name of names)if(!existing.has(name)&&!seen.has(name)){seen.add(name);newPeople.push({id:randomId('p'),name})}
  return invoke('v2.saveNamed',{book,record,newPeople});
}
export const settle=(book,id,net)=>invoke('v2.settle',{book,id,net});
export const namedBook=book=>invoke('v2.namedBook',book);
export const exportBook=book=>invoke('v2.exportBook',{book});
export const importBook=raw=>invoke('v2.importRaw',{raw});
export const removeGame=(book,id)=>invoke('v2.removeGame',{book,id});
export const removePreset=(book,id)=>invoke('v2.removePreset',{book,id});

function writeV2WithLegacyCheck(storage,expectedV2,expectedLegacy,nextRaw){
  const rollback=()=>{
    try{
      if(storage.getItem(TABLE_STORAGE_KEY)!==nextRaw)return;
      if(expectedV2===null){if(typeof storage.removeItem!=='function')throw Error('removeItem unavailable');storage.removeItem(TABLE_STORAGE_KEY)}
      else storage.setItem(TABLE_STORAGE_KEY,expectedV2);
    }catch{fail('首版账本发生并行更改，且未能撤销本次新版写入；两本账均保留，请立即分别导出并人工核对。')}
  };
  // localStorage cannot atomically compare two keys; verify the previous v1 bytes directly before writing.
  let beforeLegacy;
  try{beforeLegacy=storage.getItem(STORAGE_KEY)}catch{fail('无法复核首版账本；未保存。')}
  if(storage.getItem(TABLE_STORAGE_KEY)!==expectedV2||beforeLegacy!==expectedLegacy)fail('账本已在其他页面更改，请重新打开后再保存。');
  try{storage.setItem(TABLE_STORAGE_KEY,nextRaw)}catch{fail('账本未保存，请检查浏览器存储权限或空间。')}
  let actualLegacy;
  try{actualLegacy=storage.getItem(STORAGE_KEY)}catch{rollback();fail('无法复核首版账本；新版写入已撤销，请分别导出并核对。')}
  if(actualLegacy!==expectedLegacy){rollback();fail('首版账本在写入期间发生更改；新版写入已撤销，请分别导出并核对。')}
}

export function commit(storage,previous,next){
  if(previous.legacyChanges.length)fail('旧版账本在另一页发生更改；请先导出两份账本并核对差异。');
  if(storage.getItem(TABLE_STORAGE_KEY)!==previous.raw||storage.getItem(STORAGE_KEY)!==previous.legacyRaw)fail('账本已在其他页面更改，请重新打开后再保存。');
  const saved=normalized({...next,revision:previous.book.revision+1,legacyBase:previous.book.legacyBase});
  writeV2WithLegacyCheck(storage,previous.raw,previous.legacyRaw,JSON.stringify(saved));
  return snapshot(storage);
}
export function removeGameFromBook(book,id){return removeGame(book,id)}
export function localWrite(fn){const locks=globalThis.navigator?.locks;return locks?locks.request(TABLE_STORAGE_KEY,fn):Promise.resolve().then(fn)}
export const commitExclusive=(store,base,next)=>localWrite(()=>commit(store,base,next));
export function replaceAfterReview(store,base,next){
  if(store.getItem(TABLE_STORAGE_KEY)!==base.raw||store.getItem(STORAGE_KEY)!==base.legacyRaw)fail('账本已在其他页面更改，请重新打开后再保存。');
  const legacyBase=base.legacyRaw===null?null:invoke('v2.legacySignatureRaw',{raw:base.legacyRaw});
  const book=normalized({...next,revision:(base.book?.revision||0)+1,legacyBase});
  writeV2WithLegacyCheck(store,base.raw,base.legacyRaw,JSON.stringify(book));
  return snapshot(store);
}
