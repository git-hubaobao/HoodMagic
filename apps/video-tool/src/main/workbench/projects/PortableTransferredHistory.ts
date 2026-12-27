import { portablePortraitReferences } from './PortablePortraitReferences'
import { immutableJsonSnapshot, type JsonObject, type JsonValue } from '@hoodmagic/generation-core'
import {
  parseVideoOperationParameters,
  type VideoAnnotationDocumentRef,
  type VideoAnnotationPrompt,
  type WorkflowAudioParameterState,
} from '@hoodmagic/video-core'
import type { ImportedResultSnapshot } from '../../../shared/workbench/importedResults'
import {
  libraryIdentity,
  libraryRecord,
  libraryRevision,
  WorkbenchInputError,
} from '../../../shared/workbench/libraryValidation'
import type { PortableProjectBundle, PortableTransferredHistory } from '../../../shared/workbench/portableProject'
import { parseVideoInputReference } from '../../features/generation/video/VideoGenerationInputReferences'
import { portableAudioParameters } from './PortableAudioParameters'

function fail(): never {
  throw new WorkbenchInputError(
    'invalid_transferred_history',
    'The transferred result history or its portable input closure is invalid.',
  )
}
const runtimeKeys = new Set([
  'providerId',
  'providerProfileId',
  'providerConnectionId',
  'credentialId',
  'credentialRef',
  'detectionId',
  'faceId',
  'providerTaskId',
  'remoteTaskId',
  'providerFileId',
  'providerVoiceId',
  'voiceResourceId',
  'resourceAccountFingerprint',
  'credentialFingerprint',
  'apiKey',
  'accessToken',
  'authorization',
  'modelId',
  'modelConfigId',
  'runId',
  'artifactId',
  'workflowId',
  'nodeId',
  'sourceNodeId',
  'owner',
  'providerBinding',
  'resolvedUrl',
  'url',
  'filePath',
  'localFilePath',
])
export const portableHistorySnapshot = (value: JsonObject): JsonObject => {
  const visit = (item: JsonValue): JsonValue => {
    if (Array.isArray(item)) return item.map(visit)
    if (!libraryRecord(item)) return item
    if (typeof item.schemaId === 'string' && libraryRecord(item.values))
      item = portableAudioParameters({ parameterState: item as unknown as WorkflowAudioParameterState })
        .parameterState! as unknown as JsonObject
    return Object.fromEntries(
      Object.entries(item)
        .filter(([key]) => !runtimeKeys.has(key))
        .map(([key, child]) => [key, visit(child as JsonValue)]),
    )
  }
  return immutableJsonSnapshot(portablePortraitReferences(visit(value)))
}

