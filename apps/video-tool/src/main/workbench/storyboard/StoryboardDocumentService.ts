import type { StoryboardApi, StoryboardChangedEvent, StoryboardDocument, StoryboardCommandReceipt, StoryboardMediaSource } from '../../../shared/workbench/storyboardContracts'
import { parseStoryboardCommand } from '../../../shared/workbench/storyboardCommandValidation'
import { storyboardIdentity, storyboardRecord, storyboardText } from '../../../shared/workbench/storyboardValidation'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { withStoryboardBookMutation } from './StoryboardBookMutationGate'
import { nativeDomainPreflight } from '../../persistence/NativeDomainPreflight'
import { notifyAfterLocalPublication } from '../../creative/CreativeLocalCasRejection'

export class StoryboardDocumentService {
  constructor(readonly store: WorkbenchStorePort, private readonly changed: (event: StoryboardChangedEvent) => void, private readonly options: {
    resolveCover?(source: StoryboardMediaSource): Promise<StoryboardMediaSource | undefined>
    withPurgeGuard?<T>(bookId: string, action: () => Promise<T>): Promise<T>
  } = {}) {}
  readonly list: StoryboardApi['listStoryboardBooks'] = async query => {
    const page=await this.store.workbench({ type: 'listStoryboardBooks', input: query })
    return {...page,items:await Promise.all(page.items.map(async book=>{
      const {cover:stored,...summary}=book,cover=stored&&this.options.resolveCover?await this.options.resolveCover(stored):undefined
      return {...summary,...(cover?{cover}:{})}
    }))}
  }
  readonly get: StoryboardApi['getStoryboardBook'] = bookId => this.store.workbench({ type: 'getStoryboardBook', input: { bookId: storyboardIdentity(bookId) } })
  readonly create: StoryboardApi['createStoryboardBook'] = async request => {
    const input = nativeDomainPreflight('storyboard', () => { storyboardRecord(request, ['commandId', 'title']); return { commandId: storyboardIdentity(request.commandId), title: storyboardText(request.title, 256) } })
    const doc = await this.store.workbench({ type: 'createStoryboardBook', input })
    this.emitDocument(doc, request.commandId); return doc
  }
  readonly duplicate: StoryboardApi['duplicateStoryboardBook'] = async request => {
    const input = nativeDomainPreflight('storyboard', () => { storyboardRecord(request, ['commandId', 'bookId', 'title']); return { commandId: storyboardIdentity(request.commandId), bookId: storyboardIdentity(request.bookId), title: storyboardText(request.title, 256) } })
    const doc = await this.store.workbench({ type: 'duplicateStoryboardBook', input })
    this.emitDocument(doc, request.commandId); return doc
  }
  readonly trash: StoryboardApi['trashStoryboardBook'] = async request => {
    const book = await this.store.workbench({ type: 'trashStoryboardBook', input: request })
    notifyAfterLocalPublication(() => this.changed({ bookId: book.bookId, sequence: book.revision, operationId: request.commandId, changedRowIds: [], changedColumnIds: [], changedCellIds: [], structureChanged: true, effectiveInputsMayHaveChanged: true }))
    return book
  }
  readonly apply: StoryboardApi['applyStoryboardCommand'] = async request => {
    const command = nativeDomainPreflight('storyboard', () => parseStoryboardCommand(request))
    const receipt = await this.store.workbench({ type: 'applyStoryboardCommand', input: command })
    this.publish(receipt); return receipt
  }
  readonly purge: StoryboardApi['purgeStoryboardBook'] = async request => {
    storyboardRecord(request,['commandId','bookId','expectedRevision']);storyboardIdentity(request.bookId)
    const action=()=>this.store.workbench({type:'purgeStoryboardBook',input:request})
    const result=await withStoryboardBookMutation(request.bookId,()=>this.options.withPurgeGuard?this.options.withPurgeGuard(request.bookId,action):action())
    notifyAfterLocalPublication(() => this.changed({bookId:result.bookId,sequence:request.expectedRevision+1,operationId:request.commandId,changedRowIds:[],changedColumnIds:[],changedCellIds:[],structureChanged:true,effectiveInputsMayHaveChanged:true}))
    return result
  }
  readonly undo: StoryboardApi['undoStoryboardCommand'] = async request => { const receipt = await this.store.workbench({ type: 'undoStoryboardCommand', input: request }); this.publish(receipt); return receipt }
  readonly redo: StoryboardApi['redoStoryboardCommand'] = async request => { const receipt = await this.store.workbench({ type: 'redoStoryboardCommand', input: request }); this.publish(receipt); return receipt }
  readonly restoreCheckpoint: StoryboardApi['restoreStoryboardCheckpoint'] = async request => { const receipt = await this.store.workbench({ type: 'restoreStoryboardCheckpoint', input: request }); this.publish(receipt); return receipt }
  publish(receipt: StoryboardCommandReceipt): void { notifyAfterLocalPublication(() => this.changed(receipt.event)) }
  private emitDocument(document: StoryboardDocument, operationId: string): void {
    notifyAfterLocalPublication(() => this.changed({ bookId: document.book.bookId, sequence: document.book.revision, operationId, changedRowIds: document.rows.map(row => row.rowId), changedColumnIds: document.columns.map(column => column.columnId), changedCellIds: document.cells.map(cell => cell.cellId), structureChanged: true, effectiveInputsMayHaveChanged: true }))
  }
}
