export const STORAGE_KEY = 'queji.book.v1';
const MAX_RECORDS = 10000;
const MAX_NET = 9999999999;
const POSITIONS = ['up', 'opposite', 'down'];
const PERIODS = ['morning', 'afternoon', 'evening'];
const fail = message => { throw new Error(message); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function emptyBook() { return {version: 1, records: []}; }

function civilDate(value) {
  if (typeof value !== 'string' || value.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) {
    fail('日期必须是有效的年-月-日');
  }
  // UTC is only an arithmetic frame for civil days, never the user's timezone.
  const date = new Date(value + 'T00:00:00.000Z');
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value) fail('日期不存在');
  return date;
}

function text(value, limit, label) {
  if (typeof value !== 'string') fail(`${label}必须是文字`);
  const normalized = value.trim();
  if (normalized.length > limit) fail(`${label}最多 ${limit} 个字符`);
  return normalized;
}

function normalizeRecord(value) {
  if (!object(value)) fail('场次格式不正确');
  const {id, date, period, net} = value;
  if (typeof id !== 'string' || id.length < 1 || id.length > 64 || /[^A-Za-z0-9_-]/.test(id)) fail('场次编号无效');
  civilDate(date);
  if (!PERIODS.includes(period)) fail('场次时段无效');
  if (net !== null && (!Number.isSafeInteger(net) || Math.abs(net) > MAX_NET)) fail('净额必须为范围内的整数分或未结算');
  if (!object(value.seats)) fail('座次信息不完整');
  const seats = {};
  const names = new Set();
  for (const position of POSITIONS) {
    const name = text(value.seats[position], 30, '牌友昵称');
    if (name && names.has(name)) fail('同一场的牌友昵称不能重复');
    if (name) names.add(name);
    seats[position] = name;
  }
  const record = {id, date, period, net: net === 0 ? 0 : net, seats, note: text(value.note, 240, '备注')};
  if (value.unseated !== undefined) {
    if (!Array.isArray(value.unseated) || names.size + value.unseated.length > 3) fail('同桌牌友最多三位，未记座次应为昵称列表');
    const unseated=[];
    for (const raw of value.unseated) {
      const name=text(raw, 30, '牌友昵称');
      if (!name || names.has(name)) fail('未记座次的昵称不能为空或与同桌牌友重复');
      names.add(name); unseated.push(name);
    }
    if (unseated.length) record.unseated=unseated;
  }
  return record;
}

export function validateBook(value) {
  if (!object(value) || value.version !== 1) fail('账本格式或版本不受支持');
  if (!Array.isArray(value.records) || value.records.length > MAX_RECORDS) fail('场次列表无效或超过一万场');
  const book = emptyBook();
  const ids = new Set();
  for (const input of value.records) {
    const record = normalizeRecord(input);
    if (ids.has(record.id)) fail('场次编号重复');
    ids.add(record.id);
    book.records.push(record);
  }
  return book;
}

export function upsert(book, input) {
  const next = validateBook(book);
  const record = normalizeRecord(input);
  const index = next.records.findIndex(item => item.id === record.id);
  if (index !== -1) next.records[index] = record;
  else if (next.records.length < MAX_RECORDS) next.records.push(record);
  else fail('场次不能超过一万场');
  return next;
}

export function removeRecord(book, id) {
  const next = validateBook(book);
  next.records = next.records.filter(item => item.id !== id);
  return next;
}

function counts() { return {net: 0, wins: 0, losses: 0, draws: 0, pending: 0, settled: 0}; }
function tally(result, net) {
  if (net === null) { result.pending++; return; }
  result.settled++;
  result.net += net;
  if (net > 0) result.wins++;
  else if (net < 0) result.losses++;
  else result.draws++;
}

export function stats(records) {
  const result = counts();
  for (const {net} of records) tally(result, net);
  return result;
}

export function friendStats(records, name) {
  const result = {all: counts(), up: counts(), opposite: counts(), down: counts()};
  const key = typeof name === 'string' ? name.trim() : '';
  if (!key) return result;
  for (const {seats, net, unseated} of records) {
    const position = POSITIONS.find(p => seats[p] === key);
    if (position) { tally(result.all, net); tally(result[position], net); }
    else if (unseated?.includes(key)) tally(result.all, net);
  }
  return result;
}

export function interval(value, unit) {
  const start = civilDate(value);
  const end = new Date(+start);
  if (unit === 'week') {
    const offset = (start.getUTCDay() + 6) % 7;
    start.setUTCDate(start.getUTCDate() - offset);
    end.setUTCDate(end.getUTCDate() + 6 - offset);
  } else if (unit === 'month') {
    start.setUTCDate(1);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
  } else if (unit !== 'day') fail('统计区间应为日、周或月');
  // Intersect boundary weeks with the supported YYYY-MM-DD calendar.
  return {start: start.getUTCFullYear() < 1 ? '0001-01-01' : start.toISOString().slice(0, 10),
    end: end.getUTCFullYear() > 9999 ? '9999-12-31' : end.toISOString().slice(0, 10)};
}

export function exportBackup(book) { return JSON.stringify(validateBook(book), null, 2); }

export function importBackup(text) {
  if (typeof text !== 'string' || text.length > 32 * 1024 * 1024) fail('备份内容无效或文件过大');
  let value;
  try { value = JSON.parse(text); } catch { fail('备份不是有效的 JSON'); }
  return validateBook(value);
}

export function readBook(storage) {
  let raw;
  try { raw = storage.getItem(STORAGE_KEY); } catch { fail('无法读取本机账本，请检查浏览器存储权限'); }
  if (raw === null) return emptyBook();
  try { return importBackup(raw); } catch (error) { fail(`本机账本无法读取：${error.message}`); }
}

export function writeBook(storage, next, previous) {
  const validated = validateBook(next);
  const payload = JSON.stringify(validated);
  const expected = JSON.stringify(validateBook(previous));
  if (JSON.stringify(readBook(storage)) !== expected) fail('账本已在其他页面更改，请重新载入后再保存');
  try { storage.setItem(STORAGE_KEY, payload); } catch { fail('未能保存账本，请检查本机存储空间或浏览器权限'); }
  return validated;
}
