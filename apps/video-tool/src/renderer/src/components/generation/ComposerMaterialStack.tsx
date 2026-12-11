import { ChevronLeft, ChevronRight, FileText, Image as ImageIcon, Music2, Video, X } from 'lucide-react'
import { type ComponentProps, type ReactNode, type Ref, useLayoutEffect, useRef, useState } from 'react'
import { VideoParameterPopover } from './VideoParameterPopover'
import './composer-materials.css'

export type ComposerMaterial = Readonly<{
  id: string
  kind: 'Image' | 'Video' | 'Audio' | 'Text' | 'Document'
  label: string
  title?: string | undefined
  previewUrl?: string | undefined
  role?: string | undefined
  unavailable?: string | undefined
}>

export function MaterialPreview({
  item,
  onUnavailable,
}: {
  item: ComposerMaterial
  onUnavailable?: ((id: string, url: string) => void) | undefined
}) {
  const [failedUrl, setFailedUrl] = useState<string>()
  const failed = Boolean(item.previewUrl && failedUrl === item.previewUrl)
  const unavailable = () => {
    setFailedUrl(item.previewUrl)
    if (item.previewUrl) onUnavailable?.(item.id, item.previewUrl)
  }
  const Icon =
    item.kind === 'Video' ? Video : item.kind === 'Image' ? ImageIcon : item.kind === 'Audio' ? Music2 : FileText
  return (
    <>
      {!failed && item.previewUrl && item.kind === 'Image' ? (
        <img src={item.previewUrl} alt="" draggable={false} onError={unavailable} />
      ) : !failed && item.previewUrl && item.kind === 'Video' ? (
        <video
          src={item.previewUrl}
          muted
          preload="auto"
          playsInline
          onLoadedData={(event) => {
            const video = event.currentTarget
            if (Number.isFinite(video.duration) && video.duration > 0 && video.currentTime === 0)
              video.currentTime = Math.min(0.05, video.duration / 2)
          }}
          onError={unavailable}
        />
      ) : (
        <Icon size={22} aria-hidden="true" />
      )}
      {item.unavailable || failed ? (
        <span className="composer-material__unavailable" title={item.unavailable || '预览暂不可用'}>
          !
        </span>
      ) : null}
    </>
  )
}

/** A shared thumbnail; hosts own the stable identity and the mutation behind its remove action. */
export function ComposerMaterialItem({ item, previewButtonProps, showName = false, showRole = false,
  removeLabel, removeRef, onRemove, disabled = false, onPreviewError }: {
  item: ComposerMaterial
  previewButtonProps?: ComponentProps<'button'> | undefined
  showName?: boolean
  showRole?: boolean
  removeLabel?: string | undefined
  removeRef?: Ref<HTMLButtonElement> | undefined
  onRemove?: ComponentProps<'button'>['onClick'] | undefined
  disabled?: boolean
  onPreviewError?: ((id: string, url: string) => void) | undefined
}) {
  return <>
    <button type="button" className="composer-material__preview" aria-label={item.label}
      title={[item.title ?? item.label, item.role, item.unavailable].filter(Boolean).join(' · ')}
      onFocus={event => event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })}
      {...previewButtonProps}>
      <MaterialPreview key={item.id} item={item} onUnavailable={onPreviewError} />
    </button>
    {showName ? <span className="composer-material__name">{item.label}</span> : null}
    {showRole && item.role ? <span className="composer-material__role">{item.role}</span> : null}
    {onRemove ? <button type="button" className="canvas-composer-reference-remove composer-material__remove"
      ref={removeRef} aria-label={removeLabel} disabled={disabled}
      onClick={event => { event.stopPropagation(); onRemove(event) }}
      onPointerDown={event => event.stopPropagation()}><X size={16} /></button> : null}
  </>
}

