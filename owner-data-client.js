import {createClient as sdkCreateClient} from './vendor/queji-supabase.js';

function unavailable(){const error=new Error('QUEJI_AUTH_SESSION_UNAVAILABLE');error.name='AuthSessionUnavailableError';return error}
function changed(){const error=new Error('QUEJI_OWNER_CHANGED');error.name='OwnerChangedError';return error}

/** Data-only SDK client. Auth stays in the existing adapter; never keep another
 * session here, and never return null (the SDK would use the API key bearer).
 * ownerId is captured once for this repository's entire lifetime.
 */
export function createOwnerDataClient({config,auth,ownerId,isAllowed=()=>true,createClient=sdkCreateClient}){
  // The sync engine owns retry/backoff. PostgREST's GET retry would otherwise
  // re-run an owner sentinel and delay sealing a stale repository.
  return createClient(config.supabaseUrl,config.publishableKey,{db:{retry:false},accessToken:async()=>{
    if(isAllowed()!==true)throw unavailable();
    const result=await auth.getSession();
    if(isAllowed()!==true)throw unavailable();
    const data=result?.data,session=data?.session;
    if(result?.error||!session?.user?.id||typeof session.access_token!=='string'||!session.access_token.trim())throw unavailable();
    if(data.verified===true){if(session.user.id!==ownerId)throw changed();return session.access_token}
    if(session.user.id===ownerId)throw new TypeError('Owner session verification unavailable');
    throw unavailable();
  }});
}
