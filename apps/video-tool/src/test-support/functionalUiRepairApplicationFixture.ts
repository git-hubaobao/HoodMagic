import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { WorkflowEdge, WorkflowNode } from '@hoodmagic/video-core'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import { createAcceptedGenerationRun, createGenerationArtifact, createGenerationSelection, type GenerationArtifact } from '@hoodmagic/generation-core'
import type { ImportedResultContent, ImportedResultSnapshot } from '../shared/workbench/importedResults'
import type { PortableRuntimeBindingHint } from '../shared/workbench/portableProject'
import { SqliteGenerationRepository } from '../main/features/generation/sqlite/SqliteGenerationRepository'
import { ManagedContentStore } from '../main/workbench/library/ManagedContentStore'
import { portableProjectTestFixture } from '../main/workbench/projects/PortableProjectTestFixture'
import { assemblePortableProject } from '../main/workbench/projects/PortableProjectAssembly'
import { validatePortableBundleRelationships, validateStagedPortableProject } from '../main/workbench/projects/PortableProjectValidation'
import { stageProjectContainer } from '../main/workbench/projects/ProjectContainerReader'
import { writeProjectContainer } from '../main/workbench/projects/ProjectContainerWriter'
import { portableAssetUrl } from '../main/workbench/projects/PortableProjectIdentityMap'
import { generationStoragePaths } from '../main/features/generation/sqlite/GenerationStoragePaths'
import { managedContentPreviewUrl } from '../shared/workbench/managedContentLocator'
import sharp from 'sharp'
import { inspectVideoInputFile } from '../main/assets/VideoInputMediaFacts'
import { assertVideoModelMediaFacts } from '../main/features/generation/video/VideoModelMediaFacts'

/** Provider success must return different bytes from the fixed original. */
export function createFunctionalUiRepairProviderOutput(filePath: string): string {
  const ffmpeg = createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
  const encoded = spawnSync(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-n',
    '-f', 'lavfi', '-i', 'color=c=red:size=960x540:rate=24', '-t', '6',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', filePath],
  { windowsHide: true, timeout: 20000 })
  if (encoded.status !== 0) throw Error(`Fixture provider output encode failed: ${encoded.stderr}`)
  return readFileSync(filePath).toString('base64')
}

