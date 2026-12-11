import type { VideoAnnotationMaterialProjection } from '@hoodmagic/video-core'
import { MoreHorizontal } from 'lucide-react'
import { forwardRef, useImperativeHandle, useRef, useState } from 'react'
import { type ComposerMaterial, ComposerMaterialStack } from './ComposerMaterialStack'
import { VideoParameterPopover } from './VideoParameterPopover'
import { formatAnnotationTime } from './videoAnnotationModel'
import { formatVideoAnnotationLabelTime } from './videoAnnotationTimeLabel'
import './video-annotation-materials.css'

export const formatAnnotationTimestamp = formatVideoAnnotationLabelTime
const sorted = (materials: readonly VideoAnnotationMaterialProjection[]) =>
  [...materials].sort((a, b) => a.timestamp - b.timestamp)

/** Presentation identity is namespaced; ordinary references keep their own durable IDs. */
export const videoAnnotationComposerMaterials = (
  materials: readonly VideoAnnotationMaterialProjection[],
): ComposerMaterial[] =>
  sorted(materials).map((material) => ({
    id: `annotation:${material.entryId}`,
    kind: 'Image',
    label: formatAnnotationTimestamp(material.timestamp),
    title: formatAnnotationTime(material.timestamp),
    previewUrl: material.previewUrl,
  }))

export function VideoAnnotationMaterialItem({
  material,
  chinese,
  disabled,
  onOpen,
  onActions,
}: {
  material: VideoAnnotationMaterialProjection
  chinese: boolean
  disabled?: boolean | undefined
  onOpen(frameId: string): void
  onActions?(entryId: string, anchor: HTMLButtonElement): void
}) {
  return (
    <>
      <button
        type="button"
        className="composer-material__preview"
        disabled={disabled}
        aria-label={`${chinese ? '继续编辑' : 'Edit'} ${formatAnnotationTime(material.timestamp)}`}
        title={formatAnnotationTime(material.timestamp)}
        onClick={() => onOpen(material.frameId)}
      >
        <img src={material.previewUrl} alt="" draggable={false} />
      </button>
      {onActions ? (
        <button
          type="button"
          className="video-annotation-stack__actions"
          disabled={disabled}
          aria-label={`${formatAnnotationTime(material.timestamp)} ${chinese ? '标注图片操作' : 'Annotation image actions'}`}
          onClick={(event) => onActions(material.entryId, event.currentTarget)}
        >
          <MoreHorizontal size={14} />
        </button>
      ) : null}
    </>
  )
}

export type VideoAnnotationMaterialsController = {
  flush(): Promise<void>
  openActions(entryId: string, anchor: HTMLButtonElement): void
}
type Props = {
  materials: readonly VideoAnnotationMaterialProjection[]
  chinese: boolean
  disabled?: boolean
  onOpen(frameId: string): void | Promise<void>
  onRemove(entryId: string): void | Promise<void>
}

/** Actions for the active projection. All text and reference history belongs to the prompt editor. */
export const VideoAnnotationMaterials = forwardRef<VideoAnnotationMaterialsController, Props>(
  function VideoAnnotationMaterials(props, ref) {
    const [menu, setMenu] = useState<string>()
    const [error, setError] = useState(false)
    const [busy, setBusy] = useState(false)
    const trigger = useRef<HTMLButtonElement | null>(null)
    const pending = useRef<Promise<void> | undefined>(undefined)
    const failed = useRef<(() => void | Promise<void>) | undefined>(undefined)
    useImperativeHandle(
      ref,
      () => ({
        flush: async () => {
          await pending.current
          if (failed.current) throw Error('Annotation action failed. Retry before generating.')
        },
        openActions: (id, anchor) => {
          trigger.current = anchor
          setMenu(id)
        },
      }),
      [],
    )
    const run = (action: () => void | Promise<void>) => {
      if (pending.current) return
      setBusy(true)
      const task = Promise.resolve()
        .then(action)
        .then(() => {
          failed.current = undefined
          setError(false)
          setMenu(undefined)
        })
      pending.current = task
      void task
        .catch(() => {
          failed.current = action
          setError(true)
        })
        .finally(() => {
          if (pending.current === task) {
            pending.current = undefined
            setBusy(false)
          }
        })
    }
    const material = props.materials.find((item) => item.entryId === menu)
    return (
      <>
        {error ? (
          <span role="alert" className="video-annotation-materials__error">
            {props.chinese ? '操作失败，输入已保留。请重试。' : 'Action failed. Your input is preserved. Retry.'}
            <button
              type="button"
              disabled={props.disabled || busy}
              onClick={() => failed.current && run(failed.current)}
            >
              {props.chinese ? '重试' : 'Retry'}
            </button>
          </span>
        ) : null}
        {material ? (
          <VideoParameterPopover
            anchor={trigger}
            label={props.chinese ? '标注操作' : 'Annotation actions'}
            onClose={() => setMenu(undefined)}
          >
            <button
              type="button"
              className="video-composer-control"
              disabled={props.disabled || busy}
              onClick={() => run(() => props.onOpen(material.frameId))}
            >
              {props.chinese ? '继续编辑此帧' : 'Edit this frame'}
            </button>
            <button
              type="button"
              className="video-composer-control"
              disabled={props.disabled || busy}
              onClick={() => run(() => props.onRemove(material.entryId))}
            >
              {props.chinese ? '移除标注图片' : 'Remove annotation image'}
            </button>
          </VideoParameterPopover>
        ) : null}
      </>
    )
  },
)
/** Annotation frames never enter ordinary referenceAssetIds. */
export function VideoAnnotationMaterialStack({
  materials,
  chinese,
  disabled,
  onOpen,
  onActions,
}: {
  materials: readonly VideoAnnotationMaterialProjection[]
  chinese: boolean
  disabled?: boolean
  onOpen(frameId: string): void
  onActions?(entryId: string, anchor: HTMLButtonElement): void
}) {
  if (!materials.length) return null
  return (
    <div className="video-annotation-stack" data-composer-fixed-materials="true">
      <ComposerMaterialStack
        chinese={chinese}
        items={videoAnnotationComposerMaterials(materials)}
        renderItem={(item) => {
          const material = materials.find((entry) => `annotation:${entry.entryId}` === item.id)
          if (!material) return null
          return (
            <VideoAnnotationMaterialItem
              material={material}
              chinese={chinese}
              disabled={disabled}
              onOpen={onOpen}
              {...(onActions ? { onActions } : {})}
            />
          )
        }}
      />
    </div>
  )
}
