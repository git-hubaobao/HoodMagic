import type { WorkflowDocument, WorkflowEdge } from '@hoodmagic/video-core'

export const canvasAvTracks = ['sequencePicture', 'sequenceAudio'] as const
export type CanvasAvTrack = typeof canvasAvTracks[number]
export const avSourceForTrack = {
  sequencePicture: 'silentVideo',
  sequenceAudio: 'separatedAudio',
} as const
export const isCanvasAvTrack = (handle: string | null): handle is CanvasAvTrack =>
  handle === 'sequencePicture' || handle === 'sequenceAudio'

export function canvasAvTimeline(workflow: WorkflowDocument, timelineId: string) {
  const timeline = workflow.nodes.find(node => node.id === timelineId)
  if (timeline?.type !== 'edit_sequence') return undefined
  const routes = workflow.edges.filter(edge => edge.targetNodeId === timelineId && isCanvasAvTrack(edge.targetHandle))
  const byTrack = (track: CanvasAvTrack): WorkflowEdge[] => routes.filter(edge => edge.targetHandle === track)
  const picture = byTrack('sequencePicture')
  const audio = byTrack('sequenceAudio')
  const separation = workflow.nodes.find(node => node.id === picture[0]?.sourceNodeId)
  const ready = picture.length === 1 && audio.length === 1 && picture[0]?.sourceHandle === 'silentVideo' &&
    audio[0]?.sourceHandle === 'separatedAudio' && picture[0]?.sourceNodeId === audio[0]?.sourceNodeId &&
    separation?.type === 'local_media_recipe' && separation.data.recipe.kind === 'separate_av'
  const nonempty = timeline.data.sequence.tracks.some(track => track.clips.length || track.cues?.length)
  const outputs = workflow.edges.flatMap(edge => {
    if (edge.sourceNodeId !== timeline.id || edge.sourceHandle !== 'sequence' || edge.targetHandle !== 'localMedia') return []
    const node = workflow.nodes.find(candidate => candidate.id === edge.targetNodeId)
    return node?.type === 'local_media_recipe' && node.data.recipe.kind === 'render_sequence' ? [node] : []
  })
  const hasFrozenInputs = timeline.data.sequence.tracks.some(track => track.clips.some(clip => clip.source.output))
  return { timeline, routes, byTrack, outputs, ready, nonempty, hasFrozenInputs }
}

export function canvasAvFilm(workflow: WorkflowDocument, renderNodeId: string) {
  const link = workflow.edges.find(edge => edge.targetNodeId === renderNodeId && edge.targetHandle === 'localMedia' && edge.sourceHandle === 'sequence')
  const inputs = link && canvasAvTimeline(workflow, link.sourceNodeId)
  return inputs && inputs.routes.length > 0 ? inputs : undefined
}

export function canvasAvBlocker(code: string | undefined, language: 'en' | 'zh') {
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  switch (code) {
    case 'sequence_recipe_local_video_required': return t('The Main video slot requires a readable local video.', '正片视频槽需要可读取的本地视频。')
    case 'sequence_recipe_audio_track_missing': return t('The Main video slot does not have the required audio track.', '正片视频槽缺少配方需要的音轨。')
    case 'sequence_recipe_trim_out_of_range': return t('The Main video slot is too short for the saved trims.', '正片视频槽不足以覆盖已保存的剪点。')
    case 'template_original_missing': return t('A fixed timeline original is missing or changed.', '时间轴的固定原件缺失或已改变。')
    case 'sequence_output_template_fixed_only': return t('The separated clips no longer match the saved recipe routes.', '分离片段与已保存的配方连线不符。')
    case 'workflow_av_upstream_not_run': return t('Connect a source video to the separation recipe, then run the film output.', '请将源视频连接到音画分离配方，再执行成片输出。')
    case 'workflow_av_no_audio_track': return t('Separation produced no audio track. Check the source or choose another audio track.', '音画分离没有产出音轨。请检查源视频或选择另一条音轨。')
    case 'workflow_av_artifact_missing': return t('A separated original is missing. Check the source and rerun the film to rebuild both inputs.', '分离产物原件缺失。请检查源视频并重新渲染成片，以重建两路输入。')
    case 'workflow_av_revision_outdated': return t('The inputs or graph revision changed. Check the saved routes and run separation again if needed.', '输入或画板版本已更改。请检查已保存的连线，必要时重新执行音画分离。')
    case 'workflow_av_track_routes_invalid': return t('Connect silent video to Picture and separated audio to Audio from the same separation recipe.', '请将同一个音画分离配方的无声视频连到画面，将分离音频连到音频。')
    case 'workflow_av_timeline_not_empty': return t('Use a timeline with no clips or subtitle cues. The routed inputs are placed only for the render.', '请使用没有片段或字幕的时间轴。连线输入仅在渲染时临时放入。')
    case 'workflow_av_receipt_pending': return t('The original film job is waiting for a receipt. Check that job instead of starting another.', '原成片任务正在等待回执。请查询原任务，不要重复提交。')
    case 'workflow_av_upstream_receipt_unknown': return t('The separation receipt is unknown. Check the original film job to reconcile its input.', '音画分离回执未知。请查询原成片任务以核对输入。')
    case 'workflow_av_render_receipt_unknown': return t('The render receipt is unknown. Check the original film job before trying again.', '渲染回执未知。请先查询原成片任务，不要重复提交。')
    case 'workflow_av_name_invalid': return t('Use a film name of at most 160 characters without line breaks or control characters.', '成片名称不得超过 160 个字符，也不能包含换行或控制字符。')
    default: return undefined
  }
}
