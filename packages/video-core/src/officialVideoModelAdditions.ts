import { WAN_GENERATION_CONTRACTS } from './wanGenerationContracts'
import type { VideoGenerationMode, VideoResolution } from './shared/types/videoGenerationPrimitives'
export type AdditionalVideoContract = { resolutions: readonly VideoResolution[]; minimum:number; maximum:number; images:number; videos:number; audios:number; modes:readonly VideoGenerationMode[]; audio:'toggle'|'provider'; smart:boolean; referenceSeconds:number; visual:boolean; adaptiveFrames:boolean; adaptiveText:boolean; search:boolean; last:boolean; seed:boolean; omni:boolean; wide:boolean }
const specs = {
  'minimax-video-agent': {resolutions:['720p'],minimum:5,maximum:5,images:1,videos:0,audios:0,modes:['text_only','first_frame'],audio:'provider'},
  'kling-multi-elements': {resolutions:['720p','1080p'],minimum:5,maximum:10,images:2,videos:1,audios:0,modes:['edit'],audio:'provider'},
  'animate-anyone-gen2': {resolutions:['720p'],minimum:2,maximum:60,images:1,videos:0,audios:0,modes:['first_frame'],audio:'provider'},
  'emoji-v1': {resolutions:['512p'],minimum:1,maximum:5,images:1,videos:0,audios:0,modes:['first_frame'],audio:'provider'},
  'emo-v1': {resolutions:['512p'],minimum:1,maximum:60,images:1,videos:0,audios:1,modes:['avatar'],audio:'provider'},
  'liveportrait': {resolutions:['720p'],minimum:1,maximum:180,images:1,videos:0,audios:1,modes:['avatar'],audio:'provider'},
  ...Object.fromEntries(['wan2.1-vace-plus','wanx2.1-vace-plus'].map(model=>[model,{resolutions:['720p'] as const,minimum:1,maximum:5,images:3,videos:3,audios:0,modes:['reference','edit','extend','first_frame','last_frame','first_last_frame'] as const,audio:'provider' as const}])),
  'wan2.7-videoedit': {resolutions:['720p','1080p'],minimum:2,maximum:10,images:4,videos:1,audios:0,modes:['edit'],audio:'provider'},
  'videoretalk': {resolutions:['720p','1080p'],minimum:2,maximum:120,images:1,videos:1,audios:1,modes:['lip_sync'],audio:'provider'},
  'video-style-transform': {resolutions:['540p','720p'],minimum:1,maximum:30,images:0,videos:1,audios:0,modes:['edit'],audio:'provider'},
  ...Object.fromEntries(Object.entries(WAN_GENERATION_CONTRACTS).map(([model, spec]) => [model, { ...spec, audio: spec.audio === 'toggle' ? 'toggle' as const : 'provider' as const }])),
  'kling-2.6': {resolutions:['720p','1080p'],minimum:5,maximum:10,images:2,videos:1,audios:0,modes:['text_only','first_frame','first_last_frame','motion_control'],audio:'toggle'},
  'kling-2.5-turbo': {resolutions:['720p','1080p'],minimum:5,maximum:10,images:2,videos:0,audios:0,modes:['text_only','first_frame','first_last_frame'],audio:'provider'},
  'kling-video-o1': {resolutions:['720p','1080p'],minimum:3,maximum:10,images:7,videos:1,audios:0,modes:['text_only','first_frame','first_last_frame','reference','edit','extend'],audio:'provider'},
  "kling-3.0": {
    "resolutions": [
      "720p",
      "1080p",
      "4k"
    ],
    "minimum": 3,
    "maximum": 15,
    "images": 2,
    "videos": 1,
    "audios": 0,
    "modes": [
      "text_only",
      "first_frame",
      "first_last_frame",
      "motion_control"
    ],
    "audio": "toggle"
  },
  "kling-3.0-turbo": {
    "resolutions": [
      "720p",
      "1080p"
    ],
    "minimum": 3,
    "maximum": 15,
    "images": 1,
    "videos": 0,
    "audios": 0,
    "modes": [
      "text_only",
      "first_frame"
    ],
    "audio": "provider"
  },
  "kling-3.0-omni": {
    "resolutions": [
      "720p",
      "1080p",
      "4k"
    ],
    "minimum": 3,
    "maximum": 15,
    "images": 7,
    "videos": 1,
    "audios": 0,
    "modes": [
      "text_only",
      "first_frame",
      "first_last_frame",
      "reference",
      "edit"
    ],
    "audio": "toggle"
  },
  "kling-avatar": {
    "resolutions": [
      "720p",
      "1080p"
    ],
    "minimum": 2,
    "maximum": 300,
    "images": 1,
    "videos": 0,
    "audios": 1,
    "modes": [
      "avatar"
    ],
    "audio": "provider"
  },
  "kling-lip-sync": {
    "resolutions": [
      "720p",
      "1080p"
    ],
    "minimum": 2,
    "maximum": 60,
    "images": 0,
    "videos": 1,
    "audios": 1,
    "modes": [
      "lip_sync"
    ],
    "audio": "provider"
  },
  "wan2.2-s2v": {
    "resolutions": [
      "480p",
      "720p"
    ],
    "minimum": 1,
    "maximum": 19,
    "images": 1,
    "videos": 0,
    "audios": 1,
    "modes": [
      "avatar"
    ],
    "audio": "provider"
  },
  "wan2.2-animate-move": {
    "resolutions": [
      "720p"
    ],
    "minimum": 2,
    "maximum": 30,
    "images": 1,
    "videos": 1,
    "audios": 0,
    "modes": [
      "motion_control"
    ],
    "audio": "provider"
  },
  "wan2.2-animate-mix": {
    "resolutions": [
      "720p"
    ],
    "minimum": 2,
    "maximum": 30,
    "images": 1,
    "videos": 1,
    "audios": 0,
    "modes": [
      "motion_control"
    ],
    "audio": "provider"
  },
  "gemini-omni-1.1-flash": {
    "resolutions": [
      "360p",
      "720p",
      "1080p"
    ],
    "minimum": 3,
    "maximum": 10,
    "images": 6,
    "videos": 1,
    "audios": 0,
    "modes": [
      "text_only",
      "first_frame",
      "reference",
      "edit",
      "extend"
    ],
    "audio": "provider"
  },
  "veo-3.1-generate-preview": {
    "resolutions": [
      "720p",
      "1080p",
      "4k"
    ],
    "minimum": 4,
    "maximum": 8,
    "images": 3,
    "videos": 1,
    "audios": 0,
    "modes": [
      "text_only",
      "first_frame",
      "first_last_frame",
      "reference",
      "extend"
    ],
    "audio": "provider"
  },
  "veo-3.1-fast-generate-preview": {
    "resolutions": [
      "720p",
      "1080p",
      "4k"
    ],
    "minimum": 4,
    "maximum": 8,
    "images": 3,
    "videos": 1,
    "audios": 0,
    "modes": [
      "text_only",
      "first_frame",
      "first_last_frame",
      "reference",
      "extend"
    ],
    "audio": "provider"
  },
  "veo-3.1-lite-generate-preview": {
    "resolutions": [
      "720p",
      "1080p"
    ],
    "minimum": 4,
    "maximum": 8,
    "images": 2,
    "videos": 0,
    "audios": 0,
    "modes": [
      "text_only",
      "first_frame",
      "first_last_frame"
    ],
    "audio": "provider"
  },
  "veo-3.0-generate-001": {
    "resolutions": [
      "720p",
      "1080p"
    ],
    "minimum": 8,
    "maximum": 8,
    "images": 2,
    "videos": 0,
    "audios": 0,
    "modes": [
      "text_only",
      "first_frame"
    ],
    "audio": "provider"
  },
  "veo-3.0-fast-generate-001": {
    "resolutions": [
      "720p",
      "1080p"
    ],
    "minimum": 8,
    "maximum": 8,
    "images": 2,
    "videos": 0,
    "audios": 0,
    "modes": [
      "text_only",
      "first_frame"
    ],
    "audio": "provider"
  },
  "happyhorse-1.0-t2v": {
    "resolutions": [
      "480p",
      "720p",
      "1080p"
    ],
    "minimum": 3,
    "maximum": 15,
    "images": 0,
    "videos": 0,
    "audios": 0,
    "modes": [
      "text_only"
    ],
    "audio": "provider"
  },
  "happyhorse-1.0-i2v": {
    "resolutions": [
      "480p",
      "720p",
      "1080p"
    ],
    "minimum": 3,
    "maximum": 15,
    "images": 1,
    "videos": 0,
    "audios": 0,
    "modes": [
      "first_frame"
    ],
    "audio": "provider"
  },
  "happyhorse-1.0-r2v": {
    "resolutions": [
      "480p",
      "720p",
      "1080p"
    ],
    "minimum": 3,
    "maximum": 15,
    "images": 9,
    "videos": 0,
    "audios": 0,
    "modes": [
      "reference"
    ],
    "audio": "provider"
  },
  "happyhorse-1.1-t2v": {
    "resolutions": [
      "480p",
      "720p",
      "1080p"
    ],
    "minimum": 3,
    "maximum": 15,
    "images": 0,
    "videos": 0,
    "audios": 0,
    "modes": [
      "text_only"
    ],
    "audio": "provider"
  },
  "happyhorse-1.1-i2v": {
    "resolutions": [
      "480p",
      "720p",
      "1080p"
    ],
    "minimum": 3,
    "maximum": 15,
    "images": 1,
    "videos": 0,
    "audios": 0,
    "modes": [
      "first_frame"
    ],
    "audio": "provider"
  },
  "happyhorse-1.1-r2v": {
    "resolutions": [
      "480p",
      "720p",
      "1080p"
    ],
    "minimum": 3,
    "maximum": 15,
    "images": 9,
    "videos": 0,
    "audios": 0,
    "modes": [
      "reference"
    ],
    "audio": "provider"
  },
  "happyhorse-1.0-video-edit": {
    "resolutions": [
      "720p",
      "1080p"
    ],
    "minimum": 3,
    "maximum": 15,
    "images": 5,
    "videos": 1,
    "audios": 0,
    "modes": [
      "edit"
    ],
    "audio": "provider"
  },
  "MiniMax-Hailuo-2.3": {
    "resolutions": [
      "768p",
      "1080p"
    ],
    "minimum": 6,
    "maximum": 10,
    "images": 1,
    "videos": 0,
    "audios": 0,
    "modes": [
      "text_only",
      "first_frame"
    ],
    "audio": "provider"
  },
  "MiniMax-Hailuo-2.3-Fast": {
    "resolutions": [
      "768p",
      "1080p"
    ],
    "minimum": 6,
    "maximum": 10,
    "images": 1,
    "videos": 0,
    "audios": 0,
    "modes": [
      "first_frame"
    ],
    "audio": "provider"
  },
  "MiniMax-Hailuo-02": {
    "resolutions": [
      "512p",
      "768p",
      "1080p"
    ],
    "minimum": 6,
    "maximum": 10,
    "images": 2,
    "videos": 0,
    "audios": 0,
    "modes": [
      "text_only",
      "first_frame",
      "first_last_frame",
      "last_frame"
    ],
    "audio": "provider"
  },
  "T2V-01": {
    "resolutions": [
      "720p"
    ],
    "minimum": 6,
    "maximum": 6,
    "images": 1,
    "videos": 0,
    "audios": 0,
    "modes": [
      "text_only"
    ],
    "audio": "provider"
  },
  "T2V-01-Director": {
    "resolutions": [
      "720p"
    ],
    "minimum": 6,
    "maximum": 6,
    "images": 1,
    "videos": 0,
    "audios": 0,
    "modes": [
      "text_only"
    ],
    "audio": "provider"
  },
  "I2V-01": {
    "resolutions": [
      "720p"
    ],
    "minimum": 6,
    "maximum": 6,
    "images": 1,
    "videos": 0,
    "audios": 0,
    "modes": [
      "first_frame"
    ],
    "audio": "provider"
  },
  "I2V-01-live": {
    "resolutions": [
      "720p"
    ],
    "minimum": 6,
    "maximum": 6,
    "images": 1,
    "videos": 0,
    "audios": 0,
    "modes": [
      "first_frame"
    ],
    "audio": "provider"
  },
  "I2V-01-Director": {
    "resolutions": [
      "720p"
    ],
    "minimum": 6,
    "maximum": 6,
    "images": 1,
    "videos": 0,
    "audios": 0,
    "modes": [
      "first_frame"
    ],
    "audio": "provider"
  },
  "S2V-01": {
    "resolutions": [
      "720p"
    ],
    "minimum": 6,
    "maximum": 6,
    "images": 1,
    "videos": 0,
    "audios": 0,
    "modes": [
      "reference"
    ],
    "audio": "provider"
  },
  "doubao-seedance-1-0-pro-250528": {
    "resolutions": [
      "480p",
      "720p",
      "1080p"
    ],
    "minimum": 2,
    "maximum": 12,
    "images": 2,
    "videos": 0,
    "audios": 0,
    "modes": [
      "text_only",
      "first_frame",
      "first_last_frame"
    ],
    "audio": "provider"
  },
  "doubao-seedance-1-0-pro-fast-251015": {
    "resolutions": [
      "480p",
      "720p",
      "1080p"
    ],
    "minimum": 2,
    "maximum": 12,
    "images": 1,
    "videos": 0,
    "audios": 0,
    "modes": [
      "text_only",
      "first_frame"
    ],
    "audio": "provider"
  }
} as const
export const additionalVideoContracts: Readonly<Record<string,AdditionalVideoContract>> = Object.fromEntries(Object.entries(specs).map(([model,spec]) => [model,{...spec, smart:model==='gemini-omni-1.1-flash',referenceSeconds:['wan2.1-vace-plus','wanx2.1-vace-plus'].includes(model)?15:WAN_GENERATION_CONTRACTS[model] ? 150 : ['veo-3.1-generate-preview','veo-3.1-fast-generate-preview'].includes(model)?141:['kling-3.0','kling-2.6'].includes(model)?30:model==='happyhorse-1.0-video-edit'?60:spec.maximum,visual:false,adaptiveFrames:!['emoji-v1','animate-anyone-gen2'].includes(model),adaptiveText:false,search:false,last:model.startsWith('doubao-seedance-1-0-'),seed:['wan2.1-vace-plus','wanx2.1-vace-plus','wan2.7-videoedit'].includes(model)||!!WAN_GENERATION_CONTRACTS[model]||model.startsWith('doubao-seedance-1-0-')||model.startsWith('happyhorse')||model.startsWith('veo-'),omni:(spec.modes as readonly string[]).includes('reference'),wide:false}]))
