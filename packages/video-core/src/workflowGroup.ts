import type { WorkflowDocument, WorkflowGroup, WorkflowGroupColor } from './shared/types/workflow'
import { hasExactKeys, isNonBlankString, isRecord } from './workflowSanitizerPrimitives'

export type { WorkflowGroup, WorkflowGroupColor } from './shared/types/workflow'

export const WORKFLOW_GROUP_NAME_MAX_LENGTH = 60
export const WORKFLOW_GROUP_COLORS = [
  'neutral',
  'green',
  'blue',
  'purple',
  'amber',
  'rose',
] as const satisfies readonly WorkflowGroupColor[]
export const isWorkflowGroupColor = (value: unknown): value is WorkflowGroupColor =>
  typeof value === 'string' && (WORKFLOW_GROUP_COLORS as readonly string[]).includes(value)

export type WorkflowGroupLanguage = 'zh' | 'en'

const workflowGroupDefaultName = (ordinal: number, language: WorkflowGroupLanguage): string =>
  language === 'en' ? `Group ${ordinal}` : `编组 ${ordinal}`

const hasControlCharacter = (value: string): boolean => /[\p{Cc}\p{Cs}]/u.test(value)

export const sanitizeWorkflowGroupName = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined
  }
  const name = value.trim()
  return name.length > 0 && name.length <= WORKFLOW_GROUP_NAME_MAX_LENGTH && !hasControlCharacter(name)
    ? name
    : undefined
}

export const sanitizeWorkflowGroup = (value: unknown): WorkflowGroup | undefined => {
  if (!isRecord(value) || !hasExactKeys(value, ['id', 'name'], ['color']) || !isNonBlankString(value.id, 256)) {
    return undefined
  }
  const name = sanitizeWorkflowGroupName(value.name)
  if ('color' in value && !isWorkflowGroupColor(value.color)) return undefined
  return name ? { id: value.id, name, ...(isWorkflowGroupColor(value.color) ? { color: value.color } : {}) } : undefined
}

const groupIdsInDocumentOrder = (workflow: Pick<WorkflowDocument, 'nodes'>): readonly string[] => {
  const groupIds: string[] = []
  const seen = new Set<string>()
  for (const node of workflow.nodes) {
    if (node.groupId && !seen.has(node.groupId)) {
      seen.add(node.groupId)
      groupIds.push(node.groupId)
    }
  }
  return groupIds
}

const namesByGroupId = (workflow: Pick<WorkflowDocument, 'groups'>): ReadonlyMap<string, WorkflowGroup> => {
  const names = new Map<string, WorkflowGroup>()
  for (const candidate of workflow.groups ?? []) {
    const group = sanitizeWorkflowGroup(candidate)
    if (group && !names.has(group.id)) {
      names.set(group.id, group)
    }
  }
  return names
}

/**
 * Produces a display projection for both canonical and historical V1 documents.
 * It intentionally never adds `groups` to a legacy document.
 */
export const resolveWorkflowGroups = (
  workflow: Pick<WorkflowDocument, 'nodes' | 'groups'>,
  language: WorkflowGroupLanguage = 'zh',
): readonly WorkflowGroup[] => {
  const names = namesByGroupId(workflow)
  return groupIdsInDocumentOrder(workflow).map(
    (id, index) =>
      names.get(id) ?? {
        id,
        name: workflowGroupDefaultName(index + 1, language),
      },
  )
}

const membershipCounts = (workflow: Pick<WorkflowDocument, 'nodes'>): ReadonlyMap<string, number> => {
  const counts = new Map<string, number>()
  for (const node of workflow.nodes) {
    if (node.groupId) {
      counts.set(node.groupId, (counts.get(node.groupId) ?? 0) + 1)
    }
  }
  return counts
}

/**
 * Materializes the canonical write representation. Call this only from a group
 * mutation: readers must retain historical documents without a `groups` field.
 */
export const normalizeWorkflowGroups = (
  workflow: WorkflowDocument,
  language: WorkflowGroupLanguage = 'zh',
): WorkflowDocument => {
  const counts = membershipCounts(workflow)
  const retainedIds = new Set([...counts.entries()].filter(([, count]) => count >= 2).map(([groupId]) => groupId))
  const resolved = new Map(resolveWorkflowGroups(workflow, language).map((group) => [group.id, group]))
  const nodes = workflow.nodes.map((node) => {
    if (!node.groupId || retainedIds.has(node.groupId)) {
      return node
    }
    const { groupId: _groupId, ...ungrouped } = node
    return ungrouped
  })
  const groups = groupIdsInDocumentOrder({ nodes }).flatMap((id) => {
    const group = resolved.get(id)
    return group ? [group] : []
  })

  return { ...workflow, nodes, groups }
}

const groupDefaultOrdinal = (name: string, language: WorkflowGroupLanguage): number | undefined => {
  const prefix = language === 'en' ? 'Group' : '编组'
  const match = new RegExp(`^${prefix} (\\d+)$`, 'u').exec(name)
  if (!match) {
    return undefined
  }
  const ordinal = Number(match[1])
  return Number.isSafeInteger(ordinal) && ordinal > 0 ? ordinal : undefined
}

export const nextWorkflowGroupName = (
  workflow: Pick<WorkflowDocument, 'nodes' | 'groups'>,
  language: WorkflowGroupLanguage = 'zh',
): string => {
  const largestOrdinal = resolveWorkflowGroups(workflow, language).reduce((largest, group) => {
    return Math.max(largest, groupDefaultOrdinal(group.name, language) ?? 0)
  }, 0)
  return workflowGroupDefaultName(largestOrdinal + 1, language)
}

const truncateGroupName = (value: string, maximumLength: number): string => {
  let result = ''
  for (const character of value) {
    if (result.length + character.length > maximumLength) {
      break
    }
    result += character
  }
  return result
}

export const copiedWorkflowGroupName = (
  workflow: Pick<WorkflowDocument, 'nodes' | 'groups'>,
  sourceName: string,
  language: WorkflowGroupLanguage = 'zh',
): string => {
  const source = sanitizeWorkflowGroupName(sourceName) ?? nextWorkflowGroupName(workflow, language)
  const usedNames = new Set(resolveWorkflowGroups(workflow, language).map((group) => group.name))
  for (let copyNumber = 1; ; copyNumber += 1) {
    const suffix = copyNumber === 1 ? ' 副本' : ` 副本 ${copyNumber}`
    const base = truncateGroupName(source, WORKFLOW_GROUP_NAME_MAX_LENGTH - suffix.length)
    const candidate = `${base}${suffix}`
    if (!usedNames.has(candidate)) {
      return candidate
    }
  }
}
