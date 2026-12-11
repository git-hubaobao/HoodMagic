import { editSequenceSourceKind, type EditSequenceOutputIntent, type EditSequenceOutputPort } from '@hoodmagic/video-core'
import { useEffect, useId, useState } from 'react'
import type { CanvasSequenceOutputReceipt } from '../../../../../shared/ipc/canvasLocalMedia'
import { clipEnd, type Sequence, type SequenceClip } from '../application/sequenceEditorModel'

export type RoutedSequenceOutput = Readonly<{ nodeId: string; label: string; ports: readonly EditSequenceOutputPort[] }>
export type GetSequenceOutputReceipt = (request: { workflowId: string; nodeId: string }) => Promise<CanvasSequenceOutputReceipt | undefined>
const timelineLimit = 86_400_000
const avPorts = ['silentVideo', 'separatedAudio'] as const

function durationFor(receipt: CanvasSequenceOutputReceipt | undefined, port: EditSequenceOutputPort): number {
  const artifact = receipt?.artifacts?.find(candidate => candidate.role === editSequenceSourceKind(port))
  if (!artifact || (port === 'separatedAudio' && receipt?.audioStatus === 'no_track')) return 0
  const duration = 'durationMs' in artifact ? artifact.durationMs : undefined
  return typeof duration === 'number' && Number.isSafeInteger(duration) && duration > 0 ? duration : 0
}

function pictureGap(sequence: Sequence, cursor: number): number {
  let end = timelineLimit
  for (const track of sequence.tracks) {
    if (track.kind !== 'video') continue
    for (const clip of track.clips) {
      if (clip.startMs <= cursor && cursor < clipEnd(clip)) return 0
      if (clip.startMs > cursor) end = Math.min(end, clip.startMs)
    }
  }
  return end - cursor
}

type Props = Readonly<{
  sources: readonly RoutedSequenceOutput[]
  sequence: Sequence
  cursor: number
  selectedClip: SequenceClip | undefined
  workflowId: string
  graphRevision: number
  language: 'en' | 'zh'
  disabled: boolean
  getReceipt: GetSequenceOutputReceipt
  submit: (revision: number, intent: EditSequenceOutputIntent) => void
}>

