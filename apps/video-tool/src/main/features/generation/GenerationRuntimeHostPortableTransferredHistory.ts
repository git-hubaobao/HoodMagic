import { createHash } from 'node:crypto'
import {
  canonicalJson,
  assertArtifactInvariant,
  type GenerationAssociatedArtifact,
  createGenerationArtifact,
  createGenerationRunEvent,
  createGenerationSelection,
  type GenerationArtifact,
  type GenerationRun,
  type GenerationSelection,
  immutableGenerationTransferSource,
  immutableJsonSnapshot,
  parseGenerationOwner,
  selectionCandidateFrom,
} from '@hoodmagic/generation-core'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { ImportedResultSnapshot } from '../../../shared/workbench/importedResults'
import { managedContentPreviewUrl } from '../../../shared/workbench/managedContentLocator'
import type { PortableTransferredHistory } from '../../../shared/workbench/portableProject'
import type { CanvasAssetAdoptionDependencies } from './GenerationRuntimeHostAssetAdoption'

export type RegisterPortableTransferredHistoryInput = Readonly<{
  commandId: string
  /** Main's privately prepared, validated import document, not a Renderer graph. */
  workflow: WorkflowDocument
  /** Visible native task, distinct from a legacy workflow's projectId. */
  workspaceItemId?: string
  histories: readonly PortableTransferredHistory[]
  results: readonly ImportedResultSnapshot[]
}>

/** Restores validated portable histories, atomically and idempotently.
 * Imported versions remain non-executing result transfers. No execution state, provider
 * binding, legacy source, Chat owner or source run/artifact identity is adopted.
 */
