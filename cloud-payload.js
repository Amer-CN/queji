import {canonicalPayload} from './sync-merge.js';

const LIMIT=16*1024*1024;
const tooLarge=()=>{const error=new Error('云账本超过 16 MiB 上传限制。');error.code='payload-too-large';throw error};

export function assertCloudPayloadSize(payload,canonical){
  const serialized=JSON.stringify(payload);
  if(typeof serialized!=='string')tooLarge();
  const jsonBytes=new TextEncoder().encode(serialized).byteLength;
  if(jsonBytes>LIMIT)tooLarge();
  const canonicalBytes=new TextEncoder().encode(canonical??canonicalPayload(payload)).byteLength;
  if(canonicalBytes>LIMIT)tooLarge();
  return {jsonBytes,canonicalBytes};
}
