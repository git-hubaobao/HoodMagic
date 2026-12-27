import { canvasRunFingerprint, type StoryboardCanvasJournal } from './StoryboardCanvasOwnership'
import { createHash } from 'node:crypto'
import type { GenerationRun } from '@hoodmagic/generation-core'
import { generationOwnerForExecution, sameGenerationOwner } from '@hoodmagic/generation-core'
import type { StoryboardCellAddress, StoryboardCellValue, StoryboardCellVersion, StoryboardCommandReceipt, StoryboardGenerationView } from '../../../shared/workbench/storyboardContracts'
import { parseStoryboardAddress, parseStoryboardDraftReference, storyboardArray, storyboardBoolean, storyboardEnum, storyboardIdentity, storyboardInteger, storyboardRecord, storyboardText } from '../../../shared/workbench/storyboardValidation'
import { parseStoryboardGuard } from '../../../shared/workbench/storyboardCommandValidation'
import type { StoryboardGenerationRecord, StoryboardShotSnapshotRecord, StoryboardStoreCalls } from './StoryboardStoreContracts'
import { SqliteStoryboardDocuments } from './SqliteStoryboardDocuments'
import { validateStoryboardDerivedSnapshot } from './StoryboardDerivedSnapshot'
import { sbFail, sbId, sbJson, sbParse, storyboardFingerprint, type Patch, type Row } from './SqliteStoryboardRecords'
const states = ['preparing','queued','running','succeeded','failed','cancelled','submission_unknown','materialization_pending'] as const
const activeStates = ['preparing','queued','running','submission_unknown','materialization_pending']
const empty = (v:StoryboardCellValue):boolean=>v.kind==='empty'||v.kind==='text'&&!v.text.trim()||(v.kind==='media'||v.kind==='motion')&&!v.slots.some(s=>s.selectedVersionId)&&(v.kind!=='motion'||!v.text.trim())

