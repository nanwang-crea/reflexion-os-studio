import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { openKernel, hash, help } from '../scripts/core.mjs';

// All fixtures are synthetic and all writes stay under tests/. No real resumes.
const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.resolve(here, '../scripts/cli.mjs');
function fixture(t) {
  const root = fs.mkdtempSync(path.join(here, '.synthetic-'));
  let kernel = openKernel({ workspace: root, dataRoot: 'data' });
  const call = (c, i = {}) => kernel.execute(c, i);
  const reopen = () => { kernel.close(); kernel = openKernel({ workspace: root, dataRoot: 'data' }); };
  t.after(() => { kernel.close(); fs.rmSync(root, { recursive: true, force: true }); });
  fs.writeFileSync(path.join(root, 'resume.md'), '# Synthetic Candidate\nJavaScript SQLite testing');
  const profile = () => call('profile.put', { sourcePath: 'resume.md', profile: { skills: ['JavaScript', 'SQLite'], cities: ['Shanghai'], minSalary: 20, requiredTerms: ['testing'] } });
  const stage = (overrides = {}) => call('jobs.stage', { jobs: [{ platform: 'DEMO', sourceJobId: 'job-1', title: 'JavaScript developer', company: 'Synthetic Co', description: 'SQLite testing', city: 'Shanghai', salaryMin: 20, salaryMax: 30, ...overrides }] });
  const approve = s => call('jobs.approve', { stageId: s.stageId, previewHash: s.previewHash, approved: true, actor: 'studio-agent' });
  const job = overrides => approve(stage(overrides)).jobs[0];
  const policy = (overrides = {}) => call('policy.put', { accountScope: 'synthetic', dailyLimit: 20, timezone: 'Asia/Shanghai', cooldownSeconds: 0, ...overrides });
  const prepare = (jobId, overrides = {}) => call('action.prepare', { accountScope: 'synthetic', jobId, targetIdentity: 'demo:recipient:1', kind: 'open_conversation', idempotencyKey: 'key1', authorized: true, identityConfirmed: true, approvalRef: 'synthetic-approval', ...overrides });
  return { root, call, reopen, profile, stage, approve, job, policy, prepare };
}
function fault(fn, code) { assert.throws(fn, e => e.code === code); }
function runCli(root, command, input = {}, flags = []) {
  const r = spawnSync(process.execPath, [cli, command, '--workspace', root, '--data-root', 'data', ...flags], { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8' });
  return { ...r, result: JSON.parse(r.stdout) };
}

test('doctor, init and complete help contract', t => {
  const f = fixture(t);
  assert.match(f.call('doctor').sqlite, /^3\./);
  assert.equal(f.call('doctor').offline, true);
  assert.deepEqual(f.call('init'), { schemaVersion: 1 });
  assert.equal(Object.keys(help().commands).length, 25);
  assert.ok(help().commands['jobs.approve']);
  assert.ok(help().commands['action.retry']);
});

test('stage is not official; approval/hash/idempotence/canonical identity', t => {
  const f = fixture(t);
  const s = f.stage({ url: 'https://demo.example/job?b=2&utm_source=x&a=1#frag' });
  assert.equal(s.jobs[0].url, 'https://demo.example/job?a=1&b=2');
  assert.equal(f.call('jobs.list').total, 0);
  fault(() => f.call('jobs.upsert', {}), 'COMMAND');
  fault(() => f.call('jobs.approve', { stageId: s.stageId, previewHash: s.previewHash, actor: 'studio-agent', approved: false }), 'APPROVAL_REQUIRED');
  fault(() => f.call('jobs.approve', { stageId: s.stageId, previewHash: 'changed', actor: 'studio-agent', approved: true }), 'CONFLICT');
  fault(() => f.call('jobs.approve', { stageId: s.stageId, previewHash: s.previewHash, actor: 'random', approved: true }), 'APPROVAL_REQUIRED');
  const j = f.approve(s).jobs[0];
  assert.equal(f.approve(s).replayed, true);
  assert.equal(f.call('jobs.list', { query: 'JavaScript', platform: 'DEMO' }).total, 1);
  const j2 = f.approve(f.stage({ title: 'Updated role' })).jobs[0];
  assert.equal(j2.id, j.id);
  assert.equal(f.call('jobs.list').total, 1);
  f.reopen();
  assert.equal(f.call('jobs.list').jobs[0].title, 'Updated role');
});

test('stored preview tamper invalidates hash, even when supplied hash was previously valid', t => {
  const f = fixture(t), s = f.stage();
  const db = new DatabaseSync(path.join(f.root, 'data/state.sqlite'));
  const body = JSON.parse(db.prepare('SELECT body FROM stages WHERE id=?').get(s.stageId).body);
  body.jobs[0].title = 'tampered';
  db.prepare('UPDATE stages SET body=? WHERE id=?').run(JSON.stringify(body), s.stageId); db.close();
  fault(() => f.approve(s), 'CONFLICT');
  assert.equal(f.call('jobs.list').total, 0);
});

test('whole stage validation and failed approval transaction rollback', t => {
  const f = fixture(t);
  const before = f.call('report').counts;
  fault(() => f.call('jobs.stage', { jobs: [{ platform: 'x', company: 'c', title: 't' }, { platform: 'x', company: 'c', title: '' }] }), 'INPUT');
  assert.deepEqual(f.call('report').counts, before);
  fault(() => f.call('jobs.stage', { jobs: [{ platform: 'x', company: 'c', title: 't', sourceJobId: '1' }, { platform: 'x', company: 'c', title: 't2', sourceJobId: '1' }] }), 'CONFLICT');
  const s = f.call('jobs.stage', { jobs: [{ platform: 'x', company: 'c', title: 't', sourceJobId: '1' }, { platform: 'x', company: 'c', title: 't2', sourceJobId: '2' }] });
  const db = new DatabaseSync(path.join(f.root, 'data/state.sqlite'));
  db.exec("CREATE TRIGGER test_fail BEFORE INSERT ON jobs WHEN json_extract(NEW.body,'$.sourceJobId')='2' BEGIN SELECT RAISE(ABORT,'synthetic failure'); END;");
  assert.throws(() => f.approve(s));
  assert.equal(f.call('jobs.list').total, 0);
  db.exec('DROP TRIGGER test_fail'); db.close();
  assert.equal(f.approve(s).jobs.length, 2);
});

test('profile archive and immutable versions; deterministic extraction provenance', t => {
  const f = fixture(t), p = f.profile(), p2 = f.profile();
  assert.equal(p.version, 1); assert.equal(p2.version, 2); assert.notEqual(p.id, p2.id);
  assert.equal(hash(fs.readFileSync(path.join(f.root, p.archivePath))), p.fileHash);
  assert.equal(p.extraction, 'utf8_text');
  assert.equal(p.extractedText, undefined);
  fs.writeFileSync(path.join(f.root, 'resume.json'), '{"name":"Synthetic","skills":["SQLite"]}');
  const j = f.call('profile.put', { sourcePath: 'resume.json', profile: {} });
  assert.equal(j.extraction, 'deterministic_json_serialization');
  assert.deepEqual(j.profile.skills, []);
  fs.writeFileSync(path.join(f.root, 'resume.pdf'), 'synthetic binary placeholder');
  fault(() => f.call('profile.put', { sourcePath: 'resume.pdf', profile: {} }), 'EXTRACTION_REQUIRED');
  const pdf = f.call('profile.put', { sourcePath: 'resume.pdf', extractedText: 'User supplied synthetic text', profile: {} });
  assert.equal(pdf.extraction, 'caller_supplied_unverified');
  fs.writeFileSync(path.join(f.root, 'resume.docx'), 'synthetic placeholder');
  fault(() => f.call('profile.put', { sourcePath: 'resume.docx', profile: {} }), 'EXTRACTION_REQUIRED');
  assert.equal(f.call('profile.put', { sourcePath: 'resume.docx', extractedText: 'Synthetic text', profile: {} }).extraction, 'caller_supplied_unverified');
  assert.equal(f.call('profile.list').profiles.length, 5);
  assert.equal(f.call('profile.list').profiles[0].extractedText, undefined);
  fs.writeFileSync(path.join(f.root, 'resume.json'), '{bad');
  fault(() => f.call('profile.put', { sourcePath: 'resume.json', profile: {} }), 'INPUT');
  fs.writeFileSync(path.join(f.root, 'bad.txt'), Buffer.from([0xff]));
  fault(() => f.call('profile.put', { sourcePath: 'bad.txt', profile: {} }), 'INPUT');
});

test('failed profile database transaction removes new archive', t => {
  const f = fixture(t);
  const db = new DatabaseSync(path.join(f.root, 'data/state.sqlite'));
  db.exec("CREATE TRIGGER test_fail BEFORE INSERT ON profiles BEGIN SELECT RAISE(ABORT,'synthetic failure'); END;");
  assert.throws(() => f.profile()); db.close();
  assert.deepEqual(fs.readdirSync(path.join(f.root, 'data/archives')), []);
  assert.equal(f.call('profile.list').profiles.length, 0);
});

test('rules produce pass/reject/needs_review and explainable deterministic scores', t => {
  const f = fixture(t), p = f.profile(), good = f.job();
  const bad = f.job({ sourceJobId: '2', city: 'Elsewhere', salaryMax: 10, salaryMin: 5 });
  const unknown = f.approve(f.call('jobs.stage', { jobs: [{ platform: 'demo', sourceJobId: '3', company: 'Other', title: 'JavaScript' }] })).jobs[0];
  const results = f.call('jobs.filter', { profileVersion: p.id }).results;
  assert.equal(results.find(x => x.jobId === good.id).status, 'pass');
  assert.equal(results.find(x => x.jobId === bad.id).status, 'reject');
  assert.equal(results.find(x => x.jobId === unknown.id).status, 'needs_review');
  const ranked = f.call('match.rank', { profileVersion: p.id }).results;
  assert.equal(ranked[0].jobId, good.id); assert.equal(ranked[0].score, 100);
  assert.equal(ranked[1].score, 50); assert.equal(ranked[2].filter.status, 'reject');
  assert.ok(ranked[0].evidence.some(e => e.skill === 'SQLite' && e.fields.includes('description')));
  assert.equal(f.call('report').counts.assessments, 3);
  const excluded = f.call('profile.put', { sourcePath: 'resume.md', profile: { excludedCompanies: ['synthetic co'] } });
  assert.equal(f.call('jobs.filter', { profileVersion: excluded.id, jobIds: [good.id] }).results[0].status, 'reject');
});

test('criteria filters without a resume/profile, preserves unknowns and does not persist assessments', t => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.root, 'resume.md'));
  const good = f.job(), bad = f.job({ sourceJobId: 'bad', salaryMin: 1, salaryMax: 2 });
  const unknown = f.approve(f.call('jobs.stage', { jobs: [{ platform: 'demo', company: 'Unknown', title: 'Role' }] })).jobs[0];
  const criteria = { cities: ['Shanghai'], minSalary: 20, requiredTerms: ['TESTING'], excludedCompanies: ['Other'], skills: ['not required'], summary: 'Target only' };
  const before = f.call('report');
  const result = runCli(f.root, 'jobs.filter', { criteria });
  assert.equal(result.status, 0);
  const results = result.result.data.results;
  assert.equal(results.find(r => r.jobId === good.id).status, 'pass');
  assert.deepEqual(results.find(r => r.jobId === bad.id).rejected, ['salary_below_minimum']);
  assert.deepEqual(results.find(r => r.jobId === unknown.id).unknown, ['city_missing', 'salary_max_missing', 'description_missing:TESTING', 'identity_unresolved']);
  assert.equal(results.find(r => r.jobId === unknown.id).status, 'needs_review');
  assert.equal(f.call('jobs.filter', { criteria: { excludedCompanies: ['synthetic co'] }, jobIds: [good.id] }).results[0].status, 'reject');
  assert.equal(f.call('jobs.filter', { criteria: { requiredTerms: ['absent'] }, jobIds: [good.id] }).results[0].status, 'reject');
  assert.equal(f.call('jobs.filter', { criteria: {}, jobIds: [good.id] }).results[0].status, 'pass');
  assert.deepEqual(f.call('jobs.filter', { criteria, jobIds: [] }), { results: [] });
  assert.deepEqual(f.call('report'), before);
  assert.deepEqual(f.call('profile.list').profiles, []);
  assert.equal(fs.existsSync(path.join(f.root, 'data/archives')), false);
});

