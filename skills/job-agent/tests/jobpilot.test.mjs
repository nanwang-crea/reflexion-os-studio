import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const cli = fileURLToPath(new URL('../scripts/cli.mjs', import.meta.url));

test('read a local batch and require standard approval before import', async t => {
  const workspace = await mkdtemp(join(await realpath(tmpdir()), 'jobpilot-skill-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const requests = [];
  const server = createServer((req, res) => {
    requests.push([req.method, req.url]);
    const items = req.url.startsWith('/api/crawl/tasks?')
      ? [{ task_id: 'batch-1', site: 'boss', status: 'done' }]
      : [
          { site: 'boss', missing: false, encrypt_job_id: 'abc', job_name: '运营', brand_name: '测试公司', salary_desc: '8-10K', raw_json: 'private-marker' },
          { site: 'boss', missing: true, encrypt_job_id: 'deleted' },
        ];
    res.end(JSON.stringify({ items, total: items.length }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port;
  async function call(command, input = {}) {
    const child = promisify(execFile)(process.execPath, [cli, command, '--workspace', workspace, '--data-root', 'data']);
    child.child.stdin.end(JSON.stringify(input));
    return JSON.parse((await child).stdout).data;
  }

  const listing = await call('jobpilot.tasks', { port });
  const result = await call('jobpilot.stage', { port, taskId: listing.tasks[0].taskId });
  assert.deepEqual(requests, [
    ['GET', '/api/crawl/tasks?limit=20&offset=0'],
    ['GET', '/api/crawl/tasks/batch-1/jobs?limit=20&offset=0'],
  ]);
  assert.equal(result.skipped, 1);
  assert.equal(result.stage.jobs[0].sourceJobId, 'abc');
  assert.equal(result.stage.jobs[0].salaryMin, undefined);
  assert.doesNotMatch(JSON.stringify(result), /private-marker/);
  assert.equal((await call('jobs.list')).total, 0);
  const { stageId, previewHash } = result.stage;
  await call('jobs.approve', { stageId, previewHash, approved: true, actor: 'studio-agent' });
  assert.equal((await call('jobs.list')).total, 1);
});
