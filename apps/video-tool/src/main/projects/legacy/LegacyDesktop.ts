import { randomUUID } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import type { Dialog } from 'electron'
import type { LegacyCheck, LegacyMigrationRequest, LegacyView } from '../../../shared/creative/legacyMigration'
import { isWithinDirectory } from '../../creative/CreativeDirectoryGrants'
import { chooseCopyDestination } from '../ProjectDomain'
import { ordinaryPath, withLegacySource } from './LegacyAccess'
import { sourceTools, sourceEdits, type ToolGrants } from './LegacyToolInventory'
import { databaseTool, editingTool, toolEntry } from './LegacyToolArchive'
import { legacyProse, partialChatDocuments } from './LegacyHistory'
import { disputedTextArchive, disputedTextChoice, type DisputedTextGrant } from './LegacyDisputedText'
import { LegacyMigration } from './LegacyMigration'
import { assembleLegacyProject } from './LegacyProjectCapture'
import { jsonEntry } from '../files/ProjectFileModel'
import { writeProjectContainer, type ProjectWriteEntry } from '../../workbench/projects/ProjectContainerWriter'
import { captureLegacySource, verifiedOriginals } from './LegacySourceSnapshot'
import { checkStandaloneOwner, isIndependentClaim, standaloneBoardKey, standaloneChatKey } from './LegacyStandalone'
import type { LegacySource } from './legacyProjectPreflight'

type Choice = { id: string; token: string; kind: 'project' | 'history' | 'board'; label: string; chat?: string }
type Selection = { identity: string; choice: Choice; revision: string; check: LegacyCheck; textOnly?: boolean }
function readIndex<T>(source: LegacySource, use: (db: DatabaseSync) => T) {
  const uri = pathToFileURL(source.databasePath)
  uri.search = 'mode=ro&immutable=1'
  const db = new DatabaseSync(uri.href, { readOnly: true })
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY; BEGIN')
    return use(db)
  } finally { db.close() }
}
function inventory(source: LegacySource, grants: ToolGrants, disputedGrants:Map<string,DisputedTextGrant>) {
  return readIndex(source, db => {
    const choices: Choice[] = db.prepare("SELECT id,value_json->>'title' AS title FROM creative_project ORDER BY id").all().map(row => ({
      token: randomUUID(), kind: 'project', id: String(row.id), label: legacyProse(String(row.title)),
    }))
    const tasks = db.prepare(`SELECT project_id, value_json->>'workspaceItemId' AS item, value_json->>'phase' AS phase,
      value_json->>'taskKind' AS kind, value_json->>'sessionId' AS session FROM creative_task`).all()
    const claims = new Map<unknown,typeof tasks>()
    for (const row of tasks) {
      const rows = claims.get(row.item) ?? []
      rows.push(row)
      claims.set(row.item,rows)
    }
    const projects = new Set(choices.map(c=>c.id))
    const items = new Map(source.data.workspaceItems.map(item=>[item.id,item.kind]))
    const retained = []
    for (const item of source.data.workspaceItems) {
      if (!isIndependentClaim(claims.get(item.id) ?? [],item.kind)) continue
      if (item.kind === 'canvas') {
        choices.push({ id: standaloneBoardKey(item.id), token: randomUUID(), kind: 'board', label: legacyProse(item.title) })
        continue
      }
      choices.push({ id: standaloneChatKey(item.id), token: randomUUID(), kind: 'history', label: legacyProse(item.title), chat: item.id })
    }
    const conflicts = tasks.filter(t => {
      const kind = items.get(String(t.item))
      if (t.phase === 'deleted') return false
      const rows = claims.get(t.item)!
      return !kind || t.kind !== kind || rows.length !== 1 || (t.project_id === null
        ? !isIndependentClaim(rows,kind) : !projects.has(String(t.project_id)))
    })
    if (conflicts.length) retained.push({ count: conflicts.length, reason: 'owner' })
    const disputed=[...new Set(conflicts.filter(t=>t.kind==='chat').map(t=>String(t.item)))].flatMap(id=>{
      try { return disputedTextChoice(db,source,id,disputedGrants) }
      catch { return [] } // malformed records remain counted in retained
    })
    return { choices, retained, disputed, tools:sourceTools(db,grants) }
  })
}

