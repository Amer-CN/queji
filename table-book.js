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

export function addPerson(book,name,gender=''){return invoke('v2.addPerson',{book,id:randomId('p'),name,...(gender?{gender}:{})});}
export function changePerson(book,id,changes={}){
  return invoke('v2.changePerson',{book,id,...(changes.name!==undefined?{name:changes.name}:{}),...(changes.gender!==undefined?{gender:changes.gender||null}:{})});
}
export const removePerson=(book,id)=>invoke('v2.removePerson',{book,id});
export function changePeople(book,changes){
  if(!Array.isArray(changes))fail('牌友修改列表无效');
  const byId=new Map();
  for(const change of changes){
    if(!change||typeof change!=='object'||typeof change.id!=='string'||!book.people.some(person=>person.id===change.id))fail('找不到这位牌友');
    if(typeof change.name!=='string')fail('牌友昵称必须是文字');
    const gender=change.gender??'';
    if(!['','male','female'].includes(gender))fail('性别只能是男、女或不记');
    byId.set(change.id,{name:change.name,gender});
  }
  const people=book.people.map(person=>{
    const change=byId.get(person.id);if(!change)return person;
    const updated={...person,name:change.name};
    if(change.gender)updated.gender=change.gender;else delete updated.gender;
    return updated;
  });
  return validateBook({...book,people});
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
export const setReminderSettings=(book,settings)=>invoke('v2.setReminderSettings',{book,...settings});
export const markNoPlayDay=(book,day)=>invoke('v2.markNoPlayDay',{book,...day});
export const removeNoPlayDay=(book,date)=>invoke('v2.removeNoPlayDay',{book,date});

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
  let actualV2;
  try{actualV2=storage.getItem(TABLE_STORAGE_KEY)}catch{rollback();fail('无法复核新版账本；本次保存已撤销，请重新打开后核对。')}
  if(actualV2!==nextRaw)fail('账本在写入期间发生并行更改；本次保存未确认，请重新打开后核对。')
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
const LOCK_DB='queji-ledger-lock';
const LOCK_STORE='mutex';
// The readwrite transaction serializes same-origin tabs; run the synchronous localStorage
// commit in its request callback so IndexedDB cannot auto-commit before the write finishes.
function indexedDbWrite(fn,indexedDB){
  if(!indexedDB?.open)return Promise.reject(new Error('当前浏览器无法安全串行保存账本，请升级浏览器后重试。'));
  return new Promise((resolve,reject)=>{
    let request,cancelled=false;
    try{request=indexedDB.open(LOCK_DB,1)}catch{reject(new Error('无法建立本机保存互斥锁，账本未更改。'));return}
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(LOCK_STORE))request.result.createObjectStore(LOCK_STORE)};
    request.onerror=()=>reject(new Error('无法建立本机保存互斥锁，账本未更改。'));
    request.onblocked=()=>{cancelled=true;reject(new Error('本机保存互斥锁被旧页面阻塞；请关闭其他雀迹标签页后重试。'))};
    request.onsuccess=()=>{
      const db=request.result;if(cancelled){db.close();return}let value,error;
      try{
        const tx=db.transaction(LOCK_STORE,'readwrite');
        tx.oncomplete=()=>{db.close();error?reject(error):resolve(value)};
        tx.onerror=()=>{db.close();reject(error||new Error('本机保存互斥锁失败，账本未更改。'))};
        tx.onabort=()=>{db.close();reject(error||new Error('本机保存互斥锁已中断，账本未更改。'))};
        const gate=tx.objectStore(LOCK_STORE).get('ledger');
        gate.onsuccess=()=>{
          try{
            value=fn();
            if(value&&typeof value.then==='function')throw new Error('保存互斥区只允许同步账本操作。');
          }catch(e){error=e;try{tx.abort()}catch{}}
        };
        gate.onerror=()=>{error=new Error('无法取得本机保存互斥锁，账本未更改。');try{tx.abort()}catch{}}
      }catch(e){db.close();reject(e)}
    };
  });
}
export function localWrite(fn,environment=globalThis){
  const locks=environment.navigator?.locks;
  if(locks)return locks.request(TABLE_STORAGE_KEY,fn);
  return indexedDbWrite(fn,environment.indexedDB);
}
export const commitExclusive=(store,base,next)=>localWrite(()=>commit(store,base,next));
export function replaceAfterReview(store,base,next){
  if(store.getItem(TABLE_STORAGE_KEY)!==base.raw||store.getItem(STORAGE_KEY)!==base.legacyRaw)fail('账本已在其他页面更改，请重新打开后再保存。');
  const legacyBase=base.legacyRaw===null?null:invoke('v2.legacySignatureRaw',{raw:base.legacyRaw});
  const book=normalized({...next,...(base.book?.version===3?{version:3}:{}),revision:(base.book?.revision||0)+1,legacyBase});
  writeV2WithLegacyCheck(store,base.raw,base.legacyRaw,JSON.stringify(book));
  return snapshot(store);
}