test('criteria/profileVersion XOR, strict shape and ranking still requires a stored profile', t => {
  const f = fixture(t);
  for (const input of [{}, { criteria: {}, profileVersion: 'missing' }, { criteria: {}, profileVersion: null }, { criteria: {}, unexpected: true }]) {
    fault(() => f.call('jobs.filter', input), 'INPUT');
  }
  for (const criteria of [null, [], 'x', { unknown: true }, { districts: ['朝阳区'] }, { cities: '北京' }, { skills: [1] }, { minSalary: -1 }, { minSalary: 1.5 }, { minSalary: 1000000001 }, { summary: '' }, { requiredTerms: [''] }]) {
    fault(() => f.call('jobs.filter', { criteria }), 'INPUT');
  }
  fault(() => f.call('jobs.filter', { profileVersion: 'missing' }), 'NOT_FOUND');
  fault(() => f.call('match.rank', { criteria: {} }), 'INPUT');
  fault(() => f.call('match.rank', {}), 'INPUT');
  fault(() => f.call('match.rank', { profileVersion: 'missing' }), 'NOT_FOUND');
  const p = f.profile(), j = f.job();
  assert.deepEqual(f.call('jobs.filter', { criteria: p.profile }), f.call('jobs.filter', { profileVersion: p.id }));
  fault(() => f.call('jobs.filter', { profileVersion: p.id, criteria: {} }), 'INPUT');
  fault(() => f.call('match.rank', { profileVersion: p.id, criteria: {} }), 'INPUT');
  assert.equal(f.call('match.rank', { profileVersion: p.id, jobIds: [j.id] }).results[0].profileVersion, p.id);
  assert.deepEqual(Object.keys(help().commands['jobs.filter'].input.criteria).sort(), Object.keys(help().commands['profile.put'].input.profile).sort());
  assert.match(help().commands['jobs.filter'].input.profileVersion, /exactly one/);
});

