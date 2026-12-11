import type { VideoAnnotationMaterialProjection } from '@hoodmagic/video-core'
import { forwardRef, type Ref, useImperativeHandle, useLayoutEffect, useRef } from 'react'
import type { PromptMentionQuery } from '../../workflow/promptMentionQuery'
import type { VideoPromptMaterialMentionCandidate } from '../workflow/videoPromptMaterialMentionModel'
import { createUnifiedVideoPromptController } from './unifiedVideoPromptController'
import type {
  UnifiedVideoPromptBinding,
  UnifiedVideoPromptChangeReason,
  UnifiedVideoPromptSnapshot,
} from './unifiedVideoPromptModel'
import './UnifiedVideoPromptEditor.css'

export type UnifiedVideoPromptEditorHandle = {
  flush(): Promise<string>
  insertReference(
    bindingId: string,
    context?: Readonly<{
      bindings?: readonly UnifiedVideoPromptBinding[]
      materials?: readonly VideoAnnotationMaterialProjection[]
      metadata?: unknown
    }>,
  ): void
  removeReference(bindingId: string): void
  /** Call before publishing the new metadata props: one Add/image replacement/menu-delete transaction. */
  commitSnapshot(value: string, metadata?: unknown): void
  applySnapshot(snapshot: UnifiedVideoPromptSnapshot): void
  focus(): void
  restoreSelection(selection: Readonly<{ start: number; end: number }>): void
  cancelFlush(): void
  getSelection(): Readonly<{ start: number; end: number }> | undefined
  getElement(): HTMLDivElement | null
}

export type UnifiedVideoPromptEditorProps = Readonly<{
  value: string
  bindings: readonly UnifiedVideoPromptBinding[]
  materials?: readonly VideoAnnotationMaterialProjection[] | undefined
  onChange(value: string): void
  chinese?: boolean | undefined
  disabled?: boolean | undefined
  onSelectEntry?: ((entryId: string) => void) | undefined
  ariaLabel?: string | undefined
  className?: string | undefined
  /** Include owner/session/sourceRevision; a change cancels old saves and clears old editing history. */
  scopeKey?: string | undefined
  /** Immutable owner snapshot, e.g. {annotationPrompt, frames}. Opaque to this editing kernel. */
  historyMetadata?: unknown
  onRestoreMetadata?: ((metadata: unknown) => void) | undefined
  onChangeSnapshot?:
    | ((snapshot: UnifiedVideoPromptSnapshot, reason: UnifiedVideoPromptChangeReason) => void)
    | undefined
  mentionCandidates?: readonly VideoPromptMaterialMentionCandidate[] | undefined
  /** Existing material-menu/template setters are user transactions in the same owner scope. */
  externalChangeAsTransaction?: boolean | undefined
  editorRootRef?: Ref<HTMLDivElement> | undefined
  onMentionQuery?:
    | ((
        query: PromptMentionQuery | undefined,
        value: string,
        selection: Readonly<{ start: number; end: number }>,
      ) => void)
    | undefined
  onMentionKeyDown?: ((event: KeyboardEvent) => boolean) | undefined
}>

/** One persistent native editing host. React never owns or reconciles its editable children. */
export const UnifiedVideoPromptEditor = forwardRef<UnifiedVideoPromptEditorHandle, UnifiedVideoPromptEditorProps>(
  function UnifiedVideoPromptEditor(props, ref) {
    const editor = useRef<HTMLDivElement>(null)
    const latest = useRef(props)
    latest.current = props
    const controller = useRef<ReturnType<typeof createUnifiedVideoPromptController> | undefined>(undefined)
    controller.current ??= createUnifiedVideoPromptController({
      root: () => editor.current,
      props: () => latest.current,
    })
    const editing = controller.current
    useImperativeHandle(ref, () => editing, [editing])
    useLayoutEffect(() => {
      editing.sync()
    })
    useLayoutEffect(() => editing.bind(), [editing])
    useLayoutEffect(() => {
      const externalRef = props.editorRootRef
      if (typeof externalRef === 'function') {
        const cleanup = externalRef(editor.current)
        return () => {
          if (typeof cleanup === 'function') cleanup()
          else externalRef(null)
        }
      }
      if (externalRef) {
        externalRef.current = editor.current
        return () => {
          externalRef.current = null
        }
      }
    }, [props.editorRootRef])
    const chinese = props.chinese !== false
    return (
      <div
        className={['unified-video-prompt-editor', props.className].filter(Boolean).join(' ')}
        data-disabled={props.disabled ? 'true' : 'false'}
      >
        {/* biome-ignore lint/a11y/useSemanticElements: native contentEditable is needed for immutable reference chips and native selection. */}
        <div
          aria-disabled={props.disabled ?? false}
          aria-label={props.ariaLabel ?? (chinese ? '视频修改提示词' : 'Video editing prompt')}
          aria-multiline="true"
          className="unified-video-prompt-editor__body nodrag nopan nowheel nokey"
          contentEditable={!props.disabled}
          data-placeholder={chinese ? '描述修改内容' : 'Describe your changes'}
          ref={editor}
          role="textbox"
          spellCheck={!props.disabled}
          suppressContentEditableWarning
          tabIndex={props.disabled ? -1 : 0}
        />
      </div>
    )
  },
)
