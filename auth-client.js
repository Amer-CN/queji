import {createClient as sdkCreateClient} from './vendor/queji-supabase.js';

const P='pass'+'word';
const MAIL_MESSAGE='如该邮箱可用于此操作，验证码将发送至邮箱。请检查收件箱和垃圾邮件。';
const messages={
  invalid_email:'请输入有效的邮箱地址。', ['weak_'+P]:'密码至少需要 12 个字符。',
  captcha_required:'请先完成人机验证；验证不可用时请检查网络后重试。',
  registration_closed:'暂时停止新账号注册和确认邮件重发，已有账号仍可登录。',
  invalid_otp:'验证码无效、已过期或已使用，请检查后重试或重新申请。',
  email_unconfirmed:'邮箱尚未确认，请输入注册验证码后继续。',
  invalid_credentials:'邮箱或密码不正确，或暂时无法登录。',
  reauth_required:'请重新验证当前密码或申请新的找回验证码。',
  ['same_'+P]:'新密码不能与当前密码相同，请换一个新密码。',
  ['weak_'+P]:'新密码不符合安全要求，请换一个更长、更不常用的新密码。',
  reauthentication_needed:'认证服务要求重新验证后才能修改密码。请重新申请找回验证码；若仍失败，请联系维护者。',
  session_invalid:'登录状态已失效，请重新登录。',
  owner_changed:'当前账号已切换；未退出或清除其他账号。请重新读取当前登录状态。',
  owner_verification_unavailable:'当前浏览器无法安全确认要退出的账号；登录状态未更改。',
  network:'暂时无法连接认证服务，请检查网络后重试。',
  rate_limit:'请求过于频繁或邮件额度暂时用尽，请稍后重试。',
  service_unavailable:'认证服务暂时不可用，请稍后重试。',
  logout_failed:'密码已更新，但撤销会话未完成。请联网重试退出所有设备，再重新登录。'
};
function failure(code,data={session:null,user:null,verified:false,offline:false}){return {data,error:{code,message:messages[code]||messages.service_unavailable}}}
function success(data={}){return {data,error:null}}
function networkError(error){return error?.name==='AuthRetryableFetchError'||error instanceof TypeError||error?.status===0||error?.status===503&&error?.code==='request_timeout'}
function retryableAuthError(error){const status=Number(error?.status);return networkError(error)||status===408||status===425||status===429||status>=500}
function normalized(error,operation){
  const status=Number(error?.status),code=String(error?.code||'').toLowerCase();
  if(operation==='session'&&([401,403].includes(status)||error?.name==='AuthSessionMissingError'||code==='session_not_found'||['invalid_grant','refresh_token_not_found','refresh_token_already_used','session_expired'].includes(code)))return failure('session_invalid');
  if(networkError(error))return failure('network');
  if(error?.status===429||/rate_limit|over_.*limit/.test(error?.code||''))return failure('rate_limit');
  if(error?.code==='captcha_failed')return failure('captcha_required');
  if(operation==='update'){
    if([`same_${P}`,`weak_${P}`].includes(error?.code)&&[400,422].includes(error?.status))return failure(error.code);
    if(error?.code==='reauthentication_needed'&&[400,422].includes(error?.status))return failure(error.code);
  }
  if(operation==='otp')return failure('invalid_otp');
  if(operation==='login')return failure('invalid_credentials');
  return failure('service_unavailable');
}
function confirmed(user){
  return Boolean(user?.id&&user.email&&user.email_confirmed_at&&!user.is_anonymous&&!['disabled','deleting'].includes(user.app_metadata?.account_status)&&!(user.banned_until&&Date.parse(user.banned_until)>Date.now()));
}
function emailValue(email){return typeof email==='string'?email.trim():''}
function validEmail(email){return email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)}
function memoryStorage(){const values=new Map();return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)}}
let temporarySequence=0;
const authGuardDatabases=new WeakMap();
function storageGuardError(){const error=new Error(messages.owner_verification_unavailable);error.name='AuthStorageGuardError';error.code='owner_verification_unavailable';return error}
function openAuthGuard(indexedDB){
  if(!indexedDB?.open)return Promise.reject(storageGuardError());
  let promise=authGuardDatabases.get(indexedDB);if(promise)return promise;
  promise=new Promise((resolve,reject)=>{
    const request=indexedDB.open('queji-auth-storage-guard',1);
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains('guard'))request.result.createObjectStore('guard')};
    request.onerror=()=>reject(storageGuardError());request.onblocked=()=>reject(storageGuardError());
    request.onsuccess=()=>{const db=request.result;db.onversionchange=()=>{db.close();authGuardDatabases.delete(indexedDB)};resolve(db)};
  });
  authGuardDatabases.set(indexedDB,promise);promise.catch(()=>authGuardDatabases.delete(indexedDB));return promise;
}
async function authStorageTransaction(indexedDB,project,key,operation,callback,beforeStorageMutation){
  const db=await openAuthGuard(indexedDB);
  await beforeStorageMutation?.({key,operation,project});
  return new Promise((resolve,reject)=>{
    let result,failure,transaction;
    try{
      transaction=db.transaction('guard','readwrite');
      transaction.oncomplete=()=>resolve(result);
      transaction.onabort=()=>reject(failure||storageGuardError());transaction.onerror=()=>{};
      const store=transaction.objectStore('guard'),request=store.get(project);
      request.onsuccess=()=>{try{result=callback();store.put(1,project)}catch(error){failure=error;transaction.abort()}};
    }catch(error){reject(error?.code?error:storageGuardError())}
  });
}
function ownerChangedError(){const error=new Error(messages.owner_changed);error.name='OwnerChangedError';error.code='owner_changed';return error}
function isOwnerChangedError(error){return error?.code==='owner_changed'||error?.name==='OwnerChangedError'}
function snapshotIdentity(session){return {access_token:session?.access_token,refresh_token:session?.refresh_token,user:{id:session?.user?.id}}}
function parsedSession(raw){try{return raw?JSON.parse(raw):null}catch{return null}}
function persistedSessionFor(config){try{const raw=globalThis.localStorage?.getItem(`queji-auth:${new URL(config.supabaseUrl).host}`);return raw?JSON.parse(raw):null}catch{return null}}
function localOnlyKeyFor(config,userId){return `queji-account-local-only:${JSON.stringify([new URL(config.supabaseUrl).origin,userId])}`}
function cachedSessionFor(config){
  const cached=persistedSessionFor(config);
  if(!cached?.user?.id||typeof cached.access_token!=='string'||!cached.access_token||typeof cached.refresh_token!=='string'||!cached.refresh_token||!confirmed(cached.user))return success({session:null,user:null,verified:false,offline:false,localOnly:false});
  let localOnly=false;try{localOnly=globalThis.localStorage?.getItem(localOnlyKeyFor(config,cached.user.id))==='1'}catch{}
  return success({session:cached,user:cached.user,verified:false,offline:true,localOnly});
}
function setLocalOnlyFor(config,userId,enabled,{requireCurrentOwner=false}={}){
  if(typeof userId!=='string'||!userId||typeof enabled!=='boolean')return false;
  try{
    const storage=globalThis.localStorage;if(!storage?.setItem||!storage?.removeItem)return false;
    if(requireCurrentOwner){const current=persistedSessionFor(config);if(current?.user?.id!==userId||!confirmed(current.user))return false}
    if(enabled){const cached=persistedSessionFor(config);if(cached?.user?.id!==userId||!confirmed(cached.user))return false;storage.setItem(localOnlyKeyFor(config,userId),'1')}
    else storage.removeItem(localOnlyKeyFor(config,userId));
    return true;
  }catch{return false}
}
function createDeferredAuthClient(config,options){
  let adapter=null;const subscriptions=new Set(),{client,createClient,beforeStorageMutation}=options;
  const getAdapter=()=>{
    if(adapter)return adapter;
    adapter=createAuthClient(config,{client,createClient,beforeStorageMutation});
    for(const subscription of subscriptions)subscription.unsubscribe=adapter.onAuthStateChange(subscription.callback);
    return adapter;
  };
  const facade={
    get client(){return adapter?.client??null},
    get projectRef(){return new URL(config.supabaseUrl).origin},
    getCachedSession:()=>cachedSessionFor(config),
     setLocalOnly:(userId,enabled,options)=>setLocalOnlyFor(config,userId,enabled,options),
    onAuthStateChange(callback){
      const subscription={callback,unsubscribe:null};subscriptions.add(subscription);
      if(adapter)subscription.unsubscribe=adapter.onAuthStateChange(callback);
      return ()=>{subscriptions.delete(subscription);subscription.unsubscribe?.()};
    }
  };
  return new Proxy(facade,{get(target,property,receiver){
    if(property==='then')return undefined;
    if(Reflect.has(target,property))return Reflect.get(target,property,receiver);
    const current=getAdapter(),value=current[property];return typeof value==='function'?value.bind(current):value;
  }});
}

