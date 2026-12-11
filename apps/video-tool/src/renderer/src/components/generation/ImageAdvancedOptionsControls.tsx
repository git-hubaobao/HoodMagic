import { GoogleImageVideoPicker,hasGoogleImageVideoApi } from './GoogleImageVideoPicker'
import { KlingElementPicker } from './KlingElementPicker'
import type { KlingElementApi } from '../../../../shared/ipc/klingElements'
import { ImageStructuredOptionsEditor } from './ImageStructuredOptionsEditor'
import type { ImageAdvancedOptionKey, ImageAdvancedOptions } from '@hoodmagic/image-core'
export const imageAdvancedOutputCountLimit = (model: { maxOutputCount: number; advancedOptions?: { generation: readonly ImageAdvancedOptionKey[] } } | undefined, value?: ImageAdvancedOptions) =>
  model?.advancedOptions?.generation.includes('partialImages') && value?.stream ? 1 : model?.advancedOptions?.generation.includes('sequential') && !value?.sequential ? Math.min(4, model.maxOutputCount) : model?.maxOutputCount ?? 1

const labels: Record<ImageAdvancedOptionKey, readonly [string, string]> = {
  thinkingLevel: ['思考强度','Thinking effort'],
  videoInputReceipt: ['视频生图来源','Video-to-image source'],
  stream: ['流式临时预览','Temporary streaming preview'], partialImages: ['中间预览数量（0–3）','Partial previews (0–3)'],
  elements: ['主体引用','Element references'],
  expansionUp: ['向上扩展比例','Expand up ratio'], expansionDown: ['向下扩展比例','Expand down ratio'], expansionLeft: ['向左扩展比例','Expand left ratio'], expansionRight: ['向右扩展比例','Expand right ratio'],
  layerDecomposition: ['图层拆分（单张参考图）','Layer decomposition (one reference)'], layerResolution: ['图层分辨率（保留原图比例）','Layer resolution (source aspect ratio)'],
  boundingBoxes: ['交互编辑框（原图像素）','Edit regions (original pixels)'], colorPalette: ['颜色主题','Color palette'],
  artStyle: ['绘画风格','Art style'], sketchWeight: ['草图约束强度','Sketch weight'], sketchExtraction: ['自动提取线稿','Extract sketch edges'], sketchColors: ['画笔颜色（HEX，逗号分隔）','Sketch colors (comma-separated HEX)'],
  background: ['背景','Background'], inputFidelity: ['参考保真度','Input fidelity'], moderation: ['内容审核','Moderation'],
  outputCompression: ['输出压缩','Output compression'], seed: ['随机种子','Seed'], watermark: ['水印','Watermark'],
  promptOptimizer: ['提示词优化','Prompt optimizer'], styleType: ['画风','Style'], styleWeight: ['画风权重','Style weight'],
  promptOptimizeMode: ['优化模式','Optimization mode'], negativePrompt: ['负向提示词','Negative prompt'],
  promptExtendMode: ['改写方式','Prompt extension mode'], promptExtend: ['提示词扩展','Prompt extension'], thinking: ['思考模式','Thinking'], sequential: ['组图','Sequential images'],
  imageOperation: ['图片操作','Image operation'], sceneReferenceIndex: ['场景图序号（从 1 开始）','Scene reference index (from 1)'], styleReferenceIndex: ['风格图序号（从 1 开始）','Style reference index (from 1)'],
  imageReference: ['参考类型','Reference type'], imageFidelity: ['图像相似度','Image fidelity'], humanFidelity: ['人物相似度','Human fidelity'], resultType: ['结果形式','Result type'],
}
const enums: Partial<Record<ImageAdvancedOptionKey, readonly string[]>> = { thinkingLevel: ['minimal','high'], layerResolution: ['auto','1K','1.5K','2K'], artStyle: ['auto','3d cartoon','anime','oil painting','watercolor','sketch','chinese painting','flat illustration'], background: ['auto','opaque','transparent'], inputFidelity: ['high','low'], moderation: ['auto','low'], styleType: ['漫画','元气','中世纪','水彩'], promptOptimizeMode: ['standard','fast'], promptExtendMode: ['direct','agent'], imageOperation: ['standard','multi_reference'], imageReference: ['subject','face'], resultType: ['single','series'] }
const booleanKeys = new Set<ImageAdvancedOptionKey>(['stream','layerDecomposition','sketchExtraction','watermark','promptOptimizer','promptExtend','thinking','sequential'])
const valueLabels: Record<string, readonly [string,string]> = { minimal:['最少','Minimal'], multi_reference:['多图参考','Multi-reference'], direct:['直接增强','Direct'], agent:['智能体增强','Agent'], auto:['自动','Auto'], opaque:['不透明','Opaque'], transparent:['透明','Transparent'], high:['高','High'], low:['低','Low'], standard:['标准','Standard'], fast:['快速','Fast'], subject:['主体','Subject'], face:['人脸','Face'], single:['独立图','Single'], series:['连贯组图','Series'], 漫画:['漫画','Comic'], 元气:['元气','Vibrant'], 中世纪:['中世纪','Medieval'], 水彩:['水彩','Watercolor'] }
/** Reuses the existing parameter panel. Controls never fetch, detect or generate. */
export function ImageAdvancedOptionsControls({ fields = [], value = {}, onChange, chinese = true, disabled = false, api, modelConfigId }: {
  api?: KlingElementApi | undefined
  modelConfigId?: string | undefined
  fields?: readonly ImageAdvancedOptionKey[] | undefined
  value?: ImageAdvancedOptions | undefined
  onChange(value: ImageAdvancedOptions): void
  chinese?: boolean | undefined
  disabled?: boolean | undefined
}) {
  const update = (key: ImageAdvancedOptionKey, entry: ImageAdvancedOptions[ImageAdvancedOptionKey]) => {
    const next = { ...value }
    if (entry === undefined) delete next[key]
    else Object.assign(next, { [key]: entry })
    if (key === 'stream' && entry !== true) delete next.partialImages
    onChange(next)
  }
  const unavailable = Object.keys(value).filter(key => !fields.includes(key as ImageAdvancedOptionKey))
  return <>
    {unavailable.length > 0 ? <fieldset className="image-secondary-options__group">
      <legend>{chinese ? '保留的参数不适用于当前操作' : 'Retained options are unavailable for this operation'}</legend>
      <button type="button" disabled={disabled} onClick={() => onChange(Object.fromEntries(Object.entries(value).filter(([key]) => fields.includes(key as ImageAdvancedOptionKey))) as ImageAdvancedOptions)}>{chinese ? '清除不支持的参数' : 'Clear unsupported options'}</button>
    </fieldset> : null}
    {fields.map(key => {
      if (key === 'videoInputReceipt') return modelConfigId && hasGoogleImageVideoApi(api) ? <GoogleImageVideoPicker key={key} api={api} modelConfigId={modelConfigId} value={value.videoInputReceipt} onChange={entry=>update('videoInputReceipt',entry)} chinese={chinese} disabled={disabled}/> : <p key={key}>{chinese?'视频来源入口不可用，请重新打开工作区。':'Video input controls are unavailable. Reopen the workspace.'}</p>
      if (key === 'partialImages' && !value.stream) return null
      if (key === 'elements') return api && modelConfigId ? <KlingElementPicker chinese={chinese} key={key} api={api} modelConfigId={modelConfigId} value={value.elements} onChange={elements => update('elements', elements.length ? elements : undefined)} disabled={disabled} aliasPrefix="object" /> : <p key={key}>主体管理入口不可用，请重新打开工作区。</p>
      const label = labels[key][chinese ? 0 : 1], entry = value[key]
      const roleIndex = key === 'sceneReferenceIndex' || key === 'styleReferenceIndex'
      const colors = key === 'sketchColors' && typeof entry === 'string' ? entry.split(',').map(color => color.trim()) : []
      const choices = enums[key]
      return <fieldset className="image-secondary-options__group" key={key} disabled={disabled}>
        <legend>{label}</legend>
        {key === 'stream' ? <p>{chinese ? '仅显示临时预览；完整流结束后才生成最终产物。OpenAI 流式请求一次生成一张。' : 'Previews are temporary. Final outputs appear only after the full stream completes. OpenAI streaming produces one image per request.'}</p> : null}
        {key === 'boundingBoxes' || key === 'colorPalette' ? <ImageStructuredOptionsEditor kind={key} value={value[key]} onChange={entry => update(key, entry)} chinese={chinese} /> : choices || booleanKeys.has(key) ? <div className="image-secondary-options__segments">
          <button type="button" aria-pressed={entry === undefined} onClick={() => update(key, undefined)}>{chinese ? '默认' : 'Default'}</button>
          {(choices ?? ['true','false']).map(choice => {
            const candidate = booleanKeys.has(key) ? choice === 'true' : choice
            return <button type="button" key={choice} aria-pressed={entry === candidate} onClick={() => update(key, candidate)}><span className="selection-label">{booleanKeys.has(key) ? choice === 'true' ? chinese ? '开启' : 'On' : chinese ? '关闭' : 'Off' : valueLabels[choice]?.[chinese ? 0 : 1] ?? choice}</span></button>
          })}
        </div> : key === 'sketchColors' ? <div>
          {colors.map((color, index) => <span key={index}><input type="color" aria-label={label + ' ' + (index + 1)} value={color} onChange={event => update(key, colors.map((item, current) => current === index ? event.target.value : item).join(', '))} /><button type="button" onClick={() => update(key, colors.filter((_item, current) => current !== index).join(', ') || undefined)}>{chinese ? '移除' : 'Remove'}</button></span>)}
          <button type="button" disabled={colors.length >= 8} onClick={() => update(key, [...colors, '#000000'].join(', '))}>{chinese ? '添加画笔颜色' : 'Add sketch color'}</button>
        </div> : key === 'negativePrompt' ? <textarea aria-label={label} value={typeof entry === 'string' ? entry : ''} maxLength={5000} onChange={event => update(key, event.target.value || undefined)} />
          : <input aria-label={label} type="number" value={typeof entry === 'number' ? entry : ''} step={roleIndex || key === 'partialImages' || key === 'sketchWeight' || key === 'seed' || key === 'outputCompression' ? 1 : 0.05} min={roleIndex ? 1 : key === 'seed' ? undefined : key === 'styleWeight' ? 0.05 : 0} max={key === 'partialImages' ? 3 : key.startsWith('expansion') ? 2 : roleIndex ? 6 : key === 'sketchWeight' ? 10 : key === 'outputCompression' ? 100 : key === 'seed' ? undefined : 1} placeholder={chinese ? '默认' : 'Default'} onChange={event => update(key, event.target.value === '' ? undefined : Number(event.target.value))} />}
      </fieldset>
    })}
  </>
}
