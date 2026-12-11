import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { WorkflowNode } from '@hoodmagic/video-core'
import { SqliteGenerationRepository } from '../main/features/generation/sqlite/SqliteGenerationRepository'
import { portableProjectTestFixture } from '../main/workbench/projects/PortableProjectTestFixture'
import { assemblePortableProject } from '../main/workbench/projects/PortableProjectAssembly'
import { writeProjectContainer } from '../main/workbench/projects/ProjectContainerWriter'
import { portableAssetUrl } from '../main/workbench/projects/PortableProjectIdentityMap'

/** Decodable originals and all three fixed editor kinds, without any model configuration. */
export async function createProjectFeedbackFixture(root: string) {
  await mkdir(root, { recursive: true })
  const store = new SqliteGenerationRepository(join(root, 'generation.sqlite'))
  try {
    const fixture = await portableProjectTestFixture(root, store)
    const baseImage = fixture.bundle.canvas.nodes.find(node => node.type === 'image_generation')!
    const baseVideo = fixture.bundle.canvas.nodes.find(node => node.type === 'video_generation')!
    if (baseImage.type !== 'image_generation' || baseVideo.type !== 'video_generation') throw Error('Invalid fixture')
    delete baseImage.importedSelection; delete baseVideo.importedSelection
    const nodes: WorkflowNode[] = [
      { id: 'image-source', groupId: 'group-A', type: 'image_asset', position: { x: 0, y: 0 }, data: { assetId: 'asset-image', assetUrl: portableAssetUrl('asset-image'), name: 'Library image', status: 'Active', namespace: 'public' } },
      { id: 'video-source', type: 'video_asset', position: { x: 0, y: 350 }, data: { assetId: 'material-video', assetUrl: portableAssetUrl('material-video'), name: 'Library video', status: 'Active', namespace: 'public' } },
      { ...baseImage, id: 'image-editor', position: { x: 400, y: 0 }, data: { ...baseImage.data, label: 'Image edit', modelConfigId: '', prompt: 'Retained image draft', imageEditorSource: { sourceNodeId: 'image-source', assetId: 'asset-image' }, invocationInputs: baseImage.data.invocationInputs?.filter(input => input.role === 'image'), sourceAsset: { assetId: 'asset-image', assetUrl: portableAssetUrl('asset-image'), name: 'Library image', status: 'Active', namespace: 'public' } } },
      ...(['edit', 'extend'] as const).map((mode, index): WorkflowNode => ({ ...baseVideo, id: `video-${mode}`, position: { x: 400 + index * 400, y: 350 }, data: { ...baseVideo.data, label: `Video ${mode}`, modelConfigId: '', prompt: `Retained ${mode} draft`, functionMode: mode === 'edit' ? 'video_editor' : 'video_extender', generationMode: mode, primarySource: { kind: 'asset', assetId: 'material-video' }, primarySourceNodeId: 'video-source', duration: 5, ...(mode === 'edit' ? { editRange: { startSeconds: 0, endSeconds: 0.4 } } : {}) } })),
    ].map(node => { const { importedSelection: _unused, ...rest } = node as WorkflowNode & { importedSelection?: unknown }; return rest as WorkflowNode })
    const materials = fixture.bundle.materials.filter(item => ['asset-image', 'material-video'].includes(item.id)).map(item => { const { fromResult: _result, ...material } = item; return material })
    const bundle = { ...fixture.bundle, manifest: { ...fixture.bundle.manifest, runtimeBindingHints: [{ nodeId: 'image-editor', mediaKind: 'image' as const, requiredCapabilities: ['image-edit'] }, ...['video-edit', 'video-extend'].map(nodeId => ({ nodeId, mediaKind: 'video' as const, requiredCapabilities: ['video-edit'] }))] }, canvas: { ...fixture.bundle.canvas, name: 'Portable edit acceptance', nodes, edges: [], groups: fixture.bundle.canvas.groups }, materials, results: [], inputs: [] }
    const assembled = assemblePortableProject(bundle, fixture.originals)
    const packagePath = join(root, 'editable.hoodproject')
    await writeProjectContainer({ destination: packagePath, format: 'zip', entries: assembled.entries, protectedDataDirectory: join(root, 'unrelated-protected') })
    return { packagePath, nodeCount: nodes.length, imagePath: join(root, 'image-A.png'), videoPath: join(root, 'original.mov'), bundle: assembled.bundle }
  } finally { await store.close() }
}
