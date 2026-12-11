import { generationConfigurationTaskReference } from '../../media/ProviderConfigurationTaskReference'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import {
  type CommandClaimDecision,
  canonicalJson,
  decideCommandClaim,
  decideGenerationEventAppend,
  decideGenerationExecutionLeaseAcquire,
  decideGenerationExecutionLeaseRelease,
  decideGenerationExecutionLeaseRenew,
  type GenerationArtifact,
  type GenerationRun,
  type GenerationRunReference,
  type GenerationUnitOfWork,
  immutableJsonSnapshot,
  isTerminalGenerationRun,
  type NewGenerationRunEvent,
  type PersistedGenerationRunEvent,
  type ProviderBinding,
  type RemoteAssetLink,
  reduceGenerationRun,
  reduceGenerationSelection,
  upsertArtifactRemoteAssetLink,
} from '@hoodmagic/generation-core'

import { atomicWriteJson, serializeJsonPathOperation } from '../../persistence/atomicJson'
import type { GenerationStore, PersistedRemoteAssetLinkMatch, PersistedRemoteAssetLinkQuery } from './GenerationStore'
import { publishPersistedGenerationEvents } from './GenerationStoreEvents'
import {
  emptyGenerationState,
  type MutableGenerationState,
  type PersistedGenerationState,
  parseGenerationState,
  validateGenerationState,
} from './JsonGenerationState'

export { subscribePersistedGenerationEvents } from './GenerationStoreEvents'

