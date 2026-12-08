import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Writable } from 'node:stream'
import { request as httpRequest } from 'node:http'
import { serveGeneratedVideo } from '../dist/assets/videos/response.js'
import { orderEditedFrames } from '../dist/agent/run/frame-edit.js'
import {
  mkdtempSync,
  realpathSync,
  rmSync,
  existsSync,
  symlinkSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { Store } from '../dist/store/index.js'
import { assetCommandHandlers } from '../dist/assets/handlers.js'
import { AssetService } from '../dist/assets/service.js'
import { userContentParts } from '../dist/agent/context/image-parts.js'
import { resolveModelImages } from '../dist/agent/context/model-images.js'
import {
  reconstructSessionFramesWithIds,
  framesToValidatedMessages,
} from '../dist/agent/context/context-frames.js'
import { QueueService } from '../dist/agent/session/queue.js'
import { streamChat } from '../dist/provider.js'
import { resolveMediaOptions } from '../dist/agent/run/media-options.js'
import { RunRunner } from '../dist/agent/run/runner.js'
import { RunEventEmitter } from '../dist/events.js'
import {
  ApprovalGateway,
  PermissionGate,
} from '../dist/agent/permissions/index.js'
import { withMock, options } from './fixtures/native-thinking.mjs'
import { startServer } from './fixtures/provider-server.mjs'
import {
  framesToMessages,
  messagesToFrames,
  estimateMessageTokens,
  ToolRegistry,
} from '@reflexion-os-studio/agent-core'
import {
  CommandSchemaRegistry,
  MAX_IMAGE_BYTES,
  MEDIA_PRESETS,
  VIDEO_PREVIEW_CHUNK_BYTES,
} from '@reflexion-os-studio/contracts'

const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'multimodal-'))
  const store = new Store(dir)
  const assets = new AssetService(store, dir)
  const session = store.sessions.create(null)
  t.after(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return { dir, store, assets, session }
}
const upload = (sessionId, overrides = {}) => ({
  sessionId,
  fileName: 'pixel.png',
  mimeType: 'image/png',
  base64: png,
  ...overrides,
})

test('image generation persists an image-only reply and edits attached images through Responses', async (t) => {
  const f = fixture(t)
  const reference = await f.assets.uploadImage(upload(f.session.id))
  const run = f.store.runs.create({
    sessionId: f.session.id,
    providerId: null,
    model: options.model,
  })
  const prompt = '/image 给参考图加一颗星星'
  f.store.messages.create({
    sessionId: f.session.id,
    runId: run.id,
    role: 'user',
    content: prompt,
    parts: userContentParts(f.store, f.session.id, prompt, [reference.assetId]),
    status: 'completed',
  })
  const output = [
    { type: 'reasoning', id: 'rs_1', summary: [] },
    {
      type: 'image_generation_call',
      id: 'ig_1',
      status: 'completed',
      result: png,
    },
  ]
  const events = [
    { type: 'response.completed', response: { status: 'completed', output } },
  ]
  const execute = async (current) => {
    const assistant = f.store.messages.create({
      sessionId: f.session.id,
      runId: current.id,
      role: 'assistant',
      content: '',
      status: 'pending',
    })
    const notifications = []
    await new RunRunner(f.store).execute({
      run: current,
      provider: { ...options, apiFormat: 'openai-responses' },
      buildHistory: async () =>
        assert.fail('image request should only use its triggering message'),
      registry: new ToolRegistry(),
      workspaceRoot: null,
      gate: new PermissionGate({
        preset: 'workspace-read',
        hasWorkspace: false,
        approvalOverride: 'default',
        dangerActive: () => false,
      }),
      approvals: new ApprovalGateway(),
      settings: { maxTurns: 2 },
      controller: new AbortController(),
      emitter: new RunEventEmitter(current.id, (notification) =>
        notifications.push(notification),
      ),
      firstAssistantMessage: assistant,
      rootRunId: current.id,
      permissionDomainId: current.id,
    })
    return { assistant: f.store.messages.get(assistant.id), notifications }
  }
  await withMock(events, async (bodies) => {
    const { assistant, notifications } = await execute(run)
    assert.equal(f.store.runs.get(run.id).status, 'completed')
    assert.equal(assistant.content, '')
    assert.equal(assistant.providerContinuation, undefined)
    const [part] = assistant.parts
    assert.equal(part.type, 'image')
    const generated = await f.assets.read(part.assetId)
    assert.equal(generated.base64, png)
    assert.equal(generated.asset.metadata.type, 'generated-image')
    assert.equal(generated.asset.runId, run.id)
    assert.doesNotMatch(
      JSON.stringify({ assistant, notifications }),
      new RegExp(png.slice(0, 32)),
    )
    assert.match(JSON.stringify(notifications), new RegExp(part.assetId))
    const request = bodies[0]
    assert.deepEqual(request.tool_choice, { type: 'image_generation' })
    assert.deepEqual(request.tools, [
      { type: 'image_generation', output_format: 'webp' },
    ])
    assert.equal(request.input.length, 1)
    assert.equal(
      request.input[0].content[0].image_url,
      `data:image/png;base64,${png}`,
    )
    assert.equal(request.input[0].content[1].text, '给参考图加一颗星星')
    const reopened = new Store(f.dir)
    try {
      assert.deepEqual(reopened.messages.get(assistant.id).parts, [part])
      assert.equal(
        (await new AssetService(reopened, f.dir).read(part.assetId)).base64,
        png,
      )
    } finally {
      reopened.close()
    }

    const retry = f.store.runs.replaceWithRetry(
      run.id,
      {
        sessionId: run.sessionId,
        providerId: run.providerId,
        model: run.model,
        skillId: null,
        agentTemplateId: null,
        planId: null,
        planStepId: null,
      },
      f.store.messages,
    )
    const retried = await execute(retry)
    assert.equal(retried.assistant.status, 'completed')
    assert.deepEqual(bodies[1], request)
  })

  const retry = f.store.runs.replaceWithRetry(
    f.store.runs.get(run.id).supersededByRunId,
    { sessionId: run.sessionId, providerId: null, model: options.model },
    f.store.messages,
  )
  await withMock(
    [
      {
        type: 'response.completed',
        response: {
          status: 'completed',
          output: [
            output[1],
            { ...output[1], id: 'ig_2', result: 'aW52YWxpZA==' },
          ],
        },
      },
    ],
    async () => {
      const { assistant } = await execute(retry)
      assert.equal(assistant.status, 'failed')
      assert.equal(assistant.parts.length, 0)
      assert.equal(
        f.store.assetStore.all().filter((asset) => asset.runId === retry.id)
          .length,
        0,
      )
    },
  )
})

