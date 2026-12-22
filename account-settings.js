import {makeAccountExporter} from './account-backup.js';
import {downloadJSON} from './table-backup.js';
import {localISO} from './ui.js';
import {accountShortStatus} from './account-status.js';
import {settingsRow,updateSettingsRow} from './settings-row.js';
export {openAccountSettings} from './settings-panel.js';

const P='pass'+'word';
const safeMessages={owner_changed:'当前账号已切换，请关闭设置并重新打开当前账号。',owner_verification_unavailable:'暂时无法安全确认当前账号，请重新打开设置后重试。',network:'暂时无法连接，请检查网络后重试。',rate_limit:'操作过于频繁，请稍后重试。',reauth_required:'当前密码不正确或登录已过期。',['weak_'+P]:'新密码至少需要 12 个字符。',invalid_email:'请输入有效的新邮箱地址。',invalid_otp:'验证码无效、已过期或已使用。',service_unavailable:'认证服务暂时不可用，请稍后重试。'};
function message(result){return safeMessages[result?.error?.code]||'操作未完成，请稍后重试。'}

export function renderAccountSections(content,{auth,repository,session,expectedUserId,isCurrent,onSessionUpdated=()=>{},status='unavailable',getStatus,onLogout,onBackup,onConflict,onFeedback,onDelete,localOnly=false,identityPending=false,onLocalOnlyChange,onMessage=()=>{}}={},ui){
 const hasSecurityOwnerContext=typeof expectedUserId==='string'&&expectedUserId.length>0&&typeof isCurrent==='function';
 const current=()=>ui.alive&&(typeof isCurrent!=='function'||isCurrent());
 const securityCurrent=()=>ui.alive&&hasSecurityOwnerContext&&isCurrent();
 const securityContext=hasSecurityOwnerContext?Object.freeze({expectedUserId,isCurrent:securityCurrent}):null,securityDisabled=hasSecurityOwnerContext?'':' disabled';
 content.innerHTML=`<div class="settings-messages"><p class="backup-alert" role="alert" tabindex="-1" data-s="error" hidden></p><p role="status" data-s="notice"></p></div>
 <section data-settings-section="status"><h3>账本状态</h3><p class="account-email"></p><p class="backup-state settings-sync-state" data-s="state"><span class="account-dot" aria-hidden="true"></span><span data-s="status"></span></p><button type="button" data-s="sync">立即同步</button>
 ${settingsRow('核对同步分歧','conflict','查看并核对两份账本的不同改动',{disabled:!onConflict})}
 ${settingsRow(localOnly?'恢复联网同步':'暂时仅本机','local-only','',{disabled:!onLocalOnlyChange})}</section>
 <section data-settings-section="data"><h3>数据</h3>${settingsRow('备份与恢复','backup','导出账号账本、从 JSON 恢复、管理恢复安全副本',{disabled:!onBackup})}</section>
 <section data-settings-section="security"><h3>账号与安全</h3><p role="status" data-s="security-unavailable"${hasSecurityOwnerContext?' hidden':''}>暂时无法安全确认当前账号，账户安全操作已禁用。</p>
 ${settingsRow('修改密码','security-toggle','使用当前密码确认后设置新密码',{disabled:!hasSecurityOwnerContext,expanded:false})}
 <form data-s="security-form" hidden><label>当前密码<input name="current" type="${P}" autocomplete="current-${P}" required${securityDisabled}></label><label>新密码<input name="next" type="${P}" autocomplete="new-${P}" minlength="12" required${securityDisabled}></label><p>新密码至少需要 12 个字符。</p><button type="submit"${securityDisabled}>保存新密码</button></form>
 ${settingsRow('修改邮箱','email-toggle','通过邮箱验证码确认变更',{disabled:!hasSecurityOwnerContext,expanded:false})}
 <form data-s="email-form" hidden><label>新邮箱<input name="email" type="email" autocomplete="email" required${securityDisabled}></label><label>邮箱变更的当前密码<input name="current" type="${P}" autocomplete="current-${P}" required${securityDisabled}></label><button type="button" data-s="email-send"${securityDisabled}>发送邮箱变更验证码</button><label data-s="otp-row" hidden>邮箱变更验证码<input name="otp" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,10}"${securityDisabled}></label><button type="submit" data-s="email-verify" hidden${securityDisabled}>确认邮箱变更</button></form></section>
 <section data-settings-section="help"><h3>帮助</h3>${settingsRow('反馈问题','feedback','提交使用中遇到的问题',{disabled:!onFeedback})}</section>
 <section data-settings-section="exit"><h3>退出与删除</h3>${settingsRow('退出登录','logout','退出前检查本机是否有未同步改动',{disabled:!onLogout})}${settingsRow('删除账号','delete','经确认后永久删除账号与云端账本',{disabled:!onDelete})}</section>`;
 const $=key=>content.querySelector(`[data-s="${key}"]`);
 const error=text=>{if(!current())return;$('error').textContent=text;$('error').hidden=false;$('error').focus()};
 const notice=text=>{if(current())$('notice').textContent=text};
 content.querySelector('.account-email').textContent=session?.user?.email||session?.email||'已验证账号';
 const statusLabels={synced:'已同步',pending:'已存本机 · 待同步',offline:'离线 · 已存本机',expired:'登录已过期 · 请重新登录',conflict:'有改动需要核对',unavailable:'云端暂不可用',syncing:'正在同步…',error:'同步暂不可用',idle:'等待同步',identity_pending:'身份确认中 · 本机可继续编辑',local_only:'仅本机使用 · 同步已暂停'};
 const readStatus=()=>{try{return typeof getStatus==='function'?getStatus():status}catch{return null}};
 const renderStatus=value=>{
  const raw=typeof value==='string'?value:value?.status??value?.state;
  const label=(value&&typeof value==='object'&&typeof value.message==='string'&&value.message.trim())||statusLabels[raw]||'同步状态暂不可用';
  $('status').textContent=label;$('state').dataset.tone=accountShortStatus({status:raw}).tone;$('conflict').hidden=raw!=='conflict';
 };
 const renderSyncControls=()=>{
  const unavailable=Boolean(localOnly||identityPending)||!repository?.engine?.runOnce;
  if(unavailable)$('sync').dataset.unavailable='true';else delete $('sync').dataset.unavailable;
  $('sync').disabled=unavailable||ui.busy;
  updateSettingsRow($('local-only'),localOnly?'恢复联网同步':'暂时仅本机',localOnly?'联网核对账号后继续同步':'暂停联网同步，改动仍保存在这台设备');
  $('local-only').setAttribute('aria-pressed',String(localOnly));
 };
 renderSyncControls();renderStatus(readStatus());
 const unsubscribeStatus=repository?.subscribeStatus?.(()=>{if(current()){renderStatus(readStatus());renderSyncControls()}});
 const busy=async action=>{if(ui.busy||!current())return;ui.setBusy(true);$('error').hidden=true;try{return await action()}finally{if(current()){ui.setBusy(false);renderSyncControls()}}};
 $('local-only').onclick=async()=>{
  if(ui.busy||!current()||!onLocalOnlyChange)return;ui.setBusy(true);$('error').hidden=true;
  try{const next=!localOnly,result=await onLocalOnlyChange(next);if(result===false)throw new Error('设置未能保存，请检查本机存储并重试。');if(!current())return;localOnly=next;identityPending=false;renderSyncControls();const text=next?'已暂停联网同步，本机改动仍会保存。':'已请求恢复联网同步。';notice(text);onMessage(text)}
  catch(cause){if(current())error(cause?.message||'设置未完成，请稍后重试。')}finally{if(current()){ui.setBusy(false);renderSyncControls()}}
 };
 $('sync').onclick=async()=>{
  if(ui.busy||!current()||$('sync').disabled)return;ui.setBusy(true);$('error').hidden=true;renderStatus({status:'syncing'});
  try{await repository.engine.runOnce();if(!current())return;renderStatus(readStatus());notice('已完成一次同步检查。');onMessage('已完成一次同步检查。')}
  catch{if(current()){renderStatus(readStatus());error('同步未完成，改动仍保留在本机。')}}finally{if(current()){ui.setBusy(false);renderSyncControls()}}
 };
 for(const [key,callback] of [['backup',onBackup],['conflict',onConflict],['feedback',onFeedback],['delete',onDelete]])$(key).onclick=()=>{
  if(!ui.busy&&current())Promise.resolve().then(()=>{if(current()&&!ui.busy)return callback?.($(key))}).catch(()=>error('操作未完成，请稍后重试。'));
 };
 for(const [toggle,form] of [['security-toggle','security-form'],['email-toggle','email-form']])$(toggle).onclick=()=>{if(ui.busy||!current())return;const visible=$(form).hidden;$(form).hidden=!visible;$(toggle).setAttribute('aria-expanded',String(visible))};
 $('security-form').onsubmit=async e=>{
  e.preventDefault();if(!hasSecurityOwnerContext||ui.busy||!securityCurrent())return;const form=e.currentTarget,currentPassword=form.elements.current.value,next=form.elements.next.value;
  if(!currentPassword||next.length<12){error('请填写当前密码，新密码至少需要 12 个字符。');return}
  const result=await busy(()=>auth.updatePassword({currentPassword,[P]:next},securityContext)).catch(()=>null);if(!securityCurrent())return;
  if(!result||result.error){error(result?message(result):'认证服务暂时不可用。');return}
  form.reset();form.hidden=true;$('security-toggle').setAttribute('aria-expanded','false');notice('密码已更新。');onMessage('密码已更新。');
 };
 let emailTarget=null;
 $('email-send').onclick=async()=>{
  if(!hasSecurityOwnerContext||ui.busy||!securityCurrent())return;const form=$('email-form'),email=form.elements.email.value.trim(),currentPassword=form.elements.current.value;
  if(!email||!form.elements.email.validity.valid){error('请输入有效的新邮箱地址。');return}if(!currentPassword){error('请输入邮箱变更的当前密码。');return}
  const result=await busy(()=>auth.changeEmail({email,currentPassword},securityContext)).catch(()=>null);if(!securityCurrent())return;
  if(!result||result.error){error(result?message(result):'认证服务暂时不可用。');return}
  emailTarget=email;form.elements.current.value='';form.elements.current.required=false;$('otp-row').hidden=false;$('email-verify').hidden=false;form.elements.otp.required=true;notice('请查看邮箱中的变更验证码；如旧邮箱也收到确认要求，请按提示完成。');
 };
 $('email-form').onsubmit=async e=>{
  e.preventDefault();if(!hasSecurityOwnerContext||ui.busy||!securityCurrent())return;const form=e.currentTarget,token=form.elements.otp.value.trim();
  if(!emailTarget||form.elements.email.value.trim()!==emailTarget){error('邮箱已更改，请重新发送变更验证码。');return}if(!/^\d{6,10}$/.test(token)){error('请输入 6 至 10 位数字验证码。');return}
  const result=await busy(()=>auth.verifyEmailChange({email:emailTarget,token},securityContext)).catch(()=>null);if(!securityCurrent())return;
  if(!result||result.error){error(result?message(result):'认证服务暂时不可用。');return}
  onSessionUpdated(result.data?.session);
  const nextEmail=result.data?.user?.email;if(nextEmail)content.querySelector('.account-email').textContent=nextEmail;
  form.reset();form.hidden=true;emailTarget=null;$('email-toggle').setAttribute('aria-expanded','false');$('otp-row').hidden=true;$('email-verify').hidden=true;notice('邮箱变更已确认。');onMessage('邮箱变更已确认。');
 };
 let logoutChoice=null;
 $('logout').onclick=async()=>{
  if(ui.busy||logoutChoice||!current())return;let snapshot;
  try{snapshot=await busy(()=>repository.load())}catch{error('无法读取本机同步状态，请稍后重试退出。');return}if(!current()||!snapshot)return;
  if(!snapshot.dirty&&!snapshot.pendingOperation&&!snapshot.conflicts){try{await busy(()=>onLogout({preserveUnsynced:false}));if(current())ui.close()}catch{error('退出未完成，请稍后重试。')}return}
  logoutChoice=document.createElement('section');logoutChoice.className='account-logout-choice';logoutChoice.setAttribute('aria-label','本机仍有未同步改动');
  logoutChoice.innerHTML='<h3 tabindex="-1">本机仍有未同步改动</h3><p>你可以先导出保存，或明确保留本机未同步副本并退出。取消退出可继续在本机使用。</p><div class="backup-actions"><button type="button" data-s="logout-export">先导出</button><button type="button" data-s="logout-cancel">取消退出</button><button type="button" class="backup-primary" data-s="logout-preserve">保留本机未同步副本并退出</button></div>';
  content.prepend(logoutChoice);logoutChoice.querySelector('h3').focus();
  $('logout-export').onclick=async()=>{if(ui.busy||!current())return;if(onBackup){try{await onBackup($('logout-export'))}catch{error('备份未打开，请稍后重试。')}return}try{await busy(async()=>{const text=await makeAccountExporter(repository)();if(current())downloadJSON(text,`雀迹-退出前账号备份-${localISO(new Date())}.json`)});notice('已请求下载。')}catch{error('当前副本无法导出为完整备份，请尝试原始数据导出。')}};
  $('logout-cancel').onclick=()=>{if(ui.busy||!current())return;logoutChoice.remove();logoutChoice=null;$('logout').focus()};
  $('logout-preserve').onclick=async()=>{if(ui.busy||!current())return;try{await busy(()=>onLogout({preserveUnsynced:true}));if(current())ui.close()}catch{error('退出未完成。本机未同步副本仍然保留。')}};
 };
 return ()=>{emailTarget=null;if(typeof unsubscribeStatus==='function')unsubscribeStatus()};
}
