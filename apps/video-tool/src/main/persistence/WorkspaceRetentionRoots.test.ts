import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createDefaultVideoToolData, toPersistedVideoToolData } from '@hoodmagic/storage'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import type { GenerationArtifact } from '@hoodmagic/generation-core'
import { frameFixture } from '@hoodmagic/video-core/src/test-support/frameInputsFixture'
import { afterEach, describe, expect, it } from 'vitest'
import { markGenerationArtifactOrphans, sweepGenerationArtifactOrphans } from '../features/generation/sqlite/SqliteGenerationMaintenanceOrphans'
import { deriveCanvasOperations } from '../../renderer/src/features/canvas/application/canvasOperationDerivation'
import { CanvasRecoveryRepository } from '../workflows/CanvasRecoveryRepository'
import { collectWorkspaceRetentionRoots } from './WorkspaceRetentionRoots'

const directories: string[] = []
const databases: DatabaseSync[] = []
afterEach(async () => { databases.splice(0).forEach((database) => database.close()); await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true }))) })
async function fixture() {
  const parent = resolve('../../tmp/creative-harness/retention'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'hoodmagic-retention-'))
  directories.push(root)
  const managed = join(root, 'local-assets')
  await mkdir(managed)
  const file = join(managed, 'keep.png')
  await writeFile(file, 'fixture-content')
  const database = new DatabaseSync(':memory:')
  databases.push(database)
  database.exec('CREATE TABLE artifacts (id TEXT PRIMARY KEY, locator_kind TEXT NOT NULL)')
  return { root, managed, file, database }
}

