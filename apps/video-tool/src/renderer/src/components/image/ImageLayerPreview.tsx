import { useState } from 'react'
import type { ImageArtifactPublicDto } from '@hoodmagic/image-core'
/** A local-only composition preview. Visibility never edits persisted artifacts. */
export function ImageLayerPreview({ artifacts, chinese = true }: { artifacts: readonly ImageArtifactPublicDto[]; chinese?: boolean }) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set())
  const layers = artifacts.filter(artifact => artifact.layer && /^hoodmagic-image:\/\//u.test(artifact.fileUrl)).slice().sort((a,b) => a.layer!.zIndex - b.layer!.zIndex)
  const base = layers.find(artifact => artifact.layer?.zIndex === 0)
  if (!base?.width || !base.height || layers.length < 1 || layers.length > 17 || layers.some(item => item.taskId !== base.taskId)) return null
  const width = base.width, height = base.height
  return <details className="image-layer-preview">
    <summary>{chinese ? '图层组合预览' : 'Layer composition preview'} ({layers.length})</summary>
    <div style={{ position: 'relative', width: '100%', maxWidth: 640, aspectRatio: String(width / height), overflow: 'hidden', background: 'repeating-conic-gradient(#ddd 0% 25%,#fff 0% 50%) 50%/20px 20px' }}>
      {layers.filter(artifact => !hidden.has(artifact.id)).map(artifact => {
        const box = artifact.layer!.boundingBox?.absolute ?? [0,0,width,height]
        return <img key={artifact.id} alt={artifact.layer!.name} src={artifact.fileUrl} style={{ position: 'absolute', left: box[0] / width * 100 + '%', top: box[1] / height * 100 + '%', width: (box[2]-box[0]) / width * 100 + '%', height: (box[3]-box[1]) / height * 100 + '%', objectFit: 'fill', zIndex: artifact.layer!.zIndex }} />
      })}
    </div>
    <ul>{layers.map(artifact => <li key={artifact.id}><label><input type="checkbox" checked={!hidden.has(artifact.id)} onChange={() => setHidden(previous => { const next = new Set(previous); if(next.has(artifact.id)) next.delete(artifact.id); else next.add(artifact.id); return next })} />{artifact.layer!.zIndex}: {artifact.layer!.name || (chinese ? '底图' : 'Base')}</label><small>{artifact.layer!.description}</small></li>)}</ul>
    <small>{chinese ? '图层按原始边界框定位；可在下方分别下载或作为参考图使用。' : 'Layers use original bounding boxes. Download or reuse each layer below.'}</small>
  </details>
}
