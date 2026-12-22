import {STORAGE_KEY,validateBook as validateV1} from './ledger.js';
import {TABLE_STORAGE_KEY,validateBook as validateV2,legacyChanges,snapshot} from './table-book.js';
import {payloadFromBook} from './sync-merge.js';

const blankFingerprint=()=>({v1:null,v2:null,selected:null});
const blocked=(reason,fingerprint=blankFingerprint(),sourceVersion=null,sourceHash=null)=>({status:'blocked',sourceVersion,sourceHash,fingerprint,reason});
const hash=async text=>{
  const bytes=new TextEncoder().encode(text);
  const result=await globalThis.crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(result),byte=>byte.toString(16).padStart(2,'0')).join('');
};
const readBoth=storage=>({v1:storage.getItem(STORAGE_KEY),v2:storage.getItem(TABLE_STORAGE_KEY)});
const sameBytes=(left,right)=>left.v1===right.v1&&left.v2===right.v2;
const digestInput=(values,selected)=>JSON.stringify({
  keys:{v1:STORAGE_KEY,v2:TABLE_STORAGE_KEY},
  values:{v1:{present:values.v1!==null,raw:values.v1},v2:{present:values.v2!==null,raw:values.v2}},
  selected
});
const summary=payload=>({records:payload.records.length,people:payload.people?.length||0,presets:payload.presets?.length||0,...(payload.version===3?{noPlayDays:payload.noPlayDays.length}: {})});
const FINGERPRINT_BYTES=new WeakMap();

export function matchesDeviceLedgerFingerprint({fingerprint,storage=globalThis.localStorage}={}){
  if(!fingerprint||typeof fingerprint!=='object'||!FINGERPRINT_BYTES.has(fingerprint))return false;
  try{
    const capability=FINGERPRINT_BYTES.get(fingerprint);
    return fingerprint.v1===capability.values.v1&&fingerprint.v2===capability.values.v2&&fingerprint.selected===capability.values.selected&&sameBytes(capability.bytes,readBoth(storage));
  }catch{return false}
}

export async function inspectDeviceLedger({storage=globalThis.localStorage}={}){
  let captured;
  try{captured=readBoth(storage)}catch{return blocked('invalid')}
  if(captured.v1===null&&captured.v2===null){const fingerprint=blankFingerprint();FINGERPRINT_BYTES.set(fingerprint,{bytes:captured,values:{...fingerprint}});return {status:'empty',sourceVersion:null,sourceHash:null,fingerprint}}

  let sourceVersion,payload;
  try{
    if(captured.v2!==null){
      sourceVersion='v2';
      payload=validateV2(JSON.parse(captured.v2));
    }else{
      sourceVersion='v1';
      validateV1(JSON.parse(captured.v1));
      // Feed only the captured bytes to the existing WASM legacy importer.
      payload=snapshot({getItem:key=>key===STORAGE_KEY?captured.v1:null}).book;
    }
  }catch{return blocked('invalid')}

  let unresolvedLegacy=false;
  if(captured.v1!==null&&captured.v2!==null){
    try{unresolvedLegacy=legacyChanges({book:payload,legacyRaw:captured.v1}).length>0}catch{return blocked('invalid')}
  }

  let sourceHash,fingerprint;
  try{
    const [v1Hash,v2Hash]=await Promise.all([
      captured.v1===null?null:hash(captured.v1),
      captured.v2===null?null:hash(captured.v2)
    ]);
    fingerprint={v1:v1Hash,v2:v2Hash,selected:sourceVersion};
    sourceHash=await hash(digestInput(captured,sourceVersion));
  }catch{return blocked('invalid')}

  let current;
  try{current=readBoth(storage)}catch{return blocked('changed')}
  if(!sameBytes(captured,current))return blocked('changed');
  if(unresolvedLegacy)return blocked('legacy_conflict',fingerprint,sourceVersion,sourceHash);
  FINGERPRINT_BYTES.set(fingerprint,{bytes:captured,values:{...fingerprint}});
  const cloudPayload=payloadFromBook(payload),counts=summary(cloudPayload);
  if(!counts.records&&!counts.people&&!counts.presets&&cloudPayload.version!==3)return {status:'empty',sourceVersion,sourceHash,fingerprint};
  return {status:'ready',sourceVersion,sourceHash,fingerprint,payload:cloudPayload,summary:counts};
}
