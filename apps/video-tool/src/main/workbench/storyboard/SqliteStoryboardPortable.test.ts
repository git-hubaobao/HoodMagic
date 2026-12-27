import { DatabaseSync } from 'node:sqlite'
import { storyboardColumnCategory } from '../../../shared/workbench/storyboardColumnCategories'
import { storyboardMentionBindingId, storyboardMentionMarker } from '../../../shared/workbench/storyboardMentions'
import { afterEach, expect, it } from 'vitest'
import {
  GENERATION_DATABASE_APPLICATION_ID,
  GENERATION_DATABASE_SCHEMA_V1_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V1_SQL,
} from '../../features/generation/sqlite/SqliteGenerationSchema'
import { createGenerationDatabaseMigrationPlan } from '../../features/generation/sqlite/SqliteGenerationMigrationPlan'
import { migrateGenerationDatabaseLifecycle } from '../../features/generation/sqlite/SqliteGenerationDatabaseLifecycle'
import { dispatchWorkbench } from '../SqliteWorkbenchDispatcher'
import type { WorkbenchStoreCalls, WorkbenchStoreMethod } from '../WorkbenchStoreContracts'
import {
  allocateStoryboardIdentities,
  parsePortableStoryboard,
  remapPortableStoryboard,
  sanitizePortableStoryboard,
} from './StoryboardPortable'
type Mutable<T> = T extends readonly [unknown, ...unknown[]] ? { -readonly [K in keyof T]: Mutable<T[K]> } : T extends readonly (infer U)[] ? Mutable<U>[] : T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T
const mutable = <T>(value: T): Mutable<T> => structuredClone(value) as Mutable<T>
it('reads and round-trips an old explicit 128000-token draft and frozen history without executing or rewriting them', () => {
  const f = fixture(), book = f.call('createStoryboardBook', { commandId: 'old-budget-book', title: 'Historical budget' })
  const captured = mutable(f.call('captureStoryboardPortable', { bookIds: [book.book.bookId], includeHistory: true }))
  const cell = captured.books[0]!.document.cells[0]!
  cell.draft.parameters.maxTokens = 128000
  cell.draft.parameters.temperature = 0.4
  captured.books[0]!.versions.push({ versionId: 'old-text', cellId: cell.cellId, origin: 'generation', text: 'Historical complete text', createdAt: now(), sourceRunId: 'old-run' })
  captured.books[0]!.snapshots.push({ snapshotId: 'old-snapshot', bookId: book.book.bookId, rowId: cell.rowId, acceptedRevisions: { [cell.cellId]: cell.valueRevision }, compilerVersion: 'cell/1', semanticHash: 'a'.repeat(64), contentIds: [],
    snapshot: { inputSnapshot: { prompt: 'Old generation instruction' }, configurationSnapshot: { maxTokens: 128000, temperature: 0.4 } } })
  const safe = sanitizePortableStoryboard(captured), ids = allocateStoryboardIdentities(safe), mapped = remapPortableStoryboard(safe, ids)
  const imported = f.call('importStoryboardPortable', { operationId: 'old-budget-import', document: mapped })
  const reopened = f.call('captureStoryboardPortable', { bookIds: imported.bookIds, includeHistory: true })
  expect(reopened.books[0]!.document.cells.find(item => item.cellId === ids.cells[cell.cellId])!.draft.parameters).toMatchObject({ maxTokens: 128000, temperature: 0.4 })
  expect(reopened.books[0]!.snapshots[0]!.snapshot).toMatchObject({ configurationSnapshot: { maxTokens: 128000, temperature: 0.4 } })
  expect(reopened.books[0]!.versions[0]!.text).toBe('Historical complete text')
  expect(f.db.prepare('SELECT count(*) AS count FROM generation_runs').get()!.count).toBe(0)
})
it('preserves frozen creative input/configuration while removing runtime authority and remapping provenance', () => {
  const f = fixture(),
    book = f.call('createStoryboardBook', { commandId: 'frozen-book', title: 'Frozen' }),
    captured = mutable(f.call('captureStoryboardPortable', { bookIds: [book.book.bookId], includeHistory: true }))
  const cell = book.cells[0]!
  captured.books[0]!.versions.push({ versionId: 'source-version', cellId: cell.cellId, origin: 'generation', text: 'historical output', createdAt: now(), sourceRunId: 'source-run' })
  captured.books[0]!.snapshots.push({
    snapshotId: 'snapshot',
    bookId: book.book.bookId,
    rowId: cell.rowId,
    acceptedRevisions: { [cell.cellId]: cell.valueRevision },
    compilerVersion: 'cell/1',
    semanticHash: 'a'.repeat(64),
    contentIds: [],
    snapshot: {
      historySource: { sourceVersionId: 'source-version', sourceRunId: 'source-run' },
      inputSnapshot: {
        prompt: 'literal creative text',
        documentText: 'https://example.test is quoted creative text',
        creation: { lyrics: 'Lyrics', instrumental: false },
        sourceNodeId: 'historical-node',
      },
      configurationSnapshot: {
        modelConfigId: 'private-model',
        apiKey: 'private-secret',
        temperature: 0.4,
        maxTokens: 200,
        parameterState: { schemaId: 'speech/1', values: { speed: 1.2 } },
        advancedOptions: { colorPalette: [{ hex: '#ff0000', ratio: 100 }], expansionLeft: 0.5, thinking: true },
      },
      dependencyGuard: { cells: [{ cellId: cell.cellId, expectedValueRevision: cell.valueRevision }] },
    },
  })
  const safe = sanitizePortableStoryboard(captured),
    ids = allocateStoryboardIdentities(safe),
    mapped = remapPortableStoryboard(safe, ids)
  expect(mapped.books[0]!.snapshots[0]!.snapshot).toMatchObject({
    foreignHistory: true,
    historySource: { sourceVersionId: ids.versions['source-version'], sourceRunId: ids.history['source-run'] },
    inputSnapshot: {
      prompt: 'literal creative text',
      documentText: 'https://example.test is quoted creative text',
      creation: { lyrics: 'Lyrics', instrumental: false },
      sourceNodeId: ids.history['historical-node'],
    },
    configurationSnapshot: { temperature: 0.4, maxTokens: 200, parameterState: { values: { speed: 1.2 } }, advancedOptions: { colorPalette: [{ hex: '#ff0000', ratio: 100 }], expansionLeft: 0.5, thinking: true } },
    dependencyGuard: { cells: [{ cellId: ids.cells[cell.cellId] }] },
  })
  expect(JSON.stringify(mapped)).not.toContain('private-secret')
  expect(JSON.stringify(mapped)).not.toContain('private-model')
  expect(() => parsePortableStoryboard(captured)).toThrow()
})
const databases: DatabaseSync[] = []
afterEach(() => databases.splice(0).forEach((db) => db.close()))
const now = () => '2026-10-16T00:00:00.000Z'
function fixture() {
  const db = new DatabaseSync(':memory:')
  databases.push(db)
  db.exec('PRAGMA foreign_keys=ON')
  migrateGenerationDatabaseLifecycle(
    db,
    createGenerationDatabaseMigrationPlan({
      applicationId: GENERATION_DATABASE_APPLICATION_ID,
      initialChecksum: GENERATION_DATABASE_SCHEMA_V1_CHECKSUM,
      initialSql: GENERATION_DATABASE_SCHEMA_V1_SQL,
      version: 19,
    }),
    now(),
  )
  const call = <K extends WorkbenchStoreMethod>(
    type: K,
    input: WorkbenchStoreCalls[K]['input'],
  ): WorkbenchStoreCalls[K]['result'] => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = dispatchWorkbench(db, now, { type, input } as never)
      db.exec('COMMIT')
      return result as WorkbenchStoreCalls[K]['result']
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  return { db, call }
}
it('round-trips full shared books under fresh identities, preserves drafts and never creates executable runs', () => {
  const f = fixture(),
    d = f.call('createStoryboardBook', { commandId: 'create', title: 'Same title' }),
    cell = d.cells.find((c) => d.columns.find((k) => k.columnId === c.columnId)?.kind === 'text')!
  f.call('applyStoryboardCommand', {
    commandId: 'edit',
    clientId: 'test',
    bookId: d.book.bookId,
    guard: { cells: [{ cellId: cell.cellId, expectedValueRevision: 0 }] },
    operation: { kind: 'setCellValue', cellId: cell.cellId, value: { kind: 'text', text: '原文' } },
  })
  const captured = f.call('captureStoryboardPortable', {
    bookIds: [d.book.bookId, d.book.bookId],
    includeHistory: true,
  })
  expect(captured.books).toHaveLength(1)
  const mapped = remapPortableStoryboard(captured, allocateStoryboardIdentities(captured))
  const result = f.call('importStoryboardPortable', { operationId: 'import', document: mapped })
  expect(result.bookIds[0]).not.toBe(d.book.bookId)
  expect(f.call('importStoryboardPortable', { operationId: 'import', document: mapped })).toEqual(result)
  expect(f.call('getStoryboardPortableImport', { operationId: 'import' })).toEqual(result)
  const copy = f.call('getStoryboardBook', { bookId: result.bookIds[0]! })
  expect(copy.book.title).toBe(d.book.title)
  expect(copy.cells.some((c) => c.value.kind === 'text' && c.value.text === '原文')).toBe(true)
  const recaptured = f.call('captureStoryboardPortable', { bookIds: result.bookIds, includeHistory: true })
  expect(recaptured.books[0]!.versions.every((v) => v.foreignHistory)).toBe(true)
  expect(f.db.prepare('SELECT COUNT(*) AS n FROM generation_runs').get()?.n).toBe(0)
  expect(f.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
})
it('rejects dangling cells and atomically rolls back identity conflicts without overwriting same title', () => {
  const f = fixture(),
    d = f.call('createStoryboardBook', { commandId: 'create', title: 'Same title' }),
    payload = f.call('captureStoryboardPortable', { bookIds: [d.book.bookId], includeHistory: false })
  expect(() => f.call('importStoryboardPortable', { operationId: 'bad', document: payload })).toThrow()
  expect(f.call('getStoryboardPortableImport', { operationId: 'bad' })).toBeUndefined()
  const bad = mutable(payload)
  bad.books[0]!.document.cells[0]!.rowId = 'missing'
  expect(() => parsePortableStoryboard(bad)).toThrow()
  expect(f.call('listStoryboardBooks', {}).total).toBe(1)
})
it('keeps missing original placeholders and includes stable adopted and draft media closure', () => {
  const f = fixture(),
    d = f.call('createStoryboardBook', { commandId: 'create', title: 'Media' }),
    payload = f.call('captureStoryboardPortable', { bookIds: [d.book.bookId], includeHistory: false })
  const column = d.columns.find((c) => c.kind === 'image')!,
    cell = d.cells.find((c) => c.columnId === column.columnId)!,
    contentId = 'a'.repeat(64) + '.png'
  const doc = mutable(payload),
    c = doc.books[0]!.document.cells.find((c) => c.cellId === cell.cellId)!
  c.value = {
    kind: 'media',
    slots: [
      { slotId: 'slot', selectedVersionId: 'version', role: 'reference_image', order: 0, includedInVideoInput: true },
    ],
  }
  doc.books[0]!.versions = [
    {
      versionId: 'version',
      cellId: c.cellId,
      origin: 'import',
      createdAt: now(),
      mediaSource: { contentId, mediaKind: 'image', name: 'Missing', availability: 'missing' },
    },
  ]
  doc.contents = [{ kind: 'missing', dependencyId: contentId, label: 'Missing original' }]
  const nonMedia=mutable(doc),wrongKind=mutable(doc)
  nonMedia.books[0]!.versions[0]={versionId:'version',cellId:c.cellId,createdAt:now(),origin:'generation',text:'Not an original'}
  wrongKind.books[0]!.versions[0]!.mediaSource!.mediaKind='video'
  expect(()=>parsePortableStoryboard(nonMedia)).toThrow('requires a media version')
  expect(()=>parsePortableStoryboard(wrongKind)).toThrow('does not match its column type')
  const mapped = remapPortableStoryboard(parsePortableStoryboard(doc), allocateStoryboardIdentities(doc)),
    result = f.call('importStoryboardPortable', { operationId: 'missing', document: mapped })
  const exported = f.call('captureStoryboardPortable', { bookIds: result.bookIds, includeHistory: false })
  expect(exported.contents).toEqual(doc.contents.map((x) => ({ ...x, label: 'Missing storyboard original' })))
  expect(exported.books[0]!.versions[0]!.mediaSource?.availability).toBe('missing')
})

it('exports a restored independent reference as managed without rewriting its old missing version or shared slot identity', () => {
  const f=fixture(),d=f.call('createStoryboardBook',{commandId:'restore-source',title:'Restore same original'})
  const payload=mutable(f.call('captureStoryboardPortable',{bookIds:[d.book.bookId],includeHistory:false}))
  const imageColumn=d.columns.find(c=>c.kind==='image')!, source=payload.books[0]!.document.cells.find(c=>c.columnId===imageColumn.columnId)!,contentId='e'.repeat(64)+'.png'
  source.value={kind:'media',slots:[{slotId:'old-slot',selectedVersionId:'old-version',role:'reference_image',order:0,includedInVideoInput:true}]}
  payload.books[0]!.versions=[{versionId:'old-version',cellId:source.cellId,origin:'import',createdAt:now(),mediaSource:{contentId,mediaKind:'image',name:'Formerly missing original',availability:'missing'}}]
  payload.contents=[{kind:'missing',dependencyId:contentId,label:'Missing original'}]
  const mapped=remapPortableStoryboard(payload,allocateStoryboardIdentities(payload)), imported=f.call('importStoryboardPortable',{operationId:'restore-import',document:mapped})
  const before=f.call('getStoryboardBook',{bookId:imported.bookIds[0]!}),cell=before.cells.find(c=>c.value.kind==='media')!
  const target={bookId:cell.bookId,rowId:cell.rowId,columnId:cell.columnId,cellId:cell.cellId},oldVersions=f.call('listStoryboardCellVersions',target)
  // This is the managed registration produced by re-importing the same bytes.
  f.db.prepare("INSERT INTO workbench_managed_content(id,content_hash,content_kind,relative_path,mime_type,size_bytes,original_name,created_at) VALUES(?,?,'image',?,'image/png',12,'restored.png',?)").run(contentId,'e'.repeat(64),'blobs/'+contentId,now())
  f.call('attachStoryboardDraftReference',{commandId:'restored-reference',target,expectedDraftRevision:cell.draftRevision,requestFingerprint:'restored-reference',reference:{referenceId:'restored-reference',order:0,source:{kind:'managed',contentId,mediaKind:'image',name:'Restored original'}}})
  const captured=f.call('captureStoryboardPortable',{bookIds:[cell.bookId],includeHistory:true}),current=captured.books[0]!.document.cells.find(c=>c.cellId===cell.cellId)!
  expect(captured.contents).toEqual([{kind:'managed',contentId,sha256:'e'.repeat(64),mimeType:'image/png',sizeBytes:12}])
  expect(current.value).toEqual(cell.value)
  expect(current.bookId).toBe(cell.bookId)
  expect(current.draft.references?.[0]).toMatchObject({referenceId:'restored-reference',source:{kind:'managed',contentId}})
  expect(f.call('listStoryboardCellVersions',target)).toEqual(oldVersions)
  expect(captured.books[0]!.versions.find(v=>v.versionId===oldVersions[0]!.versionId)?.mediaSource?.availability).toBe('missing')
})

it('remaps durable storyboard slot markers and structured frozen mentions without replacing literal labels', () => {
  const f = fixture(), book = f.call('createStoryboardBook', { commandId: 'mentions', title: 'Mentions' })
  const payload = mutable(f.call('captureStoryboardPortable', { bookIds: [book.book.bookId], includeHistory: true }))
  const item = payload.books[0]!, imageColumn = item.document.columns.find(c => c.kind === 'image')!
  const image = item.document.cells.find(c => c.columnId === imageColumn.columnId)!
  const textCell = item.document.cells.find(c => item.document.columns.find(k => k.columnId === c.columnId)?.kind === 'text')!
  const marker = storyboardMentionMarker('slot'), prompt = 'Use ' + marker + '; 图片 1 stays literal.'
  image.value = { kind: 'media', slots: [{ slotId: 'slot', selectedVersionId: 'version', role: 'reference_image', order: 0, includedInVideoInput: true }] }
  textCell.value = { kind: 'text', text: prompt }; textCell.draft.prompt = prompt
  item.document.book.globalContext = prompt
  const contentId = 'a'.repeat(64) + '.png'
  item.versions.push({ versionId: 'version', cellId: image.cellId, origin: 'import', createdAt: now(),
    mediaSource: { contentId, mediaKind: 'image', name: 'Original', availability: 'missing' } })
  payload.contents.push({ kind: 'missing', dependencyId: contentId, label: 'Original' })
  item.snapshots.push({ snapshotId: 'snapshot', bookId: book.book.bookId, rowId: image.rowId,
    acceptedRevisions: { structure: 1, defaults: 1 }, compilerVersion: 'storyboard-shot/2', semanticHash: 'a'.repeat(64), contentIds: [contentId],
    snapshot: { compiled: { promptSource: prompt, mentionDialect: 'seedance_at_material',
      mentions: [{ bindingId: storyboardMentionBindingId('slot'), mediaKind: 'image', ordinal: 1, sourceNodeId: image.cellId, contentIdentity: 'sha256:' + 'a'.repeat(64), contentHash: 'a'.repeat(64), bindingMode: 'direct' }] } } })
  const safe = sanitizePortableStoryboard(payload), ids = allocateStoryboardIdentities(safe), mapped = remapPortableStoryboard(safe, ids)
  const expected = 'Use ' + storyboardMentionMarker(ids.slots.slot!) + '; 图片 1 stays literal.'
  const copy = mapped.books[0]!
  expect(copy.document.book.globalContext).toBe(expected)
  expect(copy.document.cells.find(c => c.cellId === ids.cells[textCell.cellId])!.value).toEqual({ kind: 'text', text: expected })
  expect(copy.document.cells.find(c => c.cellId === ids.cells[textCell.cellId])!.draft.prompt).toBe(expected)
  expect(copy.snapshots[0]!.snapshot).toMatchObject({ foreignHistory: true, compiled: { promptSource: expected, mentions: [
    { bindingId: storyboardMentionBindingId(ids.slots.slot!), sourceNodeId: ids.cells[image.cellId], contentHash: 'a'.repeat(64), ordinal: 1 },
  ] } })
})


it('keeps official registration recipes but requires rebinding on export and import', () => {
  const f = fixture(), book = f.call('createStoryboardBook', { commandId: 'portrait-portable', title: 'Portrait portable' })
  const captured = mutable(f.call('captureStoryboardPortable', { bookIds: [book.book.bookId], includeHistory: true }))
  captured.books[0]!.document.cells[0]!.draft.parameters.officialRegistrations = [{ kind: 'official_registration', registrationId: 'private-registration', mediaKind: 'image', role: 'reference_image' }]
  const exported = sanitizePortableStoryboard(captured)
  const refs = exported.books[0]!.document.cells[0]!.draft.parameters.officialRegistrations
  expect(refs).toEqual([{ kind: 'official_registration', registrationId: expect.stringMatching(/^unbound:[a-f0-9]{64}$/u), mediaKind: 'image', role: 'reference_image' }])
  expect(JSON.stringify(exported)).not.toContain('private-registration')
  const imported = remapPortableStoryboard(exported, allocateStoryboardIdentities(exported))
  expect(imported.books[0]!.document.cells[0]!.draft.parameters.officialRegistrations).toEqual(refs)
})

it('imports old nine-column packages with a separate read-only video record and never promotes the record by media kind',()=>{
  const f=fixture(),book=f.call('createStoryboardBook',{commandId:'legacy',title:'Legacy'})
  const payload=mutable(f.call('captureStoryboardPortable',{bookIds:[book.book.bookId],includeHistory:true}))
  const doc=payload.books[0]!.document
  const retained=['duration','storyboard_visual_prompt','storyboard_visual_reference','camera_motion','subject_reference','sound_description','audio_reference','aspect_ratio','resolution','video_reference']
  doc.columns=doc.columns.filter(column=>retained.includes(storyboardColumnCategory(column)!))
  doc.cells=doc.cells.filter(cell=>doc.columns.some(column=>column.columnId===cell.columnId))
  const oldVideo=doc.columns.find(c=>c.kind==='video')!,visual=doc.columns.find(c=>storyboardColumnCategory(c)==='storyboard_visual_prompt')!
  oldVideo.binding={kind:'record_only'}
  visual.binding={kind:'prompt',role:'visual',semanticOrder:100}
  const identities=allocateStoryboardIdentities(payload)
  const result=f.call('importStoryboardPortable',{operationId:'legacy-package',document:remapPortableStoryboard(payload,identities)})
  const bookId=result.bookIds[0]!,saved=f.call('getStoryboardBook',{bookId})
  expect(saved.columns).toHaveLength(18)
  expect(saved.cells).toHaveLength(18)
  expect(saved.columns.filter(c=>storyboardColumnCategory(c)==='storyboard_visual_prompt').map(c=>c.columnId)).toEqual([identities.columns[visual.columnId]])
  expect(saved.columns.filter(c=>storyboardColumnCategory(c)==='video_reference')).toHaveLength(1)
  const record=saved.columns.find(c=>c.columnId===identities.columns[oldVideo.columnId])!
  expect(record.binding).toEqual({kind:'record_only'})
  const cellId=saved.cells.find(c=>c.columnId===record.columnId)!.cellId
  expect(()=>f.call('applyStoryboardCommand',{bookId,clientId:'test',commandId:'write-record',guard:{cells:[{cellId,expectedValueRevision:0}]},operation:{kind:'setCellValue',cellId,value:{kind:'empty'}}})).toThrowError(expect.objectContaining({code:'storyboard_column_read_only'}))
  expect(f.call('getStoryboardBook',{bookId})).toEqual(saved)
})
it('saves linked column metadata and round-trips empty projections without allowing forged cell contents', () => {
  const f = fixture(), { book } = f.call('createStoryboardBook', { commandId: 'book', title: 'Outputs' })
  const { bookId } = book
  const column = { title: 'Outputs', kind: 'linked_outputs' as const, binding: { kind: 'linked_outputs' as const }, options: [] }
  // Legacy books could contain linked output columns. Simulate one without exposing insertion today.
  f.db.prepare("UPDATE storyboard_columns SET kind='linked_outputs',binding_json=? WHERE book_id=? AND kind='video'").run(JSON.stringify(column.binding),bookId)
  const current = f.call('getStoryboardBook', { bookId })
  const columnId = current.columns.find(c => c.kind === 'linked_outputs')!.columnId
  const cellId = current.cells.find(c => c.columnId === columnId)!.cellId
  f.call('applyStoryboardCommand', { bookId, clientId: 'test', commandId: 'rename', guard: { structureRevision: current.book.structureRevision },
    operation: { kind: 'updateColumn', columnId, column: { ...column, title: 'Linked results' }, preserveIncompatible: false } })
  expect(() => f.call('applyStoryboardCommand', { bookId, clientId: 'test', commandId: 'write', guard: { cells: [{ cellId, expectedValueRevision: 0 }] },
    operation: { kind: 'setCellValue', cellId, value: { kind: 'empty' } } })).toThrow('read-only')
  const captured = mutable(f.call('captureStoryboardPortable', { bookIds: [bookId], includeHistory: true }))
  const doc = captured.books[0]!.document
  expect(doc.columns.find(c => c.columnId === columnId)?.title).toBe('Linked results')
  doc.cells.find(c => c.cellId === cellId)!.value = { kind: 'text', text: 'forged' }
  expect(() => parsePortableStoryboard(captured)).toThrow('read-only')
})
