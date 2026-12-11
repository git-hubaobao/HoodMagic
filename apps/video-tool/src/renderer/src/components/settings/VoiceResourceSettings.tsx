import { VoiceCloneForm, type VoiceCloneSourceOption } from './VoiceCloneForm'
import { FormSelect } from '../FormSelect'
import { type JSX, useEffect, useMemo, useRef, useState } from 'react'
import type { VoiceResourceApi, VoiceResourceDto } from '../../../../shared/ipc/voiceResources'
import './voiceResourceSettings.css'

export type VoiceResourceChange = Readonly<{ modelConfigId: string; scope: string }>

export function VoiceResourceSettings({
  api,
  models,
  onChanged,
  language = 'zh',
  sources,
}: Readonly<{
  api: VoiceResourceApi
  language?: 'zh' | 'en'
  sources?: readonly VoiceCloneSourceOption[]
  models: readonly Readonly<{ id: string; label: string; supportsVoiceClone?: boolean }>[]
  onChanged?: (change: VoiceResourceChange) => void | Promise<void>
}>): JSX.Element {
  const copy = (zh: string, en: string): string => language === 'zh' ? zh : en
  const [modelId, setModelId] = useState(models[0]?.id ?? '')
  const [voices, setVoices] = useState<readonly VoiceResourceDto[]>([])
  const [filter, setFilter] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<'' | 'load' | 'operation'>('')
  const generation = useRef(0), flight = useRef(false)
  const [scope, setScope] = useState<string>()
  const [preview, setPreview] = useState<Readonly<{ voiceId: string; url: string }>>()
  const [remoteDelete, setRemoteDelete] = useState<Readonly<{ voiceId: string; label: string; modelConfigId: string; expectedScope: string }>>()
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url) }, [preview])
  const selectedId = models.some((model) => model.id === modelId) ? modelId : (models[0]?.id ?? '')
  const resourceContext = useMemo(() => ({ api, modelId: selectedId }), [api, selectedId])
  const currentResource = useRef(resourceContext); currentResource.current = resourceContext
  useEffect(() => {
    const ticket = ++generation.current
    setVoices([])
    setScope(undefined)
    setPreview(undefined)
    setRemoteDelete(undefined)
    setError('')
    if (!selectedId) return
    setBusy(true)
    void api.getVoiceResourceScope({ modelConfigId: selectedId }).then(async token => { if (ticket === generation.current) setScope(token); return api.listVoiceResources({ modelConfigId: selectedId }) })
      .then((result) => {
        if (ticket === generation.current) setVoices(result)
      })
      .catch(() => {
        if (ticket === generation.current) setError('load')
      })
      .finally(() => {
        if (ticket === generation.current) setBusy(false)
      })
    return () => {
      generation.current += 1
    }
  }, [api, selectedId])

  const perform = async (operation: () => Promise<readonly VoiceResourceDto[]>): Promise<void> => {
    if (busy || flight.current) return
    flight.current = true
    const ticket = generation.current
    setBusy(true)
    setError('')
    try {
      const result = await operation()
      // Main may commit before its response arrives, after this dialog closes.
      // Dismissal ends local UI updates, not a successful scoped resource notification.
      if (!scope || await api.getVoiceResourceScope({ modelConfigId: selectedId }) !== scope ||
        currentResource.current !== resourceContext) return
      if (ticket === generation.current) setVoices(result)
      await onChanged?.({ modelConfigId: selectedId, scope })
    } catch {
      if (ticket === generation.current) {
        setError('operation')
        const current = await api.listVoiceResources({ modelConfigId: selectedId }).catch(() => undefined)
        if (current && ticket === generation.current) setVoices(current)
      }
    } finally {
      flight.current = false
      if (ticket === generation.current) setBusy(false)
    }
  }
  const visible = voices.filter((voice) =>
    `${voice.label} ${voice.voiceId}`.toLowerCase().includes(filter.toLowerCase()),
  )
  return (
    <section className="settings-provider-section voice-resource-settings model-management-section" aria-label={copy('音色管理', 'Voice management')} aria-busy={busy}>
      <header className="voice-resource-heading">
        <div>
          <h3>{copy('音色管理', 'Voice management')}</h3>
        </div>
      </header>
      <div className="settings-field-row">
        <label>
          {copy('语音服务', 'Speech service')}
          <FormSelect
            aria-label={copy('语音服务', 'Speech service')}
            disabled={busy || !models.length}
            value={selectedId}
            onChange={(event) => setModelId(event.currentTarget.value)}
          >
            {!models.length ? <option value="">{copy('请先添加语音合成模型', 'Add a speech synthesis model first')}</option> : null}
            {models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.label}
              </option>
            ))}
          </FormSelect>
        </label>
        <button
          className="secondary-button"
          type="button"
          disabled={busy || !selectedId}
          onClick={() => void perform(() => api.syncVoiceResources({ modelConfigId: selectedId }))}
        >
          {copy('同步音色', 'Sync voices')}
        </button>
      </div>
      {error ? <p role="alert">{error === 'load'
        ? copy('音色列表读取失败，请重试。', 'Could not load voices. Try again.')
        : copy('音色操作未完成。创建状态待确认时请同步音色，不要重复创建。', 'The voice operation did not complete. If creation is unconfirmed, sync voices instead of creating again.')}</p> : null}
      {preview ? <audio aria-label={copy('已有音色样本', 'Existing voice sample')} controls src={preview.url} preload="none" /> : null}
      {remoteDelete ? <div className="voice-resource-delete-confirm"><p>{copy(`永久删除服务端音色“${remoteDelete.label}”不可撤销，可能使已有配方无法再使用此音色。停用按钮仅影响本地选择，不会删除服务端资源。`, `Permanently deleting the remote voice “${remoteDelete.label}” cannot be undone and may prevent existing recipes from using it. Disable only changes local selection and preserves the remote resource.`)}</p><button type="button" className="secondary-button" disabled={busy} onClick={() => setRemoteDelete(undefined)}>{copy('取消删除', 'Cancel deletion')}</button><button type="button" className="secondary-button" disabled={busy || remoteDelete.modelConfigId !== selectedId || remoteDelete.expectedScope !== scope} onClick={() => void perform(async () => { const result = await api.deleteRemoteVoiceResource({ modelConfigId: remoteDelete.modelConfigId, voiceId: remoteDelete.voiceId, expectedScope: remoteDelete.expectedScope, confirmed: true }); setRemoteDelete(undefined); return result })}>{copy('确认永久删除服务端音色', 'Permanently delete remote voice')}</button></div> : null}
      <section className="voice-resource-group voice-resource-library" aria-label={copy('音色列表', 'Voice library')}>
        <h4>{copy('音色列表', 'Voice library')}</h4>
        {voices.length ? (
          <>
            <label>
              {copy('查找音色', 'Find voices')}
              <input aria-label={copy('查找音色', 'Find voices')} value={filter} onChange={(event) => setFilter(event.currentTarget.value)} />
            </label>
            <p>{language === 'zh' ? `${visible.length} 个音色` : `${visible.length} ${visible.length === 1 ? 'voice' : 'voices'}`}</p>
            <div className="voice-resource-list">
              {visible.map((voice) => (
                <div className="settings-field-row" key={voice.voiceId}>
                  <span>
                    {voice.label} ·{' '}
                    {voice.kind === 'system' ? copy('系统音色', 'System voice') : voice.kind === 'cloned' ? copy('复刻音色', 'Cloned voice') : copy('设计音色', 'Designed voice')}
                    {voice.state === 'unavailable'
                      ? copy(' · 当前不可用', ' · Unavailable')
                      : voice.state === 'creating'
                        ? copy(' · 创建中', ' · Creating')
                        : voice.state === 'failed'
                          ? copy(' · 创建失败', ' · Creation failed')
                          : voice.state === 'submission_unknown'
                            ? copy(' · 状态待确认，请同步音色', ' · Unconfirmed; sync voices')
                            : ''}
                  </span>
                  <button
                    className="secondary-button"
                    type="button"
                    disabled={busy || (!voice.enabled && voice.state !== 'ready')}
                    onClick={() =>
                      void perform(() =>
                        api.setVoiceResourceEnabled({
                          modelConfigId: selectedId,
                          voiceId: voice.voiceId,
                          enabled: !voice.enabled,
                        }),
                      )
                    }
                  >
                    {voice.enabled ? copy('停用', 'Disable') : copy('启用', 'Enable')}
                  </button>
                  {voice.previewAvailable || voice.canDeleteRemote ? <div className="voice-resource-auxiliary">
                    {voice.previewAvailable ? <button type="button" className="secondary-button" disabled={busy || !scope} onClick={() => { const ticket = generation.current; void perform(async () => { const sample = await api.previewVoiceResource({ modelConfigId: selectedId, voiceId: voice.voiceId, expectedScope: scope! }); if (ticket === generation.current) { const bytes = Uint8Array.from(atob(sample.dataBase64), character => character.charCodeAt(0)); setPreview({ voiceId: voice.voiceId, url: URL.createObjectURL(new Blob([bytes], { type: sample.mimeType })) }) }; return voices }) }}>{copy('播放已有样本', 'Play existing sample')}</button> : null}
                    {voice.canDeleteRemote ? <button type="button" className="secondary-button" disabled={busy || !scope} onClick={() => setRemoteDelete({ voiceId: voice.voiceId, label: voice.label, modelConfigId: selectedId, expectedScope: scope! })}>{copy('删除服务端音色…', 'Delete remote voice…')}</button> : null}
                  </div> : null}
                </div>
              ))}
            </div>
          </>
        ) : <p>{copy('暂无音色', 'No voices yet')}</p>}
      </section>
      {selectedId && models.find(model => model.id === selectedId)?.supportsVoiceClone === true ? (
        <section className="voice-resource-group voice-resource-create" aria-label={copy('新建音色', 'Create voice')}>
          <h4>{copy('新建音色', 'Create voice')}</h4>
          <VoiceCloneForm key={selectedId} api={api} modelId={selectedId} {...(scope ? { scope } : {})} busy={busy} language={language} {...(sources ? { sources } : {})} perform={perform} />
        </section>
      ) : null}
    </section>
  )
}
