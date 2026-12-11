import type { GenerationRun } from '@hoodmagic/generation-core'
import type { ChatAudioModel } from '../../../../shared/workbench/chatAudio'
import { audioControlLabel, audioOptionLabel } from '../../i18n/audioUi'
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
export function audioHistoryDetails(run: GenerationRun | undefined, model: ChatAudioModel | undefined, language: 'zh' | 'en'): readonly (readonly [string, string])[] {
  if (!run) return []
  const zh = language === 'zh', rows: [string,string][] = []
  const snapshot = run.inputSnapshot ?? {}
  const parameterState = snapshot.parameterState
  const values = record(parameterState) && record(parameterState.values) ? parameterState.values : {}
  for (const [key, value] of Object.entries(values)) {
    if (!['string','number','boolean'].includes(typeof value)) continue
    const control = model?.parameters.controls.find(control => control.key === key)
    const label = audioControlLabel(key, control?.label ?? key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' '), language)
    const option = control?.kind === 'select' ? control.options.find(option => option.value === value) : undefined
    const display = typeof value === 'boolean' ? (value ? (zh ? '开启' : 'On') : (zh ? '关闭' : 'Off')) : option ? audioOptionLabel(key, option, language) : String(value)
    rows.push([label, display])
  }
  const creation = snapshot.creation
  if (record(creation)) {
    if (typeof creation.instrumental === 'boolean') rows.push([zh ? '纯音乐' : 'Instrumental', creation.instrumental ? (zh ? '是' : 'Yes') : (zh ? '否' : 'No')])
    if (typeof creation.musicInputMode === 'string') rows.push([zh ? '音乐输入方式' : 'Music input', ({description: zh ? '描述' : 'Description', lyrics: zh ? '歌词' : 'Lyrics', auto_lyrics: zh ? '自动歌词' : 'Auto lyrics'} as Record<string,string>)[creation.musicInputMode] ?? creation.musicInputMode])
    if (typeof creation.speechInstruction === 'string' && creation.speechInstruction) rows.push([zh ? '朗读指令' : 'Speech instruction', creation.speechInstruction])
  }
  const references = snapshot.references
  if (Array.isArray(references) && references.length) rows.push([zh ? '参考素材数量' : 'Reference count', String(references.length)])
  return rows
}
