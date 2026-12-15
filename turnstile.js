const SCRIPT_URL='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const loads=new WeakMap();

/** Dynamic loader: only authentication challenge screens ever request this script. */
export function loadTurnstile(document){
  const view=document.defaultView;
  if(view?.turnstile)return Promise.resolve(view.turnstile);
  if(loads.has(document))return loads.get(document);
  const promise=new Promise((resolve,reject)=>{
    const script=document.createElement('script');script.src=SCRIPT_URL;script.async=true;script.defer=true;
    const timeout=setTimeout(()=>finish(new Error('challenge_unavailable')),15000);
    function finish(error){clearTimeout(timeout);script.onload=null;script.onerror=null;if(error){script.remove();loads.delete(document);reject(error)}else resolve(view.turnstile)}
    script.onload=()=>view.turnstile?finish():finish(new Error('challenge_unavailable'));
    script.onerror=()=>finish(new Error('challenge_unavailable'));document.head.append(script);
  });
  loads.set(document,promise);return promise;
}

/** Tokens are single-use/short-lived. Missing config or network always fails closed.
 * loader is the external-service boundary for isolated tests; production uses Cloudflare.
 */
export function mountTurnstile({container,siteKey,onToken,onError=()=>{},loader=loadTurnstile}){
  let alive=true,api,widget;
  const clear=()=>{if(alive)onToken(null)};
  const fail=()=>{clear();if(alive)onError(new Error('challenge_unavailable'))};
  clear();
  const ready=(async()=>{
    if(!siteKey||container.ownerDocument.defaultView?.navigator?.onLine===false){fail();return}
    try{
      api=await loader(container.ownerDocument);if(!alive)return;
      widget=api.render(container,{sitekey:siteKey,size:'flexible',theme:'light',language:'zh-cn',
       callback:token=>{if(alive)onToken(typeof token==='string'&&token?token:null)},
       appearance:'interaction-only','expired-callback':fail,'timeout-callback':fail,'error-callback':()=>{fail();return true}});
    }catch{fail()}
  })();
  return {ready,reset(){clear();if(alive&&widget!==undefined)try{api.reset(widget)}catch{fail()}},destroy(){if(!alive)return;clear();alive=false;if(widget!==undefined)try{api.remove(widget)}catch{}widget=undefined}};
}