/** Test data only. Production inspectors/importers still validate every file and reference. */
export async function createFunctionalUiRepairApplicationFixture(root: string) {
  await mkdir(root, { recursive: true })
  const store = new SqliteGenerationRepository(join(root, 'generation.sqlite'))
  try {
    const fixture = await portableProjectTestFixture(root, store)
    const managed = new ManagedContentStore(root, store)
    const videoPath = join(root, 'six-second-original.mp4')
    const ffmpeg = createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
    const encoded = spawnSync(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-n',
      '-f', 'lavfi', '-i', 'testsrc2=size=960x540:rate=24', '-t', '6',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', videoPath],
    { windowsHide: true, timeout: 20000 })
    if (encoded.status !== 0) throw Error(`Fixture encode failed: ${encoded.stderr}`)
    const capture = async (filePath: string): Promise<ImportedResultContent> => {
      const imported = await managed.importFile(filePath), resolved = await managed.resolve(imported.content.id)
      fixture.originals.push(resolved)
      return { kind: 'managed', contentId: resolved.content.id, sha256: resolved.content.sha256,
        mimeType: resolved.content.mimeType, sizeBytes: resolved.content.sizeBytes }
    }
    const video = await capture(videoPath)
    if (video.kind !== 'managed') throw Error('Missing fixture video')
    const framePath = join(root, 'annotation-frame.png')
    const extracted = spawnSync(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-ss', '1',
      '-i', videoPath, '-frames:v', '1', '-n', framePath], { windowsHide: true, timeout: 20000 })
    if (extracted.status !== 0) throw Error(`Fixture frame extraction failed: ${extracted.stderr}`)
    const frame = await capture(framePath)
    if (frame.kind !== 'managed') throw Error('Missing fixture frame')
    const annotationPayload = { schemaVersion: 1, sourceRevision: video.sha256, version: 2,
      durationSeconds: 6, editRange: { startSeconds: 0.5, endSeconds: 4.5 },
      frames: [{ timestamp: 1, requestedTimestamp: 1, width: 960, height: 540,
        durationSeconds: 6, contentHash: frame.sha256,
        objects: [{ id: 'audit-rectangle', type: 'rectangle', points: [{ x: 0.15, y: 0.2 }, { x: 0.55, y: 0.6 }],
          color: '#ff0000', width: 0.01 }] }] }
    const annotationPath = join(root, 'annotation.json')
    await writeFile(annotationPath, JSON.stringify(annotationPayload))
    const annotation = await capture(annotationPath)
    const annotationId = 'functional-ui-video-annotation'
    const source = (kind: 'image' | 'video' | 'audio' | 'text', index: number): ImportedResultContent => {
      if (kind === 'video') return { ...video, width: 960, height: 540, durationMs: 6000 }
      const snapshot = fixture.bundle.results.find(item => item.mediaKind === kind &&
        (kind !== 'image' || item.id === (index === 0 ? 'snapshot-A' : 'snapshot-B')))!
      const { assetId: _asset, ...content } = snapshot.outputs[0]!.content as Extract<ImportedResultContent, { kind: 'managed' }>
      return content
    }
    const results: ImportedResultSnapshot[] = []
    for (const kind of ['image', 'video', 'audio', 'text'] as const) {
      for (let history = 1; history <= 3; history += 1) {
        const snapshotId = `${kind}-history-${history}`
        results.push({ id: snapshotId, workflowId: 'portable-canvas', workspaceItemId: 'portable-canvas',
          sourceNodeId: `node-${kind}`, mediaKind: kind, name: `${kind} history ${history}`,
          outputs: [0, 1].map(index => ({ id: `${snapshotId}-output-${index}`, index,
            role: index === 0 ? 'primary' : 'alternate', mediaKind: kind,
            name: `${kind} H${history} output ${index + 1}`, content: source(kind, index) })),
          selectedOutputId: `${snapshotId}-output-1`,
          sourceSummary: { label: 'Functional UI audit history', modelLabel: `Original ${kind} model label` },
          createdAt: `2026-10-0${history}T00:00:00.000Z` })
      }
    }
    const nodes: WorkflowNode[] = fixture.bundle.canvas.nodes.map((node): WorkflowNode => {
      if (node.type === 'image_asset' && node.id === 'node-asset') return { ...node,
        data: { ...node.data, assetId: 'asset-replacement', assetUrl: portableAssetUrl('asset-replacement'),
          name: '用户图片素材 · Current B' } }
      if (node.type === 'imported_result') return { ...node, data: { ...node.data,
        name: '固定旧输出 H1/O2', reference: { snapshotId: 'image-history-1', outputId: 'image-history-1-output-1' } } }
      if (node.type === 'image_generation') return { ...node, data: { ...node.data,
        label: '自定义 image / Named image',
        imageEditorSource: { ...node.data.imageEditorSource!, edgeId: 'image-edit-fixed-source' } },
        importedSelection: { snapshotId: 'image-history-3', outputId: 'image-history-3-output-1', mode: 'fallback' } }
      const kind = node.type.replace('_generation', '')
      if (!['image', 'video', 'audio', 'text'].includes(kind)) return node
      return { ...node, data: { ...node.data, label: `自定义 ${kind} / Named ${kind}` },
        importedSelection: { snapshotId: `${kind}-history-3`, outputId: `${kind}-history-3-output-1`, mode: 'fallback' } } as WorkflowNode
    })
    const videoWithHistory = nodes.find(node => node.type === 'video_generation')!
    const { importedSelection: _selection, ...videoBase } = videoWithHistory
    if (videoBase.type !== 'video_generation') throw Error('Missing video template')
    nodes.push(
      { id: 'video-source', type: 'video_asset', position: { x: 0, y: 780 },
        data: { assetId: 'audit-video', assetUrl: portableAssetUrl('audit-video'), name: '用户六秒视频',
          status: 'Active', namespace: 'public' } },
      { id: 'audio-source', type: 'audio_asset', position: { x: 450, y: 780 },
        data: { assetId: 'audit-audio', assetUrl: portableAssetUrl('audit-audio'), name: '用户音频',
          status: 'Active', namespace: 'public' } },
      { ...videoBase, id: 'video-edit', position: { x: 450, y: 1100 },
        data: { ...videoBase.data, label: '标注编辑草稿', prompt: 'Remove the marked object while preserving the original.',
          functionMode: 'video_editor', generationMode: 'edit', ratio: 'adaptive', duration: -1,
          primarySourceNodeId: 'video-source', primarySource: { kind: 'asset', assetId: 'audit-video' },
          annotationDocument: { id: annotationId, version: 2, sourceRevision: video.sha256 },
          editRange: annotationPayload.editRange } },
      { ...videoBase, id: 'video-frames', position: { x: 950, y: 780 },
        data: { ...videoBase.data, label: '固定首尾帧 · Pinned frames', generationMode: 'first_last_frame',
          frameInputs: { version: 1, slots: [
            { role: 'first_frame', edgeId: 'frame-first', sourceNodeId: 'node-image',
              source: { kind: 'imported', snapshotId: 'image-history-1', outputId: 'image-history-1-output-1' } },
            { role: 'last_frame', edgeId: 'frame-last', sourceNodeId: 'node-asset',
              source: { kind: 'asset', assetId: 'asset-image' } },
          ] } } },
    )
    const bundle = { ...fixture.bundle,
      manifest: { ...fixture.bundle.manifest, packageId: 'functional-ui-complete-fixture',
        title: '功能修复完整工程 / Functional repair project',
        runtimeBindingHints: nodes.flatMap((node): PortableRuntimeBindingHint[] => {
          if (node.type !== 'text_generation' && node.type !== 'image_generation' &&
              node.type !== 'video_generation' && node.type !== 'audio_generation') return []
          const mediaKind = node.type.replace('_generation', '') as PortableRuntimeBindingHint['mediaKind']
          const operation = node.type === 'image_generation' && node.data.functionMode === 'image_editor' ? 'image-edit'
            : node.type === 'video_generation' && node.data.functionMode === 'video_editor' ? 'video-edit'
            : node.type === 'audio_generation' ? `audio-${node.data.audioIntent ?? 'speech'}` : `${mediaKind}-generation`
          return [{ nodeId: node.id, mediaKind, requiredCapabilities: [operation], modelLabel: `Original ${mediaKind} model label` }]
        }) },
      canvas: { ...fixture.bundle.canvas, name: '功能修复完整工程', nodes,
        edges: fixture.bundle.canvas.edges.map(edge => edge.id === 'edge-old'
          ? { ...edge, binding: { mode: 'imported' as const, sourceNodeId: 'node-image',
            snapshotId: 'image-history-1', outputId: 'image-history-1-output-1' } } : edge).concat([
          { id: 'frame-first', sourceNodeId: 'node-image', sourceHandle: 'image', targetNodeId: 'video-frames',
            targetHandle: 'referenceImages', order: 0,
            binding: { mode: 'imported' as const, sourceNodeId: 'node-image', snapshotId: 'image-history-1', outputId: 'image-history-1-output-1' } },
          { id: 'frame-last', sourceNodeId: 'node-asset', sourceHandle: 'image', targetNodeId: 'video-frames',
            targetHandle: 'referenceImages', order: 1,
            binding: { mode: 'asset' as const, sourceNodeId: 'node-asset', assetId: 'asset-image' } },
          { id: 'image-edit-fixed-source', sourceNodeId: 'node-asset', sourceHandle: 'image',
            targetNodeId: 'node-image', targetHandle: 'referenceImages', order: 0,
            binding: { mode: 'asset' as const, sourceNodeId: 'node-asset', assetId: 'asset-image' } },
        ]) as WorkflowEdge[],
        groups: [{ id: 'group-A', name: '自定义分组 / Named group', color: 'blue' as const }] },
      results,
      materials: [
        ...fixture.bundle.materials.filter(item => item.id === 'asset-image'),
        { id: 'asset-replacement', name: 'Current replacement B', mediaKind: 'image' as const, content: source('image', 1) },
        { id: 'audit-video', name: '用户六秒视频', mediaKind: 'video' as const, content: { ...video, durationMs: 6000, width: 960, height: 540 } },
        { id: 'audit-audio', name: '用户音频', mediaKind: 'audio' as const, content: source('audio', 0) },
      ],
      inputs: [...fixture.bundle.inputs,
        { inputId: annotationId, kind: 'video_annotation' as const, name: 'Video annotation snapshot',
          content: annotation, descriptor: { inputId: annotationId, name: 'Video annotation snapshot',
            sourceAssetId: 'audit-video', sourceIdentity: video.sha256, documentRevision: 2, schemaVersion: 1 } },
        { inputId: frame.sha256, kind: 'image' as const, name: 'Annotation frame',
          content: frame, descriptor: { inputId: frame.sha256, contentHash: frame.sha256,
            mimeType: 'image/png', width: 960, height: 540, sizeBytes: frame.sizeBytes, sourceKind: 'annotation_frame' } },
      ] }
    bundle.canvas.edges.push({ id: 'fixed-old-asset-edge', sourceNodeId: 'node-asset', sourceHandle: 'image',
      targetNodeId: 'node-video', targetHandle: 'referenceImages', order: 1,
      binding: { mode: 'asset', sourceNodeId: 'node-asset', assetId: 'asset-image' } })
    const assembled = assemblePortableProject(bundle, fixture.originals)
    validatePortableBundleRelationships(assembled.bundle)
    const packagePath = join(root, 'complete-functional-ui.hoodproject')
    await writeProjectContainer({ destination: packagePath, format: 'zip', entries: assembled.entries,
      protectedDataDirectory: join(root, 'protected-data') })
    const staged = await stageProjectContainer(packagePath, join(root, 'selfcheck-staging'))
    const validated = await validateStagedPortableProject(staged)
    if (validated.canvas.nodes.length !== nodes.length || validated.canvas.edges.length !== bundle.canvas.edges.length ||
        validated.results.length !== 12 || validated.results.reduce((count, snapshot) => count + snapshot.outputs.length, 0) !== 24)
      throw Error('Fixture staged closure counts changed')
    const providerResultVideo = createFunctionalUiRepairProviderOutput(join(root, 'provider-result.mp4'))
    const videoFacts = await inspectVideoInputFile(videoPath, 'Video')
    const annotationFrameFacts = await inspectVideoInputFile(framePath, 'Image')
    assertVideoModelMediaFacts(videoFacts, 'video', 'doubao-seedance-2-5-260628')
    assertVideoModelMediaFacts(annotationFrameFacts, 'image', 'doubao-seedance-2-5-260628')
    const nativeImage = await sharp({ create: { width: 320, height: 180, channels: 3, background: '#4466aa' } })
      .png().toBuffer()
    const nativeAudioPath = join(root, 'native-result.wav')
    const nativeAudio = spawnSync(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-n',
      '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=16000', '-t', '1',
      '-c:a', 'pcm_s16le', nativeAudioPath], { windowsHide: true, timeout: 20000 })
    if (nativeAudio.status !== 0) throw Error(`Fixture native audio encode failed: ${nativeAudio.stderr}`)
    const nativeMedia = { image: nativeImage.toString('base64'), video: providerResultVideo,
      audio: (await readFile(nativeAudioPath)).toString('base64') }
    const media = { image: (await readFile(join(root, 'image-A.png'))).toString('base64'),
      video: (await readFile(videoPath)).toString('base64'), audio: (await readFile(join(root, 'audio.wav'))).toString('base64') }
    if (Object.keys(nativeMedia).some(kind => nativeMedia[kind as keyof typeof nativeMedia] === media[kind as keyof typeof media]))
      throw Error('Synthetic provider generation results must not alias imported input originals')
    const expected = { packagePath, nodeCount: nodes.length, edgeCount: bundle.canvas.edges.length,
      historyCount: 12, outputCount: 24, bundle: assembled.bundle,
      selfcheck: { status: 'Passed', stageAndValidate: true, explicitGenerationHints: validated.manifest.runtimeBindingHints.length,
        nodes: validated.canvas.nodes.length, edges: validated.canvas.edges.length, histories: validated.results.length,
        nativeGenerationMediaDistinctFromInputs: true, productionSeedanceMediaValidation: true,
        videoFacts, annotationFrameFacts },
      providerResultVideo, media, nativeMedia,
      sourceFiles: [videoPath, framePath, annotationPath] }
    await writeFile(join(root, 'expected.json'), JSON.stringify(expected, null, 2))
    return expected
  } finally { await store.close() }
}

