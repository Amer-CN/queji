import {esc, money} from './ui.js';
import {invoke} from './core.js';
import {namedBook} from './table-book.js';

const genderLabels={male:'男',female:'女'};
const genderOptions=gender=>[['','不记'],['male','男'],['female','女']].map(([value,label])=>`<option value="${value}" ${(gender||'')===value?'selected':''}>${label}</option>`).join('');
const formError=id=>`<p id="${id}" class="directory-error" data-form-error role="alert" aria-atomic="true"></p>`;

export function directoryPage(book,{query=''}={}){
 const active=book.people.filter(p=>!p.archived),archived=book.people.filter(p=>p.archived);
 const key=query.trim().toLocaleLowerCase(),matches=active.filter(p=>p.name.toLocaleLowerCase().includes(key));
 const directory=invoke('query.friendDirectory',{records:namedBook(book).records,seat:'all',sort:'count'});
 const totals=new Map(directory.entries.map(entry=>[entry.name,entry.stats]));
 const people=matches.map(p=>{
  const s=totals.get(p.name),errorId=`directory-edit-error-${esc(p.id)}`;
  return `<li class="directory-person"><details class="directory-person-details"><summary><span class="directory-identity"><span class="directory-person-name"><b>${esc(p.name)}</b><span class="directory-gender">${genderLabels[p.gender]||'不记'}</span></span><small>同桌 ${s?s.settled+s.pending:0} 场 · 本人净额 <span class="directory-net">${s?.settled?money(s.net):'—'}</span></small></span></summary>
   <form data-directory-form="rename" aria-label="编辑${esc(p.name)}"><input type="hidden" name="id" value="${esc(p.id)}"><label><span>牌友昵称</span><input name="name" maxlength="30" autocomplete="off" required value="${esc(p.name)}" aria-describedby="${errorId}"></label><label><span>性别</span><select name="gender" aria-describedby="${errorId}">${genderOptions(p.gender)}</select></label>${formError(errorId)}<div class="directory-form-actions"><button type="submit">保存</button><button type="button" class="directory-quiet" data-action="archive-person" data-id="${esc(p.id)}">归档</button></div></form>
  </details></li>`;
 }).join('');
 const empty=key?'<div class="directory-empty"><p>没有找到匹配的牌友。</p><button class="text-button" type="button" data-action="directory-query-clear">清除搜索</button></div>':'<p class="directory-empty">还没有牌友。也可以先记一场，稍后再补名字。</p>';
 return `<section class="directory-root directory-management"><header class="directory-hero"><button class="text-button" type="button" data-action="directory-back">返回牌友</button><h1>管理牌友</h1><p class="directory-note">先加牌友也可以，不必先记牌局。改名不会重写牌局金额或座位。</p><p class="directory-count">本机牌友 · ${active.length} 位</p></header>
  <section class="directory-create" aria-label="新增牌友"><form class="directory-add" data-directory-form="add-person"><label>新增牌友<input name="name" maxlength="30" autocomplete="off" placeholder="输入常用昵称" required aria-describedby="directory-add-error"></label><label>性别（可选）<select name="gender" aria-describedby="directory-add-error">${genderOptions('')}</select></label>${formError('directory-add-error')}<button class="primary" type="submit">添加牌友</button></form>
  </section><section class="directory-roster"><h2>牌友名单 · ${active.length} 位</h2><label class="directory-search"><span>搜索牌友</span><input type="search" aria-label="搜索牌友" placeholder="搜索昵称" maxlength="30" data-field="directory-query" value="${esc(query)}"></label>
  ${matches.length?`<ul class="directory-list">${people}</ul>`:empty}
  ${archived.length?`<details class="directory-archive"><summary>已归档 · ${archived.length} 位</summary><ul class="directory-list">${archived.map(p=>`<li class="directory-preset"><span>${esc(p.name)}<small>${genderLabels[p.gender]||'不记'}</small></span><button type="button" data-action="unarchive-person" data-id="${esc(p.id)}">恢复</button></li>`).join('')}</ul></details>`:''}
  </section><p class="directory-note">牌友资料和金额都只保存在本机，可在备份中一起导出。</p></section>`;
}
