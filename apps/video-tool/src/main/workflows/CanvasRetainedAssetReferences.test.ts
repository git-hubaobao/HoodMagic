import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  createPrimaryWorkflow,
  type AssetItem,
  type CanvasCommandEnvelope,
  type CanvasOperation,
  type WorkflowEdge,
} from '@hoodmagic/video-core'
import { frameFixture } from '@hoodmagic/video-core/src/test-support/frameInputsFixture'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as atomicJson from '../persistence/atomicJson'
import type { CanvasFrameInputValidationDependencies } from './CanvasFrameInputValidation'
import { retainedCanvasAssetReferencePath } from './CanvasRetainedAssetReferences'
import { getWorkflowFilePath } from './workflowRepositorySupport'
import { WorkflowRepository } from './workflowRepository'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function fixture(acceptEdge = true, canvasMutationBatch = true) {
  const parent = resolve('../../tmp/retained-asset-references')
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'ordinary-'))
  cleanups.push(() => rm(directory, { recursive: true, force: true }))
  const assets = new Map<string, AssetItem>()
  for (const suffix of ['A', 'B', 'C']) {
    const bytes = await sharp({
      create: {
        width: 2,
        height: 2,
        channels: 4,
        background: suffix === 'A' ? '#ff0000' : suffix === 'B' ? '#0000ff' : '#00ff00',
      },
    })
      .png()
      .toBuffer()
    const localFilePath = join(directory, `${suffix}.png`)
    await writeFile(localFilePath, bytes)
    assets.set(`asset-${suffix}`, {
      id: `asset-${suffix}`,
      name: suffix,
      assetType: 'Image',
      status: 'Active',
      assetUrl: `asset://asset-${suffix}`,
      localFilePath,
      mimeType: 'image/png',
      contentHash: createHash('sha256').update(bytes).digest('hex'),
      sizeBytes: bytes.length,
    })
  }
  const dependencies: CanvasFrameInputValidationDependencies = {
    getRun: async () => undefined,
    getArtifacts: async () => [],
    getAsset: vi.fn(async (id) => assets.get(id)),
    verifyAssetIdentity: vi.fn(async (_workflowId, id) => {
      const path = assets.get(id)?.localFilePath
      return path
        ? `sha256:${createHash('sha256')
            .update(await readFile(path))
            .digest('hex')}`
        : undefined
    }),
    verifyArtifactIdentity: async () => undefined,
    validateTargetReferences: vi.fn(async () => undefined),
  }
  const initial = createPrimaryWorkflow('retained-reference-review')
  const target = frameFixture().nodes.find((node) => node.type === 'video_generation')
  if (!target || target.type !== 'video_generation') throw Error('Frame fixture target missing.')
  target.data.generationMode = 'first_frame'
  target.data.frameInputs = { version: 1, slots: [] }
  initial.nodes = [
    {
      id: 'source',
      type: 'image_asset',
      position: { x: 0, y: 0 },
      data: { assetId: 'asset-A', assetUrl: 'asset://asset-A', name: 'A', status: 'Active', namespace: 'hoodmagic' },
    },
    target,
    {
      id: 'other-source',
      type: 'image_asset',
      position: { x: 200, y: 0 },
      data: {
        assetId: 'asset-C',
        assetUrl: 'asset://asset-C',
        name: 'Other',
        status: 'Active',
        namespace: 'hoodmagic',
      },
    },
    { ...structuredClone(target), id: 'other-target' },
  ]
  initial.edges = []
  const open = () =>
    new WorkflowRepository({ dataDirectory: directory, frameInputValidation: dependencies, canvasMutationBatch })
  let repository = open()
  await repository.getPrimaryWorkflow(initial.projectId, () => initial)
  const command = async (id: string, operations: readonly CanvasOperation[]) => {
    const current = await repository.getWorkflow(initial.id)
    return repository.applyCanvasCommand({
      commandId: id,
      workflowId: current.id,
      expectedGraphRevision: current.revision,
      operations,
    })
  }
  const edge: WorkflowEdge = {
    id: 'fixed-A',
    sourceNodeId: 'source',
    targetNodeId: target.id,
    sourceHandle: 'image',
    targetHandle: 'referenceImages',
    order: 0,
    binding: { mode: 'asset', sourceNodeId: 'source', assetId: 'asset-A' },
  }
  if (acceptEdge) {
    await command('accept-fixed-A', [
      { type: 'connect_edges', edges: [edge] },
      {
        type: 'replace_nodes',
        nodes: [
          {
            ...target,
            data: {
              ...target.data,
              frameInputs: {
                version: 1,
                slots: [
                  {
                    role: 'first_frame',
                    edgeId: edge.id,
                    sourceNodeId: 'source',
                    source: { kind: 'asset', assetId: 'asset-A' },
                  },
                ],
              },
            },
          },
        ],
      },
    ])
  }
  const replace = async () => {
    const source = (await repository.getWorkflow(initial.id)).nodes.find((node) => node.id === 'source')
    if (!source || source.type !== 'image_asset') throw Error('Asset fixture source missing.')
    return command('replace-A-with-B', [
      {
        type: 'replace_nodes',
        nodes: [
          {
            ...source,
            data: { ...source.data, assetId: 'asset-B', assetUrl: 'asset://asset-B', name: 'B' },
          },
        ],
      },
    ])
  }
  return {
    directory,
    assets,
    dependencies,
    initial,
    edge,
    open,
    command,
    replace,
    apply: (command: CanvasCommandEnvelope) => repository.applyCanvasCommand(command),
    workflowPath: getWorkflowFilePath(repository.workflowsDirectory, initial.id),
    workflow: () => repository.getWorkflow(initial.id),
    restart: () => {
      repository = open()
    },
    remove: (id = 'remove-fixed-A') => command(id, [{ type: 'disconnect_edges', edgeIds: [edge.id] }]),
    restore: (id = 'undo-remove-fixed-A', restored = edge) =>
      command(id, [{ type: 'connect_edges', edges: [restored] }]),
  }
}

