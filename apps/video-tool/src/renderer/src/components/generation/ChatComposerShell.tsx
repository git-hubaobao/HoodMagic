import { type DragEventHandler, forwardRef, type ReactNode } from 'react'
import type { GenerationMediaKind } from '../../image/imageComposerModel'
import { MediaComposer } from './MediaComposer'

export type ChatComposerShellProps = Readonly<{
  mediaKind: GenerationMediaKind | 'text'
  referenceSlot?: ReactNode
  promptSlot?: ReactNode
  toolbarSlot?: ReactNode
  submitSlot?: ReactNode
  children?: ReactNode
  statusSlot?: ReactNode
  dragActive?: boolean
  onDragOver?: DragEventHandler<HTMLDivElement> | undefined
  onDragLeave?: DragEventHandler<HTMLDivElement> | undefined
  onDrop?: DragEventHandler<HTMLDivElement> | undefined
}>

export const ChatComposerShell = forwardRef<HTMLDivElement, ChatComposerShellProps>(function ChatComposerShell(
  {
    mediaKind,
    referenceSlot,
    promptSlot,
    toolbarSlot,
    submitSlot,
    children,
    statusSlot,
    dragActive = false,
    onDragOver,
    onDragLeave,
    onDrop,
  },
  ref,
) {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: drop boundary; all actions remain native child controls.
    <div
      className={dragActive ? 'dream-composer-card composer-drag-active' : 'dream-composer-card'}
      data-media-kind={mediaKind}
      data-composer-layout={promptSlot !== undefined || toolbarSlot !== undefined ? 'slots' : 'legacy'}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDrop={onDrop}
      ref={ref}
    >
      {submitSlot !== undefined ? (
        <MediaComposer
          references={referenceSlot}
          prompt={promptSlot}
          identity={toolbarSlot}
          parameters={null}
          submit={submitSlot}
          topContent={children}
        />
      ) : (
        <>
          {referenceSlot !== undefined ? <div className="dream-reference-slot">{referenceSlot}</div> : null}
          {promptSlot !== undefined ? <div className="dream-prompt-slot">{promptSlot}</div> : null}
          {toolbarSlot !== undefined ? <div className="dream-toolbar-slot">{toolbarSlot}</div> : null}
          {promptSlot !== undefined || toolbarSlot !== undefined ? (
            <div className="dream-options-slot">{children}</div>
          ) : (
            children
          )}
        </>
      )}
      {statusSlot ? <div className="dream-composer-status-slot">{statusSlot}</div> : null}
    </div>
  )
})

ChatComposerShell.displayName = 'ChatComposerShell'
