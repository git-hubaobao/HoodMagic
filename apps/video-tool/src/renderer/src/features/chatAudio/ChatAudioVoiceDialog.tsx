import './voiceDialog.css'
import { X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { VideoToolApi } from '../../../../shared/video'
import type { ChatAudioModel } from '../../../../shared/workbench/chatAudio'
import type { VoiceResourceApi } from '../../../../shared/ipc/voiceResources'
import { ModalSurface } from '../../components/ModalSurface'
import type { VoiceCloneSourceOption } from '../../components/settings/VoiceCloneForm'
import { VoiceResourceSettings, type VoiceResourceChange } from '../../components/settings/VoiceResourceSettings'
import { chatAudioCopy } from './chatAudioUi'

/** Captures a single supported connection; later composer model changes cannot retarget it. */
export function ChatAudioVoiceDialog({ api, model, language, sources, onChanged, onClose }: Readonly<{ api: VideoToolApi; sources?: readonly VoiceCloneSourceOption[]; model: Pick<ChatAudioModel, 'id' | 'name'> & { supportsVoiceClone?: boolean; supportsVoiceDesign?: boolean; canListVoices?: boolean }; language: 'zh' | 'en'; onChanged(change: VoiceResourceChange): Promise<void>; onClose(): void }>) {
  const c = chatAudioCopy(language), titleId = useId()
  const [designLabel, setDesignLabel] = useState(''), [designPrompt, setDesignPrompt] = useState(''), [previewText, setPreviewText] = useState('')
  const [designBusy, setDesignBusy] = useState(false), [designNotice, setDesignNotice] = useState(''), [listRevision, setListRevision] = useState(0)
  const designIds = useRef(new Map<string, string>()), live = useRef(true), designFlight = useRef(false)
  const connection = useMemo(() => ({ api, modelId: model.id }), [api, model.id])
  const currentConnection = useRef(connection); currentConnection.current = connection
  const [scope, setScope] = useState<string>(), [scopeError, setScopeError] = useState(false)
  useEffect(() => { let active = true; setScope(undefined); setScopeError(false); void api.getVoiceResourceScope({ modelConfigId: model.id }).then(value => { if (active) setScope(value) }).catch(() => { if (active) setScopeError(true) }); return () => { active = false } }, [api, model.id])
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const design = async () => {
    if (designFlight.current || !scope || !model.supportsVoiceDesign || !designLabel.trim() || !designPrompt.trim() || !previewText.trim()) return
    const key = JSON.stringify([model.id, designLabel.trim(), designPrompt.trim(), previewText.trim()])
    const voiceId = designIds.current.get(key) ?? `HoodMagic${crypto.randomUUID().replaceAll('-', '')}`; designIds.current.set(key, voiceId)
    designFlight.current = true; setDesignBusy(true); setDesignNotice('')
    try {
      await api.designVoiceResource({ modelConfigId: model.id, expectedScope: scope, voiceId, label: designLabel.trim(), prompt: designPrompt.trim(), previewText: previewText.trim() })
      if (await api.getVoiceResourceScope({ modelConfigId: model.id }) !== scope || currentConnection.current !== connection) return
      // The composer owns the resource projection even after this modal unmounts.
      await onChanged({ modelConfigId: model.id, scope })
      if (live.current && currentConnection.current === connection) { setListRevision(v => v + 1); setDesignNotice(language === 'zh' ? '设计音色已保存，请选择后试听。' : 'Designed voice saved. Select it to audition.') }
    } catch { if (live.current && currentConnection.current === connection) setDesignNotice(language === 'zh' ? '创建结果尚未确认，请同步音色，不要重复创建。' : 'Creation is not confirmed. Sync voices instead of creating again.') }
    finally { designFlight.current = false; if (live.current && currentConnection.current === connection) setDesignBusy(false) }
  }
  const scoped = useMemo<VoiceResourceApi>(() => {
    const cloneIds = new Map<string, string>()
    const own = async (id: string) => { if (id !== model.id || !scope || await api.getVoiceResourceScope({ modelConfigId: model.id }) !== scope) throw new Error('The captured voice connection changed. Reopen this dialog.') }
    return {
      getVoiceCloneRequirements: async request => { await own(request.modelConfigId); return api.getVoiceCloneRequirements(request) },
      previewVoiceResource: async (request) => { await own(request.modelConfigId); return api.previewVoiceResource({ ...request, expectedScope: scope! }) },
      deleteRemoteVoiceResource: async (request) => { await own(request.modelConfigId); return api.deleteRemoteVoiceResource({ ...request, expectedScope: scope! }) },
      getVoiceResourceScope: async (request) => { await own(request.modelConfigId); return scope! },
      designVoiceResource: async (request) => { await own(request.modelConfigId); return api.designVoiceResource({ ...request, expectedScope: scope! }) },
      listVoiceResources: async (request) => { await own(request.modelConfigId); return api.listVoiceResources(request) },
      syncVoiceResources: async (request) => { await own(request.modelConfigId); return api.syncVoiceResources(request) },
      setVoiceResourceEnabled: async (request) => { await own(request.modelConfigId); return api.setVoiceResourceEnabled(request) },
      cloneVoiceResource: async (request) => {
        await own(request.modelConfigId)
        const identity = JSON.stringify([request.label.trim().normalize('NFC'), request.source, request.previewText, request.voiceId])
        const voiceId = cloneIds.get(identity) ?? request.voiceId
        cloneIds.set(identity, voiceId)
        // Keep a stable creation identity after a lost response. A fresh label is
        // a distinct explicit action; repeating the same one only inspects it.
        const known = await api.listVoiceResources({ modelConfigId: model.id })
        if (known.some((voice) => voice.voiceId === voiceId)) return api.syncVoiceResources({ modelConfigId: model.id })
        return api.cloneVoiceResource({ ...request, voiceId, expectedScope: scope! })
      },
    }
  }, [api, model.id, scope])
  const models = useMemo(() => [{ id: model.id, label: model.name, supportsVoiceClone: model.supportsVoiceClone === true }], [model.id, model.name, model.supportsVoiceClone])
  return <ModalSurface open portal labelledBy={titleId} backdropClassName="modal-backdrop" surfaceClassName="chat-audio-dialog chat-audio-voice-dialog" onClose={onClose}>
    <header><h2 id={titleId}>{c.chooseVoice} / {c.cloneVoice}</h2><button className="icon-button" type="button" aria-label={c.close} onClick={onClose}><X size={18} /></button></header>
    <div className="voice-dialog-content">
    {scope ? <VoiceResourceSettings key={listRevision} api={scoped} models={models} language={language} {...(sources ? { sources } : {})} onChanged={onChanged} /> : <p role="status">{scopeError ? (language === 'zh' ? '无法确认服务连接，请关闭后重新打开。' : 'Cannot verify this connection. Close and reopen.') : (language === 'zh' ? '正在确认服务连接…' : 'Verifying connection…')}</p>}
    {model.supportsVoiceDesign ? <details><summary>{language === 'zh' ? '设计新音色' : 'Design a voice'}</summary>
      <label>{language === 'zh' ? '设计音色名称' : 'Designed voice name'}<input maxLength={128} value={designLabel} disabled={designBusy} onChange={event => setDesignLabel(event.target.value)} /></label>
      <label>{language === 'zh' ? '音色描述' : 'Voice description'}<textarea maxLength={2000} value={designPrompt} disabled={designBusy} onChange={event => setDesignPrompt(event.target.value)} /></label>
      <label>{language === 'zh' ? '试听文本' : 'Preview text'}<textarea maxLength={2000} value={previewText} disabled={designBusy} onChange={event => setPreviewText(event.target.value)} /></label>
      <p>{language === 'zh' ? '点击创建才会向当前服务提交设计和试听文本，可能产生服务费用。' : 'Only Create submits this description and preview text to the selected service. Provider charges may apply.'}</p>
      <button type="button" className="primary-button" disabled={!scope || designBusy || !designLabel.trim() || !designPrompt.trim() || !previewText.trim()} onClick={() => void design()}>{designBusy ? (language === 'zh' ? '创建中…' : 'Creating…') : (language === 'zh' ? '创建设计音色' : 'Create designed voice')}</button>
      {designNotice ? <output role="status">{designNotice}</output> : null}
    </details> : null}
    </div>
    <footer><button type="button" className="secondary-button" onClick={onClose}><span className="action-label">{c.close}</span></button></footer>
  </ModalSurface>
}
