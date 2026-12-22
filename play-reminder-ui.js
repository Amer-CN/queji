import {createReviewDialog} from './account-backup.js';
import {setReminderSettings} from './table-book.js';
import {trackWrite} from './app-update.js';
import {localISO,cnDate} from './ui.js';
import {nextReminderSettings,reminderCopy} from './missed-play-reminder.js';

export function mountReminderSettings(section,{repository,isCurrent=()=>true,onUpdated=()=>{},onReview}={}){
 section.dataset.settingsSection='reminders';
 section.innerHTML='<h3>记账习惯</h3><label class="reminder-toggle"><span>记账提醒</span><input type="checkbox" aria-label="记账提醒" disabled></label><p>从开启当天起，打开雀迹时提醒截至昨天尚未登记的日期。可补记牌局，或记下这天没打的原因。每天最多自动提醒一次。</p><button type="button" class="text-button" data-review-missing disabled>查看未登记日期</button><p role="status" data-reminder-status></p>';
 const toggle=section.querySelector('input'),review=section.querySelector('button'),status=section.querySelector('[role="status"]');
 let alive=true,base=null,busy=false;
 const current=()=>alive&&isCurrent();
 function display(snapshot){if(!current()||busy)return;base=snapshot;toggle.checked=!!snapshot.book.reminders?.enabled;toggle.disabled=false;review.disabled=!onReview||!toggle.checked}
 async function load(){if(!repository?.load)return;try{const snapshot=await repository.load();display(snapshot)}catch{if(current())status.textContent='暂时无法读取记账提醒设置。'}}
 toggle.onchange=async()=>{
  if(!current()||busy||!base)return;busy=true;toggle.disabled=true;review.disabled=true;status.textContent='保存中…';
  try{
   const settings=nextReminderSettings(base.book.reminders,toggle.checked,localISO(new Date()));
   const saved=await trackWrite(repository.commit(base,setReminderSettings(base.book,settings)));
   if(!current())return;base=saved;await onUpdated(saved);status.textContent=settings.enabled?'已开启，从今天开始检查；明天起会提醒漏记日期。':'已关闭记账提醒。';
  }catch{if(current())status.textContent='设置未保存，账本可能已更改。请关闭设置后重试。'}
  finally{busy=false;if(current()&&base)display(base)}
 };
 review.onclick=()=>{if(current()&&!busy)onReview?.(review)};
 const unsubscribe=repository?.subscribe?.(display);void load();
 return()=>{alive=false;unsubscribe?.()};
}

export function openNoPlayDay({date,day,trigger,onSave,onRemove}){
 const ui=createReviewDialog('这天没打',trigger),{content}=ui;ui.dlg.classList.add('play-note-dialog');
 content.innerHTML='<p data-note-date></p><p>记下这天没有打麻将；原因可以留空。</p><form><label>原因（选填）<textarea name="reason" rows="3" maxlength="240" placeholder="例如：上班、带孩子、买衣服"></textarea></label><p role="alert" class="backup-alert" tabindex="-1" hidden></p><div class="backup-actions"><button type="button" data-remove-note>删除说明</button><button type="submit" class="backup-primary">保存说明</button></div></form>';
 content.querySelector('[data-note-date]').textContent=date+' · '+cnDate(date,{weekday:'long'});
 const form=content.querySelector('form'),input=form.elements.reason,error=form.querySelector('[role="alert"]'),remove=form.querySelector('[data-remove-note]');input.value=day?.reason||'';remove.hidden=!day;
 const save=async action=>{
  if(ui.busy)return;ui.setBusy(true);input.disabled=true;error.hidden=true;
  try{await action();if(ui.alive){ui.setBusy(false);ui.close()}}
  catch(cause){if(ui.alive){error.textContent=cause?.message||'说明未保存，请重试。';error.hidden=false;error.focus()}}
  finally{if(ui.alive){ui.setBusy(false);input.disabled=false}}
 };
 form.onsubmit=event=>{event.preventDefault();void save(()=>onSave(input.value))};
 remove.onclick=()=>void save(onRemove);ui.open();return ui.dlg;
}

export function openMissingPlayDays({today,getDays,trigger,onMakeup,onNoPlay}){
 const ui=createReviewDialog('记账提醒',trigger),{content}=ui;ui.dlg.classList.add('play-reminder-dialog');let limit=30;
 const paragraph=document.createElement('p'),list=document.createElement('div'),actions=document.createElement('div');actions.className='backup-actions';list.className='reminder-days';
 const more=document.createElement('button');more.type='button';more.textContent='查看更多日期';more.onclick=()=>{limit+=30;render()};
 const later=document.createElement('button');later.type='button';later.textContent='稍后再说';later.onclick=ui.close;actions.append(more,later);content.append(paragraph,list,actions);
 function render(){
  if(!ui.alive)return;const days=getDays();paragraph.textContent=days.length?reminderCopy(days,today):'截至昨天的日期都已登记。';list.replaceChildren();more.hidden=days.length<=limit;
  for(const date of days.slice(0,limit)){
   const row=document.createElement('div'),label=document.createElement('strong'),buttons=document.createElement('div');row.dataset.reminderDay=date;label.textContent=date+' · '+cnDate(date,{weekday:'short'});row.append(label,buttons);
   for(const [text,action] of [['记一场',button=>{ui.close();onMakeup(date,trigger||button)}],['这天没打',button=>onNoPlay(date,button,render)]]){
    const button=document.createElement('button');button.type='button';button.textContent=text;button.onclick=()=>action(button);buttons.append(button);
   }
   list.append(row);
  }
 }
 ui.open();render();return ui.dlg;
}
