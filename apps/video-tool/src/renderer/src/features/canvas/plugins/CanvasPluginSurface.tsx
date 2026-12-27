import {
  reduceCanvasOperations,
  type WorkflowDocument,
  type WorkflowPromptNode,
  type WorkflowPosition,
  type CanvasOperation,
} from '@hoodmagic/video-core'
import { createContext, useContext, useState, useRef, type ReactNode, Component } from 'react'
import { createPluginNode, useInstalledCanvasPlugins } from './pluginNodes'
import { hasWorkflowCapacityFor } from '../../../workflow/canvasModel'
import { Library, RotateCcw, Puzzle } from 'lucide-react'
import { useReactFlow } from '@xyflow/react'
import {
  resolveNode,
  serializeNode,
  type CanvasPluginApi,
  type PluginCatalog,
  type Plugin,
  type PluginData,
  type NodeType,
} from '../../../../../shared/canvasPlugins'
import { UnifiedNodeHandles } from '../../../components/workflow/WorkflowNodeMediaControls'
import type { CommitCanvasDocument } from '../application/canvasSemanticOperations'
import './canvas-plugins.css'

type Props = {
  api: CanvasPluginApi
  language: 'zh' | 'en'
  disabled: boolean
  read(): WorkflowDocument
  commit: CommitCanvasDocument
  flush(): Promise<WorkflowDocument>
  error(message: string): void
  notify(message: string): void
}
const Context = createContext<(Props & PluginCatalog) | null>(null)
export function CanvasPluginSurface({ children, ...props }: Props & { children: ReactNode }) {
  const catalog = useInstalledCanvasPlugins(props.api)
  return <Context.Provider value={{ ...props, ...catalog }}>{children}</Context.Provider>
}
function apply(host: Props, op: CanvasOperation) {
  if (host.disabled) return false
  try {
    return host.commit(reduceCanvasOperations(host.read(), [op]).workflow, [op])
  } catch {
    return false
  }
}
function insertPlugin(host: Props, p: Plugin, n: NodeType, position: WorkflowPosition) {
  const node = createPluginNode(p, n, host.language, position)
  if (!hasWorkflowCapacityFor(host.read(), {type:'add-node'}) || !apply(host, { type:'add_nodes', nodes:[node] }))
    host.error(host.language === 'zh' ? '无法添加插件节点' : 'Could not add plugin node')
}

export function usePluginNodeMenu(position: WorkflowPosition, mutationsDisabled: boolean) {
  const host = useContext(Context)
  if (!host?.plugins.length) return []
  const disabled = mutationsDisabled || host.disabled || !hasWorkflowCapacityFor(host.read(), {type:'add-node'})
  return host.plugins.flatMap(p => p.nodes.map(n => ({
    key: p.manifest.id + '/' + n.id, label: n.title[host.language], icon: Puzzle, disabled, danger: false,
    select: () => insertPlugin(host, p, n, position),
  })))
}

