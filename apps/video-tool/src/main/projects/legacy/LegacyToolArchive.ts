import type { DatabaseSync } from 'node:sqlite'
import type { AnimationContent } from '../../../shared/animation/contracts'
import type { DirectorSceneContent } from '../../../shared/workbench/director'
import type { StoryboardCellValue } from '../../../shared/workbench/storyboardContracts'
import { SqliteStoryboardDocuments } from '../../workbench/storyboard/SqliteStoryboardDocuments'
import { jsonEntry } from '../files/ProjectFileModel'
import { legacyProse as prose } from './LegacyHistory'
import { editIndex, toolStamp, type ToolGrant } from './LegacyToolInventory'

const changed = () => new Error('Legacy tool changed.')
function number(value: number) {
  if (!Number.isFinite(value)) throw new Error('Invalid tool timing.')
  return value
}
function cellText(value?: StoryboardCellValue) {
  return value?.kind === 'text' || value?.kind === 'motion' ? prose(value.text) : ''
}

function storyboard(db: DatabaseSync, id: string) {
  const document = new SqliteStoryboardDocuments(db, () => { throw new Error('Read only.') }).get(id)
  const history = db.prepare('SELECT v.cell_id, v.version_json FROM storyboard_cell_versions v JOIN storyboard_cells c ON c.id=v.cell_id WHERE c.book_id=? ORDER BY v.created_at,v.id')
  const versions = new Map<string,string[]>()
  for (const row of history.iterate(id)) {
    const entry = JSON.parse(String(row.version_json))
    const text = typeof entry.text === 'string' ? prose(entry.text) : cellText(entry.value)
    const cell = String(row.cell_id)
    if (!versions.has(cell)) versions.set(cell,[])
    if (text) versions.get(cell)!.push(text)
  }
  const rows = new Map(document.rows.map((r,i) => [r.rowId,i]))
  const columns = new Map(document.columns.map(c => [c.columnId,c]))
  return {
    context: prose(document.book.globalContext),
    rows: document.rows.map(r => ({ shot: prose(r.shotNumber), title: prose(r.title) })),
    cells: document.cells.map(c => {
      const column = columns.get(c.columnId), row = rows.get(c.rowId)
      if (!column || row === undefined) throw changed()
      return { row, column: prose(column.title), text: cellText(c.value),
        prompt: prose(c.draft.prompt), textHistory: versions.get(c.cellId) ?? [] }
    }),
  }
}

// Build a descriptive document using a closed set of fields. Raw JSON, render
// sources, provider bindings, media paths and executable requests stay offline.
export function databaseTool(db: DatabaseSync, grant: ToolGrant) {
  const { kind, id } = grant
  if (kind === 'editing') throw changed()
  const table = { storyboard: 'storyboard_books', director: 'director_scenes', animation: 'animation_documents' }[kind]
  const fields = kind === 'storyboard' ? 'title' : 'content_json'
  const row = db.prepare('SELECT revision,updated_at,' + fields + ' FROM ' + table + ' WHERE id=? AND deleted_at IS NULL').get(id)
  if (!row || row.revision !== grant.revision || toolStamp(row.updated_at) !== grant.stamp) throw changed()
  if (kind === 'storyboard') {
    if (prose(row.title).slice(0,160) !== grant.title) throw changed()
    return storyboard(db, id)
  }
  const raw = JSON.parse(String(row.content_json))
  if (prose(raw.title).slice(0,160) !== grant.title) throw changed()
  if (kind === 'director') {
    const content = raw as DirectorSceneContent
    const cameras = new Map(content.cameras.map((c,i) => [c.id,i]))
    return {
      fps: number(content.timeline.fps), frames: number(content.timeline.frameCount),
      cameras: content.cameras.map(c => ({ name: prose(c.name), frames: c.keyframes.map(k => number(k.frame)) })),
      objects: content.objects.map(o => ({ name: prose(o.name), kind: prose(o.kind), position: o.position.map(number) })),
      shots: content.shots.map(s => {
        const camera = cameras.get(s.cameraId)
        if (camera === undefined) throw changed()
        return { name: prose(s.name), camera, firstFrame: number(s.firstFrame), lastFrame: number(s.lastFrame) }
      }),
    }
  }
  const content = raw as AnimationContent
  return {
    fps: number(content.fps), frames: number(content.frameCount), width: number(content.width), height: number(content.height),
    layers: content.layers.map(l => ({ name: prose(l.name), kind: prose(l.kind), startFrame: number(l.startFrame),
      endFrame: number(l.endFrame), text: l.kind === 'text' ? prose(l.text) : '' })),
    audio: content.audio.map(a => ({ startFrame: number(a.startFrame), durationFrames: number(a.durationFrames),
      trimStartSeconds: number(a.trimStartSeconds), volume: number(a.volume) })),
  }
}

export async function editingTool(profile: string, grant: ToolGrant) {
  const found = (await editIndex(profile)).filter(p => p.id === grant.id)
  const p = found[0]
  if (!p || found.length !== 1 || p.revision !== grant.revision || toolStamp(p) !== grant.stamp) throw changed()
  return {
    tracks: p.sequence.tracks.map(t => ({
      kind: prose(t.kind), muted: t.muted === true, hidden: t.hidden === true, locked: t.locked === true,
      clips: t.clips.map(c => ({
        startMs: number(c.startMs), inMs: number(c.inMs), outMs: number(c.outMs), muted: c.muted === true,
        gain: number(c.gain ?? 1), fadeInMs: number(c.fadeInMs ?? 0), fadeOutMs: number(c.fadeOutMs ?? 0),
        ...(typeof c.source?.contentHash === 'string' && /^[0-9a-f]{64}$/u.test(c.source.contentHash) ? { sha256: c.source.contentHash } : {}),
      })),
      subtitles: (t.cues ?? []).map(c => ({ startMs: number(c.startMs), endMs: number(c.endMs), text: prose(c.text) })),
    })),
  }
}

export function toolEntry(grant: ToolGrant, content: unknown) {
  return jsonEntry('read-only.json', {
    format: 'hoodmagic-legacy-tool-summary', version: 1, partial: true, editable: false,
    omitted: ['media-bytes','executable-source','runtime-bindings','full-project-state','full-version-history'],
    kind: grant.kind, title: grant.title, revision: grant.revision, content,
  })
}