test('city-only normalization handles 市 and · without inferring districts or mutating snapshots', t => {
  const f = fixture(t);
  for (const [city, cities, status, reason] of [
    ['北京市·朝阳区', ['北京'], 'pass', 'city_match'],
    ['北京', ['北京市 · 海淀区'], 'pass', 'city_match'],
    ['北京市', ['北京'], 'pass', 'city_match'],
    ['上海市·浦东新区', ['北京'], 'reject', 'city_mismatch'],
    ['朝阳区', ['朝阳区'], 'needs_review', 'city_unrecognized'],
    ['朝阳区', ['北京'], 'needs_review', 'city_unrecognized'],
    ['密云县', ['北京'], 'needs_review', 'city_unrecognized'],
    ['北京', ['朝阳区'], 'needs_review', 'criteria_city_unrecognized'],
    ['·朝阳区', ['北京'], 'needs_review', 'city_unrecognized'],
    ['SHANGHAI', ['shanghai'], 'pass', 'city_match']
  ]) {
    const j = f.job({ city });
    const criteria = { cities };
    const result = f.call('jobs.filter', { criteria, jobIds: [j.id] }).results[0];
    assert.equal(result.status, status, JSON.stringify({ city, cities }));
    assert.ok([...result.passed, ...result.rejected, ...result.unknown].includes(reason));
    const p = f.call('profile.put', { sourcePath: 'resume.md', profile: criteria });
    assert.deepEqual(f.call('jobs.filter', { profileVersion: p.id }).results[0], result);
    assert.equal(f.call('match.rank', { profileVersion: p.id }).results[0].filter.status, status);
    assert.deepEqual(f.call('jobs.list').jobs[0], j);
  }
  const j = f.job({ city: '北京市·朝阳区' }); f.policy();
  const a = f.prepare(j.id);
  f.call('jobs.filter', { criteria: { cities: ['北京'] } });
  assert.equal(f.call('action.get', { actionId: a.id }).action.jobSnapshotHash, a.jobSnapshotHash);
  assert.equal(f.call('action.begin', { actionId: a.id, revision: 0 }).status, 'executing');
});

