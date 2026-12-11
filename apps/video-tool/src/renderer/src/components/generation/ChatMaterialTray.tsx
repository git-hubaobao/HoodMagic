import { Maximize2, MoreHorizontal, X } from 'lucide-react'
import { type ReactNode, type Ref, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { ModalSurface } from '../ModalSurface'
import { type ComposerMaterial, ComposerMaterialStack, MaterialPreview } from './ComposerMaterialStack'
import { ComposerAddAsset } from './MediaComposer'
import { VideoParameterPopover } from './VideoParameterPopover'
import './composer-materials.css'

export type ChatMaterial = ComposerMaterial &
  Readonly<{
    expiresAt?: string
    retention?: 'chat_draft'
  }>

/** Chat supplies identities and actions. This presentation layer owns no imports, persistence or generation. */
export function ChatMaterialTray({
  items,
  chinese,
  onAdd,
  onRemove,
  addRef,
  removeRef,
  disabled = false,
  addLabel,
  renderControls,
  showAdd = true,
  extraItems = [],
  renderExtraItem,
}: Readonly<{
  items: readonly ChatMaterial[]
  chinese: boolean
  onAdd?(): void
  onRemove(id: string): void
  addRef?: Ref<HTMLButtonElement>
  removeRef?: (id: string, element: HTMLButtonElement | null) => void
  disabled?: boolean
  addLabel: string
  renderControls?: (id: string) => ReactNode
  showAdd?: boolean
  extraItems?: readonly ComposerMaterial[]
  renderExtraItem?: (item: ComposerMaterial) => ReactNode
}>) {
  const [previewId, setPreviewId] = useState<string>()
  const [controlsId, setControlsId] = useState<string>()
  const [now, setNow] = useState(Date.now)
  const [failedPreviews, setFailedPreviews] = useState<Record<string, string>>({})
  const previewFailed = (id: string, url: string) =>
    setFailedPreviews((current) => (current[id] === url ? current : { ...current, [id]: url }))
  const previewOpener = useRef<HTMLButtonElement | null>(null)
  const controlsOpener = useRef<HTMLButtonElement | null>(null)
  const addButton = useRef<HTMLButtonElement | null>(null)
  const stackButton = useRef<HTMLButtonElement | null>(null)
  const trayRoot = useRef<HTMLDivElement | null>(null)
  const removeButtons = useRef(new Map<string, HTMLButtonElement>())
  const pendingRemoval = useRef<{ id: string; nextIds: string[] } | null>(null)
  const titleId = useId()
  useLayoutEffect(() => {
    const pending = pendingRemoval.current
    if (!pending || items.some((item) => item.id === pending.id)) return
    pendingRemoval.current = null
    const nextId = pending.nextIds.find((id) => items.some((item) => item.id === id))
    // Resolve after commit: a two-item stack becomes a newly mounted single tile.
    const frame = requestAnimationFrame(() => {
      const next = nextId ? removeButtons.current.get(nextId) : undefined
      const target =
        next ??
        addButton.current ??
        stackButton.current ??
        removeButtons.current.values().next().value ??
        trayRoot.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')
      if (target?.isConnected && !target.disabled) target.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [items])
  useEffect(() => {
    // One expiry wake-up, not a polling loop. Retention is Main-authored.
    const expiry = Math.min(
      ...items
        .filter((item) => !item.retention)
        .map((item) => Date.parse(item.expiresAt ?? ''))
        .filter((time) => time > Math.max(now, Date.now())),
    )
    if (!Number.isFinite(expiry)) return
    const timer = setTimeout(() => setNow(Date.now()), Math.min(2_147_483_647, Math.max(1, expiry - Date.now() + 1)))
    return () => clearTimeout(timer)
  }, [items, now])
  const materials = items.map((item) => {
    const expired =
      item.expiresAt !== undefined &&
      !item.retention &&
      (!Number.isFinite(Date.parse(item.expiresAt)) || Date.parse(item.expiresAt) <= Math.max(now, Date.now()))
    return expired
      ? { ...item, previewUrl: undefined, unavailable: chinese ? '已过期，请重新添加' : 'Expired; add again' }
      : item.previewUrl && failedPreviews[item.id] === item.previewUrl
        ? {
            ...item,
            previewUrl: undefined,
            unavailable: chinese ? '预览不可用，请重新添加' : 'Preview unavailable; add again',
          }
        : item
  })
  const preview = materials.find((item) => item.id === previewId)
  const combined = [...extraItems, ...materials]
  const extraIds = new Set(extraItems.map((item) => item.id))
  const previewUnavailable = () => {
    if (preview?.previewUrl) previewFailed(preview.id, preview.previewUrl)
  }
  useEffect(() => {
    if (previewId && !items.some((item) => item.id === previewId)) setPreviewId(undefined)
    if (controlsId && !items.some((item) => item.id === controlsId)) setControlsId(undefined)
  }, [items, previewId, controlsId])
  const controlsItem = materials.find((item) => item.id === controlsId)
  const closeControls = () => {
    setControlsId(undefined)
    const opener = controlsOpener.current
    ;(opener?.isConnected ? opener : addButton.current)?.focus({ preventScroll: true })
  }
  const tile = (item: ChatMaterial) => (
    <>
      <button
        type="button"
        className="chat-material-tray__preview"
        title={[item.title ?? item.label, item.role, item.unavailable].filter(Boolean).join(' · ')}
        aria-label={`${chinese ? '预览' : 'Preview'} ${item.label}`}
        disabled={disabled || !item.previewUrl || Boolean(item.unavailable)}
        onClick={(event) => {
          previewOpener.current = event.currentTarget
          setPreviewId(item.id)
        }}
      >
        <span className="composer-material__preview">
          <MaterialPreview key={item.id} item={item} onUnavailable={previewFailed} />
        </span>
        <span className="chat-material-tray__preview-focus" aria-hidden="true">
          <Maximize2 size={16} />
        </span>
      </button>
      <button
        type="button"
        className="chat-material-tray__remove"
        disabled={disabled}
        ref={(node) => {
          if (node) removeButtons.current.set(item.id, node)
          else removeButtons.current.delete(item.id)
          removeRef?.(item.id, node)
        }}
        aria-label={`${chinese ? '移除' : 'Remove'} ${item.label}`}
        title={`${chinese ? '移除' : 'Remove'} ${item.label}`}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation()
          // A supplied removeRef belongs to the asynchronous staging controller,
          // which restores focus only after release and the ready DOM commit.
          if (!removeRef) {
            const index = items.findIndex((candidate) => candidate.id === item.id)
            pendingRemoval.current = {
              id: item.id,
              nextIds: [...items.slice(index + 1), ...items.slice(0, index).reverse()].map((next) => next.id),
            }
          }
          onRemove(item.id)
        }}
      >
        <X size={16} aria-hidden="true" />
      </button>
      {renderControls ? (
        <button
          type="button"
          className="chat-material-tray__options"
          disabled={disabled}
          aria-label={`${chinese ? '素材选项' : 'Material options'} ${item.label}`}
          aria-haspopup="dialog"
          aria-expanded={controlsId === item.id}
          title={[item.role, item.title ?? item.label].filter(Boolean).join(' · ')}
          onClick={(event) => {
            event.stopPropagation()
            controlsOpener.current = event.currentTarget
            setControlsId((current) => (current === item.id ? undefined : item.id))
          }}
        >
          <MoreHorizontal size={16} aria-hidden="true" />
        </button>
      ) : null}
      {item.unavailable ? (
        <output aria-live="polite" className="chat-material-tray__unavailable">
          {item.unavailable}
        </output>
      ) : null}
    </>
  )
  const renderMaterial = (item: ComposerMaterial) =>
    extraIds.has(item.id) ? (
      renderExtraItem ? (
        renderExtraItem(item)
      ) : (
        <span className="composer-material__preview">
          <MaterialPreview item={item} />
        </span>
      )
    ) : (
      tile(item)
    )
  return (
    <div
      ref={trayRoot}
      className="chat-material-tray"
      data-composer-fixed-materials="true"
      data-material-count={combined.length}
      data-show-add={showAdd}
    >
      {showAdd ? (
        <ComposerAddAsset
          buttonRef={(node) => {
            addButton.current = node
            if (typeof addRef === 'function') addRef(node)
            else if (addRef) addRef.current = node
          }}
          label={addLabel}
          disabled={disabled || !onAdd}
          onClick={onAdd}
        />
      ) : null}
      {combined.length > 1 || (combined[0] && extraIds.has(combined[0].id)) ? (
        <ComposerMaterialStack
          items={combined}
          chinese={chinese}
          renderItem={renderMaterial}
          triggerRef={stackButton}
          onPreviewError={(id, url) => {
            if (!extraIds.has(id)) previewFailed(id, url)
          }}
        />
      ) : materials[0] ? (
        <div className="chat-material-tray__single">{tile(materials[0])}</div>
      ) : null}
      {controlsItem && renderControls ? (
        <VideoParameterPopover
          anchor={controlsOpener}
          trackPosition
          role="dialog"
          label={`${chinese ? '素材选项' : 'Material options'} ${controlsItem.label}`}
          className="chat-material-controls"
          onClose={closeControls}
        >
          <p>{controlsItem.title ?? controlsItem.label}</p>
          {controlsItem.unavailable ? <output>{controlsItem.unavailable}</output> : null}
          {renderControls(controlsItem.id)}
        </VideoParameterPopover>
      ) : null}
      <ModalSurface
        open={Boolean(preview)}
        portal
        labelledBy={titleId}
        openerRef={previewOpener}
        onClose={() => setPreviewId(undefined)}
        backdropClassName="modal-backdrop"
        surfaceClassName="chat-material-preview"
      >
        <header>
          <h2 id={titleId}>{preview?.label}</h2>
          <button
            type="button"
            className="icon-button"
            aria-label={chinese ? '关闭预览' : 'Close preview'}
            onClick={() => setPreviewId(undefined)}
          >
            <X size={18} />
          </button>
        </header>
        {preview?.previewUrl ? (
          <div className="chat-material-preview__media">
            {preview.kind === 'Video' ? (
              // biome-ignore lint/a11y/useMediaCaption: Imported preview media has no subtitle track; do not invent one.
              <video src={preview.previewUrl} controls playsInline preload="metadata" onError={previewUnavailable} />
            ) : preview.kind === 'Audio' ? (
              // biome-ignore lint/a11y/useMediaCaption: Imported preview audio has no transcript; do not invent one.
              <audio src={preview.previewUrl} controls preload="metadata" onError={previewUnavailable} />
            ) : (
              <MaterialPreview item={preview} onUnavailable={previewFailed} />
            )}
          </div>
        ) : (
          <output>
            {preview?.unavailable ?? (chinese ? '预览不可用，请重新添加' : 'Preview unavailable; add again')}
          </output>
        )}
      </ModalSurface>
    </div>
  )
}
