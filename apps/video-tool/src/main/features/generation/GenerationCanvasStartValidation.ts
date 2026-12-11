import type { MediaKind, StartGenerationCommand } from '@hoodmagic/generation-core'
import { sanitizeGenerationInputSnapshot, type WorkflowDocument } from '@hoodmagic/video-core'

import { commandMatchesGraphSnapshot } from './GenerationGraphCommandSnapshot'
import { freezeAudioCreation, parseFrozenAudioCreation } from './audio/AudioCreationContent'
import { isActiveAudioModel } from './audio/AudioProviderAdapter'
import {
  compileCanvasAudioFrozenMentions,
  sourceCanvasAudioMentionPrompt,
} from '../../workflows/CanvasAudioFrozenMentionCompiler'

export const nodeTypeForMediaKind = {
  audio: 'audio_generation',
  image: 'image_generation',
  text: 'text_generation',
  video: 'video_generation',
} as const satisfies Readonly<Record<MediaKind, WorkflowDocument['nodes'][number]['type']>>

/** Validates the immutable Main-authored snapshot without invoking the legacy graph compiler. */
export const assertCanvasStartCommand = (command: StartGenerationCommand, workflow: WorkflowDocument): void => {
  if (workflow.revision !== command.expectedNodeRevision) {
    throw Object.assign(
      new Error(`Workflow revision is stale: expected ${command.expectedNodeRevision}, current ${workflow.revision}.`),
      { code: 'revision_conflict' },
    )
  }
  const node = workflow.nodes.find((candidate) => candidate.id === command.nodeId)
  if (node?.type !== nodeTypeForMediaKind[command.mediaKind]) {
    throw Object.assign(new Error(`${command.mediaKind} generation node not found: ${command.nodeId}`), {
      code: 'invalid_graph',
    })
  }
  const snapshot = sanitizeGenerationInputSnapshot(command.graphSnapshot)
  if (!snapshot || !commandMatchesGraphSnapshot(command, snapshot)) {
    throw Object.assign(new Error('Canvas command does not match its immutable Main graph snapshot.'), {
      code: 'snapshot_mismatch',
    })
  }
  if (node.type === 'audio_generation' && command.inputSnapshot.version === 3) {
    const adapterId = command.inputSnapshot.adapterId
    const model = command.inputSnapshot.upstreamModel
    if (!isActiveAudioModel(adapterId, model))
      throw Object.assign(new Error('Audio model identity changed.'), { code: 'snapshot_mismatch' })
    try {
      if (snapshot.prompt.mentions?.length) {
        const configuration = command.configurationSnapshot
        const capabilities = configuration.capabilities
        if (!capabilities || typeof capabilities !== 'object' || Array.isArray(capabilities))
          throw new TypeError('Audio capabilities are unavailable.')
        const values = capabilities as Record<string, unknown>
        const runtimeCapabilities = Object.fromEntries([
          'operation', 'maxInputChars', 'maxOutputDurationSeconds',
          'maxImageReferences', 'maxAudioReferences', 'allowsMixedReferences',
        ].map((key) => [key, values[key]]))
        const expectedPrompt = compileCanvasAudioFrozenMentions({
          sourcePrompt: sourceCanvasAudioMentionPrompt(workflow, snapshot),
          snapshot,
          capability: {
            providerId: snapshot.model.providerId,
            modelId: snapshot.model.modelId,
            ...(snapshot.model.modelConfigId ? { modelConfigId: snapshot.model.modelConfigId } : {}),
            outputMediaKind: 'audio',
            acceptedInputMediaKinds: ['audio'],
            promptMaterialMentionDialect: 'ordered_audio_mentions',
            executionConfiguration: {
              modelConfigId: configuration.modelConfigId,
              providerConnectionId: configuration.providerConnectionId,
              adapterId,
              contractVersion: configuration.contractVersion,
              upstreamModel: model,
              capabilities: runtimeCapabilities,
            },
          },
        })
        if (expectedPrompt !== snapshot.prompt.text) throw new TypeError('Audio material prompt changed.')
      }
      const expected = freezeAudioCreation(node.data, adapterId as import('./audio/AudioProviderAdapter').AudioAdapterId,
        snapshot.prompt.text, model as string)
      const actual = parseFrozenAudioCreation(command.inputSnapshot.creation,
        adapterId as import('./audio/AudioProviderAdapter').AudioAdapterId, snapshot.prompt.text, model as string)
      if (JSON.stringify(expected) !== JSON.stringify(actual))
        throw new TypeError('Audio creation content changed.')
    } catch {
      throw Object.assign(new Error('Audio creation snapshot differs from the current node.'), {
        code: 'snapshot_mismatch',
      })
    }
  }
}
