import type { WorkflowFrameInput, WorkflowFrameRole } from '@hoodmagic/video-core'
import { Image as ImageIcon } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { MaterialPreview } from '../../../components/generation/ComposerMaterialStack'
import { CanvasComposerModalScope, ModalSurface } from '../../../components/ModalSurface'
import { type CanvasFrameCandidate, type CanvasFrameChoice, canvasFrameChoiceKey } from './canvasFrameSources'
import './canvas-frames.css'

export function CanvasFrameSourcePicker({
  role,
  candidates,
  occupiedNodeId,
  chinese,
  loading = false,
  loadFailed = false,
  onRetryLoad,
  onRetryPreview,
  onSelect,
  onClose,
}: {
  role: WorkflowFrameRole
  candidates: readonly CanvasFrameCandidate[]
  occupiedNodeId?: string | undefined
  chinese: boolean
  loading?: boolean
  loadFailed?: boolean
  onRetryLoad?(): void
  onRetryPreview?(choice: CanvasFrameChoice): void
  onSelect(selection: WorkflowFrameInput): void
  onClose(): void
}) {
  const id = useId()
  const [expanded, setExpanded] = useState<string>()
  const [failedUrls, setFailedUrls] = useState<ReadonlyMap<string, string>>(new Map())
  const [attempts, setAttempts] = useState<ReadonlyMap<string, number>>(new Map())
  const currentChoices = useRef(new Set<string>())
  currentChoices.current = new Set(
    candidates.flatMap((candidate) =>
      candidate.choices.map((choice) => JSON.stringify([canvasFrameChoiceKey(choice.selection), choice.previewUrl])),
    ),
  )
  const previewFailed = (choice: CanvasFrameChoice) =>
    choice.previewStatus === 'failed' ||
    Boolean(choice.previewUrl && failedUrls.get(canvasFrameChoiceKey(choice.selection)) === choice.previewUrl) ||
    (choice.originalAvailability === 'available' && !choice.previewUrl && choice.previewStatus !== 'loading')
  const previewMessage = (choice: CanvasFrameChoice) =>
    previewFailed(choice)
      ? chinese
        ? '预览失败'
        : 'Preview failed'
      : choice.previewStatus === 'loading'
        ? chinese
          ? '正在读取预览'
          : 'Loading preview'
        : undefined
  const renderPreview = (choice: CanvasFrameChoice | undefined) => (
    <div className="canvas-frame-picker__preview">
      {choice ? (
        <MaterialPreview
          key={JSON.stringify([
            canvasFrameChoiceKey(choice.selection),
            choice.previewUrl,
            attempts.get(canvasFrameChoiceKey(choice.selection)),
          ])}
          item={{ ...choice, id: canvasFrameChoiceKey(choice.selection), kind: 'Image' }}
          onUnavailable={(key, url) => {
            if (currentChoices.current.has(JSON.stringify([key, url])))
              setFailedUrls((value) => new Map(value).set(key, url))
          }}
        />
      ) : (
        <ImageIcon size={22} aria-hidden="true" />
      )}
    </div>
  )
  const retry = (choice: CanvasFrameChoice) => {
    const key = canvasFrameChoiceKey(choice.selection)
    if (!currentChoices.current.has(JSON.stringify([key, choice.previewUrl]))) return
    setFailedUrls((value) => {
      const next = new Map(value)
      next.delete(key)
      return next
    })
    setAttempts((value) => new Map(value).set(key, (value.get(key) ?? 0) + 1))
    onRetryPreview?.(choice)
  }
  const renderRetry = (choice: CanvasFrameChoice) =>
    previewFailed(choice) ||
    (choice.originalAvailability === 'missing' && choice.selection.source.kind === 'imported') ? (
      <button
        type="button"
        className="canvas-frame-picker__retry"
        aria-label={`${chinese ? '重试预览' : 'Retry preview'}: ${choice.label} · ${choice.version}`}
        disabled={choice.previewStatus === 'loading'}
        onClick={() => retry(choice)}
      >
        {chinese ? '重试预览' : 'Retry preview'}
      </button>
    ) : null
  const title =
    role === 'first_frame' ? (chinese ? '选择首帧' : 'Choose first frame') : chinese ? '选择尾帧' : 'Choose last frame'
  return (
    <CanvasComposerModalScope enabled>
      <ModalSurface
        open
        portal
        labelledBy={id}
        backdropClassName="canvas-frame-picker-backdrop"
        surfaceClassName="canvas-frame-picker"
        onClose={onClose}
      >
        <header>
          <h2 id={id}>{title}</h2>
          <button type="button" onClick={onClose}>
            {chinese ? '关闭' : 'Close'}
          </button>
        </header>
        {!candidates.length ? <p>{chinese ? '先连接图片节点' : 'Connect an image node first'}</p> : null}
        {loading && candidates.length ? (
          <output>{chinese ? '正在读取导入版本' : 'Loading imported versions'}</output>
        ) : null}
        {loadFailed ? (
          <div className="canvas-frame-picker__status">
            <output>{chinese ? '导入版本读取失败' : 'Could not read imported versions'}</output>
            {onRetryLoad ? (
              <button type="button" onClick={onRetryLoad}>
                {chinese ? '重试读取' : 'Retry loading'}
              </button>
            ) : null}
          </div>
        ) : null}
        <div className="canvas-frame-picker__candidates">
          {candidates.map((candidate) => {
            const occupied = candidate.nodeId === occupiedNodeId
            const cover = candidate.cover
            const multiple = candidate.choices.length > 1
            const reason = occupied
              ? chinese
                ? '已用于另一帧，请选择不同节点'
                : 'Used by the other frame; choose a different node'
              : candidate.unavailable
            return (
              <section className="canvas-frame-picker__candidate" key={candidate.nodeId}>
                <button
                  type="button"
                  className="canvas-frame-picker__cover"
                  title={[candidate.label, cover?.version, reason].filter(Boolean).join(' · ')}
                  aria-expanded={multiple ? expanded === candidate.nodeId : undefined}
                  disabled={occupied || !cover || (!multiple && cover.originalAvailability !== 'available')}
                  onClick={() => {
                    if (multiple) setExpanded(expanded === candidate.nodeId ? undefined : candidate.nodeId)
                    else if (cover?.originalAvailability === 'available') onSelect(cover.selection)
                  }}
                >
                  {renderPreview(cover)}
                  <strong>{candidate.label}</strong>
                </button>
                <div className="canvas-frame-picker__candidate-actions">
                  {multiple ? (
                    <button
                      type="button"
                      aria-label={`${chinese ? '浏览版本' : 'Browse versions'}: ${candidate.label}`}
                      aria-expanded={expanded === candidate.nodeId}
                      onClick={() => setExpanded(expanded === candidate.nodeId ? undefined : candidate.nodeId)}
                    >
                      {chinese ? `${candidate.choices.length} 个版本` : `${candidate.choices.length} versions`}
                    </button>
                  ) : null}
                  {cover ? renderRetry(cover) : null}
                </div>
                {reason || (cover && (cover.unavailable || previewMessage(cover))) ? (
                  <output className="canvas-frame-picker__status">
                    {reason ?? cover?.unavailable ?? (cover && previewMessage(cover))}
                  </output>
                ) : null}
                {expanded === candidate.nodeId ? (
                  <div className="canvas-frame-picker__versions">
                    {candidate.choices.map((choice) => (
                      <div key={canvasFrameChoiceKey(choice.selection)} className="canvas-frame-picker__version-item">
                        <button
                          type="button"
                          disabled={occupied || choice.originalAvailability !== 'available'}
                          title={[choice.label, choice.version, choice.unavailable, previewMessage(choice)]
                            .filter(Boolean)
                            .join(' · ')}
                          onClick={() => onSelect(choice.selection)}
                        >
                          {renderPreview(choice)}
                          <span className="canvas-frame-picker__version">{choice.version}</span>
                        </button>
                        {choice.unavailable || previewMessage(choice) ? (
                          <output className="canvas-frame-picker__status">
                            {choice.unavailable ?? previewMessage(choice)}
                          </output>
                        ) : null}
                        {renderRetry(choice)}
                      </div>
                    ))}
                  </div>
                ) : null}
              </section>
            )
          })}
        </div>
      </ModalSurface>
    </CanvasComposerModalScope>
  )
}
