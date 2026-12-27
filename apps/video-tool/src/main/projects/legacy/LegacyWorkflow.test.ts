import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { WorkflowImageAssetNode, WorkflowImageGenerationNode } from '@hoodmagic/video-core'
import { expect, it } from 'vitest'
import { runLocalVideoFfmpeg } from '../../videos/localVideoFfmpeg'
import { stageProjectContainer } from '../../workbench/projects/ProjectContainerReader'
import { allocateProjectIdentities, remapPortableProject } from '../../workbench/projects/PortableProjectIdentityMap'
import { getWorkflowFilePath } from '../../workflows/workflowRepositorySupport'
import { isLegacyVideoArchive } from '../files/LegacyVideoArchive'
import { verifyProject } from '../files/ProjectFileModel'
import { createLegacyProjectFixture } from '../fixtures/legacyProjectFixture'
import { LegacyMigration } from './LegacyMigration'
import { captureLegacySource } from './LegacySourceSnapshot'

type Fixture = Awaited<ReturnType<typeof createLegacyProjectFixture>>
async function migrate(f: Fixture) {
  const root = await mkdtemp(join(dirname(f.profile), 'migration-'))
  const migration = await LegacyMigration.open(root)
  try {
    const { receipt, destination } = await migration.copy(f, f.a.projectId)
    const staged = await stageProjectContainer(destination, join(root, 'read'))
    try {
      const verified = await verifyProject(staged)
      const board = verified.boards.get(receipt.idMap['board:' + f.a.main.id]!)!
      expect(JSON.stringify(board)).not.toMatch(/offline-model|remote-only|local-only|file:|generation-content/)
      return { board, receipt, payload: verified.payload }
    } finally { await staged.dispose() }
  } finally { migration.close() }
}
const save = async (f: Fixture) => writeFile(getWorkflowFilePath(join(f.profile, 'workflows'), f.a.main.graph.id), JSON.stringify(f.a.main.graph))
async function frames(mode: 'first_frame' | 'last_frame' | 'first_last_frame') {
  const f = await createLegacyProjectFixture(), graph = f.a.main.graph
  const video = graph.nodes.find(n => n.type === 'video_generation')!
  video.data.generationMode = mode
  const roles = mode === 'first_last_frame' ? ['first_frame', 'last_frame'] as const : [mode] as const
  const directory = join(f.profile, 'local-assets')
  await mkdir(directory)
  for (const [i, role] of roles.entries()) {
    const { filePath, contentHash } = f.data.imageArtifacts[i]!
    const localFilePath = join(directory, role + '.png')
    await copyFile(filePath, localFilePath)
    const data = { assetId: role, assetUrl: 'hoodmagic-image://asset/' + role, name: role, status: 'Active' as const, namespace: 'hoodmagic' as const }
    const node: WorkflowImageAssetNode = { id: role, type: 'image_asset', position: { x: -400, y: i * 340 }, data }
    f.data.assetCache.items.push({ ...data, id: role, assetType: 'Image', localFilePath, contentHash })
    graph.nodes.push(node)
    graph.edges.push({ id: 'edge-' + role, order: i, sourceNodeId: role, targetNodeId: video.id, sourceHandle: 'image',
      targetHandle: 'referenceImages', binding: { mode: 'asset', assetId: role, sourceNodeId: role } })
  }
  video.data.frameInputs = { version: 1, slots: roles.map(role => ({ role, edgeId: 'edge-' + role, sourceNodeId: role,
    source: { kind: 'asset', assetId: role } })) }
  await save(f)
  return f
}
it.each(['first_frame', 'last_frame', 'first_last_frame'] as const)('keeps %s original references offline through publication, verify and remap', async mode => {
  const f = await frames(mode)
  const { board, receipt } = await migrate(f)
  const node = board.canvas.nodes.find(n => n.type === 'compatibility')!
  expect(isLegacyVideoArchive(node)).toBe(true)
  expect(node.data.archive.attachments).toHaveLength(f.data.assetCache.items.length)
  expect(board.canvas.edges).toEqual(f.a.main.graph.edges)
  for (const [i, asset] of f.data.assetCache.items.entries()) {
    expect(receipt.idMap['asset:' + asset.id]).toBe(asset.contentHash + '.png')
    expect(JSON.stringify(node.data.archive.payload)).toContain('sha256:' + asset.contentHash)
    expect(board.materials[i]!.content).toMatchObject({ sha256: asset.contentHash })
  }
  const copy = remapPortableProject(board, allocateProjectIdentities(board))
  expect(isLegacyVideoArchive(copy.canvas.nodes.find(n => n.type === 'compatibility')!)).toBe(true)
})
it('refuses a stale frame hash and foreign ownership', async () => {
  const f = await frames('first_frame'), asset = f.data.assetCache.items[0]!
  asset.localAssetOwner = { kind: 'canvas_input', operationId: 'input', dependencyKey: 'dep', workspaceItemId: f.b.main.id }
  await expect(captureLegacySource(f, f.a.projectId)).rejects.toThrow(/unresolved history/)
  delete asset.localAssetOwner
  asset.contentHash = '0'.repeat(64)
  await expect(captureLegacySource(f, f.a.projectId)).rejects.toThrow(/unresolved history/)
})
const imageNode = (): WorkflowImageGenerationNode => ({ id: 'source-image', type: 'image_generation',
  position: { x: -400, y: 30 }, data: { label: 'Source', providerProfileId: '', modelConfigId: 'offline-model',
    prompt: 'Original image', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 2 } })
