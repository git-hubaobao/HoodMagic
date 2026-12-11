import { useId } from 'react'
import type { CanvasTemplateSaveInspection } from '../../../../shared/workbench/templates'

type AvRecipe = NonNullable<CanvasTemplateSaveInspection['avRecipe']>

export function TemplateAvRecipePreview({ recipe, language }: Readonly<{ recipe: AvRecipe; language: 'zh' | 'en' }>) {
  const id = useId()
  const zh = language === 'zh'
  const seconds = new Intl.NumberFormat(language, { maximumFractionDigits: 3 })
  const time = (ms: number) => `${seconds.format(ms / 1000)}${zh ? ' 秒' : ' s'}`
  return <div className="template-av-recipe-preview">
    <section aria-labelledby={`${id}-fixed`}>
      <h3 id={`${id}-fixed`}>{zh ? '固定素材与字幕' : 'Fixed media and subtitles'}</h3>
      <ul className="template-slot-list">
        {recipe.fixedOriginals.map((original, index) => <li key={index}>
          {original.label} · SHA-256 <code>{original.sha256}</code>
        </li>)}
        {recipe.subtitles.map((cue, index) => <li key={index}>
          {zh ? '字幕' : 'Subtitle'} · {time(cue.startMs)} – {time(cue.endMs)} · {zh ? '时长' : 'Duration'} {time(cue.endMs - cue.startMs)} · <span className="template-av-recipe-subtitle">{cue.text}</span>
        </li>)}
      </ul>
    </section>
    <section aria-labelledby={`${id}-input`}>
      <h3 id={`${id}-input`}>{zh ? '可替换输入' : 'Replaceable input'}</h3>
      <p>{recipe.input.label} · {zh ? '每个实例必填' : 'Required for each instance'} · {zh ? '至少' : 'At least'} {time(recipe.input.minDurationMs)} · {zh ? '音轨' : 'Audio track'} {recipe.input.audioTrack}</p>
    </section>
    <section aria-labelledby={`${id}-steps`}>
      <h3 id={`${id}-steps`}>{zh ? '重新计算的步骤' : 'Recomputed steps'}</h3>
      <p>{zh ? '源视频 → 音画分离 → 两个命名输出 → 时间轴 → 命名成片' : 'Source video → Split video and audio → Two named outputs → Timeline → Named film'}</p>
      <ul className="template-slot-list">
        {recipe.clips.map((clip, index) => <li key={index}>
          {clip.port === 'silentVideo' ? (zh ? '静音视频 → 画面轨' : 'Silent video → picture track') : (zh ? '分离音频 → 音轨' : 'Separated audio → audio track')}
          {' · '}<code>{clip.port}</code> · {zh ? '时间轴起点' : 'Timeline start'} {time(clip.startMs)} · {zh ? '源区间' : 'Source range'} [{time(clip.inMs)}, {time(clip.outMs)})
        </li>)}
      </ul>
      <p className="template-help">{zh ? '保存模板和新建实例时不加工。显式运行实例后才会处理已绑定的视频。' : 'Processing starts when you explicitly run the instance with its bound video.'}</p>
    </section>
  </div>
}