test('standalone uploads persist references, hydrate only at model boundary, and survive restart', async (t) => {
  const f = fixture(t)
  const asset = await f.assets.uploadImage(upload(f.session.id))
  assert.equal(asset.projectId, null)
  assert.equal(asset.sessionId, f.session.id)
  const parts = userContentParts(f.store, f.session.id, 'describe', [
    asset.assetId,
  ])
  const message = f.store.messages.create({
    sessionId: f.session.id,
    runId: null,
    role: 'user',
    content: 'describe',
    status: 'completed',
    parts,
  })
  const history = framesToValidatedMessages(
    reconstructSessionFramesWithIds(f.store, f.session.id, 'system').frames,
  )
  assert.equal(history[1].images[0].assetId, asset.assetId)
  assert.equal(history[1].images[0].base64, undefined)
  assert.deepEqual(framesToMessages(messagesToFrames(history)), history)
  assert.ok(estimateMessageTokens(history) >= 4096)
  const hydrated = await resolveModelImages(
    f.store,
    f.session.id,
    history,
    new AbortController().signal,
  )
  assert.equal(hydrated[1].images[0].base64, png)
  assert.equal(history[1].images[0].base64, undefined)
  await assert.rejects(f.assets.delete(asset.assetId), /不能删除/)
  const reopened = new Store(f.dir)
  try {
    assert.deepEqual(
      reopened.messages.listBySession(f.session.id)[0].parts,
      message.parts,
    )
    assert.equal(
      (await new AssetService(reopened, f.dir).read(asset.assetId)).base64,
      png,
    )
  } finally {
    reopened.close()
  }
})

test('uploads validate encoding, bytes, formats, limits, missing and foreign sessions', async (t) => {
  const f = fixture(t)
  await assert.rejects(f.assets.uploadImage(upload('missing')), /会话不存在/)
  await assert.rejects(
    f.assets.uploadImage(upload(f.session.id, { base64: 'not base64' })),
    /无效/,
  )
  await assert.rejects(
    f.assets.uploadImage(upload(f.session.id, { mimeType: 'image/jpeg' })),
    /格式不符/,
  )
  await assert.rejects(
    f.assets.uploadImage(upload(f.session.id, { mimeType: 'image/svg+xml' })),
    /无效/,
  )
  await assert.rejects(
    f.assets.uploadImage(
      upload(f.session.id, {
        base64: Buffer.alloc(MAX_IMAGE_BYTES + 1).toString('base64'),
      }),
    ),
    /过大|无效/,
  )
  const asset = await f.assets.uploadImage(upload(f.session.id))
  const other = f.store.sessions.create(null)
  assert.throws(
    () => userContentParts(f.store, other.id, 'text', [asset.assetId]),
    /当前会话/,
  )
  assert.throws(
    () =>
      userContentParts(f.store, f.session.id, 'text', [
        asset.assetId,
        asset.assetId,
      ]),
    /不能重复/,
  )
  assert.throws(
    () =>
      userContentParts(f.store, f.session.id, 'text', [
        'a',
        'b',
        'c',
        'd',
        'e',
      ]),
    /最多/,
  )
  await assert.rejects(
    resolveModelImages(
      f.store,
      other.id,
      [
        {
          role: 'user',
          content: '',
          images: [
            { type: 'image', assetId: asset.assetId, mimeType: 'image/png' },
          ],
        },
      ],
      new AbortController().signal,
    ),
    /当前会话/,
  )
  rmSync(join(f.dir, 'assets', 'sessions', f.session.id, asset.assetId))
  await assert.rejects(
    resolveModelImages(
      f.store,
      f.session.id,
      [
        {
          role: 'user',
          content: '',
          images: [
            { type: 'image', assetId: asset.assetId, mimeType: 'image/png' },
          ],
        },
      ],
      new AbortController().signal,
    ),
    /丢失/,
  )
})

