import { useEffect, useRef, useState } from 'react'
import type { PhotoApi, PhotoDocument, PhotoEdit, PhotoVersion } from '../../../../shared/photo-editor'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'

type View = { doc:PhotoDocument; preview:string; versions:PhotoVersion[]; checkout:number|null }
type Stroke = Extract<PhotoEdit,{type:'stroke'}>
type Change = 'edit' | 'undo' | 'redo' | 'rename' | 'refresh' | 'deliver'
type History = { undo:number[]; redo:number[] }

// Restore appends an immutable revision. A redo must refer to the saved image
// before undo, even if a different revision now immediately precedes the head.
export function advanceHistory(history:History, change:Change, previous:number):History {
  const {undo, redo} = history
  switch (change) {
    case 'refresh': return { undo:[], redo:[] }
    case 'edit': return { undo:[...undo,previous], redo:[] }
    case 'undo': return { undo:undo.slice(0,-1), redo:[...redo,previous] }
    case 'redo': return { undo:[...undo,previous], redo:redo.slice(0,-1) }
    default: return history
  }
}

export function usePhotoDocument(photo: PhotoApi, id:string) {
  const [view,setView] = useState<View>()
  const [selected,select] = useState<number>()
  const [error,setError] = useState(''), [notice,setNotice] = useState('')
  const [busy,setBusy] = useState(false)
  const [history,setHistory] = useState<History>({undo:[],redo:[]})
  const queue = useRef<Stroke[]>([])
  const [strokes,setStrokes] = useState<Stroke[]>([])
  const pending = useRef<Promise<boolean>|null>(null)
  const doc = view?.doc
  const target = {id,expectedRevision:doc?.revision ?? 0}
  const write = () => ({...target,operationId:crypto.randomUUID()})
  const run = (task:()=>Promise<unknown>,change:Change='edit',message=''):Promise<boolean> => {
    if (pending.current) return Promise.resolve(false)
    setBusy(true); setError(''); setNotice('')
    const request = Promise.resolve().then(async()=>{
      try {
        const result = await task()
        if (result === null || result === false) return false
        if (change !== 'deliver') {
          const next = await photo.get(id)
          const [preview,versions,checkout] = await Promise.all([photo.preview({id,expectedRevision:next.revision}),photo.versions(id),photo.checkout(id)])
          setView({doc:next,preview,versions,checkout})
          const own = doc && next.revision === doc.revision + 1
          setHistory(h=>advanceHistory(h,own ? change : 'refresh',doc?.revision ?? 0))
          const added = next.layers.find(l=>!doc?.layers.some(old=>old.id===l.id))
          select(current => added?.id ?? next.layers.find(l=>l.id===current)?.id ?? next.layers[0]?.id)
        }
        setNotice(message)
        return true
      } catch (err) {
        setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/u,'') : String(err))
        return false
      } finally { setBusy(false); pending.current=null }
    })
    pending.current=request
    return request
  }
  // Let artists keep drawing while the local engine renders earlier strokes.
  // Only chain revisions acknowledged by Main, never replay across a conflict.
  const paint = (stroke:Stroke) => {
    if (pending.current && !queue.current.length) return Promise.resolve(false)
    queue.current.push(stroke)
    setStrokes([...queue.current])
    if (pending.current) return pending.current
    return run(async()=>{
      let revision = target.expectedRevision
      try {
        while (queue.current.length) {
          const edit = queue.current[0]!
          const next = await photo.edit({id,expectedRevision:revision,operationId:crypto.randomUUID(),edit})
          if (next.id !== id || next.revision !== revision+1) throw new Error('版本不匹配，请刷新。 / Refresh the changed document.')
          const last = revision
          revision = next.revision
          setHistory(h=>advanceHistory(h,'edit',last))
          const [preview,versions]=await Promise.all([photo.preview({id,expectedRevision:revision}),photo.versions(id)])
          queue.current.shift()
          setStrokes([...queue.current])
          setView({doc:next,preview,versions,checkout:null})
        }
        return true
      } catch(error) {
        const count = queue.current.length
        queue.current=[]
        setStrokes([])
        const reason = error instanceof Error ? error.message : String(error)
        throw new Error(reason+' ('+count+' 笔未确认，请刷新核对 / unconfirmed strokes, refresh to verify)')
      }
    },'deliver')
  }
  const refresh = () => run(async()=>undefined,'refresh')
  useEffect(()=>{
    void refresh()
    return workspaceLeaveBarrier.register({id:'photo-'+id,prepare:async()=>{ await pending.current }})
  },[id,photo])
  useEffect(()=>{
    if (notice) { const timer=setTimeout(()=>setNotice(''),3500);return ()=>clearTimeout(timer) }
  },[notice])
  const restore = (revision:number,change:Change='edit') => run(()=>photo.restore({...write(),revision}),change)
  const traverse = (direction:'undo'|'redo') => {
    const revision=history[direction].at(-1)
    if (revision && !view?.checkout) void restore(revision,direction)
  }
  return { view, doc, busy, error, notice, setError, select, layer:doc?.layers.find(l=>l.id===selected) ?? doc?.layers[0],
    run, refresh, write, target, restore, traverse, history, strokes,
    edit:(edit:PhotoEdit)=>edit.type==='stroke'?paint(edit):run(()=>photo.edit({...write(),edit})) }
}
