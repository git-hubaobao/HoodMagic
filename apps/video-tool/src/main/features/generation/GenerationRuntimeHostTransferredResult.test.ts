import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createAcceptedGenerationRun, type GenerationArtifact, type GenerationExecutor, type GenerationRun, type JsonObject } from '@hoodmagic/generation-core'
import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { createDefaultVideoToolData } from '@hoodmagic/storage'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { availableSuccessfulGenerationVersions } from '../../../renderer/src/components/workflow/GenerationVersionsPanel'
import { CanonicalUsageService } from '../../usage/CanonicalUsageService'
import { recordCanonicalUsageReceipt } from '../../usage/CanonicalUsageReceiptEvents'
import { usageFixtureMetric } from '../../../shared/usage/canonicalUsageFixtures'
import { AudioGenerationRuntime } from './audio/AudioGenerationRuntime'
import { GenerationRuntimeHost } from './GenerationRuntimeHost'
import { GenerationGraphSubmissionGuard } from './GenerationGraphSubmissionGuard'
import { JsonGenerationStore } from './JsonGenerationStore'
import { SqliteGenerationRepository } from './sqlite/SqliteGenerationRepository'
import { VideoGenerationRuntime } from './video/VideoGenerationRuntime'

const now = '2026-10-05T08:00:00.000Z'
const sourceCreatedAt = '2026-10-04T06:00:00.000Z'
const directories: string[] = []
const hosts: GenerationRuntimeHost[] = []

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.dispose()))
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true })
  }
})

const fixture = async (mediaKind: 'image' | 'video' | 'audio' = 'image') => {
  const root = resolve(process.cwd(), '..', '..', 'tmp')
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'transferred-result-'))
  directories.push(directory)
  const workflow: WorkflowDocument = {
    ...createPrimaryWorkflow('target-canvas'),
    revision: 2,
    nodes: [
      { id: 'target-node', type: `${mediaKind}_generation`, position: { x: 0, y: 0 }, data: { label: 'Target' } },
    ] as unknown as WorkflowDocument['nodes'],
    edges: [],
  }
  let sequence = 0
  const onExecutionStarted = vi.fn()
  const onRunUpdated = vi.fn()
  const open = () => {
    const store = new SqliteGenerationRepository(join(directory, 'generation.db'), { now: () => now })
    const host = new GenerationRuntimeHost({
      dataDirectory: directory,
      store,
      getWorkflow: async () => workflow,
      now: () => now,
      createId: (scope) => `${scope}-${++sequence}`,
      onExecutionStarted,
      onRunUpdated,
    })
    hosts.push(host)
    return { host, store }
  }
  const request = {
    commandId: 'transfer-command',
    workflowId: workflow.id,
    nodeId: 'target-node',
    mediaKind,
    inputSnapshot: { prompt: 'Original prompt', inputs: [], enabled: false, seed: -1, empty: '' } as JsonObject,
    configurationSnapshot: { modelConfigId: 'removed-model', count: 4, duration: 0 } as JsonObject,
    sourceCreatedAt,
    sourceIdentity: {
      kind: 'generation_artifact',
      workspaceItemId: 'source-chat',
      runId: 'chat-run-A',
      artifactId: 'chat-output-2',
    },
    artifact: {
      role: `${mediaKind}_output`,
      locator: {
        kind: 'controlled_local' as const,
        url: `${mediaKind === 'image' ? 'hoodmagic-image' : 'hoodmagic-media'}://workbench/${'a'.repeat(64)}.${mediaKind === 'image' ? 'png' : mediaKind === 'video' ? 'mp4' : 'wav'}`,
      },
      contentIdentity: `sha256:${'a'.repeat(64)}`,
      metadata: {
        width: 320,
        height: 240,
        durationSeconds: 0,
        outputIndex: 1,
        contentId: `${'a'.repeat(64)}.${mediaKind === 'image' ? 'png' : mediaKind === 'video' ? 'mp4' : 'wav'}`,
        mimeType: `${mediaKind}/${mediaKind === 'image' ? 'png' : mediaKind === 'video' ? 'mp4' : 'wav'}`,
        sizeBytes: 64,
        sha256: 'a'.repeat(64),
      },
    },
  }
  return { directory, workflow, request, open, onExecutionStarted, onRunUpdated, ...open() }
}

