import type { VideoAnnotationFrame, VideoAnnotationObject } from '@hoodmagic/video-core'
import { annotationBounds } from './videoAnnotationModel'

/** The canvas and its thumbnail render the same content without selection UI. */
export function VideoAnnotationObjects({
  frame,
  objects,
  editingTextId,
  chinese,
  screenScale = 1,
  interactive = true,
}: {
  frame: VideoAnnotationFrame
  objects: readonly VideoAnnotationObject[]
  editingTextId?: string | undefined
  chinese: boolean
  screenScale?: number
  interactive?: boolean
}) {
  const short = Math.min(frame.width, frame.height)
  return objects.map((object) => {
    const a = object.points[0]
    const b = object.points[1]
    if (!a) return null
    const strokeWidth = object.width * short
    const coords = object.points.map((p) => `${p.x * frame.width},${p.y * frame.height}`).join(' ')
    const bounds = annotationBounds(object)
    return (
      <g
        key={object.id}
        data-annotation-id={interactive ? object.id : undefined}
        stroke={object.color}
        strokeWidth={strokeWidth}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ pointerEvents: interactive ? 'all' : 'none' }}
      >
        {object.type === 'rectangle' && b ? (
          <rect
            x={bounds.left * frame.width}
            y={bounds.top * frame.height}
            width={(bounds.right - bounds.left) * frame.width}
            height={(bounds.bottom - bounds.top) * frame.height}
            fill="transparent"
          />
        ) : null}
        {object.type === 'brush' ? (
          <>
            <polyline points={coords} stroke="transparent" strokeWidth={Math.max(strokeWidth, 12 / screenScale)} />
            <polyline points={coords} />
          </>
        ) : null}
        {object.type === 'arrow' && b
          ? (() => {
              const x = b.x * frame.width,
                y = b.y * frame.height,
                angle = Math.atan2(y - a.y * frame.height, x - a.x * frame.width),
                length = Math.max(object.width * 4, 0.018) * short
              return (
                <>
                  <line
                    x1={a.x * frame.width}
                    y1={a.y * frame.height}
                    x2={x}
                    y2={y}
                    stroke="transparent"
                    strokeWidth={Math.max(strokeWidth, 12 / screenScale)}
                  />
                  <line x1={a.x * frame.width} y1={a.y * frame.height} x2={x} y2={y} />
                  <polyline
                    points={`${x - length * Math.cos(angle - Math.PI / 6)},${y - length * Math.sin(angle - Math.PI / 6)} ${x},${y} ${x - length * Math.cos(angle + Math.PI / 6)},${y - length * Math.sin(angle + Math.PI / 6)}`}
                  />
                </>
              )
            })()
          : null}
        {object.type === 'text' && editingTextId !== object.id ? (
          <text
            x={a.x * frame.width}
            y={a.y * frame.height + (object.fontSize ?? 0.045) * short}
            fill={object.color}
            stroke="none"
            fontSize={(object.fontSize ?? 0.045) * short}
            fontFamily="Microsoft YaHei, Noto Sans CJK SC, sans-serif"
          >
            {(object.text || (chinese ? '输入文字' : 'Enter text'))
              .split('\n')
              .slice(0, 10)
              .map((line, index) => (
                <tspan
                  key={`${object.id}-line-${index}`}
                  x={a.x * frame.width}
                  dy={index === 0 ? 0 : (object.fontSize ?? 0.045) * short * 1.25}
                >
                  {line}
                </tspan>
              ))}
          </text>
        ) : null}
      </g>
    )
  })
}
export function VideoAnnotationThumbnail({
  frame,
  objects,
  chinese,
}: {
  frame: VideoAnnotationFrame
  objects: readonly VideoAnnotationObject[]
  chinese: boolean
}) {
  return (
    <svg
      className="video-annotation-thumbnail"
      role="img"
      aria-label={chinese ? '当前帧标注预览' : 'Current annotated frame preview'}
      viewBox={`0 0 ${frame.width} ${frame.height}`}
    >
      <title>{chinese ? '当前帧标注预览' : 'Current annotated frame preview'}</title>
      <image href={frame.previewUrl} width={frame.width} height={frame.height} />
      <VideoAnnotationObjects frame={frame} objects={objects} chinese={chinese} interactive={false} />
    </svg>
  )
}
