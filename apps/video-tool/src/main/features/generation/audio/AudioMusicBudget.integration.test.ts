import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import { expect, it } from 'vitest'
import { MiniMaxMusicAdapter } from './MiniMaxMusicAdapter'
import { execution } from './AudioProtocolTestFixtures'
import { MUSIC_AUDIO_MAX_BYTES, MUSIC_HEX_MAX_CHARS, MUSIC_JSON_MAX_BYTES, minimaxAudioResult } from './AudioProtocolTransport'

const request=()=>execution('minimax.music','music-3.0','minimax_music_v1',{prompt:'Budget fixture',creation:{intent:'music',instrumental:true,musicInputMode:'description'},parameterState:{schemaId:'minimax_music_v1',values:{format:'wav'}}})
// Deliberately zero PCM payload: only budget testing; playable success is covered by the MP3 integration suite.
it('bounds a near-limit encoded response and decoded WAV to the same 64 MiB budget',async()=>{
 const start=process.memoryUsage()
 const pcm=Buffer.alloc(MUSIC_AUDIO_MAX_BYTES)
 pcm.write('RIFF',0);pcm.writeUInt32LE(pcm.length-8,4);pcm.write('WAVEfmt ',8);pcm.writeUInt32LE(16,16);pcm.writeUInt16LE(1,20);pcm.writeUInt16LE(2,22);pcm.writeUInt32LE(44100,24);pcm.writeUInt32LE(176400,28);pcm.writeUInt16LE(4,32);pcm.writeUInt16LE(16,34);pcm.write('data',36);pcm.writeUInt32LE(pcm.length-44,40)
 let index=0
 const prefix=new TextEncoder().encode('{"base_resp":{"status_code":0},"data":{"status":2,"audio":"')
 const suffix=new TextEncoder().encode('"}}')
 const client=new FetchProviderHttpClient({fetch:async()=>new Response(new ReadableStream({pull(controller){
   if(index===0){controller.enqueue(prefix);index++;return}
   const offset=(index-1)*65536
   if(offset<pcm.length){controller.enqueue(new TextEncoder().encode(pcm.subarray(offset,offset+65536).toString('hex')));index++;return}
   controller.enqueue(suffix);controller.close()
 }}),{headers:{'content-type':'application/json'}})})
 const result=await new MiniMaxMusicAdapter({httpClient:client}).execute(request())
 expect(result.mode).toBe('immediate');if(result.mode!=='immediate')throw new Error('result')
 expect(result.audio.byteLength).toBe(MUSIC_AUDIO_MAX_BYTES)
 expect(Buffer.from(result.audio.subarray(0,44)).equals(pcm.subarray(0,44))).toBe(true)
 expect(MUSIC_HEX_MAX_CHARS).toBe(MUSIC_AUDIO_MAX_BYTES*2)
 expect(MUSIC_JSON_MAX_BYTES).toBe(MUSIC_HEX_MAX_CHARS+1048576)
 const output=resolve('../../output/audio-chain-repair');mkdirSync(output,{recursive:true})
 writeFileSync(resolve(output,'music-memory.json'),JSON.stringify({before:start,after:process.memoryUsage(),maxRssKiB:process.resourceUsage().maxRSS,audioBytes:result.audio.byteLength,maxConcurrentExecutions:2},null,2))
},30000)
it('rejects a decoded-byte overflow before allocating a decoded audio buffer',()=>{
 const hex='00'.repeat(MUSIC_AUDIO_MAX_BYTES+1)
 expect(()=>minimaxAudioResult(request(),{base_resp:{status_code:0},data:{status:2,audio:hex}},'wav')).toThrow('audio_response_too_large')
})
