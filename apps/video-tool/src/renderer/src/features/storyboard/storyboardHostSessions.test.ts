import { describe, expect, it, vi } from 'vitest'
import { flushStoryboardBookHosts, flushStoryboardHost, registerStoryboardHost, storyboardCellSession } from './storyboardHostSessions'

describe('canonical storyboard hosts',()=>{
  it('also rechecks a draft changed in the receipt microtask of its own flush',async()=>{
    let revision=0,saved=0,calls=0
    const editor=Object.assign(async()=>{calls++;saved=revision;if(calls===1)await Promise.resolve().then(()=>{revision++})},{getRevision:()=>revision})
    const release=registerStoryboardHost('receipt-microtask','main',editor)
    await flushStoryboardBookHosts('receipt-microtask')
    expect(saved).toBe(1);expect(calls).toBe(2);release()
  })
  it('revisits an earlier editor if the user changes it while a later host awaits Main',async()=>{
    let revision=0,saved=0
    const editor=Object.assign(vi.fn(async()=>{saved=revision}),{getRevision:()=>revision})
    const later=vi.fn(async()=>{revision++})
    const releases=[registerStoryboardHost('edited-during-save','main',editor),registerStoryboardHost('edited-during-save','canvas:w:a',later)]
    await flushStoryboardBookHosts('edited-during-save')
    expect(saved).toBe(1);expect(editor).toHaveBeenCalledTimes(2);expect(later).toHaveBeenCalledTimes(1)
    releases.forEach(release=>release())
  })
  it('keeps a remounted operation barrier after an older view releases the same callback',async()=>{
    const barrier=vi.fn(async()=>{})
    const old=registerStoryboardHost('remount','canvas:w:a',barrier)
    const current=registerStoryboardHost('remount','canvas:w:a',barrier)
    old();old()
    await flushStoryboardBookHosts('remount')
    expect(barrier).toHaveBeenCalledTimes(1)
    current()
    await flushStoryboardBookHosts('remount')
    expect(barrier).toHaveBeenCalledTimes(1)
  })
  it('excludes only the gate of the action entering its own save barrier',async()=>{
    const editor=vi.fn(async()=>{}),own=vi.fn(async()=>{throw new Error('own action')}),other=vi.fn(async()=>{throw new Error('other pending upload')})
    const releases=[registerStoryboardHost('exclude','storyboard-main',editor),registerStoryboardHost('exclude','storyboard-main',own),registerStoryboardHost('exclude','canvas:w:a',other)]
    await expect(flushStoryboardBookHosts('exclude',new Set([own]))).rejects.toThrow('other pending upload')
    expect(editor).toHaveBeenCalledTimes(1);expect(own).not.toHaveBeenCalled()
    releases.forEach(release=>release())
  })
  it('includes a new host and panel registered while an earlier Main receipt is pending',async()=>{
    let continueFirst!:()=>void
    const pending=new Promise<void>(resolve=>{continueFirst=resolve})
    const first=vi.fn(()=>pending),newPanel=vi.fn(async()=>{}),newHost=vi.fn(async()=>{})
    const releases=[registerStoryboardHost('dynamic','storyboard-main',first)]
    const flushing=flushStoryboardBookHosts('dynamic')
    releases.push(registerStoryboardHost('dynamic','storyboard-main',newPanel))
    releases.push(registerStoryboardHost('dynamic','canvas:w:new',newHost))
    continueFirst();await flushing
    expect(newPanel).toHaveBeenCalledTimes(1);expect(newHost).toHaveBeenCalledTimes(1)
    releases.forEach(release=>release())
  })
  it('does not overwrite the main editor or either canvas node barrier',async()=>{
    const main=vi.fn(async()=>{}),first=vi.fn(async()=>{}),second=vi.fn(async()=>{})
    const releases=[registerStoryboardHost('multi','storyboard-main',main),registerStoryboardHost('multi','canvas:w:a',first),registerStoryboardHost('multi','canvas:w:b',second)]
    await flushStoryboardHost('multi','canvas:w:a')
    expect(first).toHaveBeenCalledTimes(1);expect(main).not.toHaveBeenCalled();expect(second).not.toHaveBeenCalled()
    await flushStoryboardBookHosts('multi')
    expect(main).toHaveBeenCalledTimes(1);expect(first).toHaveBeenCalledTimes(2);expect(second).toHaveBeenCalledTimes(1)
    releases.forEach(release=>release())
  })
  it('retains exact failures and independent operation sessions for the same cell',async()=>{
    const failure=Object.assign(new Error('keep local'),{code:'storyboard_revision_conflict'})
    const remove=registerStoryboardHost('conflict','canvas:w:a',async()=>{throw failure})
    await expect(flushStoryboardBookHosts('conflict')).rejects.toBe(failure)
    const a=storyboardCellSession('conflict','canvas:w:a','cell',()=>({command:'original'}))
    const b=storyboardCellSession('conflict','canvas:w:b','cell',()=>({command:'other'}))
    expect(storyboardCellSession('conflict','canvas:w:a','cell',()=>({command:'new'}))).toBe(a)
    expect(b).not.toBe(a);expect(a.command).toBe('original')
    remove()
  })
})
