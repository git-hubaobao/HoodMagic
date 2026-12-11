import { CircleAlert, Plus, RefreshCw, Send, Square, X } from 'lucide-react'
import {
  type ClipboardEventHandler,
  forwardRef,
  type ReactNode,
  type Ref,
  type TextareaHTMLAttributes,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { SelectMenu } from '../SelectMenu'
import './video-composer.css'
import './composer-materials.css'

export type ComposerChoice = {
  value: string
  options: {
    value: string
    label: string
    menuLabel?: string | undefined
    disabled?: boolean
    disabledReason?: string | undefined
    group?: string
  }[]
  onChange(value: string): void
  label: string
  searchLabel?: string | false | undefined
  disabled?: boolean
}

/** Display only: the selected value is always the original configuration identity. */
export function compactModelLabel(label: string) {
  const known = label.match(/(?:doubao[- ]?)?seedance[- ]?(\d+(?:[-.]\d+)?)/i)
  if (known) return `Seedance ${known[1]?.replace('-', '.')}`
  return label.length > 18 ? `${label.slice(0, 16)}…` : label
}

export function ComposerSelect({ choice, model = false }: { choice: ComposerChoice; model?: boolean }) {
  const selected = choice.options.find((option) => option.value === choice.value)
  return (
    <SelectMenu
      appearance="text"
      value={choice.value}
      options={choice.options}
      onChange={choice.onChange}
      ariaLabel={choice.label}
      disabled={choice.disabled}
      className={`media-composer__choice${model ? ' media-composer__model' : ''}`}
      menuClassName={`media-composer__menu${model ? ' media-composer__menu--model' : ''}`}
      displayValue={model ? compactModelLabel(selected?.label ?? choice.label) : (selected?.label ?? choice.label)}
      searchLabel={model ? undefined : choice.searchLabel || undefined}
    />
  )
}

/** Do not join a native resize delivery or mutate layout inside its callback. */
const observeComposerResize = (elements: readonly HTMLElement[], update: () => void): (() => void) => {
  let active = true
  let pending: number | undefined
  let observer: ResizeObserver | undefined
  const subscription = requestAnimationFrame(() => {
    if (!active) return
    observer = new ResizeObserver(() => {
      if (!active || pending !== undefined) return
      pending = requestAnimationFrame(() => {
        pending = undefined
        if (active) update()
      })
    })
    elements.forEach((element) => {
      observer?.observe(element)
    })
  })
  return () => {
    active = false
    cancelAnimationFrame(subscription)
    if (pending !== undefined) cancelAnimationFrame(pending)
    observer?.disconnect()
  }
}

export const ComposerPrompt = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement> & { variant?: 'canvas'; compactEmpty?: boolean }
>(function ComposerPrompt({ variant, compactEmpty, ...props }, ref) {
  const local = useRef<HTMLTextAreaElement | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: remeasure the DOM after each controlled value change.
  useLayoutEffect(() => {
    const input = local.current
    if (!input) return
    const measure = () => {
      input.style.height = '0px'
      input.style.height = `${Math.min(160, Math.max(compactEmpty && !props.value ? 22 : 72, input.scrollHeight))}px`
    }
    measure()
    // Canvas width follows the available stage; remeasure wrapped text without reacting to our own height writes.
    let width = input.clientWidth
    return observeComposerResize([input], () => {
      if (input.clientWidth === width) return
      width = input.clientWidth
      measure()
    })
  }, [props.value, variant, compactEmpty])
  return (
    <textarea
      {...props}
      ref={(node) => {
        local.current = node
        if (typeof ref === 'function') ref(node)
        else if (ref) ref.current = node
      }}
      className={`media-composer__textarea ${props.className ?? ''}`}
    />
  )
})

export function ComposerAsset({
  label,
  previewUrl,
  kind,
  onClick,
  onRemove,
  roleControl,
  disabled = false,
  removeRef,
  buttonRef,
  title,
  statusLabel,
  removeLabel,
  actionLabel,
  primaryVideo = false,
}: {
  label: string
  previewUrl?: string | undefined
  kind?: 'Image' | 'Video' | 'Audio'
  onClick?: (() => void) | undefined
  onRemove?: (() => void) | undefined
  roleControl?: ReactNode
  disabled?: boolean
  removeRef?: Ref<HTMLButtonElement>
  buttonRef?: Ref<HTMLButtonElement>
  title?: string
  statusLabel?: string | undefined
  removeLabel?: string
  actionLabel?: string
  primaryVideo?: boolean
}) {
  return (
    <div
      className={`media-composer__asset${primaryVideo && !previewUrl ? ' media-composer__asset--primary-empty' : ''}`}
      data-composer-primary-video={primaryVideo || undefined}
      title={title ?? label}
    >
      <button
        ref={buttonRef}
        type="button"
        className="media-composer__asset-main"
        onClick={onClick}
        disabled={disabled}
        aria-label={actionLabel ?? label}
      >
        {previewUrl && kind === 'Video' ? (
          <video muted preload="metadata" src={previewUrl} />
        ) : previewUrl && kind === 'Image' ? (
          <img src={previewUrl} alt="" />
        ) : (
          <Plus size={16} aria-hidden="true" />
        )}
        {primaryVideo ? <span>{label}</span> : null}
        {statusLabel ? (
          <span role="img" className="media-composer__asset-status" title={statusLabel} aria-label={statusLabel}>
            <CircleAlert size={12} aria-hidden="true" />
          </span>
        ) : null}
      </button>
      {onRemove ? (
        <button
          ref={removeRef}
          className="media-composer__asset-remove"
          type="button"
          disabled={disabled}
          aria-label={removeLabel ?? `移除 ${label}`}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            onRemove()
          }}
        >
          <X size={16} aria-hidden="true" />
        </button>
      ) : null}
      {roleControl ? <div className="media-composer__asset-role">{roleControl}</div> : null}
    </div>
  )
}

