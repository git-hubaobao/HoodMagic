import { describe, expect, it } from 'vitest'
import type { GenerationRun } from '@hoodmagic/generation-core'
import type { ChatAudioModel } from '../../../../shared/workbench/chatAudio'
import { audioHistoryDetails } from './audioHistoryDetails'
describe('audio historical parameter presentation', () => {
  it('shows every stored value using schema labels and option labels without injecting current defaults', () => {
    const run = {inputSnapshot:{parameterState:{values:{format:'mp3',speed:1.25,customTone:'warm',enabled:false}},creation:{musicInputMode:'lyrics',instrumental:true,speechInstruction:'Read softly'},references:[{}]}} as unknown as GenerationRun
    const model = {parameters:{controls:[{key:'format',label:'Format',kind:'select',options:[{value:'mp3',label:'MP3'}]},{key:'customTone',label:'Tone',kind:'select',options:[{value:'warm',label:'Warm voice'}]},{key:'absent',label:'Not submitted',kind:'slider',defaultValue:10}]}} as unknown as ChatAudioModel
    const rows = audioHistoryDetails(run,model,'en')
    expect(rows).toEqual(expect.arrayContaining([['Output format','MP3'],['Speed','1.25'],['Tone','Warm voice'],['enabled','Off'],['Instrumental','Yes'],['Music input','Lyrics'],['Speech instruction','Read softly'],['Reference count','1']]))
    expect(rows.some(([label])=>label==='Not submitted')).toBe(false)
    expect(audioHistoryDetails(run,undefined,'zh').some(([label])=>label==='语速')).toBe(true)
  })
})
