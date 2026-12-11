import type { ChatAudioModeDraft, ChatAudioModel } from '../../../../shared/workbench/chatAudio'
import { AudioParameterFields } from '../../components/generation/AudioParameterFields'
import { audioDisplayParameterChange } from '../../components/generation/audioParameterPresentation'
import { chatAudioDefaultParameters } from './audioDraftValidation'

export function ChatAudioParameterFields({ model, draft, language, disabled = false, onChange }: Readonly<{ model: ChatAudioModel; draft: ChatAudioModeDraft; language: 'zh' | 'en'; disabled?: boolean; onChange(patch: Partial<ChatAudioModeDraft>): void }>) {
  const parameters = draft.parameterState?.schemaId === model.parameters.schemaId ? draft.parameterState : chatAudioDefaultParameters(model)
  const update = (key: string, value: string | boolean | number) => {
    const values = audioDisplayParameterChange(model.parameters, parameters.values, key, value)
    onChange({ parameterState: { schemaId: model.parameters.schemaId, values } })
  }
  return <AudioParameterFields schema={model.parameters} values={parameters.values} language={language} disabled={disabled} onChange={update} />
}