export function SequenceOutputControls({ sources, sequence, selectedClip, cursor, workflowId, graphRevision,
  language, disabled, getReceipt, submit }: Props) {
  const [pickedNode, setPickedNode] = useState('')
  const [pickedPort, setPickedPort] = useState<EditSequenceOutputPort>('silentVideo')
  const [pairClipId, setPairClipId] = useState<string>()
  const [insertPairForNode, setInsertPairForNode] = useState<string>()
  const [sourceIn, setSourceIn] = useState('')
  const [sourceOut, setSourceOut] = useState('')
  const [refresh, setRefresh] = useState(0)
  const statusId = useId()
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  const portLabel = (port: EditSequenceOutputPort) => port === 'silentVideo' ? t('Silent video', '无声视频') : t('Separated audio', '分离音频')
  const source = sources.find(candidate => candidate.nodeId === pickedNode) ?? sources.find(candidate => candidate.nodeId === selectedClip?.source.nodeId) ??
    (sources.length === 1 ? sources[0] : undefined)
  const sourceNodeId = source?.nodeId
  const selectedOutput = selectedClip?.source.output
  const hasSelectedOutput = selectedOutput && selectedClip?.source.nodeId === sourceNodeId && source?.ports.includes(selectedOutput.port)
  const port = source?.ports.includes(pickedPort) ? pickedPort : source?.ports[0]
  const [read, setRead] = useState<{ key: string; receipt?: CanvasSequenceOutputReceipt; failed?: true }>()
  const readKey = JSON.stringify([workflowId, sourceNodeId, graphRevision, refresh])
  useEffect(() => {
    if (!sourceNodeId) return
    let active = true
    void Promise.resolve().then(() => getReceipt({ workflowId, nodeId: sourceNodeId })).then(receipt => {
      if (!active) return
      setRead({ key: readKey, ...(receipt?.workflowId === workflowId && receipt.nodeId === sourceNodeId ? { receipt } : {}) })
    }).catch(() => { if (active) setRead({ key: readKey, failed: true }) })
    return () => { active = false }
  }, [getReceipt, readKey, sourceNodeId, workflowId])

  const current = read?.key === readKey ? read : undefined
  const latest = current?.receipt
  const receipt = latest?.state === 'succeeded' && latest.current === true ? latest : undefined
  const matchingClip = hasSelectedOutput && selectedClip && sequence.tracks.flatMap(track => track.clips).find(clip =>
    clip.source.nodeId === selectedClip.source.nodeId && clip.source.output?.operationId === selectedOutput.operationId &&
    clip.source.output.port !== selectedOutput.port && source?.ports.includes(clip.source.output.port) &&
    clip.startMs === selectedClip.startMs && clip.inMs === selectedClip.inMs)
  const adoptClips = !hasSelectedOutput || !selectedClip ? [] : matchingClip && pairClipId === selectedClip.id ? [selectedClip, matchingClip] : [selectedClip]
  const canRoutePair = Boolean(source && avPorts.every(value => source.ports.includes(value)))
  const pairAvailable = canRoutePair && avPorts.every(value => durationFor(receipt, value) > 0)
  const insertPair = canRoutePair && sourceNodeId === insertPairForNode
  const insertPorts = insertPair ? avPorts : port ? [port] : []
  const durationMs = insertPorts.length ? Math.min(...insertPorts.map(value => durationFor(receipt, value))) : 0
  const gap = insertPorts.includes('silentVideo') ? pictureGap(sequence, cursor) : timelineLimit - cursor
  const inMs = sourceIn === '' ? 0 : Number(sourceIn)
  const defaultOutMs = Math.min(durationMs, inMs + gap)
  const outMs = sourceOut === '' ? defaultOutMs : Number(sourceOut)
  const validRange = Number.isSafeInteger(inMs) && Number.isSafeInteger(outMs) &&
    inMs >= 0 && outMs > inMs && outMs <= durationMs && outMs - inMs <= gap
  const canInsert = Boolean(receipt && sourceNodeId && validRange)
  const adoptTooShort = Boolean(receipt && adoptClips.some(clip => durationFor(receipt, clip.source.output!.port) < clip.outMs))
  const canAdopt = receipt && adoptClips.length && !adoptTooShort && selectedOutput?.operationId !== receipt.operationId

  const status = !source ? t('Choose a routed separation recipe.', '请选择已连线的音画分离配方。')
    : !current ? t('Checking current output…', '正在查询当前产物…')
    : current.failed ? t('Could not check the recipe output.', '无法查询配方产物。')
    : !latest ? t('Run the separation recipe to produce current outputs.', '请执行音画分离配方以生成当前产物。')
    : latest.current === false ? t('The latest run is stale. Run the separation recipe again.', '最近一次运行已过期，请重新执行音画分离配方。')
    : latest.state === 'running' ? t('The latest run is in progress. Refresh when it finishes.', '最近一次运行正在执行，结束后请刷新。')
    : latest.state === 'unknown' ? t('The latest run is unconfirmed. Check its status on the recipe node.', '最近一次运行尚未确认，请在配方节点查看状态。')
    : !receipt ? t('The latest run has no current outputs. Check the recipe node.', '最近一次运行没有当前产物，请查看配方节点。')
    : t('Current run', '当前运行') + ` · ${receipt.operationId.length > 16 ? receipt.operationId.slice(0, 8) + '…' + receipt.operationId.slice(-4) : receipt.operationId}`

  return <div className="canvas-sequence-connected-sources">
    <label>{t('Routed recipe', '已连线配方')}
      <select data-testid="sequence-output-source" value={sourceNodeId ?? ''} disabled={disabled} aria-describedby={statusId}
        onChange={event => { setPickedNode(event.currentTarget.value); setPairClipId(undefined); setInsertPairForNode(undefined) }}>
        <option value="" disabled>{t('Choose recipe', '选择配方')}</option>
        {sources.map(candidate => <option key={candidate.nodeId} value={candidate.nodeId}>{candidate.label}</option>)}
      </select>
    </label>
    <label>{t('Named output', '命名产物')}
      <select data-testid="sequence-output-port" value={port ?? ''} disabled={disabled || !port}
        onChange={event => { setPickedPort(event.currentTarget.value as EditSequenceOutputPort) }}>
        {!port && <option value="">{t('Choose output', '选择产物')}</option>}
        {source?.ports.map(value => <option key={value} value={value}>{portLabel(value)}</option>)}
      </select>
    </label>
    <button type="button" className="secondary-button" disabled={disabled || !source} onClick={() => setRefresh(value => value + 1)}>
      {t('Refresh output', '刷新产物')}
    </button>
    <label>{t('Source in (ms)', '源入点（毫秒）')}
      <input type="number" min={0} max={Math.max(0, durationMs - 1)} step={1} value={sourceIn} placeholder="0"
        className="canvas-sequence-output-time" data-testid="sequence-output-in-ms" disabled={disabled || !durationMs}
        onChange={event => setSourceIn(event.currentTarget.value)} />
    </label>
    <label>{t('Source out (ms)', '源出点（毫秒）')}
      <input type="number" min={1} max={durationMs} step={1} value={sourceOut}
        placeholder={defaultOutMs > inMs ? String(defaultOutMs) : undefined}
        className="canvas-sequence-output-time" data-testid="sequence-output-out-ms" disabled={disabled || !durationMs}
        onChange={event => setSourceOut(event.currentTarget.value)} />
    </label>
    {canRoutePair && <label><input type="checkbox" checked={insertPair} data-testid="sequence-output-insert-pair"
      disabled={disabled || (!pairAvailable && !insertPair)}
      onChange={event => setInsertPairForNode(event.currentTarget.checked ? sourceNodeId : undefined)} />
      {t('Insert both AV outputs', '同时插入音画产物')}</label>}
    <button type="button" className="secondary-button" data-testid="sequence-output-insert" disabled={disabled || !canInsert} onClick={() => {
      if (!receipt || !sourceNodeId || !canInsert) return
      submit(sequence.revision, { outputInsert: insertPorts.map(value => {
        const kind = editSequenceSourceKind(value)
        const track = sequence.tracks.find(candidate => candidate.kind === kind)
        return { nodeId: sourceNodeId, port: value, operationId: receipt.operationId,
          trackId: track?.id ?? `track-${crypto.randomUUID()}`, clipId: `clip-${crypto.randomUUID()}`,
          startMs: cursor, inMs, outMs }
      }) })
    }}>{t('Insert output at playhead', '将产物插入播放头')}</button>
    <button type="button" className="secondary-button" data-testid="sequence-output-adopt" disabled={disabled || !canAdopt} onClick={() => {
      if (!receipt || !canAdopt) return
      submit(sequence.revision, { outputAdopt: adoptClips.map(clip => ({ clipId: clip.id, operationId: receipt.operationId })) })
    }}>{t('Adopt current output', '采用当前产物')}</button>
    {matchingClip && selectedClip && <label><input type="checkbox" checked={pairClipId === selectedClip.id} disabled={disabled}
      onChange={event => setPairClipId(event.currentTarget.checked ? selectedClip.id : undefined)} />
      {t('Include matching AV clip', '同时采用匹配的音画片段')}</label>}
    <span id={statusId} role="status" title={receipt?.operationId}>{status}</span>
    {receipt && insertPorts.length > 0 && !durationMs && <span>{t('This run is missing a usable output for the selection.', '本次运行缺少所选的可用产物。')}</span>}
    {receipt && durationMs > 0 && insertPorts.includes('silentVideo') && gap <= 0 &&
      <span>{t('Move the playhead to a gap in the picture track.', '请将播放头移到画面轨道的空白处。')}</span>}
    {receipt && durationMs > 0 && gap > 0 && !validRange &&
      <span>{t('Enter a whole-millisecond source range that fits the output and the available timeline space.', '请输入适合产物及时间轴可用空间的整数毫秒范围。')}</span>}
    {adoptTooShort && <span>{t('The current output cannot cover the selected source range.', '当前产物无法覆盖所选片段的源范围。')}</span>}
  </div>
}
