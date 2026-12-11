import { describe, expect, it } from 'vitest'
import type { GenerationRun } from '@hoodmagic/generation-core'
import { audioRecoveryLabel, recoverableAudioRun } from './audioRecovery'
const failed = { id:'source', mediaKind:'audio', status:'failed', error:{code:'audio_result_download_failed',recoveryAvailable:true} } as GenerationRun
describe('audio recovery UI projection',()=>{
 it('prefers recovering original results but does not repeatedly recover an already completed source',()=>{
  expect(recoverableAudioRun([failed])).toBe(failed)
  expect(recoverableAudioRun([{id:'restored',status:'succeeded',submittedBy:'recovery',retrySourceRunId:'source'} as GenerationRun,failed])).toBeUndefined()
 })
 it('keeps save recovery distinct from generation and localizes it',()=>{
  expect(audioRecoveryLabel(failed,'zh')).toBe('重新下载')
  expect(audioRecoveryLabel({...failed,error:{code:'audio_result_save_failed',message:'',retryable:false}},'en')).toBe('Recover saving')
 })
})