test('immutable drafts and successful action lifecycle with per-kind dedupe', t => {
  const f = fixture(t), j = f.job(), p = f.profile(); f.policy();
  const d = f.call('draft.save', { jobId: j.id, profileVersion: p.id, text: 'Synthetic greeting' });
  const d2 = f.call('draft.save', { jobId: j.id, profileVersion: p.id, text: 'Changed greeting' });
  assert.equal(d2.version, 2); assert.notEqual(d.contentHash, d2.contentHash);
  const a = f.prepare(j.id, { kind: 'send_text', draftId: d.id });
  assert.equal(a.binding.contentHash, d.contentHash);
  assert.equal(f.prepare(j.id, { kind: 'send_text', draftId: d.id }).replayed, true);
  fault(() => f.prepare(j.id, { kind: 'send_text', draftId: d2.id }), 'CONFLICT');
  fault(() => f.prepare(j.id, { kind: 'send_text', draftId: d2.id, idempotencyKey: 'new-key' }), 'CONFLICT');
  const b = f.call('action.begin', { actionId: a.id, revision: 0 });
  assert.equal(b.status, 'executing');
  fault(() => f.call('action.begin', { actionId: a.id, revision: 0 }), 'CONFLICT');
  const c = f.call('action.resolve', { actionId: a.id, revision: b.revision, outcome: 'confirmed', evidence: 'Synthetic message seen in verified conversation at synthetic timestamp' });
  assert.equal(c.status, 'confirmed');
  fault(() => f.prepare(j.id, { kind: 'send_text', draftId: d2.id, idempotencyKey: 'third' }), 'CONFLICT');
  assert.equal(f.prepare(j.id, { kind: 'send_resume', profileVersion: p.id, idempotencyKey: 'resume' }).status, 'prepared');
  assert.equal(f.call('report').counts.attempts, 1);
  assert.ok(!JSON.stringify(f.call('report')).includes('Synthetic greeting'));
});

test('interrupted process persists executing, recovery unknown blocks direct retry, reconciliation unlocks retry', t => {
  const f = fixture(t), j = f.job(); f.policy();
  const a = f.prepare(j.id); f.call('action.begin', { actionId: a.id, revision: 0 }); f.reopen();
  assert.equal(f.call('recovery.list').actions[0].status, 'executing');
  const recovered = f.call('recovery.list', { recoverExecuting: true }).actions[0];
  assert.equal(recovered.status, 'unknown');
  fault(() => f.call('action.begin', { actionId: a.id, revision: recovered.revision }), 'CONFLICT');
  fault(() => f.call('action.retry', { actionId: a.id, revision: recovered.revision, authorized: true, approvalRef: 'retry' }), 'CONFLICT');
  fault(() => f.prepare(j.id, { idempotencyKey: 'new' }), 'CONFLICT');
  fault(() => f.call('action.resolve', { actionId: a.id, revision: recovered.revision, outcome: 'failed', evidence: 'Timeout alone' }), 'APPROVAL_REQUIRED');
  const failed = f.call('action.resolve', { actionId: a.id, revision: recovered.revision, outcome: 'failed', evidence: 'Verified no message, no external effect', noEffectConfirmed: true });
  const retry = f.call('action.retry', { actionId: a.id, revision: failed.revision, authorized: true, approvalRef: 'renewed-user-approval' });
  const again = f.call('action.begin', { actionId: a.id, revision: retry.revision });
  assert.equal(again.attemptCount, 2);
  assert.equal(f.call('report').counts.attempts, 2);
});

test('unknown can reconcile to confirmed but cannot be cancelled or resent', t => {
  const f = fixture(t), j = f.job(); f.policy();
  const a = f.prepare(j.id), b = f.call('action.begin', { actionId: a.id, revision: 0 });
  const u = f.call('action.resolve', { actionId: a.id, revision: b.revision, outcome: 'unknown', evidence: 'Ambiguous visible state' });
  fault(() => f.call('action.cancel', { actionId: a.id, revision: u.revision, reason: 'stop' }), 'CONFLICT');
  assert.equal(f.call('action.resolve', { actionId: a.id, revision: u.revision, outcome: 'confirmed', evidence: 'Observed correct conversation message plus timestamp' }).status, 'confirmed');
});

