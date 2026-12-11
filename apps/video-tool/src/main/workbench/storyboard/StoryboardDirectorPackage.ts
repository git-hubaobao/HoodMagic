import { createHash } from 'node:crypto'
import type { ImportedResultContent } from '../../../shared/workbench/importedResults'
import type { PortableProjectBundle, PortableProjectInput } from '../../../shared/workbench/portableProject'
import { PORTABLE_PROJECT_DOCUMENTS } from '../../../shared/workbench/portableProject'
import type { PortableStoryboardDocument, StoryboardIdentityMap } from '../../../shared/workbench/portableStoryboard'
import { storyboardRecord, StoryboardInputError } from '../../../shared/workbench/storyboardValidation'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import type { ManagedContentStore } from '../library/ManagedContentStore'
import { DirectorPortableSources } from '../director/DirectorPortableSources'
import {
  parseDirectorPortableSource,
  validatePortableDirectorSource,
} from '../director/DirectorPortableSourceValidation'
import { parsePortableInputs } from '../projects/PortableProjectValidation'
import { readStagedProjectJson, type StagedProjectContainer } from '../projects/ProjectContainerReader'
import type { ProjectWriteEntry } from '../projects/ProjectContainerWriter'

export type StoryboardDirectorDocument = Readonly<{ version: 1; inputs: readonly PortableProjectInput[] }>
function fail(): never {
  throw new StoryboardInputError(
    'storyboard_director_package_invalid',
    'The frozen Director source or its original dependencies are incomplete or inconsistent.',
  )
}
const exportsOf = (document: PortableStoryboardDocument) =>
  new Set(
    document.books.flatMap((book) =>
      book.versions.flatMap((version) =>
        version.mediaSource?.director ? [version.mediaSource.director.exportId] : [],
      ),
    ),
  )
const contentKey = (content: ImportedResultContent) =>
  content.kind === 'managed' ? content.contentId : content.dependencyId
const same = (a: ImportedResultContent, b: ImportedResultContent) =>
  a.kind === 'managed' &&
  b.kind === 'managed' &&
  a.contentId === b.contentId &&
  a.sha256 === b.sha256 &&
  a.sizeBytes === b.sizeBytes &&
  a.mimeType === b.mimeType

/** Adapter only: uses the existing safe container and Director source validator.
 * Its virtual Canvas bundle is never published as a workflow. */
