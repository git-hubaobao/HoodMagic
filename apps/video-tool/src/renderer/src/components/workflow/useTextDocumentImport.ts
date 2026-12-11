import type { CanvasTextDocumentSelection, WorkflowImportedSelection, WorkflowTextGenerationAttachment } from '@hoodmagic/video-core'
import { textGenerationInputLimits } from '@hoodmagic/video-core'
import { type ChangeEvent, useEffect, useRef, useState } from 'react'
import { getVideoToolApi } from '../../api'
import { useFileDialogCancel, useUploadIntent } from './useUploadIntent'

export type TextDocumentImportBase = Readonly<{
  documentText: string
  selection: CanvasTextDocumentSelection
  importedSelection: WorkflowImportedSelection | null
}>
type Source = () => Promise<{ text: string; original: WorkflowTextGenerationAttachment }>
type Target = { open(): void; importSource(source: Source, sourceIsCurrent: () => boolean): Promise<boolean> }
const targets = new Map<string, Target>()
const keyFor = (workflowId: string, nodeId: string) => JSON.stringify([workflowId, nodeId])

/** Renderer-only intent routing. No document bytes or business state live here. */
export function requestTextDocumentImport(workflowId: string, nodeId: string): boolean {
  const target = targets.get(keyFor(workflowId, nodeId))
  if (!target) return false
  target.open()
  return true
}
export function requestTextDocumentSourceImport(workflowId: string, nodeId: string, source: Source, sourceIsCurrent: () => boolean): Promise<boolean> {
  return targets.get(keyFor(workflowId, nodeId))?.importSource(source, sourceIsCurrent) ?? Promise.resolve(false)
}

export function useTextDocumentImport({
  workflowId, nodeId, context, disabled, base, onImport,
}: {
  workflowId: string
  nodeId: string
  context: string
  disabled: boolean
  base: TextDocumentImportBase
  onImport(text: string, base: TextDocumentImportBase, original: WorkflowTextGenerationAttachment): void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const gate = useUploadIntent(context)
  const latest = useRef({ disabled, base, onImport, gate })
  latest.current = { disabled, base, onImport, gate }
  const pending = useRef<{
    intent: ReturnType<typeof gate.capture>
    base: TextDocumentImportBase
    sourceIsCurrent?: () => boolean
  } | undefined>(undefined)
  const [error, setError] = useState<string>()
  const [importing, setImporting] = useState(false)
  useFileDialogCancel(inputRef, () => { pending.current = undefined; gate.invalidate() })
  useEffect(() => {
    const key = keyFor(workflowId, nodeId)
    const target: Target = { open() {
      const current = latest.current
      if (pending.current?.sourceIsCurrent?.() === false) {
        pending.current = undefined
        setImporting(false)
      }
      if (current.disabled || pending.current) return
      pending.current = { intent: current.gate.capture(), base: structuredClone(current.base) }
      setError(undefined)
      const input = inputRef.current
      if (input) { input.value = ''; input.click() }
    }, async importSource(source, sourceIsCurrent) {
      const current = latest.current
      if (pending.current?.sourceIsCurrent?.() === false) pending.current = undefined
      if (current.disabled || pending.current || !sourceIsCurrent()) return false
      const captured = { intent: current.gate.capture(), base: structuredClone(current.base), sourceIsCurrent }
      pending.current = captured
      setError(undefined); setImporting(true)
      try {
        const result = await source()
        if (!sourceIsCurrent() || !latest.current.gate.isCurrent(captured.intent) || latest.current.disabled) return false
        latest.current.onImport(result.text, captured.base, result.original)
        return true
      } catch (cause) {
        if (sourceIsCurrent() && latest.current.gate.isCurrent(captured.intent)) setError(cause instanceof Error ? cause.message : 'Document import failed')
        throw cause
      } finally {
        if (pending.current === captured) {
          pending.current = undefined
          if (latest.current.gate.isCurrent(captured.intent)) setImporting(false)
        }
      }
    } }
    targets.set(key, target)
    return () => { if (targets.get(key) === target) targets.delete(key) }
  }, [workflowId, nodeId])
  useEffect(() => {
    pending.current = undefined
    setImporting(false)
    setError(undefined)
  }, [context])
  const onChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    const captured = pending.current
    if (!captured || !file || !gate.isCurrent(captured.intent)) return
    setImporting(true)
    try {
      if (!file.name.toLowerCase().endsWith('.md') || file.size > textGenerationInputLimits.maxMarkdownBytes)
        throw Error('请选择大小符合限制的 UTF-8 .md 文件 / Select a valid UTF-8 .md file within the size limit')
      const api = getVideoToolApi()
      if (!api?.importTextGenerationInput) throw Error('Markdown 导入不可用 / Markdown import unavailable')
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (!gate.isCurrent(captured.intent) || latest.current.disabled) return
      // Main validates and stores the original. This descriptor is NOT appended
      // to generation attachments: import only stages an explicit document edit.
      const original = await api.importTextGenerationInput({ kind: 'markdown', name: file.name, bytes, mimeType: 'text/markdown' })
      if (!gate.isCurrent(captured.intent) || latest.current.disabled) return
      if (original.kind !== 'markdown') throw Error('Markdown 原件类型不匹配 / Markdown original type mismatch')
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      latest.current.onImport(text, captured.base, original)
    } catch (cause) {
      if (gate.isCurrent(captured.intent)) setError(cause instanceof Error ? cause.message : 'Markdown import failed')
    } finally {
      if (pending.current === captured) {
        pending.current = undefined
        if (gate.isCurrent(captured.intent)) setImporting(false)
      }
    }
  }
  return { inputRef, onChange, error, importing }
}
