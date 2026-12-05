import {invoke,coreInfo} from './core.js';
import {STORAGE_KEY} from './storage-keys.js';
export {STORAGE_KEY} from './storage-keys.js';

export const wasmCoreInfo=coreInfo;
const fail=message=>{throw new Error(message)};
export const emptyBook=()=>invoke('v1.empty');
export const validateBook=value=>invoke('v1.validate',value);
export const upsert=(book,record)=>invoke('v1.upsert',{book,record});
export const removeRecord=(book,id)=>invoke('v1.remove',{book,id});
export const stats=records=>invoke('query.stats',records);
export const friendStats=(records,name)=>invoke('query.friendStats',{records,name});
export const interval=(value,unit)=>invoke('v1.interval',{value,unit});
export const exportBackup=book=>invoke('v1.export',book);
export const importBackup=raw=>invoke('v1.importRaw',{raw});

export function readBook(storage){
  let raw;try{raw=storage.getItem(STORAGE_KEY)}catch{fail('无法读取本机账本，请检查浏览器存储权限')}
  if(raw===null)return emptyBook();
  try{return importBackup(raw)}catch(error){fail(`本机账本无法读取：${error.message}`)}
}

export function writeBook(storage,next,previous){
  const validated=validateBook(next),expected=validateBook(previous),payload=JSON.stringify(validated);
  if(JSON.stringify(readBook(storage))!==JSON.stringify(expected))fail('账本已在其他页面更改，请重新载入后再保存');
  try{storage.setItem(STORAGE_KEY,payload)}catch{fail('未能保存账本，请检查本机存储空间或浏览器权限')}
  return validated;
}
