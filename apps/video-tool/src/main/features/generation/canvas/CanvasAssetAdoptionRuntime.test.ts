import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import {
  createAcceptedGenerationRun,
  createGenerationArtifact,
  type GenerationRun,
  reduceGenerationRun,
} from '@hoodmagic/generation-core'
import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { GenerationRuntimeHost } from '../GenerationRuntimeHost'
import { adoptCanvasAssetOutput } from '../GenerationRuntimeHostAssetAdoption'
import type { GenerationStore } from '../GenerationStore'
import { JsonGenerationStore } from '../JsonGenerationStore'
import { SqliteGenerationRepository } from '../sqlite/SqliteGenerationRepository'
import { CanvasGenerationBindingResolver } from './CanvasGenerationBindingResolver'

const temporaryDirectories: string[] = []
const projectTemporaryDirectory = resolve(process.cwd(), '..', '..', 'tmp')

const createTemporaryDirectory = async (prefix: string): Promise<string> => {
  await mkdir(projectTemporaryDirectory, { recursive: true })
  const directory = await mkdtemp(join(projectTemporaryDirectory, prefix))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const adoptedSourceWorkflow = (): WorkflowDocument => {
  const base = createPrimaryWorkflow('asset-adoption-runtime', '2026-08-11T00:00:00.000Z')
  const sourceImage = {
    id: 'image-1',
    type: 'image_generation' as const,
    position: { x: 260, y: 120 },
    data: {
      label: 'Uploaded source image',
      prompt: 'A stored image source',
      providerProfileId: 'provider-1',
      modelConfigId: 'image-model',
      size: '1024x1024',
      quality: 'auto' as const,
      outputFormat: 'png' as const,
      count: 1,
      sourceAsset: {
        assetId: 'uploaded-image-1',
        assetUrl: 'hoodmagic-image://asset/uploaded-image-1',
        publicUrl: 'https://media.example.test/image/uploaded-image-1.png',
        previewUrl: 'hoodmagic-image://asset/uploaded-image-1',
        name: 'Uploaded source image',
        status: 'Active' as const,
        namespace: 'hoodmagic' as const,
      },
    },
  }
  return {
    ...base,
    revision: 4,
    nodes: [...base.nodes, sourceImage],
    edges: [
      {
        id: 'follow-adopted-image',
        sourceNodeId: 'image-1',
        sourceHandle: 'image',
        targetNodeId: 'video-1',
        targetHandle: 'referenceImages',
        order: 0,
        binding: { mode: 'follow_active', sourceNodeId: 'image-1' },
      },
    ],
  }
}

const createHost = (
  directory: string,
  workflow: WorkflowDocument,
  sequence = { value: 0 },
  callbacks: Readonly<{
    onExecutionError?: (error: unknown, runId: string) => void
    onRunUpdated?: (run: GenerationRun) => void
  }> = {},
): GenerationRuntimeHost =>
  new GenerationRuntimeHost({
    dataDirectory: directory,
    getWorkflow: async () => workflow,
    now: () => '2026-08-11T00:00:00.000Z',
    createId: (scope) => `${scope}-${++sequence.value}`,
    store: new SqliteGenerationRepository(join(directory, 'generation.sqlite'), {
      now: () => '2026-08-11T00:00:00.000Z',
    }),
    ...callbacks,
  })

const versionedVideoWorkflow = (): WorkflowDocument => {
  const base = createPrimaryWorkflow('video-version-persistence', '2026-08-11T00:00:00.000Z')
  const source = base.nodes.find((node) => node.id === 'video-1')
  if (!source || source.type !== 'video_generation') throw new Error('Expected the primary video generation node.')
  const target = { ...source, id: 'video-2', position: { x: source.position.x + 400, y: source.position.y } }
  return {
    ...base,
    revision: 5,
    nodes: [...base.nodes, target],
    edges: [
      ...base.edges,
      {
        id: 'follow-video-version',
        sourceNodeId: 'video-1',
        sourceHandle: 'video',
        targetNodeId: 'video-2',
        targetHandle: 'referenceVideos',
        order: 0,
        binding: { mode: 'follow_active', sourceNodeId: 'video-1' },
      },
      {
        id: 'pinned-video-version',
        sourceNodeId: 'video-1',
        sourceHandle: 'video',
        targetNodeId: 'video-2',
        targetHandle: 'referenceVideos',
        order: 1,
        binding: {
          mode: 'pinned',
          sourceNodeId: 'video-1',
          runId: 'video-run-2',
          artifactId: 'video-artifact-2',
        },
      },
    ],
  }
}

const succeededVideoVersion = (workflow: WorkflowDocument, version: 1 | 2) => {
  const at = `2026-08-11T00:00:0${version}.000Z`
  const dependencies = {
    clock: { now: () => at },
    ids: { nextId: (scope: string) => (scope === 'run' ? `video-run-${version}` : `video-artifact-${version}`) },
  }
  let run = createAcceptedGenerationRun(
    {
      type: 'start_generation',
      commandId: `video-version-command-${version}`,
      workflowId: workflow.id,
      nodeId: 'video-1',
      mediaKind: 'video',
      inputSnapshot: { prompt: `Generated video version ${version}` },
      configurationSnapshot: { providerId: 'provider-1', model: 'video-model' },
      submittedBy: 'user',
      expectedNodeRevision: workflow.revision,
    },
    version,
    dependencies,
  )
  for (const status of ['preparing', 'prepared', 'submitting', 'finalizing'] as const) {
    run = reduceGenerationRun(run, run.revision, { type: 'advance', status, at })
  }
  const artifact = createGenerationArtifact(
    {
      run,
      role: 'video',
      outputIndex: 0,
      isPrimary: true,
      locator: { kind: 'controlled_local', url: `hoodmagic-video://artifact/video-artifact-${version}` },
      contentIdentity: `sha256:${String(version).repeat(64)}`,
      metadata: { version },
    },
    dependencies,
  )
  run = reduceGenerationRun(run, run.revision, { type: 'artifact_materialized', artifactId: artifact.id, at })
  run = reduceGenerationRun(run, run.revision, { type: 'succeed', artifactIds: [artifact.id], at })
  return Object.freeze({ run, artifact })
}

const succeededImageVersion = (workflow: WorkflowDocument, version: 1 | 2) => {
  const at = `2026-08-11T00:00:0${version}.000Z`
  const dependencies = {
    clock: { now: () => at },
    ids: { nextId: (scope: string) => (scope === 'run' ? `image-run-${version}` : `image-artifact-${version}`) },
  }
  let run = createAcceptedGenerationRun(
    {
      type: 'start_generation',
      commandId: `image-version-command-${version}`,
      workflowId: workflow.id,
      nodeId: 'image-1',
      mediaKind: 'image',
      inputSnapshot: { prompt: `Generated image version ${version}` },
      configurationSnapshot: { providerId: 'provider-1', model: 'image-model' },
      submittedBy: 'user',
      expectedNodeRevision: workflow.revision,
    },
    version,
    dependencies,
  )
  for (const status of ['preparing', 'prepared', 'submitting', 'finalizing'] as const) {
    run = reduceGenerationRun(run, run.revision, { type: 'advance', status, at })
  }
  const artifact = createGenerationArtifact(
    {
      run,
      role: 'image',
      outputIndex: 0,
      isPrimary: true,
      locator: { kind: 'controlled_local', url: `hoodmagic-image://artifact/image-artifact-${version}` },
      contentIdentity: `sha256:${String(version).repeat(64)}`,
      metadata: { version },
    },
    dependencies,
  )
  run = reduceGenerationRun(run, run.revision, { type: 'artifact_materialized', artifactId: artifact.id, at })
  run = reduceGenerationRun(run, run.revision, { type: 'succeed', artifactIds: [artifact.id], at })
  return Object.freeze({ run, artifact })
}

describe('Canvas asset adoption runtime', () => {
  it('keeps a committed uploaded-asset baseline successful when a run observer throws', async () => {
    const directory = await createTemporaryDirectory('canvas-asset-adoption-observer-')
    const workflow = adoptedSourceWorkflow()
    const reported = vi.fn()
    const host = createHost(
      directory,
      workflow,
      { value: 0 },
      {
        onExecutionError: reported,
        onRunUpdated: () => {
          throw new Error('renderer observer is unavailable')
        },
      },
    )

    try {
      const adopted = await host.adoptCanvasAsset({
        commandId: 'adopt-uploaded-image-observer-failure',
        workflowId: workflow.id,
        nodeId: 'image-1',
        expectedWorkflowRevision: workflow.revision,
        assetId: 'uploaded-image-1',
        mediaKind: 'image',
        contentIdentity: `sha256:${'a'.repeat(64)}`,
        locator: { kind: 'controlled_local', url: 'hoodmagic-image://asset/uploaded-image-1' },
        metadata: {
          assetId: 'uploaded-image-1',
          assetType: 'Image',
          contentHash: 'a'.repeat(64),
          width: 1024,
          height: 1024,
          sourceKind: 'asset',
        },
      })
      const selection = await host.queries.getSelection(workflow.id, 'image-1')

      expect(adopted).toMatchObject({ run: { purpose: 'asset_adoption', status: 'succeeded' } })
      expect(selection).toMatchObject({ runId: adopted.run.id, artifactId: adopted.artifact.id })
      expect(reported).toHaveBeenCalledWith(expect.any(Error), adopted.run.id)
    } finally {
      await host.dispose()
    }
  })

  it('redacts an unexpected persistence failure to its fixed Main transaction stage', async () => {
    const directory = await createTemporaryDirectory('canvas-asset-adoption-failure-stage-')
    const workflow = adoptedSourceWorkflow()
    const backingStore = new JsonGenerationStore(directory, () => '2026-08-11T00:00:00.000Z')
    const store = {
      transact: (workflowId: string, operation: Parameters<GenerationStore['transact']>[1]) =>
        backingStore.transact(workflowId, async (unitOfWork) =>
          operation(
            new Proxy(unitOfWork, {
              get: (target, property, receiver) => {
                if (property === 'appendEvents') return async () => Promise.reject(new Error('unredacted-test-detail'))
                const value = Reflect.get(target, property, receiver)
                return typeof value === 'function' ? value.bind(target) : value
              },
            }),
          ),
        ),
    } as GenerationStore

    await expect(
      adoptCanvasAssetOutput(
        {
          commandId: 'adopt-uploaded-image-persistence-stage',
          workflowId: workflow.id,
          nodeId: 'image-1',
          expectedWorkflowRevision: workflow.revision,
          assetId: 'uploaded-image-1',
          mediaKind: 'image',
          contentIdentity: `sha256:${'a'.repeat(64)}`,
          locator: { kind: 'controlled_local', url: 'hoodmagic-image://asset/uploaded-image-1' },
          metadata: {
            assetId: 'uploaded-image-1',
            assetType: 'Image',
            contentHash: 'a'.repeat(64),
            width: 1024,
            height: 1024,
            sourceKind: 'asset',
          },
        },
        {
          assertAccepting: () => undefined,
          clock: { now: () => '2026-08-11T00:00:00.000Z' },
          getWorkflow: async () => workflow,
          ids: { nextId: (scope) => `${scope}-failure-stage` },
          notifyRunUpdated: () => undefined,
          store,
        },
      ),
    ).rejects.toThrow('Canvas asset adoption persistence failed at event_append.')
  })

  it('supersedes existing image versions with the uploaded Asset baseline and retains exact follow_active identity', async () => {
    const directory = await createTemporaryDirectory('canvas-asset-adoption-after-image-versions-')
    const workflow = adoptedSourceWorkflow()
    const sequence = { value: 0 }
    const host = createHost(directory, workflow, sequence)
    const first = succeededImageVersion(workflow, 1)
    const second = succeededImageVersion(workflow, 2)
    const input = {
      commandId: 'adopt-uploaded-image-after-existing-versions',
      workflowId: workflow.id,
      nodeId: 'image-1',
      expectedWorkflowRevision: workflow.revision,
      assetId: 'uploaded-image-1',
      mediaKind: 'image' as const,
      contentIdentity: `sha256:${'a'.repeat(64)}`,
      locator: { kind: 'controlled_local' as const, url: 'hoodmagic-image://asset/uploaded-image-1' },
      metadata: {
        assetId: 'uploaded-image-1',
        assetType: 'Image',
        contentHash: 'a'.repeat(64),
        width: 1024,
        height: 1024,
        mimeType: 'image/png',
        sourceKind: 'asset',
      },
    }

    try {
      await host.adoptReadOnlyProjection(first.run, [first.artifact])
      await host.adoptReadOnlyProjection(second.run, [second.artifact])
      const adopted = await host.adoptCanvasAsset(input)
      const selection = await host.queries.getSelection(workflow.id, 'image-1')
      const target = workflow.nodes.find((node) => node.id === 'video-1')
      if (!target || target.type !== 'video_generation') throw new Error('Expected the primary video generation node.')
      const resolved = await new CanvasGenerationBindingResolver({ queries: host.queries }).resolve(workflow, target)

      expect(adopted.selection).toMatchObject({ runId: adopted.run.id, artifactId: adopted.artifact.id })
      expect(selection).toMatchObject({ runId: adopted.run.id, artifactId: adopted.artifact.id })
      expect(resolved.selections['image-1']).toMatchObject({ runId: adopted.run.id, artifactId: adopted.artifact.id })
      expect(resolved.artifacts[adopted.artifact.id]).toMatchObject({
        runId: adopted.run.id,
        contentIdentity: input.contentIdentity,
      })
    } finally {
      await host.dispose()
    }
  })

  it('persists an uploaded image as the exact follow_active baseline across a SQLite restart', async () => {
    const directory = await createTemporaryDirectory('canvas-asset-adoption-')
    const workflow = adoptedSourceWorkflow()
    const sequence = { value: 0 }
    const input = {
      commandId: 'adopt-uploaded-image-1',
      workflowId: workflow.id,
      nodeId: 'image-1',
      expectedWorkflowRevision: workflow.revision,
      assetId: 'uploaded-image-1',
      mediaKind: 'image' as const,
      contentIdentity: `sha256:${'a'.repeat(64)}`,
      locator: { kind: 'controlled_local' as const, url: 'hoodmagic-image://asset/uploaded-image-1' },
      metadata: {
        assetId: 'uploaded-image-1',
        assetType: 'Image',
        contentHash: 'a'.repeat(64),
        width: 1024,
        height: 1024,
        mimeType: 'image/png',
        sourceKind: 'asset',
      },
    }
    const firstHost = createHost(directory, workflow, sequence)
    let restarted: GenerationRuntimeHost | undefined

    try {
      const adopted = await firstHost.adoptCanvasAsset(input)
      const replayed = await firstHost.adoptCanvasAsset(input)

      expect(adopted).toMatchObject({
        run: { nodeId: 'image-1', purpose: 'asset_adoption', status: 'succeeded' },
        artifact: { origin: 'uploaded_asset', contentIdentity: input.contentIdentity },
        selection: {
          nodeId: 'image-1',
          policy: 'auto_latest_success',
          availability: 'available',
          runId: adopted.run.id,
          artifactId: adopted.artifact.id,
        },
      })
      expect(structuredClone(adopted)).toEqual(adopted)
      expect(replayed).toEqual(adopted)

      const resolver = new CanvasGenerationBindingResolver({ queries: firstHost.queries })
      const target = workflow.nodes.find((node) => node.id === 'video-1')
      if (!target || target.type !== 'video_generation') throw new Error('Expected the primary video generation node.')
      await expect(resolver.resolve(workflow, target)).resolves.toMatchObject({
        diagnostics: [],
        artifacts: {
          [adopted.artifact.id]: {
            artifactId: adopted.artifact.id,
            runId: adopted.run.id,
            contentIdentity: input.contentIdentity,
          },
        },
      })

      await firstHost.dispose()
      restarted = createHost(directory, workflow, sequence)
      const persistedSelection = await restarted.queries.getSelection(workflow.id, 'image-1')
      const persistedRun = await restarted.queries.getRun(adopted.run.id)
      const persistedArtifacts = await restarted.queries.getArtifacts(adopted.run.id)
      const restartedResolver = new CanvasGenerationBindingResolver({ queries: restarted.queries })

      expect(persistedSelection).toMatchObject({ runId: adopted.run.id, artifactId: adopted.artifact.id })
      expect(persistedRun).toMatchObject({ purpose: 'asset_adoption', status: 'succeeded' })
      expect(persistedArtifacts).toEqual([
        expect.objectContaining({ id: adopted.artifact.id, origin: 'uploaded_asset' }),
      ])
      await expect(restartedResolver.resolve(workflow, target)).resolves.toMatchObject({
        diagnostics: [],
        candidates: {
          'image-1': [expect.objectContaining({ artifactId: adopted.artifact.id, runId: adopted.run.id })],
        },
      })
    } finally {
      await firstHost.dispose()
      await restarted?.dispose()
    }
  })

  it('persists a pinned version-one video selection across a SQLite restart while follow_active and pinned edges retain exact artifacts', async () => {
    const directory = await createTemporaryDirectory('canvas-video-version-persistence-')
    const workflow = versionedVideoWorkflow()
    const first = succeededVideoVersion(workflow, 1)
    const second = succeededVideoVersion(workflow, 2)
    const firstHost = createHost(directory, workflow)
    let restarted: GenerationRuntimeHost | undefined

    try {
      await firstHost.adoptReadOnlyProjection(first.run, [first.artifact])
      const firstPinned = await firstHost.pinArtifact({
        type: 'pin_generation_artifact',
        commandId: 'pin-video-version-1-initial',
        workflowId: workflow.id,
        nodeId: 'video-1',
        runId: first.run.id,
        artifactId: first.artifact.id,
        expectedSelectionRevision: 0,
      })
      await firstHost.adoptReadOnlyProjection(second.run, [second.artifact])
      const automatic = await firstHost.resumeAutoSelection({
        type: 'resume_auto_generation_selection',
        commandId: 'resume-video-auto-after-version-2',
        workflowId: workflow.id,
        nodeId: 'video-1',
        expectedSelectionRevision: firstPinned.revision,
      })
      const selectedVersionOne = await firstHost.pinArtifact({
        type: 'pin_generation_artifact',
        commandId: 'pin-video-version-1-after-version-2',
        workflowId: workflow.id,
        nodeId: 'video-1',
        runId: first.run.id,
        artifactId: first.artifact.id,
        expectedSelectionRevision: automatic.revision,
      })

      expect(automatic).toMatchObject({
        policy: 'auto_latest_success',
        runId: second.run.id,
        artifactId: second.artifact.id,
      })
      expect(selectedVersionOne).toMatchObject({ policy: 'pinned', runId: first.run.id, artifactId: first.artifact.id })

      await firstHost.dispose()
      restarted = createHost(directory, workflow)
      const persistedSelection = await restarted.queries.getSelection(workflow.id, 'video-1')
      const target = workflow.nodes.find((node) => node.id === 'video-2')
      if (!target || target.type !== 'video_generation') throw new Error('Expected downstream video generation node.')
      const resolved = await new CanvasGenerationBindingResolver({ queries: restarted.queries }).resolve(
        workflow,
        target,
      )

      expect(persistedSelection).toEqual(selectedVersionOne)
      expect(resolved).toMatchObject({
        diagnostics: [],
        selections: {
          'video-1': { policy: 'pinned', runId: first.run.id, artifactId: first.artifact.id },
        },
        artifacts: {
          [first.artifact.id]: { runId: first.run.id, artifactId: first.artifact.id },
          [second.artifact.id]: { runId: second.run.id, artifactId: second.artifact.id },
        },
      })
    } finally {
      await firstHost.dispose()
      await restarted?.dispose()
    }
  })
})