/** Main-only accepted recipes and candidates. File/network preparation never occurs inside this store. */
export class SqliteStoryboardGeneration extends SqliteStoryboardDocuments {
 prepare(input:StoryboardStoreCalls['prepareStoryboardGeneration']['input']):StoryboardGenerationRecord {
  storyboardRecord(input,['request','dependencyGuard','frozenInput','contentIds'])
  const r=storyboardRecord(input.request,['commandId','target','expectedValueRevision','expectedDraftRevision','expectedContextToken','coverPreparationOperationId'])
  const request={commandId:storyboardIdentity(r.commandId),target:parseStoryboardAddress(r.target),expectedValueRevision:storyboardInteger(r.expectedValueRevision),expectedDraftRevision:storyboardInteger(r.expectedDraftRevision),expectedContextToken:storyboardIdentity(r.expectedContextToken),...(r.coverPreparationOperationId===undefined?{}:{coverPreparationOperationId:storyboardIdentity(r.coverPreparationOperationId)})}
  const guard=parseStoryboardGuard(input.dependencyGuard),contentIds=storyboardArray(input.contentIds,storyboardIdentity,200),frozen=sbJson(input.frozenInput)
  const fingerprint=storyboardFingerprint({request,dependencyGuard:guard,frozenInput:sbParse(frozen),contentIds}),previous=this.db.prepare('SELECT * FROM storyboard_generation_requests WHERE command_id=?').get(request.commandId) as Row|undefined
  if(previous) { if(previous.fingerprint!==fingerprint) return sbFail('storyboard_command_conflict','This generation command has different input.'); return this.record(previous,request.target) }
  const c=this.address({target:request.target})
  if(c.valueRevision!==request.expectedValueRevision||c.draftRevision!==request.expectedDraftRevision) return sbFail('storyboard_input_changed','The target changed before acceptance.')
  this.checkGuard(c.bookId,guard)
  const active=this.db.prepare(`SELECT * FROM storyboard_generation_requests WHERE cell_id=? AND state IN (${activeStates.map(()=>'?').join(',')}) AND NOT(state='submission_unknown' AND run_id IS NOT NULL AND COALESCE(json_extract(frozen_input_json,'$.mediaKind'),'')='text')`).get(c.cellId,...activeStates) as Row|undefined
  if(active) {
   const old=sbParse<StoryboardStoreCalls['prepareStoryboardGeneration']['input']['request']>(active.request_json)
   if(old.expectedValueRevision!==request.expectedValueRevision || old.expectedDraftRevision!==request.expectedDraftRevision || old.expectedContextToken!==request.expectedContextToken || old.coverPreparationOperationId!==request.coverPreparationOperationId) return sbFail('storyboard_generation_active','This cell already has an accepted generation. Query its outcome before submitting another.')
   return this.record(active,request.target)
  }
  const existingScope=this.db.prepare("SELECT id FROM generation_execution_scopes WHERE kind='storyboard' AND book_id=?").get(c.bookId)
  const scope=existingScope?String(existingScope.id):sbId(),at=this.now()
  if(!existingScope) {
   this.db.prepare('INSERT INTO workflows(id,created_at,updated_at) VALUES(?,?,?)').run(scope,at,at)
   this.db.prepare("INSERT INTO generation_execution_scopes(id,kind,book_id,created_at) VALUES(?,'storyboard',?,?)").run(scope,c.bookId,at)
  }
  for(const id of contentIds) this.retain('storyboard_snapshot',request.commandId,id)
  const view:StoryboardGenerationView={projectionRevision:this.nextProjectionRevision(c.cellId),commandId:request.commandId,target:request.target,state:'preparing',versionIds:[]}
  this.db.prepare('INSERT INTO storyboard_generation_requests(command_id,book_id,row_id,column_id,cell_id,execution_scope_id,fingerprint,request_json,dependency_guard_json,frozen_input_json,view_json,initial_empty,state,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(request.commandId,c.bookId,c.rowId,c.columnId,c.cellId,scope,fingerprint,sbJson(request),sbJson(guard),frozen,sbJson(view),empty(c.value)&&!sbParse<{historySource?:unknown}>(frozen).historySource?1:0,'preparing',at,at)
  return {view:this.projectView(view),executionScopeId:scope,frozenInput:sbParse(frozen),dependencyGuard:guard}
 }
 private nextProjectionRevision(cellId:string):number {
  const row=this.db.prepare("SELECT COALESCE(MAX(COALESCE(json_extract(view_json,'$.projectionRevision'),0)),0) AS revision FROM storyboard_generation_requests WHERE cell_id=?").get(cellId)
  return Number(row?.revision??0)+1
 }
 private projectView(view:StoryboardGenerationView):StoryboardGenerationView {
  const active=this.db.prepare("SELECT command_id,run_id FROM storyboard_generation_requests WHERE cell_id=? AND state IN ('preparing','queued','running','materialization_pending') ORDER BY rowid DESC LIMIT 1").get(view.target.cellId)
  return {...view,projectionRevision:this.nextProjectionRevision(view.target.cellId)-1,activeCommandId:active?String(active.command_id):null,activeRunId:active?.run_id?String(active.run_id):null}
 }
 getRecord(input:StoryboardStoreCalls['getStoryboardGenerationRecord']['input']):StoryboardGenerationRecord|undefined {
  if ('canvasRunId' in input) {
   storyboardRecord(input,['commandId','canvasRunId'])
   const row = this.db.prepare('SELECT * FROM storyboard_generation_requests WHERE command_id=? AND run_id=?').get(storyboardIdentity(input.commandId), storyboardIdentity(input.canvasRunId)) as Row | undefined
   return row ? this.record(row, this.sourceAddress(row)) : undefined
  }
  storyboardRecord(input,['commandId','target']);const target=parseStoryboardAddress(input.target),r=this.db.prepare('SELECT * FROM storyboard_generation_requests WHERE command_id=?').get(storyboardIdentity(input.commandId)) as Row|undefined
  return r?this.record(r,target):undefined
 }
 listRecords(input:StoryboardStoreCalls['listStoryboardGenerationRecords']['input']):readonly StoryboardGenerationRecord[] {
  storyboardRecord(input,['states','limit','offset','target','bookId','latestPerCell']);const selected=input.states?storyboardArray(input.states,x=>storyboardEnum(x,states),states.length):[],limit=Math.max(1,storyboardInteger(input.limit??200,1000))
  const target=input.target?parseStoryboardAddress(input.target):undefined
  if(target) this.address({target,includeDeleted:true})
  const where=[...(selected.length?['state IN ('+selected.map(()=>'?').join(',')+')']:[]),...(target?['cell_id=?']:[]),...(input.bookId?['book_id=?']:[]),...(input.latestPerCell===true?['rowid IN (SELECT MAX(rowid) FROM storyboard_generation_requests GROUP BY cell_id)']:[])]
  const rows=this.db.prepare(`SELECT * FROM storyboard_generation_requests${where.length?' WHERE '+where.join(' AND '):''} ORDER BY updated_at DESC,command_id DESC LIMIT ? OFFSET ?`).all(...selected,...(target?[target.cellId]:[]),...(input.bookId?[storyboardIdentity(input.bookId)]:[]),limit,storyboardInteger(input.offset??0)) as Row[]
  return rows.map(row=>this.record(row,{bookId:String(row.book_id),rowId:String(row.row_id),columnId:String(row.column_id),cellId:String(row.cell_id)}))
 }
 private record(row:Row,target:StoryboardCellAddress):StoryboardGenerationRecord {
  if(row.book_id!==target.bookId || row.row_id!==target.rowId || row.column_id!==target.columnId || row.cell_id!==target.cellId) return sbFail('storyboard_owner_invalid','The generation belongs to another cell.')
  this.address({target,includeDeleted:true})
  return {view:this.projectView(sbParse(row.view_json)),executionScopeId:String(row.execution_scope_id),frozenInput:sbParse(row.frozen_input_json),dependencyGuard:sbParse(row.dependency_guard_json)}
 }
 update(input:StoryboardStoreCalls['updateStoryboardGeneration']['input']):StoryboardGenerationView {
  storyboardRecord(input,['commandId','target','state','runId','errorCode','canvasBinding','recoverCanvasReceipt']);const record=this.getRecord({commandId:input.commandId,target:input.target})
  if(!record) return sbFail('storyboard_generation_missing','The accepted generation is unavailable.')
  const state=storyboardEnum(input.state,states), runId=input.runId===undefined?record.view.runId:storyboardIdentity(input.runId)
  if(record.view.runId && runId!==record.view.runId) return sbFail('storyboard_owner_invalid','An accepted command cannot change its run.')
  if (input.recoverCanvasReceipt === true) {
   if (!runId || input.canvasBinding || state !== 'queued') return sbFail('storyboard_owner_invalid','Invalid Canvas receipt.')
   if (record.view.runId) return record.view
   return this.recoverCanvasReceipt(record,runId)
  }
  if (input.canvasBinding) {
   const frozen = record.frozenInput as StoryboardCanvasJournal
   if (!frozen.canvasPending || frozen.canvasBinding || runId || state !== 'preparing' || record.view.state !== 'preparing')
    return sbFail('storyboard_command_conflict','This command cannot bind another Canvas node.')
   this.checkCanvasSource(input.target, record)
   this.db.prepare('UPDATE storyboard_generation_requests SET frozen_input_json=? WHERE command_id=?')
    .run(sbJson({ ...frozen, canvasBinding: input.canvasBinding }), input.commandId)
  }
  if(runId) this.verifyRun(runId,input.target,record.executionScopeId,record)
  const next:StoryboardGenerationView={...record.view,state,...(runId?{runId}:{}),...(input.errorCode===undefined?{}:{errorCode:storyboardText(input.errorCode,128)})}
  // Reads and restart reconciliation may deliver the same run repeatedly. A
  // projection revision represents a changed view, not another synchronization.
  if(storyboardFingerprint(next)===storyboardFingerprint(record.view)) return record.view
  const view:StoryboardGenerationView={...next,projectionRevision:this.nextProjectionRevision(input.target.cellId)}
  this.db.prepare('UPDATE storyboard_generation_requests SET state=?,run_id=?,view_json=?,updated_at=? WHERE command_id=?').run(state,runId??null,sbJson(view),this.now(),input.commandId)
  return this.projectView(view)
 }
 // Older hosts could commit the native run without publishing its cell receipt.
 // Reconcile from SQLite alone, never from caller-supplied snapshots. The missing
 // atomic source guard means this result can only be recovered into history.
 private recoverCanvasReceipt(record:StoryboardGenerationRecord,runId:string):StoryboardGenerationView {
  const frozen = record.frozenInput as StoryboardCanvasJournal & {mediaKind:string;configurationSnapshot:{modelConfigId:string}}
  const binding = frozen.canvasBinding, {commandId,target,state} = record.view
  if (!binding || !frozen.canvasPending || frozen.canvasRunFingerprint || !['preparing','submission_unknown'].includes(state))
   return sbFail('storyboard_owner_invalid','No missing Canvas receipt for this cell.')
  const run = this.verifyRun(runId,target,binding.workflowId,record)
  const scope = this.db.prepare("SELECT 1 FROM generation_execution_scopes WHERE id=? AND kind='canvas' AND workspace_item_id=? AND deleted_at IS NULL").get(binding.workflowId,binding.workspaceItemId)
  const configurationSnapshot = sbParse<GenerationRun['configurationSnapshot']>(run.configuration_snapshot_json)
  if (!scope || run.command_id !== commandId || run.submitted_by !== 'user' || run.retry_source_run_id ||
      run.expected_node_revision !== binding.workflowRevision || run.media_kind !== frozen.mediaKind ||
      configurationSnapshot.modelConfigId !== frozen.configurationSnapshot.modelConfigId || !run.graph_snapshot_json ||
      createHash('sha256').update(String(run.graph_snapshot_json)).digest('hex') !== binding.fingerprint)
   return sbFail('storyboard_snapshot_mismatch','The native run does not prove the original preflight.')
  const fingerprint = canvasRunFingerprint({ inputSnapshot: sbParse(run.input_snapshot_json), configurationSnapshot,
   graphSnapshot: sbParse(run.graph_snapshot_json) })
  this.db.prepare('UPDATE storyboard_generation_requests SET execution_scope_id=?, frozen_input_json=? WHERE command_id=?')
   .run(binding.workflowId,sbJson({...frozen,canvasRunFingerprint:fingerprint,resultPlacement:'history'}),commandId)
  return this.update({commandId,target,runId,state:'queued'})
 }
 private sourceAddress(row:Row):StoryboardCellAddress {
  return { bookId:String(row.book_id), rowId:String(row.row_id), columnId:String(row.column_id), cellId:String(row.cell_id) }
 }
 private checkCanvasSource(target:StoryboardCellAddress, record:StoryboardGenerationRecord) {
  const cell = this.address({target})
  const row = this.db.prepare('SELECT request_json FROM storyboard_generation_requests WHERE command_id=?').get(record.view.commandId)!
  const request = sbParse<StoryboardStoreCalls['prepareStoryboardGeneration']['input']['request']>(row.request_json)
  if (cell.valueRevision !== request.expectedValueRevision || cell.draftRevision !== request.expectedDraftRevision)
   return sbFail('storyboard_input_changed','The target changed before Canvas acceptance.')
  this.checkGuard(target.bookId,record.dependencyGuard)
 }
 /** Called after native Canvas scope verification, inside the generation INSERT transaction. */
 attachCanvasRun(run:GenerationRun):void {
  const recovery = run.submittedBy === 'recovery' && run.retryMode === 'same_snapshot' && run.retrySourceRunId
  const row = (recovery
   ? this.db.prepare('SELECT * FROM storyboard_generation_requests WHERE run_id=?').get(recovery)
   : this.db.prepare('SELECT * FROM storyboard_generation_requests WHERE command_id=?').get(run.commandId)) as Row | undefined
  if (!row) return
  const frozen = sbParse<StoryboardCanvasJournal & {mediaKind:string;configurationSnapshot:{modelConfigId:string};inputSnapshot:{prompt:string}}>(row.frozen_input_json)
  if (!frozen.canvasPending) return
  const binding = frozen.canvasBinding, target = this.sourceAddress(row)
  if (!binding || run.owner?.kind !== 'canvas' || run.owner.workspaceItemId !== binding.workspaceItemId ||
      run.workflowId !== binding.workflowId || run.nodeId !== binding.nodeId || run.expectedNodeRevision !== binding.workflowRevision ||
      run.mediaKind !== frozen.mediaKind || !run.graphSnapshot || run.configurationSnapshot.modelConfigId !== frozen.configurationSnapshot.modelConfigId ||
      !sameGenerationOwner(run.owner,{kind:'canvas',workspaceItemId:binding.workspaceItemId,workflowId:binding.workflowId,nodeId:binding.nodeId}))
   return sbFail('storyboard_owner_invalid','The accepted Canvas node does not match its cell intent.')
  const record = this.record(row,target)
  if (recovery) {
   if (run.mediaKind !== 'audio' || frozen.canvasRunFingerprint !== canvasRunFingerprint(run))
    return sbFail('storyboard_snapshot_mismatch','Recovery must preserve the exact accepted Canvas recipe.')
   this.attachRecovery(run,target,record)
   return
  }
  if (record.view.runId === run.id) return
  if (record.view.runId || record.view.state !== 'preparing' || run.submittedBy !== 'user' || run.retrySourceRunId)
   return sbFail('storyboard_command_conflict','This cell command is already closed.')
  this.checkCanvasSource(target,record)
  this.db.prepare('UPDATE storyboard_generation_requests SET execution_scope_id=?, frozen_input_json=? WHERE command_id=?')
   .run(run.workflowId, sbJson({...frozen,canvasRunFingerprint:canvasRunFingerprint(run)}), run.commandId)
  this.update({commandId:run.commandId,target,runId:run.id,state:'queued'})
 }
 /** Run INSERT and this verification are one atomic generation acceptance transaction. */
 attachAcceptedRun(run:GenerationRun):void {
  if(!run.owner || run.owner.kind!=='storyboard') return sbFail('generation_owner_invalid','An explicit storyboard owner is required.')
  const owner=generationOwnerForExecution(run.owner,run)
  if(owner.kind!=='storyboard') return sbFail('generation_owner_invalid','The generation does not belong to a storyboard.')
  const target:StoryboardCellAddress={bookId:owner.bookId,rowId:owner.rowId,columnId:owner.columnId,cellId:owner.cellId}
  if(run.submittedBy==='recovery' && run.retryMode==='same_snapshot' && run.retrySourceRunId) {
   this.attachRecovery(run,target)
   return
  }
  const record=this.getRecord({commandId:run.commandId,target})
  if(!record || record.executionScopeId!==run.workflowId || run.nodeId!==owner.cellId) return sbFail('generation_owner_invalid','The run does not belong to the prepared document partition.')
  this.address({target});this.checkGuard(owner.bookId,record.dependencyGuard)
  const request=sbParse<StoryboardStoreCalls['prepareStoryboardGeneration']['input']['request']>(this.db.prepare('SELECT request_json FROM storyboard_generation_requests WHERE command_id=?').get(run.commandId)!.request_json),c=this.cell(owner.cellId,owner.bookId)
  if(c.valueRevision!==request.expectedValueRevision||c.draftRevision!==request.expectedDraftRevision) return sbFail('storyboard_input_changed','The target changed before acceptance.')
  const frozen=record.frozenInput as {mediaKind?:unknown;inputSnapshot?:unknown;configurationSnapshot?:unknown}
  if((frozen as StoryboardCanvasJournal).canvasPending || frozen.mediaKind!==run.mediaKind || storyboardFingerprint(frozen.inputSnapshot)!==storyboardFingerprint(run.inputSnapshot)||storyboardFingerprint(frozen.configurationSnapshot)!==storyboardFingerprint(run.configurationSnapshot)) return sbFail('storyboard_snapshot_mismatch','The run differs from its prepared immutable recipe.')
  this.update({commandId:run.commandId,target,state:'queued',runId:run.id})
 }
 private attachRecovery(run:GenerationRun,target:StoryboardCellAddress,canvasSource?:StoryboardGenerationRecord):void {
   const sourceId=run.retrySourceRunId!
   const source=this.verifyRun(sourceId,target,run.workflowId,canvasSource)
   const parent=this.db.prepare('SELECT * FROM storyboard_generation_requests WHERE run_id=? AND cell_id=?').get(sourceId,target.cellId) as Row|undefined
   if(!parent || !['audio','text'].includes(run.mediaKind) || source.media_kind!==run.mediaKind || source.status!=='failed' || sbParse<{recoveryAvailable?:boolean}>(source.error_json??'{}').recoveryAvailable!==true || storyboardFingerprint(sbParse(source.input_snapshot_json))!==storyboardFingerprint(run.inputSnapshot) || storyboardFingerprint(sbParse(source.configuration_snapshot_json))!==storyboardFingerprint(run.configurationSnapshot)) return sbFail('storyboard_snapshot_mismatch','Result recovery must retain its exact accepted invocation.')
   if(run.nodeId!==(canvasSource ? source.node_id : target.cellId)) return sbFail('storyboard_owner_invalid','Recovery node ownership is invalid.')
   this.verifyRun(run.id,target,run.workflowId,canvasSource,true)
   const previous=this.getRecord({commandId:run.commandId,target})
   if(previous) { if(previous.view.runId!==run.id) return sbFail('storyboard_command_conflict','The recovery command already belongs to another run.');return }
   // Run state is authoritative even if its projection listener was interrupted.
   // Release only this verified failed source's active slot, never another cell attempt.
   this.update({commandId:String(parent.command_id),target,state:'failed',runId:sourceId})
   const active=this.db.prepare("SELECT command_id FROM storyboard_generation_requests WHERE cell_id=? AND state IN ('preparing','queued','running','submission_unknown','materialization_pending') AND NOT(state='submission_unknown' AND run_id IS NOT NULL AND COALESCE(json_extract(frozen_input_json,'$.mediaKind'),'')='text')").get(target.cellId)
   if(active) return sbFail('storyboard_generation_active','Another invocation already owns this cell. Recover after it finishes.')
   const request={...sbParse<StoryboardStoreCalls['prepareStoryboardGeneration']['input']['request']>(parent.request_json),commandId:run.commandId}
   const frozen={...sbParse<Record<string,unknown>>(parent.frozen_input_json),requestFingerprint:storyboardFingerprint(request)}
   const view:StoryboardGenerationView={projectionRevision:this.nextProjectionRevision(target.cellId),commandId:run.commandId,target,runId:run.id,state:'queued',versionIds:[]}
   const at=this.now()
   this.db.prepare('INSERT INTO storyboard_generation_requests(command_id,book_id,row_id,column_id,cell_id,execution_scope_id,fingerprint,request_json,dependency_guard_json,frozen_input_json,view_json,initial_empty,state,run_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(run.commandId,target.bookId,target.rowId,target.columnId,target.cellId,run.workflowId,storyboardFingerprint({recoverySource:sourceId,commandId:run.commandId}),sbJson(request),String(parent.dependency_guard_json),sbJson(frozen),sbJson(view),0,'queued',run.id,at,at)
   this.db.prepare("INSERT OR IGNORE INTO workbench_content_roots(owner_kind,owner_id,reference_id,content_id) SELECT 'storyboard_snapshot',?,reference_id,content_id FROM workbench_content_roots WHERE owner_kind='storyboard_snapshot' AND owner_id=?").run(run.commandId,String(parent.command_id))
 }
 private verifyRun(runId:string,target:StoryboardCellAddress,scope:string,record?:StoryboardGenerationRecord,recovery=false):Row {
  const r=this.db.prepare('SELECT * FROM generation_runs WHERE id=?').get(runId) as Row|undefined
  const binding = (record?.frozenInput as StoryboardCanvasJournal | undefined)?.canvasBinding
  if (binding) {
   if (!r || !r.owner_json || scope !== binding.workflowId || r.workflow_id !== scope || r.node_id !== binding.nodeId ||
       (recovery ? !record?.view.runId || r.retry_source_run_id !== record.view.runId : r.command_id !== record?.view.commandId) ||
       !sameGenerationOwner(sbParse(r.owner_json),{kind:'canvas',workspaceItemId:binding.workspaceItemId,workflowId:scope,nodeId:binding.nodeId}))
    return sbFail('storyboard_owner_invalid','The run belongs to another Canvas node.')
   return r
  }
  if(!r || !r.owner_json || r.workflow_id!==scope || r.node_id!==target.cellId || !sameGenerationOwner(sbParse(r.owner_json),{kind:'storyboard',...target})) return sbFail('storyboard_owner_invalid','The run belongs to another source.')
  return r
 }
 candidates(input:StoryboardStoreCalls['recordStoryboardCandidates']['input']):StoryboardStoreCalls['recordStoryboardCandidates']['result'] {
  storyboardRecord(input,['commandId','target','runId','versions','allowAutoAdopt','materializationPending']);storyboardBoolean(input.allowAutoAdopt)
  const materializationPending=input.materializationPending===undefined?false:storyboardBoolean(input.materializationPending)
  const record=this.getRecord({commandId:input.commandId,target:input.target});if(!record) return sbFail('storyboard_generation_missing','The generation is unavailable.')
  const run=this.verifyRun(storyboardIdentity(input.runId),input.target,record.executionScopeId,record)
  if(record.view.runId!==input.runId) return sbFail('storyboard_owner_invalid','The candidates do not belong to this accepted command.')
  if(!Array.isArray(input.versions)||input.versions.length>100) return sbFail('storyboard_input_invalid','Too many candidates.')
  const ids:string[]=[]
  const binding=(record.frozenInput as StoryboardCanvasJournal).canvasBinding
  for(const candidate of input.versions) {
   if(binding && (!candidate.mediaSource || (candidate.frozenInputId!==undefined && candidate.frozenInputId!==input.commandId)))
    return sbFail('storyboard_owner_invalid','A Canvas candidate must belong to this frozen cell recipe.')
   if(candidate.cellId!==input.target.cellId||candidate.origin!=='generation'||candidate.sourceRunId!==input.runId||!candidate.sourceArtifactId||candidate.value) return sbFail('storyboard_owner_invalid','A candidate must identify its exact source artifact.')
   const artifact=this.db.prepare('SELECT * FROM artifacts WHERE id=? AND run_id=? AND node_id=?').get(candidate.sourceArtifactId,input.runId,run.node_id!) as Row|undefined
   if(!artifact||artifact.availability!=='available') return sbFail('storyboard_original_missing','The candidate artifact is not saved.')
   if(candidate.text!==undefined) { if(artifact.media_kind!=='text'||(artifact.locator_kind==='inline_text'?artifact.locator_value!==candidate.text:String(artifact.content_identity)!=='sha256:'+createHash('sha256').update(candidate.text,'utf8').digest('hex'))) return sbFail('storyboard_original_mismatch','The candidate text differs from its saved artifact.') }
   else if(candidate.mediaSource) {
    const content=this.db.prepare('SELECT content_hash,content_kind FROM workbench_managed_content WHERE id=?').get(candidate.mediaSource.contentId)
    if(!content||artifact.media_kind!==content.content_kind||candidate.mediaSource.mediaKind!==artifact.media_kind|| ![String(content.content_hash),'sha256:'+content.content_hash].includes(String(artifact.content_identity))) return sbFail('storyboard_original_mismatch','The candidate original does not match its saved artifact.')
   } else return sbFail('storyboard_original_missing','The candidate has no saved content.')
   const old=this.db.prepare('SELECT id,version_json FROM storyboard_cell_versions WHERE cell_id=? AND source_run_id=? AND source_artifact_id=?').get(candidate.cellId,input.runId,candidate.sourceArtifactId)
   if(old) { const saved=sbParse<StoryboardCellVersion>(old.version_json);if(saved.text!==candidate.text||saved.mediaSource?.contentId!==candidate.mediaSource?.contentId) return sbFail('storyboard_command_conflict','The saved candidate identity cannot change.'); ids.push(String(old.id)) }
   else ids.push(this.putVersion(binding ? {...candidate,frozenInputId:input.commandId} : candidate).versionId)
  }
  if(binding && ids.length) {
   this.db.prepare('INSERT OR IGNORE INTO storyboard_output_links(book_id,row_id,workflow_id,node_id,run_id) VALUES(?,?,?,?,?)')
    .run(input.target.bookId,input.target.rowId,binding.workflowId,binding.nodeId,input.runId)
  }
  let receipt:StoryboardCommandReceipt|undefined,adoptionBlocked=record.view.adoptionBlocked===true
  const row=this.db.prepare('SELECT * FROM storyboard_generation_requests WHERE command_id=?').get(input.commandId) as Row
  const request=sbParse<StoryboardStoreCalls['prepareStoryboardGeneration']['input']['request']>(row.request_json)
  // Recovery may use only the original text recipe's explicit cell placement.
  // Its copied request and dependency guard below still decide whether that cell is unchanged.
  const recovered=run.submitted_by==='recovery'||run.retry_source_run_id!=null
  const placementAllowed=!recovered||(run.media_kind==='text'&&run.submitted_by==='recovery'&&run.retry_mode==='same_snapshot'&&(record.frozenInput as {resultPlacement?:unknown}).resultPlacement==='cell')
  if(input.allowAutoAdopt && placementAllowed && !materializationPending && run.status==='succeeded' && ids.length>0 && !(record.frozenInput as {historySource?:unknown}).historySource && record.view.versionIds.length===0) {
   let adoptable=false
   try {
    const current=this.address({target:input.target})
    // Accepted inputs already froze structural order. Placement only follows the
    // same live target, its edited body/draft and the actual source values.
    const {structureRevision:_structure,rows:_rows,...placementGuard}=record.dependencyGuard
    this.checkGuard(input.target.bookId,placementGuard)
    const previousRowId=(record.frozenInput as {previousRowId?:string|null}).previousRowId
    if(previousRowId!==undefined) {
     // Display sorting does not affect the previous shot. A manual move, deletion
     // or insertion can change it without touching either row's cell revisions.
     const previous=this.db.prepare(`SELECT p.id FROM storyboard_rows p JOIN storyboard_rows r ON p.book_id=r.book_id
       WHERE r.id=? AND r.book_id=? AND p.deleted_at IS NULL AND (p.order_key,p.id)<(r.order_key,r.id)
       ORDER BY p.order_key DESC,p.id DESC LIMIT 1`).get(input.target.rowId,input.target.bookId)
     if((previous?.id??null)!==previousRowId) sbFail('storyboard_input_changed','前一镜发生变化，生成结果已保存到历史。')
    }
    const semantics=(record.frozenInput as {adoptionColumnSemantics?:readonly {columnId:string;fingerprint:string}[]}).adoptionColumnSemantics
    const sequence=Number(run.submission_sequence)
    const newer=!Number.isSafeInteger(sequence)||this.db.prepare('SELECT id FROM generation_runs WHERE workflow_id=? AND node_id=? AND submission_sequence>? LIMIT 1').get(record.executionScopeId,run.node_id!,sequence) ||
      this.db.prepare('SELECT 1 FROM storyboard_generation_requests WHERE cell_id=? AND run_id IS NOT NULL AND rowid>(SELECT rowid FROM storyboard_generation_requests WHERE command_id=?) LIMIT 1').get(input.target.cellId,input.commandId)
    adoptable=!newer&&current.valueRevision===request.expectedValueRevision&&current.draftRevision===request.expectedDraftRevision&&(!semantics||semantics.every(expected=>{
     const column=this.raw('storyboard_columns',expected.columnId)
     return column.book_id===input.target.bookId&&!column.deleted_at&&storyboardFingerprint({kind:column.kind,binding:sbParse(column.binding_json),options:sbParse(column.options_json)})===expected.fingerprint
    }))
   } catch { adoptable=false }
   adoptionBlocked=!adoptable
   if(adoptable) {
    const current=this.cell(input.target.cellId,input.target.bookId),v=this.version(ids[0]!,current.cellId)!,patches:Patch[]=[]
    let value=current.value
    for(const id of ids) value=this.adoptedValue({...current,value},this.version(id,current.cellId)!)
    this.setValue(current.bookId,current.cellId,value,patches,'generation',false,v)
    receipt=this.finish('auto-adopt:'+input.commandId,current.bookId,{kind:'auto_adopt',commandId:input.commandId,versionIds:ids},patches,false,true)
   }
  }
  const terminal=['succeeded','cancelled','failed','interrupted'].includes(String(run.status))
  const state:StoryboardGenerationView['state']=materializationPending&&terminal?'materialization_pending':run.status==='succeeded'?'succeeded':run.status==='cancelled'?'cancelled':run.status==='failed'||run.status==='interrupted'?'failed':record.view.state
  // Candidate identities and local-save status commit together, never success with only the saved subset.
  const {errorCode,...previousView}=record.view
  const savedError=materializationPending&&terminal?'storyboard_result_save_pending':terminal&&errorCode==='storyboard_result_save_pending'?undefined:errorCode
  const next:StoryboardGenerationView={...previousView,state,versionIds:[...new Set([...record.view.versionIds,...ids])],...(savedError?{errorCode:savedError}:{}),...(adoptionBlocked?{adoptionBlocked:true}:{})}
  if(storyboardFingerprint(next)===storyboardFingerprint(record.view)) return {view:record.view,...(receipt?{receipt}:{})}
  const view:StoryboardGenerationView={...next,projectionRevision:this.nextProjectionRevision(input.target.cellId)}
  this.db.prepare('UPDATE storyboard_generation_requests SET state=?,view_json=?,updated_at=? WHERE command_id=?').run(state,sbJson(view),this.now(),input.commandId)
  return {view:this.projectView(view),...(receipt?{receipt}:{})}
 }
 attachMedia(input:StoryboardStoreCalls['attachStoryboardMedia']['input']):StoryboardCommandReceipt {
  storyboardRecord(input,['commandId','target','expectedValueRevision','version','role','slotId','requestFingerprint'])
  const target=parseStoryboardAddress(input.target),commandId=storyboardIdentity(input.commandId),expected=storyboardInteger(input.expectedValueRevision)
  const request=input.requestFingerprint ? {kind:'attach_media',target,commandId,requestFingerprint:storyboardIdentity(input.requestFingerprint)} : {kind:'attach_media',...input,target,commandId},previous=this.commandReplay(commandId,request);if(previous) return previous
  const c=this.address({target});if(c.valueRevision!==expected) return sbFail('storyboard_revision_conflict','The target changed before attaching this original.')
  if(input.version.cellId!==c.cellId || !input.version.mediaSource || input.version.value || input.version.text!==undefined || input.version.origin!=='import') return sbFail('storyboard_owner_invalid','The imported version must belong to the target cell.')
  const version=this.putVersion(input.version),patches:Patch[]=[]
  this.setValue(c.bookId,c.cellId,this.adoptedValue(c,version,input.slotId,input.role),patches,'import')
  return this.finish(commandId,c.bookId,request,patches,false,true,undefined,{...input,target,commandId,expectedValueRevision:expected,version})
 }
 attachMediaBatch(input:StoryboardStoreCalls['attachStoryboardMediaBatch']['input']):StoryboardCommandReceipt {
  storyboardRecord(input,['commandId','target','expectedValueRevision','versions','role','requestFingerprint'])
  const target=parseStoryboardAddress(input.target),commandId=storyboardIdentity(input.commandId),expected=storyboardInteger(input.expectedValueRevision)
  const request={kind:'attach_media_batch',target,commandId,requestFingerprint:storyboardIdentity(input.requestFingerprint)},previous=this.commandReplay(commandId,request);if(previous)return previous
  const c=this.address({target});if(c.valueRevision!==expected)return sbFail('storyboard_revision_conflict','The target changed before attaching these originals.')
  const versions=storyboardArray(input.versions,v=>{storyboardRecord(v,['versionId','cellId','origin','value','text','mediaSource','createdAt','sourceRunId','sourceArtifactId','frozenInputId','foreignHistory']);return v as StoryboardCellVersion},100);if(!versions.length)return sbFail('storyboard_input_invalid','Select at least one original.')
  let value=c.value
  for(const candidate of versions) {
   if(candidate.cellId!==c.cellId||!candidate.mediaSource||candidate.value||candidate.text!==undefined||candidate.origin!=='import')return sbFail('storyboard_owner_invalid','Every imported version must belong to the target cell.')
   const version=this.putVersion(candidate)
   value=this.adoptedValue({...c,value},version,undefined,input.role)
  }
  const patches:Patch[]=[];this.setValue(c.bookId,c.cellId,value,patches,'import')
  return this.finish(commandId,c.bookId,request,patches,false,true)
 }
 attachDraftReference(input:StoryboardStoreCalls['attachStoryboardDraftReference']['input']):StoryboardCommandReceipt {
  storyboardRecord(input,['commandId','target','expectedDraftRevision','reference','requestFingerprint'])
  const target=parseStoryboardAddress(input.target),commandId=storyboardIdentity(input.commandId),expected=storyboardInteger(input.expectedDraftRevision),reference=parseStoryboardDraftReference(input.reference)
  const request={kind:'attach_draft_reference',target,commandId,requestFingerprint:storyboardIdentity(input.requestFingerprint)},previous=this.commandReplay(commandId,request);if(previous)return previous
  const c=this.address({target});if(c.draftRevision!==expected)return sbFail('storyboard_revision_conflict','The draft changed before attaching this original.')
  const source=reference.source
  if(source.kind!=='managed'&&source.kind!=='library'&&source.kind!=='document')return sbFail('storyboard_owner_invalid','An imported draft reference requires a managed original.')
  const content=this.db.prepare('SELECT content_kind FROM workbench_managed_content WHERE id=?').get(source.contentId)
  if(source.kind==='document') {
   if(!['text','motion'].includes(String(this.raw('storyboard_columns',c.columnId).kind)))return sbFail('storyboard_reference_unsupported','Document references are supported only by text and motion drafts.')
   const extracted=this.db.prepare('SELECT content_kind FROM workbench_managed_content WHERE id=?').get(source.textContentId)
   if(!['file','text'].includes(String(content?.content_kind))||extracted?.content_kind!=='text')return sbFail('storyboard_original_missing','The document original or extracted text is unavailable or has a different content kind.')
  } else if(content?.content_kind!==source.mediaKind)return sbFail('storyboard_original_missing','The reference original is unavailable or has a different media kind.')
  const references=c.draft.references??[];if(references.length>=100)return sbFail('storyboard_input_invalid','The draft reference limit has been reached.')
  if(references.some(r=>r.referenceId===reference.referenceId))return sbFail('storyboard_input_invalid','Draft reference identities must be unique.')
  this.db.prepare("INSERT OR IGNORE INTO workbench_content_roots(owner_kind,owner_id,reference_id,content_id) VALUES('storyboard',?,?,?)").run(c.cellId,'draft:'+reference.referenceId,source.contentId)
  if(source.kind==='document')this.db.prepare("INSERT OR IGNORE INTO workbench_content_roots(owner_kind,owner_id,reference_id,content_id) VALUES('storyboard',?,?,?)").run(c.cellId,'draft:'+reference.referenceId+':text',source.textContentId)
  const patches:Patch[]=[];this.patch('storyboard_cells',c.cellId,{draft_json:sbJson({...c.draft,references:[...references,{...reference,order:references.reduce((max,r)=>Math.max(max,r.order),-1)+1}]}),draft_revision:c.draftRevision+1,revision:c.revision+1},patches)
  return this.finish(commandId,c.bookId,request,patches,false,false)
 }
 retain(kind:'storyboard'|'storyboard_snapshot',owner:string,id:string):void {
  if(!this.db.prepare('SELECT id FROM workbench_managed_content WHERE id=?').get(storyboardIdentity(id))) return sbFail('storyboard_original_missing','A required original is unavailable.')
  this.db.prepare('INSERT OR IGNORE INTO workbench_content_roots(owner_kind,owner_id,reference_id,content_id) VALUES(?,?,?,?)').run(kind,owner,id,id)
 }
 putSnapshot(request:StoryboardStoreCalls['putStoryboardShotSnapshot']['input']):StoryboardShotSnapshotRecord {
  storyboardRecord(request,['snapshotId','bookId','rowId','acceptedRevisions','compilerVersion','semanticHash','snapshot','contentIds','sourceSnapshotId'])
  const {sourceSnapshotId,...input}=request
  if(sourceSnapshotId!==undefined) {
   storyboardIdentity(input.snapshotId);storyboardText(input.compilerVersion,128)
   if(!/^[a-f0-9]{64}$/u.test(input.semanticHash)) return sbFail('storyboard_input_invalid','A semantic checksum is required.')
   const source=this.getSnapshot(storyboardIdentity(sourceSnapshotId))
   if(!source) return sbFail('storyboard_snapshot_mismatch','The retained source snapshot is unavailable.')
   validateStoryboardDerivedSnapshot(source,input)
   const previous=this.getSnapshot(input.snapshotId)
   if(previous) { if(storyboardFingerprint(previous)!==storyboardFingerprint(input)) return sbFail('storyboard_command_conflict','An immutable snapshot cannot be replaced.');return previous }
   for(const id of storyboardArray(input.contentIds,storyboardIdentity,200)) this.retain('storyboard_snapshot',input.snapshotId,id)
   this.db.prepare('INSERT INTO storyboard_shot_snapshots(id,book_id,row_id,semantic_hash,compiler_version,snapshot_json,created_at) VALUES(?,?,?,?,?,?,?)').run(input.snapshotId,input.bookId,input.rowId,input.semanticHash,input.compilerVersion,sbJson(input),this.now())
   return input
  }
  storyboardIdentity(input.snapshotId);this.book(input.bookId);const row=this.raw('storyboard_rows',input.rowId)
  if(row.book_id!==input.bookId||row.deleted_at) return sbFail('storyboard_owner_invalid','The snapshot row is unavailable.')
  storyboardText(input.compilerVersion,128);if(!/^[a-f0-9]{64}$/u.test(input.semanticHash)) return sbFail('storyboard_input_invalid','A semantic checksum is required.')
  const serialized=sbJson(input),previous=this.getSnapshot(input.snapshotId)
  if(previous) { if(storyboardFingerprint(previous)!==storyboardFingerprint(input)) return sbFail('storyboard_command_conflict','An immutable snapshot cannot be replaced.');return previous }
  if(!input.acceptedRevisions || typeof input.acceptedRevisions!=='object' || Array.isArray(input.acceptedRevisions)) return sbFail('storyboard_input_invalid','A snapshot revision vector is required.')
  const revisionCells=Object.entries(input.acceptedRevisions).filter(([key])=>key!=='structure'&&key!=='defaults').map(([cellId,value])=>({cellId:storyboardIdentity(cellId),expectedValueRevision:storyboardInteger(value)}))
  this.checkGuard(input.bookId,{structureRevision:storyboardInteger(input.acceptedRevisions.structure),defaultsRevision:storyboardInteger(input.acceptedRevisions.defaults),cells:revisionCells})
  for(const id of storyboardArray(input.contentIds,storyboardIdentity,200)) this.retain('storyboard_snapshot',input.snapshotId,id)
  this.db.prepare('INSERT INTO storyboard_shot_snapshots(id,book_id,row_id,semantic_hash,compiler_version,snapshot_json,created_at) VALUES(?,?,?,?,?,?,?)').run(input.snapshotId,input.bookId,input.rowId,input.semanticHash,input.compilerVersion,serialized,this.now());return input
 }
 getSnapshot(id:string):StoryboardShotSnapshotRecord|undefined { const r=this.db.prepare('SELECT snapshot_json FROM storyboard_shot_snapshots WHERE id=?').get(storyboardIdentity(id));return r?sbParse(r.snapshot_json):undefined }
}
