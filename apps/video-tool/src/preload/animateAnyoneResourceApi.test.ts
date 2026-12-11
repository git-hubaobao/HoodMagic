import { expect, it, vi } from 'vitest'
import { createAnimateAnyoneResourceApi } from './animateAnyoneResourceApi'
import { ANIMATE_ANYONE_RESOURCE_IPC } from '../shared/ipc/animateAnyoneResources'
it('forwards only explicit scoped template actions and is idle on construction',async()=>{
  const list={scope:'a'.repeat(64),resources:[]},invoke=vi.fn(async(_channel: string, _value: unknown)=>list)
  const api=createAnimateAnyoneResourceApi({invoke})
  expect(invoke).not.toHaveBeenCalled()
  const selected={modelConfigId:'model',expectedScope:list.scope,receiptId:'receipt'}
  await api.listAnimateAnyoneTemplates({modelConfigId:'model'})
  await api.createAnimateAnyoneTemplate({modelConfigId:'model',expectedScope:list.scope,requestId:'request',name:'Motion',consentConfirmed:true})
  await api.refreshAnimateAnyoneTemplate(selected)
  await api.forgetAnimateAnyoneTemplate({...selected,confirmed:true})
  expect(invoke.mock.calls.map(c=>c[0])).toEqual(Object.values(ANIMATE_ANYONE_RESOURCE_IPC))
})
it('rejects malformed receipt replies',async()=>{
  await expect(createAnimateAnyoneResourceApi({invoke:async()=>({scope:'key',resources:[]})}).listAnimateAnyoneTemplates({modelConfigId:'m'})).rejects.toThrow('reply_invalid')
})
