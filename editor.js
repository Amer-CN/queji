const periods = { morning: '上午', afternoon: '下午', evening: '晚上', unknown: '时段未记' };
const results = { pending: '待结算', win: '赢', loss: '输', draw: '平' };
const seats = { up: '上家', opposite: '对家', down: '下家' };
const pad = n => String(n).padStart(2, '0');

export function draftFor({ record = null, date, now = new Date(), companions = [] }) {
  const net = record?.net;
  return {
    id: record?.id ?? `q-${Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(36)).join('-')}`,
    date: record?.date ?? date ?? `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    period: record?.period ?? 'unknown',
    result: net == null ? 'pending' : net > 0 ? 'win' : net < 0 ? 'loss' : 'draw',
    amount: net ? `${Math.floor(Math.abs(net) / 100)}.${pad(Math.abs(net) % 100)}` : '',
    up: record?.seats.up ?? '', opposite: record?.seats.opposite ?? '', down: record?.seats.down ?? '',
    unseated: [...(record?.unseated ?? companions)], note: record?.note ?? '',
  };
}

function invalid(field, message) { throw Object.assign(new Error(message), { field }); }

export function recordFrom(draft) {
  const { id, date, period, result } = draft;
  if (typeof id !== 'string' || !id.length || id.length > 64 || /[^A-Za-z0-9_-]/.test(id)) invalid('id', '记录编号无效。');
  const day = new Date(`${date}T12:00:00Z`);
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || date.startsWith('0000') || !Number.isFinite(+day) || day.toISOString().slice(0, 10) !== date) invalid('date', '请选择有效的打牌日期。');
  if (!Object.hasOwn(periods, period)) invalid('period', '请选择时段。');
  if (!Object.hasOwn(results, result)) invalid('result', '请选择本场结果。');
  let net = null;
  if (result === 'draw') net = 0;
  if (result === 'win' || result === 'loss') {
    const amount = draft.amount.trim();
    if (!/^\d+(?:\.\d{1,2})?$/.test(amount)) invalid('amount', '请填写正数金额，最多两位小数。');
    const [yuan, fen = ''] = amount.split('.');
    const cents = Number(yuan) * 100 + Number(fen.padEnd(2, '0'));
    if (cents === 0 || cents > 9999999999) invalid('amount', '金额应在 0.01 至 99999999.99 元之间；打平请选择「平」。');
    net = result === 'loss' ? -cents : cents;
  }
  const names = {}, seen = new Set();
  for (const key of Object.keys(seats)) {
    const name = draft[key].trim();
    if (name.length > 30) invalid(key, '昵称不能超过 30 个字符。');
    if (name && seen.has(name)) invalid(key, '同一牌友不能重复登记，请检查座次与未定位牌友。');
    if (name) seen.add(name);
    names[key] = name;
  }
  if (!Array.isArray(draft.unseated)) invalid('unseated-0', '未定位牌友信息无效。');
  const unseated = [];
  for (let index = 0; index < draft.unseated.length; index++) {
    const name = String(draft.unseated[index] ?? '').trim();
    if (name.length > 30) invalid(`unseated-${index}`, '昵称不能超过 30 个字符。');
    if (!name) continue;
    if (seen.has(name)) invalid(`unseated-${index}`, '同一牌友不能重复登记，请检查座次与未定位牌友。');
    if (seen.size >= 3) invalid(`unseated-${index}`, '最多记三位牌友，请删去多余昵称。');
    seen.add(name); unseated.push(name);
  }
  const note = draft.note.trim();
  if (note.length > 240) invalid('note', '备注不能超过 240 个字符。');
  return { id, date, period, net, seats: names, ...(unseated.length ? { unseated } : {}), note };
}

export function suggestedNames(book) {
  const counts = new Map();
  for (const rec of book.records) for (const name of [...Object.values(rec.seats), ...(rec.unseated ?? [])]) {
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.keys()].sort((a,b) => counts.get(b) - counts.get(a));
}

function choices(name, options) {
  // Only module-owned constants are interpolated; record values are assigned as DOM properties.
  return Object.entries(options).map(([value, label]) => `<label class="qe-choice"><input type="radio" name="${name}" value="${value}"><span>${label}</span></label>`).join('');
}

export function openEditor({ book, record = null, date, companions = [], choicesOfNames, checkPending = false, onSave, onDelete, trigger = document.activeElement }) {
  const initial = draftFor({ record, date, companions });
  const dlg = document.createElement('dialog');
  dlg.className = 'qe-dialog';
  const key = `qe-${crypto.getRandomValues(new Uint32Array(1))[0]}`;
  dlg.setAttribute('aria-labelledby', `${key}-heading`);
  dlg.innerHTML = `<form class="qe-form" novalidate autocomplete="off">
    <header class="qe-head"><h2 id="${key}-heading" tabindex="-1" autofocus></h2>
      <button type="button" class="qe-close" aria-label="关闭" title="关闭"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m18 6-12 12M6 6l12 12"/></svg></button></header>
    <div class="qe-body">
      <div class="qe-shortdates" role="group" aria-label="快捷日期"><button type="button" data-offset="0">今天</button><button type="button" data-offset="-1">昨天</button></div>
      <div class="qe-when"><label class="qe-field">打牌日期<input type="date" name="date" required></label>
        <fieldset><legend>时段</legend><div class="qe-choices">${choices('period', periods)}</div></fieldset></div>
      <fieldset><legend>本场结果</legend><div class="qe-choices qe-results">${choices('result', results)}</div>
        <label class="qe-field qe-amount" hidden>我的净额（元）<input name="amount" type="text" inputmode="decimal" placeholder="0.00" maxlength="32"></label></fieldset>
      <fieldset><legend>同桌座次 <small>可留空</small></legend>
        <div class="qe-seats">${['opposite','up','down'].map(k => `<label class="qe-field qe-${k}">${seats[k]}<input name="${k}" type="text" list="${key}-names" maxlength="30" placeholder="昵称"></label>`).join('')}<div class="qe-self">我</div></div>
        <details class="qe-unseated"><summary>只记牌友，不记座次</summary>
          <p>记得同桌是谁，但想不起座位？最多记三位，不会猜测方位。</p>
          <div class="qe-unseated-list">${[0,1,2].map(i => `<label class="qe-field">未排座牌友${i+1}<input name="unseated-${i}" type="text" list="${key}-names" maxlength="30" placeholder="昵称"></label>`).join('')}</div>
        </details>
        <datalist id="${key}-names"></datalist></fieldset>
      <label class="qe-field">备注 <textarea name="note" rows="2" maxlength="240" placeholder="可不填"></textarea></label>
    </div>
    <footer class="qe-foot"><p class="qe-error" id="${key}-error" role="alert"></p><div class="qe-actions"><button class="qe-delete" type="button">删除本场</button><button class="qe-save" type="submit"></button></div></footer>
  </form>`;
  const form = dlg.querySelector('form'), els = form.elements;
  const heading = dlg.querySelector('h2'), save = dlg.querySelector('.qe-save'), del = dlg.querySelector('.qe-delete');
  const errorBox = dlg.querySelector('.qe-error');
  heading.textContent = !record ? '记一场' : record.net === null ? '结算或修改本场' : '修改本场';
  del.hidden = !record || typeof onDelete !== 'function';
  for (const [name, value] of Object.entries(initial)) if (els.namedItem(name)) els.namedItem(name).value = value;
  initial.unseated.forEach((name, i) => { if (els.namedItem(`unseated-${i}`)) els.namedItem(`unseated-${i}`).value = name; });
  const list = dlg.querySelector('datalist');
  for (const name of choicesOfNames ?? suggestedNames(book)) list.append(new Option(name, name));
  if(companions.length)dlg.querySelector('.qe-unseated').open=true;
  for(const button of form.querySelectorAll('[data-offset]'))button.onclick=()=>{const now=new Date();now.setDate(now.getDate()+Number(button.dataset.offset));els.date.value=`${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}`;clearError();};
  const snapshot = () => ({ ...initial, ...Object.fromEntries(new FormData(form)),
    unseated: [0,1,2].map(i => els.namedItem(`unseated-${i}`).value) });
  reflect();
  const baseline = JSON.stringify(snapshot());
  function reflect() {
    const result = els.result.value;
    dlg.querySelector('.qe-amount').hidden = result !== 'win' && result !== 'loss';
    save.textContent = !record ? '保存本场' : record.net === null && result !== 'pending' ? '保存结算' : '保存修改';
    const seatedCount = Object.keys(seats).filter(k => els.namedItem(k).value.trim()).length;
    let remaining = Math.max(0, 3 - seatedCount - [0,1,2].filter(i => els.namedItem(`unseated-${i}`).value.trim()).length);
    for (let i = 0; i < 3; i++) {
      const field = els.namedItem(`unseated-${i}`), name = field.value.trim();
      field.disabled = !name && remaining === 0;
      if (!name && !field.disabled) remaining--;
    }
  }
  function clearError() {
    errorBox.textContent = '';
    const invalid = form.querySelector('[aria-invalid]');
    invalid?.removeAttribute('aria-invalid'); invalid?.removeAttribute('aria-describedby');
  }
  function report(error, prefix = '') {
    clearError();
    errorBox.textContent = prefix + (error?.message || '操作未完成，请重试。');
    const control = els.namedItem(error?.field ?? '');
    if (control instanceof HTMLElement) {
      const details = control.closest('details');
      if (details) details.open = true;
      control.setAttribute('aria-invalid', 'true'); control.setAttribute('aria-describedby', errorBox.id); control.focus();
    }
  }
  function requestClose() {
    if (JSON.stringify(snapshot()) === baseline || window.confirm('放弃未保存的内容？')) dlg.close();
  }
  dlg.querySelector('.qe-close').addEventListener('click', requestClose);
  dlg.addEventListener('cancel', e => { e.preventDefault(); requestClose(); });
  dlg.addEventListener('close', () => {
    dlg.remove();
    const target = trigger?.isConnected ? trigger : trigger?.id ? document.getElementById(trigger.id) : null;
    target?.focus({ preventScroll: true });
  }, { once: true });
  form.addEventListener('input', clearError);
  form.addEventListener('input', reflect);
  form.addEventListener('change', reflect);
  let completed=false;
  async function submitValue(value,matchId=null){
    if(completed)return; completed=true;
    try{await onSave(value,matchId);dlg.close()}catch(err){completed=false;report(err,'未保存：')}
  }
  function chooseOriginal(next,matches){
    const choice=document.createElement('section');choice.className='qe-matching';
    const title=document.createElement('h3');title.textContent=next.date+' 有待结牌局';
    const info=document.createElement('p');info.textContent='选原桌只补这次输赢；日期、座位和备注不变。';choice.append(title,info);
    function action(label,handler){const el=document.createElement('button');el.type='button';el.textContent=label;el.onclick=handler;choice.append(el);return el}
    for(const r of matches){const pals=[...Object.entries(seats).filter(([k])=>r.seats[k]).map(([k,l])=>l+' '+r.seats[k]),...(r.unseated||[])].join('、');const el=action(`${periods[r.period]} · ${pals||'未记牌友'}${r.note?' · '+r.note:''}`,()=>submitValue(next,r.id));el.dataset.matchId=r.id}
    action('另记一场',()=>submitValue(next));action('返回修改',()=>{choice.remove();form.querySelector('.qe-body').hidden=false;form.querySelector('.qe-actions').hidden=false;save.focus()});
    form.querySelector('.qe-body').hidden=true;form.querySelector('.qe-actions').hidden=true;form.querySelector('.qe-head').after(choice);choice.querySelector('button').focus();
  }
  form.addEventListener('submit', e => {
    e.preventDefault();
    let next;
    try { next = recordFrom(snapshot()); } catch (err) { report(err); return; }
    if (record && !window.confirm(record.net === null && next.net !== null ? '确认结算这一场？' : '确认保存本场修改？')) return;
    if(dlg.querySelector('.qe-matching'))return;
    if(checkPending&&!record&&next.net!==null){const matches=book.records.filter(r=>r.date===next.date&&r.net===null);if(matches.length){chooseOriginal(next,matches);return}}
    submitValue(next);
  });
  del.addEventListener('click', async () => {
    if (!record || !window.confirm(`删除 ${record.date} ${periods[record.period]}这场记录？此操作无法撤销。`)) return;
    if(completed)return; completed=true;
    try { await onDelete(record.id); } catch (err) { completed=false;report(err, '未删除：'); return; }
    dlg.close();
  });
  document.body.append(dlg); dlg.showModal(); heading.focus();
  return dlg;
}
