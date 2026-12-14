import {icon} from './ui.js';
const PLATFORM=new Set(['phone','tablet','desktop','unknown']);
const SYNC=new Set(['synced','pending','offline','expired','conflict','unavailable','unknown']);
const QUEUE=new Set(['0','1','2-10','10+']);
const ERROR=new Set(['offline','unauthenticated','forbidden','conflict','invalid','retryable','local-error','none']);
const APP_VERSION=/^[0-9]{1,4}(\.[0-9]{1,4}){0,3}$/;
export function filterFeedbackDiagnostics(input){
 if(!input||typeof input!=='object'||Array.isArray(input))return {};
 const out={};
 for(const key of ['appVersion','platform','syncStatus','online','protocolVersion','queueCountBucket','errorCode']){
  const value=input[key];
  if(key==='appVersion'&&typeof value==='string'&&APP_VERSION.test(value))out[key]=value;
  else if(key==='platform'&&PLATFORM.has(value))out[key]=value;
  else if(key==='syncStatus'&&SYNC.has(value))out[key]=value;
  else if(key==='online'&&typeof value==='boolean')out[key]=value;
  else if(key==='protocolVersion'&&value===1)out[key]=value;
  else if(key==='queueCountBucket'&&QUEUE.has(value))out[key]=value;
  else if(key==='errorCode'&&ERROR.has(value))out[key]=value;
 }
 while(new TextEncoder().encode(JSON.stringify(out)).byteLength>4096){const key=['errorCode','syncStatus','queueCountBucket','platform','appVersion','protocolVersion','online'].find(k=>Object.hasOwn(out,k));if(!key)break;delete out[key]}
 return out;
}
const uuid=()=>globalThis.crypto.randomUUID();
const signature=value=>JSON.stringify(value);
export function createFeedbackSubmission({api,appVersion='',getDiagnostics=()=>({}),uuid:makeId=uuid}){
 let prior=null,inFlight=null;
 return {
  async submit(input){
   if(!api||typeof api.submitFeedback!=='function')throw new Error('反馈暂不可用。');
   if(!input||!['problem','suggestion'].includes(input.category)||typeof input.body!=='string'||input.body.length<10||input.body.length>2000)throw new Error('反馈内容需为 10–2,000 个字符。');
   const fields={category:input.category,body:input.body,contactAllowed:Boolean(input.contactAllowed)},key=signature({...fields,includeDiagnostics:Boolean(input.includeDiagnostics)});
   if(prior?.key===key&&prior.receipt)return prior.receipt;
   if(inFlight?.key===key)return inFlight.promise;
   if(prior?.key!==key){const diagnostics=filterFeedbackDiagnostics({...(input.includeDiagnostics?getDiagnostics():{}),...(APP_VERSION.test(appVersion)?{appVersion}:{})});prior={key,payload:{...fields,diagnostics},operationId:makeId(),receipt:null}}
   const operation=prior,{operationId,payload}=operation;
   const promise=(async()=>{const receipt=await api.submitFeedback({operationId,...payload});operation.receipt=receipt;return receipt})().finally(()=>{if(inFlight?.promise===promise)inFlight=null});
   inFlight={key,promise};return promise;
  }
 };
}
const escText=(root,selector,value)=>{const node=root.querySelector(selector);if(node)node.textContent=value??''};
export function openFeedback({api,trigger,appVersion='',getDiagnostics=()=>({}),onMessage}){
 const dialog=document.createElement('dialog');dialog.className='feedback-dialog';dialog.setAttribute('aria-labelledby','feedback-title');
 dialog.innerHTML=`<header><h2 id="feedback-title" tabindex="-1">反馈与建议</h2><button type="button" data-f="close" class="feedback-close" aria-label="关闭反馈" title="关闭">${icon('x',20)}</button></header>
 <nav class="feedback-tabs" aria-label="反馈视图"><button type="button" data-f="compose" aria-pressed="true">提交反馈</button><button type="button" data-f="list" aria-pressed="false">我的反馈</button></nav>
 <form data-f="form"><fieldset><legend>类型</legend><label><input type="radio" name="category" value="problem" checked> 遇到问题</label><label><input type="radio" name="category" value="suggestion"> 提出建议</label></fieldset>
 <p class="feedback-version" data-f="app-version"></p><label class="feedback-label" for="feedback-body">反馈内容</label><textarea id="feedback-body" name="body" aria-describedby="feedback-length" minlength="10" maxlength="2000" required></textarea><p id="feedback-length" class="feedback-hint">10–2,000 字符，部分表情计为 2 个。请勿填写密码、验证码或完整账本。</p>
 <label class="feedback-option"><input type="checkbox" name="contact"> 允许通过注册邮箱联系我</label><label class="feedback-option"><input type="checkbox" name="diagnostics"> 附带设备与同步诊断</label><p class="feedback-diagnostics" data-f="diagnostic-preview" hidden></p>
 <p class="feedback-error" data-f="error" role="alert"></p><div class="feedback-actions"><button type="submit" class="feedback-primary" data-f="submit">提交反馈</button></div></form>
 <section data-f="history" hidden aria-live="polite"><p data-f="history-state" role="status"></p><ol data-f="items"></ol></section>`;
 const $=key=>dialog.querySelector(`[data-f="${key}"]`),form=$('form'),body=form.elements.body,diagnosticsToggle=form.elements.diagnostics,error=$('error');
 const submission=createFeedbackSubmission({api,appVersion,getDiagnostics});let busy=false;
 $('app-version').textContent=APP_VERSION.test(appVersion)?`应用版本：${appVersion}`:'应用版本未提供';
 const preview=()=>{$('diagnostic-preview').hidden=!diagnosticsToggle.checked;if(!diagnosticsToggle.checked){$('diagnostic-preview').textContent='';return}const filtered=filterFeedbackDiagnostics({...getDiagnostics(),...(appVersion?{appVersion}:{})});$('diagnostic-preview').textContent=JSON.stringify(filtered)};
 function show(view){const compose=view==='compose';form.hidden=!compose;$('history').hidden=compose;$('compose').setAttribute('aria-pressed',String(compose));$('list').setAttribute('aria-pressed',String(!compose));if(!compose)void loadFeedback()}
 async function loadFeedback(){const list=$('items');list.replaceChildren();escText(dialog,'[data-f="history-state"]','正在加载…');try{if(typeof api?.listFeedback!=='function')throw Error();const rows=await api.listFeedback();if(!Array.isArray(rows))throw Error();for(const item of rows){const li=document.createElement('li'),title=document.createElement('strong'),status=document.createElement('span'),content=document.createElement('p');title.textContent=item.category==='suggestion'?'建议':'问题';status.textContent=item.status==='replied'?'已回复':item.status==='processing'?'处理中':item.status==='closed'?'已关闭':'待查看';content.textContent=item.body||'';li.append(title,status,content);if(item.reply){const reply=document.createElement('p');reply.className='feedback-reply';reply.textContent=`回复：${item.reply}`;li.append(reply)}list.append(li)}escText(dialog,'[data-f="history-state"]',rows.length?'':'暂无反馈。')}catch{escText(dialog,'[data-f="history-state"]','反馈记录暂不可用，请稍后重试。')}}
 $('close').onclick=()=>dialog.close();$('compose').onclick=()=>show('compose');$('list').onclick=()=>show('list');diagnosticsToggle.onchange=preview;preview();
 form.onsubmit=async event=>{event.preventDefault();if(busy)return;const input={category:form.elements.category.value,body:body.value,contactAllowed:form.elements.contact.checked,includeDiagnostics:diagnosticsToggle.checked};busy=true;form.setAttribute('aria-busy','true');for(const control of form.elements)control.disabled=true;error.textContent='';try{await submission.submit(input);body.value='';form.elements.contact.checked=false;diagnosticsToggle.checked=false;preview();onMessage?.('反馈已提交');}catch(e){error.textContent=e?.message||'提交失败，请检查网络后重试。'}finally{busy=false;form.removeAttribute('aria-busy');for(const control of form.elements)control.disabled=false}};
 dialog.addEventListener('close',()=>{dialog.remove();const target=trigger?.isConnected?trigger:document.querySelector('[data-action="feedback"]:not([hidden])');target?.focus({preventScroll:true})},{once:true});
 document.body.append(dialog);dialog.showModal();dialog.querySelector('h2').focus({preventScroll:true});return dialog;
}
