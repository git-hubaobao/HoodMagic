import { describe, expect, it, vi } from 'vitest'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import type { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { StoryboardMediaService } from './StoryboardMediaService'
const target = { bookId: 'book', rowId: 'row', columnId: 'column', cellId: 'cell' }
describe('Storyboard adopted previews', () => {
  it('queries only adopted versions, checks cell ownership and replaces stored URLs', async () => {
    const calls: string[] = []
    const workbench = vi.fn(async (call: {type:string;input:Record<string,unknown>}) => {
      calls.push(call.type)
      if (call.type === 'getStoryboardCell') return { ...target, value: {kind:'media',slots:[{slotId:'one',selectedVersionId:'current'},{slotId:'two',selectedVersionId:'foreign'},{slotId:'empty'}]} }
      if (call.type === 'getStoryboardVersion') return {versionId:call.input.versionId,cellId:call.input.versionId==='foreign'?'other':'cell',mediaSource:{contentId:'a'.repeat(64)+'.png',mediaKind:'image',name:'original.png',availability:'available',previewUrl:'https://untrusted.example/image'}}
      throw new Error('Unexpected query')
    })
    const resolve = vi.fn(async () => ({}))
    const service = new StoryboardMediaService({workbench} as unknown as WorkbenchStorePort,{managed:{resolve}} as unknown as WorkbenchLibraryService,vi.fn())
    const result = await service.previews(target)
    expect(result).toHaveLength(1); expect(result[0]).toMatchObject({slotId:'one',versionId:'current',source:{contentId:'a'.repeat(64)+'.png',availability:'available'}})
    expect(result[0]?.source.previewUrl).not.toContain('untrusted')
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(calls).toEqual(['getStoryboardCell','getStoryboardVersion','getStoryboardVersion'])
  })
  it('never publishes a URL for a missing adopted original', async () => {
    const workbench = vi.fn(async (call:{type:string}) => call.type==='getStoryboardCell'?{...target,value:{kind:'motion',text:'move',slots:[{slotId:'one',selectedVersionId:'version'}]}}:{versionId:'version',cellId:'cell',mediaSource:{contentId:'missing',mediaKind:'video',name:'missing.mp4',availability:'available',previewUrl:'file:///private'}})
    const service = new StoryboardMediaService({workbench} as unknown as WorkbenchStorePort,{managed:{resolve:vi.fn(async()=>{throw Object.assign(new Error('missing'),{code:'content_missing'})})}} as unknown as WorkbenchLibraryService,vi.fn())
    expect((await service.previews(target))[0]?.source).toEqual({contentId:'missing',mediaKind:'video',name:'missing.mp4',availability:'missing'})
  })
})
