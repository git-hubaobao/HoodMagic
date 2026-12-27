import type { NativeDomainJsonSchema as Schema } from './CreativeDomainToolContract'

const string = { type: 'string', minLength: 1 }
const revision = { type: 'integer', minimum: 0 }
const number = (minimum: number, maximum: number) => ({type:'number', minimum, maximum})
const integer = (minimum: number, maximum: number) => ({type:'integer', minimum, maximum})
const object = (properties: Record<string, Schema>, required = Object.keys(properties)) =>
  ({type:'object', additionalProperties:false, properties, required})
const selection = object({entryId:string, placementId:string, expectedEntryRevision:revision, expectedPlacementRevision:revision})
const engine = object({available:{type:'boolean'},version:{type:'string'}})

/** Public tools accept only declarative scene parameters. Main owns the scripts,
 * executable choice, temporary locations and publication of exact originals. */
export const motionSceneFields = {
  engine: { enum:['three','python','blender'] },
  shape: {enum:['cube','icosahedron','torus']},
  color: {type:'string', pattern:'^#[A-Fa-f0-9]{6}$'},
  orbitDegrees: number(-720,720), elevationDegrees: number(-70,70),
  cameraDistance: number(3,16), endDistance:number(3,16),
  turns:number(-8,8), imageAssetId:{...string,maxLength:180,pattern:'^[\\w:.-]+$'},
}
export const soundFields = {
  title: {...string,maxLength:120},
  durationMs:integer(20,60_000),
  events: {type:'array', minItems:1, maxItems:128, items:object({
    startMs:integer(0,59_999), durationMs:integer(10,60_000),
    shape:{enum:['sine','triangle','noise']},
    hz:number(20,16000), endHz:number(20,16000), gain:number(0.001,1),
    fadeInMs:integer(0,60_000), fadeOutMs:integer(0,60_000),
  },['startMs','durationMs','shape','hz','gain'])},
  seed:integer(0,0xffff_ffff),
}
export const motionResultSchemas: Record<string, Schema> = {
  animation_motion_probe: object({three:engine,python:engine,blender:engine,remotion:engine}),
  animation_sound_search: object({
    items:{type:'array',items:object({
      title:string, selection, contentId:string, sha256:string, durationMs:number(0,Number.MAX_SAFE_INTEGER),
      source:{const:'managed_file'}, rights:{const:'unconfirmed'},
    }, ['title','selection','contentId','sha256','source','rights'])},
    nextCursor:string,
  },['items']),
  animation_sound_create: object({
    entryId:string,contentId:string,sha256:string,previewUrl:string,durationMs:integer(20,60_000),
    sampleRate:{const:48000},peak:number(0,1),selection,origin:{const:'procedural'},
    recipe:object(soundFields,['title','durationMs','events']),
  }),
}
