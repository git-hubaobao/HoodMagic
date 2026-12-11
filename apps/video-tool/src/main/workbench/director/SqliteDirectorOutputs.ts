import type { DatabaseSync } from 'node:sqlite'
import type { LibraryEntry } from '../../../shared/workbench/libraryContracts'
import { DirectorInputError, directorOperationId, directorRecord } from '../../../shared/workbench/directorValidation'
import { SqliteWorkbenchLibrary } from '../SqliteWorkbenchLibrary'
import { SqliteWorkbenchOperations } from '../SqliteWorkbenchOperations'
import { canonicalWorkbenchJson, workbenchFingerprint, workbenchJson } from '../SqliteWorkbenchRecords'
import type { DirectorOutputRecord, DirectorStoreCalls } from './DirectorStoreContracts'
import { parseDirectorRenderSnapshot } from './DirectorSnapshots'

/** Library placement, frozen source and all retained originals commit together.
 * Byte-identical movies from different scenes still keep distinct source identities. */
export class SqliteDirectorOutputs {
  private readonly library: SqliteWorkbenchLibrary
  private readonly content: SqliteWorkbenchOperations
  constructor(private readonly database: DatabaseSync, private readonly now: () => string) { this.library = new SqliteWorkbenchLibrary(database, now); this.content = new SqliteWorkbenchOperations(database, now) }
  get(exportId: string): DirectorOutputRecord | undefined {
    const row = this.database.prepare('SELECT * FROM director_output_sources WHERE export_id=?').get(directorOperationId(exportId))
    return row ? { exportId: String(row.export_id), contentId: String(row.content_id), snapshot: parseDirectorRenderSnapshot(workbenchJson(row.snapshot_json)), createdAt: String(row.created_at) } : undefined
  }
  publish(input: DirectorStoreCalls['publishDirectorOutput']['input']): LibraryEntry {
    directorRecord(input, ['exportId', 'contentId', 'snapshot'])
    const exportId = directorOperationId(input.exportId), snapshot = parseDirectorRenderSnapshot(input.snapshot)
    const content = this.content.getContent(input.contentId)
    if (!content || content.contentKind !== snapshot.kind || content.mimeType !== (snapshot.kind === 'video' ? 'video/mp4' : 'image/png')) throw new DirectorInputError('director_output_invalid', 'The completed original does not match the frozen export kind.')
    const previous = this.get(exportId)
    if (previous && (previous.contentId !== content.id || workbenchFingerprint(previous.snapshot) !== workbenchFingerprint(snapshot))) throw new DirectorInputError('director_output_conflict', 'This export identity already belongs to another original or source scene.')
    const roots = [{ contentId: content.id, referenceId: 'output' }]
    for (const asset of snapshot.scene.assetReferences) {
      const texture = this.content.getContent(asset.contentId)
      if (!texture || texture.sha256 !== asset.sha256 || texture.sizeBytes !== asset.sizeBytes || texture.mimeType !== asset.mimeType || texture.contentKind !== 'image') throw new DirectorInputError('director_asset_unavailable', 'A frozen texture original is missing. The output was not published partially.')
      roots.push({ contentId: texture.id, referenceId: `texture:${asset.id}` })
    }
    const createdAt = previous?.createdAt ?? this.now()
    if (!previous) this.database.prepare('INSERT INTO director_output_sources(export_id,content_id,snapshot_json,created_at) VALUES(?,?,?,?)').run(exportId, content.id, canonicalWorkbenchJson(snapshot), createdAt)
    const shot = snapshot.scene.shots.find((shot) => shot.id === snapshot.shotId)!
    const [stored] = this.library.sync([{ source: { kind: 'director_export', exportId }, title: `${snapshot.scene.title} · ${shot.name}`.slice(0, 240), contentKind: snapshot.kind, createdAt,
      metadata: { availability: 'available', mimeType: content.mimeType, sizeBytes: content.sizeBytes, width: snapshot.width, height: snapshot.height, previewUrl: `hoodmagic-workbench://content/${content.id}`, ...(snapshot.kind === 'video' ? { durationMs: Math.round(snapshot.frameCount / snapshot.spec.fps * 1000) } : {}) },
      placements: [{ scope: { kind: 'local' } }],
    }])
    if (!stored) throw new DirectorInputError('director_output_publication_failed', 'The verified original could not be added to the library.')
    this.content.replaceRoots({ ownerKind: 'scene', ownerId: `director-output:${workbenchFingerprint(exportId)}`, roots })
    this.content.replaceRoots({ ownerKind: 'library', ownerId: stored.entry.id, roots })
    return stored.entry
  }
}
