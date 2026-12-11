import type { StoryboardCommandReceipt, StoryboardDocument, StoryboardCellValue } from '../../../shared/workbench/storyboardContracts'
import { storyboardIdentity, storyboardInteger, storyboardRecord } from '../../../shared/workbench/storyboardValidation'
import type { StoryboardStoreCalls } from './StoryboardStoreContracts'
import { SqliteStoryboardDocuments } from './SqliteStoryboardDocuments'
import { sbFail, sbJson, sbParse, type Patch, type Row } from './SqliteStoryboardRecords'

/** Reverses only touched fields. Revisions always increase; unrelated cells are not overwritten. */
export class SqliteStoryboardHistory extends SqliteStoryboardDocuments {
 undo(input:StoryboardStoreCalls['undoStoryboardCommand']['input'],redo=false):StoryboardCommandReceipt {
  storyboardRecord(input,['commandId','bookId','targetCommandId'])
  const request={kind:redo?'redo':'undo',commandId:storyboardIdentity(input.commandId),bookId:storyboardIdentity(input.bookId),targetCommandId:storyboardIdentity(input.targetCommandId)}
  const replay=this.commandReplay(request.commandId,request); if(replay) return replay
  this.book(request.bookId)
  const target=this.db.prepare('SELECT * FROM storyboard_commands WHERE command_id=? AND book_id=?').get(request.targetCommandId,request.bookId) as Row|undefined
  if(!target) return sbFail('storyboard_command_missing','The original edit is unavailable.')
  if(Boolean(target.undone)!==redo) return sbFail('storyboard_undo_conflict',redo?'This edit is not undone.':'This edit was already undone.')
  const patches=sbParse<Patch[]>(target.patches_json), expected=redo?sbParse<Patch[]>(target.redo_guard_json):patches
  for(const patch of expected) { const row=this.raw(patch.table,patch.id); for(const [key,value] of Object.entries(patch.after)) if(!(patch.table==='storyboard_cells'&&key==='revision'&&('value_revision' in patch.after||'draft_revision' in patch.after))&&row[key]!==value) return sbFail('storyboard_undo_conflict','A touched item changed after this edit. Your current content and local draft are preserved.') }
  const changes:Patch[]=[],toRestore=redo?patches:[...patches].reverse()
  // Vacate parameter keys before reverting a type/binding batch.
  const stagedColumns=new Map<string,Row['deleted_at']>()
  for(const p of toRestore) if(p.table==='storyboard_columns' && ('binding_json' in p.before || 'deleted_at' in p.before)) { stagedColumns.set(p.id,this.raw(p.table,p.id).deleted_at??null);this.patch(p.table,p.id,{deleted_at:this.now()},changes) }
  for(const p of toRestore) { const desired={...(redo?p.after:p.before)};if(stagedColumns.has(p.id)&&!('deleted_at' in desired)) desired.deleted_at=stagedColumns.get(p.id)??null;this.restorePatch(request.bookId,p,desired,changes) }
  const original=sbParse<StoryboardCommandReceipt>(target.receipt_json)
  const receipt=this.finish(request.commandId,request.bookId,request,changes,original.event.structureChanged,original.event.effectiveInputsMayHaveChanged)
  const guard=patches.map(p=>{const row=this.raw(p.table,p.id),after:Row={};for(const key of Object.keys(p.after)) after[key]=row[key]??null;return {...p,after}})
  this.db.prepare('UPDATE storyboard_commands SET undone=?,redo_guard_json=? WHERE command_id=?').run(redo?0:1,sbJson(guard),request.targetCommandId)
  // Redo establishes a new post-state for a later undo, without changing original request or result.
  if(redo) this.db.prepare('UPDATE storyboard_commands SET patches_json=? WHERE command_id=?').run(sbJson(patches.map((p,i)=>({...p,after:guard[i]!.after}))),request.targetCommandId)
  return receipt
 }
 private restorePatch(bookId:string,patch:Patch,desired:Row,changes:Patch[]):void {
  const current=this.raw(patch.table,patch.id),values:Row={...desired}
  if(patch.table==='storyboard_cells' && !('value_json' in values) && !('draft_json' in values)) return
  if(patch.table==='storyboard_cells' && 'value_json' in values) {
   const value=sbParse<StoryboardCellValue>(values.value_json)
   this.setValue(bookId,patch.id,value,changes,'restore',true)
   delete values.value_json;delete values.current_value_version_id;delete values.value_revision;delete values.revision
  }
  if('draft_revision' in values) values.draft_revision=Number(current.draft_revision)+1
  if('revision' in values) values.revision=Number(this.raw(patch.table,patch.id).revision)+1
  if('defaults_revision' in values) values.defaults_revision=Number(current.defaults_revision)+1
  if(Object.keys(values).length) this.patch(patch.table,patch.id,values,changes)
 }
 restoreCheckpoint(input:StoryboardStoreCalls['restoreStoryboardCheckpoint']['input']):StoryboardCommandReceipt {
  storyboardRecord(input,['commandId','bookId','checkpointId','expectedRevision'])
  const request={kind:'restore_checkpoint',commandId:storyboardIdentity(input.commandId),bookId:storyboardIdentity(input.bookId),checkpointId:storyboardIdentity(input.checkpointId),expectedRevision:storyboardInteger(input.expectedRevision)}
  const replay=this.commandReplay(request.commandId,request); if(replay) return replay
  const book=this.book(request.bookId); if(book.revision!==request.expectedRevision) return sbFail('storyboard_revision_conflict','The document changed before restoring this checkpoint.')
  const saved=this.db.prepare('SELECT document_json FROM storyboard_checkpoints WHERE id=? AND book_id=?').get(request.checkpointId,request.bookId)
  if(!saved) return sbFail('storyboard_checkpoint_missing','The checkpoint is unavailable.')
  const desired=sbParse<StoryboardDocument>(saved.document_json),current=this.get(book.bookId,true),patches:Patch[]=[]
  this.checkpoint(book.bookId,'恢复检查点前')
  this.patch('storyboard_books',book.bookId,{title:desired.book.title,defaults_json:sbJson(desired.book.defaults),global_context:desired.book.globalContext,defaults_revision:book.defaultsRevision+1},patches)
  // Release unique parameter roles, then restore the complete requested structure atomically.
  for(const c of current.columns) this.patch('storyboard_columns',c.columnId,{deleted_at:this.now(),revision:c.revision+1},patches)
  for(const c of desired.columns) { const now=this.raw('storyboard_columns',c.columnId); this.patch('storyboard_columns',c.columnId,{title:c.title,kind:c.kind,binding_json:sbJson(c.binding),options_json:sbJson(c.options),generation_defaults_json:sbJson(c.generationDefaults),deleted_at:c.deletedAt??null,revision:Number(now.revision)+1},patches) }
  for(const r of current.rows) { const savedRow=desired.rows.find(item=>item.rowId===r.rowId);this.patch('storyboard_rows',r.rowId,{title:savedRow?.title??r.title,shot_number:savedRow?.shotNumber??r.shotNumber,order_key:savedRow?.orderKey??r.orderKey,deleted_at:savedRow?(savedRow.deletedAt??null):this.now(),revision:r.revision+1},patches) }
  for(const c of desired.cells) {
   if(desired.columns.find(col=>col.columnId===c.columnId)?.kind==='linked_outputs') continue
   this.setValue(book.bookId,c.cellId,c.value,patches,'restore',true)
   const now=this.raw('storyboard_cells',c.cellId);this.patch('storyboard_cells',c.cellId,{draft_json:sbJson(c.draft),draft_revision:Number(now.draft_revision)+1,revision:Number(now.revision)+1},patches)
  }
  return this.finish(request.commandId,request.bookId,request,patches,true,true)
 }
}
