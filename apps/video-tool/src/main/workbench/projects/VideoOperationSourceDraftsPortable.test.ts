import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createAcceptedGenerationRun, type GenerationArtifact } from '@hoodmagic/generation-core'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import {
  createPrimaryWorkflow,
  encodeWorkflowAssetMention,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import {
  PORTABLE_CANVAS_SCHEMA,
  PORTABLE_PROJECT_DOCUMENTS,
  PORTABLE_PROJECT_FORMAT,
  PORTABLE_PROJECT_VERSION,
  type PortableProjectBundle,
} from '../../../shared/workbench/portableProject'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { ManagedContentStore } from '../library/ManagedContentStore'
import { CanvasProjectCollector, type ProjectAttachmentCapture } from './CanvasProjectCollector'
import {
  allocateProjectIdentities,
  remapPortableProject,
  validatePortableReferenceClosure,
} from './PortableProjectIdentityMap'
import { parsePortableCanvas } from './PortableProjectValidation'

const revision = 'a'.repeat(64),
  documentId = 'b'.repeat(64)
const prompt = `literal original-A {{hoodmagic:material-ref:annotation-entry}} 修复主体 ${encodeWorkflowAssetMention('ordinary-A')}`
const archive = {
  generationMode: 'edit' as const,
  primarySource: { kind: 'asset' as const, assetId: 'original-A' },
  prompt,
  annotationDocument: { id: documentId, version: 1, sourceRevision: revision },
  annotationPrompt: {
    schemaVersion: 1 as const,
    bindings: [
      {
        bindingId: 'annotation-entry',
        entryId: 'entry',
        frameId: 'frame-old',
        sourceRevision: revision,
        timestamp: 1.25,
      },
    ],
  },
  editRange: { startSeconds: 1, endSeconds: 3 },
}
function bundleFixture(): PortableProjectBundle {
  const node: WorkflowVideoGenerationNode = {
    id: 'editor',
    type: 'video_generation',
    position: { x: 0, y: 0 },
    data: {
      label: 'Editor',
      prompt: 'Current B only',
      generationMode: 'edit',
      primarySource: { kind: 'asset', assetId: 'original-B' },
      resolution: '720p',
      ratio: 'adaptive',
      duration: -1,
      generateAudio: false,
      enableWebSearch: false,
      watermark: false,
      returnLastFrame: false,
    },
  }
  Object.assign(node.data, {
    videoOperationSourceDrafts: { 'renderer-key-with-old-identity': structuredClone(archive) },
  })
  return {
    manifest: {
      format: PORTABLE_PROJECT_FORMAT,
      formatVersion: PORTABLE_PROJECT_VERSION,
      packageId: 'source-archives',
      title: 'Source drafts',
      createdAt: '2026-10-12T00:00:00.000Z',
      producerVersion: 'test',
      canvasSchema: PORTABLE_CANVAS_SCHEMA,
      documents: PORTABLE_PROJECT_DOCUMENTS,
      files: [],
      externalDependencies: [],
      runtimeBindingHints: [],
    },
    canvas: {
      schema: PORTABLE_CANVAS_SCHEMA,
      name: 'Archives',
      viewport: { x: 0, y: 0, zoom: 1 },
      nodes: [node],
      edges: [],
      groups: [],
    },
    results: [],
    materials: ['original-A', 'original-B', 'ordinary-A'].map((id) => ({
      id,
      name: id,
      mediaKind: id === 'ordinary-A' ? ('image' as const) : ('video' as const),
      content: {
        kind: 'managed' as const,
        contentId: `content-${id}`,
        sha256: revision,
        mimeType: id === 'ordinary-A' ? 'image/png' : 'video/mp4',
        sizeBytes: 10,
      },
    })),
    inputs: [
      {
        kind: 'video_annotation',
        inputId: documentId,
        name: 'Annotation',
        content: {
          kind: 'managed',
          contentId: 'annotation-content',
          sha256: 'c'.repeat(64),
          mimeType: 'application/json',
          sizeBytes: 10,
        },
        descriptor: { sourceAssetId: 'original-A' },
      },
    ],
  }
}

describe('portable source-owned video prompt archives', () => {
  it('preserves inactive source archives through strict portable JSON parsing', () => {
    const bundle = bundleFixture()
    expect(parsePortableCanvas(JSON.parse(JSON.stringify(bundle.canvas)))).toEqual(bundle.canvas)
  })
  it('remaps archived source/document/ordinary mentions and installed frame identity without rewriting literal text or current state', () => {
    const bundle = bundleFixture(),
      before = structuredClone(bundle)
    let sequence = 0
    const ids = allocateProjectIdentities(bundle, () => `copy-${++sequence}`)
    const remappedBindings = {
      ...archive.annotationPrompt,
      bindings: [{ ...archive.annotationPrompt.bindings[0]!, frameId: 'installed-frame-A' }],
    }
    const mapped = remapPortableProject(bundle, ids, {
      annotation: (_old, newId, previous) => ({ ...previous, id: newId, version: 2 }),
      annotationPrompt: (oldId) => {
        expect(oldId).toBe(documentId)
        return remappedBindings
      },
    })
    const node = mapped.canvas.nodes[0]!
    const mappedKey = JSON.stringify(['edit', { kind: 'asset', assetId: ids.materials['original-A'] }])
    expect(node).toMatchObject({
      data: {
        prompt: 'Current B only',
        primarySource: { kind: 'asset', assetId: ids.materials['original-B'] },
        videoOperationSourceDrafts: {
          [mappedKey]: {
            generationMode: 'edit',
            primarySource: { kind: 'asset', assetId: ids.materials['original-A'] },
            annotationDocument: { id: ids.annotations[documentId], version: 2, sourceRevision: revision },
            annotationPrompt: remappedBindings,
            editRange: archive.editRange,
            prompt: `literal original-A {{hoodmagic:material-ref:annotation-entry}} 修复主体 ${encodeWorkflowAssetMention(ids.materials['ordinary-A']!)}`,
          },
        },
      },
    })
    expect(bundle).toEqual(before)
  })
  it('refuses a live unpromoted original inside an inactive archive instead of silently exporting unusable identities', () => {
    const bundle = bundleFixture(),
      node = bundle.canvas.nodes[0]!
    Object.assign(node.data, {
      videoOperationSourceDrafts: {
        key: {
          ...archive,
          primarySource: { kind: 'generation_artifact', runId: 'old-run', artifactId: 'old-artifact' },
        },
      },
    })
    expect(() => validatePortableReferenceClosure(bundle)).toThrow('included original')
  })
  it.each(['asset', 'generation_artifact', 'video_task'] as const)(
    'collects an inactive %s source and its annotation/frame/ordinary-image originals without replacing active B',
    async (sourceKind) => {
      const parent = resolve('../../tmp/video-source-archives')
      await mkdir(parent, { recursive: true })
      const root = await mkdtemp(join(parent, 'collector-'))
      const store = new SqliteGenerationRepository(join(root, 'generation.sqlite'))
      try {
        const video = Buffer.alloc(32)
        video.writeUInt32BE(24, 0)
        video.write('ftypisom', 4)
        video.write('isom', 16)
        video.writeUInt32BE(8, 24)
        video.write('mdat', 28)
        const image = Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          'base64',
        )
        const sourcePath = join(root, 'original.mp4'),
          imagePath = join(root, 'frame.png')
        await writeFile(sourcePath, video)
        await writeFile(imagePath, image)
        const sourceRevision = createHash('sha256').update(video).digest('hex')
        const workflow = createPrimaryWorkflow('source-archive-roundtrip')
        const node = structuredClone(bundleFixture().canvas.nodes[0]!) as WorkflowVideoGenerationNode
        const producer = { ...structuredClone(node), id: 'source-producer' }
        delete producer.data.videoOperationSourceDrafts
        delete producer.data.primarySource
        producer.data.generationMode = 'text_only'
        workflow.nodes = [node, producer]
        workflow.edges = []
        const data = createDefaultVideoToolData(),
          now = workflow.createdAt
        data.workspaceItems = [
          {
            id: workflow.projectId,
            title: workflow.name,
            kind: 'canvas',
            workflowOwnerId: workflow.projectId,
            createdAt: now,
            updatedAt: now,
            sortOrder: 0,
          },
        ]
        data.assetCache.items = ['original-A', 'original-B', 'ordinary-A'].map((id) => ({
          id,
          name: id,
          assetType: id === 'ordinary-A' ? ('Image' as const) : ('Video' as const),
          status: 'Active',
          sourceType: 'local_file',
          libraryKind: 'local',
          localFilePath: id === 'ordinary-A' ? imagePath : sourcePath,
          assetUrl: `hoodmagic-media://asset/${id}`,
        }))
        const run = {
          ...createAcceptedGenerationRun(
            {
              type: 'start_generation',
              commandId: 'command-source-A',
              workflowId: workflow.id,
              nodeId: producer.id,
              mediaKind: 'video',
              inputSnapshot: {},
              configurationSnapshot: {},
              submittedBy: 'user',
              expectedNodeRevision: 0,
            },
            1,
            { clock: { now: () => now }, ids: { nextId: () => 'run-source-A' } },
          ),
          status: 'succeeded' as const,
          artifactIds: ['artifact-source-A'],
        }
        const artifact: GenerationArtifact = {
          id: 'artifact-source-A',
          runId: run.id,
          workflowId: workflow.id,
          nodeId: producer.id,
          mediaKind: 'video',
          availability: 'available',
          role: 'primary',
          outputIndex: 0,
          isPrimary: true,
          origin: 'provider_generation',
          locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/artifact-source-A' },
          contentIdentity: `sha256:${sourceRevision}`,
          metadata: {},
          createdAt: now,
        }
        const archived = structuredClone(archive)
        const primarySource =
          sourceKind === 'asset'
            ? archived.primarySource
            : sourceKind === 'video_task'
              ? { kind: 'video_task' as const, taskId: 'task-source-A' }
              : { kind: 'generation_artifact' as const, runId: run.id, artifactId: artifact.id }
        node.data.videoOperationSourceDrafts = { 'old-source-key': { ...archived, primarySource } }
        const captureInput = vi.fn(
          async (_kind: string, _id: string, descriptor: unknown): Promise<ProjectAttachmentCapture> => {
            const sourceAssetId = (descriptor as { source: { assetId: string } }).source.assetId
            return {
              source: {
                kind: 'text',
                text: JSON.stringify({ schemaVersion: 2, sourceRevision, frames: [] }),
                name: 'annotation.json',
                format: 'plain',
              },
              descriptor: { sourceAssetId },
              additional: [
                {
                  inputId: 'archived-frame-original',
                  name: 'frame.png',
                  source: { kind: 'file', filePath: imagePath, name: 'frame.png' },
                  descriptor: {},
                },
              ],
            }
          },
        )
        const collector = new CanvasProjectCollector({
          dataDirectory: root,
          store,
          managed: new ManagedContentStore(root, store),
          readData: async () => data,
          getWorkflow: async () => workflow,
          getProjection: async () => ({
            watermark: 1,
            runs: sourceKind === 'generation_artifact' ? [run] : [],
            artifacts: sourceKind === 'generation_artifact' ? [artifact] : [],
            selections: [],
          }),
          resolveArtifact: async () => ({
            kind: 'file',
            filePath: sourcePath,
            name: 'original.mp4',
            expectedHash: sourceRevision,
          }),
          resolveVideoTask: async () => ({ kind: 'file', filePath: sourcePath, name: 'original.mp4' }),
          resolveImageArtifact: vi.fn(),
          captureInput,
        })
        const before = structuredClone(workflow)
        const collected = await collector.collect({
          workspaceItemId: workflow.projectId,
          expectedRevision: workflow.revision,
          operationId: `archive-${sourceKind}`,
        })
        const exported = collected.bundle.canvas.nodes[0]!
        if (exported.type !== 'video_generation') throw Error('Expected video editor')
        const drafts = Object.entries(exported.data.videoOperationSourceDrafts!)
        expect(drafts).toHaveLength(1)
        const [key, draft] = drafts[0]!
        expect(draft.primarySource?.kind).toBe('asset')
        if (draft.primarySource?.kind !== 'asset') throw Error('Expected included original')
        expect(key).toBe(JSON.stringify(['edit', draft.primarySource]))
        expect(draft).toMatchObject({
          prompt: archive.prompt,
          annotationDocument: archive.annotationDocument,
          annotationPrompt: archive.annotationPrompt,
          editRange: archive.editRange,
        })
        expect(exported.data.prompt).toBe('Current B only')
        expect(exported.data.primarySource).toEqual({ kind: 'asset', assetId: 'original-B' })
        expect(exported.data.annotationPrompt).toBeUndefined()
        expect(collected.bundle.materials.map((material) => material.id)).toEqual(
          expect.arrayContaining([draft.primarySource.assetId, 'original-B', 'ordinary-A']),
        )
        expect(collected.bundle.materials.every((material) => material.content.kind === 'managed')).toBe(true)
        expect(collected.bundle.inputs).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              kind: 'video_annotation',
              inputId: documentId,
              descriptor: { sourceAssetId: draft.primarySource.assetId },
              content: expect.objectContaining({ kind: 'managed' }),
            }),
            expect.objectContaining({ kind: 'image', inputId: 'archived-frame-original' }),
          ]),
        )
        expect(captureInput).toHaveBeenCalledOnce()
        expect(collected.bundle.manifest.externalDependencies).toEqual([])
        expect(parsePortableCanvas(JSON.parse(JSON.stringify(collected.bundle.canvas)))).toEqual(
          collected.bundle.canvas,
        )
        expect(() => validatePortableReferenceClosure(collected.bundle)).not.toThrow()
        const ids = allocateProjectIdentities(collected.bundle)
        const mapped = remapPortableProject(collected.bundle, ids).canvas.nodes[0]!
        if (mapped.type !== 'video_generation') throw Error('Expected mapped editor')
        const mappedDraft = Object.values(mapped.data.videoOperationSourceDrafts!)[0]!
        expect(mappedDraft.primarySource).toEqual({
          kind: 'asset',
          assetId: ids.materials[draft.primarySource.assetId],
        })
        expect(mappedDraft.annotationDocument?.id).toBe(ids.annotations[documentId])
        expect(mappedDraft.annotationPrompt).toEqual(archive.annotationPrompt)
        expect(mappedDraft.prompt).toBe(
          `literal original-A {{hoodmagic:material-ref:annotation-entry}} 修复主体 ${encodeWorkflowAssetMention(ids.materials['ordinary-A']!)}`,
        )
        expect(workflow).toEqual(before)
      } finally {
        await store.close()
      }
    },
  )
})