test('queue edits retain attachments and snapshots contain references only', () => {
  const events = []
  const queue = new QueueService((event) => events.push(event))
  const params = CommandSchemaRegistry['message.send'].params.parse({
    requestId: 'test',
    sessionId: 's',
    content: 'describe',
    mediaOptions: { size: '1024x1024' },
    imageAssetIds: ['image'],
  })
  const entry = queue.enqueue('s', params)
  assert.deepEqual(queue.list('s')[0].imageAssetIds, ['image'])
  queue.update('s', entry.id, { ...entry.params, content: 'edited' })
  const queued = queue.dequeue('s').params
  assert.deepEqual(queued.imageAssetIds, ['image'])
  assert.deepEqual(queued.mediaOptions, { size: '1024x1024' })
  assert.ok(!JSON.stringify(events).includes('base64'))
})

test('session deletion cascades uploaded metadata and removes image files', async (t) => {
  const f = fixture(t)
  const asset = await f.assets.uploadImage(upload(f.session.id))
  const path = join(f.dir, 'assets', 'sessions', f.session.id, asset.assetId)
  assert.ok(existsSync(path))
  f.store.sessions.delete(f.session.id)
  await f.assets.deleteSessionDir(f.session.id)
  assert.equal(f.store.assetStore.get(asset.assetId), null)
  assert.equal(existsSync(path), false)
})

test('v38 assets migrate without losing existing project files', async (t) => {
  const f = fixture(t)
  const project = f.store.projects.create({
    name: 'project',
    folderPath: f.dir,
  })
  writeFileSync(join(f.dir, 'image.png'), Buffer.from(png, 'base64'))
  const original = await f.assets.importWorkspace(project.id, 'image.png')
  const db = new DatabaseSync(join(f.dir, 'reflexion.db'))
  db.exec('ALTER TABLE assets DROP COLUMN session_id; PRAGMA user_version = 38')
  db.close()
  const upgraded = new Store(f.dir)
  try {
    assert.equal(
      upgraded.assetStore.get(original.assetId).projectId,
      project.id,
    )
    assert.equal(
      (await new AssetService(upgraded, f.dir).read(original.assetId)).base64,
      png,
    )
    const session = upgraded.sessions.create(null)
    assert.equal(
      (await new AssetService(upgraded, f.dir).uploadImage(upload(session.id)))
        .sessionId,
      session.id,
    )
  } finally {
    upgraded.close()
  }
})

test('workspace import rejects credential names and internal symlinks to credentials before reading', async (t) => {
  const f = fixture(t)
  const workspace = join(f.dir, 'workspace')
  mkdirSync(workspace)
  const project = f.store.projects.create({
    name: 'project',
    folderPath: workspace,
  })
  // Empty synthetic files only; no credential contents are read or written.
  writeFileSync(join(workspace, '.env.test'), '')
  await assert.rejects(
    f.assets.importWorkspace(project.id, '.env.test'),
    /机密/,
  )
  symlinkSync(join(workspace, '.env.test'), join(workspace, 'innocent.png'))
  await assert.rejects(
    f.assets.importWorkspace(project.id, 'innocent.png'),
    /机密/,
  )
})

for (const format of ['openai-chat', 'openai-responses', 'anthropic']) {
  test(`${format}: actual HTTP request includes native image blocks and preserves plain text`, async () => {
    let body
    const server = await startServer((request, response) => {
      let raw = ''
      request.on('data', (chunk) => {
        raw += chunk
      })
      request.on('end', () => {
        body = JSON.parse(raw)
        response.writeHead(200, { 'content-type': 'text/event-stream' })
        if (format === 'openai-chat')
          response.end(
            'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
          )
        else if (format === 'openai-responses')
          response.end(
            'data: {"type":"response.completed","item":{"status":"completed"}}\n\n',
          )
        else
          response.end(
            'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\ndata: {"type":"message_stop"}\n\n',
          )
      })
    })
    try {
      await streamChat(
        {
          baseUrl: `http://127.0.0.1:${server.address().port}`,
          apiKey: 'test',
          model: 'vision-model',
          messages: [
            { role: 'system', content: 'system' },
            { role: 'user', content: 'plain' },
            {
              role: 'user',
              content: 'describe',
              images: [
                {
                  type: 'image',
                  assetId: 'image',
                  mimeType: 'image/png',
                  base64: png,
                },
              ],
            },
          ],
          signal: new AbortController().signal,
        },
        format,
        () => {},
      )
      const messages =
        format === 'openai-responses'
          ? body.input
          : body.messages.filter((msg) => msg.role !== 'system')
      assert.equal(messages[0].content, 'plain')
      const [image, text] = messages[1].content
      assert.equal(text.text, 'describe')
      if (format === 'anthropic')
        assert.deepEqual(image, {
          type: 'image',
          source: { type: 'base64', media_type: 'image/png', data: png },
        })
      else if (format === 'openai-chat')
        assert.deepEqual(image, {
          type: 'image_url',
          image_url: { url: `data:image/png;base64,${png}`, detail: 'auto' },
        })
      else
        assert.deepEqual(image, {
          type: 'input_image',
          image_url: `data:image/png;base64,${png}`,
          detail: 'auto',
        })
      assert.equal(JSON.stringify(body).includes('assetId'), false)
    } finally {
      server.close()
      server.closeAllConnections()
    }
  })
}

