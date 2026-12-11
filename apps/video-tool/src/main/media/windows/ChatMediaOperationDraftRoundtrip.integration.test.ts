import {describe,it,expect,vi,afterEach} from 'vitest'
import {mkdir,mkdtemp,rm,readdir,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {ChatVideoOperationDraftService,parseChatVideoOperationJournal} from './ChatVideoOperationDraftService'
import {createAnnotationJournalStore,emptyVideoOperationDraft,parseLocalVideoOperationDraft} from './VideoAnnotationTargetSupport'
import {submitVideoOperation} from '../../../renderer/src/components/generation/videoOperationSubmission'
import type {VideoToolApi} from '../../../shared/video'
const dirs:string[]=[];afterEach(async()=>{for(const path of dirs.splice(0))await rm(path,{recursive:true,force:true})})
const source={kind:'asset' as const,assetId:'original'},editSession={receiptId:'opaque-local-receipt',selectionRevision:3,editMode:'swap' as const,quality:'pro' as const,negativePrompt:'flicker'}
const draft={...emptyVideoOperationDraft(source),modelConfigId:'official-edit',prompt:'Replace selected object in <<<video_1>>> with <<<image_1>>>',duration:5,kling:{editSession}}
describe('Kling session Chat draft actual disk roundtrip and shared submission',()=>{
 it('restores only the opaque receipt after a fresh store/service restart and submits the same safe settings',async()=>{
  const root=join(process.cwd(),'../../tmp/kling-chat-draft');await mkdir(root,{recursive:true});const dir=await mkdtemp(join(root,'case-'));dirs.push(dir)
  const create=()=>new ChatVideoOperationDraftService({store:createAnnotationJournalStore(dir,parseChatVideoOperationJournal),verify:async()=>({revision:'a'.repeat(64)}),save:async()=>{throw Error('not an annotation request')},project:async()=>[],changed:vi.fn()})
  await create().write({workspaceItemId:'chat',source,operationId:'save-edit',expectedRevision:0,draft})
  const restored=(await create().read({workspaceItemId:'chat',source})).draft
  expect(restored?.kling).toEqual({editSession});if(!restored)throw Error('Missing persisted draft')
  const createVideoTask=vi.fn(async()=>({id:'accepted'}))
  await submitVideoOperation({createVideoTask} as unknown as VideoToolApi,{context:{surface:'chat',conversationId:'chat'},operation:'edit',chinese:false},restored)
  expect(createVideoTask).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({primarySource:source,kling:{editSession},conversationId:'chat'}))
  const sent=createVideoTask.mock.calls[0] as unknown as [Record<string,unknown>]
  expect(sent[0]).not.toHaveProperty('editSessionOwner');expect(sent[0]).not.toHaveProperty('editSessionSubmissionId')
  const text=(await Promise.all((await readdir(dir)).filter(f=>f.endsWith('.json')).map(f=>readFile(join(dir,f),'utf8')))).join('\n')
  expect(text).toContain('opaque-local-receipt');expect(text).not.toMatch(/session_id|apiKey|signed_url|https:\/\/api/)
 })
 it('rejects transport-bearing or unknown selection settings before saving',()=>{
  for(const extra of [{session_id:'remote'},{sourceUrl:'https://remote.invalid'},{apiKey:'secret'}])expect(()=>parseLocalVideoOperationDraft({...draft,kling:{editSession:{...editSession,...extra}}},source)).toThrow()
 })
})