it('archives both workflow task families, pinned result nodes and chosen candidates', async () => {
  const f = await createLegacyProjectFixture(), graph = f.a.main.graph, image = imageNode()
  const task = f.data.imageTasks[0]!, selected = f.data.imageArtifacts[1]!
  task.request.origin = { kind: 'workflow', workflowId: graph.id, nodeId: image.id, runId: 'old-image' }
  image.data = { ...image.data, selectedRunId: 'old-image', selectedOutputId: selected.outputId }
  graph.nodes.push(image)
  const localFilePath = join(f.profile, 'old.mp4')
  await runLocalVideoFfmpeg(['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=192x256:r=24:d=0.25', '-c:v', 'libx264', localFilePath])
  const video = graph.nodes.find(n => n.type === 'video_generation')!
  video.data.selectedRunId = 'old-video-run'
  const { conversationId: _old, ...template } = f.data.tasks[0]!
  f.data.tasks.push({ ...template, id: 'clip', status: 'succeeded', prompt: 'Old clip prompt',
    origin: { kind: 'workflow', workflowId: graph.id, projectId: graph.projectId, nodeId: video.id, runId: video.data.selectedRunId }, localFilePath })
  graph.nodes.push({ id: 'clip-result', type: 'video_result', position: { x: 600, y: 0 },
    data: { name: 'Clip', source: { kind: 'video_task', taskId: 'clip' }, snapshot: { availability: 'available', createdAt: graph.createdAt } } })
  await save(f)
  const { board, payload, receipt } = await migrate(f)
  expect(board.results.map(r => r.outputs.length)).toEqual([2,1])
  expect(board.results[0]!.selectedOutputId).toBe(board.results[0]!.outputs[1]!.id)
  expect(board.canvas.nodes.find(n => n.id === image.id)).toMatchObject({ importedSelection: { outputId: board.results[0]!.selectedOutputId } })
  expect(board.canvas.nodes.find(n => n.id === video.id)).toMatchObject({ type: 'compatibility', data: { archive: {
    payload: { importedSelection: { outputId: board.results[1]!.selectedOutputId } } } } })
  expect(board.canvas.nodes.find(n => n.id === 'clip-result')).toMatchObject({ type: 'imported_result', data: { reference: { snapshotId: board.results[1]!.id } } })
  expect(payload.originals).toHaveLength(3)
  expect(receipt.idMap['video-artifact:clip']).toBe(createHash('sha256').update(await readFile(localFilePath)).digest('hex') + '.mp4')
  expect(JSON.stringify(payload.documents)).toContain('Old clip prompt')
})
it('keeps a completed native run with a pinned first frame distinct from its selected output', async () => {
  const f = await createLegacyProjectFixture(), graph = f.a.main.graph, image = imageNode()
  const db = new DatabaseSync(f.databasePath)
  const directory = join(f.profile, 'generation-v2', 'image-inputs')
  await mkdir(directory, { recursive: true })
  try {
    db.prepare(`UPDATE generation_runs SET media_kind='image',node_id=?,owner_json=json_set(owner_json,'$.nodeId',?),
        status='succeeded',completed_at=accepted_at WHERE id='run-0'`).run(image.id, image.id)
    for (const [index, file] of f.data.imageArtifacts.entries()) {
      const hash = file.contentHash
      await copyFile(file.filePath, join(directory, hash + '.png'))
      db.prepare(`INSERT INTO artifacts (id,workflow_id,run_id,node_id,media_kind,role,output_index,is_primary,availability,
        locator_kind,locator_value,content_identity,metadata_json,created_at) VALUES(?,?,'run-0',?,'image','primary',?,?,'available',
        'controlled_local',?,?,?,?)`).run('native-' + index, graph.id, image.id, index, 1-index, 'hoodmagic-image://generation-content/' + hash,
          'sha256:' + hash, JSON.stringify({ contentHash: hash, mimeType: file.mimeType, sizeBytes: file.sizeBytes }), graph.createdAt)
      db.prepare('INSERT INTO run_artifact_refs (run_id,artifact_id,workflow_id,node_id,ordinal) VALUES(?,?,?,?,?)')
        .run('run-0', 'native-' + index, graph.id, image.id, index)
    }
    db.prepare(`INSERT INTO selections (workflow_id,node_id,selection_id,policy,availability,revision,has_newer_version,
      run_id,artifact_id,submission_sequence,accepted_at,updated_at) SELECT workflow_id,node_id,'selected','pinned','available',1,0,
      id,'native-1',submission_sequence,accepted_at,updated_at FROM generation_runs WHERE id='run-0'`).run()
  } finally { db.close() }
  graph.nodes.push(image)
  const video = graph.nodes.find(n => n.type === 'video_generation')!
  video.data.generationMode = 'first_frame'
  const pin = { runId: 'run-0', artifactId: 'native-0' }
  graph.edges.push({ id: 'first', sourceNodeId: image.id, targetNodeId: video.id, order: 0, sourceHandle: 'image', targetHandle: 'referenceImages',
    binding: { mode: 'pinned', sourceNodeId: image.id, ...pin } })
  video.data.frameInputs = { version: 1, slots: [{ edgeId: 'first', role: 'first_frame', sourceNodeId: image.id,
    source: { kind: 'generation_artifact', ...pin } }] }
  await save(f)
  const { board, receipt, payload } = await migrate(f)
  const result = board.results[0]!
  expect(result.outputs).toHaveLength(2)
  expect(result.selectedOutputId).toBe(result.outputs[1]!.id)
  expect(board.canvas.edges[0]!.binding).toEqual({ mode: 'imported', sourceNodeId: image.id, snapshotId: result.id, outputId: result.outputs[0]!.id })
  expect(board.canvas.nodes.find(n => n.type === 'compatibility')!.data.archive.payload.data).toMatchObject({ frameInputs: { slots: [
    { source: { kind: 'imported', snapshotId: result.id, outputId: result.outputs[0]!.id } }] } })
  expect(receipt.pending).toEqual([])
  expect(JSON.stringify(payload.documents)).toContain('private-run-0')
  expect(JSON.stringify(board)).not.toMatch(/native-0|run-0/)
})