describe('durable Main proof of accepted fixed asset references on ordinary Canvas', () => {
  it.each([true, false])(
    'keeps fixed A through A→B replacement, remove, undo/redo and reopening without imported proof, batch=%s',
    async (canvasMutationBatch) => {
      const f = await fixture(true, canvasMutationBatch)
      const accepted = await f.workflow()
      const replaced = await f.replace()
      expect(replaced.workflow.edges).toEqual([f.edge])
      await f.remove()
      const restored = await f.restore()
      expect(restored.workflow.edges).toEqual([f.edge])
      expect(restored.workflow.nodes.find((node) => node.id === 'source')?.data).toMatchObject({ assetId: 'asset-B' })
      expect(restored.workflow.nodes.find((node) => node.id === 'video')?.data).toMatchObject({
        frameInputs: {
          version: 1,
          slots: [
            {
              source: { kind: 'asset', assetId: 'asset-A' },
              contentIdentity: `sha256:${f.assets.get('asset-A')?.contentHash}`,
            },
          ],
        },
      })
      await f.remove('redo-remove-fixed-A')
      f.restart()
      expect((await f.workflow()).edges).toEqual([])
      const reordered = { ...f.edge, order: 1 }
      const other: WorkflowEdge = {
        ...f.edge,
        id: 'other-edge',
        sourceNodeId: 'other-source',
        binding: { mode: 'asset', sourceNodeId: 'other-source', assetId: 'asset-C' },
      }
      const afterRestart = await f.command('undo-after-reopen', [{ type: 'connect_edges', edges: [other, reordered] }])
      expect(afterRestart.workflow.edges).toEqual([other, reordered])
      expect(afterRestart.workflow.nodes.find((node) => node.id === 'source')?.data).toMatchObject({
        assetId: 'asset-B',
      })
      expect(afterRestart.workflow.nodes.find((node) => node.type === 'video_generation')?.data.frameInputs).toEqual(
        accepted.nodes.find((node) => node.type === 'video_generation')?.data.frameInputs,
      )
      expect(f.dependencies.validateTargetReferences).toHaveBeenCalled()
      expect(await readdir(join(f.directory, 'workflows'))).toContain('reference-history')
      expect((await readdir(join(f.directory, 'workflows'))).filter((name) => name.endsWith('.json'))).not.toContain(
        'reference-history.json',
      )
    },
  )

  it.each([
    'edge-id',
    'source',
    'binding-source',
    'target',
    'output-role',
    'media',
    'source-type',
    'target-type',
    'hash',
  ] as const)('rejects restored evidence with a changed %s and leaves the graph untouched', async (variant) => {
    const f = await fixture()
    await f.replace()
    await f.remove()
    const before = await f.workflow()
    const edge = structuredClone(f.edge)
    const operations: CanvasOperation[] = []
    if (variant === 'edge-id') edge.id = 'unaccepted-edge'
    if (variant === 'source') {
      edge.sourceNodeId = 'other-source'
      edge.binding = { mode: 'asset', sourceNodeId: 'other-source', assetId: 'asset-A' }
    }
    if (variant === 'binding-source') edge.binding = { mode: 'asset', sourceNodeId: 'other-source', assetId: 'asset-A' }
    if (variant === 'target') edge.targetNodeId = 'other-target'
    if (variant === 'output-role')
      edge.binding = { mode: 'asset', sourceNodeId: 'source', assetId: 'asset-A', outputRole: 'different-output' }
    if (variant === 'media') {
      edge.sourceHandle = 'video'
      edge.targetHandle = 'referenceVideos'
    }
    if (variant === 'source-type' || variant === 'target-type') {
      const replacement = frameFixture().nodes.find((node) => node.type === 'image_generation')
      if (!replacement) throw Error('Generation fixture missing.')
      operations.push({
        type: 'replace_nodes',
        nodes: [{ ...replacement, id: variant === 'source-type' ? 'source' : 'video' }],
      })
    }
    if (variant === 'hash') {
      const a = f.assets.get('asset-A'),
        b = f.assets.get('asset-B')
      if (!a?.localFilePath || !b?.localFilePath) throw Error('Original fixture missing.')
      await writeFile(a.localFilePath, await readFile(b.localFilePath))
    }
    operations.push({ type: 'connect_edges', edges: [edge] })
    await expect(f.command(`forged-${variant}`, operations)).rejects.toBeInstanceOf(Error)
    expect(await f.workflow()).toEqual(before)
  })

  it.each(['missing', 'inactive', 'wrong-media', 'unverified'] as const)(
    'does not capture %s originals as recovery permission, while keeping the old edge removable',
    async (variant) => {
      const f = await fixture()
      const original = f.assets.get('asset-A')
      if (!original) throw Error('Original fixture missing.')
      if (variant === 'missing') f.assets.set(original.id, { ...original, originalAvailability: 'missing' })
      if (variant === 'inactive') f.assets.set(original.id, { ...original, status: 'Failed' })
      if (variant === 'wrong-media') f.assets.set(original.id, { ...original, assetType: 'Video' })
      if (variant === 'unverified') vi.mocked(f.dependencies.verifyAssetIdentity).mockResolvedValue(undefined)
      await f.replace()
      await f.remove()
      await expect(readFile(retainedCanvasAssetReferencePath(f.workflowPath))).rejects.toMatchObject({ code: 'ENOENT' })
      f.assets.set(original.id, original)
      vi.mocked(f.dependencies.verifyAssetIdentity).mockImplementation(async (_workflowId, id) => {
        const path = f.assets.get(id)?.localFilePath
        return path
          ? `sha256:${createHash('sha256')
              .update(await readFile(path))
              .digest('hex')}`
          : undefined
      })
      await expect(f.restore()).rejects.toMatchObject({ rejection: { code: 'canvas_reference_invalid' } })
    },
  )

  it('still rejects an unavailable original and target model capability even with an exact accepted proof', async () => {
    const f = await fixture()
    await f.replace()
    await f.remove()
    const before = await f.workflow()
    const original = f.assets.get('asset-A')
    if (!original) throw Error('Original fixture missing.')
    f.assets.set(original.id, { ...original, originalAvailability: 'missing' })
    await expect(f.restore('missing-original')).rejects.toMatchObject({
      rejection: { code: 'canvas_reference_invalid' },
    })
    f.assets.set(original.id, original)
    const modelCheck = vi.mocked(f.dependencies.validateTargetReferences)
    if (!modelCheck) throw Error('Target capability validator missing.')
    modelCheck.mockRejectedValueOnce(
      Object.assign(Error('Model does not accept image references.'), {
        code: 'canvas_reference_invalid',
        nodeId: 'video',
      }),
    )
    await expect(f.restore('unsupported-model')).rejects.toMatchObject({
      rejection: { code: 'canvas_reference_invalid', edgeId: 'fixed-A' },
    })
    expect(await f.workflow()).toEqual(before)
    await expect(f.restore('supported-model')).resolves.toMatchObject({ workflow: { edges: [f.edge] } })
  })

  it('never grants a new unaccepted A request or a Renderer-supplied proof any recovery authority', async () => {
    const f = await fixture(false)
    await f.replace()
    const before = await f.workflow()
    const fakeProof = {
      source: { id: 'source', type: 'image_asset' },
      target: { id: 'video', type: 'video_generation' },
      edge: f.edge,
      contentIdentity: `sha256:${f.assets.get('asset-A')?.contentHash}`,
    }
    await expect(
      f.apply({
        commandId: 'renderer-proof',
        workflowId: before.id,
        expectedGraphRevision: before.revision,
        operations: [{ type: 'connect_edges', edges: [f.edge] }],
        retainedReferences: [fakeProof],
      } as CanvasCommandEnvelope),
    ).rejects.toBeInstanceOf(Error)
    await expect(f.restore('unaccepted-A')).rejects.toMatchObject({ rejection: { code: 'canvas_reference_invalid' } })
    expect(await f.workflow()).toEqual(before)
    await expect(readFile(retainedCanvasAssetReferencePath(f.workflowPath))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('retains only a real old edge if the subsequent graph write fails, then recovers normally', async () => {
    const f = await fixture()
    const before = await f.workflow()
    const realWrite = atomicJson.atomicWriteJson
    const failingWrite = vi.spyOn(atomicJson, 'atomicWriteJson').mockImplementation(async (path, value) => {
      if (path === f.workflowPath) throw Error('Injected graph write failure after proof persistence.')
      await realWrite(path, value)
    })
    await expect(f.remove()).rejects.toMatchObject({ rejection: { code: 'canvas_persistence_failed' } })
    expect(await f.workflow()).toEqual(before)
    const history = JSON.parse(await readFile(retainedCanvasAssetReferencePath(f.workflowPath), 'utf8'))
    const { order: _order, ...exactEdge } = f.edge
    expect(history.references).toEqual([
      {
        source: { id: 'source', type: 'image_asset' },
        target: { id: 'video', type: 'video_generation' },
        edge: exactEdge,
        contentIdentity: `sha256:${f.assets.get('asset-A')?.contentHash}`,
      },
    ])
    failingWrite.mockRestore()
    await f.replace()
    await f.remove('retry-remove')
    f.restart()
    await expect(f.restore()).resolves.toMatchObject({ workflow: { edges: [f.edge] } })
  })

  it('rejects sidecar evidence belonging to a different workflow owner', async () => {
    const f = await fixture()
    await f.replace()
    await f.remove()
    const before = await f.workflow()
    const path = retainedCanvasAssetReferencePath(f.workflowPath)
    const history = JSON.parse(await readFile(path, 'utf8'))
    history.workflowId = 'foreign-workflow'
    await writeFile(path, JSON.stringify(history))
    await expect(f.restore()).rejects.toMatchObject({ rejection: { code: 'canvas_persistence_failed' } })
    expect(await f.workflow()).toEqual(before)
  })
})