export class StoryboardDirectorPackage {
  private readonly sources: DirectorPortableSources
  private readonly inspected = new WeakSet<PortableProjectBundle>()
  constructor(
    store: WorkbenchStorePort,
    private readonly managed: ManagedContentStore,
  ) {
    this.sources = new DirectorPortableSources(store, managed)
  }
  async capture(
    document: PortableStoryboardDocument,
  ): Promise<{
    document: PortableStoryboardDocument
    director: StoryboardDirectorDocument
    entries: ProjectWriteEntry[]
  }> {
    const contents = new Map(document.contents.map((content) => [contentKey(content), content]))
    const inputs = new Map<string, PortableProjectInput>(),
      entries = new Map<string, ProjectWriteEntry>()
    const add = (input: PortableProjectInput, entry: ProjectWriteEntry) => {
      const old = contents.get(contentKey(input.content))
      if (old && !same(old, input.content)) fail()
      contents.set(contentKey(input.content), input.content)
      const previous = entries.get(entry.path)
      if (previous && (previous.sha256 !== entry.sha256 || previous.sizeBytes !== entry.sizeBytes)) fail()
      entries.set(entry.path, entry)
      const key = input.kind + ':' + input.inputId,
        previousInput = inputs.get(key)
      if (previousInput && !same(previousInput.content, input.content)) fail()
      inputs.set(key, input)
    }
    for (const exportId of exportsOf(document)) {
      let captured: Awaited<ReturnType<DirectorPortableSources['capture']>>
      try {
        captured = await this.sources.capture(exportId)
      } catch (error) {
        const code = (error as { code?: string }).code
        if (!['ENOENT', 'content_missing', 'project_scene_source_missing'].includes(code ?? '')) throw error
        const content: ImportedResultContent = {
          kind: 'missing',
          dependencyId: 'director-source:' + exportId,
          label: 'Missing frozen Director scene or texture original',
        }
        contents.set(content.dependencyId, content)
        inputs.set('scene:' + exportId, {
          inputId: exportId,
          kind: 'scene',
          name: 'Unavailable Director source',
          content,
          descriptor: { inputId: exportId, sourceKind: 'director_scene', schemaVersion: 1 },
        })
        continue
      }
      if (captured.source.kind !== 'text') fail()
      const bytes = Buffer.from(captured.source.text, 'utf8'),
        sha256 = createHash('sha256').update(bytes).digest('hex'),
        contentId = sha256 + '.txt'
      const content: ImportedResultContent = {
        kind: 'managed',
        contentId,
        sha256,
        sizeBytes: bytes.length,
        mimeType: 'text/plain',
      }
      add(
        { inputId: exportId, kind: 'scene', name: captured.source.name, content, descriptor: captured.descriptor },
        { path: 'originals/' + contentId, sha256, sizeBytes: bytes.length, source: { kind: 'bytes', bytes } },
      )
      for (const texture of captured.additional ?? []) {
        if (
          texture.source.kind !== 'file' ||
          typeof texture.descriptor.mimeType !== 'string' ||
          typeof texture.descriptor.contentHash !== 'string'
        )
          fail()
        const reference = parseDirectorPortableSource(
          JSON.parse(captured.source.text),
        ).snapshot.scene.assetReferences.find((item) => item.sha256 === texture.inputId)
        if (!reference) fail()
        const original = await this.managed.resolve(reference.contentId)
        const value = original.content
        if (
          value.sha256 !== texture.descriptor.contentHash ||
          value.sizeBytes !== texture.descriptor.sizeBytes ||
          value.mimeType !== texture.descriptor.mimeType
        )
          fail()
        const content: ImportedResultContent = {
          kind: 'managed',
          contentId: value.id,
          sha256: value.sha256,
          mimeType: value.mimeType,
          sizeBytes: value.sizeBytes,
        }
        add(
          { inputId: texture.inputId, kind: 'image', name: texture.name, content, descriptor: texture.descriptor },
          {
            path: 'originals/' + value.id,
            sha256: value.sha256,
            sizeBytes: value.sizeBytes,
            source: { kind: 'file', filePath: texture.source.filePath },
          },
        )
      }
    }
    return {
      document: { ...document, contents: [...contents.values()] },
      director: { version: 1, inputs: [...inputs.values()] },
      entries: [...entries.values()],
    }
  }
  async inspect(
    document: PortableStoryboardDocument,
    director: unknown,
    staged: StagedProjectContainer,
  ): Promise<PortableProjectBundle> {
    storyboardRecord(director, ['version', 'inputs'])
    const inputs = parsePortableInputs(director),
      required = exportsOf(document),
      scenes = inputs.filter((input) => input.kind === 'scene')
    if (
      inputs.some((input) => input.kind !== 'scene' && input.kind !== 'image') ||
      scenes.length !== required.size ||
      scenes.some((input) => !required.has(input.inputId))
    )
      fail()
    const contents = new Map(document.contents.map((content) => [contentKey(content), content]))
    const reachable = new Set([
      ...document.books.flatMap((book) => [
        ...book.versions.flatMap((version) => (version.mediaSource ? [version.mediaSource.contentId] : [])),
        ...book.snapshots.flatMap((snapshot) => snapshot.contentIds),
      ]),
      ...inputs.map((input) => contentKey(input.content)),
    ])
    if (document.contents.some((content) => !reachable.has(contentKey(content)))) fail()
    for (const content of document.contents)
      if (content.kind === 'managed') {
        const file = staged.files.get('originals/' + content.contentId)
        if (!file || file.sha256 !== content.sha256 || file.sizeBytes !== content.sizeBytes) fail()
      }
    for (const input of inputs) {
      const declared = contents.get(contentKey(input.content))
      if (input.content.kind === 'missing') {
        if (
          input.kind !== 'scene' ||
          input.content.dependencyId !== 'director-source:' + input.inputId ||
          declared?.kind !== 'missing'
        )
          fail()
        continue
      }
      if (!declared || !same(declared, input.content)) fail()
    }
    const bundle: PortableProjectBundle = {
      manifest: {
        format: 'hoodmagic-project',
        formatVersion: 2,
        packageId: 'storyboard-director-adapter',
        title: 'Storyboard source originals',
        createdAt: '1970-01-01T00:00:00.000Z',
        producerVersion: '1',
        canvasSchema: 'hoodmagic-canvas-intent/2',
        documents: { ...PORTABLE_PROJECT_DOCUMENTS, storyboards: 'canvas/storyboards.json' },
        files: document.contents.flatMap((content) =>
          content.kind === 'managed'
            ? [
                {
                  path: 'blobs/' + content.contentId,
                  role: 'original' as const,
                  mimeType: content.mimeType,
                  sha256: content.sha256,
                  sizeBytes: content.sizeBytes,
                },
              ]
            : [],
        ),
        externalDependencies: [],
        runtimeBindingHints: [],
      },
      canvas: {
        schema: 'hoodmagic-canvas-intent/2',
        name: 'Storyboard sources',
        viewport: { x: 0, y: 0, zoom: 1 },
        nodes: [],
        edges: [],
        groups: [],
      },
      inputs,
      materials: [],
      results: [],
      storyboards: document,
    }
    const usedTextures = new Set<string>()
    for (const input of scenes) {
      if (input.content.kind === 'missing') continue
      const source = validatePortableDirectorSource(
        bundle,
        input,
        await readStagedProjectJson(staged, 'originals/' + input.content.contentId),
      )
      for (const texture of source.snapshot.scene.assetReferences) usedTextures.add(texture.sha256)
    }
    if (inputs.some((input) => input.kind === 'image' && !usedTextures.has(input.inputId))) fail()
    this.inspected.add(bundle)
    return bundle
  }
  async install(bundle: PortableProjectBundle, ids: StoryboardIdentityMap): Promise<void> {
    if (!this.inspected.has(bundle)) fail()
    for (const input of bundle.inputs)
      if (input.kind === 'scene' && input.content.kind === 'managed') {
        const newId = ids.history[input.inputId]
        if (!newId) fail()
        await this.sources.install(input, newId, bundle)
      }
  }
}
