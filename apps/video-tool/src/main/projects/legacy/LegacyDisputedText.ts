import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { workbenchFingerprint } from '../../workbench/SqliteWorkbenchRecords'
import { jsonEntry } from '../files/ProjectFileModel'
import { legacyProse } from './LegacyHistory'
import type { LegacySource } from './legacyProjectPreflight'

export type DisputedTextGrant = { item: string; proof: string }

// A conflict never confers project membership. Only the offline folder picker
// can grant a standalone transcript, without linked media or executable state.
function transcript(db:DatabaseSync,source:LegacySource,id:string) {
  const items=source.data.workspaceItems.filter(i=>i.id===id)
  const item=items[0]
  if (items.length!==1 || item?.kind!=='chat' || typeof item.title!=='string' ||
      !/^[a-zA-Z0-9_][a-zA-Z0-9_.:-]{0,255}$/u.test(id)) return
  const claims=db.prepare(`SELECT t.id,t.project_id,t.revision,t.value_json->>'taskKind' AS kind,t.value_json->>'phase' AS phase,
    p.id AS found,p.value_json->>'lifecycle' AS lifecycle FROM creative_task t LEFT JOIN creative_project p ON p.id=t.project_id
    WHERE t.value_json->>'workspaceItemId'=? ORDER BY t.id`).all(id)
  if (!claims.length || claims.some(c=>c.kind!=='chat' || c.phase!=='committed' || !c.project_id ||
      (c.found && c.lifecycle!=='active')) || (claims.length===1 && claims[0]?.found)) return
  if (db.prepare("SELECT 1 FROM generation_execution_scopes WHERE workspace_item_id=? AND (kind<>'chat' OR deleted_at IS NOT NULL)").get(id)) return
  const draft=db.prepare('SELECT revision,text FROM chat_text_drafts WHERE workspace_item_id=? AND deleted_at IS NULL').get(id)
  if (!draft) return
  const rows=db.prepare(`SELECT id,role,text,revision FROM chat_text_messages WHERE workspace_item_id=? AND deleted_at IS NULL
    ORDER BY created_at,id`).all(id)
  if (rows.some(row=>row.role!=='user' && row.role!=='assistant') || (!draft.text && !rows.length)) return
  const history=db.prepare('SELECT revision,text FROM chat_text_versions WHERE message_id=? AND revision<? ORDER BY revision')
  const messages=rows.map(row=>({role:row.role,text:legacyProse(row.text),revision:row.revision,
    versions:history.all(String(row.id),Number(row.revision)).map(v=>({revision:v.revision,text:legacyProse(v.text)}))}))
  const title=legacyProse(item.title)
  const issue=claims.length>1?'conflicting-chat-owner':'missing-project'
  const entry=jsonEntry('manifest.json',{format:'hoodmagic-unassigned-transcript',version:1,partial:true,
    scope:'text-only',issues:[issue],title,messages,draft:legacyProse(draft.text)})
  return {entry,issue,title,quantity:messages.length,hasDraft:!!draft.text,proof:workbenchFingerprint([id,claims,entry.sha256,draft.revision])}
}

export function disputedTextChoice(db:DatabaseSync,source:LegacySource,id:string,grants:Map<string,DisputedTextGrant>) {
  const record=transcript(db,source,id)
  if (!record) return []
  const token=randomUUID()
  grants.set(token,{item:id,proof:record.proof})
  return [{token,label:record.title+' · '+workbenchFingerprint(id).slice(-8),issue:record.issue,
    messages:record.quantity,hasDraft:record.hasDraft}]
}

export function disputedTextArchive(db:DatabaseSync,source:LegacySource,grant:DisputedTextGrant) {
  const record=transcript(db,source,grant.item)
  if (!record || record.proof!==grant.proof) throw new Error('Legacy transcript changed.')
  return record.entry
}
