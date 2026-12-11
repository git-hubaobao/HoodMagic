import type { ImageSizeSelectionOption } from '@hoodmagic/image-core'
import { ChevronUp, Ratio, RectangleHorizontal, RectangleVertical, Sparkles, Square } from 'lucide-react'
import { type JSX, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { VideoParameterPopover } from '../components/generation/VideoParameterPopover'

import {
  getImageAspectRatioOptions,
  getImageParameterLabels,
  getImageResolutionOptions,
  type ImageAspectRatioOption,
  type ImageParameterLabelOverrides,
  type ImageParameterSelection,
  type ImageResolutionOption,
  resolveImageSizeForSelection,
} from './imageGenerationParameters'

export type ImageParameterPickerProps = Readonly<{
  sourceDefinedOutput?: boolean | undefined
  promptRequirement?: 'optional' | 'none' | undefined
  aspectRatio: ImageAspectRatioOption
  resolutionTier: ImageResolutionOption
  onChange?: (change: ImageParameterPickerChange) => void
  onAspectRatioChange?: (value: ImageAspectRatioOption) => void
  onResolutionTierChange?: (value: ImageResolutionOption) => void
  sizeSelections?: readonly ImageSizeSelectionOption[] | undefined
  supportedSizes?: readonly string[]
  defaultSize2k?: string
  defaultSize4k?: string
  currentSize?: string
  onSizeChange?: (value: string) => void
  onSelectionChange?: (selection: ImageParameterSelection, size: string) => void
  labels?: ImageParameterLabelOverrides
  disabled?: boolean
  secondaryContent?: ReactNode
  className?: string
  needsConfiguration?: boolean
  chinese?: boolean
  missingFields?: readonly string[]
}>

export type ImageParameterPickerChange = Readonly<{
  aspectRatio: ImageAspectRatioOption
  resolutionTier: ImageResolutionOption
  size: string
}>

const ratioIcon = (value: ImageAspectRatioOption): JSX.Element => {
  if (value === 'smart') return <Sparkles aria-hidden="true" size={15} />
  if (value === '1:1') return <Square aria-hidden="true" size={15} />
  if (value === '3:4' || value === '2:3' || value === '9:16') {
    return <RectangleVertical aria-hidden="true" size={15} />
  }
  if (value === '21:9' || value === '16:9' || value === '3:2' || value === '4:3') {
    return <RectangleHorizontal aria-hidden="true" size={15} />
  }
  return <Ratio aria-hidden="true" size={15} />
}

const classNames = (...values: Array<string | undefined>): string =>
  values.filter((value): value is string => Boolean(value?.trim())).join(' ')

const withDefaultSize = (defaultSize: string | undefined): Readonly<{ defaultSize?: string }> =>
  defaultSize === undefined ? {} : { defaultSize }

export function ImageParameterPicker({
  sourceDefinedOutput = false,
  promptRequirement,
  aspectRatio,
  resolutionTier,
  onChange,
  onAspectRatioChange,
  onResolutionTierChange,
  supportedSizes = [],
  sizeSelections,
  defaultSize2k,
  defaultSize4k,
  currentSize,
  onSizeChange,
  onSelectionChange,
  labels,
  disabled = false,
  className,
  secondaryContent,
  needsConfiguration = false,
  chinese = true,
  missingFields = [],
}: ImageParameterPickerProps): JSX.Element {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const panelId = useId()
  const localizedLabels = chinese
    ? labels
    : {
        aspectRatio: 'Aspect ratio',
        resolution: 'Resolution',
        smart: 'Auto',
        '1k': 'Standard 1K',
        '2k': 'High 2K',
        '4k': 'Ultra 4K',
        ...labels,
      }
  const resolvedLabels = getImageParameterLabels(localizedLabels)
  const aspectRatioOptions = getImageAspectRatioOptions(localizedLabels, sizeSelections)
  const resolutionOptions = getImageResolutionOptions(localizedLabels)
  const selectedRatioLabel = aspectRatioOptions.find((option) => option.value === aspectRatio)?.label ?? aspectRatio
  const selectedResolutionLabel =
    resolutionOptions.find((option) => option.value === resolutionTier)?.label ?? resolutionTier
  const configurationLabel = chinese ? '设置参数' : 'Set parameters'
  const triggerLabel = needsConfiguration
    ? configurationLabel
    : `${resolvedLabels.aspectRatio}: ${selectedRatioLabel}; ${resolvedLabels.resolution}: ${selectedResolutionLabel}`

  useEffect(() => {
    if (!open) return

    window.requestAnimationFrame(() => panelRef.current?.focus({ preventScroll: true }))
  }, [open])

  useEffect(() => {
    if (disabled) setOpen(false)
  }, [disabled])

  if (sourceDefinedOutput) return <details className="image-parameter-picker"><summary>{chinese ? '尺寸由参考图与服务决定' : 'Source-defined output size'}</summary><p>{promptRequirement === 'none' ? chinese ? '此服务不接受提示词，请留空。' : 'This service does not accept a prompt. Leave it empty.' : chinese ? '参考图比例与操作参数决定输出；不发送像素尺寸。' : 'The source and operation determine output dimensions; no pixel size is sent.'}</p>{secondaryContent}</details>

  const emitSelection = (next: ImageParameterSelection): void => {
    const nextSize = resolveImageSizeForSelection({
      ratio: next.ratio,
      resolution: next.resolution,
      supportedSizes,
      sizeSelections,
      ...withDefaultSize(next.resolution === '2k' ? defaultSize2k : defaultSize4k),
    })
    if (!nextSize) return
    if (!onChange && nextSize !== currentSize) onSizeChange?.(nextSize)
    onChange?.({
      aspectRatio: next.ratio,
      resolutionTier: next.resolution,
      size: nextSize,
    })
    onSelectionChange?.(next, nextSize)
  }
  const closeAndRestoreFocus = (): void => {
    setOpen(false)
    window.requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }))
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: the group owns trigger and portaled dialog keyboard events, not a form fieldset.
    <div
      className={classNames('image-parameter-picker', className)}
      role="group"
      data-resolution={resolutionTier}
      data-ratio={aspectRatio}
      ref={rootRef}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open && !event.nativeEvent.isComposing && event.keyCode !== 229) {
          event.preventDefault()
          event.stopPropagation()
          closeAndRestoreFocus()
        }
      }}
    >
      <button
        aria-controls={panelId}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={triggerLabel}
        className="image-parameter-picker__trigger"
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        ref={triggerRef}
        title={triggerLabel}
        type="button"
      >
        {ratioIcon(aspectRatio)}
        <span className="image-parameter-picker__trigger-ratio">
          {needsConfiguration ? configurationLabel : selectedRatioLabel}
        </span>
        {needsConfiguration ? null : (
          <span className="image-parameter-picker__trigger-resolution">{selectedResolutionLabel}</span>
        )}
        <ChevronUp aria-hidden="true" data-open={open} size={14} />
      </button>

      {open ? (
        <VideoParameterPopover
          anchor={triggerRef}
          onClose={closeAndRestoreFocus}
          label={triggerLabel}
          panelRef={panelRef}
          className="image-parameter-picker__popover"
          role="dialog"
          id={panelId}
        >
          <fieldset className="image-parameter-picker__section" disabled={disabled}>
            <legend className="image-parameter-picker__label">{resolvedLabels.aspectRatio}</legend>
            {missingFields.includes('size') ? <small role="note">{chinese ? '请选择' : 'Choose a value'}</small> : null}
            <div className="image-parameter-picker__options image-parameter-picker__options--ratios">
              {aspectRatioOptions.map((option) => {
                const supported = Boolean(
                  resolveImageSizeForSelection({
                    ratio: option.value,
                    resolution: resolutionTier,
                    supportedSizes,
                    sizeSelections,
                    ...withDefaultSize(resolutionTier === '2k' ? defaultSize2k : defaultSize4k),
                  }),
                )
                return (
                  <button
                    aria-label={option.label}
                    aria-pressed={!missingFields.includes('size') && option.value === aspectRatio}
                    className="image-parameter-picker__option"
                    disabled={!supported}
                    key={option.value}
                    onClick={() => {
                      if (!supported) return
                      if (!onChange) onAspectRatioChange?.(option.value)
                      emitSelection({
                        ratio: option.value,
                        resolution: resolutionTier,
                      })
                    }}
                    type="button"
                  >
                    <span className="selection-label">{ratioIcon(option.value)}</span>
                    <span>{option.label}</span>
                  </button>
                )
              })}
            </div>
          </fieldset>

          <fieldset className="image-parameter-picker__section" disabled={disabled}>
            <legend className="image-parameter-picker__label">{resolvedLabels.resolution}</legend>
            <div className="image-parameter-picker__options image-parameter-picker__options--resolutions">
              {resolutionOptions.map((option) => {
                const supported = Boolean(
                  resolveImageSizeForSelection({
                    ratio: aspectRatio,
                    resolution: option.value,
                    supportedSizes,
                    sizeSelections,
                    ...withDefaultSize(option.value === '2k' ? defaultSize2k : defaultSize4k),
                  }),
                )
                return (
                  <button
                    aria-label={option.label}
                    aria-pressed={!missingFields.includes('size') && option.value === resolutionTier}
                    className="image-parameter-picker__option"
                    disabled={!supported}
                    key={option.value}
                    onClick={() => {
                      if (!supported) return
                      if (!onChange) onResolutionTierChange?.(option.value)
                      emitSelection({
                        ratio: aspectRatio,
                        resolution: option.value,
                      })
                    }}
                    type="button"
                  >
                    <span>{option.label}</span>
                  </button>
                )
              })}
            </div>
          </fieldset>
          {secondaryContent ? <div className="video-parameter-picker__secondary">{secondaryContent}</div> : null}
        </VideoParameterPopover>
      ) : null}
    </div>
  )
}