function textOnlyEntry(source:LegacySource,choice:Choice,issues:string[]) {
  const documents=readIndex(source,db=>partialChatDocuments(db,source,choice.id))
  const manifest=jsonEntry('manifest.json',{format:'hoodmagic-legacy-originals',version:1,
    partial:true,scope:'text-only',issues,documents,files:[]})
  return {manifest,count:documents.length}
}

function reason(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  if (/abort/iu.test(message)) return 'cancelled'
  if (/ambiguous|conflict|ownership/iu.test(message)) return 'owner'
  if (/ENOENT|missing|unavailable/iu.test(message)) return 'missing'
  if (/WAL|journal|checkpointed/iu.test(message)) return 'offline'
  if (/changed|exist|digest|hash/iu.test(message)) return 'changed'
  if (/unsafe|invalid offline|link outside/iu.test(message)) return 'unsafe'
  if (/space|ENOSPC/iu.test(message)) return 'space'
  if (/busy|locked/iu.test(message)) return 'busy'
  return 'unsupported'
}

// A failed conversion may still have readable prose. Never send raw rows,
// account bindings, executable code or paths taken from the legacy data to UI.
function preview(source: LegacySource, choice: Choice, check: LegacyCheck) {
  readIndex(source, db => {
    const tasks = db.prepare("SELECT value_json->>'workspaceItemId' AS item, value_json->>'taskKind' AS kind FROM creative_task WHERE project_id=? AND value_json->>'phase'='committed'").all(choice.id)
    const chats = choice.chat ? [choice.chat] : tasks.filter(t => t.kind === 'chat').map(t => String(t.item))
    check.boards = choice.kind === 'board' ? 1 : tasks.filter(t => t.kind === 'canvas').length
    check.histories = chats.length
    for (const chat of chats) {
      const owners = db.prepare("SELECT project_id FROM creative_task WHERE value_json->>'workspaceItemId'=?").all(chat)
      if (choice.chat) {
        try { checkStandaloneOwner(db,choice.id,chat) }
        catch { check.issues.push('owner'); continue }
      } else if (owners.length !== 1 || owners.some(t => t.project_id !== choice.id)) { check.issues.push('owner'); continue }
      if (!db.prepare('SELECT 1 FROM chat_text_drafts WHERE workspace_item_id=? AND deleted_at IS NULL').get(chat)) continue
      const rows = db.prepare('SELECT text FROM chat_text_messages WHERE workspace_item_id=? AND deleted_at IS NULL UNION ALL SELECT text FROM chat_text_drafts WHERE workspace_item_id=? AND deleted_at IS NULL LIMIT 21').all(chat,chat)
      for (const row of rows) if (row.text && check.preview.length < 20) check.preview.push(legacyProse(String(row.text)).slice(0,2000))
    }
    if (choice.kind === 'project') {
      for (const kind of ['link','work','document','operation','continuation']) {
        const count = Number(db.prepare('SELECT count(*) AS n FROM creative_' + kind + ' WHERE project_id=?').get(choice.id)?.n)
        if (count) check.annotations.push(kind + ' × ' + count)
      }
    }
  })
}

export class LegacyDesktop {
  private profile = ''
  private choices: Choice[] = []
  private tools: ToolGrants = new Map()
  private disputedGrants = new Map<string,DisputedTextGrant>()
  private selection: Selection | undefined
  private progress: LegacyView['progress']
  private active: AbortController | undefined
  constructor(private readonly host: string, private readonly live: string,
    private readonly dialog: Pick<Dialog,'showOpenDialog'|'showSaveDialog'>, private readonly launch: (file: string) => Promise<unknown>) {}

  dispose() { this.active?.abort(); this.selection = undefined; this.choices = []; this.tools.clear(); this.disputedGrants.clear(); this.profile = '' }

