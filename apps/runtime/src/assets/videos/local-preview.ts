import { randomBytes } from 'node:crypto'
import { createServer, type ServerResponse } from 'node:http'
import type { AssetService } from '../service.js'
import { CommandError } from '../../agent/errors.js'
import { serveGeneratedVideo } from './response.js'

const LIFETIME = 60 * 60 * 1000
const MAX_PREVIEWS = 128

export class LocalVideoPreview {
  private ready?: Promise<number>
  private readonly grants = new Map<
    string,
    { assetId: string; expires: number; active: Set<ServerResponse> }
  >()
  private readonly server = createServer((request, response) => {
    const grant = this.grants.get(request.url?.slice(1) ?? '')
    const address = this.server.address()
    if (
      !grant ||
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
    void serveGeneratedVideo(
      this.assets,
      grant.assetId,
      request,
      response,
    ).catch(() => response.destroy())
  })

  constructor(private readonly assets: AssetService) {}

  async open(assetId: string) {
    const asset = await this.assets.openVideo(assetId)
    if (!asset) throw new CommandError('not_found', '视频预览不可用')
    await asset.file.close()
    const port = await this.start()
    const now = Date.now()
    for (const [token, grant] of this.grants) {
      if (grant.expires <= now) this.release(token)
    }
    if (this.grants.size >= MAX_PREVIEWS)
      throw new CommandError('invalid_request', '活动视频预览过多')
    const token = randomBytes(32).toString('hex')
    this.grants.set(token, {
      assetId,
      expires: now + LIFETIME,
      active: new Set(),
    })
    return { token, url: 'http://127.0.0.1:' + port + '/' + token }
  }

  release(token: string): void {
    const grant = this.grants.get(token)
    this.grants.delete(token)
    for (const response of grant?.active ?? []) response.destroy()
  }

  stop(): void {
    this.grants.clear()
    this.server.close()
    this.server.closeAllConnections()
  }

  private start(): Promise<number> {
    this.ready ??= new Promise<number>((resolve, reject) => {
      const failure = () =>
        reject(new CommandError('internal', '无法打开本地视频预览'))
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
