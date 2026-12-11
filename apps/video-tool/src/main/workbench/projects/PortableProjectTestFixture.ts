import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { encodeWorkflowMaterialMention, type WorkflowNode, type WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import type { ImportedResultContent, ImportedResultSnapshot } from '../../../shared/workbench/importedResults'
import { PORTABLE_CANVAS_SCHEMA, PORTABLE_PROJECT_DOCUMENTS, PORTABLE_PROJECT_FORMAT, PORTABLE_PROJECT_VERSION, type PortableProjectBundle, type PortableProjectMaterial } from '../../../shared/workbench/portableProject'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { ManagedContentStore } from '../library/ManagedContentStore'
import { portableAssetUrl } from './PortableProjectIdentityMap'
import type { PortableProjectOriginal } from './PortableProjectAssembly'

/** Real decodable PNG, H.264 video, PCM WAV and text originals; no supplier calls. */
export async function portableProjectTestFixture(root: string, store: WorkbenchStorePort): Promise<{ bundle: PortableProjectBundle; originals: PortableProjectOriginal[] }> {
  const managed = new ManagedContentStore(root, store), originals: PortableProjectOriginal[] = []
  const capture = async (name: string, bytes: Uint8Array): Promise<ImportedResultContent> => {
    const source = join(root, name); await writeFile(source, bytes)
    const { content } = await managed.importFile(source), resolved = await managed.resolve(content.id)
    originals.push(resolved)
    return { kind: 'managed', contentId: content.id, sha256: content.sha256, mimeType: content.mimeType, sizeBytes: content.sizeBytes }
  }
  const text = await capture('text.txt', Buffer.from('Historical source text, not the newly edited document. 历史正文。'))
  const imageA = await capture('image-A.png', await sharp({ create: { width: 16, height: 16, channels: 3, background: { r: 255, g: 0, b: 0 } } }).png().toBuffer())
  const imageB = await capture('image-B.png', await sharp({ create: { width: 16, height: 16, channels: 3, background: { r: 0, g: 0, b: 255 } } }).png().toBuffer())
  const mask = await capture('mask.png', await sharp({ create: { width: 16, height: 16, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0.5 } } }).png().toBuffer())
  const wav = Buffer.alloc(44 + 16000)
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(16000, 40)
  const audio = await capture('audio.wav', wav)
  const videoPath = join(root, 'synthetic-video.mov')
  const ffmpeg = createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
  const made = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=steelblue:s=64x64:r=12', '-t', '0.5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', videoPath], { windowsHide: true })
  if (made.status !== 0) throw new Error('Synthetic video encoding failed: ' + made.stderr.toString())
  const decoded = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', videoPath, '-f', 'null', '-'], { windowsHide: true })
  if (decoded.status !== 0) throw new Error('Synthetic video decoding failed: ' + decoded.stderr.toString())
  const video = await capture('original.mov', await readFile(videoPath))
  const markdownText = '# Context\nKeep node-image and edge-old as ordinary body text.'
  const markdown = await capture('context.md', Buffer.from(markdownText))
  const body = 'Edited body contains node-image, snapshot-A, output-A, asset-image and edge-old literally. Never replace these strings.'
  const contents = { text, imageA, imageB, audio, video }
  const definitions = [ ['text', 'text', 'node-text'], ['A', 'image', 'node-image'], ['B', 'image', 'node-image'], ['audio', 'audio', 'node-audio'], ['video', 'video', 'node-video'] ] as const
  const materials: PortableProjectMaterial[] = [
    { id: 'asset-image', name: 'Input image', mediaKind: 'image', content: imageA },
    ...definitions.filter(([, kind]) => kind !== 'text').map(([suffix, kind]) => ({ id: `material-${suffix}`, name: `Historical ${suffix}`, mediaKind: kind, content: suffix === 'A' ? imageA : suffix === 'B' ? imageB : contents[suffix], fromResult: { snapshotId: `snapshot-${suffix}`, outputId: `output-${suffix}` } })),
  ]
  const results: ImportedResultSnapshot[] = definitions.map(([suffix, mediaKind, sourceNodeId]) => ({
    id: `snapshot-${suffix}`, workflowId: 'portable-canvas', workspaceItemId: 'portable-canvas', sourceNodeId, mediaKind, name: `Historical ${suffix}`,
    outputs: [{ id: `output-${suffix}`, index: 0, role: 'primary', mediaKind, name: `Original ${suffix}`, content: { ...(suffix === 'A' ? imageA : suffix === 'B' ? imageB : contents[suffix]), ...(mediaKind === 'text' ? {} : { assetId: `material-${suffix}` }) } as ImportedResultContent }], selectedOutputId: `output-${suffix}`,
    sourceSummary: { label: 'Imported fixture', modelLabel: 'Original model label' }, createdAt: '2026-09-30T00:00:00.000Z',
  }))
  if (mask.kind !== 'managed' || markdown.kind !== 'managed') throw new Error('Fixture content missing')
  const videoData: WorkflowVideoGenerationNode['data'] = { label: 'Video generation', prompt: `A fixed old result ${encodeWorkflowMaterialMention('edge:edge-old')}`, resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false, generationMode: 'reference', seed: 42 }
  const nodes: WorkflowNode[] = [
    { id: 'node-asset', type: 'image_asset', position: { x: 0, y: 0 }, groupId: 'group-A', data: { assetId: 'asset-image', assetUrl: portableAssetUrl('asset-image'), name: 'Input image', status: 'Active', namespace: 'public' } },
    { id: 'node-text', type: 'text_generation', position: { x: 100, y: 300 }, data: { label: 'Writing', prompt: 'Write a description.', generationPrompt: 'Continue the document.', documentText: body, includeDocumentContext: true, providerId: '', model: '', temperature: 0.4, maxTokens: 2000, attachments: [{ kind: 'markdown', inputId: markdown.sha256, contentHash: markdown.sha256, contentIdentity: `sha256:${markdown.sha256}`, name: 'context.md', sizeBytes: markdown.sizeBytes, characterCount: markdownText.length }] }, importedSelection: { snapshotId: 'snapshot-text', outputId: 'output-text', mode: 'fallback' } },
    { id: 'node-image', type: 'image_generation', position: { x: 500, y: 0 }, groupId: 'group-A', data: { label: 'Editable image', prompt: 'Edit node-image literally.', providerProfileId: '', modelConfigId: '', size: '1024x1024', quality: 'high', outputFormat: 'png', count: 1, functionMode: 'image_editor', invocationInputs: [{ kind: 'asset', assetId: 'asset-image', role: 'image', order: 0, contentIdentity: imageA.kind === 'managed' ? `sha256:${imageA.sha256}` : '' }, { kind: 'managed_input', inputId: mask.sha256, contentHash: mask.sha256, contentIdentity: `sha256:${mask.sha256}`, role: 'mask', order: 1, mimeType: 'image/png', width: 16, height: 16, sizeBytes: mask.sizeBytes }], imageEditorSource: { sourceNodeId: 'node-asset', assetId: 'asset-image' } }, importedSelection: { snapshotId: 'snapshot-B', outputId: 'output-B', mode: 'fallback' } },
    { id: 'node-video', type: 'video_generation', position: { x: 950, y: 0 }, data: videoData, importedSelection: { snapshotId: 'snapshot-video', outputId: 'output-video', mode: 'fallback' } },
    { id: 'node-audio', type: 'audio_generation', position: { x: 500, y: 500 }, data: { label: 'Speech', prompt: 'Read the document.', providerId: '', model: '', voice: '', responseFormat: 'wav', audioIntent: 'speech' }, importedSelection: { snapshotId: 'snapshot-audio', outputId: 'output-audio', mode: 'fallback' } },
    { id: 'old-result', type: 'imported_result', position: { x: 900, y: 500 }, data: { name: 'Pinned original A', mediaKind: 'image', reference: { snapshotId: 'snapshot-A', outputId: 'output-A' } } },
  ]
  const bundle: PortableProjectBundle = {
    manifest: { format: PORTABLE_PROJECT_FORMAT, formatVersion: PORTABLE_PROJECT_VERSION, packageId: 'package-fixture', title: '完整画板', createdAt: '2026-09-30T00:00:00.000Z', producerVersion: 'hoodmagic-test/1', canvasSchema: PORTABLE_CANVAS_SCHEMA, documents: PORTABLE_PROJECT_DOCUMENTS, files: [], externalDependencies: [], runtimeBindingHints: ['text', 'image', 'video', 'audio'].map((kind) => ({ nodeId: `node-${kind}`, mediaKind: kind as 'text' | 'image' | 'video' | 'audio', requiredCapabilities: [`${kind}-generation`], modelLabel: 'Must explicitly rebind locally' })) },
    canvas: { schema: PORTABLE_CANVAS_SCHEMA, name: '完整画板', viewport: { x: 42, y: -15, zoom: 0.75 }, nodes, edges: [
      { id: 'edge-text', sourceNodeId: 'node-text', sourceHandle: 'text', targetNodeId: 'node-image', targetHandle: 'prompt', order: 0 },
      { id: 'edge-old', sourceNodeId: 'node-image', sourceHandle: 'image', targetNodeId: 'node-video', targetHandle: 'referenceImages', order: 0, binding: { mode: 'imported', sourceNodeId: 'node-image', snapshotId: 'snapshot-A', outputId: 'output-A' } },
    ], groups: [{ id: 'group-A', name: 'A group' }] },
    results, materials, inputs: [
      { inputId: mask.sha256, kind: 'image', name: 'mask.png', content: mask, descriptor: { inputId: mask.sha256, contentHash: mask.sha256, contentIdentity: `sha256:${mask.sha256}`, mimeType: 'image/png', width: 16, height: 16, sizeBytes: mask.sizeBytes } },
      { inputId: markdown.sha256, kind: 'markdown', name: 'context.md', content: markdown, descriptor: { kind: 'markdown', inputId: markdown.sha256, contentHash: markdown.sha256, contentIdentity: `sha256:${markdown.sha256}`, name: 'context.md', sizeBytes: markdown.sizeBytes, characterCount: markdownText.length } },
    ],
  }
  return { bundle, originals }
}

