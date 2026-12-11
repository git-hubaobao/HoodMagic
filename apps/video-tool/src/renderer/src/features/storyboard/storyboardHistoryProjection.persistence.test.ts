import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { GENERATION_DATABASE_APPLICATION_ID, GENERATION_DATABASE_SCHEMA_VERSION, GENERATION_DATABASE_SCHEMA_V1_CHECKSUM, GENERATION_DATABASE_SCHEMA_V1_SQL } from '../../../../main/features/generation/sqlite/SqliteGenerationSchema'
import { createGenerationDatabaseMigrationPlan } from '../../../../main/features/generation/sqlite/SqliteGenerationMigrationPlan'
import { migrateGenerationDatabaseLifecycle } from '../../../../main/features/generation/sqlite/SqliteGenerationDatabaseLifecycle'
import { SqliteStoryboardDocuments } from '../../../../main/workbench/storyboard/SqliteStoryboardDocuments'
import { SqliteStoryboardGeneration } from '../../../../main/workbench/storyboard/SqliteStoryboardGeneration'
import type { StoryboardCell, StoryboardCellVersion } from '../../../../shared/workbench/storyboardContracts'
import { storyboardCellHistoryItems } from './storyboardHistoryProjection'

const address = ({ bookId, rowId, columnId, cellId }: StoryboardCell) => ({ bookId, rowId, columnId, cellId })

it('projects real persisted adoption records without modifying history, originals or cold-reopen identities', async () => {
  const parent = resolve('../../tmp/renderer-tests'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'storyboard-history-projection-')), databasePath = join(directory, 'generation.sqlite')
  const now = () => '2026-10-23T01:00:00Z'
  let db = new DatabaseSync(databasePath)
  const migrate = () => migrateGenerationDatabaseLifecycle(db, createGenerationDatabaseMigrationPlan({ applicationId: GENERATION_DATABASE_APPLICATION_ID, initialChecksum: GENERATION_DATABASE_SCHEMA_V1_CHECKSUM, initialSql: GENERATION_DATABASE_SCHEMA_V1_SQL, version: GENERATION_DATABASE_SCHEMA_VERSION }), now())
  try {
    migrate()
    const documents = new SqliteStoryboardDocuments(db, now), generation = new SqliteStoryboardGeneration(db, now)
    const document = documents.create({ commandId: 'create', title: 'Actual stored history' })
    const imageCell = document.cells.find(cell => cell.columnId === document.columns.find(column => column.kind === 'image')!.columnId)!
    const textCell = document.cells.find(cell => cell.columnId === document.columns.find(column => column.kind === 'text')!.columnId)!
    const contentId = 'a'.repeat(64) + '.png'
    db.prepare('INSERT INTO workbench_managed_content(id,content_hash,content_kind,relative_path,mime_type,size_bytes,original_name,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(contentId, 'a'.repeat(64), 'image', 'managed/' + contentId, 'image/png', 12, 'original.png', now())
    const image: StoryboardCellVersion = { versionId: 'image-original', cellId: imageCell.cellId, origin: 'import', createdAt: now(), mediaSource: { contentId, mediaKind: 'image', name: 'original.png', availability: 'available' } }
    generation.attachMediaBatch({ commandId: 'upload', target: address(imageCell), expectedValueRevision: 0, versions: [image], role: 'reference_image', requestFingerprint: 'upload' })
    const candidate: StoryboardCellVersion = { versionId: 'generated-text', cellId: textCell.cellId, origin: 'generation', text: '实际持久正文', createdAt: now(), sourceRunId: 'run', sourceArtifactId: 'artifact', frozenInputId: 'input' }
    documents.putVersion(candidate)
    const adopt = (cell: StoryboardCell, versionId: string, commandId: string) => documents.apply({ commandId, clientId: 'fixture', bookId: cell.bookId, guard: { cells: [{ cellId: cell.cellId, expectedValueRevision: cell.valueRevision }] }, operation: { kind: 'adoptCellVersion', cellId: cell.cellId, versionId } })
    adopt(textCell, candidate.versionId, 'adopt-text')
    const currentText = documents.cell(textCell.cellId, textCell.bookId)
    adopt(currentText, candidate.versionId, 'adopt-text-again')
    const owners = [documents.cell(imageCell.cellId, imageCell.bookId), documents.cell(textCell.cellId, textCell.bookId)]
    const histories = owners.map(owner => documents.versions(address(owner))), copies = JSON.stringify(histories)
    expect(histories.map(history => history.length)).toEqual([2, 3])
    expect(histories[0]!.some(version => version.value?.kind === 'media')).toBe(true)
    expect(histories[1]!.filter(version => version.value?.kind === 'text')).toHaveLength(2)
    expect(owners.map((owner, index) => storyboardCellHistoryItems(owner, histories[index]!).map(item => ({ id: item.version.versionId, adopted: item.adopted }))))
      .toEqual([[{ id: image.versionId, adopted: true }], [{ id: candidate.versionId, adopted: true }]])
    expect(JSON.stringify(owners.map(owner => documents.versions(address(owner))))).toBe(copies)
    const roots = db.prepare('SELECT owner_id,reference_id,content_id FROM workbench_content_roots ORDER BY reference_id').all()
    expect(roots.length).toBeGreaterThanOrEqual(2)
    db.close(); db = new DatabaseSync(databasePath); migrate()
    const reopened = new SqliteStoryboardDocuments(db, now)
    for (const [index, owner] of owners.entries()) {
      expect(reopened.cell(owner.cellId, owner.bookId)).toEqual(owner)
      const history = reopened.versions(address(owner))
      expect(history).toEqual(histories[index])
      expect(storyboardCellHistoryItems(owner, history)).toEqual(storyboardCellHistoryItems(owner, histories[index]!))
    }
    expect(db.prepare('SELECT owner_id,reference_id,content_id FROM workbench_content_roots ORDER BY reference_id').all()).toEqual(roots)
  } finally {
    db.close()
    if (!directory.startsWith(parent + '\\')) throw Error('Fixture cleanup escaped its temporary root')
    await rm(directory, { recursive: true, force: true })
  }
})
