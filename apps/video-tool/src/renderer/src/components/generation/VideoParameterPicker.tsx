import { videoRatioLabel, videoResolutionLabel, videoResolutionOptions } from '../../../../shared/videoParameterCatalog'
import type { VideoGenerationMode, VideoRatio, VideoResolution } from '@hoodmagic/video-core'
import { Clock3, RectangleHorizontal, RectangleVertical, Sparkles, Square } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'
import { type VideoDurationCapabilities, VideoDurationPicker } from './VideoDurationPicker'
import { VideoParameterPopover } from './VideoParameterPopover'
import {
  isProjectedVideoDurationValid,
  projectVideoParameters,
  type VideoParameterCapabilities,
  type VideoParameterChange,
  videoParameterSummary,
} from './videoParameterProjection'
import './video-composer.css'

export type { VideoParameterCapabilities, VideoParameterChange } from './videoParameterProjection'

/** Missing historical duration stays blank until an explicit, legal user choice. */
export function VideoParameterDurationPicker({
  duration,
  onChange,
  capabilities,
  chinese = true,
  disabled = false,
  inline = false,
  followsSource = false,
}: {
  duration: number | undefined
  onChange(value: number): void
  capabilities: VideoDurationCapabilities
  chinese?: boolean
  disabled?: boolean
  inline?: boolean
  followsSource?: boolean
}) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const choose = (value: number) => {
    if (!disabled && isProjectedVideoDurationValid(value, capabilities, followsSource)) onChange(value)
  }
  const controls = (
    <VideoDurationPicker
      inline
      duration={duration}
      capabilities={capabilities}
      chinese={chinese}
      disabled={disabled}
      followsSource={followsSource}
      onChange={choose}
    />
  )
  if (inline || followsSource) return controls
  const label =
    duration === undefined
      ? chinese
        ? '时长待选'
        : 'Duration pending'
      : duration === -1
        ? chinese
          ? '自动'
          : 'Auto'
        : `${duration}${chinese ? '秒' : 's'}`
  return (
    <div className="video-parameter-picker nodrag nowheel" onPointerDown={(event) => event.stopPropagation()}>
      <button
        ref={trigger}
        type="button"
        className="video-composer-control video-duration-trigger"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        <Clock3 size={14} aria-hidden="true" />
        {label}
      </button>
      {open ? (
        <VideoParameterPopover anchor={trigger} onClose={() => setOpen(false)}>
          <div className="video-duration-controls__title">{chinese ? '本次输出时长' : 'Output duration'}</div>
          {controls}
        </VideoParameterPopover>
      ) : null}
    </div>
  )
}

