import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { StoryboardDocument } from '../../../shared/workbench/storyboardContracts'

/** Runs under the existing Main workflow migration lock, once per active binding.
 * Archived local drafts and accepted snapshots remain byte-for-byte unchanged. */
export async function migrateCanvasStoryboardBindings(
  workflow: WorkflowDocument,
  getBook: (bookId: string) => Promise<StoryboardDocument>,
  modelAvailable: (modelConfigId: string) => boolean,
): Promise<WorkflowDocument> {
  const books = new Map<string, Promise<StoryboardDocument | undefined>>()
  const nodes = await Promise.all(
    workflow.nodes.map(async (node) => {
      if (
        node.type !== 'video_generation' ||
        node.data.storyboardInput?.retainedSnapshotId ||
        node.data.storyboardInput?.bindingPolicyVersion === 1
      )
        return node
      const edge = workflow.edges.find(
        (edge) => edge.targetNodeId === node.id && edge.binding?.mode === 'storyboard_row',
      )
      if (edge?.binding?.mode !== 'storyboard_row') return node
      const binding = edge.binding,
        input = node.data.storyboardInput
      let model = node.data.modelConfigId
      if (!model) {
        let legacyModel: unknown
        const configuration = input?.overrides.configuration
        if (input?.overrides.disabledParameters?.includes('modelConfigId')) legacyModel = undefined
        else if (configuration && Object.hasOwn(configuration, 'modelConfigId'))
          legacyModel = configuration.modelConfigId
        else {
          // Cache the in-flight read too: a book may already feed many targets.
          if (!books.has(binding.bookId)) books.set(binding.bookId, getBook(binding.bookId).catch(() => undefined))
          const document = await books.get(binding.bookId)
          legacyModel = document?.book.defaults.configuration.modelConfigId
          for (const column of document?.columns ?? []) {
            if (
              column.deletedAt ||
              column.binding.kind !== 'parameter' ||
              column.binding.parameterKey !== 'modelConfigId'
            )
              continue
            const value = document?.cells.find(
              (cell) => cell.rowId === binding.rowId && cell.columnId === column.columnId,
            )?.value
            if (value?.kind === 'scalar') legacyModel = value.value
            else if (value?.kind === 'inherited' && value.value.mode === 'value') legacyModel = value.value.value
            else if (value?.kind === 'inherited' && value.value.mode === 'disabled') legacyModel = undefined
          }
        }
        if (typeof legacyModel === 'string' && modelAvailable(legacyModel)) model = legacyModel
      }
      const { storyboardInput: _input, ...local } = node.data
      return {
        ...node,
        data: {
          ...node.data,
          ...(model ? { modelConfigId: model } : {}),
          generationMode: 'reference' as const,
          storyboardInput: {
            ...input,
            overrides: input?.overrides ?? {},
            bindingPolicyVersion: 1 as const,
            localDraft: input?.localDraft ?? structuredClone(local),
            source: { bookId: binding.bookId, rowId: binding.rowId },
          },
        },
      }
    }),
  )
  return nodes.every((node, index) => node === workflow.nodes[index]) ? workflow : { ...workflow, nodes }
}
