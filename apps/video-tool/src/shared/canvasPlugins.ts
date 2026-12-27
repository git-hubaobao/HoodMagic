export * from '../../../../packages/canvas-plugin-sdk/index.mjs'
import type { ManagedAsset, Plugin } from '../../../../packages/canvas-plugin-sdk/index.mjs'

export const pluginChannels = {
  catalog: 'hoodmagic:canvas-plugin:catalog',
  publish: 'hoodmagic:canvas-plugin:publish',
  inspect: 'hoodmagic:canvas-plugin:inspect',
  manage: 'hoodmagic:canvas-plugin:manage',
} as const
export type CanvasPluginPreview = {
  token: string
  action: 'install' | 'update'
  id: string
  name: string
  description: string
  version: string
  permissions: string[]
  nodes: string[]
}
export type CanvasPluginManagementRequest =
  | { action: 'install' | 'update'; token: string }
  | { action: 'enable' | 'disable' | 'rollback' | 'uninstall'; id: string }
export type PublishRequest = {
  workflowId: string
  revision: number
  nodeId: string
  pluginId: string
  pluginVersion: string
  actionId: string
}
export type PluginCatalog = {
  plugins: Plugin[]
  statuses: import('../../../../packages/canvas-plugin-sdk/registry.mjs').Status[]
}
export type CanvasPluginApi = {
  listCanvasPlugins?(): Promise<PluginCatalog>
  inspectCanvasPlugin?(): Promise<CanvasPluginPreview | undefined>
  manageCanvasPlugin?(request: CanvasPluginManagementRequest): Promise<void>
  publishCanvasPluginText?(request: PublishRequest): Promise<ManagedAsset>
}
