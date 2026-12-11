import { describe, expect, it } from 'vitest'
import { musicCreationContract, musicDescriptionIsDormant } from './musicCreationFields'
describe('reviewed music creation contract', () => {
 it.each(['music-3.0','music-2.6'])('separates %s in-request lyrics from its explicit helper', model => {
  expect(musicCreationContract('minimax.music',model)).toMatchObject({description:true,manualLyrics:true,inRequestLyrics:true,standaloneLyrics:true,supportsInstrumental:true,referenceRequired:false,musicInputModes:['description','lyrics','auto_lyrics']})
 })
 it('does not grant capabilities to discovered or similarly named models',()=>{
  for(const model of ['music-3.0-free','music-4.0','fun-music','lyria','Music 3']) expect(musicCreationContract('minimax.music',model)).toBeUndefined()
  expect(musicCreationContract('unknown','music-3.0')).toBeUndefined()
 })
 it('distinguishes cover and both Fun protocols',()=>{
  expect(musicCreationContract('minimax.music','music-cover')).toMatchObject({referenceRequired:true,supportsInstrumental:false,inRequestLyrics:false,promptMin:10,lyricsMax:1000})
  expect(musicCreationContract('bailian.fun-music','fun-music-preview')).toMatchObject({manualLyrics:true,promptMin:1,standaloneLyrics:false})
  expect(musicDescriptionIsDormant('bailian_fun_music_v1','fun-music-v1',{musicInputMode:'lyrics',instrumental:false})).toBe(true)
  expect(musicDescriptionIsDormant('bailian_fun_music_v1','fun-music-preview',{musicInputMode:'lyrics',instrumental:false})).toBe(false)
 })
})
