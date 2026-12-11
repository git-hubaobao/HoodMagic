import { useEffect, useState } from 'react'
import { sanitizeImageAdvancedOptions, type ImageAdvancedOptions } from '@hoodmagic/image-core'

/** Structured, local-only edits are applied atomically so incomplete coordinates/percentages never enter a saved recipe. */
export function ImageStructuredOptionsEditor({ kind, value, onChange, chinese }: {
  kind: 'boundingBoxes' | 'colorPalette'
  value: ImageAdvancedOptions['boundingBoxes'] | ImageAdvancedOptions['colorPalette'] | undefined
  onChange(value: ImageAdvancedOptions['boundingBoxes'] | ImageAdvancedOptions['colorPalette'] | undefined): void
  chinese: boolean
}) {
  const [boxes, setBoxes] = useState<number[][][]>([])
  const [palette, setPalette] = useState<{ hex: string; ratio: string }[]>([])
  const [error, setError] = useState<string>()
  useEffect(() => {
    setError(undefined)
    if (kind === 'boundingBoxes') setBoxes(value ? (value as NonNullable<ImageAdvancedOptions['boundingBoxes']>).map(list => list.map(box => [...box])) : [])
    else setPalette(value ? (value as NonNullable<ImageAdvancedOptions['colorPalette']>).map(color => ({ hex: color.hex, ratio: String(color.ratio) })) : [])
  }, [kind, value])
  const apply = () => {
    try {
      const entry = kind === 'boundingBoxes' ? boxes : palette.map(color => ({ hex: color.hex, ratio: Number(color.ratio) }))
      if (!entry.length) { onChange(undefined); setError(undefined); return }
      const parsed = sanitizeImageAdvancedOptions({ [kind]: entry })
      onChange(kind === 'boundingBoxes' ? parsed.boundingBoxes : parsed.colorPalette)
      setError(undefined)
    } catch {
      setError(chinese ? kind === 'boundingBoxes' ? '坐标须为有效原图像素，每张图最多两个框。' : '需要 3 至 10 种颜色，占比精确到两位小数且合计 100%。' : kind === 'boundingBoxes' ? 'Use valid original-pixel coordinates, at most two boxes per image.' : 'Use 3–10 colors with two-decimal percentages totaling 100%.')
    }
  }
  return <div>
    <p>{chinese ? '先编辑，再应用。输入图片顺序与参考图一致。' : 'Edit, then apply. Image order matches the reference inputs.'}</p>
    {kind === 'boundingBoxes' ? <>
      {boxes.map((list, imageIndex) => <div key={imageIndex}>
        <span>{chinese ? '参考图 ' : 'Reference '}{imageIndex + 1}</span>
        {list.map((box, boxIndex) => <div key={boxIndex}>
          {box.map((coordinate, coordinateIndex) => <label key={coordinateIndex}>{['x1','y1','x2','y2'][coordinateIndex]}<input type="number" min={0} max={8000} step={1} value={Number.isFinite(coordinate) ? coordinate : ''} onChange={event => setBoxes(current => current.map((images, i) => i !== imageIndex ? images : images.map((item, j) => j !== boxIndex ? item : item.map((number, k) => k !== coordinateIndex ? number : event.target.value === '' ? NaN : Number(event.target.value)))))} /></label>)}
          <button type="button" onClick={() => setBoxes(current => current.map((images, i) => i === imageIndex ? images.filter((_box, j) => j !== boxIndex) : images))}>{chinese ? '移除框' : 'Remove box'}</button>
        </div>)}
        <button type="button" disabled={list.length >= 2} onClick={() => setBoxes(current => current.map((images, i) => i === imageIndex ? [...images, [0,0,1,1]] : images))}>{chinese ? '添加框' : 'Add box'}</button>
        <button type="button" onClick={() => setBoxes(current => current.filter((_images, i) => i !== imageIndex))}>{chinese ? '移除图片项' : 'Remove image entry'}</button>
      </div>)}
      <button type="button" disabled={boxes.length >= 9} onClick={() => setBoxes(current => [...current, []])}>{chinese ? '添加参考图项（无编辑可留空）' : 'Add reference entry (leave boxes empty if unchanged)'}</button>
    </> : <>
      {palette.map((color, index) => <div key={index}>
        <input type="color" aria-label={chinese ? '颜色' : 'Color'} value={color.hex} onChange={event => setPalette(current => current.map((item, i) => i === index ? { ...item, hex: event.target.value } : item))} />
        <label>{chinese ? '占比 %' : 'Ratio %'}<input type="number" min={0.01} max={100} step={0.01} value={color.ratio} onChange={event => setPalette(current => current.map((item, i) => i === index ? { ...item, ratio: event.target.value } : item))} /></label>
        <button type="button" onClick={() => setPalette(current => current.filter((_item, i) => i !== index))}>{chinese ? '移除颜色' : 'Remove color'}</button>
      </div>)}
      <button type="button" disabled={palette.length >= 10} onClick={() => setPalette(current => [...current, { hex: '#000000', ratio: '0' }])}>{chinese ? '添加颜色' : 'Add color'}</button>
    </>}
    <button type="button" onClick={apply}>{chinese ? '应用' : 'Apply'}</button>
    <button type="button" onClick={() => { onChange(undefined); setBoxes([]); setPalette([]); setError(undefined) }}>{chinese ? '清除' : 'Clear'}</button>
    {error ? <p role="alert">{error}</p> : null}
  </div>
}
