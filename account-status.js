const labels={owner_changed:'账号已切换 · 正在重新验证',synced:'已同步',pending:'已存本机 · 待同步',offline:'离线 · 已存本机',expired:'登录已过期 · 请重新登录',conflict:'有改动需要核对',unavailable:'云端暂不可用',syncing:'正在同步…',identity_pending:'身份确认中 · 本机可继续编辑',local_only:'仅本机使用 · 同步已暂停'};
// Short words for the header settings pill; the dot colour always pairs with words.
const short={synced:['已同步','ok'],syncing:['同步中','ok'],pending:['待同步','warn'],idle:['待同步','warn'],offline:['离线','warn'],local_only:['仅本机','warn'],identity_pending:['确认中','warn'],owner_changed:['确认中','warn'],conflict:['需核对','danger'],expired:['需登录','danger'],unavailable:['云端异常','danger'],error:['云端异常','danger']};
export function accountStatusText(state={}){return state.message||labels[state.status]||'正在读取账号账本…'}
export function accountShortStatus(state={}){const [text,tone]=short[state?.status]||['读取中','none'];return{text,tone}}
export function updateAccountStatus(state){
 const text=accountStatusText(state),{text:word,tone}=accountShortStatus(state);
 for(const pill of document.querySelectorAll('[data-action="settings"]')){pill.dataset.tone=tone;pill.setAttribute('title',text)}
 for(const node of document.querySelectorAll('[data-settings-status]'))node.textContent=word;
 for(const node of document.querySelectorAll('[data-account-status]'))node.textContent=text;
}
