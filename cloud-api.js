import {canonicalPayload,payloadFromBook} from './sync-merge.js';
import {assertCloudPayloadSize} from './cloud-payload.js';

const version=value=>typeof value==='string'&&/^(0|[1-9][0-9]*)$/.test(value)&&BigInt(value)<=9223372036854775807n;
const messages={owner_changed:'当前账号已切换，本机改动已保留，正在重新验证账号。',offline:'暂时无法连接，改动已留在本机。',unauthenticated:'登录已过期，请重新登录。',forbidden:'此账号暂不能使用云同步。',conflict:'云端账本已有更新，请核对改动。',invalid:'云同步请求或回执无效，本机账本已保留。',retryable:'云同步暂不可用，稍后重试。'};

export class CloudApiError extends Error{
  constructor(code,details={}){super(messages[code]??messages.retryable);this.name='CloudApiError';this.code=code;Object.assign(this,details)}
}
const invalid=reason=>new CloudApiError('invalid',{reason});
function mapped(error){
  if(error instanceof CloudApiError)return error;
  const code=String(error?.code??''),status=Number(error?.status??0);
  // SDK 2.120.0 PostgREST normalizes accessToken throws to an empty code and
  // status-zero response. Recognize only our exact sentinels before offline.
  if(error?.message==='OwnerChangedError: QUEJI_OWNER_CHANGED')return new CloudApiError('owner_changed');
  if(error?.message==='AuthSessionUnavailableError: QUEJI_AUTH_SESSION_UNAVAILABLE')return new CloudApiError('unauthenticated');
  if(status===401||['PGRST301','PGRST302','PGRST303','28000','28P01'].includes(code))return new CloudApiError('unauthenticated');
  if(status===403||code==='42501')return new CloudApiError('forbidden');
  if(error instanceof TypeError||error?.name==='AbortError'||status===0&&!code)return new CloudApiError('offline');
  if(status>=500||status===408||status===429||['40001','40P01','55P03','57014'].includes(code))return new CloudApiError('retryable');
  return new CloudApiError('invalid');
}
function revisions(value){
  if(!value||!version(value.revision)||!version(value.epoch))throw invalid('invalid-receipt');
  return {revision:value.revision,epoch:value.epoch,...(typeof value.updated_at==='string'?{updated_at:value.updated_at}:{})};
}

export function createCloudApi({supabaseClient}){
  if(typeof supabaseClient?.rpc!=='function')throw invalid('missing-client');
  async function rpc(name,args={}){
    let response;
    try{response=await supabaseClient.rpc(name,args)}catch(error){throw mapped(error)}
    if(response?.error)throw mapped(response.error);
    if(!response||!Object.hasOwn(response,'data'))throw invalid('missing-response');
    return response.data;
  }
  async function write(kind,request){
    const args={p_payload:request.payload,p_canonical_payload:request.canonicalPayload,p_expected_revision:request.baseRevision,p_expected_epoch:request.baseEpoch,p_operation_id:request.operationId,p_payload_hash:request.payloadHash};
    // Bound both UTF-8 payload representations before transport, matching the
    // SQL payload limit. Never alter a persisted operation while retrying.
    try{assertCloudPayloadSize(request.payload,request.canonicalPayload)}catch(error){if(error?.code==='payload-too-large')throw invalid('payload-too-large');throw invalid('invalid-operation')}
    if(typeof request.canonicalPayload!=='string'||typeof request.operationId!=='string'||!/^[0-9a-f]{64}$/.test(request.payloadHash)||
      ![request.baseRevision,request.baseEpoch].every(v=>v===null||version(v)))throw invalid('invalid-operation');
    try{if(canonicalPayload(payloadFromBook(request.payload))!==request.canonicalPayload)throw invalid('canonical-mismatch')}catch(error){throw error instanceof CloudApiError?error:invalid('invalid-payload')}
    const result=await rpc(kind==='restore'?'queji_restore_book':'queji_commit_book',args);
    if(result?.status==='conflict'){
      if(![result.revision,result.epoch].every(v=>v===null||version(v)))throw invalid('invalid-conflict');
      throw new CloudApiError('conflict',{definite:true,revision:result.revision,epoch:result.epoch});
    }
    if(result?.status!==(kind==='restore'?'restored':'committed'))throw invalid('invalid-receipt');
    return {status:result.status,...revisions(result)};
  }
  return {
    async getBook(){
      const data=await rpc('queji_get_book');if(data===null)return null;
      const meta=revisions(data);let payload;try{payload=payloadFromBook(data.payload)}catch{throw invalid('invalid-payload')}
      return {payload,...meta};
    },
    async getBookMeta(){const data=await rpc('queji_get_book_meta');return data===null?null:revisions(data)},
    commitBook:request=>write('commit',request),
    restoreBook:request=>write('restore',request),
    async listFeedback(){
      let response;
      try{
        response=await supabaseClient.from('queji_feedback')
          .select('id,operation_id,category,body,contact_allowed,diagnostics,status,reply,created_at')
          .order('created_at',{ascending:false}).limit(20);
      }catch(error){throw mapped(error)}
      if(response?.error)throw mapped(response.error);
      if(!Array.isArray(response?.data))throw invalid('invalid-feedback-list');
      return response.data;
    },
    submitFeedback:request=>rpc('queji_submit_feedback',{p_operation_id:request.operationId,p_category:request.category,p_body:request.body,p_contact_allowed:request.contactAllowed??false,p_diagnostics:request.diagnostics??{}})
  };
}