export function parsePortableTransferredHistories(value: unknown): readonly PortableTransferredHistory[] {
  if (!Array.isArray(value) || value.length > 1000) return fail()
  const seen = new Set<string>()
  return value.map((raw): PortableTransferredHistory => {
    if (
      !libraryRecord(raw) ||
      Object.keys(raw).some((key) => !['nodeId', 'selection', 'versions', 'archivedAttempts'].includes(key)) ||
      !Array.isArray(raw.versions) ||
      raw.versions.length > 10_000
    )
      return fail()
    const nodeId = libraryIdentity(raw.nodeId)
    if (seen.has(nodeId)) return fail()
    seen.add(nodeId)
    const sequences = new Set<number>(),
      snapshots = new Set<string>()
    if (
      raw.archivedAttempts !== undefined &&
      (!Array.isArray(raw.archivedAttempts) || raw.archivedAttempts.length > 10_000)
    )
      return fail()
    const archivedAttempts = (raw.archivedAttempts ?? [])
      .map((attempt): NonNullable<PortableTransferredHistory['archivedAttempts']>[number] => {
        if (
          !libraryRecord(attempt) ||
          Object.keys(attempt).sort().join(',') !==
            'acceptedAt,attemptId,configurationSnapshot,inputSnapshot,originalStatus,submissionSequence,updatedAt' ||
          ![
            'accepted',
            'preparing',
            'prepared',
            'submitting',
            'submission_unknown',
            'queued',
            'running',
            'finalizing',
            'failed',
            'cancelled',
            'interrupted',
          ].includes(String(attempt.originalStatus)) ||
          typeof attempt.acceptedAt !== 'string' ||
          !Number.isFinite(Date.parse(attempt.acceptedAt)) ||
          typeof attempt.updatedAt !== 'string' ||
          !Number.isFinite(Date.parse(attempt.updatedAt)) ||
          Date.parse(attempt.updatedAt) < Date.parse(attempt.acceptedAt)
        )
          return fail()
        const attemptId = libraryIdentity(attempt.attemptId),
          submissionSequence = libraryRevision(attempt.submissionSequence)
        if (sequences.has(submissionSequence) || snapshots.has(attemptId)) return fail()
        sequences.add(submissionSequence)
        snapshots.add(attemptId)
        const inputSnapshot = immutableJsonSnapshot(attempt.inputSnapshot),
          configurationSnapshot = immutableJsonSnapshot(attempt.configurationSnapshot)
        if (
          JSON.stringify(portableHistorySnapshot(inputSnapshot)) !== JSON.stringify(inputSnapshot) ||
          JSON.stringify(portableHistorySnapshot(configurationSnapshot)) !== JSON.stringify(configurationSnapshot)
        )
          return fail()
        return {
          attemptId,
          submissionSequence,
          originalStatus: attempt.originalStatus as NonNullable<
            PortableTransferredHistory['archivedAttempts']
          >[number]['originalStatus'],
          acceptedAt: attempt.acceptedAt,
          updatedAt: attempt.updatedAt,
          inputSnapshot,
          configurationSnapshot,
        }
      })
      .sort((a, b) => a.submissionSequence - b.submissionSequence)
    if (!raw.versions.length && !archivedAttempts.length) return fail()
    const versions = raw.versions
      .map((value) => {
        if (
          !libraryRecord(value) ||
          Object.keys(value).filter(key => key !== 'associatedOutputs').sort().join(',') !==
            'configurationSnapshot,inputSnapshot,originalPurpose,outputMetadata,snapshotId,submissionSequence' ||
          !['generation', 'result_transfer'].includes(String(value.originalPurpose)) ||
          !libraryRecord(value.outputMetadata)
        )
          return fail()
        const snapshotId = libraryIdentity(value.snapshotId),
          submissionSequence = libraryRevision(value.submissionSequence)
        if (sequences.has(submissionSequence) || snapshots.has(snapshotId)) return fail()
        sequences.add(submissionSequence)
        snapshots.add(snapshotId)
        const inputSnapshot = immutableJsonSnapshot(value.inputSnapshot),
          configurationSnapshot = immutableJsonSnapshot(value.configurationSnapshot)
        if (
          JSON.stringify(portableHistorySnapshot(inputSnapshot)) !== JSON.stringify(inputSnapshot) ||
          JSON.stringify(portableHistorySnapshot(configurationSnapshot)) !== JSON.stringify(configurationSnapshot)
        )
          return fail()
        const associatedOutputs: NonNullable<PortableTransferredHistory['versions'][number]['associatedOutputs']> = value.associatedOutputs === undefined ? [] : (() => {
          if (!Array.isArray(value.associatedOutputs) || value.associatedOutputs.length > 2000) return fail()
          const seen = new Set<string>()
          return value.associatedOutputs.map(item => {
            if (!libraryRecord(item) || Object.keys(item).sort().join(',') !== 'outputId,parentOutputId,role,snapshotId' || item.role !== 'soundtrack_video') return fail()
            const result = { parentOutputId: libraryIdentity(item.parentOutputId), snapshotId: libraryIdentity(item.snapshotId), outputId: libraryIdentity(item.outputId), role: 'soundtrack_video' as const }
            const identity = result.snapshotId + ':' + result.outputId
            if (seen.has(identity)) return fail()
            seen.add(identity)
            return result
          })
        })()
        const outputMetadata = Object.fromEntries(
          Object.entries(value.outputMetadata).map(([id, metadata]) => [
            libraryIdentity(id),
            immutableJsonSnapshot(metadata),
          ]),
        )
        return {
          snapshotId,
          submissionSequence,
          originalPurpose: value.originalPurpose as 'generation' | 'result_transfer',
          inputSnapshot,
          configurationSnapshot,
          outputMetadata,
          ...(associatedOutputs.length ? { associatedOutputs } : {}),
        }
      })
      .sort((left, right) => left.submissionSequence - right.submissionSequence)
    let selection: PortableTransferredHistory['selection']
    if (raw.selection !== undefined) {
      if (
        !libraryRecord(raw.selection) ||
        Object.keys(raw.selection).sort().join(',') !== 'outputId,policy,snapshotId' ||
        !['auto_latest_success', 'pinned'].includes(String(raw.selection.policy))
      )
        return fail()
      selection = {
        snapshotId: libraryIdentity(raw.selection.snapshotId),
        outputId: libraryIdentity(raw.selection.outputId),
        policy: raw.selection.policy as 'auto_latest_success' | 'pinned',
      }
    }
    return {
      nodeId,
      versions,
      ...(archivedAttempts.length ? { archivedAttempts } : {}),
      ...(selection ? { selection } : {}),
    }
  })
}

