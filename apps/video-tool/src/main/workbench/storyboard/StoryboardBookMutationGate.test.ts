import { expect, it } from 'vitest'
import { withStoryboardBookMutation } from './StoryboardBookMutationGate'

it('serializes publication against permanent removal of the same book and releases after failure',async()=>{
 let resume!:()=>void
 const pause=new Promise<void>(resolve=>{resume=resolve}),steps:string[]=[]
 const publish=withStoryboardBookMutation('book',async()=>{steps.push('publish-start');await pause;steps.push('publish-end')})
 const remove=withStoryboardBookMutation('book',async()=>{steps.push('purge')})
 await withStoryboardBookMutation('unrelated',async()=>{steps.push('independent')})
 expect(steps).toEqual(['publish-start','independent'])
 resume();await Promise.all([publish,remove]);expect(steps).toEqual(['publish-start','independent','publish-end','purge'])
 await expect(withStoryboardBookMutation('book',async()=>{throw Error('failed publication')})).rejects.toThrow('failed publication')
 await expect(withStoryboardBookMutation('book',async()=>'released')).resolves.toBe('released')
})
