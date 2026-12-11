import { type ReactNode, useRef, useState } from 'react'
import { Check, Play, Plus, Settings } from 'lucide-react'
import type { CreativeInputReference, CreativeReadiness, CreativeRequest, CreativeSession } from '../../../../shared/creative/contracts'
import { ActionMenu } from '../../components/ActionMenu'
import { SelectMenu } from '../../components/SelectMenu'
import { ChatComposerShell } from '../../components/generation/ChatComposerShell'
import { ComposerPrompt, ComposerSubmit, MediaComposer } from '../../components/generation/MediaComposer'
import { creativeRuntimePhaseLabel, creativeRuntimeStateLabel, creativeSetupErrors } from './creativeRuntimePresentation'
import { CreativeInputReferences } from './CreativeReferenceChips'
import { creativeTransferHasFiles } from './creativeComposerImport'
import './creative-composer.css'

export function creativeEnterSends(event: Readonly<{ key: string; shiftKey: boolean; keyCode: number; nativeEvent: { isComposing: boolean } }>, composing: boolean): boolean {
  return event.key === 'Enter' && !event.shiftKey && !composing && !event.nativeEvent.isComposing && event.keyCode !== 229
}

export const creativeModelStateLabel = (state: string, language: 'zh' | 'en') => {
  const values: Record<string, readonly [string, string]> = { missing: ['未选择模型', 'Choose a model'], unavailable: ['配置不可用', 'Configuration unavailable'], unsupported: ['协议未适配', 'Protocol unsupported'], untested: ['工具未测试', 'Tools untested'], retest_required: ['需要重新测试', 'Retest required'], ready: ['可用', 'Ready'] }
  return values[state]?.[language === 'zh' ? 0 : 1] ?? state
}

export function CreativeReadinessCard({ readiness, language, busy, onAction, onOpenSettings }: Readonly<{ readiness: CreativeReadiness | undefined; language: 'zh' | 'en'; busy: boolean; onAction: (request: CreativeRequest) => Promise<unknown>; onOpenSettings: () => void }>) {
  // A pending read does not establish that the runtime or model needs setup.
  if (!readiness) return null
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const state = readiness.runtime.state, runtimeReady = state === 'ready', effectiveModel = readiness.effectiveModel
  const setupBlockers = creativeSetupErrors(readiness)
  if (runtimeReady && readiness?.model.state === 'ready' && setupBlockers.length === 0) return null
  const phase = creativeRuntimePhaseLabel(readiness.runtime.phase, language)
  return <section className="creative-readiness" aria-label={c('完成助手设置', 'Complete assistant setup')} data-runtime-state={state ?? 'checking'}>
    <strong>{c('完成助手设置', 'Complete assistant setup')}</strong>
    <div className="creative-readiness-step"><span>{runtimeReady ? <Check size={15} /> : <Settings size={15} />}{creativeRuntimeStateLabel(state, language)}</span>{!runtimeReady && !['checking', 'installing', 'unsupported'].includes(state ?? 'checking') ? <button type="button" disabled={busy} onClick={() => { void onAction({ type: 'runtimeCheck', action: 'repair' }).catch(() => {}) }}>{state === 'missing' ? c('安装助手环境', 'Install assistant environment') : c('修复助手环境', 'Repair assistant environment')}</button> : null}</div>
    {phase && !runtimeReady ? <small><output>{phase}</output></small> : null}
    {state === 'installing' ? <button type="button" onClick={() => { void onAction({ type: 'cancelRuntimeInstall' }).catch(() => {}) }}>{c('取消安装', 'Cancel installation')}</button> : null}
    <div className="creative-readiness-step"><span>{readiness?.effectiveModel?.label ?? c('选择默认文本模型', 'Choose a default text model')} · {creativeModelStateLabel(readiness?.model.state ?? 'missing', language)}</span>{effectiveModel && ['untested', 'retest_required'].includes(readiness.model.state) ? <button type="button" disabled={busy || !runtimeReady} onClick={() => { void onAction({ type: 'testAgentModel', modelId: effectiveModel.modelConfigId }).catch(() => {}) }}>{c('测试此模型工具能力', 'Test this model’s tools')}</button> : <button type="button" onClick={onOpenSettings}>{c('前往设置', 'Open settings')}</button>}</div>
    {setupBlockers.map(blocker => <p className="creative-readiness-reason" key={blocker.code}>{language === 'zh' ? blocker.messageZh : blocker.messageEn}</p>)}
    {readiness?.effectiveModel && ['untested', 'retest_required'].includes(readiness.model.state) ? <small>{c('测试会发送真实请求，可能产生费用。', 'Testing sends real requests and may incur charges.')}</small> : null}
  </section>
}