// Canonical video inputs are flat; a generic workbench attachment has no
// Canvas shot identity. Do not let a changed discriminator mask that identity.
export function storyboardHistoryReference(value: Record<string, unknown>) {
  if (value.kind !== 'workbench_content' && value.origin !== 'storyboard') return undefined
  if (value.kind === 'storyboard_cell_content' && !('snapshotId' in value) && !('ownerNodeId' in value)) return undefined
  if (value.origin !== 'storyboard' && !['snapshotId', 'bookId', 'rowId', 'ownerNodeId'].some(key => Object.hasOwn(value, key))) return undefined
  const ref = parseVideoInputReference(value)
  if (ref?.kind !== 'workbench_content' || !ref.contentId.startsWith(`${ref.contentHash}.`)) return fail()
  return ref
}

/** Content IDs/hash descriptors remain byte identities; mutable asset IDs are remapped. */
export function rewritePortableHistorySnapshot(
  value: JsonObject,
  bundle: PortableProjectBundle,
  mapAsset: (id: string) => string,
  mapAnnotation?: (
    reference: VideoAnnotationDocumentRef,
    prompt?: VideoAnnotationPrompt,
  ) => {
    annotationDocument: VideoAnnotationDocumentRef
    annotationPrompt?: VideoAnnotationPrompt
  },
  storyboard?: {
    nodeId: string | undefined
    map?: (reference: { ownerNodeId: string; snapshotId: string; rowId: string; bookId: string }) => Record<string, string>
  },
): JsonObject {
  const contents = [
    ...bundle.materials.map((item) => item.content),
    ...bundle.inputs.map((item) => item.content),
    ...bundle.results.flatMap((result) => result.outputs.map((output) => output.content)),
  ]
  let count = 0
  const visit = (value: JsonValue, depth = 0): JsonValue => {
    if (++count > 100_000 || depth > 64) return fail()
    if (Array.isArray(value)) return value.map((item) => visit(item, depth + 1))
    if (!libraryRecord(value)) return value
    const result: Record<string, JsonValue> = {}
    for (const [key, item] of Object.entries(value)) {
      if (key === 'assetId') {
        if (typeof item !== 'string') return fail()
        result[key] = mapAsset(item)
      } else result[key] = visit(item as JsonValue, depth + 1)
    }
    const ref = storyboardHistoryReference(value)
    if (ref) {
      const { ownerNodeId, snapshotId, rowId, bookId, contentId } = ref
      const shot = bundle.storyboards?.books.find(b => b.document.book.bookId === bookId)?.snapshots.find(s => s.snapshotId === snapshotId)
      const owner = shot?.snapshot.canvasOwner
      if ((storyboard && storyboard.nodeId !== ownerNodeId) || !shot || shot.bookId !== bookId || shot.rowId !== rowId ||
          shot.compilerVersion === 'storyboard-cell/1' || !shot.contentIds.includes(contentId) || !libraryRecord(owner) ||
          owner.nodeId !== ownerNodeId || typeof owner.workflowId !== 'string' || !owner.workflowId) return fail()
      if (storyboard?.map) Object.assign(result, storyboard.map({ ownerNodeId, snapshotId, rowId, bookId }))
    }
    if (mapAnnotation && value.annotationDocument !== undefined) {
      const parsed = parseVideoOperationParameters({
        annotationDocument: value.annotationDocument,
        annotationPrompt: value.annotationPrompt,
      })
      if (!parsed?.annotationDocument) return fail()
      Object.assign(result, mapAnnotation(parsed.annotationDocument, parsed.annotationPrompt))
    }
    if (
      typeof value.contentId === 'string' &&
      !contents.some(
        (content) =>
          content.kind === 'managed' &&
          content.contentId === value.contentId &&
          (value.contentIdentity === undefined || value.contentIdentity === `sha256:${content.sha256}`),
      )
    )
      return fail()
    if (value.kind === 'managed_input' || value.kind === 'image_input') {
      if (
        !bundle.inputs.some(
          (input) =>
            input.kind === 'image' &&
            input.inputId === value.inputId &&
            input.content.kind === 'managed' &&
            input.content.sha256 === value.contentHash,
        )
      )
        return fail()
    }
    if ((value.kind === 'video' || value.kind === 'audio' || value.kind === 'document') && typeof value.inputId === 'string' && typeof value.contentHash === 'string') {
      const input = bundle.inputs.find((input) => input.kind === value.kind && input.inputId === value.inputId)
      if (!input || input.descriptor.contentHash !== value.contentHash ||
        (input.content.kind === 'managed' && input.content.sha256 !== value.contentHash)) return fail()
    }
    return result
  }
  return immutableJsonSnapshot(portablePortraitReferences(visit(value)))
}

