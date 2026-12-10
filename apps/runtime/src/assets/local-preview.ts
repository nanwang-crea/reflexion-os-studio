import { randomBytes } from 'node:crypto'
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http'
import type { AssetService } from './service.js'
import { CommandError } from '../agent/errors.js'
import { serveGeneratedVideo } from './videos/response.js'

const LIFETIME = 60 * 60 * 1000
const MAX_PREVIEWS = 128

type HttpSource = {
  serve(request: IncomingMessage, response: ServerResponse): Promise<void>
  close?(): void
}

type RangeSource = {
  read(offset: number, length: number): Promise<{ dataBase64: string }>
  close(): void
}

type PreviewGrant = {
  source: HttpSource | RangeSource
  expires: number
  active: Set<ServerResponse>
}

export class LocalFilePreview {
  private ready?: Promise<number>
  private readonly grants = new Map<string, PreviewGrant>()
  private readonly server = createServer((request, response) => {
    const grant = this.grants.get(request.url?.slice(1) ?? '')
    const address = this.server.address()
    if (
      !grant ||
      !('serve' in grant.source) ||
      grant.expires <= Date.now() ||
      !address ||
      typeof address === 'string' ||
      request.headers.host !== '127.0.0.1:' + address.port ||
      !['GET', 'HEAD'].includes(request.method ?? '')
    ) {
      response.writeHead(404).end()
      return
    }
    grant.expires = Date.now() + LIFETIME
    grant.active.add(response)
    response.once('close', () => grant.active.delete(response))
    void grant.source.serve(request, response).catch(() => response.destroy())
  })

  private readonly expiry = setInterval(() => this.prune(), 60_000).unref()

  constructor(private readonly assets: AssetService) {}

  async open(assetId: string) {
    const asset = await this.assets.openVideo(assetId)
    if (!asset) throw new CommandError('not_found', '视频预览不可用')
    await asset.file.close()
    return this.publish({
      serve: (request, response) =>
        serveGeneratedVideo(this.assets, assetId, request, response),
    })
  }

  async publish(source: HttpSource) {
    const port = await this.start()
    const token = this.register(source)
    return { token, url: 'http://127.0.0.1:' + port + '/' + token }
  }

  publishRange(source: RangeSource): string {
    return this.register(source)
  }

  readRange(token: string, offset: number, length: number) {
    const grant = this.grants.get(token)
    if (!grant || grant.expires <= Date.now() || !('read' in grant.source))
      throw new CommandError('not_found', '文件预览已失效')
    grant.expires = Date.now() + LIFETIME
    return grant.source.read(offset, length)
  }

  private register(source: PreviewGrant['source']): string {
    this.prune()
    if (this.grants.size >= MAX_PREVIEWS)
      throw new CommandError('invalid_request', '活动文件预览过多')
    const token = randomBytes(32).toString('hex')
    this.grants.set(token, {
      source,
      expires: Date.now() + LIFETIME,
      active: new Set(),
    })
    return token
  }

  release(token: string): void {
    const grant = this.grants.get(token)
    this.grants.delete(token)
    for (const response of grant?.active ?? []) response.destroy()
    grant?.source.close?.()
  }

  private prune(): void {
    const now = Date.now()
    for (const [token, grant] of this.grants) {
      if (grant.expires <= now) this.release(token)
    }
  }

  stop(): void {
    clearInterval(this.expiry)
    for (const token of this.grants.keys()) this.release(token)
    this.server.close()
    this.server.closeAllConnections()
  }

  private start(): Promise<number> {
    this.ready ??= new Promise<number>((resolve, reject) => {
      const failure = () =>
        reject(new CommandError('internal', '无法打开本地媒体预览'))
      this.server.once('error', failure)
      this.server.listen(0, '127.0.0.1', () => {
        this.server.off('error', failure)
        this.server.unref()
        const address = this.server.address()
        if (!address || typeof address === 'string') failure()
        else resolve(address.port)
      })
    }).catch((error) => {
      this.ready = undefined
      throw error
    })
    return this.ready
  }
}
