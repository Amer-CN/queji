import {snapshot,commit,localWrite,replaceAfterReview} from './table-book.js';

export function createLocalRepository({storage=globalThis.localStorage,environment=globalThis}={}){
  let closed=false;
  const active=()=>{if(closed)throw new Error('账本已关闭。')};
  return {
    mode:'local',storage,
    async load(){active();return snapshot(storage)},
    async refresh(){active();return snapshot(storage)},
    async commit(base,next){active();return localWrite(()=>{active();return commit(storage,base,next)},environment)},
    async replace(base,next){active();return localWrite(()=>{active();return replaceAfterReview(storage,base,next)},environment)},
    dispose(){closed=true}
  };
}
