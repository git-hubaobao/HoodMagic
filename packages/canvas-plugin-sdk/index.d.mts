export const apiVersion: 'hoodmagic.canvas.plugin/v1'
export const sdkVersion: '1.0.0'
export type Label = { zh: string; en: string }
export type ManagedAsset = { contentId: string; version: number; sha256: string }
export type PluginData = {
  pluginId: string
  nodeId: string
  version: number
  fields: Record<string, string>
  assets: ManagedAsset[]
}
export type Permission = 'node.edit' | 'asset.text.create' | 'agent.read' | 'agent.propose' | 'generation.request'
export type Schema = {
  type: 'object'
  properties: Record<string, { type: 'string'; maxLength?: number }>
  required: string[]
  additionalProperties: false
}
export type NodeType = {
  id: string
  title: Label
  ports: { id: 'text'; direction: 'out'; kind: 'text' }[]
  size: { width: number; height: number }
  renderer: { kind: 'text'; port: 'text' }
  inspector: string
  serializer: 'json'
  schemaVersion: number
  schema: Schema
  migrations: { from: number; rename: { from: string; to: string } }[]
}
export type Panel = { id: string; location: 'inspector' | 'sidebar' | 'settings'; title: Label; field: 'text' }
export type ToolbarAction = {
  id: string
  node: string
  label: Label
  icon: 'library' | 'rotate-ccw'
  permission: 'node.edit' | 'asset.text.create'
  command: 'publish' | 'reset'
  undo: 'node'
}
export type AssetAdapter = {
  id: string
  node: string
  port: 'text'
  kind: 'text'
  preview: 'plain'
  import: 'managed'
  export: 'managed'
  original: 'sha256'
}
export type AgentTool = {
  id: string
  node: string
  mode: 'read' | 'propose'
  permission: 'agent.read' | 'agent.propose'
  approval: Label
  target: 'selected-node'
  inputSchema: Schema
}
export type GenerationCapability = {
  id: string
  node: string
  permission: 'generation.request'
  capability: 'text-to-image' | 'text-to-video' | 'image-to-video'
  approval: Label
}
export type Contributions = {
  nodes: NodeType[]
  panels: Panel[]
  toolbar: ToolbarAction[]
  adapters: AssetAdapter[]
  tools: AgentTool[]
  generation: GenerationCapability[]
}
export type Manifest = {
  id: string
  name: string
  description: string
  version: string
  apiVersion: typeof apiVersion
  compatibility: { min: string; before: string }
  entry: { client: 'dist/client.js'; main?: 'dist/main.js' }
  permissions: Permission[]
  contributes: Record<keyof Contributions, string[]>
}
export type Plugin = Contributions & { manifest: Manifest }
export function validateManifest(m: unknown): Manifest
export function definePlugin(m: unknown, c: unknown): Plugin
export function registerNodeType(v: unknown): NodeType
export function registerPanel(v: unknown): Panel
export function registerToolbarAction(v: unknown): ToolbarAction
export function registerAssetAdapter(v: unknown): AssetAdapter
export function registerAgentTool(v: unknown): AgentTool
export function registerGenerationCapability(v: unknown): GenerationCapability
export function managedAsset(v: unknown): ManagedAsset
export function migrate(node: NodeType, state: unknown): Pick<PluginData, 'version' | 'fields' | 'assets'>
export function serializeNode(plugin: Plugin, nodeId: string, state: unknown): PluginData
export function resolveNode(
  plugins: Plugin[],
  raw: PluginData,
  text?: string,
): { kind: 'unknown'; raw: PluginData } | { kind: 'ready'; plugin: Plugin; node: NodeType; data: PluginData }
export function exact(v: unknown, keys: string[]): boolean
export function validId(v: unknown): v is string
export function record(v: unknown): v is Record<string, unknown>
export function compareVersions(a: string, b: string): number
export function requirePlugin(v: unknown, message: string): asserts v
