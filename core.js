import initWasm, {dispatch,initSync} from './wasm/queji_core.js';

const wasmUrl=new URL('./wasm/queji_core_bg.wasm',import.meta.url);
let runtime='browser';
if(globalThis.process?.versions?.node){
  runtime='node';
  const {readFile}=await import('node:fs/promises');
  const bytes=await readFile(wasmUrl);
  initSync({module:bytes});
}else{
  await initWasm(wasmUrl);
}

export function invoke(operation,payload={}){
  const raw=dispatch(JSON.stringify({op:operation,payload},(_key,value)=>typeof value==='number'&&!Number.isFinite(value)?{__quejiNonFiniteNumber:String(value)}:value));
  let envelope;
  try{envelope=JSON.parse(raw)}catch{throw new Error('WASM 核心返回了无效结果。')}
  if(envelope?.ok===true)return envelope.value;
  if(envelope?.ok===false){const error=new Error(envelope.message||'WASM 账本操作失败。');if(envelope.code)error.code=envelope.code;if(envelope.field)error.field=envelope.field;throw error}
  throw new Error('WASM 核心返回了无效结果。');
}

export function coreInfo(){return {...invoke('core.version'),initialized:true,runtime}}