export function validatePortableTransferredHistories(bundle: PortableProjectBundle): void {
  for (const history of parsePortableTransferredHistories(bundle.transferredHistories ?? [])) {
    const owner = bundle.canvas.nodes.find((node) => node.id === history.nodeId)
    const node = owner && 'materialOrigin' in owner && owner.materialOrigin ? owner.materialOrigin.node : owner
    if (!node || !['text_generation', 'image_generation', 'audio_generation', 'video_generation'].includes(node.type))
      fail()
    const checkAsset = (id: string) => bundle.materials.some(material => material.id === id) ? id : fail()
    const storyboard = { nodeId: node.type === 'video_generation' ? node.id : undefined }
    for (const item of [...history.versions, ...(history.archivedAttempts ?? [])]) {
      rewritePortableHistorySnapshot(item.inputSnapshot, bundle, checkAsset, undefined, storyboard)
      rewritePortableHistorySnapshot(item.configurationSnapshot, bundle, checkAsset, undefined, storyboard)
    }
    for (const version of history.versions) {
      const result: ImportedResultSnapshot | undefined = bundle.results.find(
        (result) => result.id === version.snapshotId && result.sourceNodeId === node.id,
      )
      if (
        !result ||
        `${result.mediaKind}_generation` !== node.type ||
        Object.keys(version.outputMetadata).some((id) => !result.outputs.some((output) => output.id === id))
      )
        fail()
      for (const associated of version.associatedOutputs ?? []) {
        const snapshot = bundle.results.find(candidate => candidate.id === associated.snapshotId)
        const output = snapshot?.outputs.find(candidate => candidate.id === associated.outputId)
        if (result.mediaKind !== 'audio' || !result.outputs.some(parent => parent.id === associated.parentOutputId && parent.mediaKind === 'audio') ||
          !snapshot || snapshot.sourceNodeId !== node.id || snapshot.mediaKind !== 'video' || output?.mediaKind !== 'video' ||
          associated.role !== 'soundtrack_video' || (version.associatedOutputs ?? []).filter(item => item.parentOutputId === associated.parentOutputId).length > 4) fail()
      }
    }
    const selected = history.selection
    if (
      selected &&
      !history.versions.some(
        (version) =>
          version.snapshotId === selected.snapshotId &&
          bundle.results.some(
            (result) =>
              result.id === selected.snapshotId && result.outputs.some((output) => output.id === selected.outputId),
          ),
      )
    )
      fail()
  }
}

/** Single serialization contract shared by project files and immutable template checksums. */
export function portableResultsDocument(bundle: PortableProjectBundle) {
  const extended = bundle.transferredHistories?.some(
    (history) =>
      history.archivedAttempts?.length ||
      history.versions[0]?.originalPurpose === 'generation' ||
      bundle.canvas.nodes.some((node) => node.id === history.nodeId && node.type === 'text_generation'),
  )
  return {
    version: bundle.transferredHistories?.some(history => history.versions.some(version => version.associatedOutputs?.length)) ? 3 : extended ? 2 : 1,
    snapshots: bundle.results,
    ...(bundle.transferredHistories?.length ? { transferredHistories: bundle.transferredHistories } : {}),
  }
}