export function CanvasPluginPicker() {
  const host = useContext(Context)
  const button = useRef<HTMLSelectElement>(null)
  const { screenToFlowPosition } = useReactFlow()
  if (!host?.statuses.length) return null
  const lang = host.language
  const title = lang === 'zh' ? '画板插件' : 'Canvas plugins'
  function add(h: Props, p: Plugin, n: NodeType) {
    const bounds = button.current?.closest('.canvas-workbench')?.querySelector('.react-flow')?.getBoundingClientRect()
    const center = screenToFlowPosition({
      x: (bounds?.x ?? 0) + (bounds?.width ?? window.innerWidth) / 2,
      y: (bounds?.y ?? 0) + (bounds?.height ?? window.innerHeight) / 2,
    })
    const position = { x: center.x - n.size.width / 2, y: center.y - n.size.height / 2 }
    while (
      h.read().nodes.some((v) => Math.abs(v.position.x - position.x) < 16 && Math.abs(v.position.y - position.y) < 16)
    ) {
      position.x += 28
      position.y += 28
    }
    insertPlugin(h, p, n, position)
  }
  return (
    <select
      ref={button}
      className="canvas-plugin-picker"
      aria-label={title}
      title={title}
      value=""
      disabled={host.disabled}
      onChange={(e) => {
        for (const p of host.plugins)
          for (const n of p.nodes) if (p.manifest.id + '/' + n.id === e.target.value) add(host, p, n)
      }}
    >
      <option value="" disabled>
        {title}
      </option>
      {host.plugins.flatMap((p) =>
        p.nodes.map((n) => (
          <option key={p.manifest.id + '/' + n.id} value={p.manifest.id + '/' + n.id}>
            {n.title[lang]} · {p.manifest.name}
          </option>
        )),
      )}
      {host.statuses
        .filter((s) => s.status !== 'enabled')
        .map((s) => (
          <option disabled key={s.id}>
            {s.id} ·{' '}
            {s.status === 'disabled'
              ? lang === 'zh'
                ? '已禁用'
                : 'Disabled'
              : lang === 'zh'
                ? '已隔离'
                : 'Quarantined'}
          </option>
        ))}
    </select>
  )
}
type CardProps = { id: string; data: WorkflowPromptNode['data']; selected: boolean; language: 'zh' | 'en' }
function Fallback({ data, language }: CardProps) {
  return (
    <>
      <strong>
        {language === 'zh' ? '插件不可用，原始数据已保留' : 'Plugin unavailable. Original data preserved.'}
      </strong>
      <span>
        {data.plugin?.pluginId} / {data.plugin?.nodeId}
      </span>
      <pre>{data.text}</pre>
    </>
  )
}
class Boundary extends Component<{ children: ReactNode; fallback: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}
export function PluginCard(props: CardProps) {
  const { id, data, language, selected } = props
  const host = useContext(Context)
  const result = host && data.plugin && resolveNode(host.plugins, data.plugin, data.text)
  const ready = result?.kind === 'ready' ? result : null
  const fallback = <Fallback {...props} />
  return (
    <article
      className="workflow-node canvas-plugin-node"
      style={ready?.node.size}
      aria-label={data.label}
      data-selected={selected}
      data-canvas-node-interaction-region="content"
    >
      <Boundary key={ready?.plugin.manifest.version ?? 'unknown'} fallback={fallback}>
        {/* Main replaces draft IDs on first save. Mount the editor only once so
            the remount cannot interrupt typing or an IME composition. */}
        {ready && id.startsWith('draft-plugin-') ? (
          <span role="status">{language === 'zh' ? '正在创建节点…' : 'Creating node…'}</span>
        ) : ready && host ? (
          <Inspector host={host} id={id} raw={ready.data} plugin={ready.plugin} node={ready.node} />
        ) : (
          fallback
        )}
      </Boundary>
      <UnifiedNodeHandles
        nodeId={id}
        outputOnly
        inputLabel=""
        outputLabel={language === 'zh' ? '文本输出' : 'Text output'}
        outputClassName="workflow-handle-text"
      />
    </article>
  )
}
function Inspector({
  host,
  id,
  raw,
  plugin,
  node,
}: {
  host: Props
  id: string
  raw: PluginData
  plugin: Plugin
  node: NodeType
}) {
  const [busy, setBusy] = useState(false)
  const lang = host.language
  const text = raw.fields.text ?? ''
  const panel = plugin.panels.find((p) => p.id === node.inspector)!
  function change(value: string, assets = raw.assets) {
    const current = host.read().nodes.find((n) => n.id === id)
    if (
      current?.type !== 'prompt' ||
      current.data.text !== text ||
      current.data.plugin?.pluginId !== raw.pluginId ||
      current.data.plugin.nodeId !== node.id
    )
      return false
    const state = serializeNode(plugin, node.id, { version: raw.version, fields: { text: value }, assets })
    return apply(host, {
      type: 'replace_nodes',
      nodes: [{ ...current, data: { ...current.data, text: value, plugin: state } }],
    })
  }
  async function publish(actionId: string) {
    if (!host.api.publishCanvasPluginText || busy) return
    setBusy(true)
    try {
      const doc = await host.flush()
      const saved = doc.nodes.find((n) => n.id === id)
      if (saved?.type !== 'prompt' || saved.data.text !== text) throw new Error()
      const asset = await host.api.publishCanvasPluginText({
        workflowId: doc.id,
        revision: doc.revision,
        nodeId: id,
        pluginId: raw.pluginId,
        pluginVersion: plugin.manifest.version,
        actionId,
      })
      const now = host.read()
      const unchanged = now.id === doc.id && now.revision === doc.revision
      const linked =
        unchanged &&
        (raw.assets.some((a) => a.contentId === asset.contentId && a.version === asset.version) ||
          change(text, [...raw.assets, asset]))
      if (linked) host.notify(lang === 'zh' ? '已存入素材库' : 'Saved to library')
      else
        host.error(
          lang === 'zh'
            ? '已存入素材库，节点已变化，未关联新版本'
            : 'Saved to library. Node changed, version not linked.',
        )
    } catch {
      host.error(
        lang === 'zh' ? '未确认素材输出，请核对保存状态和素材库' : 'Output unconfirmed. Check the canvas and library.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <header className="workflow-node-header">
        <Puzzle size={16} />
        {node.title[lang]}
      </header>
      <label className="nodrag nopan nowheel">
        {panel.title[lang]}
        <textarea
          value={text}
          disabled={host.disabled || busy}
          maxLength={node.schema.properties.text!.maxLength}
          onChange={(e) => change(e.target.value)}
        />
      </label>
      <footer className="workflow-node-footer nodrag nopan nowheel">
        {plugin.toolbar
          .filter((a) => a.node === node.id)
          .map((a) => (
            <button
              type="button"
              key={a.id}
              className="ghost-button"
              title={a.label[lang]}
              aria-label={a.label[lang]}
              disabled={
                busy ||
                host.disabled ||
                !text ||
                (a.command === 'publish' && (!host.api.publishCanvasPluginText || raw.assets.length >= 32))
              }
              onClick={() => (a.command === 'publish' ? void publish(a.id) : change(''))}
            >
              {a.icon === 'library' ? <Library size={16} /> : <RotateCcw size={16} />}
            </button>
          ))}
        {raw.assets.length > 0 && (
          <span>
            {lang === 'zh' ? '已关联' : 'Linked'} {raw.assets.length}
          </span>
        )}
      </footer>
    </>
  )
}
