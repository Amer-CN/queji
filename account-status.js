const labels={owner_changed:'账号已切换 · 正在重新验证',synced:'已同步',pending:'已存本机 · 待同步',offline:'离线 · 已存本机',expired:'登录已过期 · 请重新登录',conflict:'有改动需要核对',unavailable:'云端暂不可用',syncing:'正在同步…',identity_pending:'身份确认中 · 本机可继续编辑',local_only:'仅本机使用 · 同步已暂停'};
export function accountStatusText(state={}){return state.message||labels[state.status]||'正在读取账号账本…'}
export function updateAccountStatus(state){
 const text=accountStatusText(state);
 for(const marker of document.querySelectorAll('.local-marker,[data-account-status]')){marker.textContent=text;marker.title=text;marker.setAttribute('aria-live','polite')}
}
