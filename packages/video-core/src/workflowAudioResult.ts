import type { WorkflowAudioResultNode, WorkflowPosition } from './shared/types/workflow'

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const exactKeys = (value: Record<string, unknown>, expected: readonly string[]): boolean => {
  const keys = Object.keys(value)
  return keys.length === expected.length && expected.every((key) => Object.hasOwn(value, key))
}

const boundedIdentity = (value: unknown, maximum: number): value is string =>
  typeof value === 'string' && Boolean(value.trim()) && value.length <= maximum

export const sanitizeWorkflowAudioResultNode = (
  input: Readonly<{
    id: string
    position: WorkflowPosition
    groupId?: string
    data: Record<string, unknown>
  }>,
): WorkflowAudioResultNode | undefined => {
  const { data } = input
  if (
    !exactKeys(data, ['name', 'binding']) ||
    !boundedIdentity(data.name, 500) ||
    !record(data.binding) ||
    !exactKeys(data.binding, ['mode', 'sourceNodeId', 'runId', 'artifactId']) ||
    data.binding.mode !== 'pinned' ||
    !boundedIdentity(data.binding.sourceNodeId, 256) ||
    !boundedIdentity(data.binding.runId, 256) ||
    !boundedIdentity(data.binding.artifactId, 256)
  ) {
    return undefined
  }
  return {
    id: input.id,
    type: 'audio_result',
    position: input.position,
    ...(input.groupId === undefined ? {} : { groupId: input.groupId }),
    data: {
      name: data.name,
      binding: {
        mode: 'pinned',
        sourceNodeId: data.binding.sourceNodeId,
        runId: data.binding.runId,
        artifactId: data.binding.artifactId,
      },
    },
  }
}
