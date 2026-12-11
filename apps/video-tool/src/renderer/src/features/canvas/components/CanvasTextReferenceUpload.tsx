import { sanitizeTextAttachments, textGenerationInputLimits, type WorkflowTextGenerationAttachment, type WorkflowTextGenerationNode } from '@hoodmagic/video-core'
import { FilePlus2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { getVideoToolApi } from '../../../api'
import { attachmentKindForFile } from '../../../components/workflow/TextGenerationAttachmentControls'
import { useUploadIntent } from '../../../components/workflow/useUploadIntent'
import { useWorkflowNodeActions } from '../../../components/workflow/workflowNodeActions'
import './canvas-text-reference-upload.css'

/** References are saved in the draft; header upload continues to edit the body. */
export function CanvasTextReferenceUpload({ node, disabled, flushWorkflow, onBusy, onError }: {
  node: WorkflowTextGenerationNode
  disabled: boolean
  flushWorkflow?: () => Promise<unknown>
  onBusy(value: boolean): void
  onError(message: string): void
}) {
  const actions = useWorkflowNodeActions(node.id)
  const input = useRef<HTMLInputElement>(null)
  const context = JSON.stringify([actions.workflow.id, node.id, node.data.modelConfigId])
  const gate = useUploadIntent(context)
  const latest = useRef({ node, disabled, actions })
  latest.current = { node, disabled, actions }
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const label = actions.language === 'zh' ? '上传参考文件' : 'Upload reference files'
  useEffect(() => { pending.current = false; setBusy(false); onBusy(false); return () => { onBusy(false) } }, [context, onBusy])
  return <>
    <button type="button" className="canvas-text-reference-upload" aria-label={label} title={label}
      disabled={disabled || busy} onClick={() => { if (input.current) { input.current.value = ''; input.current.click() } }}>
      <FilePlus2 size={16} aria-hidden />
    </button>
    <input ref={input} type="file" hidden multiple aria-label={label}
      accept="image/*,video/*,audio/*,.md,.markdown,.txt,.doc,.docx,.pdf,.xlsx,.csv,.tsv"
      onChange={event => {
        const files = Array.from(event.currentTarget.files ?? [])
        event.currentTarget.value = ''
        if (!files.length || pending.current || latest.current.disabled) return
        const captured = gate.capture()
        pending.current = true; setBusy(true); onBusy(true)
        void (async () => {
          try {
            const api = getVideoToolApi()
            if (!api) throw Error('文件导入不可用 / File import unavailable')
            if (files.length + (latest.current.node.data.attachments?.length ?? 0) > textGenerationInputLimits.maxAttachments)
              throw Error('参考素材最多 16 份 / At most 16 references')
            const imported: WorkflowTextGenerationAttachment[] = []
            for (const file of files) {
              const kind = attachmentKindForFile(file)
              if (!kind) throw Error('不支持的参考文件格式 / Unsupported reference file')
              const bytes = new Uint8Array(await file.arrayBuffer())
              if (!gate.isCurrent(captured) || latest.current.disabled) return
              imported.push(await api.importTextGenerationInput({ kind, name: file.name, bytes, ...(file.type ? { mimeType: file.type } : {}) }))
            }
            if (!gate.isCurrent(captured) || latest.current.disabled) return
            const combined = [...(latest.current.node.data.attachments ?? []), ...imported]
            const seen = new Set<string>()
            const attachments = combined.filter(value => { const key = `${value.kind}:${value.inputId}`; if (seen.has(key)) return false; seen.add(key); return true })
            if (!sanitizeTextAttachments(attachments)) throw Error('参考文件超出限制 / Reference files exceed limits')
            await latest.current.actions.onUpdateText?.(latest.current.node.id, { attachments })
            await flushWorkflow?.()
          } catch (cause) {
            if (gate.isCurrent(captured)) onError(cause instanceof Error ? cause.message : '文件导入失败 / File import failed')
          } finally { if (gate.isCurrent(captured)) { pending.current = false; setBusy(false); onBusy(false) } }
        })()
      }} />
  </>
}