test('identity, authorization, wrong material, changed jobs and changed archive block actions', t => {
  const f = fixture(t), p = f.profile(); f.policy();
  const unknown = f.approve(f.call('jobs.stage', { jobs: [{ platform: 'demo', company: 'c', title: 't' }] })).jobs[0];
  fault(() => f.prepare(unknown.id), 'CONFLICT');
  const j = f.job(), j2 = f.job({ sourceJobId: '2' });
  fault(() => f.prepare(j.id, { authorized: false }), 'APPROVAL_REQUIRED');
  fault(() => f.prepare(j.id, { identityConfirmed: false }), 'APPROVAL_REQUIRED');
  const d = f.call('draft.save', { jobId: j2.id, profileVersion: p.id, text: 'Test' });
  fault(() => f.prepare(j.id, { kind: 'send_text', draftId: d.id }), 'CONFLICT');
  const a = f.prepare(j.id); f.job({ title: 'Changed role' });
  fault(() => f.call('action.begin', { actionId: a.id, revision: 0 }), 'CONFLICT');
  f.call('action.cancel', { actionId: a.id, revision: 0, reason: 'changed job review required' });
  const resume = f.prepare(j2.id, { kind: 'send_resume', profileVersion: p.id, idempotencyKey: 'r' });
  fs.writeFileSync(path.join(f.root, p.archivePath), 'tampered synthetic archive');
  fault(() => f.call('action.begin', { actionId: resume.id, revision: 0 }), 'CONFLICT');
  fault(() => f.prepare(j2.id, { kind: 'send_resume', profileVersion: p.id, idempotencyKey: 'r2', targetIdentity: 'other' }), 'CONFLICT');
});

test('quota reservations, failed attempts, cancellation and cooldown', t => {
  const f = fixture(t), j = f.job();
  fault(() => f.prepare(j.id), 'POLICY_REQUIRED');
  f.policy({ dailyLimit: 1 });
  const a = f.prepare(j.id);
  fault(() => f.prepare(j.id, { targetIdentity: 'other', idempotencyKey: '2' }), 'CONFLICT');
  f.call('action.cancel', { actionId: a.id, revision: 0, reason: 'User cancelled before effect' });
  const b = f.prepare(j.id, { targetIdentity: 'other', idempotencyKey: '2' });
  const begin = f.call('action.begin', { actionId: b.id, revision: 0 });
  const failed = f.call('action.resolve', { actionId: b.id, revision: begin.revision, outcome: 'failed', evidence: 'Verified not sent', noEffectConfirmed: true });
  fault(() => f.call('action.retry', { actionId: b.id, revision: failed.revision, authorized: true, approvalRef: 'new' }), 'CONFLICT');
  f.policy({ dailyLimit: 20, cooldownSeconds: 3600 });
  fault(() => f.call('action.retry', { actionId: b.id, revision: failed.revision, authorized: true, approvalRef: 'new' }), 'CONFLICT');
  fault(() => f.prepare(j.id, { targetIdentity: 'other', idempotencyKey: '3' }), 'CONFLICT');
  fault(() => f.policy({ timezone: 'Not/AZone' }), 'INPUT');
});

test('cross-job recipient dedupe and separate account scopes', t => {
  const f = fixture(t), j = f.job(), j2 = f.job({ sourceJobId: 'two' }); f.policy();
  f.prepare(j.id);
  fault(() => f.prepare(j2.id, { idempotencyKey: 'two' }), 'CONFLICT');
  f.policy({ accountScope: 'second' });
  assert.equal(f.prepare(j2.id, { accountScope: 'second' }).status, 'prepared');
});

test('path traversal, symlinks, hardlinks, database sidecars and bounded file input rejected', t => {
  const f = fixture(t);
  for (const sourcePath of ['../resume.md', '/etc/passwd', 'a/../../resume.md', './resume.md', 'a\\resume.md', 'C:/resume.md']) fault(() => f.call('profile.put', { sourcePath, profile: {} }), 'PATH');
  fs.symlinkSync(path.join(f.root, 'resume.md'), path.join(f.root, 'linked.md'));
  fault(() => f.call('profile.put', { sourcePath: 'linked.md', profile: {} }), 'PATH');
  fs.symlinkSync(path.join(f.root, 'absent'), path.join(f.root, 'dangling.md'));
  fault(() => f.call('profile.put', { sourcePath: 'dangling.md', profile: {} }), 'PATH');
  fs.linkSync(path.join(f.root, 'resume.md'), path.join(f.root, 'hard.md'));
  fault(() => f.call('profile.put', { sourcePath: 'hard.md', profile: {} }), 'PATH');
  fs.unlinkSync(path.join(f.root, 'hard.md'));
  fs.symlinkSync(path.join(f.root, 'data'), path.join(f.root, 'alias'));
  fault(() => openKernel({ workspace: f.root, dataRoot: 'alias' }), 'PATH');
  fault(() => openKernel({ workspace: path.join(f.root, 'alias'), dataRoot: 'child' }), 'PATH');
  fault(() => openKernel({ workspace: f.root, dataRoot: '../escape' }), 'PATH');
  fs.mkdirSync(path.join(f.root, 'unsafe'));
  fs.symlinkSync(path.join(f.root, 'resume.md'), path.join(f.root, 'unsafe/state.sqlite-journal'));
  fault(() => openKernel({ workspace: f.root, dataRoot: 'unsafe' }), 'PATH');
  fs.writeFileSync(path.join(f.root, 'large.txt'), Buffer.alloc(8 * 1024 * 1024 + 1));
  fault(() => f.call('profile.put', { sourcePath: 'large.txt', profile: {} }), 'PATH');
});

