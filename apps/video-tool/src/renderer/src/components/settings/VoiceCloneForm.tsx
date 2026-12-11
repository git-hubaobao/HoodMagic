import { useEffect, useId, useRef, useState } from 'react'
import type { VoiceCloneRequirements, VoiceCloneSource, VoiceResourceApi, VoiceResourceDto } from '../../../../shared/ipc/voiceResources'
import { FormSelect } from '../FormSelect'

export type VoiceCloneSourceOption = Readonly<{ label: string; source: VoiceCloneSource }>

const voiceSampleFormats: Readonly<Record<string, string>> = {
  'audio/mpeg': 'MP3',
  'audio/wav': 'WAV',
  'audio/mp4': 'M4A',
}

const voiceCloneSourceKey = (source: VoiceCloneSource): string => {
  switch (source.kind) {
    case 'asset':
      return JSON.stringify([source.kind, source.assetId, source.contentHash])
    case 'library_entry':
      return JSON.stringify([source.kind, source.entryId, source.placementId, source.expectedRevision])
    case 'generation_artifact':
      return JSON.stringify([source.kind, source.workflowId, source.nodeId, source.runId, source.artifactId])
  }
}

/** Opening is read-only. Source, consent, billing notice and provider identity are explicit. */
export function VoiceCloneForm({ api, modelId, scope, busy, language = 'zh', sources = [], perform }: Readonly<{
  api: VoiceResourceApi; modelId: string; scope?: string; busy: boolean; language?: 'zh' | 'en'
  sources?: readonly VoiceCloneSourceOption[]
  perform(operation: () => Promise<readonly VoiceResourceDto[]>): Promise<void>
}>) {
  const zh = language === 'zh', copy = (cn: string, en: string) => zh ? cn : en
  const [requirements, setRequirements] = useState<VoiceCloneRequirements>()
  const [failed, setFailed] = useState(false), [label, setLabel] = useState(''), [speaker, setSpeaker] = useState('')
  const [previewText, setPreviewText] = useState(''), [consent, setConsent] = useState(false), [selected, setSelected] = useState('local')
  const identities = useRef(new Map<string, string>())
  const sourceNoticeId = useId()
  useEffect(() => {
    let active = true; setRequirements(undefined); setFailed(false); setConsent(false)
    void api.getVoiceCloneRequirements({ modelConfigId: modelId }).then(value => { if (active) setRequirements(value) }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [api, modelId])
  const source = selected === 'local' ? undefined : sources.find(item => voiceCloneSourceKey(item.source) === selected)?.source
  const sourceMissing = selected !== 'local' && !source
  // Consent belongs to the current account and available sample. Reordering or
  // renaming options preserves identity, but disappearance must not revive consent.
  useEffect(() => { setConsent(false) }, [scope, sourceMissing])
  const acceptedFormats = requirements?.acceptedMimeTypes.map(type => voiceSampleFormats[type] ?? type).join(' / ')
  const valid = requirements && scope && label.trim() && consent && (!requirements.requiresPrepaidSpeakerId || speaker.trim()) && (!requirements.requiresPreviewText || previewText.trim()) && (selected === 'local' || source)
  return <div className="voice-clone-form">
    <label>{copy('新音色名称', 'New voice name')}<input aria-label={copy('新音色名称', 'New voice name')} maxLength={128} disabled={busy} value={label} onChange={event => setLabel(event.currentTarget.value)} /></label>
    {sources.length || sourceMissing ? <label>{copy('音色样本来源', 'Voice sample source')}<FormSelect aria-label={copy('音色样本来源', 'Voice sample source')} {...(sourceMissing ? { 'aria-describedby': sourceNoticeId } : {})} value={selected} disabled={busy} onChange={event => { setSelected(event.currentTarget.value); setConsent(false) }}><option value="local">{copy('选择本地音频', 'Choose local audio')}</option>{sourceMissing ? <option value={selected} disabled>{copy('所选样本已不可用', 'Selected sample unavailable')}</option> : null}{sources.map(item => <option key={voiceCloneSourceKey(item.source)} value={voiceCloneSourceKey(item.source)}>{item.label}</option>)}</FormSelect></label> : null}
    {sourceMissing ? <p id={sourceNoticeId} role="status">{copy('所选音频或版本已变化，请重新选择样本并确认声音授权。', 'The selected audio or version has changed. Choose a sample again and confirm voice rights.')}</p> : null}
    {requirements ? <>
      <p>{copy('支持格式：', 'Formats: ')}{acceptedFormats}</p>
      {requirements.requiresConsentAudio ? <p>{copy('授权文本：', 'Consent text: ')}{requirements.consentStatement}</p> : null}
      {requirements.requiresPrepaidSpeakerId ? <label>{copy('已购买的 Speaker ID', 'Purchased Speaker ID')}<input aria-label={copy('已购买的 Speaker ID', 'Purchased Speaker ID')} value={speaker} maxLength={128} disabled={busy} onChange={event => setSpeaker(event.currentTarget.value)} /></label> : null}
      {requirements.requiresPreviewText ? <label>{copy('付费试听文本', 'Paid preview text')}<textarea aria-label={copy('付费试听文本', 'Paid preview text')} value={previewText} maxLength={2000} disabled={busy} onChange={event => setPreviewText(event.currentTarget.value)} /></label> : null}
      <label><input type="checkbox" aria-label={copy('确认拥有声音授权并同意提交样本', 'Confirm voice rights and sample submission')} checked={consent} disabled={busy} onChange={event => setConsent(event.currentTarget.checked)} />{copy('确认已获声音授权', 'I have permission to use this voice')}</label>
    </> : <p role="status">{failed ? copy('无法读取此型号的样本要求，请重新打开。', 'Cannot read model-specific sample requirements. Reopen this dialog.') : copy('正在读取样本要求…', 'Loading sample requirements…')}</p>}
    <button className="secondary-button" type="button" disabled={busy || !valid} aria-describedby={sourceMissing ? sourceNoticeId : undefined} onClick={() => {
      if (!valid || !requirements || !scope) return
      const key = JSON.stringify([scope, modelId, label.trim(), selected, requirements.requiresPreviewText ? previewText.trim() : ''])
      const voiceId = requirements.requiresPrepaidSpeakerId ? speaker.trim() : identities.current.get(key) ?? `HoodMagic${crypto.randomUUID().replaceAll('-', '')}`
      identities.current.set(key, voiceId)
      void perform(() => api.cloneVoiceResource({ modelConfigId: modelId, expectedScope: scope, voiceId, label: label.trim(), consentConfirmed: true, ...(source ? { source } : {}), ...(requirements.requiresPreviewText ? { previewText: previewText.trim() } : {}) }))
    }}>{selected === 'local' ? copy('选择音频并创建音色', 'Choose audio and create voice') : copy('使用所选样本创建音色', 'Create voice from selected sample')}</button>
  </div>
}
