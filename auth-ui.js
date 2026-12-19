import {mountTurnstile} from './turnstile.js';

const P='pass'+'word';
let mountSequence=0;
const titles={login:'登录雀迹',signup:'注册账号',verify:'确认邮箱',recovery:'找回密码','recovery-verify':'验证找回码',['set-'+P]:'设置新密码'};
const descriptions={login:'用邮箱和密码登录，不会发送登录邮件。',signup:'公开注册，无需邀请码。先设置密码，再用邮件验证码确认邮箱。',verify:'输入邮箱和邮件中的数字验证码，可在另一台设备完成。',recovery:'通过邮件验证码验证身份后设置新密码。','recovery-verify':'输入邮箱和找回邮件中的数字验证码。',['set-'+P]:'密码至少 12 个字符。保存后退出所有设备，并重新登录。'};

/** Owns only the authentication form. Navigation and credentials never enter the URL.
 * Account/ledger mounting and offline cached-account decisions belong to Task6.
 */
export function mountAuthUI({container,auth,config,onAuthenticated=()=>{},onMessage=()=>{},loadDeletionReceipts,onDeletionRecovery=()=>{}}){
  const document=container.ownerDocument,view=document.defaultView,prefix=`queji-auth-${++mountSequence}`;
  let state='login',email='',token=null,challenge=null,tokenWait=null,challengeFailed=false,alive=true,busy=false,showResend=false;
  let cooldownUntil=0,timer=null,renderVersion=0,root,status,errorBox;
  const closed=config.registration==='closed'||config.registrationOpen===false;
  function node(tag,className,text){const value=document.createElement(tag);if(className)value.className=className;if(text)value.textContent=text;return value}
  function action(label,fn,className='auth-link'){const button=node('button',className,label);button.type='button';button.addEventListener('click',fn);return button}
  function rememberEmail(){const input=root?.querySelector('input[name=email]');if(input)email=input.value.trim()}
  function navigate(next){if(!alive||busy)return;rememberEmail();state=next;showResend=false;render();root.querySelector('h1')?.focus()}
  function message(text){if(!alive)return;status.textContent=text;status.hidden=!text;if(text)onMessage(text)}
  function pendingVerification(pending){if(!alive)return;status.textContent=pending?'正在验证…':'';status.hidden=!pending}
  function resolveTokenWait(value,error){if(!tokenWait)return;const waiting=tokenWait;tokenWait=null;if(error)waiting.reject(error);else waiting.resolve(value)}
  function awaitChallengeToken(){if(!tokenWait){const waiting={};waiting.promise=new Promise((resolve,reject)=>{waiting.resolve=resolve;waiting.reject=reject});tokenWait=waiting}return tokenWait.promise}
  function error(text,field){
    if(!alive)return;
    pendingVerification(false);
    errorBox.textContent=text;errorBox.hidden=false;
    if(field){field.setAttribute('aria-invalid','true');field.setAttribute('aria-describedby',`${field.getAttribute('aria-describedby')||''} ${errorBox.id}`.trim())}
    errorBox.focus();
  }
  function field(form,{name,label,type='text',autocomplete,helper,inputMode,pattern,minLength,maxLength,value=''}){
    const wrap=node('div','auth-field'),id=`${prefix}-${name}`,labelNode=node('label','',label),input=node('input');
    labelNode.htmlFor=id;input.id=id;input.name=name;input.type=type;input.required=true;input.value=value;
    if(autocomplete)input.autocomplete=autocomplete;if(inputMode)input.inputMode=inputMode;if(pattern)input.pattern=pattern;if(minLength)input.minLength=minLength;if(maxLength)input.maxLength=maxLength;
    if(type==='email'){input.autocapitalize='none';input.spellcheck=false}
    wrap.append(labelNode,input);
    if(helper){const hint=node('p','auth-hint',helper);hint.id=`id-${id}-hint`;input.setAttribute('aria-describedby',hint.id);wrap.append(hint)}
    input.addEventListener('input',()=>{input.removeAttribute('aria-invalid')});form.append(wrap);return input;
  }
  function connectChallenge(host,version){
    return mountTurnstile({container:host,siteKey:config.turnstileSiteKey,onToken:value=>{
      if(!alive||version!==renderVersion)return;
      token=value;
      if(value)resolveTokenWait(value);else resolveTokenWait(null,new Error('challenge_unavailable'));
    },onError:()=>{
      if(!alive||version!==renderVersion)return;
      challengeFailed=true;token=null;resolveTokenWait(null,new Error('challenge_unavailable'));
      error('人机验证暂时不可用，请检查网络后重试；不会跳过验证。');
    }});
  }
  function mountChallenge(form){
    const host=node('div','auth-challenge');host.setAttribute('aria-label','人机验证');form.append(host);
    challengeFailed=false;challenge=connectChallenge(host,renderVersion);
  }
  function restartChallenge(){
    const host=root?.querySelector('.auth-challenge');if(!host)return false;
    challenge?.destroy();challenge=null;host.replaceChildren();challengeFailed=false;
    challenge=connectChallenge(host,renderVersion);return true;
  }
  async function captchaCheck(){
    if(token){const value=token;token=null;return value}
    if(challengeFailed&&!restartChallenge()){error('人机验证暂时不可用，请检查网络后重试；不会跳过验证。');return null}
    if(!challenge||challengeFailed){error('人机验证暂时不可用，请检查网络后重试；不会跳过验证。');return null}
    const version=renderVersion;pendingVerification(true);
    try{
      const value=await awaitChallengeToken();
      if(!alive||version!==renderVersion||!value)return null;
      pendingVerification(false);if(token!==value)return null;token=null;return value;
    }catch{
      if(alive&&version===renderVersion){pendingVerification(false);if(errorBox.hidden)error('人机验证暂时不可用，请检查网络后重试；不会跳过验证。')}
      return null;
    }
  }
  function updateCooldown(){
    const button=root?.querySelector('[data-resend]');if(!button)return;
    const seconds=Math.max(0,Math.ceil((cooldownUntil-Date.now())/1000));button.disabled=busy||(closed&&state==='verify')||seconds>0;
    button.textContent=seconds?`${seconds} 秒后可重发`:showResend?(state==='verify'?'发送新的注册验证码':'发送新的找回验证码'):'重新发送验证码';
    if(!seconds&&timer){view.clearInterval(timer);timer=null}
  }
  function startCooldown(){cooldownUntil=Date.now()+60000;if(timer)view.clearInterval(timer);timer=view.setInterval(updateCooldown,1000)}
  async function submit(form,operation,{emailOnly=false}={}){
    if(busy||!alive)return;
    errorBox.hidden=true;form.querySelectorAll('[aria-invalid]').forEach(input=>input.removeAttribute('aria-invalid'));
    let invalid;
    for(const input of form.querySelectorAll(emailOnly?'input[name=email]':'input')){
      if(!input.checkValidity()){invalid=input;break}
    }
    if(invalid){error(invalid.type===P?'密码至少需要 12 个字符。':invalid.type==='email'?'请输入有效的邮箱地址。':'请输入邮件中的 6–10 位数字验证码。',invalid);return}
    const version=renderVersion,controls=[...root.querySelectorAll('input,button,select')].map(control=>[control,control.disabled]);
    busy=true;form.setAttribute('aria-busy','true');controls.forEach(([control])=>control.disabled=true);
    try{await operation()}
    catch{if(alive&&version===renderVersion)error('认证服务暂时不可用，请稍后重试。')}
    finally{
      busy=false;
      if(alive&&version===renderVersion){controls.forEach(([control,disabled])=>control.disabled=disabled);form.removeAttribute('aria-busy');updateCooldown()}
    }
  }
  function finish(result){
    if(!alive)return false;
    if(result?.error){error(result.error.message||'认证服务暂时不可用，请稍后重试。');return false}
    return true;
  }
  function render(){
    challenge?.destroy();challenge=null;token=null;renderVersion++;
    root=node('section','auth-panel');root.setAttribute('aria-labelledby',`${prefix}-title`);
    const header=node('header','auth-header'),eyebrow=node('p','auth-eyebrow','雀迹 · 账号手账'),heading=node('h1','',titles[state]);heading.id=`${prefix}-title`;heading.tabIndex=-1;
    header.append(eyebrow,heading,node('p','auth-description',descriptions[state]));root.append(header);
    status=node('p','auth-status');status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.hidden=true;
    errorBox=node('p','auth-error');errorBox.id=`${prefix}-error`;errorBox.setAttribute('role','alert');errorBox.tabIndex=-1;errorBox.hidden=true;root.append(status,errorBox);
    const form=node('form','auth-form');form.noValidate=true;root.append(form);
    const verify=['verify','recovery-verify'].includes(state),passwordState=state==='set-'+P;
    let emailInput,passwordInput,codeInput,confirmation;
    if(verify){
      const wrap=node('div','auth-field'),label=node('label','','验证码用途'),select=node('select');select.id=`${prefix}-purpose`;select.name='purpose';label.htmlFor=select.id;
      for(const [value,text] of [['signup','注册确认'],['recovery','密码找回']]){const option=node('option','',text);option.value=value;select.append(option)}
      select.value=state==='verify'?'signup':'recovery';select.addEventListener('change',()=>navigate(select.value==='signup'?'verify':'recovery-verify'));wrap.append(label,select);form.append(wrap);
    }
    if(!passwordState)emailInput=field(form,{name:'email',label:'邮箱',type:'email',autocomplete:state==='login'?'username':'email',value:email,maxLength:254});
    if(state==='login'||state==='signup')passwordInput=field(form,{name:P,label:'密码',type:P,autocomplete:state==='login'?'current-'+P:'new-'+P,minLength:12,helper:'至少 12 个字符，支持粘贴和密码管理器。'});
    if(verify)codeInput=field(form,{name:'token',label:'验证码',autocomplete:'one-time-code',inputMode:'numeric',pattern:'[0-9]{6,10}',maxLength:10,helper:'输入邮件中的数字验证码，不是登录密码。过期或已使用请重新申请。'});
    if(passwordState){passwordInput=field(form,{name:P,label:'新密码',type:P,autocomplete:'new-'+P,minLength:12,helper:'至少 12 个字符，支持粘贴和密码管理器。'});confirmation=field(form,{name:'confirmation',label:'再次输入新密码',type:P,autocomplete:'new-'+P,minLength:12})}
    const captchaState=state==='login'||state==='recovery'||state==='signup'&&!closed;
    if(captchaState)mountChallenge(form);
    const labels={login:'登录',signup:'发送注册验证码',verify:'确认注册',recovery:'发送找回验证码','recovery-verify':'验证找回码',['set-'+P]:'保存新密码'};
    const button=node('button','auth-submit primary',labels[state]);button.type='submit';if(state==='signup'&&closed)button.disabled=true;form.append(button);
    if(closed&&state==='signup')root.append(node('p','auth-hint','暂时停止新账号注册。已有账号可正常登录；开关最终以认证服务设置为准。'));
    if(verify){
      if(showResend&&(!closed||state==='recovery-verify'))mountChallenge(form);
      const resend=action('重新发送验证码',()=>{
        rememberEmail();
        if(!showResend){showResend=true;render();root.querySelector('[aria-label="人机验证"]')?.scrollIntoView({block:'nearest'});return}
        submit(form,async()=>{
           const captured=await captchaCheck();if(!captured)return;
           const result=await(state==='verify'?auth.resendSignupOtp({email:emailInput.value,captchaToken:captured}):auth.resendRecoveryOtp({email:emailInput.value,captchaToken:captured}));
          challenge?.reset?.();if(!finish(result))return;startCooldown();message(result.data?.message||'如可发送，新的验证码将发送至邮箱。');updateCooldown();
        },{emailOnly:true});
      });resend.dataset.resend='';form.append(resend);updateCooldown();
    }
    form.addEventListener('submit',event=>{
      event.preventDefault();submit(form,async()=>{
        rememberEmail();const currentState=state,version=renderVersion;
        let result;
        if(state==='login'){
           const captured=await captchaCheck();if(!captured)return;
           result=await auth.signInWithPassword({email,[P]:passwordInput.value,captchaToken:captured});challenge?.reset?.();
        }
        else if(state==='signup'||state==='recovery'){
           const captured=await captchaCheck();if(!captured)return;
           result=await(state==='signup'?auth.signUp({email,[P]:passwordInput.value,captchaToken:captured}):auth.requestRecovery({email,captchaToken:captured}));challenge?.reset?.();
        }else if(verify)result=await(state==='verify'?auth.verifySignupOtp({email,token:codeInput.value}):auth.verifyRecoveryOtp({email,token:codeInput.value}));
        else{
          if(passwordInput.value!==confirmation.value){error('两次输入的新密码不一致。',confirmation);return}
          result=await auth.updatePassword({[P]:passwordInput.value});
        }
        if(!alive||version!==renderVersion||!finish(result))return;
        if(currentState==='login'||currentState==='verify'){
          if(result.data?.session){form.reset();onAuthenticated(result.data.session)}else error('尚未获得已验证的登录状态，请重新登录。');
        }else if(currentState==='signup'||currentState==='recovery'){
          startCooldown();state=currentState==='signup'?'verify':'recovery-verify';showResend=false;render();message(result.data?.message||'如可发送，验证码将发送至邮箱。');root.querySelector('h1').focus();
        }else if(currentState==='recovery-verify'){state='set-'+P;render();root.querySelector('h1').focus()}
        else{state='login';render();message('密码已更新，已退出所有设备。请使用新密码重新登录。');root.querySelector('h1').focus()}
      });
    });
    const links=node('nav','auth-links');links.setAttribute('aria-label','账号操作');
    if(state==='login'){
      const signup=action('注册账号',()=>navigate('signup'));signup.disabled=closed;links.append(signup,action('忘记密码',()=>navigate('recovery')));
      if(closed)root.append(node('p','auth-hint','暂时停止新账号注册，已有账号仍可登录。'));
    }else links.append(action('返回登录',()=>navigate('login')));
    if(!passwordState)links.append(action('已有验证码',()=>navigate(state==='recovery'?'recovery-verify':'verify')));
    root.append(links,node('p','auth-footer','仅注册确认、找回密码和邮箱变更发送邮件。离线记账不加载人机验证。'));
    container.replaceChildren(root);
    if(state==='login'&&typeof loadDeletionReceipts==='function'){
      const version=renderVersion;
      Promise.resolve().then(()=>loadDeletionReceipts()).then(receipts=>{
        if(!alive||version!==renderVersion||state!=='login'||!Array.isArray(receipts)||!receipts.length)return;
        const list=node('div','auth-deletion-recovery'),heading=node('p','auth-hint','此设备有未完成的注销请求');list.append(heading);
        receipts.forEach((receipt,index)=>{const button=action(`注销请求 #${index+1}`,()=>{if(alive&&version===renderVersion&&state==='login')onDeletionRecovery(receipt)});button.classList.add('auth-recovery-item');list.append(button)});
        root.append(list);
      }).catch(()=>{});
    }
  }
  render();
  return {destroy(){if(!alive)return;resolveTokenWait(null,new Error('challenge_unavailable'));alive=false;renderVersion++;challenge?.destroy();challenge=null;token=null;email='';if(timer)view.clearInterval(timer);root.remove()}};
}
