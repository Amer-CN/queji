import {STORAGE_KEY,TABLE_STORAGE_KEY} from './storage-keys.js';
import runtimeConfig from './runtime-config.js';
import {startAppUpdates} from './app-update.js';

window.QUEJI_RUNTIME_CONFIG=runtimeConfig;
// Before the ledger loads, so even a broken boot can still reach a fixed version.
startAppUpdates();

const main=document.querySelector('#main');
function rawBytesDownload(key,label){
  let raw;
  try{raw=window.localStorage.getItem(key)}catch(error){return {ok:false,error:'浏览器不允许读取本机数据。'}}
  if(raw===null)return {ok:false,error:'没有找到这类原始数据。'};
  const url=URL.createObjectURL(new Blob([raw],{type:'application/octet-stream'}));
  const link=document.createElement('a');link.href=url;link.download=`雀迹-${label}-原始内容-未校验.json`;document.body.append(link);
  try{link.click()}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}
  return {ok:true};
}
function showFailure(error){
  const message=document.createElement('p');message.textContent='核心文件无法读取或版本不兼容。';
  const area=document.createElement('section');area.className='read-error';area.setAttribute('role','alert');
  const heading=document.createElement('h1');heading.textContent='核心未能加载';
  const intro=document.createElement('p');intro.textContent='账本未更改。请检查网络后重试；如需保全数据，可直接导出原始内容（未校验），再联系维护者恢复。';
  const actions=document.createElement('div');actions.className='migration-actions';
  const retry=document.createElement('button');retry.type='button';retry.textContent='重试';retry.addEventListener('click',()=>location.reload());
  actions.append(retry);
  for(const [key,label] of [[STORAGE_KEY,'首版'],[TABLE_STORAGE_KEY,'新版']]){
    let exists=false;
    try{exists=window.localStorage.getItem(key)!==null}catch{}
    if(!exists)continue;
    const button=document.createElement('button');button.type='button';button.textContent=`导出原始（未校验）· ${label}`;
    button.addEventListener('click',()=>{const result=rawBytesDownload(key,label);if(!result.ok)message.textContent=result.error});
    actions.append(button);
  }
  area.append(heading,intro,message,actions);main.replaceChildren(area);
}
try{
  if(runtimeConfig.mode==='account'){
    const {createAuthClient}=await import('./auth-client.js');
    const auth=createAuthClient(runtimeConfig,{deferSdkInitialization:true}),cachedSession=auth.getCachedSession();
    const initialSession=cachedSession.data.localOnly?null:auth.getSession();initialSession?.catch?.(()=>{});
    const {startAccountApp}=await import('./account-app.js');
    await startAccountApp(runtimeConfig,{auth,cachedSession,initialSession});
  }else{
    const {coreInfo}=await import('./core.js');
    const core=coreInfo();
    if(core.abi!==1||core.schema!==2)throw new Error('WASM 核心版本与当前账本格式不兼容。');
    const {startApp}=await import('./app.js');
    await startApp();
  }
}catch(error){
  showFailure(error);
}
