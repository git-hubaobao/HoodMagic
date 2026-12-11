import { describe, expect, it, vi } from 'vitest'
import type { StoryboardViewPreferences } from '../../../../shared/workbench/storyboardContracts'
import { StoryboardViewPreferenceQueue } from './StoryboardViewPreferenceQueue'

const defaults: StoryboardViewPreferences={columns:[{columnId:'visual',width:320,hidden:false}],rowHeight:'compact',search:'',sort:'manual'}
const deferred = <T,>() => { let resolve!:(value:T)=>void, reject!:(reason?:unknown)=>void;const promise=new Promise<T>((ok,no)=>{resolve=ok;reject=no});return {promise,resolve,reject} }
describe('StoryboardViewPreferenceQueue',()=>{
  it('waits for load and serially merges latest dimensions without overwriting other preferences',async()=>{
    const loading=deferred<StoryboardViewPreferences>(), first=deferred<void>()
    const api={getStoryboardViewPreferences:vi.fn(()=>loading.promise),saveStoryboardViewPreferences:vi.fn().mockImplementationOnce(()=>first.promise).mockResolvedValue(undefined)}
    const queue=new StoryboardViewPreferenceQueue(api,'book','canvas:flow:node',defaults)
    const load=queue.load()
    expect(()=>queue.update(current=>({...current,rowHeights:{row:100}}))).toThrow('storyboard_preferences_loading')
    expect(api.saveStoryboardViewPreferences).not.toHaveBeenCalled()
    loading.resolve({...defaults,search:'needle'});await load
    queue.update(current=>({...current,rowHeights:{row:100}}));const flush=queue.flush()
    await Promise.resolve();expect(api.saveStoryboardViewPreferences).toHaveBeenCalledTimes(1)
    queue.update(current=>({...current,columns:[{columnId:'visual',width:450,hidden:false}]}))
    first.resolve();await flush
    expect(api.saveStoryboardViewPreferences).toHaveBeenCalledTimes(2)
    expect(api.saveStoryboardViewPreferences.mock.calls[1]![0]).toMatchObject({hostId:'canvas:flow:node',preferences:{search:'needle',rowHeights:{row:100},columns:[{width:450}]}})
    expect(queue.state.dirty).toBe(false)
  })
  it('retains latest local dimensions after failure and retries through the same barrier',async()=>{
    const api={getStoryboardViewPreferences:vi.fn().mockResolvedValue(defaults),saveStoryboardViewPreferences:vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined)}
    const queue=new StoryboardViewPreferenceQueue(api,'book','storyboard-main',defaults)
    await queue.load();queue.update(current=>({...current,rowHeights:{row:188}}))
    await expect(queue.flush()).rejects.toThrow('offline')
    expect(queue.state.preferences.rowHeights).toEqual({row:188});expect(queue.state.dirty).toBe(true)
    await queue.flush();expect(queue.state.dirty).toBe(false)
  })
})
