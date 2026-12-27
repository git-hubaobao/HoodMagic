import { Puzzle, Plus } from 'lucide-react'
import { useRef, useState } from 'react'
import type { CanvasCommandEnvelope } from '@hoodmagic/video-core'
import type { PluginBoard } from '../../../../shared/plugins/catalog'
import { SelectMenu } from '../../components/SelectMenu'
import { createPluginNode, useInstalledCanvasPlugins } from '../canvas/plugins/pluginNodes'
import type { ToolboxProps } from './useToolbox'

export function ToolboxPlugins({ api, boards, language, onBoard, busy, setBusy }: ToolboxProps & {
  boards: readonly PluginBoard[]
  busy: boolean
  setBusy(value: boolean): void
}) {
  const { plugins } = useInstalledCanvasPlugins(api)
  const zh = language === 'zh'
  const [boardId, setBoardId] = useState(boards.length === 1 ? boards[0]!.id : '')
  const [error, setError] = useState('')
  const [retry, setRetry] = useState<{boardId:string; command:CanvasCommandEnvelope}>()
  const lock = useRef(false)
  const target = boards.find(b => b.id === boardId)
  async function add(pluginId:string, nodeId:string) {
    if (lock.current || !api.getWorkflowForCanvasItem || !api.applyCanvasCommand) return
    lock.current = true
    setBusy(true)
    setError('')
    let pending = retry
    try {
      if (!pending) {
        if (!target) return
        const catalog = await api.listCanvasPlugins?.()
        const plugin = catalog?.plugins.find(p => p.manifest.id === pluginId)
        const definition = plugin?.nodes.find(n => n.id === nodeId)
        if (!plugin || !definition) throw new Error()
        const graph = await api.getWorkflowForCanvasItem(target.id)
        const position = { x: 100, y: 100 }
        for (const n of graph.nodes) position.x = Math.max(position.x, n.position.x + 480)
        const node = createPluginNode(plugin, definition, language, position)
        pending = {boardId:target.id, command:{ commandId:crypto.randomUUID(), workflowId:graph.id,
          expectedGraphRevision:graph.revision, operations:[{type:'add_nodes',nodes:[node]}] }}
      }
      const response = await api.applyCanvasCommand(pending.command)
      if (!response.ok && 'unknown' in response) throw new Error()
      setRetry(undefined)
      if (!response.ok) {
        setError(zh ? '添加失败，请检查画板状态后重试。' : 'Check the board and try again.')
        return
      }
      const id = response.result.nodeIdentityAssignments[0]?.permanentNodeId
      if (!id) throw new Error()
      onBoard(pending.boardId, id)
    } catch {
      setRetry(pending)
      setError(pending ? (zh ? '未确认添加结果，请核对原操作。' : 'Check the original operation.') :
        (zh ? '无法读取插件或目标画板，请刷新。' : 'Refresh plugins and boards.'))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  if (!plugins.length && !error && !retry) return null
  return <section className="toolbox-plugins">
    <div className="toolbox-bar">
      <h2 className="toolbox-scope"><Puzzle size={16}/>{zh?'画板插件':'Canvas plugins'}</h2>
      {!!plugins.length && (boards.length ? <SelectMenu ariaLabel={zh?'目标画板':'Target board'} value={boardId}
        displayValue={target?.title ?? (zh?'选择画板':'Select a board')} onChange={setBoardId} disabled={busy || !!retry}
        options={boards.map(b=>({value:b.id,label:b.title}))}/> : <span>{zh?'请先新建画板':'Create a board first'}</span>)}
    </div>
    {!!plugins.length && <div className="toolbox-tools">{plugins.flatMap(p=>p.nodes.map(n=><div className="toolbox-tool" key={p.manifest.id+'/'+n.id}>
      <button className="toolbox-directory" type="button" disabled={!target || busy || !!retry} onClick={()=>void add(p.manifest.id,n.id)}
        aria-label={(zh?'添加到画板 · ':'Add to board · ')+n.title[language]}>
        <Plus size={16}/><span>{n.title[language]}<span className="toolbox-meta">{p.manifest.name}</span></span>
      </button>
    </div>))}</div>}
    {error && <p className="toolbox-error" role="alert">{error}</p>}
    {retry && <button className="secondary-button" disabled={busy} type="button" onClick={()=>void add('','')}>{zh?'核对原操作':'Check original action'}</button>}
  </section>
}