export function ComposerAddAsset({
  onClick,
  disabled,
  label,
  buttonRef,
  onPaste,
  title,
}: {
  onClick?: (() => void) | undefined
  disabled?: boolean
  label: string
  buttonRef?: Ref<HTMLButtonElement>
  onPaste?: ClipboardEventHandler<HTMLButtonElement>
  title?: string
}) {
  return (
    <button
      ref={buttonRef}
      className="media-composer__add"
      type="button"
      onClick={onClick}
      onPaste={onPaste}
      disabled={disabled}
      aria-label={label}
      title={title ?? label}
    >
      <Plus size={16} aria-hidden="true" />
    </button>
  )
}

export function ComposerSubmit({
  label,
  disabled,
  reason,
  onClick,
  status = 'run',
  type = 'button',
  icon,
}: {
  label: string
  disabled?: boolean
  reason?: string | undefined
  onClick?(): void
  status?: 'run' | 'cancel' | 'retry' | 'busy'
  type?: 'button' | 'submit'
  icon?: ReactNode
}) {
  const reasonId = useId()
  return (
    // biome-ignore lint/a11y/useSemanticElements: focusable help wrapper must not apply fieldset disabled semantics to its button.
    <span
      className="media-composer__submit-help"
      role="group"
      tabIndex={disabled ? 0 : undefined}
      aria-label={disabled ? label : undefined}
      aria-describedby={disabled && reason ? reasonId : undefined}
      title={reason ?? label}
    >
      <button
        type={type}
        className="media-composer__send"
        data-action={status}
        aria-label={label}
        aria-busy={status === 'busy'}
        disabled={disabled}
        aria-describedby={disabled && reason ? reasonId : undefined}
        onClick={onClick}
      >
        {icon ?? (status === 'cancel' ? (
          <Square size={16} />
        ) : status === 'retry' || status === 'busy' ? (
          <RefreshCw size={16} />
        ) : (
          <Send size={16} />
        ))}
      </button>
      {disabled && reason ? (
        <span id={reasonId} className="media-composer__disabled-reason">
          {reason}
        </span>
      ) : null}
    </span>
  )
}

