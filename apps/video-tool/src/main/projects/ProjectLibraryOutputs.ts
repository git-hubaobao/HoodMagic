import { createHash } from 'node:crypto'
import type { CanvasCommandResult } from '@hoodmagic/video-core'
import type { CreativeRecord, CreativeSession, CreativeMutation } from '../../shared/creative/contracts'
import type { CreativeProjectService } from '../creative/CreativeProjectService'
import { managedContentUrl, MAX_WORKBENCH_TEXT_BYTES } from '../workbench/library/ManagedContentStore'
import type { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'

type Output = { title: string; text: string; createdAt: string }
type RecordData = Pick<CreativeRecord, 'kind' | 'projectId' | 'value'> & { updatedAt?: string }

export function projectTexts(projectId: string, records: readonly RecordData[]) {
  const outputs: Output[] = []
  for (const record of records) {
    if (record.projectId !== projectId) continue
    const v = record.value
    const add = (label: string, text: unknown, at?: unknown) => {
      if (typeof text !== 'string' || !text.trim() || text.includes('\0') || Buffer.byteLength(text) > MAX_WORKBENCH_TEXT_BYTES) return
      const title = Array.from((label + ' · ' + text.trim().replace(/^#+\s*/u, '')).replace(/[\p{Cc}\s<>:"/\\|?*]+/gu, ' ').trim()).slice(0, 85).join('')
      const createdAt = typeof at === 'string' && Number.isFinite(Date.parse(at)) ? at : record.updatedAt ?? new Date().toISOString()
      outputs.push({ title, text, createdAt })
    }
    if (record.kind === 'session' && Array.isArray(v.messages)) {
      for (const msg of v.messages as CreativeSession['value']['messages']) {
        if (msg.role === 'assistant' && (!msg.status || msg.status === 'completed')) add(String(v.title || '助手'), msg.text, msg.createdAt)
      }
    }
    if (record.kind === 'document') {
      if (v.documentKind === 'canvas_worker_history') add('画板助手', v.answer, v.finishedAt)
      else if (v.kind !== 'decision' && !v.foreignHistory) add(String(v.title || '项目文档'), v.text)
    }
    if (record.kind !== 'operation') continue
    if (v.phase === 'completed') add('画板助手', v.canvasAnswer, v.inputCompletedAt)
    if (v.kind === 'canvas_semantic_history' && v.phase === 'canvas_applied' && v.action === 'apply') {
      const result = v.result as CanvasCommandResult | undefined
      if (!result?.workflow?.nodes || !Array.isArray(result.changedNodeIds)) continue
      const changed = new Set(result.changedNodeIds)
      for (const node of result.workflow.nodes) {
        if (!changed.has(node.id)) continue
        if (node.type === 'prompt') add(node.data.label || '画板提示词', node.data.text)
        if (node.type === 'text_generation') add('画板文本', node.data.documentText)
      }
    }
  }
  return outputs
}

// A file window has exactly one verified project. Backfill from full records,
// then queue only committed changes. The library serializes publication with
// refresh and checkpoint capture. Never infer an owner from the active tab.
export function bindProjectOutputs(projects: CreativeProjectService, projectId: string, library: WorkbenchLibraryService) {
  const seen = new Set<string>()
  const pending = new Map<string, Output>()
  let backfilled = false
  function enqueue(records: readonly RecordData[]) {
    for (const output of projectTexts(projectId, records)) {
      const id = createHash('sha256').update(output.text).digest('hex') + '.md'
      if (!seen.has(id) && !pending.has(id)) pending.set(id, output)
    }
  }
  library.bindProject(async () => {
    const project = await projects.requireProject(projectId)
    return { id: projectId, title: project.value.title }
  }, async () => {
    if (!backfilled) {
      for (const kind of ['session', 'document', 'operation'] as const) {
        let afterId: string | undefined
        for (;;) {
          const page = await projects.store.workbench({ type: 'creativeList', input: { kind, projectId, limit: 50, ...(afterId ? { afterId } : {}) } })
          enqueue(page)
          if (page.length < 50) break
          afterId = page.at(-1)!.id
        }
      }
      backfilled = true
    }
    for (const [fileId, output] of pending) {
      const source = { kind: 'creative_text' as const, fileId }
      const existing = await projects.store.workbench({ type: 'findSource', input: { source } })
      if (!existing) {
        const content = await library.managed.importText(output.title, output.text, 'markdown')
        if (content.id !== fileId || content.contentKind !== 'text') throw new Error('Unexpected project text identity.')
        await projects.store.workbench({ type: 'syncSources', input: { sources: [{
          source, contentKind: 'text', title: output.title, createdAt: output.createdAt,
          metadata: { availability: 'available', sizeBytes: content.sizeBytes, mimeType: content.mimeType, previewUrl: managedContentUrl(fileId) },
          placements: [{ scope: { kind: 'local' } }],
        }] } })
      }
      seen.add(fileId)
      pending.delete(fileId)
    }
  })
  return projects.observeLibrary((mutations: readonly CreativeMutation[]) => {
    const count = pending.size
    enqueue(mutations)
    if (count !== pending.size || mutations.some(m => m.kind === 'project' && m.id === projectId)) library.projectChanged()
  })
}