test('queued images cannot be deleted until their queue entry is removed', async (t) => {
  const f = fixture(t)
  const image = await f.assets.uploadImage(upload(f.session.id))
  const queue = new QueueService(() => {})
  const entry = queue.enqueue(f.session.id, {
    content: 'queued',
    imageAssetIds: [image.assetId],
  })
  const ctx = {
    assets: f.assets,
    store: f.store,
    agent: {
      listQueue: (id) => ({ items: queue.list(id) }),
    },
  }
  await assert.rejects(
    assetCommandHandlers['asset.delete']({ assetId: image.assetId }, ctx),
    /排队/,
  )
  assert.equal((await f.assets.read(image.assetId)).base64, png)
  queue.remove(f.session.id, entry.id)
  assert.equal(
    (
      await assetCommandHandlers['asset.delete'](
        { assetId: image.assetId },
        ctx,
      )
    ).removed,
    true,
  )
})

test('deletion removes metadata before disk IO can race with message send', async (t) => {
  const f = fixture(t)
  const image = await f.assets.uploadImage(upload(f.session.id))
  const deleting = f.assets.delete(image.assetId)
  assert.equal(f.store.assetStore.get(image.assetId), null)
  assert.throws(() =>
    userContentParts(f.store, f.session.id, 'hello', [image.assetId]),
  )
  await deleting
})

test('image reads reject oversized content and symbolic links', async (t) => {
  const f = fixture(t)
  const image = await f.assets.uploadImage(upload(f.session.id))
  const path = join(f.dir, 'assets', 'sessions', f.session.id, image.assetId)
  writeFileSync(path, Buffer.alloc(8 * 1024 * 1024 + 1))
  assert.equal((await f.assets.read(image.assetId)).base64, null)
  rmSync(path)
  const target = join(f.dir, 'ordinary-image.png')
  writeFileSync(target, Buffer.from(png, 'base64'))
  try {
    symlinkSync(target, path)
  } catch (error) {
    if (process.platform === 'win32' && error.code === 'EPERM') {
      t.skip('Windows symlink privilege unavailable')
      return
    }
    throw error
  }
  assert.equal((await f.assets.read(image.assetId)).base64, null)
})

test('uploaded screenshots remain readable when Store uses the configured data directory', async (t) => {
  const f = fixture(t)
  const previous = process.env.REFLEXION_DATA_DIR
  process.env.REFLEXION_DATA_DIR = realpathSync(f.dir)
  try {
    const image = await f.assets.uploadImage(upload(f.session.id))
    assert.equal((await f.assets.read(image.assetId)).base64, png)
    const messages = [
      {
        role: 'user',
        content: 'describe screenshot',
        images: [
          { type: 'image', assetId: image.assetId, mimeType: image.mimeType },
        ],
      },
    ]
    const hydrated = await resolveModelImages(
      f.store,
      f.session.id,
      messages,
      new AbortController().signal,
    )
    assert.equal(hydrated[0].images[0].base64, png)
  } finally {
    if (previous === undefined) delete process.env.REFLEXION_DATA_DIR
    else process.env.REFLEXION_DATA_DIR = previous
  }
})