const requiredText = (value: unknown, label: string): void => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required.`)
}

const sameBinding = (left: ProviderBinding, right: ProviderBinding): boolean =>
  left.provider === right.provider &&
  left.accountScope === right.accountScope &&
  left.providerTaskId === right.providerTaskId

export class JsonGenerationStore implements GenerationStore {
  readonly directory: string
  private readonly now: () => string

  constructor(dataDirectory: string, now: () => string = () => new Date().toISOString()) {
    this.directory = resolve(dataDirectory, 'generation-v2')
    this.now = now
  }

  async transact<T>(workflowId: string, operation: (unitOfWork: GenerationUnitOfWork) => Promise<T>): Promise<T> {
    const path = this.pathFor(workflowId)
    let appendedEvents: readonly PersistedGenerationRunEvent[] = Object.freeze([])
    const result = await serializeJsonPathOperation(path, async () => {
      await mkdir(this.directory, { recursive: true })
      const state = existsSync(path)
        ? parseGenerationState(JSON.parse(await readFile(path, 'utf8')) as unknown)
        : emptyGenerationState()
      const watermarkBefore = state.events.at(-1)?.workflowSequence ?? 0
      const result = await operation(this.unitOfWork(workflowId, state))
      validateGenerationState(state)
      await atomicWriteJson(path, state satisfies PersistedGenerationState)
      appendedEvents = Object.freeze(
        state.events.filter((event) => event.workflowSequence > watermarkBefore).map((event) => structuredClone(event)),
      )
      return result
    })
    publishPersistedGenerationEvents(appendedEvents)
    return result
  }

  async findWorkflowId(runId: string): Promise<string | undefined> {
    for (const workflowId of await this.workflowIds()) {
      const found = (await this.readWorkflowRuns(workflowId)).find((run) => run.id === runId)
      if (found) return workflowId
    }
    return undefined
  }

  async listProviderConfigurationTaskReferences(includeRunIds: readonly string[] = []) {
    const active = new Set(includeRunIds)
    const references = []
    for (const workflowId of await this.workflowIds()) {
      for (const run of await this.readWorkflowRuns(workflowId)) {
        if (!isTerminalGenerationRun(run) || active.has(run.id)) references.push(generationConfigurationTaskReference(run, active.has(run.id)))
      }
    }
    return references
  }

  async listActiveRunReferences(): Promise<readonly GenerationRunReference[]> {
    const references: GenerationRunReference[] = []
    for (const workflowId of await this.workflowIds()) {
      references.push(
        ...(await this.readWorkflowRuns(workflowId))
          .filter((run) => !isTerminalGenerationRun(run))
          .map((run) => ({ workflowId, runId: run.id })),
      )
    }
    return Object.freeze(references)
  }

  getArtifact(workflowId: string, runId: string, artifactId: string): Promise<GenerationArtifact | undefined> {
    return this.transact(workflowId, async (unitOfWork) => {
      const artifact = await unitOfWork.getArtifact(artifactId)
      return artifact?.runId === runId && artifact.workflowId === workflowId ? artifact : undefined
    })
  }

  adoptReadOnlyProjection(
    run: GenerationRun,
    artifacts: readonly GenerationArtifact[],
  ): Promise<readonly GenerationArtifact[]> {
    return this.transact(run.workflowId, async (unitOfWork) => {
      const existingRun = await unitOfWork.getRun(run.id)
      if (existingRun && JSON.stringify(existingRun) !== JSON.stringify(run)) {
        throw new Error(`Generation run projection conflicts: ${run.id}`)
      }
      if (!existingRun) await unitOfWork.insertRun(run)
      for (const artifact of artifacts) {
        const existing = await unitOfWork.getArtifact(artifact.id)
        if (existing) {
          const { remoteAssetLinks: _existingLinks, ...existingBase } = existing
          const { remoteAssetLinks: _projectedLinks, ...projectedBase } = artifact
          if (JSON.stringify(existingBase) !== JSON.stringify(projectedBase)) {
            throw new Error(`Generation artifact projection conflicts: ${artifact.id}`)
          }
        } else {
          await unitOfWork.putArtifacts([artifact])
        }
      }
      return Object.freeze(
        await Promise.all(
          artifacts.map(async (artifact) => {
            const persisted = await unitOfWork.getArtifact(artifact.id)
            if (!persisted) throw new Error(`Generation artifact projection is missing: ${artifact.id}`)
            return persisted
          }),
        ),
      )
    })
  }

  upsertRemoteAssetLink(
    workflowId: string,
    runId: string,
    artifactId: string,
    expectedContentIdentity: string,
    expectedLinkRevision: number | undefined,
    link: RemoteAssetLink,
  ): Promise<GenerationArtifact> {
    return this.transact(workflowId, async (unitOfWork) => {
      const artifact = await unitOfWork.getArtifact(artifactId)
      if (!artifact || artifact.runId !== runId || artifact.workflowId !== workflowId) {
        throw new Error('Generation artifact identity does not match the persisted owner.')
      }
      return unitOfWork.upsertRemoteAssetLink(artifactId, expectedContentIdentity, expectedLinkRevision, link)
    })
  }

  async findRemoteAssetLink(query: PersistedRemoteAssetLinkQuery): Promise<PersistedRemoteAssetLinkMatch | undefined> {
    const matches: PersistedRemoteAssetLinkMatch[] = []
    for (const workflowId of await this.workflowIds()) {
      const state = await this.readWorkflowState(workflowId)
      for (const artifact of state.artifacts) {
        const link = artifact.remoteAssetLinks?.find(
          (candidate) =>
            candidate.contentHash === query.contentHash &&
            candidate.targetKey === query.targetKey &&
            candidate.targetKind === query.targetKind,
        )
        if (link) matches.push(Object.freeze({ artifact, link }))
      }
    }
    return matches.sort((left, right) => {
      const leftReady = left.link.status === 'ready' ? 1 : 0
      const rightReady = right.link.status === 'ready' ? 1 : 0
      return (
        rightReady - leftReady ||
        right.link.updatedAt.localeCompare(left.link.updatedAt) ||
        left.artifact.id.localeCompare(right.artifact.id)
      )
    })[0]
  }

  async listRecoverableRemoteAssetLinks(): Promise<readonly PersistedRemoteAssetLinkMatch[]> {
    const matches: PersistedRemoteAssetLinkMatch[] = []
    for (const workflowId of await this.workflowIds()) {
      const state = await this.readWorkflowState(workflowId)
      for (const artifact of state.artifacts) {
        for (const link of artifact.remoteAssetLinks ?? []) {
          if (
            link.status === 'pending' ||
            link.status === 'uploading' ||
            link.status === 'submitting' ||
            link.status === 'processing' ||
            (link.status === 'ready' &&
              link.cleanup?.policy === 'delete_after_remote_active' &&
              (link.cleanup.status === 'pending' || link.cleanup.status === 'failed'))
          ) {
            matches.push(Object.freeze({ artifact, link }))
          }
        }
      }
    }
    return Object.freeze(
      matches.sort(
        (left, right) =>
          left.link.updatedAt.localeCompare(right.link.updatedAt) ||
          left.artifact.workflowId.localeCompare(right.artifact.workflowId) ||
          left.artifact.id.localeCompare(right.artifact.id),
      ),
    )
  }

  private unitOfWork(workflowId: string, state: MutableGenerationState): GenerationUnitOfWork {
    return {
      getRun: async (runId) => state.runs.find((run) => run.id === runId),
      insertRun: async (run) => {
        if (state.runs.some((candidate) => candidate.id === run.id)) throw new Error(`Generation run exists: ${run.id}`)
        state.runs.push(structuredClone(run))
      },
      transitionRun: async (runId, expectedRevision, transition) => {
        const index = state.runs.findIndex((run) => run.id === runId)
        const current = state.runs[index]
        if (index < 0 || !current) throw new Error(`Generation run not found: ${runId}`)
        const next = reduceGenerationRun(current, expectedRevision, transition)
        state.runs[index] = structuredClone(next)
        return next
      },
      listNodeRuns: async (workflowId, nodeId, cursor) => {
        const ordered = state.runs
          .filter((run) => run.workflowId === workflowId && run.nodeId === nodeId)
          .sort((left, right) => left.submissionSequence - right.submissionSequence || left.id.localeCompare(right.id))
        const after = cursor
          ? ordered.filter(
              (run) =>
                run.submissionSequence > cursor.submissionSequence ||
                (run.submissionSequence === cursor.submissionSequence && run.id > cursor.runId),
            )
          : ordered
        const items = after.slice(0, 100)
        const last = items.at(-1)
        return Object.freeze({
          items: Object.freeze(items),
          ...(after.length > items.length && last
            ? { nextCursor: { submissionSequence: last.submissionSequence, runId: last.id } }
            : {}),
        })
      },
      findByProviderBinding: async (binding) =>
        state.runs.find((run) => run.providerBinding && sameBinding(run.providerBinding, binding)),
      getProviderTaskRoutingSnapshot: async (runId) =>
        state.providerTaskRoutingSnapshots.find((routing) => routing.runId === runId)?.snapshot,
      putProviderTaskRoutingSnapshot: async (runId, snapshot) => {
        const run = state.runs.find((candidate) => candidate.id === runId)
        if (!run) throw new Error(`Generation run not found: ${runId}`)
        if (!run.providerBinding) throw new Error(`Provider task routing snapshot is unbound: ${runId}`)
        const canonical = immutableJsonSnapshot(snapshot)
        const index = state.providerTaskRoutingSnapshots.findIndex((routing) => routing.runId === runId)
        if (index >= 0) {
          const existing = state.providerTaskRoutingSnapshots[index]
          if (existing && canonicalJson(existing.snapshot) !== canonicalJson(canonical)) {
            throw new Error(`Provider task routing snapshot conflicts: ${runId}`)
          }
          return
        }
        state.providerTaskRoutingSnapshots.push({ runId, snapshot: canonical })
      },
      getArtifact: async (artifactId) => state.artifacts.find((artifact) => artifact.id === artifactId),
      getArtifacts: async (runId) => Object.freeze(state.artifacts.filter((artifact) => artifact.runId === runId)),
      putArtifacts: async (artifacts) => {
        for (const artifact of artifacts) {
          const existing = state.artifacts.find((candidate) => candidate.id === artifact.id)
          if (existing && JSON.stringify(existing) !== JSON.stringify(artifact)) {
            throw new Error(`Generation artifact conflicts: ${artifact.id}`)
          }
          if (!existing) state.artifacts.push(structuredClone(artifact))
        }
      },
      replaceArtifactMetadata: async (artifactId, expectedContentIdentity, input) => {
        const index = state.artifacts.findIndex((artifact) => artifact.id === artifactId)
        const current = state.artifacts[index]
        if (index < 0 || !current) throw new Error(`Generation artifact not found: ${artifactId}`)
        if (current.contentIdentity !== expectedContentIdentity) {
          throw new Error(`Generation artifact content identity conflicts: ${artifactId}`)
        }
        const next = Object.freeze({
          ...current,
          availability: input.availability,
          metadata: immutableJsonSnapshot(input.metadata),
        })
        state.artifacts[index] = structuredClone(next)
        return next
      },
      upsertRemoteAssetLink: async (artifactId, expectedContentIdentity, expectedLinkRevision, link) => {
        const index = state.artifacts.findIndex((artifact) => artifact.id === artifactId)
        const current = state.artifacts[index]
        if (index < 0 || !current) throw new Error(`Generation artifact not found: ${artifactId}`)
        const next = upsertArtifactRemoteAssetLink(current, expectedContentIdentity, expectedLinkRevision, link)
        state.artifacts[index] = structuredClone(next)
        return next
      },
      appendEvents: async (events: readonly NewGenerationRunEvent[]) => {
        const appended: PersistedGenerationRunEvent[] = []
        for (const event of events) {
          if (event.workflowId !== workflowId) {
            throw new Error(`Generation event belongs to another workflow: ${event.workflowId}.`)
          }
          const decision = decideGenerationEventAppend(state.events, event)
          if (decision.kind === 'duplicate') {
            const existing = state.events.find((candidate) => candidate.eventId === event.eventId)
            if (existing) appended.push(existing)
            continue
          }
          const persistedAt = this.now()
          requiredText(persistedAt, 'event.persistedAt')
          const persisted = {
            ...structuredClone(event),
            workflowSequence: (state.events.at(-1)?.workflowSequence ?? 0) + 1,
            runSequence:
              (state.events.filter((candidate) => candidate.runId === event.runId).at(-1)?.runSequence ?? 0) + 1,
            persistedAt,
          }
          state.events.push(persisted)
          appended.push(persisted)
        }
        return Object.freeze(appended)
      },
      readEvents: async (requestedWorkflowId, afterSequence, limit) => {
        if (requestedWorkflowId !== workflowId) {
          throw new Error(`Generation event query belongs to another workflow: ${requestedWorkflowId}.`)
        }
        if (!Number.isSafeInteger(afterSequence) || afterSequence < 0) {
          throw new RangeError('afterSequence must be a non-negative safe integer.')
        }
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000) {
          throw new RangeError('limit must be a safe integer between 1 and 1000.')
        }
        return Object.freeze(state.events.filter((event) => event.workflowSequence > afterSequence).slice(0, limit))
      },
      getEventWatermark: async (requestedWorkflowId) => {
        if (requestedWorkflowId !== workflowId) {
          throw new Error(`Generation event watermark belongs to another workflow: ${requestedWorkflowId}.`)
        }
        return state.events.at(-1)?.workflowSequence ?? 0
      },
      claimCommand: async (claim): Promise<CommandClaimDecision> => {
        const decision = decideCommandClaim(
          state.claims.find((candidate) => candidate.commandId === claim.commandId),
          claim.commandId,
          claim.fingerprint,
        )
        if (decision.kind === 'claim') state.claims.push(structuredClone(claim))
        return decision
      },
      getCommandClaim: async (commandId) => state.claims.find((claim) => claim.commandId === commandId),
      getExecutionLease: async (runId) => state.leases.find((lease) => lease.runId === runId),
      acquireExecutionLease: async (input) => {
        if (input.workflowId !== workflowId) {
          throw new Error(`Generation execution lease belongs to another workflow: ${input.workflowId}.`)
        }
        const run = state.runs.find((candidate) => candidate.id === input.runId)
        if (!run || run.workflowId !== workflowId) {
          throw new Error(`Generation execution lease references an unknown run: ${input.runId}.`)
        }
        const index = state.leases.findIndex((lease) => lease.runId === input.runId)
        const decision = decideGenerationExecutionLeaseAcquire(index < 0 ? undefined : state.leases[index], input)
        if (decision.kind === 'acquired') {
          if (index < 0) state.leases.push(structuredClone(decision.lease))
          else state.leases[index] = structuredClone(decision.lease)
        }
        return decision
      },
      renewExecutionLease: async (input) => {
        if (input.workflowId !== workflowId) {
          throw new Error(`Generation execution lease belongs to another workflow: ${input.workflowId}.`)
        }
        const index = state.leases.findIndex((lease) => lease.runId === input.runId)
        const renewed = decideGenerationExecutionLeaseRenew(index < 0 ? undefined : state.leases[index], input)
        if (renewed && index >= 0) state.leases[index] = structuredClone(renewed)
        return renewed
      },
      releaseExecutionLease: async (input) => {
        if (input.workflowId !== workflowId) {
          throw new Error(`Generation execution lease belongs to another workflow: ${input.workflowId}.`)
        }
        const index = state.leases.findIndex((lease) => lease.runId === input.runId)
        const released = decideGenerationExecutionLeaseRelease(index < 0 ? undefined : state.leases[index], input)
        if (released && index >= 0) state.leases[index] = structuredClone(released)
        return released
      },
      getSelection: async (workflowId, nodeId) =>
        state.selections.find((selection) => selection.workflowId === workflowId && selection.nodeId === nodeId),
      insertSelection: async (selection) => {
        if (
          state.selections.some(
            (candidate) => candidate.workflowId === selection.workflowId && candidate.nodeId === selection.nodeId,
          )
        ) {
          throw new Error(`Generation selection exists: ${selection.workflowId}/${selection.nodeId}`)
        }
        state.selections.push(structuredClone(selection))
      },
      updateSelection: async (selectionId, expectedRevision, command) => {
        const index = state.selections.findIndex((selection) => selection.id === selectionId)
        const current = state.selections[index]
        if (index < 0 || !current) throw new Error(`Generation selection not found: ${selectionId}`)
        const next = reduceGenerationSelection(current, expectedRevision, command)
        state.selections[index] = structuredClone(next)
        return next
      },
    }
  }

  private pathFor(workflowId: string): string {
    return join(this.directory, `${encodeURIComponent(workflowId)}.json`)
  }

  private async workflowIds(): Promise<string[]> {
    if (!existsSync(this.directory)) return []
    return (await readdir(this.directory))
      .filter((name) => name.endsWith('.json'))
      .map((name) => decodeURIComponent(name.slice(0, -5)))
  }

  private async readWorkflowRuns(workflowId: string): Promise<readonly GenerationRun[]> {
    return Object.freeze((await this.readWorkflowState(workflowId)).runs)
  }

  private async readWorkflowState(workflowId: string): Promise<MutableGenerationState> {
    const path = this.pathFor(workflowId)
    return serializeJsonPathOperation(path, async () =>
      existsSync(path)
        ? parseGenerationState(JSON.parse(await readFile(path, 'utf8')) as unknown)
        : emptyGenerationState(),
    )
  }
}