/** Called only after the owned Electron process exits. These are synthetic native
 * generation records in the production repository, not real supplier executions. */
export async function seedFunctionalUiRepairNativeHistory(
  profile: string,
  workflow: WorkflowDocument,
  media: { image: string; video: string; audio: string },
  nodeIds: Readonly<Record<'image' | 'video' | 'audio' | 'text', string>>,
) {
  const directory = join(profile, 'video-tool')
  const store = new SqliteGenerationRepository(generationStoragePaths(directory).databasePath)
  try {
    const managed = new ManagedContentStore(directory, store)
    const seeded: { kind: string; runId: string; artifacts: string[] }[] = []
    for (const kind of ['image', 'video', 'audio', 'text'] as const) {
      const node = workflow.nodes.find(node => node.id === nodeIds[kind])
      if (!node) throw Error(`Missing native fixture node ${kind}`)
      if ((await store.transact(workflow.id, unit => unit.listNodeRuns(workflow.id, node.id))).items.length)
        throw Error('Native fixture must not overwrite existing runs')
      const versions = []
      for (let history = 1; history <= 3; history++) {
        const at = `2026-10-0${history}T06:00:00.000Z`
        const runId = `native-${kind}-run-${history}`
        const accepted = createAcceptedGenerationRun({
          type: 'start_generation', commandId: `native-${kind}-command-${history}`,
          workflowId: workflow.id, nodeId: node.id, mediaKind: kind,
          owner: { kind: 'canvas', workspaceItemId: workflow.projectId, workflowId: workflow.id, nodeId: node.id },
          inputSnapshot: { prompt: `Native ${kind} H${history} original recipe`, seed: history },
          configurationSnapshot: { modelLabel: `Native original ${kind} model`, outputCount: 2 },
          submittedBy: 'user', expectedNodeRevision: workflow.revision,
        }, history, { clock: { now: () => at }, ids: { nextId: () => runId } })
        const artifacts: GenerationArtifact[] = []
        for (let output = 0; output < 2; output++) {
          const content = kind === 'text'
            ? await managed.importText(`Native H${history} O${output}`, `Native text H${history} O${output} 原始正文`, 'plain')
            : (await managed.importFile(await (async () => {
              const file = join(directory, `native-${kind}-H${history}-O${output}.${kind === 'image' ? 'png' : kind === 'video' ? 'mp4' : 'wav'}`)
              await writeFile(file, Buffer.from(media[kind], 'base64'))
              return file
            })())).content
          await store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'project',
            ownerId: workflow.projectId, referenceId: runId + ':' + output, contentId: content.id } })
          artifacts.push(createGenerationArtifact({ run: accepted, role: kind, outputIndex: output,
            isPrimary: output === 0, availability: 'available', origin: 'provider_generation',
            locator: { kind: 'controlled_local', url: managedContentPreviewUrl(content.id) },
            contentIdentity: 'sha256:' + content.sha256,
            metadata: { contentId: content.id, sha256: content.sha256, mimeType: content.mimeType,
              sizeBytes: content.sizeBytes, ...(kind === 'video' ? { width: 960, height: 540, durationMs: 6000 } : {}) },
          }, { clock: { now: () => at }, ids: { nextId: () => `${runId}-output-${output}` } }))
        }
        const run = { ...accepted, status: 'succeeded' as const, completedAt: at,
          artifactIds: artifacts.map(artifact => artifact.id) }
        await store.transact(workflow.id, async unit => { await unit.insertRun(run); await unit.putArtifacts(artifacts) })
        versions.push({ run, artifacts })
        seeded.push({ kind, runId, artifacts: run.artifactIds })
      }
      const old = versions[0]!
      const selection = createGenerationSelection(workflow.id, node.id,
        { clock: { now: () => old.run.acceptedAt }, ids: { nextId: () => `native-${kind}-selection` } })
      await store.transact(workflow.id, unit => unit.insertSelection({ ...selection, policy: 'pinned',
        availability: 'available', hasNewerVersion: true, runId: old.run.id,
        artifactId: old.artifacts[1]!.id, submissionSequence: old.run.submissionSequence, acceptedAt: old.run.acceptedAt }))
    }
    return { syntheticNativeGeneration: true, realProviderCalls: 0, runs: seeded.length,
      outputs: seeded.reduce((total, run) => total + run.artifacts.length, 0), nodeIds, seeded }
  } finally { await store.close() }
}
