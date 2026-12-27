import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import ExcelJS from 'exceljs'
import { ZipFile } from 'yazl'
import { expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { WorkbenchLibraryService, type WorkbenchLibraryDependencies } from '../library/WorkbenchLibraryService'
import { StoryboardMediaService } from './StoryboardMediaService'
import { StoryboardCellInvocationFactory, type StoryboardInvocationDependencies } from './StoryboardCellInvocationFactory'
import { ManagedTextDocumentInputStore } from '../../features/generation/text/ManagedTextDocumentInputStore'
import type { WorkflowTextGenerationAttachment } from '@hoodmagic/video-core'
import { schemaForNativeResult } from '../../creative/tools/NativeToolResultSchemas'
import { validateNativeDomainSchema } from '../../creative/tools/CreativeDomainToolContract'

vi.mock('../../features/generation/GenerationCatalogCapabilityResolver', () => ({
  resolveGenerationCatalogCapabilityForIdentity: () => ({ acceptedInputMediaKinds: ['image', 'video', 'audio'] }),
}))

it('imports document references through Main, persists originals and full text, reopens and freezes the exact generation context', async () => {
  const root=resolve('../../tmp/main-tests');await mkdir(root,{recursive:true})
  const directory=await mkdtemp(join(root,'storyboard-document-inputs-'))
  const markdown='# 完整中文资料\n\n'+ '保留原文与段落\n'.repeat(150)
  const zip=new ZipFile(),chunks:Buffer[]=[]
  zip.addBuffer(Buffer.from('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),'[Content_Types].xml')
  zip.addBuffer(Buffer.from('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Word 的分镜参考</w:t></w:r></w:p></w:body></w:document>'),'word/document.xml')
  const docx=await new Promise<Buffer>((done,reject)=>{zip.outputStream.on('data',chunk=>chunks.push(chunk));zip.outputStream.on('end',()=>done(Buffer.concat(chunks)));zip.outputStream.on('error',reject);zip.end()})
  const pdf=await PDFDocument.create(),font=await pdf.embedFont(StandardFonts.Helvetica);pdf.addPage().drawText('PDF reference remains readable',{font})
  const workbook=new ExcelJS.Workbook();workbook.addWorksheet('镜头参考').addRows([['镜头','描述'],['01','Excel 中的完整描述']])
  const visualPdf=await PDFDocument.create();visualPdf.addPage().drawRectangle({x:50,y:100,width:80,height:60})
  const files=[{name:'参考.md',bytes:markdown,expected:markdown.trim()},{name:'参考.docx',bytes:docx,expected:'Word 的分镜参考'},{name:'参考.pdf',bytes:await pdf.save(),expected:'PDF reference remains readable'},{name:'参考.xlsx',bytes:Buffer.from(await workbook.xlsx.writeBuffer()),expected:'Excel 中的完整描述'},{name:'扫描.pdf',bytes:await visualPdf.save(),expected:''}]
  for(const file of files)await writeFile(join(directory,file.name),file.bytes)
  const invalid=join(directory,'损坏.docx');await writeFile(invalid,'not a Word file')
  let store=new SqliteGenerationRepository(join(directory,'generation.sqlite'))
  const forbidden=vi.fn(async()=>{throw Error('No supplier, cloud or native confirmation is authorized')})
  const selected:string[]=[]
  const dialog=vi.fn(async()=>({canceled:false,filePaths:[selected.shift()!]}))
  const makeLibrary=()=>new WorkbenchLibraryService({dataDirectory:directory,store,readData:async()=>createDefaultVideoToolData(),listCloudConnections:async()=>[],listControlledArtifacts:async()=>[],getTextItem:async()=>undefined,
    dialog:{showOpenDialog:dialog,showSaveDialog:forbidden,showMessageBox:forbidden}as unknown as WorkbenchLibraryDependencies['dialog'],cloud:{headObject:forbidden,uploadFile:forbidden},fetchImpl:forbidden})
  let library=makeLibrary()
  try{
    const document=await store.workbench({type:'createStoryboardBook',input:{commandId:'document-book',title:'Document reference integration'}})
    const cell=document.cells.find(cell=>document.columns.some(column=>column.columnId===cell.columnId && column.binding.kind==='prompt' && column.binding.role==='subject_prompt'))!
    const target={bookId:cell.bookId,rowId:cell.rowId,columnId:cell.columnId,cellId:cell.cellId}
    await store.workbench({type:'applyStoryboardCommand',input:{commandId:'document-body',bookId:cell.bookId,clientId:'test',guard:{cells:[{cellId:cell.cellId,expectedValueRevision:0}]},operation:{kind:'setCellValue',cellId:cell.cellId,value:{kind:'text',text:'已采用正文不能被参考上传覆盖'}}}})
    const before=await store.workbench({type:'getStoryboardCell',input:{target}})
    let media=new StoryboardMediaService(store,library,()=>{})
    for(const [index,file]of files.entries()){
      const saved=await store.workbench({type:'getStoryboardCell',input:{target}})
      const request={commandId:'document-import-'+index,target,expectedDraftRevision:saved.draftRevision,mediaKind:'file' as const}
      selected.push(join(directory,file.name));const receipt=await media.importDraftReference(request)
      expect(await media.importDraftReference(request)).toEqual(receipt)
      expect(dialog).toHaveBeenCalledTimes(index+1)
    }
    const saved=await store.workbench({type:'getStoryboardCell',input:{target}})
    expect(saved.value).toEqual(before.value);expect(saved.valueRevision).toBe(before.valueRevision)
    const references=saved.draft.references!
    expect(references).toHaveLength(files.length)
    for(const [index,reference]of references.entries()){
      expect(reference.source.kind).toBe('document')
      if(reference.source.kind!=='document')throw Error('Missing document reference')
      const result=await media.documentReferenceText({target,referenceId:reference.referenceId})
      validateNativeDomainSchema(schemaForNativeResult('storyboard_draft_document')!,result)
      expect(result.text).toContain(files[index]!.expected)
      expect((await library.managed.resolve(reference.source.contentId)).content.originalName).toBe(files[index]!.name)
    }
    await expect(media.documentReferenceText({target,referenceId:'forged-reference'})).rejects.toMatchObject({code:'storyboard_reference_missing'})
    selected.push(invalid)
    await expect(media.importDraftReference({commandId:'invalid-document',target,expectedDraftRevision:saved.draftRevision,mediaKind:'file'})).rejects.toMatchObject({code:'storyboard_document_invalid'})
    expect((await store.workbench({type:'getStoryboardCell',input:{target}})).draft).toEqual(saved.draft)
    const image=document.cells.find(cell=>document.columns.find(column=>column.columnId===cell.columnId)?.kind==='image')!
    await expect(media.importDraftReference({commandId:'wrong-document-column',target:{bookId:image.bookId,rowId:image.rowId,columnId:image.columnId,cellId:image.cellId},expectedDraftRevision:image.draftRevision,mediaKind:'file'})).rejects.toMatchObject({code:'storyboard_cell_type_mismatch'})
    await library.dispose();await store.close();store=new SqliteGenerationRepository(join(directory,'generation.sqlite'));library=makeLibrary();media=new StoryboardMediaService(store,library,()=>{})
    expect(await store.workbench({type:'getStoryboardCell',input:{target}})).toEqual(saved)
    await store.workbench({type:'applyStoryboardCommand',input:{commandId:'document-prompt',bookId:cell.bookId,clientId:'test',guard:{cells:[{cellId:cell.cellId,expectedDraftRevision:saved.draftRevision}]},operation:{kind:'saveCellDraft',cellId:cell.cellId,draft:{...saved.draft,prompt:'根据全部参考整理分镜',modelConfigId:'fixture-text',parameters:{maxTokens:2048,temperature:0.4}}}}})
    const documentInputs=new ManagedTextDocumentInputStore(directory)
    const importInput=vi.fn(async(input)=>{expect(input.kind).toBe('document');return documentInputs.put(input.bytes,input.name)})
    const prepareStandalone=vi.fn(async(input)=>({inputSnapshot:{...input},configurationSnapshot:{modelConfigId:input.modelConfigId}}))
    const factory=new StoryboardCellInvocationFactory({store,library,text:{prepareStandalone,importInput},catalog:async()=>({mediaModelConfigs:[{id:'fixture-text',mediaKind:'text',providerConnectionId:'fixture-provider',upstreamModel:'fixture'}],providerConnections:[{id:'fixture-provider',providerProfileId:'fixture'}]})}as unknown as StoryboardInvocationDependencies)
    const prepared=await factory.prepare(target),input=prepareStandalone.mock.calls[0]![0]
    expect(input).toMatchObject({prompt:'根据全部参考整理分镜',maxTokens:2048,temperature:0.4,documentText:''})
    expect(input.attachments.map((attachment:WorkflowTextGenerationAttachment)=>attachment.name)).toEqual(files.map(file=>file.name))
    for(const [index,file]of files.entries()){
      const attachment=input.attachments[index]
      expect(attachment).toMatchObject({kind:'document',name:file.name,sizeBytes:Buffer.byteLength(file.bytes)})
      const compiled=await documentInputs.read(attachment)
      expect(compiled.text).toContain(file.expected)
      if(file.name.endsWith('.pdf'))expect(compiled.pages).toHaveLength(1)
      else expect(compiled.pages).toHaveLength(0)
      if(file.name==='扫描.pdf')expect(compiled.text).toBe('')
    }
    expect(prepared.contentIds).toEqual([...new Set(references.flatMap(ref=>ref.source.kind==='document'?[ref.source.contentId,ref.source.textContentId]:[]))])
    expect(forbidden).not.toHaveBeenCalled()
    const evidence={directory,formats:files.map(file=>file.name),bodyUnchanged:true,commandReplay:true,reopen:true,fullTextSubmission:true,originalAndTextFrozen:true,invalidRejected:true,wrongColumnRejected:true,providerCalls:0}
    const output=resolve('../../output/storyboard-details-2026-10-19');await mkdir(output,{recursive:true});await writeFile(join(output,'document-main-evidence.json'),JSON.stringify(evidence,null,2))
    console.log('STORYBOARD_DOCUMENT_MAIN_EVIDENCE '+JSON.stringify(evidence))
  }finally{await library.dispose();await store.close()}
},30_000)
