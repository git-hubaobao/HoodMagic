import type { PromptMentionEditorProps } from './promptMentionEditorContracts'
import { usePromptMentionEditorEditing } from './usePromptMentionEditorEditing'
import { usePromptMentionEditorEvents } from './usePromptMentionEditorEvents'
import { usePromptMentionEditorState } from './usePromptMentionEditorState'

export const usePromptMentionEditorController = (props: PromptMentionEditorProps) => {
  const state = usePromptMentionEditorState({
    value: props.value,
    candidates: props.candidates,
  })
  const editing = usePromptMentionEditorEditing({
    value: props.value,
    language: props.language,
    disabled: props.disabled ?? false,
    onChange: props.onChange,
    state,
  })
  const events = usePromptMentionEditorEvents({
    language: props.language,
    disabled: props.disabled ?? false,
    onMentionSelect: props.onMentionSelect,
    state,
    editing,
  })
  return { ...state, ...events, refreshQueryFromSelection: editing.refreshQueryFromSelection }
}