  async execute(request: LegacyMigrationRequest): Promise<LegacyView> {
    if (Object.keys(request).some(k => !['type','action','token'].includes(k))) return { error: 'invalid' }
    if (request.action === 'progress' || request.action === 'cancel') {
      if (!this.selection || this.selection.choice.token !== request.token) return { error: 'invalid' }
      if (request.action === 'cancel') this.active?.abort()
      return this.progress ? { progress: this.progress } : {}
    }
    if (this.active) return { error: 'busy' }
    if (request.action === 'close') { this.dispose(); return {} }
    this.active = new AbortController()
    try { return await this.handle(request, this.active.signal) }
    catch (e) { return { error: reason(e) } }
    finally { this.active = undefined; this.progress = undefined }
  }

  private async handle(request: LegacyMigrationRequest, signal: AbortSignal): Promise<LegacyView> {
    if (request.action === 'browse') {
      const result = await this.dialog.showOpenDialog({ title: '选择已关闭的旧版 video-tool 目录 / Choose offline video-tool folder', properties: ['openDirectory'] })
      const profile = result.filePaths[0]
      if (result.canceled || !profile) return { cancelled: true }
      if (isWithinDirectory(this.live, profile) || isWithinDirectory(join(this.host,'project-domains'),profile) ||
          isWithinDirectory(profile, this.host) || isWithinDirectory(join(this.host,'legacy-migration'),profile)) return { error:'unsafe' }
      const grants: ToolGrants = new Map()
      const disputedGrants = new Map<string,DisputedTextGrant>()
      const { choices, retained, tools, disputed } = await withLegacySource(profile, async (source, check) => {
        const result = inventory(source,grants,disputedGrants)
        const edits = await sourceEdits(source.profile,grants)
        if (edits) result.tools.push(edits)
        await check()
        return result
      })
      this.profile = profile
      this.tools = grants
      this.disputedGrants = disputedGrants
      this.choices = choices
      this.selection = undefined
      return { choices: choices.map(({ token, kind, label, id }) => ({ token, kind, label: label + ' · ' + id.slice(-8) })), retained, disputed, sourceTools:tools }
    }
    if (request.action === 'extractTool' || request.action === 'extractDisputedText') {
      const token=request.token
      if (!token) return {error:'invalid'}
      const grant = request.action==='extractTool' ? this.tools.get(token) : this.disputedGrants.get(token)
      if (!grant) return {error:'invalid'}
      const result = await this.dialog.showSaveDialog({ defaultPath:'item' in grant?'unassigned-text.zip':'read-only.zip', filters:[{name:'ZIP',extensions:['zip']}] })
      if (result.canceled || !result.filePath) return {cancelled:true}
      const destination = result.filePath
      if (extname(destination).toLowerCase() !== '.zip' || isWithinDirectory(this.host,destination) ||
          isWithinDirectory(this.profile,destination)) return {error:'unsafe'}
      await ordinaryPath(dirname(destination),true)
      return withLegacySource(this.profile,async (source,recheck) => {
        if ('item' in grant) {
          const capture = (current:LegacySource)=>readIndex(current,db=>disputedTextArchive(db,current,grant))
          await writeProjectContainer({destination,format:'zip',entries:[capture(source)],createOnly:true,signal,
            protectedDataDirectory:source.profile,beforePublish:async()=>{
              await recheck()
              await withLegacySource(this.profile,async current=>{capture(current)})
            }})
          return {extractedDisputedText:token}
        }
        const capture = async () => toolEntry(grant,grant.kind === 'editing' ? await editingTool(source.profile,grant)
          : readIndex(source,db => databaseTool(db,grant)))
        const entry = await capture()
        const manifest = jsonEntry('manifest.json',{format:'hoodmagic-legacy-tool-summary',version:1,partial:true,
          files:[{path:entry.path,sizeBytes:entry.sizeBytes,sha256:entry.sha256}]})
        await writeProjectContainer({destination,format:'zip',entries:[entry,manifest],createOnly:true,signal,
          protectedDataDirectory:source.profile,beforePublish:async () => {
            await recheck()
            if ((await capture()).sha256 !== entry.sha256) throw new Error('Legacy tool changed.')
          }})
        return {extractedTool:request.token!}
      })
    }
    const choice = this.choices.find(c => c.token === request.token)
    if (!choice) return { error: 'invalid' }
    if (request.action === 'inspect') {
      this.selection = undefined
      const check: LegacyCheck = { boards: 0, histories: 0, originals: 0, bytes: 0, pending: 0, annotations: [], issues: [], preview: [], phase: 'blocked' }
      try {
        await withLegacySource(this.profile, async (source, recheck) => {
          preview(source, choice, check)
          if (check.issues.length) return
          let frozen
          try { frozen = await captureLegacySource(source, choice.id) }
          catch(error) {
            const issue=reason(error)
            if (choice.kind!=='project' || !['missing','unsupported'].includes(issue)) throw error
            check.issues.push(issue)
            const {manifest,count}=textOnlyEntry(source,choice,check.issues)
            if (count) {
              await recheck()
              check.canExtract=true
              check.textOnly=true
              check.partialDocuments=count
              this.selection={identity:choice.id,choice,check,revision:manifest.sha256,textOnly:true}
            }
            return
          }
          check.boards = frozen.counts.boards
          check.pending = frozen.pending.length
          check.originals = frozen.originalCount
          check.bytes = frozen.originalBytes
          check.issues.push(...frozen.issues.map(i => i.reason))
          if (check.issues.some(code => /owner|conflict|invalid-task/u.test(code))) return
          this.selection = { identity: frozen.sourceIdentity, choice, check, revision: frozen.sourceRevision }
          check.canExtract = frozen.originalCount > 0
          try {
            check.partialDocuments = readIndex(source,db => partialChatDocuments(db,source,choice.id)).length
            check.canExtract ||= check.partialDocuments > 0
          } catch { check.partialDocuments = 0 }
          if (check.issues.length) return
          const { payload } = await assembleLegacyProject(source, choice.id, frozen)
          await recheck()
          const previous = await LegacyMigration.lookup(this.host, frozen.sourceIdentity)
          if (previous && previous.sourceRevision !== frozen.sourceRevision) { check.issues.push('changed'); return }
          check.histories = payload.documents.length
          check.canExtract = frozen.originalCount > 0 || payload.documents.length > 0
          if (previous?.phase === 'published' && !await LegacyMigration.matchesPublication(this.host, previous).catch(() => false)) {
            check.unavailableCopy = true
            check.issues.push('copy-unavailable')
          }
          check.phase = previous?.phase ?? 'ready'
          if (previous?.destination) check.destination = previous.destination
          this.selection = { identity: frozen.sourceIdentity, choice, check, revision: frozen.sourceRevision }
        })
      } catch (e) { check.issues.push(reason(e)) }
      return { check }
    }
    const selection = this.selection
    if (!selection || selection.choice !== choice) return { error: 'invalid' }
    const { check, revision } = selection
    if (selection.textOnly && request.action!=='extract') return {error:'invalid'}
    if (request.action === 'destination' && check.phase === 'ready') {
      const destination = await chooseCopyDestination(this.dialog, this.host)
      if (!destination) return { cancelled: true }
      if (isWithinDirectory(this.profile, destination) || await lstat(destination).catch(error => { if (error.code !== 'ENOENT') throw error })) return { error:'changed' }
      check.destination = destination
      return { check }
    }
    if (request.action === 'extract' && check.canExtract) {
      const result = await this.dialog.showSaveDialog({ defaultPath: 'originals.zip', filters:[{ name: 'ZIP', extensions: ['zip'] }] })
      if (result.canceled || !result.filePath) return { cancelled:true }
      const zip = result.filePath
      if (extname(zip).toLowerCase() !== '.zip' || isWithinDirectory(this.host,zip) || isWithinDirectory(this.profile,zip)) return { error:'unsafe' }
      await ordinaryPath(dirname(zip),true)
      return withLegacySource(this.profile, async (source, recheck) => {
        if (selection.textOnly) {
          const {manifest,count}=textOnlyEntry(source,choice,check.issues)
          if (manifest.sha256!==revision || !count) return {error:'changed'}
          await writeProjectContainer({destination:zip,format:'zip',entries:[manifest],createOnly:true,signal,
            protectedDataDirectory:source.profile,beforePublish:async()=>{
              await recheck()
              await withLegacySource(this.profile,async current=>{
                if (textOnlyEntry(current,choice,check.issues).manifest.sha256!==revision) throw new Error('Source changed.')
              })
            }})
          check.extracted=0
          check.archiveDocuments=count
          return {check}
        }
        const frozen = await captureLegacySource(source,choice.id)
        if (frozen.sourceRevision !== revision) return { error:'changed' }
        const entries: ProjectWriteEntry[] = []
        for (const [filePath,sha256] of verifiedOriginals(frozen)) {
          const ext = extname(filePath).toLowerCase()
          const suffix = /^\.(png|jpe?g|webp|mp4|mp3|ogg|opus|wav|aac|flac|m4a)$/u.test(ext) ? ext : '.bin'
          const info = await ordinaryPath(filePath)
          entries.push({path:'originals/'+(entries.length+1)+'-'+sha256+suffix, sizeBytes:info.size, sha256, source:{kind:'file',filePath}})
        }
        if (entries.length !== check.originals) return {error:'changed'}
        const documents = check.phase === 'blocked' ? (check.partialDocuments
          ? readIndex(source,db => partialChatDocuments(db,source,choice.id)) : []) : (await assembleLegacyProject(source, choice.id, frozen)).payload.documents
          .filter(d => d.value.documentKind === 'legacy_project_history')
          .map(d => ({ title: legacyProse(d.value.title), text: legacyProse(d.value.text) }))
        if (check.phase === 'blocked' && documents.length !== (check.partialDocuments ?? 0)) return {error:'changed'}
        if (!entries.length && !documents.length) return {error:'missing'}
        const manifest = jsonEntry('manifest.json', {format:'hoodmagic-legacy-originals',version:1,
          documents, partial:check.phase === 'blocked',
          ...(check.phase === 'blocked' ? { issues:check.issues,scope:'verified-originals-and-readable-chat-text' } : {}),
          files:entries.map(({path,sizeBytes,sha256})=>({path,sizeBytes,sha256}))})
        await writeProjectContainer({destination:zip,format:'zip',entries:[...entries,manifest],createOnly:true,forceZip64:true,signal,
          protectedDataDirectory:source.profile, beforePublish:async()=>{
            await recheck()
            if ((await captureLegacySource(source, choice.id)).sourceRevision !== revision) throw new Error('Source changed.')
          }})
        check.extracted = entries.length
        check.archiveDocuments = documents.length
        return {check}
      })
    }
    const { destination } = check
    if (!destination || isWithinDirectory(this.host,destination) || isWithinDirectory(this.profile,destination) ||
        extname(destination).toLowerCase() !== '.hoodcreative') return { error:'invalid' }
    await ordinaryPath(dirname(destination), true)
    if (request.action === 'open' && check.phase === 'published') {
      const receipt = await LegacyMigration.lookup(this.host, selection.identity)
      if (receipt?.destination !== destination || receipt.sourceRevision !== revision ||
          !await LegacyMigration.matchesPublication(this.host, receipt).catch(() => false)) return { error:'copy-unavailable' }
      await this.launch(destination)
      return { check }
    }
    this.progress = { phase: 'reading', bytes: 0 }
    return withLegacySource(this.profile, async (source, recheck) => {
      const migration = await LegacyMigration.forDesktop(this.host, source, { destination, revision, check: recheck,
        progress: p => { this.progress = { phase: p.phase === 'writing' ? 'writing' : 'verifying', bytes:p.bytes, ...(p.totalBytes ? { total:p.totalBytes } : {}) } } })
      try {
        if (request.action === 'rollback' && check.phase === 'published') {
          await migration.returnToOriginal(source, choice.id)
          check.phase = 'original'
        } else if (request.action === 'copy' && ['ready','prepared'].includes(check.phase)) {
          await migration.copy(source, choice.id, signal)
          check.phase = 'published'
        } else return { error:'invalid' }
        return { check }
      } finally { migration.close() }
    })
  }
}