test('dedicated image models send prompt and image edits to the appropriate endpoints', async (t) => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url: String(url), body: init.body })
    return Response.json({ data: [{ b64_json: png }] })
  })
  const text = { role: 'user', content: 'A falling star' }
  const config = {
    ...options,
    baseUrl: 'https://mock.invalid/v1',
    signal: new AbortController().signal,
  }
  const result = await streamChat(
    { ...config, messages: [text] },
    'openai-images',
    () => {},
  )
  assert.deepEqual(result.generatedImages, [png])
  assert.equal(requests[0].url, 'https://mock.invalid/v1/images/generations')
  assert.deepEqual(JSON.parse(requests[0].body), {
    model: options.model,
    prompt: text.content,
  })
  const images = [{ assetId: 'test-image', mimeType: 'image/png', base64: png }]
  await streamChat(
    {
      ...config,
      mediaOptions: { quality: 'high', count: '2', outputFormat: 'webp' },
      messages: [{ ...text, images }],
    },
    'openai-images',
    () => {},
  )
  assert.equal(requests[1].url, 'https://mock.invalid/v1/images/edits')
  assert.equal(requests[1].body.get('image[]').type, 'image/png')
  assert.equal(requests[1].body.get('quality'), 'high')
  assert.equal(requests[1].body.get('n'), '2')
  assert.equal(requests[1].body.get('output_format'), 'webp')
  const baseUrl = 'https://mock.invalid/custom/edit?api-version=1'
  await streamChat(
    {
      ...config,
      baseUrl,
      endpointMode: 'exact',
      messages: [{ ...text, images }],
    },
    'openai-images',
    () => {},
  )
  assert.equal(requests[2].url, baseUrl)
})

test('video generation polls the configured endpoint and persists an MP4 reference', async (t) => {
  const f = fixture(t)
  const reference = await f.assets.uploadImage(upload(f.session.id))
  const provider = f.store.providers.upsert({
    name: 'Video',
    apiFormat: 'openai-videos',
    endpointMode: 'exact',
    baseUrl: 'https://mock.invalid/custom/clip?api-version=2',
    models: ['video-model'],
    secretRef: 'synthetic',
    enabled: true,
  })
  const run = f.store.runs.create({
    sessionId: f.session.id,
    providerId: provider.id,
    model: provider.models[0],
    mediaOptions: { size: '720x1280', seconds: '8' },
  })
  const prompt = '/video Stars move across the sky'
  f.store.messages.create({
    sessionId: f.session.id,
    runId: run.id,
    role: 'user',
    content: prompt,
    parts: userContentParts(f.store, f.session.id, prompt, [reference.assetId]),
    status: 'completed',
  })
  const assistant = f.store.messages.create({
    sessionId: f.session.id,
    runId: run.id,
    role: 'assistant',
    content: '',
    status: 'pending',
  })
  const mp4 = Buffer.from('000000186674797069736f6d00000000', 'hex')
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url: String(url), method: init.method, body: init.body })
    if (requests.length === 1)
      return Response.json({ id: 'job_1', status: 'queued' })
    if (requests.length === 2)
      return Response.json({ id: 'job_1', status: 'completed' })
    if (requests.length === 3)
      return new Response(null, {
        status: 302,
        headers: { location: '/media/clip.mp4' },
      })
    return new Response(mp4)
  })
  const notifications = []
  await new RunRunner(f.store).execute({
    run,
    provider: { ...provider, apiKey: 'test', model: provider.models[0] },
    buildHistory: async () =>
      assert.fail('video generation must not use chat history'),
    registry: new ToolRegistry(),
    workspaceRoot: null,
    gate: new PermissionGate({
      preset: 'workspace-read',
      hasWorkspace: false,
      approvalOverride: 'default',
      dangerActive: () => false,
    }),
    approvals: new ApprovalGateway(),
    settings: { maxTurns: 2 },
    controller: new AbortController(),
    emitter: new RunEventEmitter(run.id, (event) => notifications.push(event)),
    firstAssistantMessage: assistant,
  })
  assert.deepEqual(
    requests.map(({ url, method }) => [url, method]),
    [
      ['https://mock.invalid/custom/clip?api-version=2', 'POST'],
      ['https://mock.invalid/custom/clip/job_1?api-version=2', 'GET'],
      ['https://mock.invalid/custom/clip/job_1/content?api-version=2', 'GET'],
      ['https://mock.invalid/media/clip.mp4', 'GET'],
    ],
  )
  assert.deepEqual(JSON.parse(requests[0].body), {
    model: 'video-model',
    prompt: 'Stars move across the sky',
    size: '720x1280',
    seconds: '8',
    input_reference: { image_url: 'data:image/png;base64,' + png },
  })
  assert.equal(f.store.runs.get(run.id).status, 'completed')
  const [part] = f.store.messages.get(assistant.id).parts
  assert.equal(part.type, 'video')
  assert.equal(
    (await f.assets.read(part.assetId)).base64,
    mp4.toString('base64'),
  )
  assert.match(JSON.stringify(notifications), new RegExp(part.assetId))
  await assert.rejects(f.assets.delete(part.assetId), /不能删除/)
  assert.equal(f.store.providers.get(provider.id).endpointMode, 'exact')
  const persisted = f.store.runs.get(run.id)
  assert.deepEqual(persisted.mediaOptions, run.mediaOptions)
  assert.deepEqual(
    resolveMediaOptions(provider, run.model, undefined, persisted),
    run.mediaOptions,
  )
  assert.equal(
    resolveMediaOptions(provider, 'a different model', undefined, persisted),
    undefined,
  )
  assert.deepEqual(resolveMediaOptions(provider, run.model, {}, persisted), {})
})

