import {esc, money} from './ui.js';
import {invoke} from './core.js';
import {namedBook} from './table-book.js';

const genderLabels={male:'男',female:'女'};
const genderOptions=gender=>[['','不记'],['male','男'],['female','女']].map(([value,label])=>`<option value="${value}" ${(gender||'')===value?'selected':''}>${label}</option>`).join('');
const formError=id=>`<p id="${id}" class="directory-error" data-form-error role="alert" aria-atomic="true"></p>`;
const draftOf=(person,drafts)=>drafts?.[person.id];
const isDirty=(person,drafts)=>{const draft=draftOf(person,drafts);return Boolean(draft&&(String(draft.name??person.name).trim()!==person.name||String(draft.gender??'')!==(person.gender||'')))};

export function directoryPage(book,{query='',drafts={},error='',openIds=new Set(),saving=false,conflict=false,accountMode=false}={}){
 const active=book.people.filter(p=>!p.archived),archived=book.people.filter(p=>p.archived);
 const key=query.trim().toLocaleLowerCase(),matches=active.filter(p=>p.name.toLocaleLowerCase().includes(key));
 const directory=invoke('query.friendDirectory',{records:namedBook(book).records,seat:'all',sort:'count'});
  const totals=new Map(directory.entries.map(entry=>[entry.name,entry.stats]));
  const recordReferences=new Map(book.people.map(person=>[person.id,0])),presetReferences=new Map(book.people.map(person=>[person.id,0]));
  for(const record of book.records){
   const ids=new Set([...Object.values(record.seats||{}),...(record.unseated||[])]);
   for(const id of ids)if(recordReferences.has(id))recordReferences.set(id,recordReferences.get(id)+1);
  }
  for(const preset of book.presets){
   const ids=new Set(preset.people||[]);
   for(const id of ids)if(presetReferences.has(id))presetReferences.set(id,presetReferences.get(id)+1);
  }
  const references=personId=>({records:recordReferences.get(personId)||0,presets:presetReferences.get(personId)||0});
  const referenceNote=refs=>`已有 ${refs.records?`${refs.records} 场牌局`:''}${refs.records&&refs.presets?'、':''}${refs.presets?`${refs.presets} 张常用桌`:''}引用，不能删除`;
  const deleteButton=(person,saving)=>`<button type="button" class="directory-danger" data-action="delete-person" data-id="${esc(person.id)}" ${saving?'disabled':''}>删除牌友</button>`;
  const actionFor=(person,saving)=>{const refs=references(person.id),total=refs.records+refs.presets,archive=`<button type="button" class="directory-quiet" data-action="archive-person" data-id="${esc(person.id)}" ${saving?'disabled':''}>归档</button>`;if(total)return `${archive}<small class="directory-reference-note">${referenceNote(refs)}</small>`;return `${archive}${deleteButton(person,saving)}`};
 const people=matches.map(p=>{
  const s=totals.get(p.name),draft=draftOf(p,drafts),dirty=isDirty(p,drafts),name=draft?.name??p.name,gender=draft?.gender??(p.gender||'');
  return `<li class="directory-person${dirty?' is-dirty':''}"><details class="directory-person-details" data-person-details="${esc(p.id)}" ${openIds.has(p.id)?'open':''}><summary><span class="directory-identity"><span class="directory-person-name"><b data-directory-summary-name="${esc(p.id)}">${esc(name.trim()||p.name)}</b><span class="directory-gender" data-directory-summary-gender="${esc(p.id)}">${genderLabels[gender]||'不记'}</span>${dirty?'<small class="directory-dirty-mark">未保存</small>':''}</span><small>同桌 ${s?s.settled+s.pending:0} 场 · 本人净额 <span class="directory-net">${s?.settled?money(s.net):'—'}</span></small></span></summary>
    <div class="directory-person-edit"><label><span>牌友昵称</span><input data-field="directory-name" data-person-id="${esc(p.id)}" maxlength="30" autocomplete="off" required value="${esc(name)}" aria-describedby="directory-batch-error" ${saving?'disabled':''}></label><label><span>性别</span><select data-field="directory-gender" data-person-id="${esc(p.id)}" aria-describedby="directory-batch-error" ${saving?'disabled':''}>${genderOptions(gender)}</select></label><div class="directory-form-actions">${actionFor(p,saving)}</div></div>
  </details></li>`;
 }).join('');
 const empty=key?'<div class="directory-empty"><p>没有找到匹配的牌友。</p><button class="text-button" type="button" data-action="directory-query-clear">清除搜索</button></div>':'<p class="directory-empty">还没有牌友。也可以先记一场，稍后再补名字。</p>';
  const dirtyCount=book.people.filter(p=>isDirty(p,drafts)).length;
  const storageNote=accountMode?'账号模式：此设备上的牌友资料会按当前同步状态与账号同步；仍可在备份中单独导出。':'牌友资料和金额都只保存在本机，可在备份中一起导出。';
  const archivedRows=archived.map(p=>{
  const draft=draftOf(p,drafts),dirty=isDirty(p,drafts),name=draft?.name?.trim()||p.name,gender=draft?.gender??(p.gender||'');
    const refs=references(p.id),canDelete=!refs.records&&!refs.presets;
   return `<li class="directory-preset"><span>${esc(name)}<small>${genderLabels[gender]||'不记'}${dirty?' · 有未保存修改':''}${canDelete?'':` · ${referenceNote(refs)}`}</small></span><span class="directory-preset-actions">${canDelete?deleteButton(p,saving):''}<button type="button" data-action="unarchive-person" data-id="${esc(p.id)}" ${saving?'disabled':''}>恢复</button></span></li>`;
 }).join('');
  return `<section class="directory-root directory-management"><header class="directory-hero"><button class="text-button" type="button" data-action="directory-back" ${saving?'disabled':''}>返回牌友</button><h1>管理牌友</h1><p class="directory-note">先加牌友也可以，不必先记牌局。改名不会重写牌局金额或座位。</p><p class="directory-count">${accountMode?'账号牌友':'本机牌友'} · ${active.length} 位</p></header>
  <section class="directory-create" aria-label="新增牌友"><form class="directory-add" data-directory-form="add-person"><label>新增牌友<input name="name" maxlength="30" autocomplete="off" placeholder="输入常用昵称" required aria-describedby="directory-add-error" ${saving?'disabled':''}></label><label>性别（可选）<select name="gender" aria-describedby="directory-add-error" ${saving?'disabled':''}>${genderOptions('')}</select></label>${formError('directory-add-error')}<button class="primary" type="submit" ${saving?'disabled':''}>添加牌友</button></form>
  </section><section class="directory-roster"><h2>牌友名单 · ${active.length} 位</h2><label class="directory-search"><span>搜索牌友</span><input type="search" aria-label="搜索牌友" placeholder="搜索昵称" maxlength="30" data-field="directory-query" value="${esc(query)}" ${saving?'disabled':''}></label>
  ${matches.length?`<ul class="directory-list">${people}</ul>`:empty}
  ${archived.length?`<details class="directory-archive"><summary>已归档 · ${archived.length} 位</summary><ul class="directory-list">${archivedRows}</ul></details>`:''}
   </section><div class="directory-batch-bar"><div class="directory-batch-status" data-directory-status aria-live="polite">${dirtyCount?`未保存修改：${dirtyCount} 位`:'没有未保存的修改'}</div><p class="directory-batch-error" id="directory-batch-error" data-directory-error role="alert" aria-atomic="true">${esc(error)}</p><button class="directory-batch-save" type="button" data-action="save-directory" ${dirtyCount&&!saving&&!conflict?'':'disabled'}>${saving?'保存中…':dirtyCount?`保存修改（${dirtyCount}）`:'保存修改'}</button></div><p class="directory-note">${storageNote}</p></section>`;
}
