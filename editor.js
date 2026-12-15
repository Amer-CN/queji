import {invoke} from './core.js';
import {resultKey} from './ui.js';
const periods = { morning: '上午', afternoon: '下午', evening: '晚上', unknown: '时段未记' };
const results = { pending: '待结算', win: '赢', loss: '输', draw: '平' };
const seats = { up: '上家', opposite: '对家', down: '下家' };
const pad = n => String(n).padStart(2, '0');

export function draftFor({ record = null, date, now = new Date(), companions = [], seats: preset = {} }) {
  const net = record?.net;
  return {
    id: record?.id ?? `q-${Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(36)).join('-')}`,
    date: record?.date ?? date ?? `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    period: record?.period ?? 'unknown',
    result: resultKey(net),
    amount: net ? `${Math.floor(Math.abs(net) / 100)}.${pad(Math.abs(net) % 100)}` : '',
    up: record?.seats.up ?? preset.up ?? '', opposite: record?.seats.opposite ?? preset.opposite ?? '', down: record?.seats.down ?? preset.down ?? '',
    unseated: [...(record?.unseated ?? companions)], note: record?.note ?? '',
  };
}

export function recordFrom(draft) {
  return invoke('editor.recordFrom',{draft});
}

export function suggestedNames(book) {
  return invoke('query.namesOf',{records:book.records}).sort((a,b)=>b.count-a.count).map(({name})=>name);
}

function choices(name, options) {
  // Only module-owned constants are interpolated; record values are assigned as DOM properties.
  return Object.entries(options).map(([value, label]) => `<label class="qe-choice"><input type="radio" name="${name}" value="${value}"><span>${label}</span></label>`).join('');
}

export function openEditor({ book, record = null, date, companions = [], seats: presetSeats = {}, seatIds = {}, companionIds = [], recent = null, choicesOfNames, pickSeat, genderOf = () => '', checkPending = false, onSave, onDelete, trigger = document.activeElement }) {
  const initial = draftFor({ record, date, companions, seats: presetSeats });
  const dlg = document.createElement('dialog');
  dlg.className = 'qe-dialog';
  const key = `qe-${crypto.getRandomValues(new Uint32Array(1))[0]}`;
  dlg.setAttribute('aria-labelledby', `${key}-heading`);
  dlg.innerHTML = `<form class="qe-form" novalidate autocomplete="off">
    <header class="qe-head"><h2 id="${key}-heading" tabindex="-1" autofocus></h2>
      <button type="button" class="qe-close" aria-label="关闭" title="关闭"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m18 6-12 12M6 6l12 12"/></svg></button></header>
    <div class="qe-body">
      <div class="qe-when"><div class="qe-datebox"><label class="qe-field">打牌日期<input type="date" name="date" required></label><div class="qe-shortdates" role="group" aria-label="快捷日期"><button type="button" data-offset="0">今天</button><button type="button" data-offset="-1">昨天</button></div></div>
        <fieldset><legend>时段</legend><div class="qe-choices">${choices('period', periods)}</div></fieldset></div>
      <fieldset><legend>本场结果</legend><div class="qe-choices qe-results">${choices('result', results)}</div>
        <label class="qe-field qe-amount" hidden>我赢了（元）<input name="amount" type="text" inputmode="decimal" placeholder="0.00" maxlength="32"></label></fieldset>
      <fieldset><legend>同桌牌友</legend>
        <div class="qe-seat-buttons">${['up','opposite','down'].map(k => `<button type="button" class="qe-seat-btn" data-pick="${k}"><small>${seats[k]}</small><b><span class="qe-seat-name"></span><i class="qe-seat-sex"></i></b></button><input type="hidden" name="${k}"><input type="hidden" name="${k}-id">`).join('')}</div>
        <button type="button" class="qe-loose" data-pick="unseated"><span>只记同桌，不记座位</span><b hidden></b><small hidden>座次不详的同桌 · 点这里改人</small></button>
        <div class="qe-reuse" hidden><small></small><button type="button">只带入姓名</button></div>
        ${[0,1,2].map(i => `<input type="hidden" name="unseated-${i}"><input type="hidden" name="unseated-${i}-id">`).join('')}</fieldset>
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
  for(const seat of ['up','opposite','down'])if(els.namedItem(`${seat}-id`))els.namedItem(`${seat}-id`).value=seatIds[seat]||'';
  initial.unseated.forEach((name, i) => { if (els.namedItem(`unseated-${i}`)) els.namedItem(`unseated-${i}`).value = name; if(els.namedItem(`unseated-${i}-id`))els.namedItem(`unseated-${i}-id`).value=companionIds[i]||''; });
  const unseatedNames = () => [0,1,2].map(i => els.namedItem(`unseated-${i}`).value.trim()).filter(Boolean);
  const unseatedIds = () => [0,1,2].map(i => els.namedItem(`unseated-${i}-id`).value.trim()).filter(Boolean);
  function setUnseated(names,ids=[]) { [0,1,2].forEach(i => { els.namedItem(`unseated-${i}`).value = names[i] ?? '';els.namedItem(`unseated-${i}-id`).value=ids[i]??''; }); }
  const reuse = form.querySelector('.qe-reuse');
  let copied = false;
  if (!record && recent?.names?.length === 3) {
    reuse.querySelector('small').textContent = `${recent.date} · ${recent.names.join('、')}`;
    reuse.querySelector('button').onclick = () => {
      if (Object.keys(seats).some(k => els.namedItem(k).value) || (!copied && unseatedNames().length)) return;
      setUnseated(copied ? [] : recent.names,copied ? [] : (recent.ids||[]));
      copied = !copied;
      clearError(); reflect();
    };
  }
  for (const btn of form.querySelectorAll('[data-pick]')) btn.addEventListener('click', async () => {
    if (typeof pickSeat !== 'function') return;
    const seat = btn.dataset.pick;
    const knownSeats = ['up','opposite','down'].filter(position => position !== seat).map(position => els.namedItem(position).value.trim()).filter(Boolean);
    const knownSeatIds = ['up','opposite','down'].filter(position => position !== seat).map(position => els.namedItem(`${position}-id`).value.trim()).filter(Boolean);
    const picked = await pickSeat(seat, { current: seat === 'unseated' ? '' : els.namedItem(seat).value, currentId: seat === 'unseated' ? '' : els.namedItem(`${seat}-id`).value, unseated: unseatedNames(), unseatedIds: unseatedIds(), knownSeats, knownSeatIds, trigger: btn });
    if (!picked) return;
    copied = false;
    if (picked.unseated) setUnseated(picked.unseated,picked.unseatedIds||[]);
    else {els.namedItem(picked.seat).value = picked.name ?? '';els.namedItem(`${picked.seat}-id`).value=picked.personId||'';}
    clearError(); reflect();
  });
  for(const button of form.querySelectorAll('[data-offset]'))button.onclick=()=>{const now=new Date();now.setDate(now.getDate()+Number(button.dataset.offset));els.date.value=`${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}`;clearError();};
  const snapshot = () => ({ ...initial, ...Object.fromEntries(new FormData(form)),seatIds:Object.fromEntries(['up','opposite','down'].map(k=>[k,els.namedItem(`${k}-id`).value])),
    unseated: [0,1,2].map(i => els.namedItem(`unseated-${i}`).value),unseatedIds:[0,1,2].map(i=>els.namedItem(`unseated-${i}-id`).value) });
  reflect();
  const baseline = JSON.stringify(snapshot());
  function reflect() {
    const result = els.result.value;
    dlg.querySelector('.qe-amount').hidden = result !== 'win' && result !== 'loss';
    save.textContent = !record ? '保存本场' : record.net === null && result !== 'pending' ? '保存结算' : '保存修改';
    const amountLabel = dlg.querySelector('.qe-amount');
    if (amountLabel.firstChild) amountLabel.firstChild.textContent = result === 'loss' ? '我输了（元）' : '我赢了（元）';
    const loose = unseatedNames();
    const occupied = Object.keys(seats).some(k => els.namedItem(k).value);
    reuse.hidden = !!record || recent?.names?.length !== 3 || occupied || (!copied && loose.length > 0);
    reuse.querySelector('button').textContent = copied ? '撤销带入' : '只带入姓名';
    const view = form.querySelector('[data-pick="unseated"]');
    view.hidden = !loose.length && Object.keys(seats).every(k => els.namedItem(k).value);
    view.className = loose.length ? 'qe-unseated-view' : 'qe-loose';
    view.querySelector('span').hidden = !!loose.length;
    view.querySelector('small').hidden = view.querySelector('b').hidden = !loose.length;
    view.querySelector('b').textContent = loose.join(' · ');
    dlg.querySelector('.qe-seat-buttons').hidden = false;
    for (const btn of form.querySelectorAll('.qe-seat-btn')) {
      const name = els.namedItem(btn.dataset.pick).value.trim();
      const id = els.namedItem(`${btn.dataset.pick}-id`).value.trim();
      const g = name ? genderOf(name,id) : '';
      btn.querySelector('.qe-seat-name').textContent = name || '选牌友';
      const mark=btn.querySelector('.qe-seat-sex');mark.textContent=g==='male'?'♂':g==='female'?'♀':'';mark.hidden=!mark.textContent;
      btn.classList.toggle('empty', !name);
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
    try{await onSave(value,matchId,{seatIds:Object.fromEntries(['up','opposite','down'].map(k=>[k,els.namedItem(`${k}-id`).value.trim()])),unseatedIds:[0,1,2].map(i=>els.namedItem(`unseated-${i}-id`).value.trim())});dlg.close()}catch(err){completed=false;report(err,'未保存：')}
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
    if(checkPending&&!record&&next.net!==null){const matches=invoke('query.pendingOnDate',{records:book.records,date:next.date});if(matches.length){chooseOriginal(next,matches);return}}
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