test('strict input validation: unknown fields, URL credentials, salary, malformed IDs and types', t => {
  const f = fixture(t);
  for (const input of [null, [], 'x', { unknown: true }]) fault(() => f.call('init', input), 'INPUT');
  fault(() => f.stage({ salaryMin: 40, salaryMax: 20 }), 'INPUT');
  fault(() => f.stage({ salaryMin: -1 }), 'INPUT');
  fault(() => f.stage({ url: 'javascript:alert(1)' }), 'INPUT');
  fault(() => f.stage({ url: 'https://user:password@demo.example/' }), 'INPUT');
  fault(() => f.stage({ observedAt: 'not-date' }), 'INPUT');
  fault(() => f.stage({ skills: 'SQLite' }), 'INPUT');
  fault(() => f.call('profile.put', { sourcePath: 'resume.md', profile: { unknown: true } }), 'INPUT');
  fault(() => f.call('jobs.list', { limit: 10000 }), 'INPUT');
  fault(() => f.call('jobs.list', { ids: ['missing'] }), 'NOT_FOUND');
  fault(() => f.call('recovery.list', { recoverExecuting: 'yes' }), 'INPUT');
});

test('CLI JSON stdin/file contract, explicit roots, exit codes, persistence and report', t => {
  const f = fixture(t);
  let r = runCli(f.root, 'init'); assert.equal(r.status, 0); assert.equal(r.result.ok, true);
  r = runCli(f.root, 'jobs.stage', { jobs: [{ platform: 'demo', sourceJobId: 'cli', company: 'Synthetic', title: 'Role' }] });
  assert.equal(r.status, 0); const stage = r.result.data;
  r = runCli(f.root, 'jobs.approve', { stageId: stage.stageId, previewHash: 'wrong', approved: true, actor: 'studio-agent' });
  assert.equal(r.status, 3); assert.equal(r.result.error.code, 'CONFLICT');
  fs.writeFileSync(path.join(f.root, 'input.json'), JSON.stringify({ stageId: stage.stageId, previewHash: stage.previewHash, approved: true, actor: 'studio-agent' }));
  r = runCli(f.root, 'jobs.approve', '', ['--input', 'input.json']); assert.equal(r.status, 0);
  assert.equal(runCli(f.root, 'report').result.data.counts.jobs, 1);
  r = runCli(f.root, 'init', '{bad'); assert.equal(r.status, 2); assert.equal(r.result.ok, false);
  r = runCli(f.root, 'jobs.upsert'); assert.equal(r.status, 2);
  r = runCli(f.root, 'init', '', ['--input', '../escape.json']); assert.equal(r.status, 2);
  r = spawnSync(process.execPath, [cli, 'init'], { encoding: 'utf8', input: '{}' }); assert.equal(r.status, 2);
  r = spawnSync(process.execPath, [cli, 'help'], { encoding: 'utf8' }); assert.equal(r.status, 0); assert.ok(JSON.parse(r.stdout).data.commands['action.resolve']);
  r = runCli(f.root, 'init', 'x'.repeat(2 * 1024 * 1024 + 1)); assert.equal(r.status, 2);
});

test('restart retrieval retains exact drafts, optional profile text and attempt evidence', t => {
  const f = fixture(t), j = f.job(), p = f.profile(); f.policy();
  const d = f.call('draft.save', { jobId: j.id, profileVersion: p.id, text: 'Exact synthetic text' });
  const a = f.prepare(j.id, { kind: 'send_text', draftId: d.id });
  const b = f.call('action.begin', { actionId: a.id, revision: 0 });
  f.call('action.resolve', { actionId: a.id, revision: b.revision, outcome: 'confirmed', evidence: 'Synthetic observed result' });
  f.reopen();
  assert.equal(f.call('draft.get', { draftId: d.id }).text, 'Exact synthetic text');
  assert.equal(f.call('profile.get', { profileVersion: p.id }).extractedText, undefined);
  assert.match(f.call('profile.get', { profileVersion: p.id, includeText: true }).extractedText, /Synthetic Candidate/);
  const result = f.call('action.get', { actionId: a.id });
  assert.equal(result.action.status, 'confirmed');
  assert.equal(result.attempts[0].evidence, 'Synthetic observed result');
  fault(() => f.call('profile.get', { profileVersion: p.id, includeText: 'yes' }), 'INPUT');
});

