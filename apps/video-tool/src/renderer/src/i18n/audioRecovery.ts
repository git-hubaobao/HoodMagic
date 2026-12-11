import type { GenerationRun } from '@hoodmagic/generation-core'
export const isAudioResultRecoverable = (run: GenerationRun | undefined): boolean =>
  run?.mediaKind === 'audio' && run.status === 'failed' && run.error?.recoveryAvailable === true
export const audioRecoveryLabel = (run: GenerationRun | undefined, language: 'zh' | 'en'): string =>
  run?.error?.code === 'audio_result_save_failed'
    ? language === 'zh' ? '恢复保存' : 'Recover saving'
    : language === 'zh' ? '重新下载' : 'Download again'
export const recoverableAudioRun = (runs: readonly GenerationRun[]): GenerationRun | undefined =>
  runs.find(run => isAudioResultRecoverable(run) && !runs.some(candidate =>
    candidate.submittedBy === 'recovery' && candidate.retrySourceRunId === run.id && candidate.status === 'succeeded'))
