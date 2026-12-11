import { useEffect, useRef, useState } from 'react'
import './GoogleImageVideoPicker.css'
import type { GoogleImageVideoApi, GoogleImageVideoInput } from '../../../../shared/ipc/googleImageVideoInputs'
export const hasGoogleImageVideoApi = (api: unknown): api is GoogleImageVideoApi =>
  !!api &&
  typeof api === 'object' &&
  [
    'listGoogleImageVideoInputs',
    'attachGoogleImageYoutube',
    'uploadGoogleImageVideo',
    'queryGoogleImageVideoInput',
    'deleteGoogleImageVideoInput',
    'cancelGoogleImageVideoUpload',
  ].every((key) => typeof (api as Record<string, unknown>)[key] === 'function')
export function GoogleImageVideoPicker({
  api,
  modelConfigId,
  value,
  onChange,
  chinese = true,
  disabled = false,
}: {
  api: GoogleImageVideoApi
  modelConfigId: string
  value?: string | undefined
  onChange(value: string | undefined): void
  chinese?: boolean
  disabled?: boolean
}) {
  const [rows, setRows] = useState<readonly GoogleImageVideoInput[]>([]),
    [url, setUrl] = useState(''),
    [file, setFile] = useState<File>(),
    [consent, setConsent] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const epoch = useRef(0),
    model = useRef(modelConfigId),
    rowsModel = useRef<string | undefined>(undefined),
    pending = useRef<string | undefined>(undefined),
    uploadAttempt = useRef<{ file: File; requestId: string } | undefined>(undefined),
    busyRef = useRef(false)
  if (model.current !== modelConfigId) {
    model.current = modelConfigId
    epoch.current++
    rowsModel.current = undefined
    uploadAttempt.current = undefined
    busyRef.current = false
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: Every model change resets explicit consent and cancels work owned by the previous model.
  useEffect(() => {
    setRows([])
    setUrl('')
    setFile(undefined)
    setConsent(false)
    setBusy(false)
    setError('')
    return () => {
      epoch.current++
      busyRef.current = false
      if (pending.current) {
        void api.cancelGoogleImageVideoUpload({ requestId: pending.current }).catch(() => undefined)
        pending.current = undefined
      }
    }
  }, [api, modelConfigId])
  const run = async (action: () => Promise<void>) => {
    if (busyRef.current || disabled) return
    const current = epoch.current
    busyRef.current = true
    setBusy(true)
    setError('')
    try {
      await action()
    } catch {
      if (current === epoch.current)
        setError(
          chinese
            ? '操作未确认。请显式查询原回执，不要重新上传；账号改变或文件过期需重新选择。'
            : 'The operation was not confirmed. Query the original receipt instead of uploading again. A changed account or expired file requires a new selection.',
        )
    } finally {
      if (current === epoch.current) {
        busyRef.current = false
        setBusy(false)
      }
    }
  }
  const accept = (row: GoogleImageVideoInput, current: number) => {
    if (current !== epoch.current) return
    rowsModel.current = modelConfigId
    setRows((previous) => [...previous.filter((item) => item.receiptId !== row.receiptId), row])
    if (row.status === 'ready') onChange(row.receiptId)
    else if (value === row.receiptId) onChange(undefined)
  }
  const list = () =>
    run(async () => {
      const current = epoch.current,
        result = await api.listGoogleImageVideoInputs({ modelConfigId })
      if (current === epoch.current) {
        rowsModel.current = modelConfigId
        setRows(result)
      }
    })
  const attach = () =>
    run(async () => {
      if (!consent) return
      const current = epoch.current
      accept(
        await api.attachGoogleImageYoutube({ modelConfigId, requestId: crypto.randomUUID(), url, confirmed: true }),
        current,
      )
    })
  const upload = () =>
    run(async () => {
      if (!consent || !file) return
      if (file.size === 0 || file.size > 200 * 1024 * 1024) throw Error('Video exceeds the local 200 MiB bound.')
      const current = epoch.current,
        requestId = uploadAttempt.current?.file === file ? uploadAttempt.current.requestId : crypto.randomUUID()
      uploadAttempt.current = { file, requestId }
      pending.current = requestId
      try {
        const bytes = await file.arrayBuffer()
        if (current !== epoch.current || pending.current !== requestId) return
        accept(
          await api.uploadGoogleImageVideo({
            modelConfigId,
            requestId,
            bytes,
            name: file.name,
            mimeType: file.type,
            confirmed: true,
          }),
          current,
        )
      } finally {
        if (pending.current === requestId) pending.current = undefined
      }
    })
  const query = (receiptId: string) =>
    run(async () => {
      const current = epoch.current
      accept(await api.queryGoogleImageVideoInput({ modelConfigId, receiptId }), current)
    })
  const remove = (row: GoogleImageVideoInput) =>
    run(async () => {
      const message =
        row.kind === 'youtube'
          ? chinese
            ? '移除此本地 YouTube 引用？不会删除 YouTube 视频。'
            : 'Remove this local YouTube reference? The YouTube video is not deleted.'
          : chinese
            ? '从当前 Google 账号删除这个已上传的视频文件？本地原片和生成结果保留，已有引用将不可再用。'
            : 'Delete this uploaded video file from the current Google account? Local originals and generated outputs remain; existing references become unusable.'
      if (!window.confirm(message)) return
      const current = epoch.current
      await api.deleteGoogleImageVideoInput({ modelConfigId, receiptId: row.receiptId, confirmed: true })
      if (current === epoch.current) {
        setRows((previous) =>
          previous.map((item) => (item.receiptId === row.receiptId ? { ...item, status: 'deleted' } : item)),
        )
        if (value === row.receiptId) onChange(undefined)
      }
    })
  const visible = rowsModel.current === modelConfigId ? rows : [],
    status = (state: GoogleImageVideoInput['status']) =>
      ({
        ready: ['可用', 'Ready'],
        processing: ['处理中', 'Processing'],
        submission_unknown: ['提交结果未知', 'Submission unknown'],
        failed: ['失败', 'Failed'],
        expired: ['已过期', 'Expired'],
        deleted: ['已删除', 'Deleted'],
        deletion_unknown: ['删除结果未知', 'Deletion unknown'],
      })[state][chinese ? 0 : 1]
  return (
    <fieldset className="image-secondary-options__group native-video-source" disabled={disabled}>
      <legend>{chinese ? '视频生图 · 显式视频来源' : 'Video to image · explicit video source'}</legend>
      <p>
        {chinese
          ? '只允许一段视频，不与图片或蒙版混用。生成时将本次提示词与所选视频发送给当前 Google 账号；不会发送本地聊天历史。'
          : 'Use one video, without image references or a mask. Generation sends the current prompt and selected video to the current Google account, never local chat history.'}
      </p>
      <button type="button" disabled={busy} onClick={() => void list()}>
        {chinese ? '读取本地回执（不联网）' : 'Read local receipts (offline)'}
      </button>
      <label className="native-video-source__consent">
        <input
          type="checkbox"
          checked={consent}
          disabled={busy}
          onChange={(event) => setConsent(event.target.checked)}
        />
        {chinese
          ? '我明确选择此来源：公开 YouTube 地址仅在生成时发送；本地视频点击上传后发送至 Google Files，通常保留 48 小时，可在此明确删除。'
          : 'I explicitly select this source: a public YouTube URL is sent only when generating; Upload sends a local video to Google Files, normally retained for 48 hours and explicitly deletable here.'}
      </label>
      <label>
        {chinese ? '公开 YouTube 视频地址' : 'Public YouTube video URL'}
        <input
          type="url"
          value={url}
          disabled={busy}
          maxLength={512}
          onChange={(event) => setUrl(event.target.value)}
        />
      </label>
      <button type="button" disabled={busy || !consent || !url.trim()} onClick={() => void attach()}>
        {chinese ? '保存此 YouTube 引用（不联网）' : 'Save this YouTube reference (offline)'}
      </button>
      <label>
        {chinese ? '本地视频（最多 200 MiB / 1 小时）' : 'Local video (up to 200 MiB / 1 hour)'}
        <input
          type="file"
          accept="video/mp4,video/webm,video/quicktime"
          disabled={busy}
          onChange={(event) => setFile(event.target.files?.[0])}
        />
      </label>
      <button type="button" disabled={busy || !consent || !file} onClick={() => void upload()}>
        {chinese ? '上传所选视频至 Google（联网）' : 'Upload selected video to Google (online)'}
      </button>
      {busy && pending.current ? (
        <button
          type="button"
          onClick={() => {
            const requestId = pending.current
            if (requestId) {
              pending.current = undefined
              void api.cancelGoogleImageVideoUpload({ requestId }).catch(() => undefined)
            }
          }}
        >
          {chinese ? '停止等待 / 上传' : 'Stop waiting / uploading'}
        </button>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
      {visible.map((row) => (
        <div className="native-video-source__receipt" key={row.receiptId}>
          <label>
            <input
              type="radio"
              name={'google-image-video-' + modelConfigId}
              checked={value === row.receiptId}
              disabled={busy || row.status !== 'ready'}
              onChange={() => onChange(row.receiptId)}
            />
            {row.label} · {status(row.status)}
            {row.expiresAt ? ' · ' + row.expiresAt : ''}
          </label>
          {row.kind === 'file' && !['deleted', 'deletion_unknown', 'expired'].includes(row.status) ? (
            <button type="button" disabled={busy} onClick={() => void query(row.receiptId)}>
              {chinese ? '查询此回执（联网，不重提）' : 'Query receipt (online, never resubmit)'}
            </button>
          ) : null}
          {!['deleted', 'deletion_unknown'].includes(row.status) ? (
            <button type="button" disabled={busy} onClick={() => void remove(row)}>
              {row.kind === 'file'
                ? chinese
                  ? '删除远端文件'
                  : 'Delete remote file'
                : chinese
                  ? '移除本地引用'
                  : 'Remove local reference'}
            </button>
          ) : null}
        </div>
      ))}
      {value ? (
        <div className="native-video-source__selection">
          <span>
            {chinese
              ? '已保留一个账户限定视频引用。导入工程或切换账号后不会自动上传或改绑。'
              : 'One account-scoped video reference is retained. Project import or account changes never upload or rebind automatically.'}
          </span>
          <button type="button" disabled={busy} onClick={() => onChange(undefined)}>
            {chinese ? '取消选择（不删除文件）' : 'Clear selection (keep file)'}
          </button>
        </div>
      ) : null}
    </fieldset>
  )
}
