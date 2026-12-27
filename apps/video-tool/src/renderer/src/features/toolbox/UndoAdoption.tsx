import { useState } from 'react'
import type { CreativeApi } from '../../../../shared/creative/contracts'
import type { UndoPluginAdoption } from '../../../../shared/plugins/catalog'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'

export function UndoAdoption({api,input,nodeId,zh,onDone}: {
  api: Partial<CreativeApi>; input: UndoPluginAdoption; nodeId:string; zh:boolean; onDone():void
}) {
  const [state,setState] = useState<'ready'|'busy'|'failed'|'done'>('ready')
  if (!api.creative || input.request.target.kind !== 'canvas') return null
  const reverse = async () => {
    if (!api.creative || input.request.target.kind !== 'canvas') return
    setState('busy')
    try {
      await workspaceLeaveBarrier.prepare('workspace')
      const {result} = await api.creative(input) as {result?:{nodeId:string;graphRevision:number}}
      if (result?.nodeId !== nodeId || result.graphRevision !== input.request.target.expectedGraphRevision + 2) throw new Error()
      setState('done'); onDone()
    } catch { setState('failed') }
  }
  return <>
    <button type="button" className="secondary-button" disabled={state==='busy'||state==='done'} onClick={()=>void reverse()}>
      {zh?'撤销采用':'Undo adoption'}
    </button>
    {state==='failed' && <small role="alert">{zh?'无法确认撤销，请核对画板是否已更改。':'Could not confirm undo. Check whether the board changed.'}</small>}
  </>
}
