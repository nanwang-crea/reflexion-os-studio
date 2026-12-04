import { Fault } from './core.mjs';

const MAX_RESPONSE = 8 * 1024 * 1024;

function integer(value, min, max) {
  return Number.isSafeInteger(value) && value >= min && value <= max;
}

function clean(value, max) {
  return typeof value === 'string' ? value.replaceAll('\0', '').trim().slice(0, max) : '';
}

async function get(port, route) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/crawl/${route}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: { Accept: 'application/json' },
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Fault('JOBPILOT', `JobPilot returned HTTP ${response.status}`, 4);
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > MAX_RESPONSE) throw new Fault('JOBPILOT', 'JobPilot response exceeded 8 MiB; use a smaller limit', 4);
      chunks.push(chunk);
    }
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!Array.isArray(data?.items) || !integer(data.total, 0, Number.MAX_SAFE_INTEGER)) {
      throw new Fault('JOBPILOT', 'Unexpected JobPilot batch response', 4);
    }
    return data;
  } catch (error) {
    if (error instanceof Fault) throw error;
    throw new Fault('JOBPILOT', 'Cannot read the local JobPilot service; verify its port and response', 4);
  }
}

export async function jobpilot(command, input, stage) {
  const listing = command === 'jobpilot.tasks';
  const { port = 8787, offset = 0, limit = 20, taskId } = input;
  const allowed = listing ? ['port', 'offset', 'limit'] : ['port', 'offset', 'limit', 'taskId'];
  if (Object.keys(input).some(key => !allowed.includes(key))
      || !integer(port, 1, 65535) || !integer(offset, 0, Number.MAX_SAFE_INTEGER)
      || !integer(limit, 1, 100)) {
    throw new Fault('INPUT', 'Invalid JobPilot input; see help');
  }
  if (!listing && (typeof taskId !== 'string' || !/^[a-z0-9_-]{1,128}$/i.test(taskId))) {
    throw new Fault('INPUT', 'Use the taskId returned by jobpilot.tasks');
  }
  const route = listing ? 'tasks' : `tasks/${encodeURIComponent(taskId)}/jobs`;
  const data = await get(port, `${route}?limit=${limit}&offset=${offset}`);
  if (data.items.length > limit) throw new Fault('JOBPILOT', 'JobPilot exceeded the requested page size', 4);
  const nextOffset = data.items.length && offset + data.items.length < data.total
    ? offset + data.items.length : null;
  if (listing) {
    return {
      nextOffset,
      tasks: data.items.filter(row => row?.task_id).map(row => ({
        taskId: clean(row.task_id, 128),
        site: clean(row.site, 100),
        status: clean(row.status, 100),
        jobCount: row.job_count_existing ?? row.job_count,
        createdAt: row.created_at,
      })),
    };
  }

  const jobs = new Map();
  for (const row of data.items) {
    if (!row || row.missing !== false || row.site !== 'boss') continue;
    const sourceJobId = clean(row.encrypt_job_id, 2000);
    const company = clean(row.brand_name, 500);
    const title = clean(row.job_name, 500);
    if (!sourceJobId || !company || !title || jobs.has(sourceJobId)) continue;
    const city = clean(row.city_name, 2000);
    const details = [
      clean(row.area_district, 100) && `区域：${clean(row.area_district, 100)}`,
      clean(row.salary_desc, 100) && `原始薪资：${clean(row.salary_desc, 100)}`,
      clean(row.job_desc, 49000),
    ].filter(Boolean).join('\n');
    const skills = Array.isArray(row.skills) ? row.skills.map(skill => clean(skill, 200)).filter(Boolean).slice(0, 100) : [];
    jobs.set(sourceJobId, {
      platform: 'boss', sourceJobId, company, title, skills,
      ...(city ? { city } : {}),
      ...(details ? { description: details } : {}),
      sourceRef: `JobPilot batch ${taskId}, offset ${offset}`,
    });
  }
  return {
    nextOffset,
    skipped: data.items.length - jobs.size,
    stage: jobs.size ? stage([...jobs.values()]) : null,
  };
}
