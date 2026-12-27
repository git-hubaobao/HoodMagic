import { expect,it,vi } from 'vitest'
import { readShotBrief } from './StoryboardDirectorBrief'
import type { StoryboardEditorController } from './StoryboardEditorController'
import type { StoryboardCell } from '../../../../shared/workbench/storyboardContracts'

it('passes only the chosen row and adopted original to Director after saving',async()=>{
  const target={bookId:'book',rowId:'shot',columnId:'move',cellId:'camera',value:{kind:'motion',text:'Push in',slots:[]}} as unknown as StoryboardCell
  const document={book:{bookId:'book'},rows:[{rowId:'shot',shotNumber:'01',title:'Station'}],
    columns:[{columnId:'move',kind:'motion',title:'Camera',binding:{kind:'prompt',role:'camera'}},
      {columnId:'image',kind:'image',binding:{kind:'reference',role:'subject'}}],
    cells:[target,{...target,rowId:'other',value:{kind:'text',text:'private'}},
      {...target,cellId:'subject',columnId:'image',value:{kind:'media',slots:[{slotId:'slot',selectedVersionId:'old'}]}}]}
  const flush=vi.fn(async()=>{})
  const controller={flush,state:{document}} as unknown as StoryboardEditorController
  const getStoryboardCellPreviews=vi.fn(async()=>['old','new'].map(versionId=>({slotId:'slot',versionId,
    source:{mediaKind:'image',previewUrl:versionId}})))
  const brief=await readShotBrief({getStoryboardCellPreviews} as unknown as Parameters<typeof readShotBrief>[0],controller,target)
  expect(flush).toHaveBeenCalledOnce()
  expect(brief).toEqual({bookId:'book',rowId:'shot',title:'01 · Station',notes:['Camera · Push in'],images:['old']})
})
