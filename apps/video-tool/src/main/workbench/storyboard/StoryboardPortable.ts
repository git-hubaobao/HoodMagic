import { portablePortraitReferences } from '../projects/PortablePortraitReferences'
import { randomUUID } from 'node:crypto'
import { remapStoryboardMentionBindingId, remapStoryboardMentions } from '../../../shared/workbench/storyboardMentions'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'

/** Match DirectorPortableSources.install; imported scene revisions start at one. */
export function remapStoryboardDirectorSource(
  source: NonNullable<StoryboardMediaSource['director']>,
  exportId: string,
): NonNullable<StoryboardMediaSource['director']> {
  const namespace = workbenchFingerprint(['portable-director', exportId])
  return {
    exportId,
    sceneId: `scene-${namespace.slice(0, 32)}`,
    sceneRevision: 1,
    shotId: `shot-${workbenchFingerprint([namespace, 'shot', source.shotId]).slice(0, 32)}`,
    cameraId: `camera-${workbenchFingerprint([namespace, 'camera', source.cameraId]).slice(0, 32)}`,
  }
}
import type { JsonObject, JsonValue } from '@hoodmagic/generation-core'
import type {
  PortableStoryboardDocument,
  PortableStoryboardBook,
  StoryboardIdentityMap,
} from '../../../shared/workbench/portableStoryboard'
import type {
  StoryboardCellVersion,
  StoryboardCellValue,
  StoryboardCellDraft,
  StoryboardMediaSource,
} from '../../../shared/workbench/storyboardContracts'
import { parseImportedResultContent } from '../../../shared/workbench/importedResults'
import {
  parseStoryboardColumn,
  parseStoryboardDefaults,
  parseStoryboardDraft,
  parseStoryboardValue,
  storyboardArray as arr,
  storyboardIdentity as id,
  storyboardInteger as integer,
  storyboardText as text,
  storyboardRecord as rec,
  storyboardEnum as en,
  StoryboardInputError,
} from '../../../shared/workbench/storyboardValidation'
const fail = (message: string): never => {
  throw new StoryboardInputError('storyboard_portable_invalid', message)
}
const date = (v: unknown): string => {
  const s = text(v, 50)
  if (!Number.isFinite(Date.parse(s))) fail('Invalid timestamp.')
  return s
}
const optionalDate = (r: Record<string, unknown>) => (r.deletedAt === undefined ? {} : { deletedAt: date(r.deletedAt) })
const vector = (v: unknown): Record<string, number> =>
  Object.fromEntries(
    Object.entries(rec(v, Object.keys(v && typeof v === 'object' ? v : {}))).map(([k, n]) => [id(k), integer(n)]),
  )
const forbidden =
  /^(?:apiKey|api_key|authorization|credentials?|password|token|accessToken|refreshToken|secret|clientSecret|privateKey|filePath|localFilePath|relativePath|url|previewUrl|baseUrl|endpoint|signedUrl|providerProfileId|modelConfigId|providerId|modelId|voiceId|textModelConfigId|imageModelConfigId|audioModelConfigId)$/iu