export async function registerPortableTransferredHistory(
  request: RegisterPortableTransferredHistoryInput,
  dependencies: CanvasAssetAdoptionDependencies,
): Promise<readonly GenerationRun[]> {
  dependencies.assertAccepting()
  const input = immutableJsonSnapshot(request) as unknown as RegisterPortableTransferredHistoryInput
  const workspaceItemId = input.workspaceItemId ?? input.workflow.projectId
  parseGenerationOwner({ kind: 'canvas', workspaceItemId, workflowId: input.workflow.id, nodeId: input.histories[0]?.nodeId ?? 'invalid' })
  if (!input.commandId.trim() || !input.histories.length)
    throw new Error('Portable transfer history identity is invalid.')
  const fingerprint = `portable-transfer:${createHash('sha256')
    .update(
      canonicalJson(
        immutableJsonSnapshot({
          workflowId: input.workflow.id,
          workspaceItemId,
          histories: input.histories,
          results: input.results,
        }),
      ),
    )
    .digest('hex')}`
  const domain = { clock: dependencies.clock, ids: dependencies.ids }
  const runs = await dependencies.store.transact(input.workflow.id, async (uow) => {
    dependencies.assertAccepting()
    const claim = await uow.getCommandClaim(input.commandId)
    if (claim) {
      if (claim.fingerprint !== fingerprint) throw new Error('Portable transfer history command conflicts.')
      const restored: GenerationRun[] = []
      for (const history of input.histories) {
        let cursor: import('@hoodmagic/generation-core').NodeRunCursor | undefined
        do {
          const page = await uow.listNodeRuns(input.workflow.id, history.nodeId, cursor)
          restored.push(...page.items.filter((run) => run.commandFingerprint === fingerprint))
          cursor = page.nextCursor
        } while (cursor)
      }
      if (restored.length !== input.histories.reduce((sum, history) => sum + history.versions.length + (history.archivedAttempts?.length ?? 0), 0))
        throw new Error('Portable transfer history registration is damaged.')
      for (const history of input.histories) {
        if (!(await uow.getSelection(input.workflow.id, history.nodeId)))
          throw new Error('Portable transfer history registration is damaged.')
        for (const attempt of history.archivedAttempts ?? []) {
          const run = restored.find(run => run.nodeId === history.nodeId && run.submissionSequence === attempt.submissionSequence)
          const status = attempt.originalStatus === 'failed' || attempt.originalStatus === 'cancelled' ? attempt.originalStatus : 'interrupted'
          if (!run || run.purpose !== 'result_transfer' || run.status !== status || run.providerBinding || run.artifactIds.length ||
            (await uow.getArtifacts(run.id)).length || run.transferSource?.sourceIdentity.attemptId !== attempt.attemptId ||
            run.transferSource?.sourceIdentity.originalStatus !== attempt.originalStatus ||
            canonicalJson(run.inputSnapshot) !== canonicalJson(attempt.inputSnapshot) || canonicalJson(run.configurationSnapshot) !== canonicalJson(attempt.configurationSnapshot))
            throw new Error('Portable transfer history registration is damaged.')
        }
        for (const version of history.versions) {
          const run = restored.find(
            (run) => run.nodeId === history.nodeId && run.submissionSequence === version.submissionSequence,
          )
          const source = input.results.find((result) => result.id === version.snapshotId)
          const artifacts = run ? await uow.getArtifacts(run.id) : []
          if (
            !run ||
            run.purpose !== 'result_transfer' ||
            run.status !== 'succeeded' ||
            !source ||
            artifacts.length !== source.outputs.length ||
            run.artifactIds.length !== artifacts.length ||
            source.outputs.some(
              (output) =>
                !artifacts.some(
                  (artifact) =>
                    run.artifactIds.includes(artifact.id) &&
                    artifact.metadata.portableOutputId === output.id &&
                    artifact.runId === run.id &&
                    artifact.workflowId === run.workflowId &&
                    artifact.nodeId === run.nodeId &&
                    artifact.origin === 'transferred_generation',
                ),
            )
          )
            throw new Error('Portable transfer history registration is damaged.')
        }
      }
      return restored
    }
    const accepted: GenerationRun[] = []
    const nodeIds = new Set<string>()
    for (const history of input.histories) {
      const owner = input.workflow.nodes.find((node) => node.id === history.nodeId)
      const node = owner && 'materialOrigin' in owner && owner.materialOrigin ? owner.materialOrigin.node : owner
      if (
        !node ||
        nodeIds.has(node.id) ||
        !['text_generation', 'image_generation', 'video_generation', 'audio_generation'].includes(node.type) ||
        (await uow.listNodeRuns(input.workflow.id, node.id)).items.length ||
        (await uow.getSelection(input.workflow.id, node.id))
      )
        throw new Error('Portable transfer requires an empty target node history.')
      nodeIds.add(node.id)
      const candidates: import('@hoodmagic/generation-core').GenerationSelectionCandidate[] = []
      const byOutput = new Map<string, { run: GenerationRun; artifact: GenerationArtifact }>()
      const sequences = new Set<number>()
      for (const attempt of history.archivedAttempts ?? []) {
        if (!Number.isSafeInteger(attempt.submissionSequence) || attempt.submissionSequence < 0 || sequences.has(attempt.submissionSequence))
          throw new Error('Portable archived attempt is invalid.')
        sequences.add(attempt.submissionSequence)
        const runId = dependencies.ids.nextId('run')
        const run: GenerationRun = {
          id: runId, workflowId: input.workflow.id, nodeId: node.id,
          mediaKind: node.type.replace('_generation', '') as GenerationRun['mediaKind'],
          purpose: 'result_transfer', owner: parseGenerationOwner({ kind: 'canvas', workspaceItemId, workflowId: input.workflow.id, nodeId: node.id }),
          commandId: accepted.length ? `${input.commandId}:${runId}` : input.commandId, commandFingerprint: fingerprint,
          status: attempt.originalStatus === 'failed' || attempt.originalStatus === 'cancelled' ? attempt.originalStatus : 'interrupted',
          ...(attempt.originalStatus === 'failed' ? { error: { code: 'portable_archived_failure', message: 'Imported historical failure; the original request is not resumed.', retryable: false } } : {}),
          revision: 0, submissionSequence: attempt.submissionSequence,
          inputSnapshot: immutableJsonSnapshot(attempt.inputSnapshot), configurationSnapshot: immutableJsonSnapshot(attempt.configurationSnapshot),
          transferSource: immutableGenerationTransferSource({ sourceCreatedAt: attempt.acceptedAt, sourceIdentity: { kind: 'portable_canvas_attempt', attemptId: attempt.attemptId, originalStatus: attempt.originalStatus } }),
          submittedBy: 'user', expectedNodeRevision: input.workflow.revision,
          acceptedAt: attempt.acceptedAt, updatedAt: attempt.updatedAt, completedAt: attempt.updatedAt, artifactIds: [],
        }
        await uow.insertRun(run)
        if (!accepted.length) {
          const claim = await uow.claimCommand({ commandId: input.commandId, fingerprint, runId: run.id, claimedAt: dependencies.clock.now() })
          if (claim.kind !== 'claim') throw new Error('Portable transfer history command conflicts.')
        }
        await uow.appendEvents([createGenerationRunEvent({ workflowId: run.workflowId, nodeId: run.nodeId, runId: run.id, type: `run.${run.status}` as 'run.failed' | 'run.cancelled' | 'run.interrupted', revision: 0, payload: { purpose: 'result_transfer', originalStatus: attempt.originalStatus } }, domain)])
        accepted.push(run)
      }
      const versions = [...history.versions].sort((a, b) => a.submissionSequence - b.submissionSequence)
      for (const version of versions) {
        const source = input.results.find((result) => result.id === version.snapshotId)
        if (
          !source ||
          source.sourceNodeId !== node.id ||
          source.workflowId !== input.workflow.id ||
          source.workspaceItemId !== workspaceItemId ||
          node.type !== `${source.mediaKind}_generation` ||
          !source.outputs.length ||
          !Number.isSafeInteger(version.submissionSequence) ||
          version.submissionSequence < 0 ||
          sequences.has(version.submissionSequence)
        )
          throw new Error('Portable transferred version is invalid.')
        sequences.add(version.submissionSequence)
        const at = source.createdAt
        const runId = dependencies.ids.nextId('run')
        const baseline: GenerationRun = {
          id: runId,
          workflowId: input.workflow.id,
          nodeId: node.id,
          mediaKind: source.mediaKind,
          purpose: 'result_transfer',
          owner: parseGenerationOwner({
            kind: 'canvas',
            workspaceItemId,
            workflowId: input.workflow.id,
            nodeId: node.id,
          }),
          commandId: accepted.length ? `${input.commandId}:${runId}` : input.commandId,
          commandFingerprint: fingerprint,
          status: 'succeeded',
          revision: 0,
          submissionSequence: version.submissionSequence,
          inputSnapshot: immutableJsonSnapshot(version.inputSnapshot),
          configurationSnapshot: immutableJsonSnapshot(version.configurationSnapshot),
          transferSource: immutableGenerationTransferSource({
            sourceCreatedAt: source.sourceSummary.createdAt ?? at,
            sourceIdentity: {
              kind: 'portable_canvas_import',
              snapshotId: source.id,
              originalPurpose: version.originalPurpose,
            },
          }),
          submittedBy: 'user',
          expectedNodeRevision: input.workflow.revision,
          acceptedAt: at,
          completedAt: at,
          updatedAt: at,
          artifactIds: [],
        }
        const artifacts = source.outputs.map((output) => {
          const content = output.content
          const parent = createGenerationArtifact(
            {
              run: baseline,
              role: output.role,
              outputIndex: output.index,
              isPrimary: output.id === (source.selectedOutputId ?? source.outputs[0]?.id),
              origin: 'transferred_generation',
              availability: content.kind === 'managed' ? 'available' : 'missing',
              locator:
                content.kind === 'managed'
                  ? { kind: 'controlled_local', url: managedContentPreviewUrl(content.contentId) }
                  : { kind: 'provider_asset', assetId: content.dependencyId },
              contentIdentity:
                content.kind === 'managed' ? `sha256:${content.sha256}` : `missing:${content.dependencyId}`,
              metadata: immutableJsonSnapshot({
                ...(version.outputMetadata[output.id] ?? {}),
                portableOutputId: output.id,
                ...(content.kind === 'managed'
                  ? {
                      contentId: content.contentId,
                      sha256: content.sha256,
                      mimeType: content.mimeType,
                      sizeBytes: content.sizeBytes,
                      ...(content.width ? { width: content.width } : {}),
                      ...(content.height ? { height: content.height } : {}),
                      ...(content.durationMs === undefined ? {} : { durationMs: content.durationMs }),
                    }
                  : { dependencyId: content.dependencyId }),
              }),
            },
            { ...domain, clock: { now: () => at } },
          )
          const associatedArtifacts = (version.associatedOutputs ?? []).filter(item => item.parentOutputId === output.id).map((item): GenerationAssociatedArtifact => {
            const snapshot = input.results.find(candidate => candidate.id === item.snapshotId && candidate.sourceNodeId === node.id && candidate.mediaKind === 'video')
            const associatedOutput = snapshot?.outputs.find(candidate => candidate.id === item.outputId && candidate.mediaKind === 'video')
            if (source.mediaKind !== 'audio' || !snapshot || !associatedOutput || item.role !== 'soundtrack_video') throw new Error('Portable associated output is invalid.')
            const original = associatedOutput.content
            const id = 'audio-video-' + createHash('sha256').update(parent.id + ':' + item.snapshotId + ':' + item.outputId).digest('hex').slice(0, 48)
            return {
              version: 1, id, parentArtifactId: parent.id, runId, workflowId: input.workflow.id, nodeId: node.id,
              mediaKind: 'video', role: 'soundtrack_video', availability: original.kind === 'managed' ? 'available' : 'missing',
              locator: { kind: 'controlled_local', url: original.kind === 'managed' ? managedContentPreviewUrl(original.contentId) : 'hoodmagic-media://artifact/' + id },
              contentIdentity: original.kind === 'managed' ? 'sha256:' + original.sha256 : 'missing:' + original.dependencyId,
              metadata: immutableJsonSnapshot({ portableSnapshotId: snapshot.id, portableOutputId: associatedOutput.id,
                ...(original.kind === 'managed' ? { contentId: original.contentId, sha256: original.sha256, mimeType: original.mimeType, sizeBytes: original.sizeBytes,
                  ...(original.durationMs === undefined ? {} : { durationMs: original.durationMs }) } : { dependencyId: original.dependencyId }) }),
              createdAt: snapshot.createdAt,
            }
          })
          const artifact = associatedArtifacts.length ? { ...parent, associatedArtifacts } : parent
          assertArtifactInvariant(artifact)
          return artifact
        })
        const run = Object.freeze({ ...baseline, artifactIds: Object.freeze(artifacts.map((artifact) => artifact.id)) })
        await uow.insertRun(run)
        if (!accepted.length) {
          const claimed = await uow.claimCommand({
            commandId: input.commandId,
            fingerprint,
            runId: run.id,
            claimedAt: dependencies.clock.now(),
          })
          if (claimed.kind !== 'claim') throw new Error('Portable transfer history command conflicts.')
        }
        await uow.putArtifacts(artifacts)
        for (const [index, output] of source.outputs.entries()) {
          const artifact = artifacts[index]
          if (!artifact) throw new Error('Portable transfer output is missing.')
          byOutput.set(output.id, { run, artifact })
          candidates.push(selectionCandidateFrom(run, artifact))
        }
        await uow.appendEvents([
          createGenerationRunEvent(
            {
              workflowId: run.workflowId,
              nodeId: run.nodeId,
              runId: run.id,
              type: 'run.accepted',
              revision: 0,
              payload: { purpose: 'result_transfer' },
            },
            domain,
          ),
          ...artifacts.map((artifact) =>
            createGenerationRunEvent(
              {
                workflowId: run.workflowId,
                nodeId: run.nodeId,
                runId: run.id,
                type: 'artifact.materialized',
                revision: 0,
                payload: { artifactId: artifact.id },
              },
              domain,
            ),
          ),
          createGenerationRunEvent(
            {
              workflowId: run.workflowId,
              nodeId: run.nodeId,
              runId: run.id,
              type: 'run.succeeded',
              revision: 0,
              payload: { purpose: 'result_transfer', artifactCount: artifacts.length },
            },
            domain,
          ),
        ])
        accepted.push(run)
      }
      let initial = createGenerationSelection(input.workflow.id, node.id, domain)
      const pinned = history.selection?.policy === 'pinned' ? byOutput.get(history.selection.outputId) : undefined
      if (
        history.selection?.policy === 'pinned' &&
        (!pinned || pinned.run.transferSource?.sourceIdentity.snapshotId !== history.selection.snapshotId)
      ) {
        throw new Error('Portable transfer selection is missing.')
      }
      // This is validated persistence restoration, not a new user pin request.
      // The normal pin command correctly rejects an unavailable candidate; restore
      // the historical missing identity directly, without ever marking it available.
      if (pinned?.artifact.availability === 'missing')
        initial = Object.freeze({
          ...initial,
          policy: 'pinned',
          availability: 'missing',
          runId: pinned.run.id,
          artifactId: pinned.artifact.id,
          submissionSequence: pinned.run.submissionSequence,
          acceptedAt: pinned.run.acceptedAt,
        })
      await uow.insertSelection(initial)
      let selection: GenerationSelection = await uow.updateSelection(initial.id, initial.revision, {
        type: 'successful_outputs_observed',
        candidates,
        at: dependencies.clock.now(),
      })
      if (pinned && pinned.artifact.availability === 'available') {
        selection = await uow.updateSelection(initial.id, selection.revision, {
          type: 'pin_output',
          candidate: selectionCandidateFrom(pinned.run, pinned.artifact),
          at: dependencies.clock.now(),
        })
        selection = await uow.updateSelection(initial.id, selection.revision, {
          type: 'successful_outputs_observed',
          candidates,
          at: dependencies.clock.now(),
        })
      }
      const chosen = accepted.find((run) => run.id === selection.runId) ?? accepted.at(-1)
      if (chosen)
        await uow.appendEvents([
          createGenerationRunEvent(
            {
              workflowId: input.workflow.id,
              nodeId: node.id,
              runId: chosen.id,
              type: 'selection.updated',
              revision: 0,
              payload: { policy: selection.policy },
            },
            domain,
          ),
        ])
    }
    return accepted
  })
  for (const run of runs) dependencies.notifyRunUpdated(run)
  return Object.freeze(runs)
}
