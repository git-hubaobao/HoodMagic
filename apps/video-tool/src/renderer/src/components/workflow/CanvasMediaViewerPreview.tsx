import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { PreviewLocator } from '@hoodmagic/video-core'
import { Maximize2 } from 'lucide-react'
import { isValidElement, type JSX, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'

import type { CanvasMediaEditTarget, CanvasMediaSource } from '../../../../shared/ipc/canvasMediaWindow'
import { useCanvasMediaWindowEntry } from '../../features/canvasMediaWindow/CanvasMediaWindowEntryContext'
import { useImportedCanvasResults } from '../../features/projects/ImportedCanvasResultsContext'
import type { MediaViewerItem } from '../generation/MediaViewer'
import { ArtifactPreview } from './ArtifactPreview'
import { CanvasNodeVideoPlayer } from './CanvasNodeVideoPlayer'
import {
  CanvasNodeVideoPlaybackContext,
  canvasNodeVideoIdentity,
  hasCanvasSelectionModifier,
  isolateCanvasPreviewKeyboard,
} from './canvasNodeVideoPlayback'

export type CanvasMediaViewerPreviewProps = Readonly<{
  actionLabel: string
  actionCorner?: 'top-left' | 'top-right' | 'adjacent' | 'below'
  artifactId?: string | undefined
  children: ReactNode
  isolatePreviewInteractions?: boolean
  label: string
  language: InterfaceLanguage
  locator: PreviewLocator
  mediaType: 'image' | 'video'
  nodeId?: string | undefined
  projectId?: string | undefined
  workflowId?: string | undefined
  playbackIdentity?: string | undefined
  source?: CanvasMediaSource | undefined
  target?: CanvasMediaEditTarget | undefined
  previewEditAllowed?: boolean
}>

type PreviewInteractionEvent = Readonly<{
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
  stopPropagation(): void
}>

const stopPropagation = (event: PreviewInteractionEvent): void => event.stopPropagation()

const stopPropagationUnlessSelecting = (event: PreviewInteractionEvent): void => {
  if (!hasCanvasSelectionModifier(event)) event.stopPropagation()
}

export const mediaViewerItemForPreview = ({
  artifactId,
  label,
  locator,
  mediaType,
}: Pick<CanvasMediaViewerPreviewProps, 'artifactId' | 'label' | 'locator' | 'mediaType'>):
  | MediaViewerItem
  | undefined =>
  locator.kind === 'url'
    ? {
        kind: mediaType,
        src: locator.url,
        alt: label,
        ...(artifactId ? { artifactId } : {}),
      }
    : undefined

export const CanvasMediaViewerPreview = (props: CanvasMediaViewerPreviewProps): JSX.Element => {
  const importedContext = useImportedCanvasResults()
  const identity = canvasNodeVideoIdentity({
    ...props,
    projectId: props.projectId ?? importedContext?.workflow.projectId,
    workflowId: props.workflowId ?? importedContext?.workflow.id,
    url: props.locator.kind === 'url' ? props.locator.url : undefined,
  })
  return <CanvasMediaViewerPreviewContent key={identity} {...props} identity={identity} />
}

const CanvasMediaViewerPreviewContent = ({
  actionLabel,
  actionCorner = 'top-right',
  artifactId,
  children,
  isolatePreviewInteractions = false,
  label,
  language,
  locator,
  mediaType,
  nodeId,
  source,
  target,
  previewEditAllowed = true,
  identity,
}: CanvasMediaViewerPreviewProps & Readonly<{ identity: string }>): JSX.Element => {
  const [opening, setOpening] = useState(false)
  const [failed, setFailed] = useState(false)
  const alive = useRef(true)
  const pause = useRef<(() => void) | undefined>(undefined)
  const entry = useCanvasMediaWindowEntry()
  const item = mediaViewerItemForPreview({ artifactId, label, locator, mediaType })
  const playbackOwner = useMemo(
    () => ({
      identity,
      registerPause: (callback: () => void) => {
        pause.current = callback
        return () => {
          if (pause.current === callback) pause.current = undefined
        }
      },
    }),
    [identity],
  )
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  // ArtifactPreview retains its error/dimension callbacks. Legacy imported
  // originals and result cards supplied plain media: adapt them here too.
  const preview =
    mediaType === 'video' && item && !(isValidElement(children) && children.type === ArtifactPreview) ? (
      <CanvasNodeVideoPlayer src={item.src} label={label} language={language} />
    ) : (
      children
    )
  const isolateSurface = isolatePreviewInteractions && mediaType === 'image'

  return (
    <>
      <fieldset
        aria-label={label}
        className="workflow-node-media-viewer-preview"
        data-media-viewer-preview={mediaType}
        onClick={isolateSurface ? stopPropagationUnlessSelecting : undefined}
        onKeyDown={isolateSurface ? isolateCanvasPreviewKeyboard : undefined}
        onDoubleClick={isolateSurface ? stopPropagationUnlessSelecting : undefined}
        onPointerDown={isolateSurface ? stopPropagationUnlessSelecting : undefined}
        onPointerUp={isolateSurface ? stopPropagationUnlessSelecting : undefined}
        onWheel={isolateSurface ? stopPropagation : undefined}
        style={{ border: 0, height: '100%', margin: 0, minWidth: 0, padding: 0, position: 'relative', width: '100%' }}
      >
        <CanvasNodeVideoPlaybackContext.Provider value={playbackOwner}>
          {preview}
        </CanvasNodeVideoPlaybackContext.Provider>
        {item ? (
          <button
            aria-label={actionLabel}
            className="nodrag nowheel workflow-node-media-viewer-preview__trigger workflow-node-media-viewer-preview__trigger--compact"
            data-media-viewer-trigger={mediaType}
            disabled={opening || !nodeId || !source || !entry?.available}
            onClick={(event) => {
              if (hasCanvasSelectionModifier(event)) return
              event.stopPropagation()
              if (!nodeId || !source || !entry?.available || opening) return
              pause.current?.()
              setOpening(true)
              setFailed(false)
              void entry
                .open({ nodeId, source, ...(target ? { target } : {}) }, 'preview', { previewEditAllowed })
                .catch(() => {
                  if (alive.current) setFailed(true)
                })
                .finally(() => {
                  if (alive.current) setOpening(false)
                })
            }}
            onDoubleClick={stopPropagationUnlessSelecting}
            onPointerDown={stopPropagationUnlessSelecting}
            onPointerUp={stopPropagationUnlessSelecting}
            onWheel={stopPropagationUnlessSelecting}
            onKeyDown={isolateCanvasPreviewKeyboard}
            onKeyUp={isolateCanvasPreviewKeyboard}
            style={{
              alignItems: 'center',
              background: 'transparent',
              border: 0,
              borderRadius: 999,
              color: 'var(--text-primary)',
              cursor: 'pointer',
              display: 'inline-flex',
              height: 32,
              justifyContent: 'center',
              padding: 0,
              position: 'absolute',
              right: actionCorner === 'top-right' ? 8 : undefined,
              left: actionCorner === 'adjacent' ? 'calc(100% + 8px)' : (actionCorner === 'top-left' || actionCorner === 'below') ? 8 : undefined,
              top: actionCorner === 'below' ? 'calc(100% + 8px)' : actionCorner === 'adjacent' ? 40 : 8,
              transition: 'opacity 120ms ease',
              width: 32,
              zIndex: 1,
            }}
            title={actionLabel}
            type="button"
          >
            <Maximize2 aria-hidden="true" size={16} />
          </button>
        ) : null}
      </fieldset>
      {failed ? (
        <output role="alert">
          {language === 'zh' ? '无法打开预览窗口，请重试。' : 'Could not open the preview window. Please retry.'}
        </output>
      ) : null}
    </>
  )
}
