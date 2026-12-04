import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export class Fault extends Error {
  constructor(code, message, exit = 2) { super(message); this.code = code; this.exit = exit; }
}
const fail = (code, message, exit = 2) => { throw new Fault(code, message, exit); };
const conflict = message => fail('CONFLICT', message, 3);
const now = () => new Date().toISOString();
const id = () => randomUUID();
export const hash = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex');
function obj(v, keys, required = []) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail('INPUT', 'Expected JSON object');
  for (const k of Object.keys(v)) if (!keys.includes(k)) fail('INPUT', `Unknown field: ${k}`);
  for (const k of required) if (v[k] === undefined) fail('INPUT', `Missing field: ${k}`);
  return v;
}
function str(v, label, max = 2000) {
  if (typeof v !== 'string' || !v.trim() || v.length > max || v.includes('\0')) fail('INPUT', `Invalid ${label}`);
  return v.trim();
}
function integer(v, label, min = 0, max = 100000) {
  if (!Number.isSafeInteger(v) || v < min || v > max) fail('INPUT', `Invalid ${label}`);
  return v;
}
function strings(v = [], label = 'list') {
  if (!Array.isArray(v) || v.length > 100) fail('INPUT', `Invalid ${label}`);
  return [...new Set(v.map(x => str(x, label, 200)))].sort();
}
function yes(v, label) { if (v !== true) fail('APPROVAL_REQUIRED', `${label} must be true`); }
export function canonical(v) {
  let u; try { u = new URL(str(v, 'url', 4000)); } catch { fail('INPUT', 'Invalid URL'); }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) fail('INPUT', 'URL must be HTTP(S) without credentials');
  u.hash = '';
  for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$)/i.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  return u.href;
}

// Recipient IDs are opaque; prefer a platform stable ID. URL fallback must not
// discard query data or hash routes. Historical URLs use the same comparison.
function targetKey(value) {
  const valueTrimmed = str(value, 'targetIdentity', 2000);
  if (!/^https?:/i.test(valueTrimmed)) return valueTrimmed;
  let url;
  try { url = new URL(valueTrimmed); } catch { fail('INPUT', 'Invalid recipient URL'); }
  if (url.username || url.password) fail('INPUT', 'Recipient URL must not contain credentials');
  // href includes even an empty fragment delimiter, unlike URL.hash.
  if (url.href.includes('#')) fail('INPUT', 'Recipient URL fragments require a stable platform recipient ID');
  return url.href;
}
const JOB_SNAPSHOT_VERSION = 'business-v1';
function jobSnapshotHash(job) {
  // Explicit business allowlist: collection/approval provenance is not intent.
  return hash(Object.fromEntries(['id', 'identity', 'identityVerified', 'platform', 'sourceJobId', 'url', 'company', 'title', 'contact', 'description', 'city', 'salaryMin', 'salaryMax', 'skills'].map(k => [k, job[k]])));
}
function snapshotMatches(action, job) {
  if (action.jobSnapshotVersion === JOB_SNAPSHOT_VERSION) return jobSnapshotHash(job) === action.jobSnapshotHash;
  // Legacy hashes cannot safely be reinterpreted or upgraded from current data.
  return action.jobSnapshotVersion === undefined && hash(job) === action.jobSnapshotHash;
}

// Reject every symlink component (including links pointing inside the workspace).
// Workspace must itself be a real directory. No arbitrary absolute child paths.
export function workspaceRoot(root) {
  const absolute = path.resolve(root);
  let current = path.parse(absolute).root;
  for (const part of absolute.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    if (fs.lstatSync(current).isSymbolicLink()) fail('PATH', 'Workspace contains a symbolic link');
  }
  if (!fs.statSync(absolute).isDirectory()) fail('PATH', 'Workspace must be a directory');
  return absolute;
}
export function safePath(root, relative, { directory = false, create = false, existing = false } = {}) {
  str(relative, 'relative path', 4000);
  if (path.isAbsolute(relative) || relative.includes('\\') || relative.split('/').some(p => p === '..' || p === '.' || !p) || /^[A-Za-z]:/.test(relative)) fail('PATH', 'Expected clean workspace-relative path');
  const parts = relative.split('/'); let current = root;
  for (let i = 0; i < parts.length; i++) {
    current = path.join(current, parts[i]);
    const isDir = i < parts.length - 1 || directory;
    if (fs.existsSync(current) || (() => { try { fs.lstatSync(current); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; } })()) {
      const s = fs.lstatSync(current);
      if (s.isSymbolicLink() || (isDir ? !s.isDirectory() : !s.isFile()) || (!isDir && s.nlink !== 1)) fail('PATH', 'Link or non-regular path rejected');
    } else if (create && isDir) fs.mkdirSync(current, { mode: 0o700 });
    else if (existing || isDir) fail('PATH', 'Path does not exist');
  }
  return current;
}
export function readLocal(root, relative, max = 8 * 1024 * 1024) {
  const p = safePath(root, relative, { existing: true });
  const fd = fs.openSync(p, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const s = fs.fstatSync(fd);
    if (!s.isFile() || s.nlink !== 1 || s.size > max) fail('PATH', 'Input must be a bounded, single-link regular file');
    return fs.readFileSync(fd);
  } finally { fs.closeSync(fd); }
}

