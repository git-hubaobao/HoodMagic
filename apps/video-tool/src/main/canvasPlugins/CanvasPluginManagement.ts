import { randomUUID } from 'node:crypto'
import { basename, dirname, extname } from 'node:path'
import { pack, pluginSummary, readFile, registry, unpack } from '../../../../../packages/canvas-plugin-sdk/registry.mjs'
import { compareVersions, exact, record, validId, type CanvasPluginPreview } from '../../shared/canvasPlugins'

type Pending = { token: string; action: 'install' | 'update'; expires: number; blob: string }
export class PluginManagementError extends Error {
  constructor(code: 'invalid' | 'expired' | 'not_newer' | 'incompatible') {
    super('canvas_plugin_' + code)
  }
}

/** A preview grants the requesting renderer one confirmation for the exact bytes shown. */
export class CanvasPluginManagement {
  private readonly previews = new WeakMap<object, Pending>()
  constructor(private readonly directory: string) {}

  inspect(sender: object, file: string | undefined): CanvasPluginPreview | undefined {
    this.previews.delete(sender)
    if (!file) return undefined
    let blob: string
    let summary: ReturnType<typeof pluginSummary>
    try {
      if (basename(file).toLowerCase() === 'plugin.json') blob = pack(dirname(file))
      else if (extname(file).toLowerCase() === '.hmcanvas') blob = readFile(file)
      else throw new PluginManagementError('invalid')
      summary = pluginSummary(unpack(blob))
    } catch {
      throw new PluginManagementError('invalid')
    }
    const installed = registry(this.directory).statuses.find(s => s.id === summary.id)
    if (installed?.version && installed.status !== 'quarantined' && compareVersions(summary.version, installed.version) <= 0)
      throw new PluginManagementError('not_newer')
    const action = installed ? 'update' : 'install'
    const token = randomUUID()
    this.previews.set(sender, { token, action, blob, expires: Date.now() + 10 * 60 * 1000 })
    return { ...summary, token, action }
  }

  manage(sender: object, request: unknown): void {
    if (!record(request)) throw new PluginManagementError('invalid')
    const { action } = request
    if (action === 'install' || action === 'update') {
      const preview = this.previews.get(sender)
      if (!exact(request, ['action', 'token']) || !preview || preview.token !== request.token ||
          preview.action !== action || Date.now() >= preview.expires) throw new PluginManagementError('expired')
      this.previews.delete(sender)
      try {
        registry(this.directory, action, preview.blob)
      } catch (error) {
        if (error instanceof Error && error.message === 'incompatible node migration') throw new PluginManagementError('incompatible')
        if (error instanceof Error && error.message === 'not a newer version') throw new PluginManagementError('not_newer')
        throw error
      }
      return
    }
    if (!exact(request, ['action', 'id']) || !validId(request.id) ||
        (action !== 'enable' && action !== 'disable' && action !== 'rollback' && action !== 'uninstall'))
      throw new PluginManagementError('invalid')
    registry(this.directory, action, request.id)
  }
}
