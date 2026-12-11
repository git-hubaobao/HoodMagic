import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import { createPrimaryWorkflow, type WorkflowTextGenerationNode } from '@hoodmagic/video-core'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { ManagedTextMediaInputStore } from '../../features/generation/text/ManagedTextMediaInputStore'
import { ManagedTextDocumentInputStore } from '../../features/generation/text/ManagedTextDocumentInputStore'
import { PDFDocument, rgb } from 'pdf-lib'
import { bundledVideoTranscoder } from '../../videos/videoPreviewProxy'
import { ManagedContentStore } from '../library/ManagedContentStore'
import { CanvasProjectCollector } from './CanvasProjectCollector'
import { allocateProjectIdentities, remapPortableProject } from './PortableProjectIdentityMap'
import {
  parsePortableInputs,
  validatePortableBundleRelationships,
  validateStagedPortableProject,
} from './PortableProjectValidation'
import { rewritePortableHistorySnapshot } from './PortableTransferredHistory'
import { stageProjectContainer } from './ProjectContainerReader'
import { writeProjectContainer } from './ProjectContainerWriter'
import { ProjectPortableInputs } from './ProjectPortableInputs'

const parent = resolve('../../tmp/text-media-portable-tests')
let root: string
let video: Buffer
let audio: Buffer
const databases: SqliteGenerationRepository[] = []
beforeAll(async () => {
  await mkdir(parent, { recursive: true })
  root = await mkdtemp(join(parent, 'case-'))
  const mp4 = join(root, 'original.mp4'),
    wav = join(root, 'original.wav')
  await Promise.all([
    promisify(execFile)(
      bundledVideoTranscoder(),
      [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=red:s=160x120:r=8:d=1',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        mp4,
      ],
      { windowsHide: true, timeout: 20_000 },
    ),
    promisify(execFile)(
      bundledVideoTranscoder(),
      ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'pcm_s16le', wav],
      { windowsHide: true, timeout: 20_000 },
    ),
  ])
  ;[video, audio] = await Promise.all([readFile(mp4), readFile(wav)])
}, 30_000)
afterAll(async () => {
  for (const database of databases) await database.close()
  if (root && relative(parent, root).startsWith('case-')) await rm(root, { recursive: true, force: true })
})
async function profile(name: string) {
  const directory = join(root, name)
  await mkdir(directory)
  const database = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  databases.push(database)
  const managed = new ManagedContentStore(directory, database)
  const unrelated = vi.fn(async (): Promise<never> => {
    throw new Error('Unrelated editor/provider call')
  })
  const bridge = new ProjectPortableInputs({
    dataDirectory: directory,
    managed,
    documents: { original: unrelated, installOriginal: unrelated },
    annotations: { portable: unrelated, installPortable: unrelated },
  })
  return { directory, database, managed, bridge, unrelated, media: new ManagedTextMediaInputStore(directory) }
}
async function fixture(name: string) {
  const source = await profile(`source-${name}`)
  const uploaded = await source.media.put('video', video, 'original.mp4')
  const clip = { ...uploaded, processing: { ...uploaded.processing, startSeconds: 0.2, endSeconds: 0.8, maxFrames: 2 } }
  const speech = await source.media.put('audio', audio, 'original.wav')
  const workflow = createPrimaryWorkflow(name)
  const node: WorkflowTextGenerationNode = {
    id: 'text-node',
    type: 'text_generation',
    position: { x: 0, y: 0 },
    data: {
      label: 'Analyze',
      prompt: 'Describe input',
      providerId: '',
      model: '',
      temperature: 0.5,
      maxTokens: 64,
      attachments: [clip, speech],
    },
  }
  workflow.nodes = [node]
  workflow.edges = []
  const data = createDefaultVideoToolData()
  data.workspaceItems = [
    {
      id: workflow.projectId,
      title: 'Media',
      kind: 'canvas',
      workflowOwnerId: workflow.projectId,
      createdAt: workflow.createdAt,
      updatedAt: workflow.updatedAt,
      sortOrder: 0,
    },
  ]
  const collector = new CanvasProjectCollector({
    dataDirectory: source.directory,
    store: source.database,
    managed: source.managed,
    readData: async () => data,
    getWorkflow: async () => workflow,
    getProjection: async () => ({ watermark: 0, runs: [], artifacts: [], selections: [] }),
    captureInput: source.bridge.capture,
    resolveArtifact: source.unrelated,
    resolveImageArtifact: source.unrelated,
    resolveVideoTask: source.unrelated,
  })
  const collect = (operationId: string) =>
    collector.collect({
      operationId,
      workspaceItemId: workflow.projectId,
      expectedRevision: workflow.revision,
    })
  return { source, workflow, clip, speech, collect }
}