/** Browses existing bindings only. It never imports, changes a role, or selects a different artifact. */
export function ComposerMaterialStack({
  items,
  chinese = true,
  renderItem,
  triggerRef,
  onPreviewError,
  popoverClassName,
}: {
  items: readonly ComposerMaterial[]
  chinese?: boolean
  renderItem?: (item: ComposerMaterial) => ReactNode
  triggerRef?: Ref<HTMLButtonElement>
  onPreviewError?: ((id: string, url: string) => void) | undefined
  popoverClassName?: string | undefined
}) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const composer = useRef<HTMLElement | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const expanded = open && items.length > 1
  useLayoutEffect(() => {
    if (items.length < 2) setOpen(false)
  }, [items.length])
  useLayoutEffect(() => {
    composer.current = items.length ? (trigger.current?.closest('.media-composer') ?? null) : null
  }, [items.length])
  useLayoutEffect(() => {
    if (expanded) list.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
  }, [expanded])
  if (!items.length) return null
  const item = items[0]
  if (items.length === 1 && item) {
    return (
      <div className="composer-material-single composer-material--interactive" data-composer-fixed-materials="true">
        {renderItem ? renderItem(item) : (
          <button
            type="button"
            className="composer-material__preview"
            aria-label={item.label}
            title={[item.title ?? item.label, item.role, item.unavailable].filter(Boolean).join(' · ')}
          >
            <MaterialPreview key={item.id} item={item} onUnavailable={onPreviewError} />
          </button>
        )}
      </div>
    )
  }
  const scroll = (direction: number) => list.current?.scrollBy({ left: direction * 360, behavior: 'smooth' })
  const close = () => {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }
  return (
    <div className="composer-material-stack" data-composer-fixed-materials="true">
      <button
        ref={(node) => {
          trigger.current = node
          if (typeof triggerRef === 'function') triggerRef(node)
          else if (triggerRef) triggerRef.current = node
        }}
        type="button"
        className="composer-material-stack__trigger"
        aria-expanded={expanded}
        aria-haspopup="dialog"
        aria-label={chinese ? `浏览 ${items.length} 项输入素材` : `Browse ${items.length} inputs`}
        title={items
          .map((item) => [item.title ?? item.label, item.role, item.unavailable].filter(Boolean).join(' · '))
          .join('\n')}
        onClick={() => setOpen((value) => !value)}
      >
        {items.slice(0, 3).map((item, index) => (
          <span
            key={item.id}
            className="composer-material-stack__layer"
            style={{ left: index * 6, top: 12 - index * 6, zIndex: 3 - index }}
          >
            <MaterialPreview item={item} onUnavailable={onPreviewError} />
          </span>
        ))}
        <span className="composer-material-stack__count">{items.length}</span>
      </button>
      {expanded ? (
        <VideoParameterPopover
          anchor={trigger}
          positionAnchor={composer}
          trackPosition
          role="dialog"
          label={chinese ? '已接入素材' : 'Connected materials'}
          className={['composer-material-popover', popoverClassName].filter(Boolean).join(' ')}
          onClose={close}
        >
          <button
            className="composer-material-popover__arrow"
            type="button"
            aria-label={chinese ? '向左浏览素材' : 'Previous materials'}
            onClick={() => scroll(-1)}
          >
            <ChevronLeft size={16} />
          </button>
          <div
            ref={list}
            role="toolbar"
            aria-label={chinese ? '输入素材列表' : 'Input materials'}
            className="composer-material-popover__list"
            onWheel={(event) => {
              event.stopPropagation()
              if (event.deltaX === 0) event.currentTarget.scrollLeft += event.deltaY
            }}
            onKeyDown={(event) => {
              const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button'))
              const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
              const next =
                event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? buttons.length - 1
                    : event.key === 'ArrowRight'
                      ? Math.min(index + 1, buttons.length - 1)
                      : event.key === 'ArrowLeft'
                        ? Math.max(0, index - 1)
                        : -1
              if (next >= 0) {
                event.preventDefault()
                event.stopPropagation()
                buttons[next]?.focus()
              }
            }}
          >
            {items.map((item) =>
              renderItem ? (
                <div key={item.id} className="composer-material composer-material--interactive">
                  {renderItem(item)}
                </div>
              ) : (
                <button
                  key={item.id}
                  type="button"
                  className="composer-material"
                  title={[item.label, item.role, item.unavailable].filter(Boolean).join(' · ')}
                  aria-label={[item.label, item.role, item.unavailable].filter(Boolean).join(' · ')}
                  onFocus={(event) => event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })}
                >
                  <span className="composer-material__preview">
                    <MaterialPreview item={item} onUnavailable={onPreviewError} />
                  </span>
                  <span className="composer-material__name">{item.label}</span>
                  {item.role ? <span className="composer-material__role">{item.role}</span> : null}
                </button>
              ),
            )}
          </div>
          <button
            className="composer-material-popover__arrow"
            type="button"
            aria-label={chinese ? '向右浏览素材' : 'Next materials'}
            onClick={() => scroll(1)}
          >
            <ChevronRight size={16} />
          </button>
        </VideoParameterPopover>
      ) : null}
    </div>
  )
}
