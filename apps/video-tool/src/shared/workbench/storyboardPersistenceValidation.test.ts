import { describe,expect,it } from 'vitest'
import { parseStoryboardDefaults,validateStoryboardValue } from './storyboardValidation'
import { parseStoryboardCommand } from './storyboardCommandValidation'
import type { StoryboardColumnDefinition,StoryboardParameterKey,StoryboardScalar } from './storyboardContracts'
const column=(key:StoryboardParameterKey):StoryboardColumnDefinition=>({title:key,kind:key==='modelConfigId'?'model':key==='generateAudio'?'boolean':key==='durationSeconds'||key==='seed'?'number':'parameter',binding:{kind:'parameter',parameterKey:key},options:[]})
describe('Storyboard persisted parameter semantics and metadata guards',()=>{
 it.each([['modelConfigId',false],['mode',42],['aspectRatio',false],['resolution',720],['durationSeconds','5'],['durationSeconds',0],['durationSeconds',-2],['durationSeconds',0.5],['durationSeconds',2.5],['generateAudio',0],['seed',1.5],['seed',-2]] as [StoryboardParameterKey,StoryboardScalar][])('rejects incompatible %s value %s for direct, inherited and default edits',(key,value)=>{
  expect(()=>validateStoryboardValue(column(key),{kind:'scalar',value})).toThrow()
  expect(()=>validateStoryboardValue(column(key),{kind:'inherited',value:{mode:'value',value}})).toThrow()
  expect(()=>parseStoryboardDefaults({configuration:{[key]:value}})).toThrow()
 })
 it('preserves false, zero seed, whole-second duration, explicit automatic sentinel and inheritance',()=>{
  for(const [key,value] of [['generateAudio',false],['seed',0],['seed',-1],['durationSeconds',4],['durationSeconds',30],['aspectRatio','16:9']] as [StoryboardParameterKey,StoryboardScalar][])expect(()=>validateStoryboardValue(column(key),{kind:'scalar',value})).not.toThrow()
  expect(parseStoryboardDefaults({configuration:{generateAudio:false,seed:0,durationSeconds:5}}).configuration).toEqual({generateAudio:false,seed:0,durationSeconds:5})
  for(const [key,value] of [['durationSeconds',-1],['durationSeconds',3],['durationSeconds',31],['resolution','1080P'],['aspectRatio','5:8']] as [StoryboardParameterKey,StoryboardScalar][]){
   expect(()=>validateStoryboardValue(column(key),{kind:'scalar',value})).toThrow()
   expect(()=>validateStoryboardValue(column(key),{kind:'inherited',value:{mode:'value',value}})).toThrow()
   expect(()=>validateStoryboardValue(column(key),{kind:'scalar',value},true)).not.toThrow()
  }
  expect(parseStoryboardDefaults({configuration:{durationSeconds:-1}}).configuration.durationSeconds).toBe(-1)
  expect(()=>validateStoryboardValue(column('durationSeconds'),{kind:'inherited',value:{mode:'inherit'}})).not.toThrow()
  expect(()=>validateStoryboardValue(column('durationSeconds'),{kind:'inherited',value:{mode:'disabled'}})).toThrow()
 })
 it('requires metadata revision for rename without imposing whole-book guards on cell edits',()=>{
  const request={commandId:'rename',clientId:'test',bookId:'book',operation:{kind:'renameBook',title:'new'}}
  expect(()=>parseStoryboardCommand({...request,guard:{}})).toThrow()
  expect(parseStoryboardCommand({...request,guard:{bookRevision:4}}).guard.bookRevision).toBe(4)
  expect(()=>parseStoryboardCommand({commandId:'cell',clientId:'test',bookId:'book',guard:{cells:[{cellId:'cell',expectedValueRevision:1}]},operation:{kind:'setCellValue',cellId:'cell',value:{kind:'text',text:'valid'}}})).not.toThrow()
 })
})
