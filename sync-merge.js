import {validateBook} from './table-book.js';

const collections=['people','presets','records','noPlayDays'];
const defaultReminders=()=>({enabled:false,since:null});
const copy=value=>structuredClone(value);
const issue=message=>{throw new Error(message)};

// Stable JSON is also the on-wire digest input. Never silently erase undefined,
// non-finite numbers or array holes as JSON.stringify normally would.
export function canonicalPayload(value){
  if(value===null||typeof value==='string'||typeof value==='boolean')return JSON.stringify(value);
  if(typeof value==='number'){
    if(!Number.isFinite(value))issue('云账本包含无效数值。');
    return JSON.stringify(value);
  }
  if(Array.isArray(value)){
    const entries=[];
    for(let i=0;i<value.length;i++)entries.push(canonicalPayload(value[i]));
    return '['+entries.join(',')+']';
  }
  if(value&&typeof value==='object'&&Object.getPrototypeOf(value)===Object.prototype){
    return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonicalPayload(value[key])).join(',')+'}';
  }
  issue('云账本包含不支持的数据。');
}

export function payloadFromBook(input){
  // The real WASM core remains the only client-side authority for ledger rules.
  const book=validateBook({...input,revision:0,legacyBase:null});
  return {version:book.version,people:book.people,presets:book.presets,records:book.records,...(book.version===3?{noPlayDays:book.noPlayDays,reminders:book.reminders}:{})};
}

const same=(left,right)=>canonicalPayload(left)===canonicalPayload(right);
const index=rows=>new Map(rows.map(row=>[row.id,row]));
const references=row=>[...Object.values(row?.seats||{}),...(row?.unseated||[]),...(row?.people||[])].filter(Boolean);

function buildCandidate(sources){
  const candidate={version:Object.values(sources).some(p=>p.version===3)?3:2,people:[],presets:[],records:[],noPlayDays:[]},conflicts=[];
  for(const kind of collections){
    const maps=Object.fromEntries(Object.entries(sources).map(([side,p])=>[side,index(p[kind]||[])]));
    const ids=new Set([...maps.base.keys(),...maps.local.keys(),...maps.remote.keys()]);
    for(const id of ids){
      const b=maps.base.get(id)??null,l=maps.local.get(id)??null,r=maps.remote.get(id)??null;
      let selected;
      if(same(l,r))selected=l;
      else if(same(b,l))selected=r;
      else if(same(b,r))selected=l;
      else{
        conflicts.push({kind,id,base:copy(b),local:copy(l),remote:copy(r),relatedIds:[...new Set([...references(b),...references(l),...references(r)])]});
        // Candidate is internal only; no uploadable payload is returned until
        // all explicit choices and whole-ledger reference checks succeed.
        selected=l;
      }
      if(selected!==null)candidate[kind].push(copy(selected));
    }
  }
  const b=sources.base.reminders||defaultReminders(),l=sources.local.reminders||defaultReminders(),r=sources.remote.reminders||defaultReminders();
  if(same(l,r)||same(b,r))candidate.reminders=copy(l);
  else if(same(b,l))candidate.reminders=copy(r);
  else{candidate.reminders=copy(l);conflicts.push({kind:'reminders',id:'settings',base:copy(b),local:copy(l),remote:copy(r),relatedIds:[]})}
  return {candidate,conflicts};
}

const PRIVATE_MERGE=new WeakMap();
export function mergePayloads({base,local,remote}){
  const sources={base:payloadFromBook(base),local:payloadFromBook(local),remote:payloadFromBook(remote)};
  const {candidate,conflicts}=buildCandidate(sources);
  let normalized;
  try{normalized=payloadFromBook(candidate)}catch(error){
    conflicts.push({kind:'structure',id:'book',base:copy(sources.base),local:copy(sources.local),remote:copy(sources.remote),relatedIds:[],message:error.message});
  }
  const result={...copy(sources),conflicts:copy(conflicts),payload:conflicts.length?null:normalized};
  PRIVATE_MERGE.set(result,candidate);
  return result;
}

export function resolvePayloadConflicts({merge,choices}){
  const candidate=PRIVATE_MERGE.get(merge);
  if(!candidate)issue('合并结果已失效，请重新读取后核对。');
  const structural=merge.conflicts.find(conflict=>conflict.kind==='structure');
  if(structural){
    const selected=choices?.['structure:book'];
    if(!['local','remote'].includes(selected))issue('关联资料有分歧，请核对后选择保留的完整账本。');
    // A structural choice deliberately selects a complete alternative;
    // disjoint changes on the other side may need to be re-applied manually.
    return payloadFromBook({...merge[selected],version:Math.max(merge.base.version,merge.local.version,merge.remote.version)});
  }
  const result=copy(candidate);
  for(const conflict of merge.conflicts){
    const side=choices?.[`${conflict.kind}:${conflict.id}`];
    if(!['local','remote'].includes(side))issue('还有改动未选择，请逐项核对。');
    if(conflict.kind==='reminders'){result.reminders=copy(conflict[side]);continue}
    const rows=result[conflict.kind],position=rows.findIndex(row=>row.id===conflict.id),selected=conflict[side];
    if(position!==-1)rows.splice(position,1);
    if(selected!==null)rows.splice(position===-1?rows.length:position,0,copy(selected));
  }
  return payloadFromBook(result);
}
