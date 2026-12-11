import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { GenerationArtifact, GenerationExecutor, GenerationRun } from '@hoodmagic/generation-core'
import { expect, it, vi } from 'vitest'
import type { StoryboardCellAddress, StoryboardColumn } from '../../../shared/workbench/storyboardContracts'
import { storyboardColumnDefinition } from '../../../shared/workbench/storyboardColumnCategories'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { StoryboardCellInvocationFactory, type StoryboardInvocationDependencies } from './StoryboardCellInvocationFactory'
import { StoryboardCellGenerationService } from './StoryboardCellGenerationService'
import { StoryboardGenerationOwnerGuard } from './StoryboardGenerationOwnerGuard'
import { nativeStoryboardGenerationSchema, nativeStoryboardDocumentSchema, schemaForNativeResult } from '../../creative/tools/NativeToolResultSchemas'
import { validateNativeDomainSchema } from '../../creative/tools/CreativeDomainToolContract'

vi.mock('../../features/generation/GenerationCatalogCapabilityResolver',()=>({resolveGenerationCatalogCapabilityForIdentity:()=>({acceptedInputMediaKinds:[]})}))

it('uses exact stable owners for every text category, repeated/custom columns, parallel placement and cold restart', async () => {
  const root=resolve('../../tmp/main-tests');await mkdir(root,{recursive:true})
  const directory=await mkdtemp(join(root,'storyboard-text-placement-'))
  let store=new SqliteGenerationRepository(join(directory,'generation.sqlite'))
  let host:GenerationRuntimeHost|undefined,service:StoryboardCellGenerationService|undefined
  const submissions:GenerationRun[]=[]
  let release!:()=>void
  const pending=new Promise<void>(resolve=>{release=resolve})
  const result=(run:GenerationRun):GenerationArtifact=>{
    const text='Result for '+run.inputSnapshot.prompt
    return {id:'artifact-'+run.id,runId:run.id,workflowId:run.workflowId,nodeId:run.nodeId,mediaKind:'text',role:'text',outputIndex:0,isPrimary:true,availability:'available',origin:'provider_generation',locator:{kind:'inline_text',text},contentIdentity:'sha256:'+createHash('sha256').update(text).digest('hex'),metadata:{},createdAt:new Date().toISOString()}
  }
  const executor:GenerationExecutor<null>={
    mediaKind:'text',capabilities:{mediaKind:'text',asynchronous:false,supportsCancellation:true,supportsReconciliation:false,supportsMultipleOutputs:false,supportsIdempotencyKey:false,maxOutputs:1,acceptedInputMedia:[]},
    prepare:async()=>null,submit:async(_input,context)=>{submissions.push(context.run);await pending;return {disposition:'completed',artifacts:[result(context.run)]}},
    reconcile:async()=>({status:'unknown'}),cancel:async()=>({disposition:'cancelled'}),materialize:async run=>[result(run)],
  }
  const catalog={version:5,mediaModelConfigs:[{id:'sol-config',mediaKind:'text',providerConnectionId:'connection',upstreamModel:'gpt-6.1-sol'}],providerConnections:[{id:'connection',providerProfileId:'profile'}],providerProfiles:[{id:'profile',providerDefinitionId:'openai-compatible',name:'Fixture',enabled:true}]}
  const open=()=>{
    host=new GenerationRuntimeHost({dataDirectory:directory,store,getWorkflow:async()=>{throw Error('Storyboard must not fabricate Canvas ownership')}})
    host.registerStoryboardOwnerGuard(new StoryboardGenerationOwnerGuard(store));host.registerExecutor(executor)
    const factory=new StoryboardCellInvocationFactory({store,library:{initialize:async()=>{}},catalog:async()=>catalog,text:{prepareStandalone:async(input:{prompt:string;modelConfigId:string})=>({inputSnapshot:{prompt:input.prompt},configurationSnapshot:{modelConfigId:input.modelConfigId,upstreamModel:'gpt-6.1-sol'}})}} as unknown as StoryboardInvocationDependencies)
    service=new StoryboardCellGenerationService({store,host,prepare:target=>factory.prepare(target),changed:()=>{},adopted:()=>{},materialize:async(run,artifact)=>({versionId:'version-'+run.id,cellId:run.nodeId,origin:'generation',text:artifact.locator.kind==='inline_text'?artifact.locator.text:'',createdAt:artifact.createdAt,sourceRunId:run.id,sourceArtifactId:artifact.id})})
  }
  try{
    let document=await store.workbench({type:'createStoryboardBook',input:{commandId:'create',title:'Independent text cells'}})
    for(const [index,column]of [storyboardColumnDefinition('visual'),{title:'Custom notes',kind:'text',binding:{kind:'record_only'},options:[]}].entries()){
      await store.workbench({type:'applyStoryboardCommand',input:{commandId:'column-'+index,clientId:'test',bookId:document.book.bookId,guard:{structureRevision:document.book.structureRevision},operation:{kind:'insertColumn',column:column as StoryboardColumn}}})
      document=await store.workbench({type:'getStoryboardBook',input:{bookId:document.book.bookId}})
    }
    const columns=document.columns.filter(column=>column.kind==='text'||column.kind==='motion')
    expect(columns.length).toBeGreaterThanOrEqual(5)
    const targets:StoryboardCellAddress[]=columns.map(column=>{const cell=document.cells.find(cell=>cell.columnId===column.columnId)!;return {bookId:cell.bookId,rowId:cell.rowId,columnId:cell.columnId,cellId:cell.cellId}})
    for(const target of targets)await store.workbench({type:'applyStoryboardCommand',input:{commandId:'draft-'+target.cellId,clientId:'test',bookId:target.bookId,guard:{cells:[{cellId:target.cellId,expectedDraftRevision:0}]},operation:{kind:'saveCellDraft',cellId:target.cellId,draft:{modelConfigId:'sol-config',prompt:'Latest '+target.cellId,parameters:{},contextSelections:[],mediaSelections:[]}}}})
    open()
    const requests=await Promise.all(targets.map(async target=>{const preview=await service!.preview(target);return {commandId:'generate-'+target.cellId,target,expectedValueRevision:0,expectedDraftRevision:1,expectedContextToken:preview.contextToken}}))
    const views=await Promise.all(requests.map(request=>service!.start(request)))
    for(const view of views)validateNativeDomainSchema(nativeStoryboardGenerationSchema,view)
    validateNativeDomainSchema(nativeStoryboardDocumentSchema,document)
    expect(new Set(views.map(view=>view.runId)).size).toBe(targets.length)
    const edited=targets[1]!,changedColumn=targets.at(-1)!
    await store.workbench({type:'applyStoryboardCommand',input:{commandId:'later-body',clientId:'test',bookId:edited.bookId,guard:{cells:[{cellId:edited.cellId,expectedValueRevision:0}]},operation:{kind:'setCellValue',cellId:edited.cellId,value:columns[1]!.kind==='motion'?{kind:'motion',text:'Later manual body',slots:[]}:{kind:'text',text:'Later manual body'}}}})
    document=await store.workbench({type:'getStoryboardBook',input:{bookId:edited.bookId}})
    const custom=columns.at(-1)!
    await store.workbench({type:'applyStoryboardCommand',input:{commandId:'change-semantics',clientId:'test',bookId:edited.bookId,guard:{structureRevision:document.book.structureRevision},operation:{kind:'updateColumn',columnId:custom.columnId,column:{title:custom.title,kind:'text',binding:{kind:'prompt',role:'additional',semanticOrder:99},options:[]},preserveIncompatible:false}}})
    document=await store.workbench({type:'getStoryboardBook',input:{bookId:edited.bookId}})
    await store.workbench({type:'applyStoryboardCommand',input:{commandId:'new-unrelated-row',clientId:'test',bookId:edited.bookId,guard:{structureRevision:document.book.structureRevision},operation:{kind:'insertRows',count:1}}})
    document=await store.workbench({type:'getStoryboardBook',input:{bookId:edited.bookId}})
    await store.workbench({type:'applyStoryboardCommand',input:{commandId:'move-rows',clientId:'test',bookId:edited.bookId,guard:{structureRevision:document.book.structureRevision},operation:{kind:'moveRows',rowIds:document.rows.map(row=>row.rowId).reverse()}}})
    release();await host!.waitForIdle()
    for(const request of requests){
      const view=await service!.get({commandId:request.commandId,target:request.target})
      validateNativeDomainSchema(nativeStoryboardGenerationSchema,view)
      validateNativeDomainSchema(schemaForNativeResult('storyboard_cell_versions')!,await store.workbench({type:'listStoryboardCellVersions',input:request.target}))
      expect(view).toMatchObject({state:'succeeded',target:request.target})
      expect(view!.versionIds).toHaveLength(1)
      const saved=await store.workbench({type:'getStoryboardCell',input:{target:request.target}})
      if(request.target.cellId===edited.cellId){expect(saved.value).toMatchObject({text:'Later manual body'});expect(view?.adoptionBlocked).toBe(true)}
      else if(request.target.cellId===changedColumn.cellId){expect(saved.value.kind).toBe('empty');expect(view?.adoptionBlocked).toBe(true)}
      else expect(saved.value).toMatchObject({text:'Result for Latest '+request.target.cellId})
      const versions=await store.workbench({type:'listStoryboardCellVersions',input:request.target})
      expect(versions.filter(version=>version.origin==='generation'&&version.sourceArtifactId)).toMatchObject([{cellId:request.target.cellId,text:'Result for Latest '+request.target.cellId}])
    }
    expect(submissions).toHaveLength(targets.length)
    expect(submissions.every(run=>run.configurationSnapshot.upstreamModel==='gpt-6.1-sol')).toBe(true)
    const before=await store.workbench({type:'getStoryboardBook',input:{bookId:edited.bookId}})
    await service!.dispose();service=undefined;await host!.dispose();host=undefined;await store.close()
    store=new SqliteGenerationRepository(join(directory,'generation.sqlite'));open();await host!.recoverOnStartup();await service!.initialize()
    expect(await store.workbench({type:'getStoryboardBook',input:{bookId:edited.bookId}})).toEqual(before)
    for(const request of requests){const view=await service!.get({commandId:request.commandId,target:request.target});expect(view!.versionIds).toHaveLength(1)}
    expect(submissions).toHaveLength(targets.length)
  }finally{release();await service?.dispose();await host?.dispose();await store.close();await rm(directory,{recursive:true,force:true})}
},30000)
