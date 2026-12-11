import { visitWorkflowNodeReferences } from './workflowReferenceTraversal'
import type { WorkflowNode } from './shared/types/workflow'
import type { WorkflowArchiveJson, WorkflowCompatibilityNode } from './workflowArchiveTypes'
import { hasExactKeys, isNonBlankString, isRecord, sanitizePosition } from './workflowSanitizerPrimitives'

const forbiddenKeys = new Set(['__proto__', 'prototype', 'constructor', 'apikey', 'api_key', 'accesstoken', 'access_token', 'secretkey', 'secret_key', 'password', 'credentials', 'authorization', 'providerconfiguration', 'providerconfigurationv5', 'providerconnections'])
/** A bounded JSON-only business-data space. No classes, functions, handles or runtime config. */
export function isWorkflowArchiveJson(value: unknown, depth = 0, budget = { entries: 0 }): value is WorkflowArchiveJson {
  if (depth > 32 || ++budget.entries > 100_000) return false
  if (value === null || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value === 'string') return value.length <= 200_000
  if (Array.isArray(value)) return value.length <= 10_000 && value.every(item => isWorkflowArchiveJson(item, depth + 1, budget))
  if (!isRecord(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false
  return Object.entries(value).every(([key, item]) => key.length <= 256 && !forbiddenKeys.has(key.toLowerCase()) && isWorkflowArchiveJson(item, depth + 1, budget))
}
export function sanitizeWorkflowCompatibilityNode(value: unknown): WorkflowCompatibilityNode | undefined {
  if (!isRecord(value) || !hasExactKeys(value, ['id', 'type', 'position', 'data'], ['groupId']) || value.type !== 'compatibility' ||
    !isNonBlankString(value.id, 256) || (value.groupId !== undefined && !isNonBlankString(value.groupId, 256))) return undefined
  const position = sanitizePosition(value.position), data = value.data
  if (!position || !isRecord(data) || !hasExactKeys(data, ['label', 'archive', 'reason']) ||
    !isNonBlankString(data.label, 500) || !['unsupported_node', 'invalid_parameters'].includes(String(data.reason))) return undefined
  const archive = data.archive
  if (!isRecord(archive) || !hasExactKeys(archive, ['schema', 'originalType', 'originalId', 'nodeVersion', 'namespace', 'payload', 'identityMap', 'attachments'], ['files']) ||
    archive.schema !== 'hoodmagic-node-archive/1' || !isNonBlankString(archive.originalType, 256) || !isNonBlankString(archive.originalId, 256) ||
    !isNonBlankString(archive.namespace, 256) || !((typeof archive.nodeVersion === 'string' && isNonBlankString(archive.nodeVersion, 128)) || (typeof archive.nodeVersion === 'number' && Number.isFinite(archive.nodeVersion))) ||
    !isRecord(archive.payload) || !isWorkflowArchiveJson(archive.payload) || !isRecord(archive.identityMap) || !isWorkflowArchiveJson(archive.identityMap) ||
    !Array.isArray(archive.attachments) || archive.attachments.length > 10_000) return undefined
  if (Object.entries(archive.identityMap).some(([kind, map]) => !['nodes', 'edges', 'groups', 'materials', 'snapshots', 'outputs', 'inputs', 'annotations', 'scenes'].includes(kind) || !isRecord(map) ||
    Object.entries(map).some(([from, to]) => !isNonBlankString(from, 256) || !isNonBlankString(to, 256)))) return undefined
  if (archive.attachments.some(item => !isRecord(item) || !hasExactKeys(item, ['kind', 'id']) ||
    !['material', 'input', 'snapshot'].includes(String(item.kind)) || !isNonBlankString(item.id, 256))) return undefined
  if (archive.files !== undefined && (!Array.isArray(archive.files) || archive.files.length > 10_000 || archive.files.some(file =>
    !isRecord(file) || !hasExactKeys(file, ['contentId', 'sha256', 'mimeType', 'sizeBytes', 'name'], ['missing']) || (file.missing !== undefined && file.missing !== true) ||
    typeof file.contentId !== 'string' || !/^[a-f0-9]{64}[.][a-z0-9]{1,12}$/u.test(file.contentId) ||
    typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(file.sha256) || !file.contentId.startsWith(file.sha256 + '.') ||
    typeof file.mimeType !== 'string' || !new RegExp('^[a-z0-9.+-]+/[a-z0-9.+-]+$', 'iu').test(file.mimeType) ||
    !Number.isSafeInteger(file.sizeBytes) || Number(file.sizeBytes) < 0 || !isNonBlankString(file.name, 500)))) return undefined
  return structuredClone(value) as WorkflowCompatibilityNode
}

/** Called only at the archive boundary, never as a way of making a node executable. */
export function archiveUnsupportedWorkflowNode(value: unknown, namespace: string): WorkflowCompatibilityNode | undefined {
  if (!isRecord(value) || !hasExactKeys(value, ['id', 'type', 'position', 'data'], ['groupId', 'version', 'width', 'height', 'archiveAttachments', 'importedSelection', 'materialOrigin']) ||
    !isNonBlankString(value.id, 256) || !isNonBlankString(value.type, 256) || !isRecord(value.data) ||
    !isWorkflowArchiveJson(value.data) || !sanitizePosition(value.position)) return undefined
  const knownType = ['prompt', 'text_generation', 'image_generation', 'video_generation', 'audio_generation', 'image_asset', 'video_asset', 'audio_asset', 'imported_result'].includes(value.type)
  const attachments: { kind: 'material' | 'input' | 'snapshot'; id: string }[] = []
  if (knownType) {
    // Only reviewed typed references are dependencies. Unknown parameter strings
    // stay untouched in their namespace and are never interpreted as IDs or URLs.
    visitWorkflowNodeReferences({ id: value.id, type: value.type, position: value.position, data: value.data,
      ...(isRecord(value.importedSelection) ? { importedSelection: value.importedSelection } : {}) } as WorkflowNode, ref => {
      const kind = ref.kind === 'asset' ? 'material' : ref.kind === 'snapshot' ? 'snapshot' : ref.kind === 'input' || ref.kind === 'annotation' ? 'input' : undefined
      if (kind && !attachments.some(item => item.kind === kind && item.id === ref.id)) attachments.push({ kind, id: ref.id })
    })
  }
  const label = typeof value.data.label === 'string' ? value.data.label : typeof value.data.name === 'string' ? value.data.name : value.type
  const node: WorkflowCompatibilityNode = {
    id: value.id, type: 'compatibility', position: sanitizePosition(value.position)!,
    ...(typeof value.groupId === 'string' ? { groupId: value.groupId } : {}),
    data: { label: label.slice(0, 500) || value.type, reason: knownType ? 'invalid_parameters' : 'unsupported_node',
      archive: { schema: 'hoodmagic-node-archive/1', originalType: value.type, originalId: value.id,
        nodeVersion: typeof value.version === 'string' || typeof value.version === 'number' ? value.version : 1,
        namespace, payload: { data: structuredClone(value.data), ...(value.importedSelection === undefined ? {} : { importedSelection: value.importedSelection as WorkflowArchiveJson }), ...(value.materialOrigin === undefined ? {} : { materialOrigin: value.materialOrigin as WorkflowArchiveJson }), ...(value.width === undefined ? {} : { width: value.width as WorkflowArchiveJson }), ...(value.height === undefined ? {} : { height: value.height as WorkflowArchiveJson }) },
        identityMap: {}, attachments: Array.isArray(value.archiveAttachments) ? value.archiveAttachments : attachments } },
  }
  return sanitizeWorkflowCompatibilityNode(node)
}

export function remapCompatibilityNode(node: WorkflowCompatibilityNode, mappings: Readonly<Record<string, Readonly<Record<string, string>>>>): WorkflowCompatibilityNode {
  const previous = node.data.archive.identityMap
  const identityMap = { ...previous, ...Object.fromEntries(Object.entries(mappings).map(([kind, map]) => [kind, {
    ...map, ...Object.fromEntries(Object.entries(previous[kind] ?? {}).map(([original, current]) => [original, map[current] ?? current])),
  }])) }
  return { ...node, data: { ...node.data, archive: { ...node.data.archive, identityMap,
    attachments: node.data.archive.attachments.map(item => ({ ...item, id: mappings[item.kind === 'material' ? 'materials' : item.kind === 'snapshot' ? 'snapshots' : 'inputs']?.[item.id] ?? item.id })) } } }
}