test('CLI executing action survives process exit and is reconciled without resend', t => {
  const f = fixture(t), j = f.job(); f.policy();
  const a = f.prepare(j.id);
  const started = runCli(f.root, 'action.begin', { actionId: a.id, revision: 0 });
  assert.equal(started.status, 0); assert.equal(started.result.data.status, 'executing');
  const recovered = runCli(f.root, 'recovery.list', { recoverExecuting: true });
  assert.equal(recovered.result.data.actions[0].status, 'unknown');
  assert.equal(runCli(f.root, 'action.begin', { actionId: a.id, revision: 2 }).status, 3);
  assert.equal(runCli(f.root, 'action.get', { actionId: a.id }).result.data.attempts.length, 1);
});

test('URL fallback identity dedupes normalized URLs; archive-directory symlink is refused', t => {
  const f = fixture(t);
  const first = f.approve(f.call('jobs.stage', { jobs: [{ platform: 'demo', company: 'Synthetic', title: 'Role', url: 'https://demo.example/job?a=1&utm_source=test' }] })).jobs[0];
  const second = f.approve(f.call('jobs.stage', { jobs: [{ platform: 'demo', company: 'Synthetic', title: 'Changed role', url: 'https://demo.example/job?a=1#tracking' }] })).jobs[0];
  assert.equal(first.id, second.id);
  fs.mkdirSync(path.join(f.root, 'archive-target'));
  fs.symlinkSync(path.join(f.root, 'archive-target'), path.join(f.root, 'data/archives'));
  fault(() => f.profile(), 'PATH');
  assert.deepEqual(fs.readdirSync(path.join(f.root, 'archive-target')), []);
});

test('recipient URL aliases dedupe, preserve queries, and reject fragments', t => {
  const f = fixture(t), j = f.job(); f.policy();
  const url = 'https://demo.example/recipient?b=2&utm_source=x&a=1';
  const a = f.prepare(j.id, { targetIdentity: ' HTTPS://DEMO.EXAMPLE:443/recipient?b=2&utm_source=x&a=1 ' });
  assert.equal(a.targetIdentity, url);
  assert.equal(f.prepare(j.id, { targetIdentity: url }).id, a.id);
  fault(() => f.prepare(j.id, { targetIdentity: url, idempotencyKey: 'alias' }), 'CONFLICT');
  // Emulate a pre-fix record whose stored target was not normalized.
  const db = new DatabaseSync(path.join(f.root, 'data/state.sqlite'));
  try {
    const legacy = { ...a, targetIdentity: 'HTTPS://DEMO.EXAMPLE:443/recipient?b=2&utm_source=x&a=1' };
    db.prepare('UPDATE actions SET target=?,body=? WHERE id=?').run(legacy.targetIdentity, JSON.stringify(legacy), a.id);
  } finally { db.close(); }
  fault(() => f.prepare(j.id, { targetIdentity: url, idempotencyKey: 'historical-alias' }), 'CONFLICT');
  for (const fragment of ['#person-1', '#person-2', '#']) {
    fault(() => f.prepare(j.id, { targetIdentity: url + fragment, idempotencyKey: fragment }), 'INPUT');
  }
  assert.equal(f.prepare(j.id, { targetIdentity: url.replace('utm_source=x', 'utm_source=y'), idempotencyKey: 'distinct-query' }).status, 'prepared');
  f.call('action.cancel', { actionId: a.id, revision: 0, reason: 'synthetic cancellation' });
  f.policy({ cooldownSeconds: 3600 });
  fault(() => f.prepare(j.id, { targetIdentity: url, idempotencyKey: 'historical-cooldown' }), 'CONFLICT');
});

test('business snapshot survives reapproval for begin/retry but rejects real changes', t => {
  const f = fixture(t), j = f.job(); f.policy();
  const a = f.prepare(j.id);
  const refreshed = f.job({ observedAt: '2020-01-01T00:00:00Z', sourceRef: 'synthetic-new-observation' });
  assert.equal(refreshed.id, j.id);
  assert.notEqual(refreshed.approvedStageId, j.approvedStageId);
  const b = f.call('action.begin', { actionId: a.id, revision: 0 });
  const failed = f.call('action.resolve', { actionId: a.id, revision: b.revision, outcome: 'failed', noEffectConfirmed: true, evidence: 'Synthetic verified no effect' });
  f.job({ observedAt: '2021-01-01T00:00:00Z' });
  const retryInput = { actionId: a.id, revision: failed.revision, authorized: true, approvalRef: 'synthetic-renewal' };
  const retry = f.call('action.retry', retryInput);
  assert.equal(retry.status, 'prepared');
  const again = f.call('action.begin', { actionId: a.id, revision: retry.revision });
  const failedAgain = f.call('action.resolve', { actionId: a.id, revision: again.revision, outcome: 'failed', noEffectConfirmed: true, evidence: 'Synthetic no effect again' });
  f.job({ description: 'Actually changed responsibilities' });
  fault(() => f.call('action.retry', { ...retryInput, revision: failedAgain.revision }), 'CONFLICT');
  const pending = f.prepare(j.id, { targetIdentity: 'demo:recipient:2', idempotencyKey: 'second' });
  f.job({ salaryMax: 99 });
  fault(() => f.call('action.begin', { actionId: pending.id, revision: 0 }), 'CONFLICT');
});

