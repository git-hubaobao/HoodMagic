import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createAcceptedGenerationRun, type GenerationArtifact } from '@hoodmagic/generation-core'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import {
  type AssetItem,
  createPrimaryWorkflow,
  type WorkflowVideoGenerationNode,
  workflowExecutionInputEdges,
} from '@hoodmagic/video-core'
import { frameFixture } from '@hoodmagic/video-core/src/test-support/frameInputsFixture'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { ManagedContentStore, managedContentUrl } from '../library/ManagedContentStore'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import { CanvasProjectCollector } from './CanvasProjectCollector'
import { ImportedCanvasResultService } from './ImportedCanvasResultService'
import { allocateProjectIdentities, remapPortableProject } from './PortableProjectIdentityMap'
import { portableCanvasAsWorkflow, validateStagedPortableProject } from './PortableProjectValidation'
import { stageProjectContainer } from './ProjectContainerReader'
import { writeProjectContainer } from './ProjectContainerWriter'

describe('actual frame project collection, files, import identity and execution', () => {
  it.each(['folder', 'zip', 'disconnected'] as const)(
    'preserves selected exact frames through %s and leaves C outputless',
    async (format) => {
      const parent = resolve('..', '..', 'tmp', 'frame')
      await mkdir(parent, { recursive: true })
      const root = await mkdtemp(join(parent, 'portable-')),
        profile = join(root, 'profile')
      await mkdir(profile)
      const db = new SqliteGenerationRepository(join(profile, 'generation.sqlite'))
      try {
        const managed = new ManagedContentStore(profile, db),
          data = createDefaultVideoToolData()
        const workflow = frameFixture(),
          now = workflow.createdAt
        workflow.id = createPrimaryWorkflow(workflow.projectId).id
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
        const target = workflow.nodes.find((node) => node.type === 'video_generation')!
        // An inactive draft must carry identical fixed originals too.
        target.data.videoOperationDrafts = { normal: structuredClone(target.data) }
        if (format === 'disconnected')
          workflow.edges = workflow.edges
            .filter((edge) => edge.sourceNodeId !== 'A')
            .map((edge, order) => ({ ...edge, order }))
        const runs = ['A', 'B'].map((id) => ({
          ...createAcceptedGenerationRun(
            {
              type: 'start_generation',
              commandId: `command-${id}`,
              workflowId: workflow.id,
              nodeId: id,
              mediaKind: 'image',
              inputSnapshot: {},
              configurationSnapshot: {},
              submittedBy: 'user',
              expectedNodeRevision: 0,
            },
            1,
            { clock: { now: () => now }, ids: { nextId: () => (id === 'A' ? 'A-V1' : 'B-V2') } },
          ),
          status: 'succeeded' as const,
          artifactIds: [id === 'A' ? 'A-V1-image-2' : 'B-V2-image'],
        }))
        const artifacts: GenerationArtifact[] = []
        const paths = new Map<string, string>()
        for (const run of runs) {
          const bytes = await sharp({
            create: { width: 16, height: 16, channels: 3, background: run.nodeId === 'A' ? '#aa0000' : '#0000aa' },
          })
            .png()
            .toBuffer()
          const id = run.artifactIds[0]!,
            hash = createHash('sha256').update(bytes).digest('hex'),
            file = join(root, `${id}.png`)
          await writeFile(file, bytes)
          paths.set(id, file)
          artifacts.push({
            id,
            runId: run.id,
            workflowId: workflow.id,
            nodeId: run.nodeId,
            mediaKind: 'image',
            availability: 'available',
            role: 'image',
            outputIndex: run.nodeId === 'A' ? 1 : 0,
            isPrimary: true,
            origin: 'provider_generation',
            locator: { kind: 'controlled_local', url: `hoodmagic-image://artifact/${id}` },
            contentIdentity: `sha256:${hash}`,
            metadata: { contentHash: hash },
            createdAt: now,
          })
        }
        const projection = { runs, artifacts, selections: [], watermark: 0 }
        const collector = new CanvasProjectCollector({
          dataDirectory: profile,
          store: db,
          managed,
          readData: async () => data,
          getWorkflow: async () => workflow,
          getProjection: async () => projection,
          resolveArtifact: async (artifact) => ({
            kind: 'file',
            filePath: paths.get(artifact.id)!,
            name: `${artifact.id}.png`,
            expectedHash: artifact.contentIdentity.slice(7),
          }),
          resolveImageArtifact: vi.fn(),
          resolveVideoTask: vi.fn(),
          captureInput: vi.fn(),
        })
        const collected = await collector.collect({
          workspaceItemId: workflow.projectId,
          expectedRevision: 0,
          operationId: 'export-frame',
        })
        expect(collected.entries.filter((entry) => entry.path.startsWith('blobs/'))).toHaveLength(2)
        expect(collected.bundle.results.map((snapshot) => snapshot.sourceNodeId).sort()).toEqual(['A', 'B'])
        const destination = join(root, format === 'zip' ? 'frames.hoodproject' : 'frames-folder')
        await writeProjectContainer({
          destination,
          format: format === 'zip' ? 'zip' : 'folder',
          entries: collected.entries,
          protectedDataDirectory: profile,
        })
        const staged = await stageProjectContainer(destination, join(profile, 'inspect'))
        try {
          const bundle = await validateStagedPortableProject(staged),
            ids = allocateProjectIdentities(bundle)
          const mapped = remapPortableProject(bundle, ids, {
            asset(oldId, newId) {
              const material = bundle.materials.find((item) => item.id === oldId)!
              return {
                assetId: newId,
                name: material.name,
                status: 'Active',
                namespace: 'public',
                assetUrl:
                  material.content.kind === 'managed'
                    ? managedContentUrl(material.content.contentId)
                    : 'hoodmagic-project://missing',
              }
            },
          })
          const importedWorkflow = portableCanvasAsWorkflow(mapped.canvas, ids, now)
          const importedTarget = importedWorkflow.nodes.find(
            (node) => node.id === ids.nodes.video,
          ) as WorkflowVideoGenerationNode
          expect(
            importedTarget.data.frameInputs!.slots.map((slot) => [
              slot.role,
              slot.edgeId,
              slot.sourceNodeId,
              slot.source.kind,
            ]),
          ).toEqual([
            ['first_frame', ids.edges['edge-A'], ids.nodes.A, 'imported'],
            ['last_frame', ids.edges['edge-B'], ids.nodes.B, 'imported'],
          ])
          expect(importedTarget.data.videoOperationDrafts?.normal?.frameInputs).toEqual(importedTarget.data.frameInputs)
          const sourceOwner = data.workspaceItems.find((item) => item.kind === 'canvas')!
          data.workspaceItems = [{ ...sourceOwner, id: ids.workspaceItemId, workflowOwnerId: ids.workspaceItemId }]
          const assets: AssetItem[] = []
          for (const material of mapped.materials)
            if (material.content.kind === 'managed') {
              const content = await managed.resolve(material.content.contentId)
              assets.push({
                id: material.id,
                name: material.name,
                status: 'Active',
                assetType: 'Image',
                sourceType: 'local_file',
                libraryKind: 'local',
                assetUrl: managedContentUrl(content.content.id),
                localFilePath: content.filePath,
                contentHash: content.content.sha256,
                mimeType: content.content.mimeType,
                sizeBytes: content.content.sizeBytes,
              })
            }
          data.assetCache.items = assets
          await db.workbench({
            type: 'beginOperation',
            input: {
              id: 'import-frame',
              kind: 'project_import',
              fingerprint: workbenchFingerprint('import-frame'),
              state: 'allocating',
              privateData: {},
              publicResult: {},
            },
          })
          await db.workbench({
            type: 'putImportedSnapshots',
            input: { operationId: 'import-frame', snapshots: mapped.results },
          })
          await db.workbench({
            type: 'updateOperation',
            input: { id: 'import-frame', expectedRevision: 1, state: 'publishing', privateData: {}, publicResult: {} },
          })
          await db.workbench({
            type: 'commitImportedPublication',
            input: {
              operationId: 'import-frame',
              expectedRevision: 2,
              publicResult: { workflowId: ids.workflowId, workspaceItemId: ids.workspaceItemId },
            },
          })
          const service = new ImportedCanvasResultService({
            store: db,
            managed,
            readData: async () => data,
            getWorkflow: async () => importedWorkflow,
            getProjection: async () => ({ runs: [], artifacts: [], selections: [], watermark: 0 }),
            applyCommand: vi.fn(),
          })
          if (format === 'disconnected') {
            await expect(service.executionWorkflow(importedWorkflow, importedTarget.id)).rejects.toThrow(
              'connection is missing',
            )
            expect(importedTarget.data.frameInputs!.slots).toHaveLength(2)
          } else {
            const executable = await service.executionWorkflow(importedWorkflow, importedTarget.id)
            const effective = workflowExecutionInputEdges(executable, importedTarget.id)
            expect(effective.map((edge) => edge.inputRole)).toEqual(['first_frame', 'last_frame'])
            expect(
              effective.map((edge) => executable.nodes.find((node) => node.id === edge.sourceNodeId)?.type),
            ).toEqual(['image_asset', 'image_asset'])
            expect(effective.some((edge) => edge.sourceNodeId === ids.nodes.C)).toBe(false)
            expect(importedTarget.data.frameInputs!.slots.every((slot) => slot.source.kind === 'imported')).toBe(true)
          }
        } finally {
          await staged.dispose()
        }
      } finally {
        await db.close()
      }
    },
  )
})