/** Frozen provenance is data, never an executable request. Only recipe vocabulary is accepted. */
const snapshotKeys = new Set(
  'promptSource mentions mentionDialect dialect bindingId bindingMode ordinal historySource sourceVersionId inputSnapshot configurationSnapshot dependencyGuard requestFingerprint expectedStructureRevision expectedDefaultsRevision expectedValueRevision expectedDraftRevision cells target draft parameters contextSelections mediaSelections documentText attachments processing inputId inputs bindings imageInputs version creation parameterState schemaId values audioIntent audioContent instruction startSeconds endSeconds fps maxFrames samplingMode canvasOwner compiled graph foreignHistory workflowId workflowRevision nodeId targetNodeId ownerNodeId bookId rowId columnId cellId slotId versionId snapshotId acceptedRevisions structure defaults compilerVersion capabilityVersion semanticHash preview state prompt segments configuration references diagnostics contextToken role order original source contentId sha256 mediaKind mimeType sizeBytes width height durationMs availability name director exportId sceneId sceneRevision shotId cameraId origin sourceRunId sourceArtifactId sourceNodeId sourcePortId targetPortId contentIdentity contentHash outputMediaKind storyboard model text kind invocationInputs resolution ratio aspectRatio duration durationSeconds generateAudio enableWebSearch watermark returnLastFrame generationMode mode seed disabledParameters reason code message severity contentIds language maxTokens temperature count quality outputFormat speed pitch volume sampleRate format instrumental lyrics musicInputMode speechInstruction includedInVideoInput'.split(
    ' ',
  ),
)
snapshotKeys.add('canvasReferences')
snapshotKeys.add('textContentId')
snapshotKeys.add('officialRegistrations')
snapshotKeys.add('registrationId')
// Preserve reviewed visible controls in portable frozen recipes. Native host receipts
// and credentials still pass through the independent forbidden-field policy above.
for (const key of 'promptCleared advancedOptions imageAdvancedOptions audioContent audioParameterState audioModeDrafts modePrompts referenceId expansionUp expansionDown expansionLeft expansionRight stream partialImages layerDecomposition layerResolution boundingBoxes colorPalette hex artStyle sketchWeight sketchExtraction sketchColors background inputFidelity moderation outputCompression promptOptimizer styleType styleWeight promptOptimizeMode negativePrompt promptExtend promptExtendMode thinking thinkingLevel sequential imageOperation sceneReferenceIndex styleReferenceIndex imageReference imageFidelity humanFidelity resultType asmrMode bgmPrompt'.split(' ')) snapshotKeys.add(key)
function snapshotJson(value: unknown, strict: boolean, key = '', depth = 0): JsonValue {
  if (depth > 32) return fail('Snapshot nesting limit exceeded.')
  if (value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)))
    return value
  if (typeof value === 'string') {
    text(value)
    if (
      !['text', 'prompt', 'promptSource', 'message', 'name', 'documentText', 'lyrics', 'speechInstruction', 'instruction'].includes(
        key,
      ) &&
      /^(?:[a-z]:[\\/]|\\\\|file:|https?:)/iu.test(value)
    ) {
      if (strict) fail('Private locator in snapshot.')
      return ''
    }
    return value
  }
  if (Array.isArray(value)) return arr(value, (v) => snapshotJson(v, strict, key, depth + 1), 20000)
  if (!value || typeof value !== 'object') return fail('Invalid snapshot JSON.')
  const result: Record<string, JsonValue> = {}
  for (const [k, v] of Object.entries(value)) {
    if (v === undefined) continue
    if (forbidden.test(k)) {
      if (strict) fail('Executable or private snapshot field.')
      continue
    }
    if (key !== 'acceptedRevisions' && !snapshotKeys.has(k)) {
      if (strict) fail('Unsupported snapshot field: ' + k)
      continue
    }
    result[k] = snapshotJson(v, strict, k, depth + 1)
  }
  return result
}
const source = (value: unknown): StoryboardMediaSource => {
  const r = rec(value, [
    'contentId',
    'mediaKind',
    'name',
    'availability',
    'width',
    'height',
    'durationMs',
    'sourceRunId',
    'sourceArtifactId',
    'director',
  ])
  let director: StoryboardMediaSource['director']
  if (r.director !== undefined) {
    const d = rec(r.director, ['exportId', 'sceneId', 'sceneRevision', 'shotId', 'cameraId'])
    director = {
      exportId: id(d.exportId),
      sceneId: id(d.sceneId),
      sceneRevision: integer(d.sceneRevision),
      shotId: id(d.shotId),
      cameraId: id(d.cameraId),
    }
  }
  return {
    contentId: id(r.contentId),
    mediaKind: en(r.mediaKind, ['image', 'video', 'audio']),
    name: text(r.name, 1024),
    availability: en(r.availability, ['available', 'missing', 'pending']),
    ...Object.fromEntries(
      ['width', 'height', 'durationMs'].filter((k) => r[k] !== undefined).map((k) => [k, integer(r[k])]),
    ),
    ...(r.sourceRunId === undefined ? {} : { sourceRunId: id(r.sourceRunId) }),
    ...(r.sourceArtifactId === undefined ? {} : { sourceArtifactId: id(r.sourceArtifactId) }),
    ...(director ? { director } : {}),
  }
}
function version(value: unknown): StoryboardCellVersion {
  const r = rec(value, [
    'versionId',
    'cellId',
    'origin',
    'value',
    'text',
    'mediaSource',
    'createdAt',
    'sourceRunId',
    'sourceArtifactId',
    'frozenInputId',
    'foreignHistory',
  ])
  if ([r.value, r.text, r.mediaSource].filter((v) => v !== undefined).length !== 1)
    fail('A version must have exactly one content payload.')
  return {
    versionId: id(r.versionId),
    cellId: id(r.cellId),
    origin: en(r.origin, ['manual', 'import', 'generation', 'restore']),
    createdAt: date(r.createdAt),
    ...(r.value === undefined ? {} : { value: parseStoryboardValue(r.value) }),
    ...(r.text === undefined ? {} : { text: text(r.text) }),
    ...(r.mediaSource === undefined ? {} : { mediaSource: source(r.mediaSource) }),
    ...Object.fromEntries(
      ['sourceRunId', 'sourceArtifactId', 'frozenInputId'].filter((k) => r[k] !== undefined).map((k) => [k, id(r[k])]),
    ),
    foreignHistory: true,
  }
}
function book(value: unknown): PortableStoryboardBook {
  const r = rec(value, ['document', 'versions', 'snapshots','retainedOnly']),
    d = rec(r.document, ['book', 'columns', 'rows', 'cells']),
    b = rec(d.book, [
      'bookId',
      'title',
      'schemaVersion',
      'revision',
      'structureRevision',
      'defaultsRevision',
      'defaults',
      'globalContext',
      'createdAt',
      'updatedAt',
      'deletedAt',
    ])
  if (b.schemaVersion !== 1) fail('Unsupported storyboard document schema.')
  const document = {
    book: {
      bookId: id(b.bookId),
      title: text(b.title, 256),
      schemaVersion: 1 as const,
      revision: integer(b.revision),
      structureRevision: integer(b.structureRevision),
      defaultsRevision: integer(b.defaultsRevision),
      defaults: parseStoryboardDefaults(b.defaults),
      globalContext: text(b.globalContext),
      createdAt: date(b.createdAt),
      updatedAt: date(b.updatedAt),
      ...optionalDate(b),
    },
    columns: arr(
      d.columns,
      (v) => {
        const c = rec(v, [
          'columnId',
          'bookId',
          'kind',
          'binding',
          'title',
          'revision',
          'options',
          'generationDefaults',
          'deletedAt',
        ])
        return {
          ...parseStoryboardColumn({ title: c.title, kind: c.kind, binding: c.binding, options: c.options }),
          columnId: id(c.columnId),
          bookId: id(c.bookId),
          revision: integer(c.revision),
          generationDefaults: portablePortraitReferences(parseStoryboardDraft(c.generationDefaults)),
          ...optionalDate(c),
        }
      },
      200,
    ),
    rows: arr(
      d.rows,
      (v) => {
        const x = rec(v, ['rowId', 'bookId', 'orderKey', 'shotNumber', 'title', 'revision', 'deletedAt'])
        return {
          rowId: id(x.rowId),
          bookId: id(x.bookId),
          orderKey: integer(x.orderKey),
          shotNumber: text(x.shotNumber, 256),
          title: text(x.title, 256),
          revision: integer(x.revision),
          ...optionalDate(x),
        }
      },
      10000,
    ),
    cells: arr(
      d.cells,
      (v) => {
        const c = rec(v, [
          'cellId',
          'bookId',
          'rowId',
          'columnId',
          'value',
          'currentValueVersionId',
          'valueRevision',
          'draft',
          'draftRevision',
          'revision',
        ])
        return {
          cellId: id(c.cellId),
          bookId: id(c.bookId),
          rowId: id(c.rowId),
          columnId: id(c.columnId),
          value: parseStoryboardValue(c.value),
          ...(c.currentValueVersionId === undefined ? {} : { currentValueVersionId: id(c.currentValueVersionId) }),
          valueRevision: integer(c.valueRevision),
          draft: portablePortraitReferences(parseStoryboardDraft(c.draft)),
          draftRevision: integer(c.draftRevision),
          revision: integer(c.revision),
        }
      },
      200000,
    ),
  }
  const versions = arr(r.versions, version, 200000),
    snapshots = arr(
      r.snapshots,
      (v) => {
        const s = rec(v, [
          'snapshotId',
          'bookId',
          'rowId',
          'acceptedRevisions',
          'compilerVersion',
          'semanticHash',
          'snapshot',
          'contentIds',
        ])
        const hash = text(s.semanticHash, 64)
        if (!/^[a-f0-9]{64}$/u.test(hash)) fail('Invalid snapshot checksum.')
        return {
          snapshotId: id(s.snapshotId),
          bookId: id(s.bookId),
          rowId: id(s.rowId),
          acceptedRevisions: vector(s.acceptedRevisions),
          compilerVersion: text(s.compilerVersion, 128),
          semanticHash: hash,
          snapshot: portablePortraitReferences(snapshotJson(s.snapshot, true)) as JsonObject,
          contentIds: arr(s.contentIds, id, 10000),
        }
      },
      20000,
    )
  if(r.retainedOnly!==undefined&&(r.retainedOnly!==true||!document.book.deletedAt||!snapshots.length||document.cells.some(cell=>cell.value.kind!=='empty'||cell.draft.prompt||cell.draft.references?.length)))fail('A retained-only owner must contain removed current content and immutable generation snapshots.')
  return { document, versions, snapshots,...(r.retainedOnly===true?{retainedOnly:true as const}:{}) }
}
const slots = (value: StoryboardCellValue) => (value.kind === 'media' || value.kind === 'motion' ? value.slots : [])
export function parsePortableStoryboard(value: unknown): PortableStoryboardDocument {
  const r = rec(value, ['version', 'scope', 'books', 'contents', 'bindingHints'])
  if (r.version !== 1) fail('Unsupported portable storyboard schema.')
  const result: PortableStoryboardDocument = {
    version: 1,
    scope: en(r.scope, ['current', 'history']),
    books: arr(r.books, book, 1000),
    contents: arr(r.contents, parseImportedResultContent, 200000),
    ...(r.bindingHints === undefined
      ? {}
      : {
          bindingHints: arr(r.bindingHints, (v) => {
            const h = rec(v, ['ownerId', 'field', 'modelLabel'])
            return { ownerId: id(h.ownerId), field: text(h.field, 128), modelLabel: text(h.modelLabel, 256) }
          }),
        }),
  }
  validateStoryboardClosure(result)
  return result
}
export function validateStoryboardClosure(value: PortableStoryboardDocument): void {
  const all = new Set<string>()
  const contents = new Set<string>()
  for (const content of value.contents) {
    const key = content.kind === 'managed' ? content.contentId : content.dependencyId
    if (contents.has(key)) fail('Duplicate content declaration.')
    contents.add(key)
  }
  const register = (ids: readonly string[]) => {
    for (const key of ids) {
      if (all.has(key)) fail('Duplicate portable identity.')
      all.add(key)
    }
  }
  register(value.books.map((x) => x.document.book.bookId))
  for (const item of value.books) {
    const { document: d, versions, snapshots } = item,
      b = d.book.bookId
    register(d.rows.map((x) => x.rowId))
    register(d.columns.map((x) => x.columnId))
    register(d.cells.map((x) => x.cellId))
    register(versions.map((x) => x.versionId))
    register(snapshots.map((x) => x.snapshotId))
    const rows = new Set(d.rows.map((x) => x.rowId)),
      columns = new Map(d.columns.map((x) => [x.columnId,x])),
      linked = new Set(d.columns.filter(x => x.kind === 'linked_outputs').map(x => x.columnId)),
      cells = new Map(d.cells.map((x) => [x.cellId, x])),
      vs = new Map(versions.map((x) => [x.versionId, x])),
      pairs = new Set<string>()
    const checkValue = (v: StoryboardCellValue, cellId: string) => {
      for (const s of slots(v)) {
        if (!s.selectedVersionId) continue
        const version = vs.get(s.selectedVersionId)
        if (version?.cellId !== cellId) fail('An adopted version belongs to a missing or different cell.')
        if (!version?.mediaSource) fail('An adopted slot requires a media version.')
      }
    }
    const mediaSlots = new Set(d.cells.flatMap((c) => slots(c.value).map((s) => s.slotId)))
    const slotOwners = new Map<string, string>()
    for (const c of d.cells)
      for (const slot of slots(c.value)) {
        const owner = slotOwners.get(slot.slotId)
        if (owner && owner !== c.cellId) fail('A slot belongs to multiple cells.')
        slotOwners.set(slot.slotId, c.cellId)
      }
    const checkDraft = (draft: StoryboardCellDraft, kind: string) => {
      if (draft.modelConfigId || draft.parameters.voiceId) fail('Executable model or voice binding in package.')
      if (draft.audioParameterState?.values.voiceId || draft.audioParameterState?.values.speaker) fail('Executable voice binding in package.')
      for (const mode of Object.values(draft.audioModeDrafts ?? {})) if (mode.modelConfigId || mode.voice || mode.parameterState?.values.voiceId || mode.parameterState?.values.speaker) fail('Executable dormant audio binding in package.')
      for (const c of draft.contextSelections) if (!cells.has(c)) fail('Missing context cell.')
      for (const v of draft.mediaSelections) if (!mediaSlots.has(v)) fail('Missing draft media slot.')
      for (const reference of draft.references ?? []) {
        const source = reference.source
        if (source.kind === 'managed' || source.kind === 'library') { if (!contents.has(source.contentId)) fail('Undeclared draft original.') }
        else if (source.kind === 'document') {
          if (!['text','motion'].includes(kind)) fail('Document references require a text or motion draft.')
          if (!contents.has(source.contentId) || !contents.has(source.textContentId)) fail('Undeclared document original or extracted text.')
        }
        else if (source.kind === 'storyboard_context') { if (!cells.has(source.cellId)) fail('Missing draft context cell.') }
        else if (!cells.has(source.cellId) || slotOwners.get(source.slotId) !== source.cellId) fail('Missing or foreign draft media slot.')
      }
    }
    if (
      d.book.defaults.configuration.modelConfigId ||
      d.book.defaults.textModelConfigId ||
      d.book.defaults.imageModelConfigId ||
      d.book.defaults.audioModelConfigId
    )
      fail('Executable default model binding in package.')
    for (const x of [...d.rows, ...d.columns, ...d.cells])
      if (x.bookId !== b) fail('Cross-book identity is not allowed.')
    for (const c of d.cells) {
      if (!rows.has(c.rowId) || !columns.has(c.columnId) || pairs.has(c.rowId + ':' + c.columnId))
        fail('Invalid or duplicate cell address.')
      pairs.add(c.rowId + ':' + c.columnId)
      if (c.currentValueVersionId && vs.get(c.currentValueVersionId)?.cellId !== c.cellId)
        fail('Missing current version.')
      if (linked.has(c.columnId) && c.value.kind !== 'empty') fail('Linked outputs are a read-only projection.')
      checkValue(c.value, c.cellId)
      const column = columns.get(c.columnId)!
      const camera = column.binding.kind === 'prompt' && column.binding.role === 'camera'
      for (const slot of slots(c.value)) {
        if (!slot.selectedVersionId) continue
        const mediaKind = vs.get(slot.selectedVersionId)!.mediaSource!.mediaKind
        if (camera ? mediaKind !== 'video' : column.kind !== 'motion' && column.kind !== mediaKind)
          fail('An adopted original does not match its column type.')
        const expected = slot.role === 'reference_audio' ? 'audio' : slot.role === 'reference_video' ? 'video' : slot.role === 'postproduction' ? mediaKind : 'image'
        if (mediaKind !== expected) fail('An adopted original does not match its slot role.')
      }
      checkDraft(c.draft, column.kind)
      for (const slotId of c.draft.mediaSelections) {
        const owner = cells.get(slotOwners.get(slotId) ?? '')
        if (owner && owner.rowId !== c.rowId && !c.draft.contextSelections.includes(owner.cellId))
          fail('Draft media requires same-row ownership or an explicit context selection.')
      }
    }
    for (const c of d.columns) checkDraft(c.generationDefaults, c.kind)
    for (const v of versions) {
      if (!cells.has(v.cellId)) fail('Missing version owner.')
      if (v.value) checkValue(v.value, v.cellId)
      if (v.mediaSource && !contents.has(v.mediaSource.contentId)) fail('Undeclared media original.')
    }
    for (const s of snapshots) {
      for (const cid of s.contentIds) if (!contents.has(cid)) fail('Undeclared snapshot original.')
      const check = (v: unknown): void => {
        if (Array.isArray(v)) {
          v.forEach(check)
          return
        }
        if (v && typeof v === 'object')
          for (const [key, x] of Object.entries(v)) {
            if ((key === 'contentId' || key === 'textContentId') && typeof x === 'string' && !s.contentIds.includes(x))
              fail('Snapshot source is outside declared roots.')
            else if (key === 'director') {
              const director = source({
                contentId: 'director-placeholder',
                mediaKind: 'image',
                name: 'Director',
                availability: 'available',
                director: x,
              }).director!
              if (
                !versions.some(
                  (v) =>
                    v.mediaSource?.director &&
                    ['exportId', 'sceneId', 'sceneRevision', 'shotId', 'cameraId'].every(
                      (k) =>
                        v.mediaSource!.director![k as keyof typeof director] === director[k as keyof typeof director],
                    ),
                )
              )
                fail('Snapshot Director source has no included immutable version owner.')
            } else check(x)
          }
      }
      check(s.snapshot)
      if (s.bookId !== b || !rows.has(s.rowId)) fail('Missing snapshot owner.')
      for (const k of Object.keys(s.acceptedRevisions))
        if (!['structure', 'defaults'].includes(k) && !cells.has(k)) fail('Missing snapshot revision source.')
    }
  }
}
export function sanitizePortableStoryboard(value: PortableStoryboardDocument): PortableStoryboardDocument {
  const hints = [...(value.bindingHints ?? [])]
  const cleanDraft = (d: StoryboardCellDraft, ownerId: string): StoryboardCellDraft => {
    if (d.modelConfigId) hints.push({ ownerId, field: 'draft.model', modelLabel: d.modelConfigId })
    const { modelConfigId: _model, ...rest } = d
    const { voiceId: _voice, ...parameters } = rest.parameters
    const cleanAudioState = (state: NonNullable<StoryboardCellDraft['audioParameterState']>) => { const { voiceId: _voiceId, speaker: _speaker, ...values } = state.values; return { ...state, values } }
    return { ...rest, parameters: portablePortraitReferences(parameters),
      ...(rest.references === undefined ? {} : { references: rest.references.map(reference => { const source = reference.source; return source.kind === 'library' ? { ...reference, source: { kind: 'managed' as const, contentId: source.contentId, mediaKind: source.mediaKind, name: source.name } } : reference }) }),
      ...(rest.audioParameterState === undefined ? {} : { audioParameterState: cleanAudioState(rest.audioParameterState) }),
      ...(rest.audioModeDrafts === undefined ? {} : { audioModeDrafts: Object.fromEntries(Object.entries(rest.audioModeDrafts).map(([mode, value]) => { const { modelConfigId: _modelConfigId, voice: _modeVoice, ...draft } = value; return [mode, { ...draft, providerId: '', model: '', ...(draft.parameterState ? { parameterState: cleanAudioState(draft.parameterState) } : {}) }] })) }),
    }
  }
  const books = value.books.map((item) => {
    const d = item.document,
      b = d.book,
      defaults = b.defaults
    for (const field of ['textModelConfigId', 'imageModelConfigId', 'audioModelConfigId'] as const)
      if (defaults[field]) hints.push({ ownerId: b.bookId, field, modelLabel: defaults[field]! })
    if (defaults.configuration.modelConfigId)
      hints.push({ ownerId: b.bookId, field: 'videoModel', modelLabel: String(defaults.configuration.modelConfigId) })
    const { modelConfigId: _model, ...configuration } = defaults.configuration
    const modelColumns = new Set(
      d.columns
        .filter((c) => c.binding.kind === 'parameter' && c.binding.parameterKey === 'modelConfigId')
        .map((c) => c.columnId),
    )
    const cleanValue = (v: StoryboardCellValue, cid: string): StoryboardCellValue => {
      if (modelColumns.has(cid)) {
        return { kind: 'inherited', value: { mode: 'inherit' } }
      }
      return v
    }
    return {
      ...item,
      document: {
        ...d,
        book: { ...b, defaults: { configuration } },
        columns: d.columns.map((c) => ({ ...c, generationDefaults: cleanDraft(c.generationDefaults, c.columnId) })),
        cells: d.cells.map((c) => ({
          ...c,
          value: cleanValue(c.value, c.columnId),
          draft: cleanDraft(c.draft, c.cellId),
        })),
      },
      versions: item.versions.map((v) => {
        const { previewUrl: _preview, ...media } = v.mediaSource ?? {}
        const cell = d.cells.find((c) => c.cellId === v.cellId)
        return {
          ...v,
          ...(v.value && cell ? { value: cleanValue(v.value, cell.columnId) } : {}),
          ...(v.mediaSource ? { mediaSource: media as StoryboardMediaSource } : {}),
          foreignHistory: true,
        }
      }),
      snapshots: item.snapshots.map((s) => ({
        ...s,
        snapshot: { ...(snapshotJson(portablePortraitReferences(s.snapshot), false) as JsonObject), foreignHistory: true },
      })),
    }
  })
  return parsePortableStoryboard({ ...value, books, bindingHints: hints })
}
export function allocateStoryboardIdentities(
  document: PortableStoryboardDocument,
  nextId: () => string = randomUUID,
): StoryboardIdentityMap {
  const map = (values: readonly string[]) => Object.fromEntries([...new Set(values)].map((v) => [v, nextId()]))
  const books = document.books
  const snapshotHistory: string[] = []
  const historicalKeys = new Set([
    'sourceRunId',
    'sourceArtifactId',
    'nodeId',
    'targetNodeId',
    'sourceNodeId',
    'ownerNodeId',
    'workflowId',
  ])
  const visitHistory = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visitHistory)
      return
    }
    if (value && typeof value === 'object')
      for (const [key, item] of Object.entries(value)) {
        if (historicalKeys.has(key) && typeof item === 'string' && item) snapshotHistory.push(item)
        else visitHistory(item)
      }
  }
  books.forEach((book) => book.snapshots.forEach((snapshot) => visitHistory(snapshot.snapshot)))
  return {
    books: map(books.map((b) => b.document.book.bookId)),
    rows: map(books.flatMap((b) => b.document.rows.map((v) => v.rowId))),
    columns: map(books.flatMap((b) => b.document.columns.map((v) => v.columnId))),
    cells: map(books.flatMap((b) => b.document.cells.map((v) => v.cellId))),
    versions: map(books.flatMap((b) => b.versions.map((v) => v.versionId))),
    slots: map(
      books.flatMap((b) =>
        [...b.document.cells.map((c) => c.value), ...b.versions.flatMap((v) => (v.value ? [v.value] : []))].flatMap(
          (v) => slots(v).map((s) => s.slotId),
        ),
      ),
    ),
    snapshots: map(books.flatMap((b) => b.snapshots.map((v) => v.snapshotId))),
    history: map([
      ...snapshotHistory,
      ...books.flatMap(b => [...b.document.cells.map(c => c.draft), ...b.document.columns.map(c => c.generationDefaults)].flatMap(d => (d.references ?? []).map(r => r.referenceId))),
      ...books.flatMap((b) =>
        b.versions.flatMap((v) =>
          [
            v.sourceRunId,
            v.sourceArtifactId,
            v.frozenInputId,
            v.mediaSource?.sourceRunId,
            v.mediaSource?.sourceArtifactId,
            ...(v.mediaSource?.director
              ? [
                  v.mediaSource.director.exportId,
                  v.mediaSource.director.sceneId,
                  v.mediaSource.director.shotId,
                  v.mediaSource.director.cameraId,
                ]
              : []),
          ].filter((x): x is string => Boolean(x)),
        ),
      ),
    ]),
  }
}
export function remapPortableStoryboard(
  document: PortableStoryboardDocument,
  ids: StoryboardIdentityMap,
  canvas?: { nodes: Readonly<Record<string, string>>; workflowId: string; scenes?: Readonly<Record<string, string>> },
): PortableStoryboardDocument {
  const lookup = (map: Readonly<Record<string, string>>, key: string) =>
    map[key] ?? fail('Missing allocated portable identity.')
  const missing = new Set(
    document.contents.flatMap((content) => (content.kind === 'missing' ? [content.dependencyId] : [])),
  )
  const mapValue = (v: StoryboardCellValue): StoryboardCellValue =>
    v.kind === 'media' || v.kind === 'motion'
      ? {
          ...v,
          ...(v.kind === 'motion' ? { text: remapStoryboardMentions(v.text, ids.slots) } : {}),
          slots: v.slots.map((s) => ({
            ...s,
            slotId: lookup(ids.slots, s.slotId),
            ...(s.selectedVersionId ? { selectedVersionId: lookup(ids.versions, s.selectedVersionId) } : {}),
          })),
        }
      : v.kind === 'text' ? { ...v, text: remapStoryboardMentions(v.text, ids.slots) } : v
  const draft = (d: StoryboardCellDraft): StoryboardCellDraft => ({
    ...d,
    parameters: portablePortraitReferences(d.parameters),
    prompt: remapStoryboardMentions(d.prompt, ids.slots),
    contextSelections: d.contextSelections.map((v) => lookup(ids.cells, v)),
    mediaSelections: d.mediaSelections.map((v) => lookup(ids.slots, v)),
    ...(d.references === undefined ? {} : { references: d.references.map(reference => ({ ...reference, referenceId: lookup(ids.history, reference.referenceId), source: reference.source.kind === 'managed' || reference.source.kind === 'library' || reference.source.kind === 'document' ? reference.source : reference.source.kind === 'storyboard_context' ? { ...reference.source, cellId: lookup(ids.cells, reference.source.cellId) } : { ...reference.source, cellId: lookup(ids.cells, reference.source.cellId), slotId: lookup(ids.slots, reference.source.slotId) } })) }),
  })
  const rewrite = (value: JsonValue, key = ''): JsonValue => {
    if (typeof value === 'string') {
      if (key === 'bindingId') return remapStoryboardMentionBindingId(value, ids.slots)
      if (['text', 'prompt', 'promptSource', 'documentText', 'instruction'].includes(key))
        return remapStoryboardMentions(value, ids.slots)
      if (key === 'sourceNodeId' && ids.cells[value]) return ids.cells[value]!
      const map = (
        {
          bookId: ids.books,
          rowId: ids.rows,
          columnId: ids.columns,
          cellId: ids.cells,
          slotId: ids.slots,
          versionId: ids.versions,
          sourceVersionId: ids.versions,
          snapshotId: ids.snapshots,
          exportId: canvas?.scenes ?? ids.history,
          sceneId: ids.history,
          shotId: ids.history,
          cameraId: ids.history,
          sourceRunId: ids.history,
          sourceArtifactId: ids.history,
          workflowId: ids.history,
          nodeId: canvas?.nodes ?? ids.history,
          targetNodeId: canvas?.nodes ?? ids.history,
          sourceNodeId: canvas?.nodes ?? ids.history,
          ownerNodeId: canvas?.nodes ?? ids.history,
        } as Record<string, Readonly<Record<string, string>> | undefined>
      )[key]
      if (key === 'workflowId' && canvas) return canvas.workflowId
      return map ? (value === '' ? value : lookup(map, value)) : value
    }
    if (key === 'director' && value && typeof value === 'object' && !Array.isArray(value)) {
      const old = source({
        contentId: 'director-placeholder',
        mediaKind: 'image',
        name: 'Director',
        availability: 'available',
        director: value,
      }).director!
      return {
        ...remapStoryboardDirectorSource(old, canvas?.scenes?.[old.exportId] ?? lookup(ids.history, old.exportId)),
      }
    }
    if (Array.isArray(value))
      return value.map((v) =>
        rewrite(v, key === 'contextSelections' ? 'cellId' : key === 'mediaSelections' ? 'slotId' : key),
      )
    if (value && typeof value === 'object')
      return {
        ...Object.fromEntries(
          Object.entries(value).map(([k, v]) => [
            key === 'acceptedRevisions' && !['structure', 'defaults'].includes(k) ? lookup(ids.cells, k) : k,
            rewrite(v, k),
          ]),
        ),
        ...('contentId' in value && typeof value.contentId === 'string' && missing.has(value.contentId) ? { availability: 'missing' } : {}),
      }
    return value
  }
  const result = {
    ...document,
    books: document.books.map((b) => ({
      ...(b.retainedOnly?{retainedOnly:true as const}:{}),
      document: {
        book: { ...b.document.book, bookId: lookup(ids.books, b.document.book.bookId), globalContext: remapStoryboardMentions(b.document.book.globalContext, ids.slots) },
        columns: b.document.columns.map((c) => ({
          ...c,
          columnId: lookup(ids.columns, c.columnId),
          bookId: lookup(ids.books, c.bookId),
          generationDefaults: draft(c.generationDefaults),
        })),
        rows: b.document.rows.map((r) => ({
          ...r,
          rowId: lookup(ids.rows, r.rowId),
          bookId: lookup(ids.books, r.bookId),
        })),
        cells: b.document.cells.map((c) => ({
          ...c,
          cellId: lookup(ids.cells, c.cellId),
          bookId: lookup(ids.books, c.bookId),
          rowId: lookup(ids.rows, c.rowId),
          columnId: lookup(ids.columns, c.columnId),
          value: mapValue(c.value),
          draft: draft(c.draft),
          ...(c.currentValueVersionId ? { currentValueVersionId: lookup(ids.versions, c.currentValueVersionId) } : {}),
        })),
      },
      versions: b.versions.map((v) => ({
        ...v,
        versionId: lookup(ids.versions, v.versionId),
        cellId: lookup(ids.cells, v.cellId),
        ...(v.text !== undefined ? { text: remapStoryboardMentions(v.text, ids.slots) } : {}),
        ...(v.value ? { value: mapValue(v.value) } : {}),
        ...Object.fromEntries(
          ['sourceRunId', 'sourceArtifactId', 'frozenInputId'].flatMap((k) => {
            const x = v[k as keyof StoryboardCellVersion]
            return typeof x === 'string' ? [[k, ids.snapshots[x] ?? lookup(ids.history, x)]] : []
          }),
        ),
        ...(v.mediaSource
          ? {
              mediaSource: {
                ...v.mediaSource,
                ...(missing.has(v.mediaSource.contentId) ? { availability: 'missing' as const } : {}),
                ...(v.mediaSource.director
                  ? {
                      director: remapStoryboardDirectorSource(
                        v.mediaSource.director,
                        canvas?.scenes?.[v.mediaSource.director.exportId] ??
                          lookup(ids.history, v.mediaSource.director.exportId),
                      ),
                    }
                  : {}),
                ...Object.fromEntries(
                  ['sourceRunId', 'sourceArtifactId'].flatMap((k) => {
                    const x = v.mediaSource![k as keyof StoryboardMediaSource]
                    return typeof x === 'string' ? [[k, lookup(ids.history, x)]] : []
                  }),
                ),
              },
            }
          : {}),
        foreignHistory: true,
      })),
      snapshots: b.snapshots.map((s) => ({
        ...s,
        snapshotId: lookup(ids.snapshots, s.snapshotId),
        bookId: lookup(ids.books, s.bookId),
        rowId: lookup(ids.rows, s.rowId),
        acceptedRevisions: Object.fromEntries(
          Object.entries(s.acceptedRevisions).map(([k, v]) => [
            ['structure', 'defaults'].includes(k) ? k : lookup(ids.cells, k),
            v,
          ]),
        ),
        snapshot: portablePortraitReferences(rewrite(s.snapshot)) as JsonObject,
      })),
    })),
    ...(document.bindingHints
      ? {
          bindingHints: document.bindingHints.map((h) => ({
            ...h,
            ownerId:
              ids.books[h.ownerId] ??
              ids.cells[h.ownerId] ??
              ids.columns[h.ownerId] ??
              fail('Missing model hint owner.'),
          })),
        }
      : {}),
  }
  return parsePortableStoryboard(result)
}