const CONTRACTS = {
  help: { input: {}, output: 'Complete command contract; no database required' },
  doctor: { input: {}, output: 'Node/SQLite versions, schema version, offline=true' },
  init: { input: {}, output: 'Schema version 1; idempotent' },
  'bosshunter.stage': { input: { sourcePath: 'required workspace-relative UTF-8 BossHunter CSV', offset: 'optional nonnegative integer', limit: 'optional 1..100' }, output: 'standard jobs.stage preview or null, skipped count and nextOffset' },
  'jobpilot.tasks': { input: { port: 'optional loopback port, default 8787', offset: 'optional nonnegative integer', limit: 'optional 1..100' }, output: 'existing local JobPilot batches and nextOffset' },
  'jobpilot.stage': { input: { taskId: 'required batch ID', port: 'optional loopback port, default 8787', offset: 'optional nonnegative integer', limit: 'optional 1..100' }, output: 'standard jobs.stage preview or null, skipped count and nextOffset' },
  'jobs.stage': { input: { jobs: '[1..100 job objects]' }, job: { platform: 'required string', sourceJobId: 'optional string', url: 'optional HTTP(S) URL', company: 'required string', title: 'required string', contact: 'optional string', description: 'optional string', city: 'optional string', salaryMin: 'optional nonnegative integer; caller normalizes units', salaryMax: 'optional nonnegative integer; same units', skills: 'optional string[]', observedAt: 'optional ISO date', sourceRef: 'optional evidence string' }, output: 'stageId, previewHash, normalized jobs and identities; no official writes' },
  'jobs.approve': { input: { stageId: 'string', previewHash: 'exact stage preview hash', approved: true, actor: 'studio-agent', note: 'optional string' }, output: 'Atomically approved jobs, IDs; stage replay idempotent. Changed hash conflicts.' },
  'jobs.list': { input: { ids: 'optional string[]', platform: 'optional string', query: 'optional text', limit: 'optional integer 1..500, default 100', offset: 'optional integer >=0' }, output: 'jobs, total, offset; identityVerified=false blocks action.prepare' },
  'profile.put': { input: { profileId: 'optional logical ID, default default', sourcePath: 'workspace-relative file; txt/md/json/pdf/docx only', extractedText: 'optional caller-supplied text; mandatory for PDF/DOCX', profile: { skills: 'optional string[]', cities: 'optional string[]', minSalary: 'optional nonnegative integer', requiredTerms: 'optional string[]', excludedCompanies: 'optional string[]', summary: 'optional string' } }, output: 'Immutable profile version ID, file archive/hash, extraction provenance. Text does NOT auto-generate claims or structured skills.' },
  'profile.list': { input: { profileId: 'optional logical ID' }, output: 'Immutable version metadata and structured profile (no extracted text)' },
  'profile.get': { input: { profileVersion: 'version ID', includeText: 'optional boolean default false; explicitly opt in to personal extracted text' }, output: 'Stored profile version; extracted text omitted unless requested' },
  'draft.get': { input: { draftId: 'draft ID' }, output: 'Exact immutable text, version and contentHash for review before sending' },
  'action.get': { input: { actionId: 'action ID' }, output: 'Action with current revision and all attempts; evidence may contain personal information' },
  'jobs.filter': { input: { profileVersion: 'existing profile version ID; exactly one of profileVersion or criteria is required', criteria: { skills: 'optional string[]; accepted but not a hard filter', cities: 'optional string[]; city comparison only: trim first segment before ·, remove trailing 市, case-insensitive; 区/县 suffix is unknown, never inferred as a city', minSalary: 'optional integer 0..1000000000; compared to job.salaryMax in caller-normalized units', requiredTerms: 'optional string[]; case-insensitive description substrings', excludedCompanies: 'optional string[]; case-insensitive exact company names', summary: 'optional nonempty string <=10000 characters; not a filter' }, jobIds: 'optional string[]; omitted means all approved jobs' }, constraints: 'criteria is a plain JSON object with the same validation as profile.put.profile; unknown fields rejected; arrays default to [], max 100 entries, each nonempty string <=200 characters, trimmed/deduplicated/sorted. Empty criteria is allowed. No resume or profile is created. City comparison also applies to profileVersion and match.rank; district-only or empty city segments remain unknown (city_unrecognized/criteria_city_unrecognized).', output: 'results: [{jobId,status,rejected,unknown,passed}]; status pass/reject/needs_review. Rejection takes precedence over unknowns. Missing constrained fields never silently pass. No assessments persisted.' },
  'match.rank': { input: { profileVersion: 'required existing profile version ID; criteria is not accepted', jobIds: 'optional string[]' }, output: 'Persisted deterministic assessments ordered by score, with filter, matched/missing skills, evidence, unknowns, algorithm rule-v1. Not AI semantic assessment.' },
  'draft.save': { input: { jobId: 'approved job ID', profileVersion: 'profile version ID', text: 'string, max 20000' }, output: 'Immutable draft ID/version/contentHash; does not send' },
  'policy.put': { input: { accountScope: 'local account alias', dailyLimit: 'integer 1..1000 per kind', timezone: 'IANA timezone, e.g. Asia/Shanghai', cooldownSeconds: 'integer 0..31536000' }, output: 'Immutable policy version; latest account policy used for new action reservations' },
  'action.prepare': { input: { accountScope: 'account alias', jobId: 'approved job ID', targetIdentity: 'prefer stable platform recipient ID; otherwise HTTP(S) URL without fragment or credentials, preserving all query data; NOT display name', kind: 'open_conversation|send_text|send_resume', draftId: 'required only for send_text', profileVersion: 'required only for send_resume', idempotencyKey: 'caller-generated stable key', authorized: true, identityConfirmed: true, approvalRef: 'Studio/user approval audit reference; not independent permission' }, output: 'Prepared action revision=0, immutable content binding, quota reservation; same account/key replays same exact intent only' },
  'action.begin': { input: { actionId: 'ID', revision: 'current integer revision' }, output: 'prepared -> executing; attempt created BEFORE external UI effect' },
  'action.resolve': { input: { actionId: 'ID', revision: 'current revision', outcome: 'confirmed|failed|unknown', evidence: 'nonempty observation/reference', noEffectConfirmed: 'true mandatory for failed' }, output: 'executing/unknown -> outcome; unknown cannot begin. failed means observed no external effect, not merely a timeout.' },
  'action.cancel': { input: { actionId: 'ID', revision: 'current revision', reason: 'nonempty string' }, output: 'prepared -> cancelled only' },
  'action.retry': { input: { actionId: 'failed action ID', revision: 'current revision', authorized: true, approvalRef: 'renewed authorization reference' }, output: 'failed -> prepared only; rechecks latest quota/cooldown; next begin creates new attempt' },
  'recovery.list': { input: { recoverExecuting: 'optional boolean default false; true ONLY after confirming no live executor' }, output: 'Prepared/executing/unknown actions; true atomically marks all executing unknown with interrupted attempts. Never auto-resends.' },
  report: { input: {}, output: 'Counts by action kind/status, attempts, jobs, profiles, drafts, stages, assessments, events; no personal bodies' }
};
export function help() {
  return { version: 1, usage: 'node scripts/cli.mjs COMMAND --workspace ABSOLUTE_WORKSPACE --data-root RELATIVE_DATA_DIRECTORY [--input RELATIVE_JSON_FILE]', inputAlternative: 'If --input omitted, JSON is read from stdin (empty => {}). help needs no flags. Max input 2 MiB. All non-help commands require explicit workspace and data-root.', output: { success: '{ok:true,data:...,warnings:[]}', failure: '{ok:false,error:{code,message,retryable},data:null}', exitCodes: { 0: 'success', 2: 'validation/path/approval', 3: 'state/hash/duplicate/quota conflict', 4: 'capability unavailable', 5: 'storage/internal failure' } }, commands: CONTRACTS, guarantees: ['Kernel is offline. JobPilot commands read only a local service. No LLM, browser, scheduler, credentials, or external send.', 'jobs.upsert intentionally unsupported: stage + approve are mandatory.', 'Approval records are audit metadata, not a bypass of Studio tool approvals.', 'Profile versions and drafts immutable. Matching is deterministic lexical matching, not verification of qualifications.', 'Identity dedupe: platform+sourceJobId, otherwise canonical URL; absent both prevents sending. URL-to-source-ID reconciliation is manual.', 'Permanent confirmed-send dedupe per account/target/kind; prepared/executing/unknown also block duplicate sends even across jobs or changed text.', 'Quota counts prepared/executing/unknown/confirmed attempts or reservations by account and kind on policy-local calendar day; old unresolved reservations also consume today’s capacity.', 'Data is local plaintext; no encryption, deletion API, automatic migration beyond schema 1, or exactly-once external-send guarantee.', 'Symlink and hardlink files rejected; workspace must not be concurrently modified by an untrusted process (path-check/open races cannot be fully eliminated).', 'PDF/DOCX are archived only, with explicitly supplied extractedText; no parser or fabricated extraction.', 'Archive write precedes profile transaction; failure attempts cleanup; crash may leave an unreferenced immutable archive, never a profile pointing to an uncreated file.'] };
}

