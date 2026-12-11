import { useEffect, useRef, useState } from 'react'
import type { OfficialRegistrationReference } from '@hoodmagic/video-core'
import type { ArkPortraitApi, ArkPortraitRegistration } from '../../../../shared/ipc/arkPortraits'
import { FormSelect } from '../FormSelect'
import { portraitError } from '../../features/library/ArkPortraitPanel'

export function OfficialPortraitReferenceControl({ value, onChange, modelConfigId, api, disabled = false, chinese = true }: {
  value: readonly OfficialRegistrationReference[] | undefined; onChange(value: readonly OfficialRegistrationReference[]): void
  modelConfigId: string; api?: ArkPortraitApi; disabled?: boolean; chinese?: boolean
}) {
  const bridge = api ?? (typeof window !== 'undefined' ? (window as unknown as { videoTool?: ArkPortraitApi }).videoTool : undefined)
  const [supported, setSupported] = useState(false)
  const [rows, setRows] = useState<readonly ArkPortraitRegistration[]>([]), [error, setError] = useState(''), epoch = useRef(0)
  useEffect(() => {
    const current = ++epoch.current; setRows([]); setError(''); setSupported(false)
    if (!bridge?.arkPortraitOperation || !modelConfigId) return
    void bridge.arkPortraitOperation({ operation: 'list', modelConfigId }).then(result => { if (current === epoch.current) { setRows(result.snapshot.registrations); setSupported(result.snapshot.models.some(model => model.id === modelConfigId)) } }).catch(failure => { if (current === epoch.current) setError(portraitError(failure, chinese)) })
    return () => { epoch.current += 1 }
  }, [bridge, modelConfigId, chinese])
  if (!supported && !value?.length) return null
  return <div className="generation-specialized-control"><label>{chinese ? '官方人像素材' : 'Official portraits'}<FormSelect disabled={disabled || !supported} value="" onChange={event => { const row = rows.find(item => item.registrationId === event.target.value); if (!row?.executionEligible) return; onChange([...(value ?? []), { kind: 'official_registration', registrationId: row.registrationId, mediaKind: row.mediaKind, role: `reference_${row.mediaKind}` }]) }}><option value="">{chinese ? '添加已核验素材' : 'Add verified asset'}</option>{rows.filter(row => !value?.some(item => item.registrationId === row.registrationId)).map(row => <option key={row.registrationId} value={row.registrationId} disabled={!row.executionEligible}>{row.title}{row.executionEligible ? '' : chinese ? ' · 待核验' : ' · Unverified'}</option>)}</FormSelect></label>
    {(value ?? []).map(ref => <div key={ref.registrationId}><span>{rows.find(row => row.registrationId === ref.registrationId)?.title ?? (chinese ? '已保存人像引用' : 'Saved portrait reference')}</span><button type="button" className="secondary-button" disabled={disabled} onClick={() => onChange((value ?? []).filter(item => item.registrationId !== ref.registrationId))}>{chinese ? '移除' : 'Remove'}</button></div>)}
    {rows.some(row => !row.executionEligible) ? <p>{chinese ? '待核验素材需补全账户关联、授权及原件事实。' : 'Unverified assets need account, authorization, and original media evidence.'}</p> : null}{error ? <p role="alert">{error}</p> : null}
  </div>
}