type ComposerProps = Readonly<{
  session: CreativeSession; readiness: CreativeReadiness | undefined; draft: string; language: 'zh' | 'en'; busy: boolean; submitting: boolean
  context: readonly CreativeInputReference[]; onRemoveContext: (index: number) => void
  onPreviewReference?: (reference: CreativeInputReference) => void
  onImportFiles?: (files: readonly File[]) => Promise<void>
  projectSlot?: ReactNode
  addSlot?: ReactNode | ((pickFiles: () => void) => ReactNode)
  onDraft: (text: string) => void; onSend: () => Promise<void>; onModel: (modelId: string) => void
  onAdd: (kind: 'file' | 'library_entry' | 'object' | 'extension') => void | Promise<void>
  onControl: (action: 'stop' | 'resume' | 'pause') => void; onOpenSettings: () => void
  onComposition: (active: boolean, text?: string) => void
}>

export function CreativeComposer(props: ComposerProps) {
  const c = (zh: string, en: string) => props.language === 'zh' ? zh : en
  const composing = useRef(false), prompt = useRef<HTMLTextAreaElement>(null)
  const importInFlight = useRef(new Map<string, symbol>())
  type ImportState = 'importing' | 'pending' | 'failed' | 'scope_changed' | 'limit'
  const [importStates, setImportStates] = useState<ReadonlyMap<string, ImportState>>(() => new Map())
  const importState = importStates.get(props.session.id)
  const importing = importState === 'importing'
  const importError = importState === 'pending'
    ? c('附件仍在导入，请到素材库核对原任务，无需再次导入。', 'Attachments are still importing. Check the original task in the library without importing again.')
    : importState === 'failed'
      ? c('有附件未能添加。草稿已保留；请先到素材库核对原导入，再选取需要的素材。', 'Some attachments could not be added. Your draft is kept. Check the original import in the library before selecting assets.')
      : importState === 'scope_changed'
        ? c('导入期间会话已切换，附件未自动添加。请先到素材库核对原导入，无需重新导入。', 'The chat changed during import, so attachments were not added automatically. Check the original import in the library before importing again.')
        : importState === 'limit'
          ? c('草稿最多保留 50 个引用；其余成功导入的文件仍在素材库。', 'A draft can hold 50 references. The other imported files remain in the library.')
          : undefined
  const canImport = Boolean(props.onImportFiles) && props.session.value.lifecycle !== 'archived'
  const startImport = (run: () => void | Promise<void>) => {
    const sessionId = props.session.id
    if (props.session.value.lifecycle === 'archived' || importInFlight.current.has(sessionId)) return
    const operation = Symbol()
    importInFlight.current.set(sessionId, operation)
    const setState = (state?: ImportState) => setImportStates(current => {
      const next = new Map(current)
      if (state) next.set(sessionId, state)
      else next.delete(sessionId)
      return next
    })
    const settle = (state?: ImportState) => {
      if (importInFlight.current.get(sessionId) !== operation) return
      importInFlight.current.delete(sessionId)
      setState(state)
    }
    setState('importing')
    try {
      void Promise.resolve(run()).then(() => settle(), (cause: unknown) => {
        const code = cause instanceof Error ? cause.message : undefined
        settle(code === 'creative_attachment_pending' ? 'pending' : code === 'creative_attachment_scope_changed' ? 'scope_changed' : code === 'creative_attachment_limit' ? 'limit' : 'failed')
      })
    } catch {
      settle('failed')
    }
  }
  const pickFiles = () => startImport(() => props.onAdd('file'))
  const importFiles = (files: File[]) => {
    const run = props.onImportFiles
    if (canImport && run && files.length) startImport(() => run(files))
  }
  const state = props.readiness?.run.state ?? 'idle'
  const running = ['running', 'waiting_tool', 'waiting_media'].includes(state), unknown = ['interrupted', 'reconciliation_required'].includes(state), paused = state === 'paused'
  const controls = props.readiness?.controls
  // New Main snapshots publish capabilities. The legacy branch is kept only
  // for saved/older snapshots while the owning session is being refreshed.
  const canStop = controls?.canStop ?? (running || state === 'submitting' || state === 'waiting_user')
  const canQueue = controls?.canQueue ?? (running || state === 'queued')
  const canStart = controls?.canStart ?? ['idle', 'completed', 'failed', 'failed_before_submit'].includes(state)
  const canResume = controls?.canResume ?? (paused || state === 'queued')
  // Admitting the next input does not replace the state or controls of a live turn.
  const sending = props.submitting || state === 'stopping' || !controls && state === 'submitting'
  const acceptsInput = canStart || canQueue
  const valid = !!props.draft.trim() && !!props.readiness && (controls ? acceptsInput : props.readiness.canSubmit) && props.session.value.lifecycle !== 'archived'
  const submitDisabled = !valid || sending || importing || !acceptsInput || (!canStop && !canQueue && props.busy)
  const submit = () => { if (acceptsInput && !submitDisabled && !composing.current && !importInFlight.current.has(props.session.id)) void props.onSend().catch(() => {}) }
  const options = props.readiness?.models.map(model => ({ value: model.modelConfigId, label: model.label, menuLabel: `${model.label} · ${creativeModelStateLabel(model.state, props.language)}`, group: model.providerLabel, disabled: ['unavailable', 'unsupported'].includes(model.state), disabledReason: creativeModelStateLabel(model.state, props.language) })) ?? []
  const readinessReason = props.session.value.lifecycle === 'archived' ? c('会话已归档', 'Chat archived')
    : !props.readiness ? c('正在读取此会话的就绪状态', 'Reading this chat’s readiness')
    : controls?.reason ? controls.reason[props.language === 'zh' ? 'messageZh' : 'messageEn']
    : !props.readiness.canSubmit && !controls ? props.readiness.blockers[0]?.[props.language === 'zh' ? 'messageZh' : 'messageEn']
    : undefined
  const admissionReason = state === 'stopping' ? c('正在停止此会话', 'Stopping this chat') : sending ? c('正在受理本次输入', 'Admitting this input') : props.busy && !running && state !== 'queued' ? c('请等待当前操作完成', 'Wait for the current action to finish') : undefined
  const disabledReason = (importing ? c('正在添加附件', 'Adding attachments') : undefined) ?? readinessReason ?? admissionReason ?? (!props.draft.trim() ? c('输入创作需求', 'Enter a creative request') : undefined)
  const queueResumeDisabled = !canResume || !props.readiness?.canSubmit && !controls || props.session.value.lifecycle === 'archived' || sending || props.busy
  // Main intentionally marks paused chats unable to submit; resume instead uses
  // its real blockers, without treating pause itself as a readiness failure.
  const pausedResumeDisabled = !props.readiness || !canResume || !controls && props.readiness.blockers.length > 0 || props.session.value.lifecycle === 'archived' || sending || props.busy
  const references = <CreativeInputReferences references={props.context} language={props.language} onPreview={props.onPreviewReference} onRemove={index => { props.onRemoveContext(index); prompt.current?.focus({ preventScroll: true }) }} />
  const primaryLabel = props.submitting || state === 'submitting' ? c('提交中…', 'Submitting…') : state === 'stopping' ? c('正在停止…', 'Stopping…') : state === 'failed_before_submit' ? c('重试', 'Retry') : c('发送', 'Send')
  return <form className="creative-composer" data-testid="creative-composer" data-session-id={props.session.id} data-run-state={state} data-submitting={props.submitting || undefined} onSubmit={event => { event.preventDefault(); submit() }}
    onDragOver={event => {
      if (!canImport || !creativeTransferHasFiles(event.dataTransfer)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = importing ? 'none' : 'copy'
    }}
    onDrop={event => {
      if (!canImport || !creativeTransferHasFiles(event.dataTransfer)) return
      event.preventDefault()
      event.stopPropagation()
      importFiles(Array.from(event.dataTransfer.files))
    }}
  >
    {importing ? <output className="creative-composer-status">{c('正在添加附件…', 'Adding attachments…')}</output> : null}
    {importError ? <div className="creative-error creative-composer-error" role="alert">{importError}</div> : null}
    <ChatComposerShell mediaKind="text">
      <MediaComposer
        variant="chat"
        topContent={references}
        prompt={<ComposerPrompt
          ref={prompt}
          aria-label={c('创作需求', 'Creative request')}
          title={c('Enter 或 Ctrl+Enter 发送，Shift+Enter 换行', 'Enter or Ctrl+Enter to send; Shift+Enter for a new line')}
          placeholder={c('描述你的想法，或要求制作画板、分镜、动画…', 'Share an idea, or ask for a canvas, storyboard or animation…')}
          value={props.draft}
          onCompositionStart={() => { composing.current = true; props.onComposition(true) }}
          onCompositionEnd={event => { composing.current = false; props.onComposition(false, event.currentTarget.value) }}
          onPaste={event => {
            if (!canImport || composing.current || !event.clipboardData.files.length) return
            event.preventDefault()
            importFiles(Array.from(event.clipboardData.files))
          }}
          onChange={event => props.onDraft(event.target.value)}
          onInput={event => props.onDraft(event.currentTarget.value)}
          onKeyDown={event => { if (creativeEnterSends(event, composing.current) && acceptsInput) { event.preventDefault(); submit() } }}
        />}
        identity={<>
          {props.projectSlot}
          {typeof props.addSlot === 'function' ? props.addSlot(pickFiles) : props.addSlot ?? <ActionMenu iconOnly label={c('添加', 'Add')} icon={<Plus size={16} />} items={[{ id: 'file', label: c('添加本地文件', 'Add local files'), onSelect: pickFiles }, { id: 'library', label: c('选择素材', 'Choose assets'), onSelect: () => { void props.onAdd('library_entry') } }, { id: 'work', label: c('引用已有作品', 'Reference existing work'), onSelect: () => { void props.onAdd('object') } }, { id: 'extension', label: c('使用扩展', 'Use extension'), onSelect: () => { void props.onAdd('extension') } }]} />}
          <SelectMenu className="media-composer__choice creative-composer-model" menuClassName="media-composer__menu media-composer__menu--model" appearance="text" ariaLabel={c('会话模型', 'Chat model')} searchLabel={c('搜索模型与厂商', 'Search models and providers')} value={props.session.value.modelId ?? ''} displayValue={props.readiness ? props.readiness.effectiveModel?.label ?? c('选择文本模型', 'Choose text model') : c('读取模型…', 'Loading model…')} disabled={!props.readiness} options={[{ value: '', label: `${c('继承默认', 'Use default')}${props.readiness?.effectiveModel && props.readiness.effectiveModel.source !== 'session' ? ` · ${props.readiness.effectiveModel.label}` : ''}` }, ...options]} onChange={props.onModel} />
        </>}
        parameters={running && canStop ? <ActionMenu iconOnly label={c('当前会话运行菜单', 'Chat run menu')} items={[{ id: 'pause', label: c('暂停此会话', 'Pause this chat'), onSelect: () => props.onControl('pause') }]} /> : canResume ? <ActionMenu iconOnly label={paused ? c('暂停会话菜单', 'Paused chat menu') : c('队列菜单', 'Queue menu')} items={[{ id: 'stop', label: state === 'queued' ? c('停止队列', 'Stop queue') : c('停止此会话', 'Stop this chat'), onSelect: () => props.onControl('stop') }]} /> : null}
        submit={<div className="creative-composer-submit">
          {canStop ? <>
            <ComposerSubmit label={c('停止此会话', 'Stop this chat')} status="cancel" onClick={() => props.onControl('stop')} />
            {canQueue && props.draft.trim() ? <ComposerSubmit type="submit" label={c('加入队列', 'Queue input')} status={props.submitting ? 'busy' : 'run'} icon={props.submitting ? undefined : <Plus size={16} />} disabled={submitDisabled} reason={disabledReason} /> : null}
          </> : state === 'queued' && canResume ? <>
            <ComposerSubmit label={c('继续队列', 'Continue queue')} icon={<Play size={16} />} disabled={queueResumeDisabled} reason={readinessReason ?? admissionReason} onClick={() => { if (!queueResumeDisabled) props.onControl('resume') }} />
            {props.draft.trim() ? <ComposerSubmit type="submit" label={c('加入队列', 'Queue input')} status={props.submitting ? 'busy' : 'run'} icon={props.submitting ? undefined : <Plus size={16} />} disabled={submitDisabled} reason={disabledReason} /> : null}
          </>
            : paused && canResume ? <ComposerSubmit label={c('继续此会话', 'Continue chat')} icon={<Play size={16} />} disabled={pausedResumeDisabled} reason={readinessReason ?? admissionReason} onClick={() => { if (!pausedResumeDisabled) props.onControl('resume') }} />
              : canQueue ? <ComposerSubmit type="submit" label={c('加入队列', 'Queue input')} status={props.submitting ? 'busy' : 'run'} icon={props.submitting ? undefined : <Plus size={16} />} disabled={submitDisabled} reason={disabledReason} />
                : !canStart && (unknown || state === 'waiting_user') ? null
                : <ComposerSubmit type="submit" label={primaryLabel} status={sending ? 'busy' : state === 'failed_before_submit' ? 'retry' : 'run'} disabled={submitDisabled} reason={disabledReason} />}
        </div>}
      />
    </ChatComposerShell>
  </form>
}

export { CreativeQueueCard, CreativeWithdrawnInputCard } from './CreativeInputQueue'