export function VideoParameterPicker({
  aspectRatio,
  resolution,
  duration,
  onChange,
  capabilities,
  operation,
  chinese = true,
  disabled = false,
  secondaryContent,
  missingFields = [],
  needsConfiguration = false,
}: {
  aspectRatio?: VideoRatio
  resolution?: VideoResolution
  duration?: number
  onChange(change: VideoParameterChange): void
  capabilities: VideoParameterCapabilities
  operation?: VideoGenerationMode
  chinese?: boolean
  disabled?: boolean
  secondaryContent?: ReactNode
  missingFields?: readonly string[]
  needsConfiguration?: boolean
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const projection = projectVideoParameters(
    { aspectRatio, resolution, duration },
    capabilities,
    operation,
    missingFields,
  )
  const { followsSource, followsDuration } = projection
  const summary = videoParameterSummary(projection, operation, chinese)
  const canFollowRatio =
    projectVideoParameters({ aspectRatio: 'adaptive' }, capabilities, operation).aspectRatio !== undefined
  const canFollowDuration = projectVideoParameters({ duration: -1 }, capabilities, operation).duration !== undefined
  const pendingNote = (field: string, value: string | number | undefined) =>
    missingFields.includes(field) || value === undefined
      ? chinese
        ? '请选择'
        : 'Choose a value'
      : chinese
        ? `当前值 ${value} 不适用于此模型或模式，请重新选择`
        : `Saved value ${value} is unavailable for this model or mode. Choose a value.`
  const select = (change: VideoParameterChange) => {
    if (disabled) return
    const legal = projectVideoParameters(change, capabilities, operation)
    const patch: VideoParameterChange = {}
    if (change.aspectRatio !== undefined && legal.aspectRatio !== undefined) patch.aspectRatio = legal.aspectRatio
    if (change.resolution !== undefined && legal.resolution !== undefined) patch.resolution = legal.resolution
    if (change.duration !== undefined && legal.duration !== undefined) patch.duration = legal.duration
    if (Object.keys(patch).length) onChange(patch)
  }
  const ratioLabel = projection.ratioFromInput ? (chinese ? '跟随输入素材' : 'Follow input') : followsSource
    ? operation === 'first_frame' || operation === 'first_last_frame'
      ? chinese
        ? '跟随首帧'
        : 'Follow first frame'
      : chinese
        ? '跟随原视频'
        : 'Follow source'
    : aspectRatio === 'adaptive'
      ? chinese
        ? '自动比例'
        : 'Auto ratio'
      : aspectRatio
  return (
    // biome-ignore lint/a11y/useSemanticElements: the group owns a trigger and portaled parameter panel.
    <div
      role="group"
      ref={root}
      className="video-parameter-picker nodrag nowheel"
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open && !event.nativeEvent.isComposing && event.keyCode !== 229) {
          event.stopPropagation()
          setOpen(false)
          trigger.current?.focus()
        }
      }}
    >
      <button
        ref={trigger}
        className="video-composer-control"
        type="button"
        disabled={disabled}
        aria-label={
          needsConfiguration || projection.needsConfiguration
            ? chinese
              ? `视频参数：${summary}`
              : `Video parameters: ${summary}`
            : chinese
              ? '视频参数'
              : 'Video parameters'
        }
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {summary}
      </button>
      {open ? (
        <VideoParameterPopover
          anchor={trigger}
          className={operation === 'extend' ? 'video-parameter-popover--extend' : ''}
          onClose={() => setOpen(false)}
          label={chinese ? '视频参数设置' : 'Video parameter settings'}
        >
          {followsSource ? (
            <div className="video-parameter-info-row">
              <span>{chinese ? '比例' : 'Aspect ratio'}</span>
              <span>{ratioLabel}</span>
              {!projection.ratioFromInput && projection.aspectRatio === undefined && !missingFields.includes('ratio') && aspectRatio !== undefined ? (
                <small role="note">{pendingNote('ratio', aspectRatio)}</small>
              ) : null}
              {!projection.ratioFromInput && projection.aspectRatio === undefined ? (
                <button
                  type="button"
                  disabled={disabled || !canFollowRatio}
                  onClick={() => select({ aspectRatio: 'adaptive' })}
                >
                  {chinese ? '选择跟随原素材' : 'Choose follow source'}
                </button>
              ) : null}
            </div>
          ) : (
            <fieldset>
              <legend>{chinese ? '比例' : 'Aspect ratio'}</legend>
              {projection.aspectRatio === undefined ? (
                <small role="note">{pendingNote('ratio', aspectRatio)}</small>
              ) : null}
              <div className="video-parameter-options video-parameter-options--ratios">
                {followsSource ? (
                  <button type="button" disabled>
                    {ratioLabel}
                  </button>
                ) : (
                  (capabilities.supportedRatios ?? []).map((value) => (
                    <button
                      type="button"
                      key={value}
                      disabled={
                        disabled ||
                        projectVideoParameters({ aspectRatio: value }, capabilities, operation).aspectRatio ===
                          undefined
                      }
                      aria-pressed={projection.aspectRatio === value}
                      onClick={() => select({ aspectRatio: value })}
                    >
                      {value === 'adaptive' ? (
                        <Sparkles size={15} aria-hidden="true" />
                      ) : value === '1:1' ? (
                        <Square size={15} aria-hidden="true" />
                      ) : Number(value.split(':')[0]) > Number(value.split(':')[1]) ? (
                        <RectangleHorizontal size={15} aria-hidden="true" />
                      ) : (
                        <RectangleVertical size={15} aria-hidden="true" />
                      )}
                      <span>{videoRatioLabel(value, chinese)}</span>
                    </button>
                  ))
                )}
              </div>
            </fieldset>
          )}
          {projection.resolutionFromInput ? <div className="video-parameter-info-row"><span>{chinese ? '分辨率' : 'Resolution'}</span><span>{chinese ? '跟随输入素材' : 'Follow input'}</span></div> : <fieldset>
            <legend>{chinese ? '分辨率' : 'Resolution'}</legend>
            {projection.resolution === undefined ? (
              <small role="note">{pendingNote('resolution', resolution?.toUpperCase())}</small>
            ) : null}
            <div className="video-parameter-options video-parameter-options--resolutions">
              {videoResolutionOptions(capabilities.supportedResolutions).map((value) => (
                <button
                  type="button"
                  key={value}
                  disabled={disabled || !capabilities.supportedResolutions?.includes(value)}
                  title={
                    !capabilities.supportedResolutions?.includes(value)
                      ? chinese
                        ? '模型不支持此分辨率'
                        : 'Model does not support this resolution'
                      : undefined
                  }
                  aria-pressed={projection.resolution === value}
                  onClick={() => select({ resolution: value })}
                >
                  <span className="selection-label">{videoResolutionLabel(value)}</span>
                </button>
              ))}
            </div>
          </fieldset>}
          {projection.durationFromInput ? <div className="video-parameter-info-row"><span>{chinese ? '时长' : 'Duration'}</span><span>{projection.policy?.durationSource === 'audio' ? (chinese ? '跟随驱动音频' : 'Follow driving audio') : projection.policy?.durationSource === 'provider' ? (chinese ? '由服务决定' : 'Determined by provider') : (chinese ? '跟随输入视频' : 'Follow input video')}</span></div> : operation !== 'extend' ? (
            <fieldset>
              <legend>{chinese ? '时长' : 'Duration'}</legend>
              {projection.duration === undefined && duration !== undefined && !missingFields.includes('duration') ? (
                <small role="note">{pendingNote('duration', duration)}</small>
              ) : null}
              {projection.policy?.durationOptions ? <div className="video-parameter-options">{projection.policy.durationOptions.map(value => <button key={value} type="button" disabled={disabled} aria-pressed={projection.duration === value} onClick={() => select({ duration: value })}>{value}{chinese ? '秒' : 's'}</button>)}</div> : <VideoParameterDurationPicker
                inline
                duration={missingFields.includes('duration') ? undefined : duration}
                capabilities={capabilities}
                chinese={chinese}
                disabled={disabled}
                followsSource={followsDuration}
                onChange={(value) => select({ duration: value })}
              />}
              {followsDuration && projection.duration === undefined ? (
                <button
                  type="button"
                  disabled={disabled || !canFollowDuration}
                  onClick={() => select({ duration: -1 })}
                >
                  {chinese ? '选择跟随原视频时长' : 'Choose source duration'}
                </button>
              ) : null}
            </fieldset>
          ) : null}
          {secondaryContent ? <div className="video-parameter-picker__secondary">{secondaryContent}</div> : null}
        </VideoParameterPopover>
      ) : null}
    </div>
  )
}
