import type { AssetItem, AssetType } from '@hoodmagic/video-core'
import { Image as ImageIcon, type LucideIcon, RefreshCw, Video, Volume2, X } from 'lucide-react'
import {
  type ChangeEvent,
  type JSX,
  type KeyboardEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { assetTypeLabel, formatMessage, formatNumber, getCopy } from '../../i18n'
import {
  createReferencePickerController,
  getReferencePickerView,
  handleReferencePickerKey,
  type ReferencePickerCount,
  setReferencePickerActiveIndex,
  setReferencePickerQuery,
} from '../../workflow/canvasReferencePickerController'
import type { ReferencePickerPoint } from '../../workflow/canvasReferencePickerModel'
import { AssetPreviewDetails } from '../assets/AssetPreviewDetails'
import { AssetThumbnail } from '../assets/AssetThumbnail'
import { assetDisplayName, assetSelectionDisabledReason, assetThumbnailProps } from '../assets/assetDisplay'
import './canvas-assets.css'

export type CanvasReferencePickerProps = Readonly<{
  language: 'zh' | 'en'
  mediaType: AssetType
  assets: readonly AssetItem[]
  currentCount: ReferencePickerCount
  model?: string | import('@hoodmagic/video-core').VideoModelInputRules
  position: ReferencePickerPoint
  refreshing?: boolean
  queryError?: string | undefined
  selectedAssetIds?: readonly string[] | undefined
  allowLocal?: boolean | undefined
  onSelect: (asset: AssetItem) => void
  onClose: () => void
  onRefresh: () => void
  onMeasure?: (size: Readonly<{ width: number; height: number }>) => void
}>

const MEDIA_ICONS: Readonly<Record<AssetType, LucideIcon>> = {
  Image: ImageIcon,
  Video,
  Audio: Volume2,
}

const useClientLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

export const CanvasReferencePicker = ({
  language,
  mediaType,
  assets,
  currentCount,
  model = '',
  position,
  refreshing = false,
  queryError,
  selectedAssetIds = [],
  allowLocal = true,
  onSelect,
  onClose,
  onRefresh,
  onMeasure,
}: CanvasReferencePickerProps): JSX.Element => {
  const [controller, setController] = useState(() =>
    createReferencePickerController(mediaType, currentCount, model, allowLocal),
  )
  const optionPrefix = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const view = useMemo(() => getReferencePickerView(controller, assets), [assets, controller])
  const copy = getCopy(language)
  const t = copy.canvas
  const mediaLabel = assetTypeLabel(mediaType, language)
  const Icon = MEDIA_ICONS[mediaType]
  const activeIndex = Math.max(
    0,
    Math.min(
      controller.activeAssetId
        ? view.options.findIndex((asset) => asset.id === controller.activeAssetId)
        : controller.activeIndex,
      view.options.length - 1,
    ),
  )
  const activeAsset = view.options[activeIndex]

  useEffect(() => {
    // Quota/options refresh must not erase query or move the current candidate.
    setController((current) =>
      current.mediaType === mediaType
        ? { ...current, currentCount, model, allowLocal }
        : createReferencePickerController(mediaType, currentCount, model, allowLocal),
    )
  }, [currentCount, mediaType, model, allowLocal])

  useClientLayoutEffect(() => {
    searchRef.current?.focus({ preventScroll: true })
  }, [])

  useClientLayoutEffect(() => {
    const panel = panelRef.current
    if (!panel || !onMeasure) return
    const measure = (): void => {
      const bounds = panel.getBoundingClientRect()
      onMeasure({ width: bounds.width, height: bounds.height })
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(panel)
    return () => observer.disconnect()
  }, [onMeasure])

  useEffect(() => {
    const handleOutsidePointer = (event: PointerEvent): void => {
      if (event.target instanceof Node && !panelRef.current?.contains(event.target)) {
        onClose()
      }
    }
    document.addEventListener('pointerdown', handleOutsidePointer, true)
    return () => document.removeEventListener('pointerdown', handleOutsidePointer, true)
  }, [onClose])

  useEffect(() => {
    const handleDocumentKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      onClose()
    }
    document.addEventListener('keydown', handleDocumentKeyDown)
    return () => document.removeEventListener('keydown', handleDocumentKeyDown)
  }, [onClose])

  const handleQueryChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const query = event.currentTarget.value
    setController((current) => setReferencePickerQuery(current, query))
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (
      event.nativeEvent.isComposing ||
      event.nativeEvent.keyCode === 229 ||
      (event.key !== 'ArrowDown' &&
        event.key !== 'ArrowUp' &&
        event.key !== 'Enter' &&
        event.key !== 'Home' &&
        event.key !== 'End')
    ) {
      return
    }
    if (event.target !== searchRef.current && event.target !== panelRef.current?.querySelector('[role=listbox]')) return
    event.preventDefault()
    event.stopPropagation()
    const result = handleReferencePickerKey(controller, event.key, assets)
    setController(result.controller)
    if (result.selectedAsset && !selectedAssetIds.includes(result.selectedAsset.id)) onSelect(result.selectedAsset)
    if (result.closeRequested) onClose()
  }

  return (
    <div
      aria-label={formatMessage(t.referencePickerTitle, { type: mediaLabel })}
      className="canvas-reference-picker canvas-assets-picker nokey nodrag"
      onKeyDown={handleKeyDown}
      ref={panelRef}
      role="dialog"
      style={{ left: position.x, top: position.y }}
    >
      <header className="canvas-reference-picker-header">
        <Icon aria-hidden="true" data-media-icon={mediaType} size={18} />
        <strong>{formatMessage(t.referencePickerTitle, { type: mediaLabel })}</strong>
        <button
          aria-label={copy.common.close}
          className="canvas-reference-picker-close"
          onClick={onClose}
          type="button"
        >
          <X aria-hidden="true" size={16} />
        </button>
      </header>
      <input
        role="combobox"
        aria-expanded="true"
        aria-controls={`${optionPrefix}-options`}
        aria-activedescendant={activeAsset ? `${optionPrefix}-${activeIndex}` : undefined}
        aria-label={formatMessage(t.referencePickerSearch, { type: mediaLabel })}
        onChange={handleQueryChange}
        ref={searchRef}
        type="search"
        value={controller.query}
      />
      <div className="canvas-reference-picker-meta">
        <span>
          {formatMessage(t.referencePickerProcessing, {
            count: formatNumber(view.processingCount, language),
            type: mediaLabel,
          })}
        </span>
        {view.currentCount !== null ? (
          <span>
            {formatMessage(t.referencePickerCounter, {
              count: formatNumber(view.currentCount, language),
              limit: formatNumber(view.limit, language),
              type: mediaLabel,
            })}
          </span>
        ) : null}
      </div>
      {queryError ? (
        <p className="canvas-assets-query-error" role="alert">
          {queryError}
          {assets.length > 0 ? t.referencePickerPreviousData : ''}
        </p>
      ) : null}
      {refreshing ? <output className="canvas-assets-status">{t.referencePickerLoading}</output> : null}
      {view.empty && !queryError && !refreshing ? (
        <p className="canvas-reference-picker-empty">{formatMessage(t.referencePickerEmpty, { type: mediaLabel })}</p>
      ) : (
        <div
          className="canvas-reference-picker-options"
          role="listbox"
          id={`${optionPrefix}-options`}
          aria-label={mediaLabel}
          aria-multiselectable="true"
          tabIndex={0}
          aria-activedescendant={activeAsset ? `${optionPrefix}-${activeIndex}` : undefined}
        >
          {view.options.map((asset, index) => {
            const reason = assetSelectionDisabledReason(asset, language, allowLocal)
            const selected = selectedAssetIds.includes(asset.id)
            return (
              <button
                id={`${optionPrefix}-${index}`}
                className="canvas-reference-picker-option"
                aria-label={formatMessage(t.referencePickerOption, {
                  name: asset.name,
                  type: mediaLabel,
                })}
                aria-selected={selected}
                data-active={activeIndex === index ? 'true' : 'false'}
                disabled={Boolean(reason) || view.atLimit || selected}
                title={reason ?? asset.name}
                tabIndex={-1}
                key={asset.id}
                onClick={() => onSelect(asset)}
                onPointerMove={() =>
                  setController((current) => setReferencePickerActiveIndex(current, index, asset.id))
                }
                role="option"
                type="button"
              >
                <AssetThumbnail {...assetThumbnailProps(asset)} language={language} />
                <span className="canvas-asset-item-copy">
                  <strong>{assetDisplayName(asset.name)}</strong>
                  <small>
                    {assetTypeLabel(asset.assetType, language)}
                    {asset.videoInputMediaFacts?.durationSeconds !== undefined
                      ? formatMessage(t.referencePickerVideoDuration, {
                          seconds: formatNumber(asset.videoInputMediaFacts.durationSeconds, language),
                        })
                      : ''}
                  </small>
                  {reason ? <small>{reason}</small> : null}
                </span>
              </button>
            )
          })}
        </div>
      )}
      {activeAsset ? <AssetPreviewDetails key={activeAsset.id} asset={activeAsset} language={language} /> : null}
      <button
        aria-busy={refreshing}
        aria-label={t.referencePickerRefresh}
        className="canvas-reference-picker-refresh"
        disabled={refreshing}
        onClick={onRefresh}
        type="button"
      >
        <RefreshCw aria-hidden="true" size={15} />
        {t.referencePickerRefresh}
      </button>
      {mediaType === 'Audio' ? <p className="canvas-reference-picker-hint">{t.referencePickerAudioHint}</p> : null}
    </div>
  )
}