describe('Main transferred result registration', () => {
  it('compiles and validates a real registered V1 downstream without converting it to an asset or losing its SHA identity', async () => {
    const f = await fixture()
    const v1 = await f.host.registerTransferredResult(f.request)
    f.workflow.nodes = [{ id: 'target-node', type: 'image_generation', position: { x: 0, y: 0 }, data: { label: 'Transferred', providerProfileId: '', modelConfigId: '', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1 } }]
    const template = createPrimaryWorkflow('downstream-template').nodes.find(node => node.type === 'video_generation')
    if (!template || template.type !== 'video_generation') throw new Error('Missing video template.')
    f.workflow.nodes.push({ ...template, id: 'downstream', data: { ...template.data, prompt: 'Animate V1', generationMode: 'reference' } })
    f.workflow.edges.push({ id: 'edge-V1', sourceNodeId: 'target-node', sourceHandle: 'image', targetNodeId: 'downstream', targetHandle: 'referenceImages', order: 0, binding: { mode: 'follow_active', sourceNodeId: 'target-node' } })
    const capability = { providerId: 'provider', modelId: 'model', modelConfigId: 'config', outputMediaKind: 'video' as const, acceptedInputMediaKinds: ['image' as const] }
    const guard = new GenerationGraphSubmissionGuard({
      queries: f.host.queries,
      capabilitiesFor: () => ({ mediaKind: 'video', asynchronous: true, supportsCancellation: true, supportsReconciliation: true, supportsMultipleOutputs: false, supportsIdempotencyKey: true, maxOutputs: 1, acceptedInputMedia: ['image'] }),
      resolveCatalogCapability: async () => capability,
      resolveCatalogCapabilityForIdentity: async () => capability,
    })
    const command = await guard.compileMainAuthoredVideoCommand({ commandId: 'use-V1', workflowId: f.workflow.id, nodeId: 'downstream', expectedNodeRevision: f.workflow.revision }, f.workflow)
    expect(command.inputSnapshot.references).toMatchObject([{ kind: 'generation_artifact', origin: 'transferred_generation', runId: v1.runId, artifactId: v1.artifactId, contentHash: f.request.artifact.metadata.sha256 }])
    const run = createAcceptedGenerationRun(command, 0, { clock: { now: () => now }, ids: { nextId: () => 'downstream-run' } })
    expect(await guard.validate(run)).toEqual({ ok: true })
    const spoofed = JSON.parse(JSON.stringify(run)) as GenerationRun
    for (const field of ['inputSnapshot', 'graphSnapshot'] as const) {
      const refs = spoofed[field]?.references as unknown as { origin: string }[]
      for (const reference of refs) reference.origin = 'provider_generation'
    }
    expect(await guard.validate(spoofed)).toMatchObject({ ok: false })
  })
  it('produces zero usage through actual Runtime events, replayed receipts and ledger reconciliation', async () => {
    const f = await fixture()
    const data = createDefaultVideoToolData()
    data.workspaceItems = [{ id: f.workflow.projectId, kind: 'canvas', workflowOwnerId: f.workflow.projectId, title: 'Target', sortOrder: 0, createdAt: now, updatedAt: now }]
    const usage = new CanonicalUsageService({
      store: f.store, dataDirectory: f.directory, dataPath: join(f.directory, 'data.json'),
      readData: async () => data, getWorkflow: async () => f.workflow,
      getArtifacts: (runId) => f.host.queries.getArtifacts(runId),
    })
    try {
      await usage.initialize()
      const v1 = await f.host.registerTransferredResult(f.request)
      await f.host.registerTransferredResult(f.request)
      await recordCanonicalUsageReceipt({ kind: 'run', id: v1.runId }, [usageFixtureMetric('total_tokens', 42)])
      const page = await usage.query({ timezone: 'UTC' })
      expect(page.items).toEqual([])
      expect(page.summary).toMatchObject({ totalAttempts: 0, confirmedTokens: 0, estimatedTokens: 0, unavailableAttempts: 0 })
      expect((await f.store.canonicalUsage({ type: 'query', input: { timezone: 'UTC' } })).items).toEqual([])
    } finally {
      await usage.dispose()
    }
  })

  it('allocates independent target identities for the same source and freezes the request before asynchronous work', async () => {
    const f = await fixture()
    const request = { ...structuredClone(f.request), workspaceItemId: 'visible-canvas-task' }
    const registration = f.host.registerTransferredResult(request)
    request.workspaceItemId = 'mutated-after-call'
    request.nodeId = 'mutated-after-call'
    Object.assign(request.inputSnapshot, { prompt: 'mutated-after-call' })
    request.artifact.metadata.width = 1
    const first = await registration
    expect(first.run.nodeId).toBe('target-node')
    expect(first.run.owner).toMatchObject({ kind: 'canvas', workspaceItemId: 'visible-canvas-task' })
    expect(first.run.inputSnapshot.prompt).toBe('Original prompt')
    expect(first.artifact.metadata.width).toBe(320)
    const target = f.workflow.nodes[0]
    if (!target) throw new Error('Missing target fixture node.')
    f.workflow.nodes.push({ ...target, id: 'second-target' })
    const second = await f.host.registerTransferredResult({
      ...f.request,
      workspaceItemId: 'visible-canvas-task',
      commandId: 'second-transfer',
      nodeId: 'second-target',
    })
    expect(second.runId).not.toBe(first.runId)
    expect(second.artifactId).not.toBe(first.artifactId)
    expect(second.run.owner).toMatchObject({ kind: 'canvas', nodeId: 'second-target' })
    expect(second.run.transferSource).toEqual(first.run.transferSource)
    expect(second.selection).toMatchObject({
      nodeId: 'second-target',
      policy: 'auto_latest_success',
      artifactId: second.artifactId,
    })
  })

  it('persists a distinct visible task owner and rejects command replay with a different task identity after restart', async () => {
    const f = await fixture()
    const request = { ...f.request, workspaceItemId: 'visible-canvas-task', expectedWorkflowRevision: f.workflow.revision }
    const first = await f.host.registerTransferredResult(request)
    expect(first.run.owner).toEqual({
      kind: 'canvas', workspaceItemId: 'visible-canvas-task', workflowId: f.workflow.id, nodeId: 'target-node',
    })
    expect(f.workflow.projectId).toBe('target-canvas')
    expect(first.run.workflowId).toBe(f.workflow.id)
    expect(first.run.transferSource?.sourceIdentity.workspaceItemId).toBe('source-chat')
    await f.host.dispose()
    const restarted = f.open()
    f.workflow.revision += 1
    expect(await restarted.host.registerTransferredResult(request)).toEqual(first)
    await expect(restarted.host.registerTransferredResult({ ...request, workspaceItemId: f.workflow.projectId })).rejects.toThrow(/conflict/i)
    const projection = await restarted.store.readAtomicProjection(f.workflow.id)
    expect(projection.runs).toHaveLength(1)
    expect(projection.runs[0]?.owner).toEqual(first.run.owner)
    expect(f.onExecutionStarted).not.toHaveBeenCalled()
  })

  it('preserves legacy command fingerprints when a same-ID Main caller begins sending explicit task identity', async () => {
    const f = await fixture()
    const first = await f.host.registerTransferredResult(f.request)
    expect(await f.host.registerTransferredResult({ ...f.request, workspaceItemId: f.workflow.projectId })).toEqual(first)
    await expect(f.host.registerTransferredResult({ ...f.request, workspaceItemId: 'different-task' })).rejects.toThrow(/conflict/i)
    await expect(f.host.registerTransferredResult({ ...f.request, commandId: 'invalid-task', workspaceItemId: ' ' })).rejects.toThrow('identity is invalid')
    expect((await f.store.readAtomicProjection(f.workflow.id)).runs).toHaveLength(1)
  })

  it.each([
    'file:///C:/outside.png',
    'https://example.invalid/output.png',
    'hoodmagic-content://anything/unregistered',
    `hoodmagic-image://workbench:80/${'a'.repeat(64)}.png`,
    `hoodmagic-image://workbench/${'a'.repeat(64)}.png?token=secret`,
  ])('rejects uncontrolled or malformed originals before creating durable state: %s', async (url) => {
    const f = await fixture()
    await expect(
      f.host.registerTransferredResult({
        ...f.request,
        artifact: { ...f.request.artifact, locator: { kind: 'controlled_local', url } },
      }),
    ).rejects.toThrow('controlled original')
    expect((await f.store.readAtomicProjection(f.workflow.id)).runs).toEqual([])
  })

  it('rejects stale targets, credentials and conflicting original facts without creating a V1', async () => {
    const f = await fixture()
    await expect(
      f.host.registerTransferredResult({ ...f.request, expectedWorkflowRevision: f.workflow.revision + 1 }),
    ).rejects.toThrow('revision is stale')
    await expect(
      f.host.registerTransferredResult({ ...f.request, inputSnapshot: { apiKey: 'not-a-real-secret' } }),
    ).rejects.toThrow()
    await expect(
      f.host.registerTransferredResult({
        ...f.request,
        artifact: { ...f.request.artifact, metadata: { ...f.request.artifact.metadata, sha256: 'b'.repeat(64) } },
      }),
    ).rejects.toThrow('controlled original')
    expect((await f.store.readAtomicProjection(f.workflow.id)).runs).toEqual([])
    const first = await f.host.registerTransferredResult(f.request)
    const replay = await f.host.registerTransferredResult({ ...f.request, expectedWorkflowRevision: 999 })
    expect(replay.runId).toBe(first.runId)
    await expect(
      f.host.registerTransferredResult({ ...f.request, commandId: 'append-another-transfer' }),
    ).rejects.toThrow('empty target')
  })

  it.each(['image', 'video', 'audio'] as const)(
    'creates independent successful %s V1 without provider execution or input adoption',
    async (mediaKind) => {
      const f = await fixture(mediaKind)
      const result = await f.host.registerTransferredResult(f.request)
      expect(result.runId).toBe(result.run.id)
      expect(result.artifactId).toBe(result.artifact.id)
      expect(result.run).toMatchObject({
        workflowId: f.workflow.id,
        nodeId: 'target-node',
        status: 'succeeded',
        purpose: 'result_transfer',
        submissionSequence: 0,
        inputSnapshot: f.request.inputSnapshot,
        configurationSnapshot: f.request.configurationSnapshot,
        transferSource: { sourceCreatedAt, sourceIdentity: f.request.sourceIdentity },
        acceptedAt: now,
        completedAt: now,
      })
      expect(result.run.providerBinding).toBeUndefined()
      expect(result.run.owner).toEqual({
        kind: 'canvas',
        workspaceItemId: f.workflow.projectId,
        workflowId: f.workflow.id,
        nodeId: 'target-node',
      })
      expect(result.run.progress).toBeUndefined()
      expect(result.run.id).not.toBe('chat-run-A')
      expect(result.artifact).toMatchObject({
        origin: 'transferred_generation',
        role: `${mediaKind}_output`,
        outputIndex: 0,
        isPrimary: true,
        locator: f.request.artifact.locator,
        createdAt: now,
      })
      expect(result.artifact.id).not.toBe('chat-output-2')
      expect(result.selection).toMatchObject({
        policy: 'auto_latest_success',
        availability: 'available',
        runId: result.runId,
        artifactId: result.artifactId,
      })
      expect(availableSuccessfulGenerationVersions([result.run], [result.artifact], mediaKind)).toMatchObject([
        { version: 1 },
      ])
      expect(f.onExecutionStarted).not.toHaveBeenCalled()
      expect(await f.store.listActiveRunReferences()).toEqual([])
      const reader = new DatabaseSync(join(f.directory, 'generation.db'))
      try {
        expect(reader.prepare('SELECT COUNT(*) AS count FROM provider_bindings').get()).toEqual({ count: 0 })
        expect(reader.prepare('SELECT COUNT(*) AS count FROM canonical_usage_records').get()).toEqual({ count: 0 })
        expect(reader.prepare('PRAGMA foreign_key_check').all()).toEqual([])
      } finally {
        reader.close()
      }
    },
  )

  it('deduplicates concurrent registration and restart replay without reselecting V1', async () => {
    const f = await fixture()
    const [first, second] = await Promise.all([
      f.host.registerTransferredResult(f.request),
      f.host.registerTransferredResult(f.request),
    ])
    expect(second.runId).toBe(first.runId)
    expect(second.artifactId).toBe(first.artifactId)
    const pin = await f.host.pinArtifact({
      type: 'pin_generation_artifact',
      commandId: 'pin-V1',
      workflowId: f.workflow.id,
      nodeId: 'target-node',
      runId: first.runId,
      artifactId: first.artifactId,
      expectedSelectionRevision: first.selection.revision,
    })
    await f.host.dispose()
    const restarted = f.open()
    f.workflow.revision += 1
    const replay = await restarted.host.registerTransferredResult({ ...f.request, expectedWorkflowRevision: 2 })
    expect(replay).toMatchObject({ runId: first.runId, artifactId: first.artifactId, selection: pin })
    expect(await restarted.store.transact(f.workflow.id, (uow) => uow.getArtifacts(first.runId))).toHaveLength(1)
    await expect(
      restarted.host.registerTransferredResult({
        ...f.request,
        sourceIdentity: { ...f.request.sourceIdentity, artifactId: 'other-source' },
      }),
    ).rejects.toThrow(/conflict/i)
  })

  it('rolls back a failed artifact write including run, claim, events and selection', async () => {
    const f = await fixture()
    const writer = new DatabaseSync(join(f.directory, 'generation.db'))
    writer.exec(
      "CREATE TRIGGER reject_transfer_artifact BEFORE INSERT ON artifacts BEGIN SELECT RAISE(ABORT, 'injected artifact failure'); END;",
    )
    writer.close()
    await expect(f.host.registerTransferredResult(f.request)).rejects.toThrow()
    const reader = new DatabaseSync(join(f.directory, 'generation.db'))
    try {
      for (const table of ['generation_runs', 'artifacts', 'command_claims', 'run_events', 'selections']) {
        expect(reader.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()).toEqual({ count: 0 })
      }
      reader.exec('DROP TRIGGER reject_transfer_artifact')
    } finally {
      reader.close()
    }
    const retried = await f.host.registerTransferredResult(f.request)
    expect(retried.selection.artifactId).toBe(retried.artifactId)
  })

  it.each(['audio', 'video'] as const)(
    'preserves the managed %s locator in actual Runtime node views',
    async (mediaKind) => {
      const f = await fixture(mediaKind)
      const registered = await f.host.registerTransferredResult(f.request)
      const getWorkflow = async () => f.workflow
      const projectDisplayFacts = vi.fn(async () => {
        throw new Error('Must not resolve a workbench original by generated artifact ID')
      })
      const runtime =
        mediaKind === 'audio'
          ? new AudioGenerationRuntime({
              host: f.host,
              getWorkflow,
              resolveModel: async () => {
                throw new Error('No provider lookup during preview')
              },
            })
          : new VideoGenerationRuntime({ host: f.host, getWorkflow, projectDisplayFacts })
      expect(await runtime.getNodeView(f.workflow.id, 'target-node')).toMatchObject({
        activeArtifact: { id: registered.artifactId, locator: f.request.artifact.locator },
        selection: { artifactId: registered.artifactId, policy: 'auto_latest_success' },
      })
      expect(projectDisplayFacts).not.toHaveBeenCalled()
    },
  )

  it('keeps transferred V1 protected when old terminal events are compacted, including command replay', async () => {
    const f = await fixture()
    const v1 = await f.host.registerTransferredResult(f.request)
    await f.store.updateRetentionPolicy({ terminalRunDays: 1, eventReplayDays: 1, maxEventsPerPass: 100 })
    const plan = await f.store.planRunRetention({ workflowId: f.workflow.id, plannedAt: '2026-11-05T08:00:00.000Z' })
    expect(plan.runs.find((run) => run.runId === v1.runId)?.protectionReasons).toEqual(
      expect.arrayContaining(['result_transfer', 'succeeded', 'artifacts', 'command_claim', 'selection']),
    )
    expect(plan.wouldDeleteCount).toBe(0)
    await f.store.executeEventCompaction({ workflowId: f.workflow.id, executedAt: '2026-11-05T08:00:00.000Z' })
    const replay = await f.host.registerTransferredResult(f.request)
    expect(replay).toMatchObject({ runId: v1.runId, artifactId: v1.artifactId, selection: v1.selection })
  })

  it('round-trips transfer provenance and auto-selection through the legacy JSON store without losing false/zero values', async () => {
    const f = await fixture()
    await f.host.dispose()
    const makeHost = () => {
      const host = new GenerationRuntimeHost({
        dataDirectory: f.directory,
        store: new JsonGenerationStore(f.directory),
        getWorkflow: async () => f.workflow,
        now: () => now,
      })
      hosts.push(host)
      return host
    }
    const jsonHost = makeHost()
    const v1 = await jsonHost.registerTransferredResult(f.request)
    await jsonHost.dispose()
    const replay = await makeHost().registerTransferredResult(f.request)
    expect(replay).toEqual(v1)
    expect(replay.run.inputSnapshot).toMatchObject({ enabled: false, seed: -1, empty: '' })
    expect(replay.run.configurationSnapshot).toMatchObject({ duration: 0, count: 4 })
  })

  it('generates real Runtime V2 via a local fake executor, can select V1 again and resumes following V2 after restart', async () => {
    const f = await fixture('image')
    const v1 = await f.host.registerTransferredResult(f.request)
    const configuration = {
      providerProfileId: 'provider-1',
      modelConfigId: 'image-model',
      size: '1024x1024',
      quality: 'auto',
      outputFormat: 'png',
      count: 1,
      capabilities: { text_to_image: true, image_to_image: true, edit: true, variation: false },
    }
    f.workflow.nodes = [
      {
        id: 'target-node',
        type: 'image_generation',
        position: { x: 0, y: 0 },
        data: {
          label: 'Target',
          prompt: 'Continue from copied recipe',
          providerProfileId: 'provider-1',
          modelConfigId: 'image-model',
          size: '1024x1024',
          quality: 'auto',
          outputFormat: 'png',
          count: 1,
        },
      },
    ]
    const artifactFor = (run: GenerationRun): GenerationArtifact => ({
      id: `generated-${run.id}`,
      runId: run.id,
      workflowId: run.workflowId,
      nodeId: run.nodeId,
      mediaKind: 'image',
      origin: 'provider_generation',
      role: 'image',
      outputIndex: 0,
      isPrimary: true,
      availability: 'available',
      locator: { kind: 'controlled_local', url: 'hoodmagic-image://artifact/fake-V2' },
      contentIdentity: `sha256:${'b'.repeat(64)}`,
      metadata: {},
      createdAt: now,
    })
    const executor: GenerationExecutor<unknown> = {
      mediaKind: 'image',
      capabilities: {
        mediaKind: 'image',
        asynchronous: false,
        supportsCancellation: true,
        supportsReconciliation: false,
        supportsMultipleOutputs: true,
        supportsIdempotencyKey: false,
        maxOutputs: 4,
        acceptedInputMedia: [],
      },
      prepare: vi.fn(async () => ({})),
      submit: vi.fn(async (_prepared, context) => ({
        disposition: 'completed' as const,
        artifacts: [artifactFor(context.run)],
      })),
      materialize: vi.fn(async (run) => [artifactFor(run)]),
      reconcile: vi.fn(async () => ({ status: 'unknown' as const })),
      cancel: vi.fn(async () => ({ disposition: 'cancelled' as const })),
    }
    f.host.registerExecutor(executor)
    const accepted = await f.host.start({
      type: 'start_generation',
      commandId: 'generate-V2',
      workflowId: f.workflow.id,
      nodeId: 'target-node',
      mediaKind: 'image',
      inputSnapshot: { prompt: 'Continue from copied recipe', mode: { type: 'text_to_image' } },
      configurationSnapshot: configuration,
      submittedBy: 'user',
      expectedNodeRevision: f.workflow.revision,
    })
    await f.host.waitForIdle()
    const v2 = await f.host.queries.requireRun(accepted.id)
    expect(v2).toMatchObject({ status: 'succeeded', purpose: 'generation', submissionSequence: 1 })
    expect(executor.submit).toHaveBeenCalledTimes(1)
    const latest = await f.host.queries.getSelection(f.workflow.id, 'target-node')
    expect(latest).toMatchObject({ policy: 'auto_latest_success', runId: v2.id })
    if (!latest) throw new Error('Missing automatic selection.')
    const pinned = await f.host.pinArtifact({
      type: 'pin_generation_artifact',
      commandId: 'select-V1',
      workflowId: f.workflow.id,
      nodeId: 'target-node',
      runId: v1.runId,
      artifactId: v1.artifactId,
      expectedSelectionRevision: latest.revision,
    })
    expect(pinned).toMatchObject({ policy: 'pinned', artifactId: v1.artifactId })
    expect((await f.host.registerTransferredResult(f.request)).selection).toEqual(pinned)
    const projection = await f.store.readAtomicProjection(f.workflow.id)
    expect(
      availableSuccessfulGenerationVersions(projection.runs, projection.artifacts, 'image').map((item) => [
        item.version,
        item.artifact.id,
      ]),
    ).toEqual([
      [2, `generated-${v2.id}`],
      [1, v1.artifactId],
    ])
    await f.host.dispose()
    const restarted = f.open()
    expect((await restarted.host.registerTransferredResult(f.request)).selection).toEqual(pinned)
    const resumed = await restarted.host.resumeAutoSelection({
      type: 'resume_auto_generation_selection',
      commandId: 'follow-V2',
      workflowId: f.workflow.id,
      nodeId: 'target-node',
      expectedSelectionRevision: pinned.revision,
    })
    expect(resumed).toMatchObject({ policy: 'auto_latest_success', runId: v2.id })
  })
})