for (const [format, event] of [
  [
    'openai-chat',
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
  ],
  [
    'openai-responses',
    'data: {"type":"response.completed","item":{"status":"completed"}}\n\n',
  ],
  [
    'anthropic',
    'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\ndata: {"type":"message_stop"}\n\n',
  ],
]) {
  test(format + ' uses the exact custom request endpoint', async (t) => {
    const baseUrl = 'https://mock.invalid/custom/chat?api-version=2'
    const fetch = t.mock.method(
      globalThis,
      'fetch',
      async () => new Response(event),
    )
    await streamChat(
      {
        ...options,
        baseUrl,
        endpointMode: 'exact',
        messages: [{ role: 'user', content: 'ping' }],
        signal: new AbortController().signal,
      },
      format,
      () => {},
    )
    assert.equal(fetch.mock.calls.length, 1)
    assert.equal(fetch.mock.calls[0].arguments[0], baseUrl)
  })
}

test('an old provider profile keeps base URL semantics after migrating', (t) => {
  const f = fixture(t)
  const original = f.store.providers.upsert({
    name: 'Existing',
    baseUrl: 'https://mock.invalid/v1',
    models: ['text'],
    secretRef: 'synthetic',
    enabled: true,
  })
  const db = new DatabaseSync(join(f.dir, 'reflexion.db'))
  db.exec(
    'ALTER TABLE provider_profiles DROP COLUMN endpoint_mode; ALTER TABLE runs DROP COLUMN media_options_json; PRAGMA user_version = 54',
  )
  db.close()
  const upgraded = new Store(f.dir)
  try {
    assert.deepEqual(upgraded.providers.get(original.id), original)
    const run = upgraded.runs.create({
      sessionId: f.session.id,
      providerId: original.id,
      model: 'test',
      mediaOptions: { size: '1024x1024' },
    })
    assert.deepEqual(upgraded.runs.get(run.id).mediaOptions, {
      size: '1024x1024',
    })
  } finally {
    upgraded.close()
  }
})

test('HappyHorse uses the native async task endpoint and model-specific video fields', async (t) => {
  const baseUrl = 'https://workspace.cn-beijing.maas.aliyuncs.com'
  const videoUrl = baseUrl + '/generated.mp4'
  const bytes = Buffer.from('000000186674797069736f6d00000000', 'hex')
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url, init })
    if (url === videoUrl) return new Response(bytes)
    if (requests.length === 1)
      return Response.json({
        output: { task_id: 'abc', task_status: 'PENDING' },
      })
    return Response.json({
      output: { task_id: 'abc', task_status: 'SUCCEEDED', video_url: videoUrl },
    })
  })
  const text = { role: 'user', content: 'A street at dawn' }
  const signal = new AbortController().signal
  const video = await streamChat(
    {
      ...options,
      baseUrl,
      signal,
      model: 'happyhorse-1.1-t2v',
      messages: [text],
      mediaOptions: { seconds: '6', resolution: '720P', ratio: '9:16' },
    },
    'dashscope-happyhorse',
    () => {},
  )
  assert.deepEqual(video.generatedVideo, bytes)
  assert.equal(
    requests[0].url,
    baseUrl + '/api/v1/services/aigc/video-generation/video-synthesis',
  )
  assert.equal(requests[1].url, baseUrl + '/api/v1/tasks/abc')
  assert.equal(requests[0].init.headers.get('x-dashscope-async'), 'enable')
  assert.equal(requests[1].init.headers.get('x-dashscope-async'), null)
  assert.deepEqual(JSON.parse(requests[0].init.body), {
    model: 'happyhorse-1.1-t2v',
    input: { prompt: text.content },
    parameters: { duration: 6, resolution: '720P', ratio: '9:16' },
  })
  const image = { assetId: 'reference', mimeType: 'image/png', base64: png }
  const imageRequest = {
    ...options,
    baseUrl,
    signal,
    model: 'happyhorse-1.0-i2v',
    messages: [{ ...text, images: [image] }],
  }
  await streamChat(
    { ...imageRequest, mediaOptions: { seconds: '5' } },
    'dashscope-happyhorse',
    () => {},
  )
  assert.deepEqual(JSON.parse(requests[3].init.body), {
    model: 'happyhorse-1.0-i2v',
    input: {
      prompt: text.content,
      media: [{ type: 'first_frame', url: 'data:image/png;base64,' + png }],
    },
    parameters: { duration: 5 },
  })
  await assert.rejects(
    streamChat(
      { ...imageRequest, mediaOptions: { ratio: '9:16' } },
      'dashscope-happyhorse',
      () => {},
    ),
    /不支持/,
  )
  await assert.rejects(
    streamChat(
      { ...imageRequest, messages: [text] },
      'dashscope-happyhorse',
      () => {},
    ),
    /首帧图片/,
  )
  assert.equal(requests.length, 5)
})