describe('portable text video/audio original closure', () => {
  it('exports and restores Markdown and visual PDF originals with ordered document descriptors', async () => {
    const f = await fixture('documents'), sourceDocuments = new ManagedTextDocumentInputStore(f.source.directory)
    const note = await sourceDocuments.put(Buffer.from('Document closure: maple-29'), 'reference.md')
    const pdf = await PDFDocument.create(); pdf.addPage([30, 30]).drawRectangle({ x: 0, y: 0, width: 30, height: 30, color: rgb(0, 0, 1) })
    const visual = await sourceDocuments.put(await pdf.save(), 'visual.pdf')
    const node = f.workflow.nodes[0]; if (node?.type !== 'text_generation') throw new Error('Text node missing')
    node.data.attachments = [note, visual]
    const captured = await f.collect('export-document-originals')
    expect(captured.bundle.inputs.map(input => input.kind)).toEqual(['document', 'document'])
    expect(captured.bundle.manifest.externalDependencies).toEqual([])
    expect(JSON.stringify(captured.bundle)).not.toContain(root)
    const destination = join(root, 'document-project')
    await writeProjectContainer({ destination, format: 'folder', entries: captured.entries, protectedDataDirectory: f.source.directory })
    const staged = await stageProjectContainer(destination, join(root, 'staged-documents'))
    const bundle = await validateStagedPortableProject(staged)
    await unlink(join(sourceDocuments.directory, note.inputId + '.original'))
    await unlink(join(sourceDocuments.directory, visual.inputId + '.original'))
    const target = await profile('target-documents')
    for (const input of bundle.inputs) {
      if (input.content.kind !== 'managed') throw new Error('Document original missing')
      const file = staged.files.get('blobs/' + input.content.contentId)
      if (!file) throw new Error('Staged original missing')
      await target.managed.importFile(file.filePath, { originalName: input.name })
    }
    const ids = allocateProjectIdentities(bundle)
    await target.bridge.install(bundle, ids, [], 'import-documents')
    const imported = remapPortableProject(bundle, ids).canvas.nodes[0]
    expect(imported).toMatchObject({ data: { attachments: [note, visual] } })
    const reopened = new ManagedTextDocumentInputStore(target.directory)
    expect((await reopened.read(note)).text).toContain('maple-29')
    expect((await reopened.read(visual)).pages).toHaveLength(1)
    expect(() => validatePortableBundleRelationships({ ...bundle, inputs: bundle.inputs.filter(input => input.inputId !== visual.inputId) })).toThrow('no matching portable original')
    const missing = await f.collect('document-originals-missing')
    expect(missing.bundle.inputs.map(input => input.content.kind)).toEqual(['missing', 'missing'])
    expect(missing.bundle.canvas.nodes[0]).toMatchObject({ data: { attachments: [note, visual] } })
  }, 15_000)

  it.each(['folder', 'zip'] as const)(
    'captures and imports %s originals with content identities and sampling intact in a fresh profile',
    async (format) => {
      const f = await fixture(format)
      const captured = await f.collect(`export-${format}`)
      expect(captured.bundle.inputs.map((input) => input.kind)).toEqual(['video', 'audio'])
      expect(captured.bundle.manifest.externalDependencies).toEqual([])
      expect(captured.entries.filter((entry) => entry.path.startsWith('blobs/'))).toHaveLength(2)
      expect(JSON.stringify(captured.bundle)).not.toContain(root)
      const destination = join(root, format === 'zip' ? 'media.hoodproject' : 'media-project')
      await writeProjectContainer({
        destination,
        format,
        entries: captured.entries,
        protectedDataDirectory: f.source.directory,
      })
      const staged = await stageProjectContainer(destination, join(root, `staged-${format}`))
      const bundle = await validateStagedPortableProject(staged)
      // Source deletion proves import uses the included original rather than
      // a surviving source-profile file or a preview.
      await unlink(join(f.source.media.directory, `${f.clip.inputId}.video`))
      await unlink(join(f.source.media.directory, `${f.speech.inputId}.audio`))
      const target = await profile(`target-${format}`)
      for (const input of bundle.inputs) {
        if (input.content.kind !== 'managed') throw new Error('Original missing')
        const file = staged.files.get(`blobs/${input.content.contentId}`)
        if (!file) throw new Error('Staged original missing')
        await target.managed.importFile(file.filePath, { originalName: input.name })
      }
      const ids = allocateProjectIdentities(bundle)
      await target.bridge.install(bundle, ids, [], `import-${format}`)
      const remapped = remapPortableProject(bundle, ids)
      const imported = remapped.canvas.nodes[0]
      if (imported?.type !== 'text_generation') throw new Error('Text node missing')
      expect(imported.data.attachments).toEqual([f.clip, f.speech])
      const reopened = new ManagedTextMediaInputStore(target.directory)
      expect(Buffer.from(await reopened.read(f.clip))).toEqual(video)
      expect(Buffer.from(await reopened.read(f.speech))).toEqual(audio)
      expect(await target.bridge.capture('video', f.clip.inputId, f.clip)).toMatchObject({ descriptor: f.clip })
      expect(target.unrelated).not.toHaveBeenCalled()
    },
    30_000,
  )

  it('declares a missing original, keeps the attachment and refuses byte tampering', async () => {
    const f = await fixture('missing')
    await unlink(join(f.source.media.directory, `${f.speech.inputId}.audio`))
    const captured = await f.collect('missing-original')
    const input = captured.bundle.inputs.find((input) => input.kind === 'audio')
    expect(input?.content.kind).toBe('missing')
    expect(captured.bundle.manifest.externalDependencies).toHaveLength(1)
    expect(captured.bundle.canvas.nodes[0]).toMatchObject({ data: { attachments: [f.clip, f.speech] } })
    expect(() => validatePortableBundleRelationships(captured.bundle)).not.toThrow()
    const path = join(f.source.media.directory, `${f.clip.inputId}.video`)
    const changed = Buffer.from(video)
    changed[changed.length - 1] = ((changed[changed.length - 1] ?? 0) + 1) % 256
    await writeFile(path, changed)
    await expect(f.collect('tampered-original')).rejects.toMatchObject({ code: 'managed_text_media_input_tampered' })
  }, 15_000)

  it('validates nested processing exactly and rejects paths, mismatched identities and incomplete media closure', async () => {
    const f = await fixture('unsafe')
    const captured = await f.collect('safe-export')
    const input = captured.bundle.inputs.find((input) => input.kind === 'video')
    if (!input) throw new Error('Video input missing')
    for (const descriptor of [
      { ...input.descriptor, filePath: join(root, 'original.mp4') },
      { ...input.descriptor, processing: { ...f.clip.processing, path: join(root, 'original.mp4') } },
      { ...input.descriptor, processing: { ...f.clip.processing, maxFrames: 99 } },
      { ...input.descriptor, inputId: 'a'.repeat(64) },
    ])
      expect(() => parsePortableInputs({ version: 1, inputs: [{ ...input, descriptor }] })).toThrow()
    const withoutVideo = {
      ...captured.bundle,
      inputs: captured.bundle.inputs.filter((input) => input.kind !== 'video'),
    }
    expect(() => validatePortableBundleRelationships(withoutVideo)).toThrow('no matching portable original')
    const snapshot = { attachments: [f.clip, f.speech] }
    expect(rewritePortableHistorySnapshot(snapshot, captured.bundle, (id) => id)).toEqual(snapshot)
    expect(() => rewritePortableHistorySnapshot(snapshot, withoutVideo, (id) => id)).toThrow()
  }, 15_000)
})
