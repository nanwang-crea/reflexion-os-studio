import { Fault, canonical, readLocal } from './core.mjs';

const platformIds = new Map([
  ['BOSS 直聘', 'boss'], ['智联招聘', 'zhilian'], ['前程无忧', '51job'], ['猎聘', 'liepin'],
]);
const requiredHeaders = ['来源平台', '来源岗位 ID', '职位', '公司', '岗位链接'];

function csvRows(text) {
  const rows = [];
  let row = [], field = '', quoted = false, quoteEnded = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char !== '"') field += char;
      else if (text[index + 1] === '"') { field += '"'; index++; }
      else { quoted = false; quoteEnded = true; }
    } else if (char === ',' || char === '\n' || char === '\r') {
      row.push(field);
      field = '';
      quoteEnded = false;
      if (char !== ',') {
        rows.push(row);
        row = [];
        if (char === '\r' && text[index + 1] === '\n') index++;
      }
    } else if (char === '"' && !field && !quoteEnded) quoted = true;
    else if (quoteEnded || char === '"') throw new Fault('INPUT', 'Malformed BossHunter CSV quoting');
    else field += char;
  }
  if (quoted) throw new Fault('INPUT', 'Unclosed quoted field in BossHunter CSV');
  if (row.length || field || quoteEnded) rows.push([...row, field]);
  return rows.filter(record => record.some(value => value.trim()));
}

function link(value) {
  try {
    const url = new URL(value);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return canonical(url.href);
  } catch {
    // Exports can omit the link and still have a valid platform job ID.
  }
}

export function importBossHunter(root, input, stage) {
  const { sourcePath, offset = 0, limit = 20 } = input;
  if (!sourcePath || typeof sourcePath !== 'string' || !sourcePath.endsWith('.csv')
      || Object.keys(input).some(key => !['sourcePath', 'offset', 'limit'].includes(key))
      || !Number.isSafeInteger(offset) || offset < 0
      || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new Fault('INPUT', 'Expected a workspace-relative BossHunter CSV and valid offset/limit');
  }
  const [headers = [], ...rows] = csvRows(new TextDecoder('utf-8', { fatal: true }).decode(readLocal(root, sourcePath)));
  if (new Set(headers).size !== headers.length || requiredHeaders.some(key => !headers.includes(key))) {
    throw new Fault('INPUT', 'Missing or duplicate BossHunter CSV headers');
  }
  const batch = rows.slice(offset, offset + limit);
  const jobs = new Map();
  for (const values of batch) {
    if (values.length !== headers.length) throw new Fault('INPUT', 'BossHunter CSV row does not match headers');
    const value = (key, max) => (values[headers.indexOf(key)] ?? '').replaceAll('\0', '').trim().slice(0, max);
    const platform = platformIds.get(value('来源平台', 100));
    const sourceJobId = value('来源岗位 ID', 2000);
    const url = link(value('岗位链接', 4000));
    const company = value('公司', 500);
    const title = value('职位', 500);
    if (!platform || !company || !title || (!sourceJobId && !url)) continue;
    const city = value('城市', 2000);
    const salary = value('薪资', 500);
    const description = [salary && `原始薪资：${salary}`, value('JD', 49000)].filter(Boolean).join('\n');
    const identity = JSON.stringify([platform, sourceJobId ? 'id' : 'url', sourceJobId || url]);
    if (jobs.has(identity)) continue;
    jobs.set(identity, {
      platform, company, title,
      ...(sourceJobId ? { sourceJobId } : {}), ...(url ? { url } : {}),
      ...(city ? { city } : {}), ...(description ? { description } : {}),
      sourceRef: `BossHunter CSV: ${sourcePath.slice(0, 1500)}; offset ${offset}`,
    });
  }
  return {
    nextOffset: offset + batch.length < rows.length ? offset + batch.length : null,
    skipped: batch.length - jobs.size,
    stage: jobs.size ? stage([...jobs.values()]) : null,
  };
}