test('configured image generation keeps JSON reference images and persists previews', async (t) => {
  const { store, assets, session } = fixture(t)
  const reference = await assets.uploadImage(upload(session.id))
  const image = Buffer.concat([
    Buffer.from(png, 'base64'),
    Buffer.alloc(MAX_IMAGE_BYTES),
  ]).toString('base64')
  const routing = MEDIA_PRESETS.seedream.image
  const provider = {
    apiFormat: 'configured-images',
    apiKey: 'synthetic',
    baseUrl: 'https://mock.invalid/api/v3',
    model: 'seedream-test',
    mediaRoute: routing,
  }
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(String(url), 'https://mock.invalid/api/v3/images/generations')
    assert.deepEqual(JSON.parse(init.body), {
      model: 'seedream-test',
      prompt: '生成一张参考图',
      image: 'data:image/png;base64,' + png,
      watermark: false,
    })
    return Response.json({ data: [{ b64_json: image }] })
  })
  const run = store.runs.create({
    sessionId: session.id,
    providerId: null,
    model: provider.model,
    mediaOptions: { purpose: 'image', parameters: { watermark: 'false' } },
  })
  const prompt = '生成一张参考图'
  store.messages.create({
    sessionId: session.id,
    runId: run.id,
    role: 'user',
    content: prompt,
    parts: userContentParts(store, session.id, prompt, [reference.assetId]),
    status: 'completed',
  })
  const reply = await executeConfiguredMedia(store, session.id, run, provider)
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(store.runs.get(run.id).status, 'completed')
  assert.equal(reply.parts[0].type, 'image')
  const saved = await assets.read(reply.parts[0].assetId)
  assert.equal(saved.base64, image)
  assert.equal(saved.asset.mimeType, 'image/png')
})

test('configured video resumes the persisted vendor task and previews assets over 16 MiB', async (t) => {
  const { store, session } = fixture(t)
  const frames = [
    await new AssetService(store, store.dataDir).uploadImage(
      upload(session.id),
    ),
    await new AssetService(store, store.dataDir).uploadImage(
      upload(session.id, { fileName: 'last.png' }),
    ),
  ]
  const provider = {
    apiFormat: 'configured-videos',
    apiKey: 'synthetic',
    baseUrl: 'https://mock.invalid',
    model: 'kling-test',
    mediaRoute: MEDIA_PRESETS.klingVideo.video,
    mediaCredentialRef: 'profile-version',
  }
  const mediaOptions = { purpose: 'video', parameters: { duration: '10' } }
  const bytes = Buffer.alloc(17 * 1024 * 1024 + 33, 1)
  bytes.write('ftyp', 4)
  const requests = []
  let disconnect = true
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const path = new URL(url).pathname
    requests.push([path, init.method])
    if (init.method === 'POST') {
      assert.deepEqual(JSON.parse(init.body), {
        model_name: 'kling-test',
        prompt: '用两张关键帧生成视频',
        image: png,
        image_tail: png,
        duration: '10',
      })
      return Response.json({ code: 0, data: { task_id: 'job-1' } })
    }
    if (disconnect) return new Response(null, { status: 503 })
    if (path === '/video.mp4') return new Response(bytes)
    return Response.json({
      code: 0,
      data: {
        task_id: 'job-1',
        task_status: 'succeed',
        task_result: { videos: [{ url: 'https://mock.invalid/video.mp4' }] },
      },
    })
  })
  const first = store.runs.create({
    sessionId: session.id,
    providerId: null,
    model: provider.model,
    mediaOptions,
  })
  const prompt = '用两张关键帧生成视频'
  store.messages.create({
    sessionId: session.id,
    runId: first.id,
    role: 'user',
    content: prompt,
    parts: userContentParts(
      store,
      session.id,
      prompt,
      frames.map(({ assetId }) => assetId),
    ),
    status: 'completed',
  })
  await executeConfiguredMedia(store, session.id, first, provider)
  assert.equal(store.runs.get(first.id).status, 'failed')
  assert.equal(store.runs.getMediaJob(first.id).id, 'job-1')

  disconnect = false
  const reopened = new Store(store.dataDir)
  try {
    const retry = reopened.runs.create({
      sessionId: session.id,
      providerId: null,
      model: provider.model,
      mediaOptions,
      retryOfRunId: first.id,
    })
    const reply = await executeConfiguredMedia(
      reopened,
      session.id,
      retry,
      provider,
    )
    assert.equal(reopened.runs.get(retry.id).status, 'completed')
    assert.deepEqual(requests, [
      ['/v1/videos/image2video', 'POST'],
      ['/v1/videos/image2video/job-1', 'GET'],
      ['/v1/videos/image2video/job-1', 'GET'],
      ['/video.mp4', 'GET'],
    ])
    const [part] = reply.parts
    assert.equal(part.type, 'video')
    const assets = new AssetService(reopened, reopened.dataDir)
    const preview = await requestVideoRange(
      assets,
      part.assetId,
      'bytes=16777216-16777231',
    )
    assert.equal(preview.statusCode, 206)
    assert.equal(
      preview.headers.get('Content-Range'),
      'bytes 16777216-16777231/' + bytes.length,
    )
    assert.deepEqual(
      Buffer.concat(preview.chunks),
      bytes.subarray(16777216, 16777232),
    )
    const trailer = await requestVideoRange(assets, part.assetId, 'bytes=-8')
    assert.equal(trailer.statusCode, 206)
    assert.deepEqual(Buffer.concat(trailer.chunks), bytes.subarray(-8))
    const invalid = await requestVideoRange(
      assets,
      part.assetId,
      'bytes=' + bytes.length + '-',
    )
    assert.equal(invalid.statusCode, 416)
    assert.equal(
      invalid.headers.get('Content-Range'),
      'bytes */' + bytes.length,
    )
    assert.equal(
      (await requestVideoRange(assets, frames[0].assetId, 'bytes=0-1'))
        .statusCode,
      404,
    )
    try {
      const firstPreview = await assets.videoPreview.open(part.assetId)
      const head = await requestLocalVideo(firstPreview.url, 'HEAD')
      assert.equal(head.status, 200)
      assert.equal(Number(head.headers['content-length']), bytes.length)
      const range = await requestLocalVideo(
        firstPreview.url,
        'GET',
        'bytes=4194304-4194335',
      )
      assert.equal(range.status, 206)
      assert.deepEqual(range.bytes, bytes.subarray(4194304, 4194336))
      assets.videoPreview.release(firstPreview.token)
      assert.equal(
        (await requestLocalVideo(firstPreview.url, 'GET', 'bytes=0-1')).status,
        404,
      )
      const reopenedPreview = await assets.videoPreview.open(part.assetId)
      assert.notEqual(reopenedPreview.url, firstPreview.url)
      assert.equal(
        (await requestLocalVideo(reopenedPreview.url, 'GET', 'bytes=0-1'))
          .status,
        206,
      )
    } finally {
      assets.videoPreview.stop()
    }
    let offset = 0
    while (true) {
      const chunk = await assets.read(part.assetId, offset)
      assert.equal(chunk.asset.size, bytes.length)
      assert.deepEqual(
        Buffer.from(chunk.base64, 'base64'),
        bytes.subarray(offset, offset + VIDEO_PREVIEW_CHUNK_BYTES),
      )
      if (chunk.nextOffset === null) break
      offset = chunk.nextOffset
    }
  } finally {
    reopened.close()
  }
})

