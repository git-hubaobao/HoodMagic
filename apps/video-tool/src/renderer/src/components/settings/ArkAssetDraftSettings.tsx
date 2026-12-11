import { useEffect, useId, useRef, useState } from 'react'

import type {
  ArkAssetDraftApi,
  ArkAssetDraftDto,
  ArkAssetDraftRequest,
  ArkAssetDraftSnapshot,
  ArkAssetMediaKind,
} from '../../../../shared/ipc/arkAssetDrafts'

const emptySnapshot: ArkAssetDraftSnapshot = { models: [], drafts: [], selectedDraftId: null }

/** A local account-bound notebook only. Nothing here is a generation input. */
export function ArkAssetDraftSettings({
  api,
  chinese = true,
}: {
  api: ArkAssetDraftApi
  chinese?: boolean
}) {
  const t = (zh: string, en: string) => chinese ? zh : en
  const [models, setModels] = useState<ArkAssetDraftSnapshot['models']>([])
  const [snapshot, setSnapshot] = useState(emptySnapshot)
  const [model, setModel] = useState('')
  const [label, setLabel] = useState('')
  const [assetUri, setAssetUri] = useState('')
  const [mediaKind, setMediaKind] = useState<ArkAssetMediaKind>('image')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const epoch = useRef(0)
  const running = useRef(false)
  const helpId = useId()

  const clearDraftView = () => {
    setSnapshot(emptySnapshot)
    setLoaded(false)
    setLabel('')
    setAssetUri('')
    setMediaKind('image')
  }

  useEffect(() => {
    setModels([])
    setModel('')
    setSnapshot(emptySnapshot)
    setLoaded(false)
    setLabel('')
    setAssetUri('')
    setMediaKind('image')
    setBusy(false)
    setFailed(false)
    return () => {
      epoch.current += 1
      running.current = false
    }
  }, [api])

  const changeAccount = (next: string) => {
    epoch.current += 1
    running.current = false
    setBusy(false)
    setFailed(false)
    clearDraftView()
    setModel(next)
  }

  const run = async (request: ArkAssetDraftRequest) => {
    if (running.current) return
    running.current = true
    const requestEpoch = ++epoch.current
    setBusy(true)
    setFailed(false)
    if (request.operation === 'availableModels' || request.operation === 'list') clearDraftView()
    try {
      const next = await api.arkAssetDraftOperation(request)
      if (requestEpoch !== epoch.current) return
      setModels(next.models)
      if (request.operation === 'availableModels') {
        setSnapshot(emptySnapshot)
      } else if (next.models.some(item => item.id === request.modelConfigId)) {
        setSnapshot(next)
        setLoaded(true)
        if (request.operation === 'addLocal') {
          setLabel('')
          setAssetUri('')
        }
      } else {
        clearDraftView()
      }
    } catch {
      if (requestEpoch === epoch.current) setFailed(true)
    } finally {
      if (requestEpoch === epoch.current) {
        running.current = false
        setBusy(false)
      }
    }
  }

  const modelAvailable = models.some(item => item.id === model)
  const canEdit = !!model && modelAvailable && !busy
  const validReference = /^asset:\/\/[A-Za-z0-9][A-Za-z0-9_-]{0,239}$/u.test(assetUri.trim())
  const canSelect = (draft: ArkAssetDraftDto) =>
    draft.status === 'unverified' && draft.executionEligible === false
  const reason = (draft: ArkAssetDraftDto) => {
    if (draft.status === 'stale' || draft.reason === 'account_changed') {
      return t('账号配置已变化，不能选择此旧草稿。', 'The account configuration changed. This stale draft cannot be selected.')
    }
    if (draft.reason === 'imported') {
      return t('导入的本地记录，未核验所属账号或可用性。', 'Imported local record. Account ownership and availability are unverified.')
    }
    return t('HoodMagic 尚未接通官方资产校验。', 'Official asset verification is not connected in HoodMagic yet.')
  }
  const mediaLabel = (kind: ArkAssetMediaKind) => kind === 'image'
    ? t('图片', 'Image')
    : kind === 'video' ? t('视频', 'Video') : t('音频', 'Audio')

  return (
    <details className="settings-resource-panel" aria-busy={busy}>
      <summary>{t('Ark 资产本地草稿', 'Ark local asset drafts')}</summary>
      <p id={helpId}>
        {t(
          '仅保存当前账号的本地记录，不是生成输入。HoodMagic 尚未接通官方资产校验，选择草稿不代表资产已验证或归属已确认。此面板不会联网、上传、注册资产、接受协议或生成内容。',
          'These are local notes for the selected account, not generation inputs. Official asset verification is not connected in HoodMagic yet. Selecting a draft does not verify the asset or establish ownership. This panel never connects online, uploads, registers assets, accepts agreements or generates content.',
        )}
      </p>
      <button type="button" disabled={busy} onClick={() => void run({ operation: 'availableModels' })}>
        {t('读取已配置 Ark 账号', 'Read configured Ark accounts')}
      </button>
      <label>
        {t('Ark 账号及模型', 'Ark account and model')}
        <select value={model} onChange={event => changeAccount(event.target.value)} aria-describedby={helpId}>
          <option value="">{t('选择账号及模型', 'Select account and model')}</option>
          {model && !modelAvailable ? (
            <option value={model} disabled>{t('所选账号配置已不可用', 'Selected account configuration unavailable')}</option>
          ) : null}
          {models.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>
      <button type="button" disabled={!canEdit} onClick={() => void run({ operation: 'list', modelConfigId: model })}>
        {t('读取本地草稿', 'Read local drafts')}
      </button>
      <p>{t('先读取并选择账号，再读取本地草稿；打开面板或选择账号不会发起读取。', 'Read and select an account, then read its local drafts. Opening this panel or selecting an account does not start a read.')}</p>
      <label>
        {t('本地草稿名称', 'Local draft name')}
        <input value={label} maxLength={120} disabled={!canEdit} onChange={event => setLabel(event.target.value)} />
      </label>
      <label>
        {t('资产引用（asset://）', 'Asset reference (asset://)')}
        <input value={assetUri} maxLength={256} disabled={!canEdit} spellCheck={false} autoComplete="off" onChange={event => setAssetUri(event.target.value)} />
      </label>
      <label>
        {t('草稿素材类型', 'Draft media type')}
        <select value={mediaKind} disabled={!canEdit} onChange={event => setMediaKind(event.target.value as ArkAssetMediaKind)}>
          <option value="image">{t('图片', 'Image')}</option>
          <option value="video">{t('视频', 'Video')}</option>
          <option value="audio">{t('音频', 'Audio')}</option>
        </select>
      </label>
      <button type="button" disabled={!canEdit || !label.trim() || !validReference} onClick={() => void run({
        operation: 'addLocal', modelConfigId: model, label: label.trim(), assetUri: assetUri.trim(), mediaKind,
      })}>
        {t('保存本地未验证草稿', 'Save local unverified draft')}
      </button>
      {assetUri && !validReference ? <p>{t('请输入 asset:// 加资产 ID；ID 仅含英文字母、数字、连字符和下划线，并以字母或数字开头。', 'Enter asset:// followed by an ID using letters, numbers, hyphens and underscores, starting with a letter or number.')}</p> : null}
      {busy ? <output aria-live="polite">{t('正在处理本地草稿…', 'Working on local drafts…')}</output> : null}
      {failed ? <p role="alert">{t('本地草稿操作失败，请检查账号配置和输入后重试。', 'The local draft operation failed. Check the account configuration and input before trying again.')}</p> : null}
      {loaded && snapshot.drafts.length === 0 ? <p>{t('此账号暂无本地草稿。', 'No local drafts for this account.')}</p> : null}
      <ul>
        {snapshot.drafts.map(draft => {
          const selected = snapshot.selectedDraftId === draft.draftId && canSelect(draft)
          return (
            <li key={draft.draftId}>
              <span>{draft.label} · {mediaLabel(draft.mediaKind)} · {draft.status === 'stale' ? t('已失效', 'Stale') : t('未验证', 'Unverified')}</span>
              <p>{reason(draft)}</p>
              <input readOnly aria-label={t('已保存的本地资产引用', 'Saved local asset reference')} value={draft.assetUri} />
              <button type="button" disabled={!canEdit || !canSelect(draft) || selected} aria-pressed={selected} onClick={() => {
                if (canSelect(draft)) void run({ operation: 'selectLocal', modelConfigId: model, draftId: draft.draftId })
              }}>
                {selected ? t('已选本地草稿（非生成输入）', 'Selected local draft (not a generation input)') : t('选择本地草稿', 'Select local draft')}
              </button>
              <button type="button" disabled={!canEdit} onClick={() => void run({ operation: 'removeLocal', modelConfigId: model, draftId: draft.draftId })}>
                {t('移除本地记录', 'Remove local record')}
              </button>
            </li>
          )
        })}
      </ul>
      <button type="button" disabled={!canEdit || !snapshot.selectedDraftId} onClick={() => void run({ operation: 'selectLocal', modelConfigId: model, draftId: null })}>
        {t('清除本地选择', 'Clear local selection')}
      </button>
      <p>{t('选择仅保存为本地备注，不会加入 Chat、画板或分镜本。移除仅删除本地记录，不删除远端资产。', 'Selection is saved only as a local note, never added to Chat, Canvas or Storyboard. Removing a record only removes the local note, never the remote asset.')}</p>
    </details>
  )
}