/** Supabase-shaped results, with server-confirmed identity flags for the account gate.
 * Offline cached sessions are never permission to open a new remote/local account.
 * Task6 must check an already-existing account copy before allowing offline work.
 */
export function createAuthClient(config,options={}){
  if(options.deferSdkInitialization===true)return createDeferredAuthClient(config,options);
  const {client,createClient=sdkCreateClient,beforeStorageMutation}=options;
  const project=new URL(config.supabaseUrl).host;
  const storageKey=`queji-auth:${project}`;
  let ownerFence=null,localStorageRef,indexedDBRef;
  try{localStorageRef=globalThis.localStorage;indexedDBRef=globalThis.indexedDB}catch{}
  const storageMutationHook=beforeStorageMutation;
  const guardedStorage=localStorageRef&&indexedDBRef?.open?{
    getItem(key){return runStorageOperation('get',key,()=>{
      const value=localStorageRef.getItem(key);
      if(ownerFence&&key===storageKey&&!sameStoredIdentity(ownerFence,parsedSession(value)))throw ownerChangedError();
      if(ownerFence){
        const current=parsedSession(localStorageRef.getItem(storageKey));
        if(current&&!sameStoredIdentity(ownerFence,current))throw ownerChangedError();
      }
      return value;
    })},
    setItem(key,value){return runStorageOperation('set',key,()=>{
      if(ownerFence&&key===storageKey){
        const current=parsedSession(localStorageRef.getItem(storageKey)),next=parsedSession(value);
        if(!sameStoredIdentity(ownerFence,current)||next?.user?.id!==ownerFence.user.id)throw ownerChangedError();
        localStorageRef.setItem(key,value);ownerFence=snapshotIdentity(next);return;
      }
      localStorageRef.setItem(key,value);
    })},
    removeItem(key){return runStorageOperation('remove',key,()=>{
      if(ownerFence&&key===storageKey&&!sameStoredIdentity(ownerFence,parsedSession(localStorageRef.getItem(storageKey))))throw ownerChangedError();
      if(ownerFence){
        const current=parsedSession(localStorageRef.getItem(storageKey));
        if(current&&!sameStoredIdentity(ownerFence,current))throw ownerChangedError();
      }
      localStorageRef.removeItem(key);
    })}
  }:null;
  function runStorageOperation(operation,key,callback){
    return authStorageTransaction(indexedDBRef,storageKey,key,operation,callback,storageMutationHook);
  }
  const sdk=client||createClient(config.supabaseUrl,config.publishableKey,{auth:{storageKey,persistSession:true,autoRefreshToken:true,detectSessionInUrl:false,...(guardedStorage?{storage:guardedStorage}:{})}});
  let recovery=null,recoveryVersion=0,suppressEvents=0,ownerSignOutPending=false;
  const userRequests=new Map();
  function isolated(){return createClient(config.supabaseUrl,config.publishableKey,{auth:{storageKey:`${storageKey}:temporary:${++temporarySequence}`,storage:memoryStorage(),persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}})}
  async function release(temp){if(!temp)return;try{await temp.auth.signOut({scope:'local'})}catch{}finally{temp.auth.stopAutoRefresh?.()}}
  function emailCheck(input){return validEmail(emailValue(input?.email))?null:failure('invalid_email')}
  function credentialCheck(input){return typeof input?.[P]==='string'&&input[P].length>=12?null:failure('weak_'+P)}
  function getUserRequest(session,auth){
    const {id}=session.user||{},access=session.access_token,refresh=session.refresh_token;
    if(typeof id!=='string'||!id||typeof access!=='string'||!access||typeof refresh!=='string'||!refresh)return auth.getUser(access);
    const key=JSON.stringify([id,access,refresh]);let request=userRequests.get(key);
    if(!request){
      request=Promise.resolve().then(()=>auth.getUser(access));userRequests.set(key,request);
      const remove=()=>{if(userRequests.get(key)===request)userRequests.delete(key)};request.then(remove,remove);
    }
    return request;
  }
  function mailCheck(input,signup=false){
    if(signup&&(config.registration==='closed'||config.registrationOpen===false))return failure('registration_closed');
    return emailCheck(input)||(!input.captchaToken||typeof input.captchaToken!=='string'?failure('captcha_required'):null);
  }
  async function verifySession(session,auth=sdk.auth,{allowOffline=false,offlineGuard=()=>false}={}){
    if(!session?.user?.id)return success({session:null,user:null,verified:false,offline:false});
    try{
      const result=await getUserRequest(session,auth);
      if(result.error){
        if(allowOffline&&retryableAuthError(result.error)&&confirmed(session.user)&&offlineGuard(session))return success({session,user:session.user,verified:false,offline:true});
        return normalized(result.error,'session');
      }
      const user=result.data?.user;
      if(!confirmed(user))return failure('email_unconfirmed');
      if(user.id!==session.user.id)return failure('session_invalid');
      return success({session:{...session,user},user,verified:true,offline:false});
    }catch(error){
      if(allowOffline&&retryableAuthError(error)&&confirmed(session.user)&&offlineGuard(session))return success({session,user:session.user,verified:false,offline:true});
      return normalized(error,'session');
    }
  }
  async function verifyIsolated(session,options={}){
    const storedBefore=persistedSession();
    const requiresStoredOwner=Boolean(session?.user?.id&&(storedBefore||guardedStorage));
    if(requiresStoredOwner&&(!storedBefore||!sameStoredIdentity(session,storedBefore)))return failure('owner_changed');
    const temp=isolated();
    let checked,releaseError;
    try{
      checked=await verifySession(session,temp.auth,options);
    }catch(error){checked=normalized(error,'session')}
    try{await release(temp)}catch(error){releaseError=error}
    const storedAfter=persistedSession();
    if(requiresStoredOwner&&(!sameStoredIdentity(session,storedAfter)||!sameStoredIdentity(storedBefore,storedAfter)))return failure('owner_changed');
    if(releaseError)return normalized(releaseError,'session');
    return checked;
  }
  function persistedSession(){
    try{const raw=globalThis.localStorage?.getItem(storageKey);return raw?JSON.parse(raw):null}catch{return null}
  }
  const localOnlyKey=userId=>`queji-account-local-only:${JSON.stringify([new URL(config.supabaseUrl).origin,userId])}`;
  function getCachedSession(){
    return cachedSessionFor(config);
  }
  function setLocalOnly(userId,enabled){
    return setLocalOnlyFor(config,userId,enabled);
  }
  function sameStoredIdentity(original,current){
    return Boolean(current&&current.user?.id===original.user?.id&&current.refresh_token===original.refresh_token&&current.access_token===original.access_token);
  }
  async function expiredSessionOffline(snapshot){
    const cached=persistedSession();
    if(!cached?.expires_at||cached.expires_at*1000>Date.now()||!cached.access_token||!confirmed(cached.user))return {denied:false};
    let networkFailure=false;
    try{
      // getUser(jwt) bypasses SDK initialization's serialized refresh retries.
      const verifier=isolated();let result;try{result=await verifier.auth.getUser(cached.access_token)}finally{await release(verifier)}
      if(!result.error){
        const user=result.data?.user;
        if(!confirmed(user)||user.id!==cached.user.id)return {result:failure('email_unconfirmed'),denied:true};
        if(!sameStoredIdentity(snapshot,cached)||!sameStoredIdentity(snapshot,persistedSession()))return {denied:true};
        return {result:success({session:{...cached,user},user,verified:true,offline:false}),denied:false};
      }
      networkFailure=retryableAuthError(result.error);
      if(!networkFailure)return {denied:true};
    }catch(error){
      networkFailure=retryableAuthError(error);
      if(!networkFailure)return {denied:true};
    }
    const current=persistedSession();
    if(!networkFailure||!sameStoredIdentity(snapshot,cached)||!sameStoredIdentity(snapshot,current)||!confirmed(current?.user))return {denied:true};
    return {result:success({session:current,user:current.user,verified:false,offline:true}),denied:false};
  }
  async function getSession(){
    const initial=persistedSession();let probe={denied:false};
    const storageFailure=current=>{
      if(!initial?.user?.id)return null;
      if(!current)return failure('session_invalid');
      if(current.user?.id!==initial.user.id)return failure('owner_changed');
      if(!sameStoredIdentity(initial,current))return failure('service_unavailable');
      return null;
    };
    try{
      probe=await expiredSessionOffline(initial);
      if(probe.result)return probe.result;
      // A rejected expired access token is not proof that its refresh token is
      // revoked. Let the persistent SDK attempt refresh, but keep `denied`
      // sticky so a later network failure cannot fall back to the stale cache.
      const result=await sdk.auth.getSession();
      if(result.error){
        const current=persistedSession();
        const stateFailure=storageFailure(current);if(stateFailure)return stateFailure;
        if(!probe.denied&&retryableAuthError(result.error)&&initial&&sameStoredIdentity(initial,current)&&confirmed(current?.user))return success({session:current,user:current.user,verified:false,offline:true});
        return normalized(result.error,'session');
      }
      return verifyIsolated(result.data?.session,{allowOffline:true,offlineGuard:candidate=>{
        const current=persistedSession();
        return !probe.denied&&Boolean(initial?.user?.id)&&sameStoredIdentity(initial,candidate)&&sameStoredIdentity(candidate,current)&&confirmed(current?.user);
      }});
    }catch(error){
      const current=persistedSession();
      const stateFailure=storageFailure(current);if(stateFailure)return stateFailure;
      if(!probe.denied&&retryableAuthError(error)&&initial&&sameStoredIdentity(initial,current)&&confirmed(current?.user))return success({session:current,user:current.user,verified:false,offline:true});
      return normalized(error,'session');
    }
  }
  async function mailOperation(input,operation){
    const check=mailCheck(input,operation!=='recovery')||(operation==='signup'?credentialCheck(input):null);if(check)return check;
    try{
      let result;
      // Signup never opens the ledger, even if an incorrectly configured server auto-confirms.
      if(operation==='signup'){
        suppressEvents++;
        try{result=await sdk.auth.signUp({email:emailValue(input.email),[P]:input[P],options:{captchaToken:input.captchaToken}});if(result.data?.session)await api.signOut({scope:'local',expectedSession:result.data.session})}
        finally{suppressEvents--}
      }else if(operation==='recovery')result=await sdk.auth.resetPasswordForEmail(emailValue(input.email),{captchaToken:input.captchaToken});
      else result=await sdk.auth.resend({type:'signup',email:emailValue(input.email),options:{captchaToken:input.captchaToken}});
      if(result.error&&!['user_already_exists','email_exists','user_not_found','email_not_found'].includes(result.error.code))return normalized(result.error,'mail');
      return success({session:null,user:null,message:MAIL_MESSAGE});
    }catch(error){return normalized(error,'mail')}
  }
  async function verifyCode(input,type,target=sdk){
    const check=emailCheck(input);if(check)return check;
    if(typeof input.token!=='string'||!/^\d{6,10}$/.test(input.token.trim()))return failure('invalid_otp');
    try{
      const result=await target.auth.verifyOtp({email:emailValue(input.email),token:input.token.trim(),type});
      if(result.error)return normalized(result.error,'otp');
      if(!result.data?.session)return failure('invalid_otp');
      const shared=target===sdk,checked=shared?await verifyIsolated(result.data.session):await verifySession(result.data.session,target.auth);
      if(checked.error||!checked.data?.verified){if(shared)await api.signOut({scope:'local',expectedSession:result.data.session});else try{await target.auth.signOut({scope:'local'})}catch{}}
      return checked;
    }catch(error){return normalized(error,'otp')}
  }
  function currentOwner(context,userId){
    if(context?.isCurrent&&!context.isCurrent())return false;
    const expected=context?.expectedUserId||userId,stored=persistedSession();
    if(context?.expectedUserId&&guardedStorage&&!stored)return false;
    return (!context?.expectedUserId||!userId||context.expectedUserId===userId)&&(!stored||!expected||stored.user?.id===expected);
  }
  async function withCurrent(input,action,context){
    if(typeof input.currentPassword!=='string'||!input.currentPassword)return failure('reauth_required');
    if(!context?.expectedUserId||typeof context.isCurrent!=='function')return failure('owner_verification_unavailable');
    const active=await getSession();
    if(!currentOwner(context,active.data?.user?.id)||active.error?.code==='owner_changed')return failure('owner_changed');
    if(active.error)return active;
    if(!active.data.verified)return failure(active.data.offline?'network':'reauth_required');
    const userId=active.data.user.id;
    const temp=isolated();
    let outcome;
    try{
      const result=await temp.auth.signInWithPassword({email:active.data.user.email,[P]:input.currentPassword});
      if(!currentOwner(context,userId))return failure('owner_changed');
      if(result.error||result.data?.user?.id!==active.data.user.id||result.data?.session?.user?.id!==active.data.user.id)return failure('reauth_required');
      const checked=await verifySession(result.data.session,temp.auth);
      if(!currentOwner(context,userId))return failure('owner_changed');
      if(checked.error||checked.data.user.id!==active.data.user.id)return failure('reauth_required');
      const updated=await action(temp.auth);
      outcome=updated.error?normalized(updated.error,'update'):success(updated.data);
    }catch(error){outcome=normalized(error,'update')}
    finally{await release(temp)}
    return currentOwner(context,userId)?outcome:failure('owner_changed');
  }
  async function verifyEmailChange(input,context){
    if(!context?.expectedUserId||typeof context.isCurrent!=='function')return failure('owner_verification_unavailable');
    const active=await getSession();
    if(!currentOwner(context,active.data?.user?.id)||active.error?.code==='owner_changed')return failure('owner_changed');
    if(active.error)return active;
    if(!active.data.verified)return failure(active.data.offline?'network':'reauth_required');
    if(client||!guardedStorage)return failure('owner_verification_unavailable');
    const expected=snapshotIdentity(active.data.session),userId=active.data.user.id,operationKey=`${storageKey}:email-change:${globalThis.crypto.randomUUID()}`;
    // verifyOtp saves its returned session before returning. Keep that write local
    // to this operation so B's unrelated reads/events never inherit A's fence.
    // A separate SDK channel also prevents a post-save stale SIGNED_IN broadcast.
    const storage={getItem:()=>null,removeItem:()=>{throw ownerChangedError()},setItem:(key,value)=>runStorageOperation('set',storageKey,()=>{
      const next=parsedSession(value);
      if(key!==operationKey||!currentOwner(context,userId)||!sameStoredIdentity(expected,persistedSession())||next?.user?.id!==userId)throw ownerChangedError();
      localStorageRef.setItem(storageKey,value);
    })};
    const target=createClient(config.supabaseUrl,config.publishableKey,{auth:{storageKey:operationKey,storage,persistSession:true,autoRefreshToken:false,detectSessionInUrl:false}});
    const verify=async()=>{
      // Initialization reads only the operation's empty storage; no shared refresh.
      await target.auth.initialize();
      if(!currentOwner(context,userId))return failure('owner_changed');
      const check=emailCheck(input);if(check)return check;
      if(typeof input.token!=='string'||!/^\d{6,10}$/.test(input.token.trim()))return failure('invalid_otp');
      const result=await target.auth.verifyOtp({email:emailValue(input.email),token:input.token.trim(),type:'email_change'});
      if(!currentOwner(context,userId))return failure('owner_changed');
      if(result.error)return normalized(result.error,'otp');
      if(result.data?.session?.user?.id!==userId)return failure('owner_changed');
      const checked=await verifyIsolated(result.data.session);
      return currentOwner(context,userId)?checked:failure('owner_changed');
    };
    let result;
    try{result=await verify()}
    catch(error){result=isOwnerChangedError(error)||!currentOwner(context,userId)?failure('owner_changed'):normalized(error,'otp')}
    finally{await target.auth.dispose()}
    return currentOwner(context,userId)?result:failure('owner_changed');
  }
  const api={
    get client(){return sdk},
    get projectRef(){return new URL(config.supabaseUrl).origin},
    getSession,
    getCachedSession,
   setLocalOnly:(userId,enabled,options)=>setLocalOnlyFor(config,userId,enabled,options),
    onAuthStateChange(callback){
      let alive=true,eventVersion=0;
      const result=sdk.auth.onAuthStateChange((event,session)=>{
        const version=++eventVersion;
         if(!alive||suppressEvents||event==='PASSWORD_RECOVERY'||event==='INITIAL_SESSION')return;
        // Never await Supabase auth methods inside its lock-held callback.
        queueMicrotask(async()=>{
          if(!alive||version!==eventVersion)return;
          if(!session){callback(event,null);return}
          const checked=await verifyIsolated(session);if(alive&&version===eventVersion)callback(event,checked.data?.verified?checked.data.session:null);
        });
      });
      return ()=>{alive=false;eventVersion++;result.data.subscription.unsubscribe()};
    },
    signUp:input=>mailOperation(input,'signup'),
    resendSignupOtp:input=>mailOperation(input,'resend'),
    resendRecoveryOtp:input=>mailOperation(input,'recovery'),
    requestRecovery:input=>mailOperation(input,'recovery'),
    verifySignupOtp:input=>verifyCode(input,'signup'),
    async signInWithPassword(input){
      const check=emailCheck(input)||credentialCheck(input);if(check)return check;
      try{const result=await sdk.auth.signInWithPassword({email:emailValue(input.email),[P]:input[P],...(typeof input.captchaToken==='string'&&input.captchaToken?{options:{captchaToken:input.captchaToken}}:{})});if(result.error)return normalized(result.error,'login');const checked=await verifyIsolated(result.data?.session);if(checked.error||!checked.data?.verified){await api.signOut({scope:'local',expectedSession:result.data?.session});return checked.error?checked:failure('invalid_credentials')}return checked}
      catch(error){return normalized(error,'login')}
    },
    async verifyRecoveryOtp(input){
      const version=++recoveryVersion;
      const previous=recovery;recovery=null;await release(previous?.client);
      const temp=isolated(),result=await verifyCode(input,'recovery',temp);
      if(result.error){await release(temp);return result}
      if(version!==recoveryVersion){await release(temp);return failure('reauth_required')}
      recovery={client:temp,userId:result.data.user.id};
      // A recovery session is capability-scoped to changing credentials, never a ledger login.
      return success({session:null,user:null,recoveryVerified:true});
    },
    async updatePassword(input,context){
      const check=credentialCheck(input);if(check)return check;
      if(input.currentPassword)return withCurrent(input,auth=>auth.updateUser({[P]:input[P]}),context);
      const grant=recovery,version=recoveryVersion;recovery=null;if(!grant)return failure('reauth_required');
      let retained=false;
      try{
        const result=await grant.client.auth.updateUser({[P]:input[P]});
        if(result.error){
          // These policy errors prove that the proposed change was rejected.
          // An uncertain response must consume the grant to avoid repeating an update.
          if([`same_${P}`,`weak_${P}`].includes(result.error.code)&&[400,422].includes(result.error.status)&&version===recoveryVersion&&!recovery){recovery=grant;retained=true}
          return normalized(result.error,'update');
        }
        const logout=await grant.client.auth.signOut({scope:'global'});
        if(logout.error)return failure('logout_failed',{session:null,user:null,requiresLogin:true});
        const current=await sdk.auth.getSession();if(current.data?.session?.user?.id===grant.userId)await api.signOut({scope:'local',expectedSession:current.data.session});
        return success({session:null,user:null,requiresLogin:true});
      }catch(error){return normalized(error,'update')}
      finally{if(!retained)await release(grant.client)}
    },
    async changeEmail(input,context){const check=emailCheck(input);return check||withCurrent(input,auth=>auth.updateUser({email:emailValue(input.email)}),context)},
    verifyEmailChange,
    async signOut(options={}){
      const {scope='local',expectedSession}=options,expectedProvided=Object.prototype.hasOwnProperty.call(options,'expectedSession');
      if(!['local','global','others'].includes(scope))return failure('service_unavailable');
      if(expectedProvided){
        if(!expectedSession?.user?.id||!expectedSession.access_token||!expectedSession.refresh_token)return failure('owner_changed');
        if(client||!guardedStorage||!indexedDBRef?.open)return failure('owner_verification_unavailable');
        if(!expectedSession.user?.id||!expectedSession.access_token||!expectedSession.refresh_token||ownerSignOutPending)return failure('owner_changed');
        ownerSignOutPending=true;
      }
      recoveryVersion++;
      const grant=recovery;recovery=null;
      try{
        await release(grant?.client);
        if(expectedSession)ownerFence=snapshotIdentity(expectedSession);
        const result=await sdk.auth.signOut({scope});
        return result.error?normalized(result.error,'logout'):success({session:null,user:null});
      }catch(error){return isOwnerChangedError(error)?failure('owner_changed'):normalized(error,'logout')}
      finally{ownerFence=null;if(expectedSession)ownerSignOutPending=false}
    }
  };
  return api;
}
