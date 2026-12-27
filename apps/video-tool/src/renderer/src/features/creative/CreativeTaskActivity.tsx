import { useState, type ComponentProps, type ReactNode } from 'react'
import type { VideoToolApi } from '../../../../shared/video'
import { CreativeWorkCard } from './CreativeWorkCard'
import { CreativeInputReferences } from './CreativeReferenceChips'
import { CreativeArtifactLocator } from './CreativeArtifactLocator'
import { creativeLinkTarget, creativeObjectIdentity, type CreativeObjectOpener } from './creativeObjectNavigation'
import type { CanvasIntentReceipt } from '../../../../shared/creative/canvasIntent'
import type { CreativeInputReference, CreativeMessage, CreativeQueuedInput, CreativeReadiness, CreativeSnapshot } from '../../../../shared/creative/contracts'
import { creativeRoleLabel, creativeRunStatusLabel, creativeWorkStatusLabel } from './creativeActivityLabel'
import { canvasIntentLabels } from './CreativeCanvasIntents'

export type SessionActivity = {
  run: CreativeReadiness['run'] | undefined
  messages: readonly CreativeMessage[]
  queue: readonly CreativeQueuedInput[]
  work: CreativeSnapshot['work']
  receipts: readonly CanvasIntentReceipt[]
  links: CreativeSnapshot['links']
  onControl: ComponentProps<typeof CreativeWorkCard>['onControl']
  onPreview: (reference: CreativeInputReference) => void
}

export function CreativeTaskActivity({ activity, language, empty, api, projectId, onOpen, tools }: {
  api: VideoToolApi
  projectId: string
  onOpen: CreativeObjectOpener
  tools: ReactNode
  activity: SessionActivity
  language: 'zh' | 'en'
  empty: boolean
}) {
  const [expanded,setExpanded] = useState(false)
  const { run, messages, queue, work, receipts } = activity
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const index = language === 'zh' ? 0 : 1
  const request = run?.turnId ? messages.find(message => message.role === 'user' && message.turnId === run.turnId) : undefined
  const main = run && (run.outcome || run.state !== 'idle' && (run.state !== 'queued' || !queue.length))
  const finished = (state: unknown) => ['succeeded', 'failed', 'cancelled', 'rejected'].includes(String(state))
  const agents = [...work].sort((a, b) => Number(finished(a.value.state)) - Number(finished(b.value.state)) || b.updatedAt.localeCompare(a.updatedAt))
  const media = [...receipts].reverse().sort((a, b) => Number(finished(a.state)) - Number(finished(b.state)))
  const sources = new Map<string, CreativeInputReference>()
  const results = new Map<string, NonNullable<CreativeMessage['refs']>[number]>()
  const answers = []
  for (const message of messages) {
    if (message.role === 'user') {
      for (const ref of message.inputReferences ?? []) if (ref.kind !== 'extension') sources.set(JSON.stringify(ref), ref)
    } else if (message.role === 'assistant') {
      for (const target of message.refs ?? []) results.set(creativeObjectIdentity(target), target)
      if (message.status === 'completed' && message.text.trim() && !message.refs?.length) answers.push(message)
    }
  }
  const total=media.length+results.size+answers.length
  const limit=expanded?total:4
  if(empty && !main && !queue.length && !agents.length && !media.length && !answers.length && !results.size && !sources.size && !activity.links.length)
    return <p className="creative-session-tool-feedback">{c('本会话还没有任务。', 'No tasks yet.')}</p>
  return <>
    {(!empty || !!media.length) && <section className="creative-task-group"><h3>{c('使用工具', 'Tools used')}</h3>{tools}</section>}
    {!!agents.length && <section className="creative-task-group"><h3>{c('子 Agent', 'Subagents')}</h3>
      {agents.map(work => {
        const role = String(work.value.role ?? '')
        const name = creativeRoleLabel(role, language)
        return <details key={work.id} className="creative-worker" data-worker-id={work.id}>
          <summary><strong>{name}</strong><span data-work-state={String(work.value.state)}>{creativeWorkStatusLabel(String(work.value.state), language)}</span></summary>
          <CreativeWorkCard expandedAgent work={work} language={language} onControl={activity.onControl}/>
        </details>
      })}
    </section>}
    {(sources.size>0 || !!activity.links.length) && <section className="creative-task-group"><h3>{c('来源（项目素材）', 'Sources (project assets)')}</h3>
      <CreativeInputReferences references={[...sources.values()]} language={language} onPreview={activity.onPreview}/>
      {activity.links.map(link => <CreativeArtifactLocator key={link.id} api={api} projectId={projectId} target={creativeLinkTarget(link)} language={language} onOpen={onOpen}/>)}
    </section>}
    {(main || !!queue.length || !!media.length || !!answers.length || !!results.size) && <section className="creative-task-group"><h3>{c('会话结果', 'Chat results')}</h3>
      <div className="creative-task-activity">
        {main && !media.length && <article title={request?.text}>
          <strong>{c('创作助手', 'Creative Assistant')}</strong>
          <span data-work-state={run.outcome === 'stopped' ? 'cancelled' : run.state}>{run.outcome === 'stopped' ? c('已停止', 'Stopped') : creativeRunStatusLabel(run.state, language)}</span>
        </article>}
        {queue.map(input => <article key={input.operationId} title={input.text}>
          <strong>{input.text}</strong><span>{creativeRunStatusLabel('queued', language)}</span>
        </article>)}
        {media.slice(0,limit).map(row => <button type="button" key={row.operationId} title={[row.modelLabel,row.prompt,c('在画板定位','Show on canvas')].filter(Boolean).join(' · ')}
          onClick={() => onOpen('canvas_node', row.nodeId, projectId, { kind:'canvas_node', id:row.nodeId, parentId:row.workflowId, workspaceItemId:row.boardId, revision:row.workflowRevision })}>
          <strong>{row.kind === 'image' ? c('图片', 'Image') : c('视频', 'Video')} · {row.prompt}</strong>
          <span data-work-state={row.state}>{canvasIntentLabels[row.state][index]}{row.state === 'running' && row.progress !== undefined ? ' ' + row.progress + '%' : ''}</span>
        </button>)}
      </div>
      {[...results].reverse().slice(0,Math.max(0,limit-media.length)).map(([id, target]) => <CreativeArtifactLocator key={id} api={api} projectId={projectId} target={target} language={language} onOpen={onOpen}/>)}
      {answers.reverse().slice(0,Math.max(0,limit-media.length-results.size)).map(answer => <details key={answer.id} className="creative-answer-result"><summary>{answer.text.slice(0, 45)}{answer.text.length > 45 ? '…' : ''}</summary><p>{answer.text}</p></details>)}
      {total>4 && <button type="button" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>{expanded?c('收起','Show less'):c(`查看全部 ${total} 项`,`Show all ${total}`)}</button>}
    </section>}
  </>
}