export function MediaComposer({
  variant,
  toolbarExtras,
  references,
  hasReferences = Boolean(references),
  topContent,
  identity,
  prompt,
  mode,
  modeDisplay,
  model,
  operationChoice,
  parameters,
  action,
  submit,
  videoEditInline,
  overallPromptEmpty,
}: {
  variant?: 'canvas' | 'chat'
  toolbarExtras?: ReactNode
  references?: ReactNode
  /** Business projection: a React element may render no visible material. */
  hasReferences?: boolean
  topContent?: ReactNode
  identity?: ReactNode
  prompt: ReactNode
  modeDisplay?: ReactNode
  mode?: ComposerChoice
  model?: ComposerChoice
  operationChoice?: ComposerChoice
  parameters: ReactNode
  action?: ReactNode
  submit: ReactNode
  videoEditInline?: boolean
  overallPromptEmpty?: boolean
}) {
  const contentRef = useRef<HTMLDivElement>(null)
  const materialStrip = useRef<HTMLDivElement>(null)
  const [materialsAbove, setMaterialsAbove] = useState(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: remeasure when the host replaces its material subtree.
  useLayoutEffect(() => {
    const content = contentRef.current
    const strip = materialStrip.current
    if (!content || !strip || !hasReferences) {
      setMaterialsAbove(false)
      return
    }
    const measure = () => {
      // Reflow only when the actual combination leaves less than a readable prompt.
      setMaterialsAbove(strip.scrollWidth > 112 && content.clientWidth - strip.scrollWidth - 12 < 220)
    }
    measure()
    return observeComposerResize([content, strip], measure)
  }, [hasReferences, references])
  const [expanded, setExpanded] = useState(false)
  const [hiddenCount, setHiddenCount] = useState(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: remeasure when the host replaces its reference subtree.
  useLayoutEffect(() => {
    const strip = materialStrip.current
    if (!strip) return
    const update = () => {
      const assets = Array.from(strip.querySelectorAll<HTMLElement>('.media-composer__asset')).filter(
        (asset) => !asset.closest('[data-composer-fixed-materials]'),
      )
      const limit = (strip.closest('.media-composer')?.clientWidth ?? 640) < 640 ? 1 : 2
      assets.forEach((asset, index) => {
        asset.hidden = !expanded && index >= limit
      })
      setHiddenCount(Math.max(0, assets.length - limit))
    }
    update()
    const mutation = new MutationObserver(update)
    mutation.observe(strip, { childList: true, subtree: true })
    const stopResize = observeComposerResize([strip], update)
    return () => {
      mutation.disconnect()
      stopResize()
    }
  }, [references, expanded])
  const controls = (
    <>
      <div className="media-composer__identity">
        {identity}
        {modeDisplay ?? (mode ? <ComposerSelect choice={mode} /> : null)}
        {variant === 'chat' && operationChoice ? <ComposerSelect choice={operationChoice} /> : null}
        {model ? <ComposerSelect choice={model} model /> : null}
        {variant !== 'chat' && operationChoice ? <ComposerSelect choice={operationChoice} /> : null}
      </div>
      <div className="media-composer__parameters">
        {parameters}
        {toolbarExtras}
        {action}
      </div>
    </>
  )
  return (
    <div
      data-composer-variant={variant}
      data-video-edit-inline={videoEditInline || undefined}
      data-overall-prompt-empty={overallPromptEmpty || undefined}
      className="media-composer video-composer-surface nodrag nopan nowheel"
      onPointerDown={(event) => {
        event.stopPropagation()
        if (!videoEditInline || event.button !== 0 || event.defaultPrevented) return
        const target = event.target
        if (
          !(target instanceof Element) ||
          target.closest(
            'button,input,select,textarea,a,label,summary,[role="button"],[role="option"],[role="combobox"],[contenteditable],.media-composer__references',
          )
        )
          return
        const editor = event.currentTarget.querySelector<HTMLElement>(
          '.unified-video-prompt-editor__body[contenteditable="true"]',
        )
        if (!editor) return
        event.preventDefault()
        editor.focus({ preventScroll: true })
      }}
    >
      {topContent}
      {hasReferences || prompt ? (
        <div
          ref={contentRef}
          className="media-composer__content"
          data-material-rail={hasReferences ? 'true' : undefined}
          data-materials-above={materialsAbove || undefined}
        >
          {hasReferences ? (
            <div ref={materialStrip} className="media-composer__references" data-expanded={expanded}>
              {references}
              {hiddenCount > 0 ? (
                <button
                  className="media-composer__more"
                  type="button"
                  aria-label={expanded ? '收起素材' : `展开其余 ${hiddenCount} 个素材`}
                  onClick={() => setExpanded(!expanded)}
                >
                  {expanded ? '−' : `+${hiddenCount}`}
                </button>
              ) : null}
            </div>
          ) : null}
          {prompt ? <div className="media-composer__prompt">{prompt}</div> : null}
        </div>
      ) : null}
      <div className="media-composer__toolbar">
        {variant === 'canvas' || variant === 'chat' ? (
          <div className="media-composer__controls">{controls}</div>
        ) : (
          controls
        )}
        <div className="media-composer__submit">{submit}</div>
      </div>
    </div>
  )
}
