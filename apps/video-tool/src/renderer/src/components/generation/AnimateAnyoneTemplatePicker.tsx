import { useEffect, useRef, useState } from 'react'
import type { AnimateAnyoneTemplateList, AnimateAnyoneTemplateDto } from '../../../../shared/ipc/animateAnyoneResources'
import { getVideoToolApi } from '../../api'
import { FormSelect } from '../FormSelect'

/** Shared Chat/Canvas control. Opening or switching a model never reads remote state, uploads or creates. */
export function AnimateAnyoneTemplatePicker({ modelConfigId, value, onChange, chinese, disabled = false }: Readonly<{
  modelConfigId: string | undefined
  value: string | undefined
  onChange(value: string | undefined): void
  chinese: boolean
  disabled?: boolean
}>) {
  const [list, setList] = useState<AnimateAnyoneTemplateList>()
  const [name, setName] = useState(''), [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [forgetting, setForgetting] = useState<string>()
  const epoch = useRef(0), active = useRef(false), current = useRef(modelConfigId), selectedRef = useRef(value)
  selectedRef.current = value
  if (current.current !== modelConfigId) { current.current = modelConfigId; epoch.current++; active.current = false }
  useEffect(() => {
    setList(undefined); setBusy(false); setNotice(''); setForgetting(undefined); setConsent(false)
    return () => { epoch.current++; active.current = false }
  }, [modelConfigId])
  const t = (zh: string, en: string) => chinese ? zh : en
  const state = (row: AnimateAnyoneTemplateDto): string => ({
    preparing: t('准备中', 'Preparing'), submitted: t('已提交', 'Submitted'), processing: t('处理中', 'Processing'),
    ready: t('可用', 'Ready'), failed: t('失败', 'Failed'), submission_unknown: t('受理未知，请勿重复创建', 'Acceptance unknown; do not create again'),
    unavailable: t('远端任务未知', 'Remote task unknown'),
  })[row.state]
  const run = async (action: 'list' | 'create' | 'refresh' | 'forget', receiptId?: string) => {
    if (!modelConfigId || disabled || active.current || (action !== 'list' && !list)) return
    if (action === 'create' && (!consent || !name.trim())) return
    const ticket = ++epoch.current
    active.current = true; setBusy(true); setNotice('')
    try {
      const api = getVideoToolApi()
      if (!api) throw new Error('Desktop unavailable')
      const request = { modelConfigId, expectedScope: list?.scope ?? '', receiptId: receiptId ?? '' }
      const result = action === 'list' ? await api.listAnimateAnyoneTemplates({ modelConfigId })
        : action === 'create' ? await api.createAnimateAnyoneTemplate({ modelConfigId, expectedScope: list!.scope,
            requestId: crypto.randomUUID(), name: name.trim(), consentConfirmed: true })
        : action === 'refresh' ? await api.refreshAnimateAnyoneTemplate(request)
        : await api.forgetAnimateAnyoneTemplate({ ...request, confirmed: true })
      if (ticket !== epoch.current) return
      setList(result); setForgetting(undefined)
      if (action === 'forget' && selectedRef.current === receiptId) onChange(undefined)
      if (action === 'create') setConsent(false)
      if (!result.resources.length) setNotice(t('当前账号没有本地模板回执。', 'No local template receipts for this account.'))
    } catch {
      if (ticket !== epoch.current) return
      setNotice(t('操作未完成或受理状态未知。先重新读取回执；已有任务只能刷新，不要重复创建。请同时检查北京地域、账号及公开对象存储。',
        'The operation failed or acceptance is unknown. Read receipts first; refresh known tasks instead of creating again. Check the Beijing region, account and public storage.'))
      // Recover the local receipt only. This is not a second submit or a remote query.
      try {
        const api = getVideoToolApi()
        const local = await api?.listAnimateAnyoneTemplates({ modelConfigId })
        if (ticket === epoch.current && local) setList(local)
      } catch { /* Preserve draft and the original safe error. */ }
    } finally {
      if (ticket === epoch.current) { active.current = false; setBusy(false) }
    }
  }
  const selected = list?.resources.find(row => row.receiptId === value)
  return <div className="video-service-parameter-controls">
    <button type="button" disabled={disabled || busy || !modelConfigId} onClick={() => void run('list')}>
      {busy ? t('处理中…', 'Working…') : t('读取动作模板', 'Read action templates')}
    </button>
    <label>{t('动作模板', 'Action template')}
      <FormSelect aria-label={t('动作模板', 'Action template')} disabled={disabled || busy || !list} value={value ?? ''}
        onChange={event => onChange(event.currentTarget.value || undefined)}>
        <option value="">{t('请选择已就绪模板', 'Choose a ready template')}</option>
        {value && !selected ? <option value={value} disabled>{t('已保存模板尚未验证', 'Saved template not verified')}</option> : null}
        {list?.resources.map(row => <option key={row.receiptId} value={row.receiptId} disabled={row.state !== 'ready'}>
          {row.name} · {state(row)} · {row.durationSeconds.toFixed(1)}s
        </option>)}
      </FormSelect>
    </label>
    {value ? <button type="button" disabled={disabled || busy} onClick={() => onChange(undefined)}>{t('移除模板引用', 'Remove template reference')}</button> : null}
    {list?.resources.map(row => <div key={row.receiptId}>
      <span>{row.name} · {state(row)}</span>
      {row.canRefresh ? <button type="button" disabled={disabled || busy} onClick={() => void run('refresh', row.receiptId)}>{t('刷新任务', 'Refresh task')}</button> : null}
      {row.canForget ? <button type="button" disabled={disabled || busy} onClick={() => setForgetting(row.receiptId)}>{t('隐藏本地回执', 'Hide local receipt')}</button> : null}
      {forgetting === row.receiptId ? <div role="group" aria-label={t('确认隐藏', 'Confirm hide')}>
        <p>{t('只隐藏本地回执，不删除远端模板、停止任务或退款。已保存的生成引用可能失效。', 'Only hides the local receipt. It does not delete the remote template, stop a task or refund charges. Saved generation references may become unavailable.')}</p>
        <button type="button" disabled={disabled || busy} onClick={() => void run('forget', row.receiptId)}>{t('确认隐藏', 'Confirm hide')}</button>
        <button type="button" disabled={disabled || busy} onClick={() => setForgetting(undefined)}>{t('取消', 'Cancel')}</button>
      </div> : null}
    </div>)}
    <label>{t('新模板名称', 'New template name')}<input aria-label={t('新模板名称', 'New template name')} value={name} maxLength={100}
      disabled={disabled || busy} onChange={event => setName(event.target.value)} /></label>
    <p>{t('动作视频：MP4/AVI/MOV，2–60秒，200–2048px，至少24fps，H.264/H.265，不超过200MB；单人全身无遮挡。',
      'Motion video: MP4/AVI/MOV, 2–60 seconds, 200–2048px, at least 24fps, H.264/H.265, up to 200MB; one unobscured full-body subject.')}</p>
    <label><input type="checkbox" checked={consent} disabled={disabled || busy} onChange={event => setConsent(event.target.checked)} />
      {t('我有权使用该视频及声音，同意上传至公开对象存储并交给百炼创建模板（可能计费）；模板保留源视频声音。',
        'I have rights to the video and audio and agree to upload to public storage and Bailian for template creation (may incur charges). Templates preserve source audio.')}
    </label>
    <button type="button" disabled={disabled || busy || !modelConfigId || !list || !consent || !name.trim()}
      onClick={() => void run('create')}>{t('选择视频并创建模板', 'Choose video and create template')}</button>
    <small>{t('仅北京地域。读取为本地操作，刷新只查询已知任务。创建不会自动生成视频；人物图检测仅在生成时执行。',
      'Beijing region only. Read is local; Refresh queries known tasks only. Creation never starts video generation. Portrait detection runs only when generating.')}</small>
    {notice ? <p role="status">{notice}</p> : null}
  </div>
}
