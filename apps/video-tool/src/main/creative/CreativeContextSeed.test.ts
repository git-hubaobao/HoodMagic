import {describe,expect,it} from 'vitest'
import type {CreativeMessage} from '../../shared/creative/contracts'
import {creativeContextSeed} from './CreativeContextSeed'
import {creativeWorkerContext} from './CreativeWorkerContext'
const message=(id:string,role:CreativeMessage['role'],text:string):CreativeMessage=>({id,role,text,createdAt:'2026-11-13T00:00:00.000Z'})
describe('public frozen history and worker inheritance',()=>{
  it('retains the first goal and recent oversized constraint with explicit exact readers',()=>{
    const seed=creativeContextSeed([message('goal','user','Keep the blue product and never regenerate old media.'),message('old','assistant','x'.repeat(3000)),message('constraint','user','Critical latest change: preserve manual title. '+'y'.repeat(5000)),{...message('current','user','current input'),turnId:'turn'},{...message('queue','user','do not dispatch'),status:'queued'}],'turn',1800)
    expect(seed.sourceMessageIds).toEqual(['goal','constraint'])
    expect(seed.text).toContain('Keep the blue product')
    expect(seed.text).toContain('Critical latest change')
    expect(seed.text).toContain('project_context_read')
    expect(seed.truncatedMessageIds).toEqual(['constraint'])
    expect(seed.omittedCount).toBe(1)
    expect(seed.text.length).toBeLessThanOrEqual(1800)
    expect(seed.text).not.toContain('do not dispatch')
  })
  it('keeps the selected work and board when the coordinator is assigned a workflow alias',()=>{
    const context=creativeWorkerContext({goal:'Use the selected storyboard',frozenInput:{},messages:[],turnId:'turn',targets:['flow-B'],
      board:{boardId:'B',workflowId:'flow-B'},references:[
        {kind:'object',objectKind:'task',id:'A'},{kind:'object',objectKind:'task',id:'B'},
        {kind:'object',objectKind:'storyboard',id:'selected',contentHash:'exact-binding'},
        {kind:'object',objectKind:'storyboard',id:'unbound'}]})
    expect(context.references.map(ref=>ref.id)).toEqual(['B','selected'])
  })
  it('inherits the original goal/model/history and clips object references to the explicit worker grant',()=>{
    const frozen={brief:'Use the confirmed blue design',modelConfigId:'model-a',configurationFingerprint:'frozen-a'}
    const context=creativeWorkerContext({goal:'Create the selected version',frozenInput:frozen,messages:[message('prior','user','Preserve manual text')],turnId:'turn',targets:['allowed'],references:[{kind:'object',id:'allowed',objectKind:'canvas',revision:2},{kind:'object',id:'other',objectKind:'canvas',revision:1},{kind:'object',id:'doc',objectKind:'document',revision:1}]})
    expect(context.references.map(reference=>reference.id)).toEqual(['allowed','doc'])
    expect(context.text).toContain('Preserve manual text')
    expect(context.text).toContain('frozen-a')
    frozen.brief='later unrelated change'
    expect(context.frozenInput.brief).toBe('Use the confirmed blue design')
  })
})
