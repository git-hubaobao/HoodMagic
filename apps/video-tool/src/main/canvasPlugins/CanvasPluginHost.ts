import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import { registry } from '../../../../../packages/canvas-plugin-sdk/registry.mjs'
import { CanvasPluginManagement, PluginManagementError } from './CanvasPluginManagement'
import {
  resolveNode,
  exact,
  managedAsset,
  record,
  requirePlugin as check,
  pluginChannels,
  type PublishRequest,
  type Plugin,
  type GenerationCapability,
} from '../../shared/canvasPlugins'
import type { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import type { WorkbenchLibraryIpcRegistrar } from '../workbench/library/registerWorkbenchLibraryIpc'
import type { WorkflowRuntimeSenderTrustPolicy } from '../workflows/WorkflowRuntimeSenderTrust'

type Host = {
  catalog(): Plugin[]
  read(id: string): Promise<WorkflowDocument>
  library(): Pick<WorkbenchLibraryService, 'createText'> & {
    managed: Pick<WorkbenchLibraryService['managed'], 'resolve'>
  }
}
function target(
  plugins: Plugin[],
  doc: WorkflowDocument,
  input: Pick<PublishRequest, 'workflowId' | 'revision' | 'nodeId'>,
) {
  check(doc.id === input.workflowId && doc.revision === input.revision, 'stale canvas')
  const source = doc.nodes.find((n) => n.id === input.nodeId)
  check(source?.type === 'prompt' && source.data.plugin, 'unknown node')
  const result = resolveNode(plugins, source.data.plugin, source.data.text)
  check(result.kind === 'ready', 'plugin unavailable')
  return result
}

export async function publishPluginText(host: Host, input: PublishRequest) {
  check(
    exact(input, ['workflowId', 'revision', 'nodeId', 'pluginId', 'pluginVersion', 'actionId']) &&
      [input.workflowId, input.nodeId, input.pluginId, input.pluginVersion, input.actionId].every(
        (x) => typeof x === 'string' && x.length > 0 && x.length <= 256,
      ) &&
      Number.isSafeInteger(input.revision),
    'invalid request',
  )
  const authorize = async () => {
    const doc = await host.read(input.workflowId)
    const { plugin, node, data } = target(host.catalog(), doc, input)
    check(
      plugin.manifest.id === input.pluginId &&
        plugin.manifest.version === input.pluginVersion &&
        plugin.manifest.permissions.includes('asset.text.create') &&
        plugin.toolbar.some((a) => a.node === node.id && a.id === input.actionId && a.command === 'publish') &&
        plugin.adapters.some((a) => a.node === node.id && a.export === 'managed'),
      'output denied',
    )
    const text = data.fields.text
    check(text?.trim() && text !== undefined, 'empty text')
    return { title: plugin.manifest.name, content: text }
  }
  const { title, content } = await authorize()
  const library = host.library()
  const operationId =
    'plugin-' +
    createHash('sha256')
      .update(
        JSON.stringify([
          input.workflowId,
          input.nodeId,
          input.pluginId,
          input.pluginVersion,
          input.revision,
          input.actionId,
        ]),
      )
      .digest('hex')
  const entry = await library.createText({ title, content, folderId: null, format: 'plain', operationId }, async () => {
    check((await authorize()).content === content, 'stale node')
  })
  check(entry.source.kind === 'managed_file', 'original missing')
  const { content: original } = await library.managed.resolve(entry.source.fileId)
  check(
    original.contentKind === 'text' && original.sha256 === createHash('sha256').update(content).digest('hex'),
    'original changed',
  )
  return managedAsset({ contentId: original.id, sha256: original.sha256, version: entry.revision })
}

export type AgentScope = { clientId: string; sessionId: string; workflowId: string; nodeId: string; revision: number }
// Only Main can supply a live selection grant. A proposal still needs the native command approval path.
export function invokePluginTool(
  plugins: Plugin[],
  doc: WorkflowDocument,
  grant: AgentScope,
  request: AgentScope & { toolId: string; arguments: unknown },
) {
  check(
    exact(request, ['clientId', 'sessionId', 'workflowId', 'nodeId', 'revision', 'toolId', 'arguments']) &&
      (['clientId', 'sessionId', 'workflowId', 'nodeId'] as const).every(
        (k) => typeof grant[k] === 'string' && !!grant[k].trim() && grant[k] === request[k],
      ) &&
      Number.isSafeInteger(grant.revision) &&
      grant.revision === request.revision,
    'selection denied',
  )
  const { plugin, node, data } = target(plugins, doc, grant)
  const tool = plugin.tools.find((t) => t.node === node.id && t.id === request.toolId)
  check(
    tool &&
      plugin.manifest.permissions.includes(tool.permission) &&
      record(request.arguments) &&
      exact(request.arguments, tool.inputSchema.required),
    'tool denied',
  )
  if (tool.mode === 'read') return { kind: 'snapshot' as const, text: data.fields.text, assets: data.assets }
  const text = request.arguments.text
  check(typeof text === 'string' && text.length <= node.schema.properties.text!.maxLength!, 'invalid proposal')
  return { kind: 'proposal' as const, approval: tool.approval, scope: { ...grant }, text }
}
export function preflightPluginGeneration(
  plugin: Plugin,
  nodeId: string,
  id: string,
  allowed: (capability: GenerationCapability['capability']) => boolean,
) {
  const item = plugin.generation.find((v) => v.id === id && v.node === nodeId)
  check(
    item && plugin.manifest.permissions.includes(item.permission) && allowed(item.capability),
    'unsupported capability',
  )
  return { approval: item.approval, capability: item.capability, requiresConfirmation: true }
}

export function registerCanvasPlugins(
  ipc: WorkbenchLibraryIpcRegistrar,
  trusted: WorkflowRuntimeSenderTrustPolicy,
  profile: string,
  services: Omit<Host, 'catalog'> & { choosePlugin?: () => Promise<string | undefined> },
) {
  const directory = process.env.HOODMAGIC_CANVAS_PLUGIN_HOME || join(profile, 'canvas-plugins')
  const manager = new CanvasPluginManagement(directory)
  const load = () => registry(directory)
  const host = { ...services, catalog: () => load().plugins }
  for (const channel of Object.values(pluginChannels)) {
    ipc.handle(channel, async (event, ...args) => {
      if (!trusted(event as Parameters<WorkflowRuntimeSenderTrustPolicy>[0])) throw new Error('Untrusted sender')
      try {
        if (channel === pluginChannels.catalog && !args.length) {
          const { plugins, statuses } = load()
          return { plugins, statuses }
        }
        if (channel === pluginChannels.inspect && !args.length && services.choosePlugin) {
          const file = await services.choosePlugin()
          if (!trusted(event as Parameters<WorkflowRuntimeSenderTrustPolicy>[0])) throw new Error('Untrusted sender')
          return manager.inspect(event.sender, file)
        }
        if (channel === pluginChannels.manage && args.length === 1) return manager.manage(event.sender, args[0])
        if (channel === pluginChannels.publish && args.length === 1)
          return await publishPluginText(host, args[0] as PublishRequest)
      } catch (error) {
        if (error instanceof PluginManagementError) throw new Error(error.message)
        /* Do not forward storage or filesystem diagnostics. */
      }
      throw new Error('Canvas plugin operation unavailable')
    })
  }
  return {
    dispose() {
      for (const channel of Object.values(pluginChannels)) ipc.removeHandler?.(channel)
    },
  }
}