test('legacy full-record hashes fail closed after metadata changes; unknown versions reject', t => {
  const f = fixture(t), j = f.job(); f.policy();
  const a = f.prepare(j.id);
  const db = new DatabaseSync(path.join(f.root, 'data/state.sqlite'));
  try {
    const legacy = { ...a, jobSnapshotHash: hash(j) };
    delete legacy.jobSnapshotVersion;
    db.prepare('UPDATE actions SET body=? WHERE id=?').run(JSON.stringify(legacy), a.id);
    const b = f.call('action.begin', { actionId: a.id, revision: 0 });
    const failed = f.call('action.resolve', { actionId: a.id, revision: b.revision, outcome: 'failed', noEffectConfirmed: true, evidence: 'Synthetic no effect' });
    f.job({ observedAt: '2020-01-01T00:00:00Z' });
    fault(() => f.call('action.retry', { actionId: a.id, revision: failed.revision, authorized: true, approvalRef: 'synthetic' }), 'CONFLICT');
    const fresh = f.prepare(j.id, { idempotencyKey: 'fresh', targetIdentity: 'other' });
    db.prepare('UPDATE actions SET body=? WHERE id=?').run(JSON.stringify({ ...fresh, jobSnapshotVersion: 'unknown' }), fresh.id);
    fault(() => f.call('action.begin', { actionId: fresh.id, revision: 0 }), 'CONFLICT');
  } finally { db.close(); }
});

test('CLI real SQLite BUSY is retryable; non-BUSY and validation errors are sanitized', t => {
  const f = fixture(t);
  const db = new DatabaseSync(path.join(f.root, 'data/state.sqlite'));
  try {
    db.exec('BEGIN IMMEDIATE');
    const busy = runCli(f.root, 'jobs.stage', { jobs: [{ platform: 'demo', sourceJobId: 'locked', company: 'Synthetic', title: 'Role' }] });
    assert.equal(busy.status, 5);
    assert.equal(busy.result.error.code, 'STORAGE');
    assert.equal(busy.result.error.retryable, true);
    assert.ok(!busy.stdout.includes(f.root));
    db.exec('ROLLBACK');
    db.exec(`CREATE TRIGGER synthetic_error BEFORE INSERT ON stages BEGIN SELECT RAISE(ABORT, 'private /synthetic/hidden-path'); END;`);
    const other = runCli(f.root, 'jobs.stage', { jobs: [{ platform: 'demo', company: 'Synthetic', title: 'Role' }] });
    assert.equal(other.status, 5);
    assert.equal(other.result.error.retryable, false);
    assert.equal(other.result.error.message, busy.result.error.message);
    assert.ok(!other.stdout.includes('hidden-path'));
    assert.ok(!other.stdout.includes(f.root));
    const invalid = runCli(f.root, 'init', '{bad');
    assert.equal(invalid.status, 2);
    assert.equal(invalid.result.error.retryable, false);
  } finally { db.close(); }
});

test('unsupported schema refuses destructive upgrade', t => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.root, 'future'));
  const db = new DatabaseSync(path.join(f.root, 'future/state.sqlite')); db.exec('PRAGMA user_version=99'); db.close();
  fault(() => openKernel({ workspace: f.root, dataRoot: 'future' }), 'SCHEMA');
  const r = spawnSync(process.execPath, [cli, 'init', '--workspace', f.root, '--data-root', 'future'], { input: '{}', encoding: 'utf8' });
  assert.equal(r.status, 4); assert.equal(JSON.parse(r.stdout).error.code, 'SCHEMA');
});

test('BossHunter CSV flows through the skill to scoped matching without importing private columns', t => {
  const f = fixture(t);
  const csv = [
    '来源平台,来源岗位 ID,职位,公司,岗位链接,城市,薪资,JD,HR 姓名,简历路径',
    'BOSS 直聘,job-1,开发,测试公司,https://example.com/job,Shanghai,面议,"JavaScript, SQLite\ntesting",private-contact,private-path',
    '智联招聘,job-2,运营,测试公司,https://example.com/other,北京,,,,',
  ].join('\r\n');
  fs.writeFileSync(path.join(f.root, 'jobs.csv'), '\uFEFF' + csv);
  const imported = runCli(f.root, 'bosshunter.stage', { sourcePath: 'jobs.csv', limit: 1 });
  assert.equal(imported.status, 0, imported.stdout);
  const { stage, nextOffset } = imported.result.data;
  assert.equal(nextOffset, 1);
  assert.equal(stage.jobs[0].platform, 'boss');
  assert.match(stage.jobs[0].description, /JavaScript, SQLite\ntesting/);
  assert.equal(stage.jobs[0].salaryMin, undefined);
  assert.doesNotMatch(imported.stdout, /private-contact|private-path/);
  const job = f.approve(stage).jobs[0];
  const result = f.call('jobs.filter', { criteria: { cities: ['Shanghai'] }, jobIds: [job.id] });
  assert.equal(result.results[0].status, 'pass');
  const finalPage = runCli(f.root, 'bosshunter.stage', { sourcePath: 'jobs.csv', offset: nextOffset, limit: 1 });
  assert.equal(finalPage.status, 0, finalPage.stdout);
  assert.equal(finalPage.result.data.nextOffset, null);
  assert.equal(finalPage.result.data.stage.jobs[0].platform, 'zhilian');
});
