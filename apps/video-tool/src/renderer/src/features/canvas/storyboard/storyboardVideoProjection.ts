import { resolveStoryboardContextPrompt, type WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import type { StoryboardShotPreview } from '../../../../../shared/workbench/storyboardContracts'

/** A view of the same target node; never a hidden workflow or a fabricated asset. */
export function projectStoryboardVideoNode(node: WorkflowVideoGenerationNode, preview?: StoryboardShotPreview): WorkflowVideoGenerationNode {
  const overrides = node.data.storyboardInput?.overrides ?? {}, retained = Boolean(node.data.storyboardInput?.retainedSnapshotId)
  const c = { ...preview?.configuration, ...(!retained ? overrides.configuration : {}) }
  const { modelConfigId: _previousModel, seed: _previousSeed, ...data } = node.data
  const modelConfigId = retained ? (typeof overrides.configuration?.modelConfigId === 'string' ? overrides.configuration.modelConfigId : typeof c.modelConfigId === 'string' ? c.modelConfigId : undefined) : node.data.modelConfigId
  return { ...node, data: { ...data,
    prompt: !retained && overrides.prompt?.mode === 'replace' ? [overrides.prompt.text, resolveStoryboardContextPrompt(overrides.prompt, preview?.contextPrompt ?? '')].filter(Boolean).join('\n\n') : preview?.prompt ?? '',
    ...(modelConfigId === undefined ? {} : { modelConfigId }),
    generationMode: retained && typeof c.mode === 'string' ? c.mode as NonNullable<WorkflowVideoGenerationNode['data']['generationMode']> : 'reference',
    ...(typeof c.aspectRatio === 'string' ? { ratio: c.aspectRatio as WorkflowVideoGenerationNode['data']['ratio'] } : {}),
    ...(typeof c.resolution === 'string' ? { resolution: c.resolution as WorkflowVideoGenerationNode['data']['resolution'] } : {}),
    ...(typeof c.durationSeconds === 'number' ? { duration: c.durationSeconds } : {}),
    ...(typeof c.generateAudio === 'boolean' ? { generateAudio: c.generateAudio } : {}),
    ...(typeof c.seed === 'number' ? { seed: c.seed } : {}),
  } }
}

/** Ordinary controls save to this target. Legacy draft fields remain archival compatibility data. */
export function storyboardVideoControlPatch(node: WorkflowVideoGenerationNode, patch: Partial<WorkflowVideoGenerationNode['data']>, preview?: StoryboardShotPreview): Partial<WorkflowVideoGenerationNode['data']> {
  const old = node.data.storyboardInput, overrides = old?.overrides ?? {}, configuration = { ...overrides.configuration }
  const mapping = { ratio: 'aspectRatio', resolution: 'resolution', duration: 'durationSeconds', generateAudio: 'generateAudio', seed: 'seed' } as const
  for (const [field, key] of Object.entries(mapping)) if (Object.hasOwn(patch, field)) configuration[key] = patch[field as keyof typeof mapping] ?? null
  delete configuration.modelConfigId
  delete configuration.mode
  const controlled: readonly string[] = Object.entries(mapping).filter(([field]) => Object.hasOwn(patch, field)).map(([,key]) => key)
  return { ...patch, generationMode: 'reference', storyboardInput: { ...old, overrides: { ...overrides, configuration,
    ...(Object.hasOwn(patch, 'prompt') ? { prompt: editableStoryboardPrompt(node, patch.prompt ?? '', preview) } : {}),
    ...(overrides.disabledParameters ? { disabledParameters: overrides.disabledParameters.filter(key => key !== 'mode' && key !== 'modelConfigId' && !controlled.includes(key)) } : {}),
  } } }
}

function editableStoryboardPrompt(node: WorkflowVideoGenerationNode, text: string, preview?: StoryboardShotPreview) {
  const context = preview?.contextPrompt ?? '', old = node.data.storyboardInput?.overrides.prompt
  const effective = resolveStoryboardContextPrompt(old, context)
  const suffix = '\n\n' + effective
  const contextEdit = old?.contextEdit?.sourceText === context ? old.contextEdit : undefined
  const result = (base: string, edit: typeof contextEdit | null = contextEdit) => ({ mode: 'replace' as const, text: base, ...(edit ? { contextEdit: edit } : {}) })
  if (!context) return result(text, null)
  if (contextEdit && !effective) return result(text)
  if (effective && text.endsWith(suffix)) return result(text.slice(0, -suffix.length))
  if (text === effective) return result('')
  const previous = projectStoryboardVideoNode(node, preview).data.prompt ?? ''
  const base = effective && previous.endsWith(suffix) ? previous.slice(0, -suffix.length) : old?.text ?? previous
  let start = 0
  while (start < previous.length && start < text.length && previous[start] === text[start]) start++
  if (base && start >= base.length && text.startsWith(base))
    return result(base, { sourceText: context, text: text.slice(base.length).replace(/^\n\n/u, '') })
  // A paste can replace both the row text and part of its displayed appendix.
  // Retain that explicit whole value rather than adding the unchanged appendix again.
  if (effective.split(/\n\s*\n/u).some(part => part.trim() && text.includes(part)))
    return result(text, { sourceText: context, text: '' })
  return result(text, null)
}