export function openKernel({ workspace, dataRoot }) {
  const root = workspaceRoot(str(workspace, 'workspace'));
  const dir = safePath(root, dataRoot, { directory: true, create: true });
  // SQLite may open journals without O_NOFOLLOW; preflight all known sidecars.
  for (const suffix of ['', '-journal', '-wal', '-shm']) safePath(root, `${dataRoot}/state.sqlite${suffix}`);
  const db = new DatabaseSync(path.join(dir, 'state.sqlite'));
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=DELETE;');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (![0, 1].includes(version)) fail('SCHEMA', 'Unsupported schema version; migration/backup required', 4);
    if (version === 0) db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE stages(id TEXT PRIMARY KEY, body TEXT NOT NULL, hash TEXT NOT NULL, approved TEXT);
      CREATE TABLE jobs(id TEXT PRIMARY KEY, identity TEXT UNIQUE NOT NULL, body TEXT NOT NULL);
      CREATE TABLE profiles(id TEXT PRIMARY KEY, logical_id TEXT NOT NULL, version INTEGER NOT NULL, body TEXT NOT NULL, UNIQUE(logical_id,version));
      CREATE TABLE drafts(id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id), profile_id TEXT NOT NULL REFERENCES profiles(id), version INTEGER NOT NULL, body TEXT NOT NULL, UNIQUE(job_id,profile_id,version));
      CREATE TABLE assessments(id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id), profile_id TEXT NOT NULL REFERENCES profiles(id), body TEXT NOT NULL);
      CREATE TABLE policies(id TEXT PRIMARY KEY, account TEXT NOT NULL, body TEXT NOT NULL);
      CREATE TABLE actions(id TEXT PRIMARY KEY, account TEXT NOT NULL, job_id TEXT NOT NULL REFERENCES jobs(id), target TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('open_conversation','send_text','send_resume')), key TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('prepared','executing','confirmed','failed','unknown','cancelled')), revision INTEGER NOT NULL, body TEXT NOT NULL, UNIQUE(account,key));
      CREATE TABLE attempts(id TEXT PRIMARY KEY, action_id TEXT NOT NULL REFERENCES actions(id), attempt_no INTEGER NOT NULL, body TEXT NOT NULL, UNIQUE(action_id,attempt_no));
      CREATE TABLE events(seq INTEGER PRIMARY KEY AUTOINCREMENT, object_id TEXT NOT NULL, body TEXT NOT NULL);
      PRAGMA user_version=1; COMMIT;`);
    fs.chmodSync(path.join(dir, 'state.sqlite'), 0o600);
  } catch (e) { db.close(); throw e; }
  const one = (sql, ...params) => db.prepare(sql).get(...params);
  const all = (sql, ...params) => db.prepare(sql).all(...params);
  const run = (sql, ...params) => db.prepare(sql).run(...params);
  const decode = r => r && JSON.parse(r.body);
  function get(table, key) { const r = one(`SELECT * FROM ${table} WHERE id=?`, str(key, 'id')); if (!r) fail('NOT_FOUND', `${table} record not found`); return decode(r); }
  const event = (objectId, body) => run('INSERT INTO events(object_id,body) VALUES(?,?)', objectId, JSON.stringify({ ...body, at: now() }));
  function tx(fn) { db.exec('BEGIN IMMEDIATE'); try { const v = fn(); db.exec('COMMIT'); return v; } catch (e) { db.exec('ROLLBACK'); throw e; } }
  function normalizedJob(j) {
    obj(j, ['platform', 'sourceJobId', 'url', 'company', 'title', 'contact', 'description', 'city', 'salaryMin', 'salaryMax', 'skills', 'observedAt', 'sourceRef'], ['platform', 'company', 'title']);
    const o = { platform: str(j.platform, 'platform', 100).toLowerCase(), company: str(j.company, 'company', 500), title: str(j.title, 'title', 500) };
    for (const k of ['sourceJobId', 'contact', 'description', 'city', 'sourceRef']) if (j[k] !== undefined) o[k] = str(j[k], k, k === 'description' ? 50000 : 2000);
    if (j.url !== undefined) o.url = canonical(j.url);
    for (const k of ['salaryMin', 'salaryMax']) if (j[k] !== undefined) o[k] = integer(j[k], k, 0, 1000000000);
    if (o.salaryMin !== undefined && o.salaryMax !== undefined && o.salaryMin > o.salaryMax) fail('INPUT', 'salaryMin exceeds salaryMax');
    o.skills = strings(j.skills, 'skills');
    if (j.observedAt !== undefined && (typeof j.observedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(j.observedAt) || !Number.isFinite(Date.parse(j.observedAt)))) fail('INPUT', 'Invalid observedAt');
    o.observedAt = j.observedAt ? new Date(j.observedAt).toISOString() : now();
    o.identityVerified = !!(o.sourceJobId || o.url);
    o.identity = JSON.stringify([o.platform, o.sourceJobId ? 'id' : o.url ? 'url' : 'unresolved', o.sourceJobId || o.url || id()]);
    return o;
  }
  function profileShape(p) {
    obj(p, ['skills', 'cities', 'minSalary', 'requiredTerms', 'excludedCompanies', 'summary']);
    const out = {};
    for (const k of ['skills', 'cities', 'requiredTerms', 'excludedCompanies']) out[k] = strings(p[k], k);
    if (p.minSalary !== undefined) out.minSalary = integer(p.minSalary, 'minSalary', 0, 1000000000);
    if (p.summary !== undefined) out.summary = str(p.summary, 'summary', 10000);
    return out;
  }
  // Comparison only: preserve stored business values and historical action hashes.
  // No geocoder: explicit district/county labels cannot establish a city.
  function cityKey(value) {
    const city = value.split('·')[0].trim();
    if (!city || /[区县]$/.test(city)) return null;
    return city.replace(/市$/, '').trim().toLocaleLowerCase('en-US') || null;
  }
  function filter(job, profile) {
    const rejected = [], unknown = [], passed = [];
    const p = profile.profile;
    const lower = s => s.toLocaleLowerCase('en-US');
    if (p.excludedCompanies.some(c => lower(c) === lower(job.company))) rejected.push('excluded_company');
    if (p.cities.length) {
      const cities = p.cities.map(cityKey);
      if (!job.city) unknown.push('city_missing');
      else if (!cityKey(job.city)) unknown.push('city_unrecognized');
      else if (cities.includes(cityKey(job.city))) passed.push('city_match');
      else if (cities.includes(null)) unknown.push('criteria_city_unrecognized');
      else rejected.push('city_mismatch');
    }
    if (p.minSalary !== undefined) {
      if (job.salaryMax === undefined) unknown.push('salary_max_missing');
      else if (job.salaryMax < p.minSalary) rejected.push('salary_below_minimum');
      else passed.push('salary_range_overlaps');
    }
    for (const term of p.requiredTerms) {
      if (!job.description) unknown.push(`description_missing:${term}`);
      else if (!lower(job.description).includes(lower(term))) rejected.push(`required_term_missing:${term}`);
      else passed.push(`required_term_present:${term}`);
    }
    if (!job.identityVerified) unknown.push('identity_unresolved');
    return { status: rejected.length ? 'reject' : unknown.length ? 'needs_review' : 'pass', rejected, unknown, passed };
  }
  function selectedJobs(ids) {
    if (ids === undefined) return all('SELECT body FROM jobs ORDER BY rowid').map(decode);
    return strings(ids, 'jobIds').map(x => get('jobs', x));
  }
  function actionRow(input) {
    const a = get('actions', input.actionId);
    if (a.revision !== integer(input.revision, 'revision')) conflict('Stale action revision');
    return a;
  }
  function saveAction(a, status, details) {
    const prev = a.status; a.status = status; a.revision++; a.updatedAt = now();
    run('UPDATE actions SET status=?,revision=?,body=? WHERE id=?', status, a.revision, JSON.stringify(a), a.id);
    event(a.id, { from: prev, to: status, ...details }); return a;
  }
  const latestPolicy = account => { const p = decode(one('SELECT body FROM policies WHERE account=? ORDER BY rowid DESC LIMIT 1', account)); if (!p) fail('POLICY_REQUIRED', 'Create an explicit account policy before preparing actions'); return p; };
  function day(iso, tz) { return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)); }
  function reserve(a, excludeId) {
    const p = latestPolicy(a.accountScope), today = day(now(), p.timezone);
    const others = all('SELECT body FROM actions WHERE account=? AND kind=?', a.accountScope, a.kind).map(decode).filter(x => x.id !== excludeId);
    if (others.some(x => targetKey(x.targetIdentity) === targetKey(a.targetIdentity) && ['prepared', 'executing', 'unknown', 'confirmed'].includes(x.status))) conflict('Duplicate target/kind: existing active or confirmed action');
    const recent = others.filter(x => targetKey(x.targetIdentity) === targetKey(a.targetIdentity) && Date.now() - Date.parse(x.updatedAt) < p.cooldownSeconds * 1000);
    if (recent.length) conflict('Target cooldown active');
    // Failed attempts still consume daily quota. Each retry adds another reservation.
    const attempts = all('SELECT t.body FROM attempts t JOIN actions a ON a.id=t.action_id WHERE a.account=? AND a.kind=?', a.accountScope, a.kind).map(decode);
    let used = attempts.filter(x => day(x.startedAt, p.timezone) === today).length;
    const active = all("SELECT body FROM actions WHERE account=? AND kind=? AND status IN ('prepared','executing','unknown')", a.accountScope, a.kind).map(decode);
    used += active.filter(x => x.status === 'prepared' || !attempts.some(t => t.actionId === x.id && day(t.startedAt, p.timezone) === today && t.attemptNo === x.attemptCount)).length;
    if (used >= p.dailyLimit) conflict('Daily quota exhausted (including unresolved reservations)');
    a.policyVersion = p.id; a.reservedAt = now();
  }

  function execute(command, input = {}) {
    if (!Object.hasOwn(CONTRACTS, command)) fail('COMMAND', 'Unknown command; use help. Official jobs require stage then approve.');
    if (command === 'help') return help();
    obj(input, Object.keys(CONTRACTS[command].input));
    if (command === 'doctor') return { node: process.version, sqlite: one('SELECT sqlite_version() AS v').v, schemaVersion: 1, offline: true };
    if (command === 'init') return { schemaVersion: 1 };
    if (command === 'jobs.stage') return tx(() => {
      if (!Array.isArray(input.jobs) || input.jobs.length < 1 || input.jobs.length > 100) fail('INPUT', 'jobs must contain 1..100 records');
      const jobs = input.jobs.map(normalizedJob);
      if (new Set(jobs.map(j => j.identity)).size !== jobs.length) conflict('Duplicate identities in stage');
      const stage = { stageId: id(), jobs, createdAt: now() }; const previewHash = hash(stage);
      run('INSERT INTO stages(id,body,hash) VALUES(?,?,?)', stage.stageId, JSON.stringify(stage), previewHash);
      event(stage.stageId, { type: 'jobs_staged', previewHash }); return { ...stage, previewHash };
    });
    if (command === 'jobs.approve') return tx(() => {
      yes(input.approved, 'approved'); if (input.actor !== 'studio-agent') fail('APPROVAL_REQUIRED', 'actor must be studio-agent');
      str(input.previewHash, 'previewHash'); if (input.note !== undefined) str(input.note, 'note');
      const s = one('SELECT * FROM stages WHERE id=?', str(input.stageId, 'stageId')); if (!s) fail('NOT_FOUND', 'Stage not found');
      const stage = decode(s);
      if (s.hash !== input.previewHash || hash(stage) !== input.previewHash) conflict('Preview changed: review and approve exact current hash');
      if (s.approved) return { ...JSON.parse(s.approved), replayed: true };
      const jobs = stage.jobs.map(j => {
        const prior = decode(one('SELECT body FROM jobs WHERE identity=?', j.identity));
        const record = { ...j, id: prior?.id || id(), approvedStageId: stage.stageId, approvedAt: now() };
        run('INSERT INTO jobs(id,identity,body) VALUES(?,?,?) ON CONFLICT(identity) DO UPDATE SET body=excluded.body', record.id, record.identity, JSON.stringify(record)); return record;
      });
      const result = { stageId: stage.stageId, jobs, replayed: false };
      run('UPDATE stages SET approved=? WHERE id=?', JSON.stringify(result), stage.stageId);
      event(stage.stageId, { type: 'jobs_approved', actor: input.actor, note: input.note, hash: input.previewHash }); return result;
    });
    if (command === 'jobs.list') {
      let jobs = selectedJobs(input.ids);
      if (input.platform !== undefined) { const p = str(input.platform, 'platform').toLowerCase(); jobs = jobs.filter(j => j.platform === p); }
      if (input.query !== undefined) { const q = str(input.query, 'query').toLowerCase(); jobs = jobs.filter(j => `${j.company} ${j.title} ${j.description || ''}`.toLowerCase().includes(q)); }
      const limit = input.limit === undefined ? 100 : integer(input.limit, 'limit', 1, 500), offset = input.offset === undefined ? 0 : integer(input.offset, 'offset');
      return { jobs: jobs.slice(offset, offset + limit), total: jobs.length, offset };
    }
    if (command === 'profile.put') {
      const logicalId = input.profileId === undefined ? 'default' : str(input.profileId, 'profileId', 200);
      const profile = profileShape(input.profile); const sourcePath = str(input.sourcePath, 'sourcePath', 4000);
      safePath(root, sourcePath, { existing: true });
      const ext = path.extname(sourcePath).toLowerCase();
      if (!['.txt', '.md', '.json', '.pdf', '.docx'].includes(ext)) fail('INPUT', 'Unsupported resume extension');
      const bytes = readLocal(root, sourcePath); let text, extraction;
      if (input.extractedText !== undefined) { text = str(input.extractedText, 'extractedText', 1000000); extraction = 'caller_supplied_unverified'; }
      else {
        if (['.pdf', '.docx'].includes(ext)) fail('EXTRACTION_REQUIRED', 'PDF/DOCX require caller-provided extractedText; no built-in parser');
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { fail('INPUT', 'Resume must be valid UTF-8'); }
        if (ext === '.json') { try { text = JSON.stringify(JSON.parse(text), null, 2); } catch { fail('INPUT', 'Invalid JSON resume'); } }
        text = str(text, 'resume text', 1000000); extraction = ext === '.json' ? 'deterministic_json_serialization' : 'utf8_text';
      }
      const versionId = id(), archivePath = `${dataRoot}/archives/${versionId}${ext}`;
      const dest = safePath(root, archivePath, { create: true });
      fs.writeFileSync(dest, bytes, { flag: 'wx', mode: 0o600 });
      try {
        return tx(() => {
          const version = one('SELECT COALESCE(MAX(version),0)+1 AS v FROM profiles WHERE logical_id=?', logicalId).v;
          const record = { id: versionId, profileId: logicalId, version, profile, sourcePath, archivePath, fileHash: hash(bytes), extractedText: text, extraction, createdAt: now() };
          run('INSERT INTO profiles(id,logical_id,version,body) VALUES(?,?,?,?)', record.id, logicalId, version, JSON.stringify(record));
          event(record.id, { type: 'profile_created', fileHash: record.fileHash }); const { extractedText, ...metadata } = record; return metadata;
        });
      } catch (e) { try { fs.unlinkSync(dest); } catch { /* crash/orphan documented */ } throw e; }
    }
    if (command === 'profile.list') {
      if (input.profileId !== undefined) str(input.profileId, 'profileId');
      return { profiles: all('SELECT body FROM profiles ORDER BY rowid').map(decode).filter(p => input.profileId === undefined || p.profileId === input.profileId).map(({ extractedText, ...p }) => p) };
    }
    if (command === 'profile.get') {
      if (input.includeText !== undefined && typeof input.includeText !== 'boolean') fail('INPUT', 'includeText must be boolean');
      const p = get('profiles', input.profileVersion);
      if (!input.includeText) delete p.extractedText;
      return p;
    }
    if (command === 'draft.get') return get('drafts', input.draftId);
    if (command === 'action.get') {
      const action = get('actions', input.actionId);
      return { action, attempts: all('SELECT body FROM attempts WHERE action_id=? ORDER BY attempt_no', action.id).map(decode) };
    }
    if (command === 'jobs.filter' || command === 'match.rank') return tx(() => {
      if (command === 'jobs.filter' && (Object.hasOwn(input, 'profileVersion') === Object.hasOwn(input, 'criteria'))) fail('INPUT', 'Exactly one of profileVersion or criteria is required');
      const profile = command === 'jobs.filter' && Object.hasOwn(input, 'criteria')
        ? { profile: profileShape(input.criteria) }
        : get('profiles', input.profileVersion);
      const jobs = selectedJobs(input.jobIds);
      const results = jobs.map(job => {
        const f = filter(job, profile);
        if (command === 'jobs.filter') return { jobId: job.id, ...f };
        const haystack = `${job.title}\n${job.description || ''}\n${job.skills.join('\n')}`.toLowerCase();
        const matched = profile.profile.skills.filter(s => haystack.includes(s.toLowerCase()));
        const missing = profile.profile.skills.filter(s => !matched.includes(s));
        const score = profile.profile.skills.length ? Math.round(100 * matched.length / profile.profile.skills.length) : 0;
        const a = { id: id(), jobId: job.id, profileVersion: profile.id, algorithm: 'rule-v1', score, filter: f, matched, missing, unknown: [...f.unknown, ...(!profile.profile.skills.length ? ['profile_skills_missing'] : [])], evidence: matched.map(skill => ({ skill, fields: ['title', 'description', 'skills'].filter(k => String(job[k] || '').toLowerCase().includes(skill.toLowerCase())) })), createdAt: now() };
        run('INSERT INTO assessments(id,job_id,profile_id,body) VALUES(?,?,?,?)', a.id, job.id, profile.id, JSON.stringify(a)); return a;
      });
      if (command === 'match.rank') results.sort((a, b) => ({ pass: 0, needs_review: 1, reject: 2 }[a.filter.status] - { pass: 0, needs_review: 1, reject: 2 }[b.filter.status]) || b.score - a.score || a.jobId.localeCompare(b.jobId));
      return { results };
    });
    if (command === 'draft.save') return tx(() => {
      const job = get('jobs', input.jobId), profile = get('profiles', input.profileVersion), text = str(input.text, 'text', 20000);
      const version = one('SELECT COALESCE(MAX(version),0)+1 AS v FROM drafts WHERE job_id=? AND profile_id=?', job.id, profile.id).v;
      const draft = { id: id(), jobId: job.id, profileVersion: profile.id, text, version, contentHash: hash(text), createdAt: now() };
      run('INSERT INTO drafts(id,job_id,profile_id,version,body) VALUES(?,?,?,?,?)', draft.id, job.id, profile.id, version, JSON.stringify(draft)); event(draft.id, { type: 'draft_created', contentHash: draft.contentHash }); return draft;
    });
    if (command === 'policy.put') return tx(() => {
      const account = str(input.accountScope, 'accountScope', 200), timezone = str(input.timezone, 'timezone', 100);
      try { day(now(), timezone); } catch { fail('INPUT', 'Invalid IANA timezone'); }
      const p = { id: id(), accountScope: account, timezone, dailyLimit: integer(input.dailyLimit, 'dailyLimit', 1, 1000), cooldownSeconds: integer(input.cooldownSeconds, 'cooldownSeconds', 0, 31536000), createdAt: now() };
      run('INSERT INTO policies(id,account,body) VALUES(?,?,?)', p.id, account, JSON.stringify(p)); event(p.id, { type: 'policy_created' }); return p;
    });
    if (command === 'action.prepare') return tx(() => {
      yes(input.authorized, 'authorized'); yes(input.identityConfirmed, 'identityConfirmed');
      const approvalRef = str(input.approvalRef, 'approvalRef');
      const accountScope = str(input.accountScope, 'accountScope', 200), targetIdentity = targetKey(input.targetIdentity), key = str(input.idempotencyKey, 'idempotencyKey', 200);
      if (!['open_conversation', 'send_text', 'send_resume'].includes(input.kind)) fail('INPUT', 'Invalid action kind');
      const job = get('jobs', input.jobId); if (!job.identityVerified) conflict('Unresolved job identity blocks sending');
      let binding;
      if (input.kind === 'send_text') {
        if (input.profileVersion !== undefined) fail('INPUT', 'send_text accepts draftId, not profileVersion');
        const draft = get('drafts', input.draftId); if (draft.jobId !== job.id) conflict('Draft belongs to another job');
        binding = { draftId: draft.id, contentHash: draft.contentHash, profileVersion: draft.profileVersion };
      } else if (input.kind === 'send_resume') {
        if (input.draftId !== undefined) fail('INPUT', 'send_resume accepts profileVersion, not draftId');
        const p = get('profiles', input.profileVersion); if (hash(readLocal(root, p.archivePath)) !== p.fileHash) conflict('Archived resume changed');
        binding = { profileVersion: p.id, fileHash: p.fileHash, archivePath: p.archivePath };
      } else { if (input.draftId !== undefined || input.profileVersion !== undefined) fail('INPUT', 'open_conversation takes no material'); binding = {}; }
      const intent = { accountScope, jobId: job.id, targetIdentity, kind: input.kind, binding };
      const fingerprint = hash(intent), prior = decode(one('SELECT body FROM actions WHERE account=? AND key=?', accountScope, key));
      if (prior) { if (prior.fingerprint !== fingerprint) conflict('Idempotency key reused for different intent'); return { ...prior, replayed: true }; }
      const a = { id: id(), ...intent, idempotencyKey: key, fingerprint, approvalRef, jobIdentity: job.identity, jobSnapshotVersion: JOB_SNAPSHOT_VERSION, jobSnapshotHash: jobSnapshotHash(job), status: 'prepared', revision: 0, attemptCount: 0, createdAt: now(), updatedAt: now() };
      reserve(a);
      run('INSERT INTO actions(id,account,job_id,target,kind,key,status,revision,body) VALUES(?,?,?,?,?,?,?,?,?)', a.id, accountScope, job.id, targetIdentity, a.kind, key, a.status, a.revision, JSON.stringify(a));
      event(a.id, { to: 'prepared', approvalRef }); return a;
    });
    if (command === 'action.begin') return tx(() => {
      const a = actionRow(input); if (a.status !== 'prepared') conflict('Only prepared actions can begin; unknown requires reconciliation');
      if (!snapshotMatches(a, get('jobs', a.jobId))) conflict('Job changed since intent preparation; cancel and review');
      if (a.kind === 'send_resume' && hash(readLocal(root, a.binding.archivePath)) !== a.binding.fileHash) conflict('Archived resume changed');
      a.attemptCount++;
      const attempt = { id: id(), actionId: a.id, attemptNo: a.attemptCount, startedAt: now(), outcome: 'executing' };
      run('INSERT INTO attempts(id,action_id,attempt_no,body) VALUES(?,?,?,?)', attempt.id, a.id, a.attemptCount, JSON.stringify(attempt));
      return saveAction(a, 'executing', { attemptId: attempt.id });
    });
    if (command === 'action.resolve') return tx(() => {
      const a = actionRow(input);
      if (!['executing', 'unknown'].includes(a.status)) conflict('Only executing/unknown actions can be resolved');
      if (!['confirmed', 'failed', 'unknown'].includes(input.outcome)) fail('INPUT', 'Invalid outcome');
      const evidence = str(input.evidence, 'evidence', 10000);
      if (input.noEffectConfirmed !== undefined && typeof input.noEffectConfirmed !== 'boolean') fail('INPUT', 'Invalid noEffectConfirmed');
      if (input.outcome === 'failed') yes(input.noEffectConfirmed, 'noEffectConfirmed');
      const attempt = decode(one('SELECT body FROM attempts WHERE action_id=? AND attempt_no=?', a.id, a.attemptCount));
      Object.assign(attempt, { endedAt: now(), outcome: input.outcome, evidence, noEffectConfirmed: input.noEffectConfirmed === true });
      run('UPDATE attempts SET body=? WHERE id=?', JSON.stringify(attempt), attempt.id);
      a.lastEvidence = evidence; a.noEffectConfirmed = input.outcome === 'failed';
      return saveAction(a, input.outcome, { evidence, noEffectConfirmed: a.noEffectConfirmed });
    });
    if (command === 'action.cancel') return tx(() => { const a = actionRow(input); if (a.status !== 'prepared') conflict('Only prepared actions may be cancelled'); return saveAction(a, 'cancelled', { reason: str(input.reason, 'reason') }); });
    if (command === 'action.retry') return tx(() => {
      const a = actionRow(input); yes(input.authorized, 'authorized'); const approvalRef = str(input.approvalRef, 'approvalRef');
      if (a.status !== 'failed' || !a.noEffectConfirmed) conflict('Retry requires confirmed no-effect failure; never unknown');
      if (!snapshotMatches(a, get('jobs', a.jobId))) conflict('Job changed; new reviewed intent required');
      const p = latestPolicy(a.accountScope);
      if (Date.now() - Date.parse(a.updatedAt) < p.cooldownSeconds * 1000) conflict('Retry cooldown active');
      reserve(a, a.id); a.approvalRef = approvalRef; return saveAction(a, 'prepared', { approvalRef });
    });
    if (command === 'recovery.list') return tx(() => {
      if (input.recoverExecuting !== undefined && typeof input.recoverExecuting !== 'boolean') fail('INPUT', 'recoverExecuting must be boolean');
      if (input.recoverExecuting) for (const a of all("SELECT body FROM actions WHERE status='executing'").map(decode)) {
        const attempt = decode(one('SELECT body FROM attempts WHERE action_id=? AND attempt_no=?', a.id, a.attemptCount));
        Object.assign(attempt, { outcome: 'unknown', endedAt: now(), evidence: 'executor_interrupted_reconcile_before_retry' });
        run('UPDATE attempts SET body=? WHERE id=?', JSON.stringify(attempt), attempt.id);
        saveAction(a, 'unknown', { reason: 'executor_interrupted' });
      }
      return { actions: all("SELECT body FROM actions WHERE status IN ('prepared','executing','unknown') ORDER BY rowid").map(decode), automaticRetry: false };
    });
    if (command === 'report') {
      const counts = {};
      for (const table of ['jobs', 'stages', 'profiles', 'drafts', 'assessments', 'attempts', 'events', 'policies']) counts[table] = one(`SELECT COUNT(*) AS n FROM ${table}`).n;
      return { counts, actions: all('SELECT kind,status,COUNT(*) AS count FROM actions GROUP BY kind,status ORDER BY kind,status') };
    }
  }
  return { execute, close: () => db.close() };
}
