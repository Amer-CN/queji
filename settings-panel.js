import {createReviewDialog} from './account-backup.js';
import {renderAccountSections} from './account-settings.js';
import {mountUpdateSection} from './app-update.js';
import {settingsRow} from './settings-row.js';
import {mountReminderSettings} from './play-reminder-ui.js';

// Both modes use this shell; account sections retain their own guarded actions.
export function openSettingsPanel({mode='local',trigger,local={},account={}}={}){
 const existing=document.querySelector('dialog.settings-panel[open]');
 if(existing){existing.querySelector('h2').focus();return existing}
 const ui=createReviewDialog('设置',trigger),{content,dlg}=ui;dlg.classList.add('settings-panel');
 let stopSections=()=>{};
 if(mode==='account')stopSections=renderAccountSections(content,account,ui);
 else{
  content.innerHTML=`<section data-settings-section="status"><h3>账本状态</h3><p class="settings-local-title">本机账本</p><p>数据只保存在这台设备。建议定期导出备份。</p></section><section data-settings-section="data"><h3>数据</h3>${settingsRow('备份与恢复','backup','导出或从 JSON 恢复本机账本',{disabled:!local.onBackup})}</section>`;
  const backup=content.querySelector('[data-s="backup"]');backup.onclick=()=>{if(ui.alive&&!ui.busy)local.onBackup?.(backup)};
 }
 const options=mode==='account'?account:local,reminders=document.createElement('section');
 content.insertBefore(reminders,content.querySelector('[data-settings-section="security"]'));
 const stopReminders=mountReminderSettings(reminders,options);
 const version=document.createElement('section');version.dataset.updateSection='';
 content.insertBefore(version,content.querySelector('[data-settings-section="exit"]'));
 const stopUpdates=mountUpdateSection(version);let cleaned=false;
 const cleanup=()=>{if(cleaned)return;cleaned=true;stopSections();stopReminders();stopUpdates();observer.disconnect();content.querySelectorAll('input').forEach(input=>input.value='')};
 const observer=new MutationObserver(()=>{if(!dlg.isConnected)cleanup()});
 dlg.addEventListener('close',cleanup,{once:true});ui.open();observer.observe(document.body,{childList:true});return dlg;
}

// Preserve the old module API while every caller uses the shared settings shell.
export function openAccountSettings(account={}){return openSettingsPanel({mode:'account',trigger:account.trigger,account})}