async function executeConfiguredMedia(store, sessionId, run, provider) {
  const assistant = store.messages.create({
    sessionId,
    runId: run.id,
    role: 'assistant',
    content: '',
    status: 'pending',
  })
  await new RunRunner(store).execute({
    run,
    provider,
    buildHistory: async () =>
      assert.fail('media generation must not use chat history'),
    registry: new ToolRegistry(),
    workspaceRoot: null,
    gate: new PermissionGate({
      preset: 'workspace-read',
      hasWorkspace: false,
      approvalOverride: 'default',
      dangerActive: () => false,
    }),
    approvals: new ApprovalGateway(),
    settings: { maxTurns: 2 },
    controller: new AbortController(),
    emitter: new RunEventEmitter(run.id, () => {}),
    firstAssistantMessage: assistant,
  })
  return store.messages.get(assistant.id)
}

async function requestVideoRange(assets, assetId, range) {
  const chunks = []
  const headers = new Map()
  const response = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(chunk)
      callback()
    },
  })
  response.setHeader = (name, value) => headers.set(name, value)
  response.writeHead = (statusCode, extra = {}) => {
    response.statusCode = statusCode
    for (const [name, value] of Object.entries(extra)) headers.set(name, value)
    return response
  }
  await serveGeneratedVideo(
    assets,
    assetId,
    { method: 'GET', headers: { range } },
    response,
  )
  return { statusCode: response.statusCode, headers, chunks }
}

test('a retained tail frame cannot become the first frame after an edit', () => {
  assert.throws(
    () => orderEditedFrames(['first', 'tail'], ['tail']),
    /不能互换/,
  )
  assert.throws(
    () => orderEditedFrames(['first', 'tail'], ['tail', 'first']),
    /不能互换/,
  )
  assert.deepEqual(
    orderEditedFrames(['first', 'tail'], ['tail', 'new-first']),
    ['new-first', 'tail'],
  )
  assert.deepEqual(orderEditedFrames(['first', 'tail'], ['first']), ['first'])
  assert.deepEqual(
    orderEditedFrames(['first', 'tail'], ['new-first', 'tail']),
    ['new-first', 'tail'],
  )
})

function requestLocalVideo(url, method, range) {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      url,
      { method, headers: range ? { range } : {} },
      (response) => {
        const chunks = []
        response.on('data', (chunk) => chunks.push(chunk))
        response.on('end', () =>
          resolve({
            status: response.statusCode,
            headers: response.headers,
            bytes: Buffer.concat(chunks),
          }),
        )
        response.on('error', reject)
      },
    )
    request.on('error', reject)
    request.end()
  })
}
