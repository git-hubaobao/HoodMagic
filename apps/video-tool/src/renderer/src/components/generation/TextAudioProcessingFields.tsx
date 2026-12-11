import type { WorkflowTextAudioProcessing } from '@hoodmagic/video-core'
import { FormSelect } from '../FormSelect'

export type TextTranscriptionModelChoice = Readonly<{ id: string; label: string }>

/** The second provider request is always an explicit user choice. */
export function TextAudioProcessingFields({ language, disabled, nativeSupported, value, models, onChange }: {
  language: 'zh' | 'en'; disabled: boolean; nativeSupported: boolean
  value?: WorkflowTextAudioProcessing | undefined; models: readonly TextTranscriptionModelChoice[]
  onChange(value: WorkflowTextAudioProcessing): void
}) {
  const zh = language === 'zh'
  return <div className="text-audio-processing-fields">
    <label><span>{zh ? '音频处理' : 'Audio processing'}</span><FormSelect aria-label={zh ? '音频处理' : 'Audio processing'} disabled={disabled} value={value?.mode ?? ''} onChange={event => {
      if (event.currentTarget.value === 'native') onChange({ mode: 'native' })
      else if (event.currentTarget.value === 'transcription-required') onChange({ mode: 'transcription-required', ...(value?.transcriptionModelConfigId ? { transcriptionModelConfigId: value.transcriptionModelConfigId } : {}) })
    }}>
      <option value="">{zh ? '请选择处理方式' : 'Choose processing'}</option>
      <option value="native" disabled={!nativeSupported}>{zh ? '原生音频理解 · 上传完整原件' : 'Native audio understanding · full original'}</option>
      <option value="transcription-required">{zh ? '转写后生成 · 仅讲话内容' : 'Transcribe then generate · speech only'}</option>
    </FormSelect></label>
    {value?.mode === 'transcription-required' ? <>
      <label><span>{zh ? '转写模型' : 'Transcription model'}</span><FormSelect aria-label={zh ? '转写模型' : 'Transcription model'} disabled={disabled} value={value.transcriptionModelConfigId ?? ''} onChange={event => onChange({ mode: 'transcription-required', ...(event.currentTarget.value ? { transcriptionModelConfigId: event.currentTarget.value } : {}) })}>
        <option value="">{zh ? '请选择音频理解或转写模型' : 'Select an audio understanding or transcription model'}</option>
        {models.map(model => <option key={model.id} value={model.id}>{model.label}</option>)}
      </FormSelect></label>
      <p role="note">{zh ? '每份音频分别转写，再进行一次文本生成；各次调用可能计费，已完成转写会复用。转写不分析音乐、音色或环境声。' : 'Each audio original is transcribed separately, followed by one text generation request. Each request may be billed; completed transcripts are reused. Music, timbre and environmental sounds are not analyzed.'}</p>
    </> : null}
  </div>
}
