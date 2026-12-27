import { useEffect, useState } from 'react'
import type { WorkflowPosition, WorkflowPromptNode } from '@hoodmagic/video-core'
import { serializeNode, type CanvasPluginApi, type PluginCatalog, type Plugin, type NodeType } from '../../../../../shared/canvasPlugins'

export function useInstalledCanvasPlugins(api: CanvasPluginApi) {
  const [catalog, setCatalog] = useState<PluginCatalog>({ plugins: [], statuses: [] })
  useEffect(() => {
    let sequence = 0
    const update = async () => {
      const current = ++sequence
      try {
        const value = await api.listCanvasPlugins?.()
        if (value && sequence === current) setCatalog(value)
      } catch {
        if (sequence === current) setCatalog({plugins: [], statuses: []})
      }
    }
    void update()
    window.addEventListener('focus', update)
    window.addEventListener('hoodmagic:canvas-plugins-changed', update)
    return () => {
      ++sequence
      window.removeEventListener('focus', update)
      window.removeEventListener('hoodmagic:canvas-plugins-changed', update)
    }
  }, [api])
  return catalog
}

export function createPluginNode(p: Plugin, n: NodeType, lang: 'zh'|'en', position: WorkflowPosition): WorkflowPromptNode {
  const plugin = serializeNode(p, n.id, { version: n.schemaVersion, fields: { text: '' }, assets: [] })
  return { id: 'draft-plugin-' + crypto.randomUUID(), position, type: 'prompt', data: { label: n.title[lang], text: '', plugin } }
}
