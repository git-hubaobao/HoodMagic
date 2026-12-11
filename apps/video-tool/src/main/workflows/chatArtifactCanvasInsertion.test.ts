import { mkdir, mkdtemp, readFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { toImageArtifactPublicDto } from '@hoodmagic/image-core'
import { createPrimaryWorkflow, reduceCanvasOperations, sanitizeWorkflowDocument } from '@hoodmagic/video-core'
import sharp from 'sharp'
import { expect, it, vi } from 'vitest'
import { addedCanvasGraphBatch } from '../../renderer/src/features/canvas/application/canvasSemanticOperations'
import { applyInsertImageArtifactCommand } from '../../renderer/src/workflow/canvasCommandModel'
import { ImageArtifactStore } from '../images/imageArtifactStore'
import { ImageReferenceStagingService } from '../images/imageReferenceStagingService'
import { validateCanvasImageArtifactInsertion } from './validateCanvasImageArtifactInsertion'
import { WorkflowRepository } from './workflowRepository'
import type { WorkflowRunnerContext } from './workflowRunnerContext'
import { resolveImageArtifactReference } from './workflowRunnerImageReferences'

it('inserts a real redacted Chat artifact into Canvas and resolves its Main-owned identity', async () => {
  const temporaryRoot = fileURLToPath(new URL('../../../../../tmp/', import.meta.url))
  await mkdir(temporaryRoot, { recursive: true })
  const directory = await mkdtemp(join(temporaryRoot, 'chat-canvas-insertion-'))
  const bytes = await sharp({ create: { width: 1370, height: 1148, channels: 3, background: '#123456' } })
    .png()
    .toBuffer()
  const artifact = await new ImageArtifactStore({ directory }).persist(
    'task',
    0,
    { b64Json: bytes.toString('base64') },
    {
      kind: 'fixed',
      mode: 'generation',
      expected: { width: 1536, height: 2048 },
    },
  )
  const publicArtifact = toImageArtifactPublicDto(artifact, `hoodmagic-image://artifact/${artifact.id}`)
  expect(publicArtifact).not.toHaveProperty('contentHash')
  expect(publicArtifact).not.toHaveProperty('contentIdentity')
  expect(publicArtifact).not.toHaveProperty('filePath')
  const workflow = createPrimaryWorkflow('canvas', '2026-09-10T00:00:00.000Z')
  const next = applyInsertImageArtifactCommand(
    workflow,
    {
      type: 'insert_image_artifact',
      source: { kind: 'image_artifact', artifactId: artifact.id },
      position: { x: 500, y: 400 },
    },
    [publicArtifact],
  )
  const inserted = next.nodes.at(-1)!
  const operations = addedCanvasGraphBatch(workflow, next, [inserted.id], [])
  const repository = new WorkflowRepository({ dataDirectory: join(directory, 'data') })
  const storedWorkflow = await repository.getPrimaryWorkflow('canvas')
  const command = {
    commandId: 'local-chat-artifact-insert',
    workflowId: storedWorkflow.id,
    expectedGraphRevision: storedWorkflow.revision,
    operations,
  }
  const staging = new ImageReferenceStagingService({
    directory: join(directory, 'references'),
    artifactDirectory: directory,
    lookupArtifact: async (id) => (id === artifact.id ? artifact : undefined),
    readArtifact: (owned) => readFile(owned.filePath),
  })
  await validateCanvasImageArtifactInsertion(command, {
    lookupArtifact: async () => artifact,
    readOwnedArtifact: (owned) => staging.readOwnedArtifact(owned),
  })
  const saved = await repository.applyCanvasCommand(command)
  const restarted = new WorkflowRepository({ dataDirectory: join(directory, 'data') })
  expect((await restarted.getPrimaryWorkflow('canvas')).nodes).toEqual(saved.workflow.nodes)
  const durableNode = saved.workflow.nodes.find((candidate) => candidate.type === 'image_result')!
  const undone = await restarted.applyCanvasCommand({
    commandId: 'undo-local-chat-insert',
    workflowId: saved.workflow.id,
    expectedGraphRevision: saved.graphRevision,
    operations: [{ type: 'remove_nodes', nodeIds: [durableNode.id] }],
  })
  const redone = await restarted.applyCanvasCommand({
    commandId: 'redo-local-chat-insert',
    workflowId: saved.workflow.id,
    expectedGraphRevision: undone.graphRevision,
    operations: [{ type: 'restore_nodes', nodes: [durableNode], insertAt: saved.workflow.nodes.length - 1 }],
  })
  expect(redone.workflow.nodes).toEqual(saved.workflow.nodes)
  await expect(
    validateCanvasImageArtifactInsertion(command, {
      lookupArtifact: async () => undefined,
      readOwnedArtifact: (owned) => staging.readOwnedArtifact(owned),
    }),
  ).rejects.toMatchObject({ code: 'image_artifact_missing' })
  const reduced = reduceCanvasOperations(workflow, operations).workflow
  expect(reduced).toEqual(next)
  const forged = structuredClone(reduced)
  const forgedNode = forged.nodes.at(-1)!
  if (forgedNode.type !== 'image_result' || !('snapshot' in forgedNode.data)) throw new Error('Expected image snapshot')
  ;(forgedNode.data.snapshot as unknown as Record<string, unknown>).filePath = 'C:/private/forged.png'
  expect(sanitizeWorkflowDocument(forged)).toBeUndefined()
  const wrongSource = structuredClone(reduced)
  const wrongNode = wrongSource.nodes.at(-1)!
  if (wrongNode.type !== 'image_result' || !('source' in wrongNode.data)) throw new Error('Expected source')
  wrongNode.data.source = { kind: 'image_artifact', artifactId: 'other-artifact' }
  expect(sanitizeWorkflowDocument(wrongSource)).toBeUndefined()
  const restored = sanitizeWorkflowDocument(JSON.parse(JSON.stringify(reduced)))!
  const node = restored.nodes.find((candidate) => candidate.id === inserted.id)!
  expect(node).toMatchObject({ type: 'image_result', data: { snapshot: { width: 1370, height: 1148 } } })
  const getImageArtifact = vi.fn(async () => artifact)
  const context = {
    imageCoordinator: {},
    imageStagingService: {},
    imageDownload: {},
    imageValidate: {},
    getImageArtifact,
  } as unknown as WorkflowRunnerContext
  const reference = await resolveImageArtifactReference(
    context,
    restored,
    node.id,
    { kind: 'image_artifact', artifactId: artifact.id },
    0,
  )
  expect(getImageArtifact).toHaveBeenCalledWith(artifact.id)
  expect(reference).toMatchObject({
    kind: 'artifact',
    artifact: { width: 1370, height: 1148, contentHash: artifact.contentHash },
  })
  expect(await readFile(artifact.filePath)).toEqual(bytes)
  getImageArtifact.mockResolvedValueOnce({ ...artifact, id: 'wrong-identity' })
  await expect(
    resolveImageArtifactReference(context, restored, node.id, { kind: 'image_artifact', artifactId: artifact.id }, 0),
  ).rejects.toThrow('exact identity')
  await rename(artifact.filePath, join(directory, 'unavailable-fixture.png'))
  await expect(
    validateCanvasImageArtifactInsertion(command, {
      lookupArtifact: async () => artifact,
      readOwnedArtifact: (owned) => staging.readOwnedArtifact(owned),
    }),
  ).rejects.toThrow()
})
