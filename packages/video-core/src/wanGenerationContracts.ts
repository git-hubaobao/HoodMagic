import type { VideoGenerationMode, VideoResolution } from './shared/types/videoGenerationPrimitives'
/** Native Wan generation APIs verified 2026-10-16. IDs remain literal on the wire, including Beijing wanx IDs. */
export type WanGenerationContract = Readonly<{
  kind: 'text' | 'first' | 'frames' | 'image27' | 'reference26' | 'reference27'
  resolutions: readonly VideoResolution[]
  minimum: number
  maximum: number
  promptMaximum: number
  audio: 'none' | 'native' | 'toggle'
  images: number
  videos: number
  audios: number
  modes: readonly VideoGenerationMode[]
  durationOptions?: readonly number[]
  region?: 'cn-beijing'
}>
export const WAN_GENERATION_CONTRACTS: Readonly<Record<string, WanGenerationContract>> = Object.freeze({
  "wan2.7-t2v": {
    "kind": "text",
    "resolutions": [
      "720p",
      "1080p"
    ],
    "minimum": 2,
    "maximum": 15,
    "promptMaximum": 5000,
    "audio": "native",
    "images": 0,
    "videos": 0,
    "audios": 1,
    "modes": [
      "text_only",
      "reference"
    ]
  },
  "wan2.7-t2v-2026-06-12": {
    "kind": "text",
    "resolutions": [
      "720p",
      "1080p"
    ],
    "minimum": 2,
    "maximum": 15,
    "promptMaximum": 5000,
    "audio": "native",
    "images": 0,
    "videos": 0,
    "audios": 1,
    "modes": [
      "text_only",
      "reference"
    ]
  },
  "wan2.6-t2v": {
    "kind": "text",
    "resolutions": [
      "720p",
      "1080p"
    ],
    "minimum": 2,
    "maximum": 15,
    "promptMaximum": 1500,
    "audio": "native",
    "images": 0,
    "videos": 0,
    "audios": 1,
    "modes": [
      "text_only",
      "reference"
    ]
  },
  "wan2.5-t2v-preview": {
    "kind": "text",
    "resolutions": [
      "480p",
      "720p",
      "1080p"
    ],
    "minimum": 5,
    "maximum": 10,
    "promptMaximum": 1500,
    "audio": "native",
    "images": 0,
    "videos": 0,
    "audios": 1,
    "modes": [
      "text_only",
      "reference"
    ],
    "durationOptions": [
      5,
      10
    ]
  },
  "wan2.2-t2v-plus": {
    "kind": "text",
    "resolutions": [
      "480p",
      "1080p"
    ],
    "minimum": 5,
    "maximum": 5,
    "promptMaximum": 800,
    "audio": "none",
    "images": 0,
    "videos": 0,
    "audios": 0,
    "modes": [
      "text_only"
    ]
  },
  "wan2.1-t2v-plus": {
    "kind": "text",
    "resolutions": [
      "720p"
    ],
    "minimum": 5,
    "maximum": 5,
    "promptMaximum": 800,
    "audio": "none",
    "images": 0,
    "videos": 0,
    "audios": 0,
    "modes": [
      "text_only"
    ]
  },
  "wanx2.1-t2v-plus": {
    "kind": "text",
    "resolutions": [
      "720p"
    ],
    "minimum": 5,
    "maximum": 5,
    "promptMaximum": 800,
    "audio": "none",
    "images": 0,
    "videos": 0,
    "audios": 0,
    "modes": [
      "text_only"
    ],
    "region": "cn-beijing"
  },
  "wan2.1-t2v-turbo": {
    "kind": "text",
    "resolutions": [
      "480p",
      "720p"
    ],
    "minimum": 5,
    "maximum": 5,
    "promptMaximum": 800,
    "audio": "none",
    "images": 0,
    "videos": 0,
    "audios": 0,
    "modes": [
      "text_only"
    ]
  },
  "wanx2.1-t2v-turbo": {
    "kind": "text",
    "resolutions": [
      "480p",
      "720p"
    ],
    "minimum": 5,
    "maximum": 5,
    "promptMaximum": 800,
    "audio": "none",
    "images": 0,
    "videos": 0,
    "audios": 0,
    "modes": [
      "text_only"
    ],
    "region": "cn-beijing"
  },
  "wan2.7-i2v": {
    "kind": "image27",
    "resolutions": [
      "720p",
      "1080p"
    ],
    "minimum": 2,
    "maximum": 15,
    "promptMaximum": 5000,
    "audio": "native",
    "images": 2,
    "videos": 1,
    "audios": 1,
    "modes": [
      "first_frame",
      "first_last_frame",
      "reference",
      "extend"
    ]
  },
  "wan2.7-i2v-2026-04-25": {
    "kind": "image27",
    "resolutions": [
      "720p",
      "1080p"
    ],
    "minimum": 2,
    "maximum": 15,
    "promptMaximum": 5000,
    "audio": "native",
    "images": 2,
    "videos": 1,
    "audios": 1,
    "modes": [
      "first_frame",
      "first_last_frame",
      "reference",
      "extend"
    ]
  },
  "wan2.6-i2v": {
    "kind": "first",
    "resolutions": [
      "720p",
      "1080p"
    ],
    "minimum": 2,
    "maximum": 15,
    "promptMaximum": 1500,
    "audio": "native",
    "images": 1,
    "videos": 0,
    "audios": 1,
    "modes": [
      "first_frame",
      "reference"
    ]
  },
  "wan2.6-i2v-flash": {
    "kind": "first",
    "resolutions": [
      "720p",
      "1080p"
    ],
    "minimum": 2,
    "maximum": 15,
    "promptMaximum": 1500,
    "audio": "toggle",
    "images": 1,
    "videos": 0,
    "audios": 1,
    "modes": [
      "first_frame",
      "reference"
    ]
  },
  "wan2.5-i2v-preview": {
    "kind": "first",
    "resolutions": [
      "480p",
      "720p",
      "1080p"
    ],
    "minimum": 5,
    "maximum": 10,
    "promptMaximum": 1500,
    "audio": "native",
    "images": 1,
    "videos": 0,
    "audios": 1,
    "modes": [
      "first_frame",
      "reference"
    ],
    "durationOptions": [
      5,
      10
    ]
  },
  "wan2.2-i2v-flash": {
    "kind": "first",
    "resolutions": [
      "480p",
      "720p"
    ],
    "minimum": 5,
    "maximum": 5,
    "promptMaximum": 800,
    "audio": "none",
    "images": 1,
    "videos": 0,
    "audios": 0,
    "modes": [
      "first_frame"
    ]
  },
  "wan2.2-i2v-plus": {
    "kind": "first",
    "resolutions": [
      "480p",
      "1080p"
    ],
    "minimum": 5,
    "maximum": 5,
    "promptMaximum": 800,
    "audio": "none",
    "images": 1,
    "videos": 0,
    "audios": 0,
    "modes": [
      "first_frame"
    ]
  },
  "wan2.1-i2v-plus": {
    "kind": "first",
    "resolutions": [
      "720p"
    ],
    "minimum": 5,
    "maximum": 5,
    "promptMaximum": 800,
    "audio": "none",
    "images": 1,
    "videos": 0,
    "audios": 0,
    "modes": [
      "first_frame"
    ]
  },
  "wanx2.1-i2v-plus": {
    "kind": "first",
    "resolutions": [
      "720p"
    ],
    "minimum": 5,
    "maximum": 5,
    "promptMaximum": 800,
    "audio": "none",
    "images": 1,
    "videos": 0,
    "audios": 0,
    "modes": [
      "first_frame"
    ],
    "region": "cn-beijing"
  },
  "wan2.1-i2v-turbo": {
    "kind": "first",
    "resolutions": [
      "480p",
      "720p"
    ],
    "minimum": 3,
    "maximum": 5,
    "promptMaximum": 800,
    "audio": "none",
    "images": 1,
    "videos": 0,
    "audios": 0,
    "modes": [
      "first_frame"
    ],
    "durationOptions": [
      3,
      4,
      5
    ]
  },
  "wanx2.1-i2v-turbo": {
    "kind": "first",
    "resolutions": [
      "480p",
      "720p"
    ],
    "minimum": 3,
    "maximum": 5,
    "promptMaximum": 800,
    "audio": "none",
    "images": 1,
    "videos": 0,
    "audios": 0,
    "modes": [
      "first_frame"
    ],
    "durationOptions": [
      3,
      4,
      5
    ],
    "region": "cn-beijing"
  },
  "wan2.2-kf2v-flash": {
    "kind": "frames",
    "resolutions": [
      "480p",
      "720p",
      "1080p"
    ],
    "minimum": 5,
    "maximum": 5,
    "promptMaximum": 800,
    "audio": "none",
    "images": 2,
    "videos": 0,
    "audios": 0,
    "modes": [
      "first_last_frame"
    ]
  },
  "wan2.1-kf2v-plus": {
    "kind": "frames",
    "resolutions": [
      "720p"
    ],
    "minimum": 5,
    "maximum": 5,
    "promptMaximum": 800,
    "audio": "none",
    "images": 2,
    "videos": 0,
    "audios": 0,
    "modes": [
      "first_last_frame"
    ]
  },
  "wanx2.1-kf2v-plus": {
    "kind": "frames",
    "resolutions": [
      "720p"
    ],
    "minimum": 5,
    "maximum": 5,
    "promptMaximum": 800,
    "audio": "none",
    "images": 2,
    "videos": 0,
    "audios": 0,
    "modes": [
      "first_last_frame"
    ],
    "region": "cn-beijing"
  },
  "wan2.6-r2v": {
    "kind": "reference26",
    "resolutions": [
      "720p",
      "1080p"
    ],
    "minimum": 2,
    "maximum": 10,
    "promptMaximum": 1500,
    "audio": "native",
    "images": 5,
    "videos": 3,
    "audios": 0,
    "modes": [
      "reference"
    ]
  },
  "wan2.6-r2v-flash": {
    "kind": "reference26",
    "resolutions": [
      "720p",
      "1080p"
    ],
    "minimum": 2,
    "maximum": 10,
    "promptMaximum": 1500,
    "audio": "toggle",
    "images": 5,
    "videos": 3,
    "audios": 0,
    "modes": [
      "reference"
    ]
  },
  "wan2.7-r2v": {
    "kind": "reference27",
    "resolutions": [
      "720p",
      "1080p"
    ],
    "minimum": 2,
    "maximum": 15,
    "promptMaximum": 5000,
    "audio": "native",
    "images": 6,
    "videos": 5,
    "audios": 5,
    "modes": [
      "reference"
    ]
  },
  "wan2.7-r2v-2026-06-12": {
    "kind": "reference27",
    "resolutions": [
      "720p",
      "1080p"
    ],
    "minimum": 2,
    "maximum": 15,
    "promptMaximum": 5000,
    "audio": "native",
    "images": 6,
    "videos": 5,
    "audios": 5,
    "modes": [
      "reference"
    ]
  }
})
