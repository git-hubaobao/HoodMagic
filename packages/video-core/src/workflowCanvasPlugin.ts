import { hasExactKeys, isRecord } from './workflowSanitizerPrimitives'

export type WorkflowPluginData = {
  pluginId: string
  nodeId: string
  version: number
  fields: Record<string, string>
  assets: { contentId: string; version: number; sha256: string }[]
}

// The document must stay readable without the installed registry, including older field names.
export function isWorkflowPluginData(v: unknown): v is WorkflowPluginData {
  const id = (key: unknown) =>
    typeof key === 'string' && /^[a-z][a-z0-9.-]{0,63}$/.test(key) && !['prototype', 'constructor'].includes(key)
  const version = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0
  return (
    isRecord(v) &&
    hasExactKeys(v, ['pluginId', 'nodeId', 'version', 'fields', 'assets']) &&
    id(v.pluginId) &&
    id(v.nodeId) &&
    version(v.version) &&
    isRecord(v.fields) &&
    Object.keys(v.fields).length === 1 &&
    Object.entries(v.fields).every(([k, t]) => id(k) && typeof t === 'string' && t.length <= 20000) &&
    Array.isArray(v.assets) &&
    v.assets.length <= 32 &&
    v.assets.every(
      (a) =>
        isRecord(a) &&
        hasExactKeys(a, ['contentId', 'version', 'sha256']) &&
        version(a.version) &&
        typeof a.sha256 === 'string' &&
        /^[a-f0-9]{64}$/.test(a.sha256) &&
        a.contentId === a.sha256 + '.txt',
    )
  )
}
