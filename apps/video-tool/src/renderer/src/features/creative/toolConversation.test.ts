import { expect, it, vi } from 'vitest'
import type { CreativeApi, CreativeRequest, CreativeToolTarget } from '../../../../shared/creative/contracts'
import { confirmedToolRevision, toolConversation } from './toolConversation'

it('only follows revisions written by this conversation to the open work',()=>{
  const target={kind:'animation',id:'duck',revision:4} as const
  const message={id:'first',turnId:'turn',text:'',createdAt:'',role:'assistant',refs:[{...target,revision:5}]} as const
  const confirmed=confirmedToolRevision(target,[message,
    {...message,role:'user',refs:[{...target,revision:6}]},
    {...message,refs:[{...target,id:'other',revision:7},{...target,kind:'storyboard',revision:8},{...target,revision:NaN}]}])
  expect(confirmed).toBe(5)
  expect(confirmedToolRevision({...target,revision:6},[message])).toBe(6)
})

it.each([['storyboard','storyboard'],['director_scene','director'],['photocraft','photocraft'],['edit_project','editing'],['animation','animation']] as const)('opens the saved independent %s in its own conversation', async (kind,pluginId) => {
  const work={kind,id:'my-document'}
  const creative=vi.fn(async (request:CreativeRequest)=>{
    if(request.type==='canvasPlugin' && request.action==='read' && request.pluginId===pluginId) return {result:{...work,pluginId,revision:7,title:'Saved'}}
    if(request.type==='openToolAgent') return {result:{projectId:'local',sessionId:'this-work'}}
    throw new Error('Unexpected project fallback')
  })
  const api={creative,projectFileWindow:false} as unknown as CreativeApi
  const target:CreativeToolTarget={...work,revision:7}
  await expect(toolConversation(api,work)).resolves.toEqual({projectId:'local',sessionId:'this-work',target,title:'Saved'})
  expect(creative).toHaveBeenLastCalledWith({type:'openToolAgent',target})
})

it('opens an owned storyboard in the matching project even when another project is first',async()=>{
  const creative=vi.fn(async(request:CreativeRequest)=>{
    if(request.type==='snapshot')return {snapshot:{
      projects:['A','B'].map(id=>({id,value:{lifecycle:'active'}})),
      sessions:['A','B'].map(projectId=>({id:'session-'+projectId,projectId,value:{role:'primary',messages:[]}})),
      links:[{projectId:'B',value:{objectKind:'storyboard',objectId:'book',relation:'owned'}}],
    }}
    if(request.type==='canvasPlugin'&&request.action==='read'){
      if(!request.localSessionId)throw Error('Not an independent work')
      expect(request.localSessionId).toBe('session-B')
      return {result:{pluginId:'storyboard',id:'book',title:'Opening',revision:2}}
    }
    if(request.type==='openToolAgent'&&request.projectId==='B')return {result:{projectId:'B',sessionId:'agent-B'}}
    throw Error('Unexpected project')
  })
  const api={creative,projectFileWindow:false} as unknown as CreativeApi
  await expect(toolConversation(api,{kind:'storyboard',id:'book'})).resolves.toMatchObject({projectId:'B',sessionId:'agent-B'})
})
