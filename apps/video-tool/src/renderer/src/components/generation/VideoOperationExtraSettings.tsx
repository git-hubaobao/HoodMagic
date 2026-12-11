import { useEffect, useRef, useState } from 'react'
import type { SharedOperationDraft } from './SharedOperationDraft'
import './video-operation-extra-settings.css'

type Props = {
  draft: SharedOperationDraft
  chinese: boolean
  disabled?: boolean
  durationSeconds?: number | undefined
  supportsDocumentAttachments?: boolean | undefined
  supportsWebAttachments?: boolean | undefined
  importDocument?: (() => Promise<{ cancelled: boolean; document?: { assetId: string; name: string } }>) | undefined
  onChange(patch: Partial<SharedOperationDraft>): void
  onClearRange(): void
  onPendingChange?(value: boolean): void
}
export function VideoOperationSettingsSummary({ draft, chinese }: { draft: SharedOperationDraft; chinese: boolean }) {
  const values = [
    ...(draft.editRange
      ? [`${chinese ? '范围' : 'Range'} ${draft.editRange.startSeconds}–${draft.editRange.endSeconds}s`]
      : []),
    ...(draft.attachments?.length ? [`${draft.attachments.length} ${chinese ? '附件' : 'attachments'}`] : []),
  ]
  return values.length ? (
    <span className="video-edit-settings-summary" title={values.join(' · ')}>
      {values.join(' · ')}
    </span>
  ) : null
}
export function VideoOperationExtraSettings(props: Props) {
  const { draft, chinese: zh, disabled } = props
  const [start, setStart] = useState(String(draft.editRange?.startSeconds ?? 0))
  const [end, setEnd] = useState(String(draft.editRange?.endSeconds ?? ''))
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const alive = useRef(true)
  const current = useRef(draft)
  current.current = draft
  const busyRef = useRef(false)
  const savedStart = String(draft.editRange?.startSeconds ?? 0)
  const savedEnd = String(draft.editRange?.endSeconds ?? '')
  useEffect(() => {
    setStart(savedStart)
    setEnd(savedEnd)
  }, [savedStart, savedEnd])
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const changed =
    start !== String(draft.editRange?.startSeconds ?? 0) || end !== String(draft.editRange?.endSeconds ?? '')
  useEffect(() => {
    props.onPendingChange?.(changed || busy || !!url)
    return () => props.onPendingChange?.(false)
  }, [changed, busy, url, props.onPendingChange])
  const applyRange = () => {
    const first = Number(start),
      last = Number(end)
    if (
      !start.trim() ||
      !end.trim() ||
      !Number.isFinite(first) ||
      !Number.isFinite(last) ||
      first < 0 ||
      last <= first ||
      (props.durationSeconds !== undefined && last > props.durationSeconds)
    ) {
      setError(
        zh
          ? '请输入有效的起止秒数，结束时间需晚于开始且不超过原视频。'
          : 'Use valid start and end seconds within the original video.',
      )
      return
    }
    props.onChange({ editRange: { startSeconds: first, endSeconds: last } })
    setError('')
  }
  const attachDocument = async () => {
    if (!props.importDocument || disabled || busyRef.current) return
    const snapshot = JSON.stringify(current.current)
    busyRef.current = true
    setBusy(true)
    setError('')
    try {
      const result = await props.importDocument()
      if (!alive.current || result.cancelled || !result.document) return
      if (JSON.stringify(current.current) !== snapshot) {
        setError(
          zh
            ? '草稿已变化，本次文档未绑定。请确认内容后重新导入。'
            : 'The draft changed; the imported document was not attached. Retry after reviewing it.',
        )
        return
      }
      props.onChange({
        attachments: [
          ...(current.current.attachments ?? []),
          { kind: 'document_asset', assetId: result.document.assetId },
        ],
      })
    } catch {
      if (alive.current) setError(zh ? '无法导入文档，请重试。' : 'Could not import the document; retry.')
    } finally {
      busyRef.current = false
      if (alive.current) setBusy(false)
    }
  }
  return (
    <details
      className="video-operation-extra-settings"
      open={draft.editRange || draft.attachments?.length ? true : undefined}
    >
      <summary>{zh ? '编辑范围与附件' : 'Edit range and attachments'}</summary>
      <div className="video-operation-extra-settings__fields">
        <label>
          <span>{zh ? '开始（秒）' : 'Start (seconds)'}</span>
          <input
            type="number"
            min="0"
            step="0.001"
            value={start}
            disabled={disabled || busy}
            onChange={(event) => setStart(event.target.value)}
          />
        </label>
        <label>
          <span>{zh ? '结束（秒）' : 'End (seconds)'}</span>
          <input
            type="number"
            min="0"
            step="0.001"
            value={end}
            disabled={disabled || busy}
            onChange={(event) => setEnd(event.target.value)}
          />
        </label>
        <button type="button" disabled={disabled || busy || !changed} onClick={applyRange}>
          {zh ? '应用范围' : 'Apply range'}
        </button>
        {draft.editRange || changed ? (
          <button
            type="button"
            disabled={disabled || busy}
            onClick={() => {
              props.onClearRange()
              setStart('0')
              setEnd('')
              setError('')
            }}
          >
            {zh ? '清除范围' : 'Clear range'}
          </button>
        ) : null}
      </div>
      {(draft.attachments ?? []).map((item, index) => (
        <div className="video-operation-extra-settings__attachment" key={JSON.stringify([item, index])}>
          <span>{item.kind === 'web_link' ? item.url : zh ? '文档附件' : 'Document attachment'}</span>
          <button
            type="button"
            disabled={disabled || busy}
            onClick={() => props.onChange({ attachments: draft.attachments?.filter((_, i) => i !== index) ?? [] })}
          >
            {zh ? '移除附件' : 'Remove attachment'}
          </button>
        </div>
      ))}
      <div className="video-operation-extra-settings__fields">
        {props.supportsDocumentAttachments ? (
          <button
            type="button"
            disabled={disabled || busy || !props.importDocument}
            onClick={() => void attachDocument()}
          >
            {busy ? (zh ? '正在导入…' : 'Importing…') : zh ? '文件附件' : 'Document attachment'}
          </button>
        ) : null}
        {props.supportsWebAttachments ? (
          <>
            <label>
              <span>{zh ? '网页附件' : 'Web attachment'}</span>
              <input
                type="url"
                value={url}
                disabled={disabled || busy}
                onChange={(event) => setUrl(event.target.value)}
              />
            </label>
            <button
              type="button"
              disabled={disabled || busy || !url.trim()}
              onClick={() => {
                try {
                  const value = new URL(url.trim())
                  if (!['https:', 'http:'].includes(value.protocol)) throw Error()
                  props.onChange({ attachments: [...(draft.attachments ?? []), { kind: 'web_link', url: value.href }] })
                  setUrl('')
                  setError('')
                } catch {
                  setError(zh ? '请输入有效的 HTTP 或 HTTPS 地址。' : 'Enter a valid HTTP or HTTPS URL.')
                }
              }}
            >
              {zh ? '添加网页' : 'Add web link'}
            </button>
          </>
        ) : null}
      </div>
      {error ? <p role="alert">{error}</p> : null}
    </details>
  )
}