describe('workspace roots participate in generation GC', () => {
  it('retains originals in a distinct-task template recovery draft and fails closed on ambiguous ownership', async () => {
    const f = await fixture(), workflow = frameFixture(); workflow.id = createPrimaryWorkflow(workflow.projectId).id
    const data = createDefaultVideoToolData(), task = { id: 'legacy-retention-task', kind: 'canvas' as const, workflowOwnerId: workflow.projectId, title: 'Legacy Canvas', sortOrder: 0, createdAt: workflow.createdAt, updatedAt: workflow.updatedAt }
    data.workspaceItems = [task]
    await writeFile(join(f.root, 'data.json'), JSON.stringify(toPersistedVideoToolData(data)))
    const metadata = { title: 'Retained template', description: '', tags: [], favorite: false, folderId: null }
    const recovery = new CanvasRecoveryRepository(f.root, async () => workflow, undefined, async () => task.id)
    await recovery.checkpoint({ sessionId: 'legacy-template', draftRevision: 1, baseRevision: workflow.revision, workflow, templateDraft: { operationId: 'template-unknown', metadata, request: { operationId: 'template-unknown', workspaceItemId: task.id, expectedGraphRevision: workflow.revision, metadata } } })
    const artifact: GenerationArtifact = { id: 'A-V1-image-2', runId: 'A-V1', nodeId: 'A', workflowId: workflow.id, mediaKind: 'image', role: 'image', outputIndex: 1, isPrimary: false, availability: 'available', locator: { kind: 'controlled_local', url: 'hoodmagic-image://artifact/A-V1-image-2' }, contentIdentity: `sha256:${'a'.repeat(64)}`, metadata: { localFilePath: f.file }, createdAt: workflow.createdAt }
    expect((await collectWorkspaceRetentionRoots(f.root, [artifact])).some(root => root.filePath === f.file)).toBe(true)
    data.workspaceItems.push({ ...task, id: 'ambiguous-retention-task' })
    await writeFile(join(f.root, 'data.json'), JSON.stringify(toPersistedVideoToolData(data)))
    await expect(collectWorkspaceRetentionRoots(f.root, [artifact])).rejects.toThrow('ambiguous')
    expect(await readFile(f.file, 'utf8')).toBe('fixture-content')
  })
  it('retains originals used only by the frozen pending command after the editable draft removes that reference', async () => {
    const f = await fixture(), target = frameFixture()
    target.id = createPrimaryWorkflow(target.projectId).id
    const workflow = createPrimaryWorkflow(target.projectId)
    const artifact: GenerationArtifact = { id: 'A-V1-image-2', runId: 'A-V1', nodeId: 'A', workflowId: workflow.id, mediaKind: 'image', role: 'image', outputIndex: 1, isPrimary: false, availability: 'available', locator: { kind: 'controlled_local', url: 'hoodmagic-image://artifact/A-V1-image-2' }, contentIdentity: `sha256:${'a'.repeat(64)}`, metadata: { localFilePath: f.file }, createdAt: workflow.createdAt }
    const recovery = new CanvasRecoveryRepository(f.root, async () => workflow)
    await recovery.checkpoint({ sessionId: 'pending-original', draftRevision: 1, baseRevision: workflow.revision, workflow, pendingCommand: { envelope: { commandId: 'unknown-original', workflowId: workflow.id, expectedGraphRevision: workflow.revision, operations: deriveCanvasOperations(workflow, target) }, target } })
    const roots = await collectWorkspaceRetentionRoots(f.root, [artifact])
    expect(roots.some(root => root.filePath === f.file)).toBe(true)
    const plan = await markGenerationArtifactOrphans(f.database, { managedRoot: f.managed, reportPath: join(f.root, 'pending-mark.json'), resolutions: [], workspaceRetentionRoots: roots, markedAt: '2026-10-08T00:00:00.000Z', gracePeriodMs: 60000 })
    expect(plan.candidates).toEqual([])
  })

  it('retains frame-only originals in saved and inactive recovery drafts without keeping unselected C', async () => {
    const f = await fixture(), workflow = frameFixture()
    workflow.id = createPrimaryWorkflow(workflow.projectId).id
    const video = workflow.nodes.find(node => node.type === 'video_generation')!
    const artifact: GenerationArtifact = { id: 'A-V1-image-2', runId: 'A-V1', nodeId: 'A', workflowId: workflow.id, mediaKind: 'image', role: 'image', outputIndex: 1, isPrimary: false, availability: 'available',
      locator: { kind: 'controlled_local', url: 'hoodmagic-image://artifact/A-V1-image-2' }, contentIdentity: `sha256:${'a'.repeat(64)}`, metadata: { localFilePath: f.file }, createdAt: workflow.createdAt }
    await mkdir(join(f.root, 'workflows'))
    await writeFile(join(f.root, 'workflows', 'frames.json'), JSON.stringify(workflow))
    const roots = await collectWorkspaceRetentionRoots(f.root, [artifact])
    expect(roots.some(root => root.filePath === f.file)).toBe(true)
    await rm(join(f.root, 'workflows', 'frames.json'))
    video.data.videoOperationDrafts = { normal: structuredClone(video.data) }
    video.data.frameInputs = { version: 1, slots: [] }
    video.data.generationMode = 'reference'
    const recovery = new CanvasRecoveryRepository(f.root, async () => workflow)
    await recovery.checkpoint({ sessionId: 'frames', draftRevision: 1, baseRevision: 0, workflow })
    expect((await collectWorkspaceRetentionRoots(f.root, [artifact])).some(root => root.filePath === f.file)).toBe(true)
    expect(await collectWorkspaceRetentionRoots(f.root, [{ ...artifact, id: 'C-unselected' }])).toEqual([])
  })
  it('keeps a legacy local library asset even when it has no generation artifact row', async () => {
    const f = await fixture()
    const data = createDefaultVideoToolData()
    data.assetCache.items.push({ id: 'local-asset', name: 'Fixture', assetUrl: 'hoodmagic-image://artifact/local-asset', url: 'hoodmagic-image://artifact/local-asset', assetType: 'Image', status: 'Active', sourceType: 'local_file', localFilePath: f.file })
    await writeFile(join(f.root, 'data.json'), JSON.stringify(toPersistedVideoToolData(data)))
    const roots = await collectWorkspaceRetentionRoots(f.root)
    expect(roots.some((root) => root.filePath === f.file)).toBe(true)
    const plan = await markGenerationArtifactOrphans(f.database, { managedRoot: f.managed, reportPath: join(f.root, 'mark.json'), resolutions: [], workspaceRetentionRoots: roots, markedAt: '2026-09-01T00:00:00.000Z', gracePeriodMs: 60000 })
    expect(plan.candidates).toEqual([])
  })

  it('rechecks current external references before deleting a previously unreferenced file', async () => {
    const f = await fixture()
    const planPath = join(f.root, 'mark.json')
    await markGenerationArtifactOrphans(f.database, { managedRoot: f.managed, reportPath: planPath, resolutions: [], markedAt: '2026-09-01T00:00:00.000Z', gracePeriodMs: 60000 })
    const result = await sweepGenerationArtifactOrphans(f.database, { planPath, reportPath: join(f.root, 'sweep.json'), resolutions: [], workspaceRetentionRoots: [{ rootId: 'recovery:newly-retained', filePath: f.file }], sweptAt: '2026-09-01T00:02:00.000Z' })
    expect(result.deleted).toEqual([])
    expect(result.referenced).toEqual(['keep.png'])
    expect(await readFile(f.file, 'utf8')).toBe('fixture-content')
  })

  it('blocks sweeping if a currently required root cannot be resolved', async () => {
    const f = await fixture()
    const planPath = join(f.root, 'mark.json')
    await markGenerationArtifactOrphans(f.database, { managedRoot: f.managed, reportPath: planPath, resolutions: [], markedAt: '2026-09-01T00:00:00.000Z', gracePeriodMs: 60000 })
    await expect(sweepGenerationArtifactOrphans(f.database, { planPath, reportPath: join(f.root, 'sweep.json'), resolutions: [], workspaceRetentionRoots: [{ rootId: 'recovery:unresolved' }], sweptAt: '2026-09-01T00:02:00.000Z' })).rejects.toThrow('unresolved')
    expect(await readFile(f.file, 'utf8')).toBe('fixture-content')
  })

  it('retains audio manifests together with their actual audio content', async () => {
    const f = await fixture()
    const hash = 'a'.repeat(64)
    const content = join(f.root, 'generated-results', 'audio', 'content', `${hash}.mp3`)
    const manifest = join(f.root, 'generated-results', 'audio', 'manifests', 'audio-fixture.json')
    await mkdir(join(f.root, 'generated-results', 'audio', 'content'), { recursive: true })
    await mkdir(join(f.root, 'generated-results', 'audio', 'manifests'), { recursive: true })
    await writeFile(content, 'fixture-audio')
    await writeFile(manifest, JSON.stringify({ schemaVersion: 1, id: 'audio-fixture', contentHash: hash, fileName: `${hash}.mp3` }))
    const roots = await collectWorkspaceRetentionRoots(f.root)
    expect(roots.map((root) => root.filePath)).toEqual(expect.arrayContaining([manifest, content]))
  })

  it('fails closed on corrupt data or corrupt recovery copies instead of treating them as empty', async () => {
    const f = await fixture()
    await writeFile(join(f.root, 'data.json'), '{bad json')
    await expect(collectWorkspaceRetentionRoots(f.root)).rejects.toThrow()
    await rm(join(f.root, 'data.json'))
    const workflow = createPrimaryWorkflow('recovery-owner')
    const recovery = new CanvasRecoveryRepository(f.root, async () => workflow)
    const receipt = await recovery.checkpoint({ sessionId: 'fixture', draftRevision: 1, baseRevision: workflow.revision, workflow })
    await writeFile(join(recovery.directory, `${receipt.id}.json`), '{}')
    await expect(collectWorkspaceRetentionRoots(f.root)).rejects.toThrow('recovery')
  })
})
