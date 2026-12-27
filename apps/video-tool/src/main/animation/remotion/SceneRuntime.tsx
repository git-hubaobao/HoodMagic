import * as lib0 from '@remotion/shapes'
import * as lib1 from '@remotion/paths'
import * as lib2 from '@remotion/noise'
import * as lib3 from '@remotion/animation-utils'
import * as lib4 from '@remotion/layout-utils'
import * as lib5 from '@remotion/transitions'
import * as lib6 from '@remotion/transitions/fade'
import * as lib7 from '@remotion/transitions/slide'
import * as lib8 from '@remotion/transitions/wipe'
import * as lib9 from '@remotion/transitions/flip'
import * as lib10 from '@remotion/transitions/clock-wipe'
import * as lib11 from '@remotion/transitions/iris'
import * as lib12 from '@remotion/transitions/none'
import * as lib13 from '@remotion/transitions/cube'
import * as React from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import * as remotion from 'remotion'
import type { sceneModules } from './SceneModules'

type Props = Record<string, unknown>
type Registration = {
  id: string; width: number; height: number; fps: number; durationInFrames: number
  component: React.ComponentType<Props>; defaultProps?: Props
  calculateMetadata?: (args: Props) => Promise<Partial<Registration> & {props?: Props}>
}
type VideoProps = React.VideoHTMLAttributes<HTMLVideoElement> & {
  startFrom?: number; endAt?: number; trimBefore?: number; trimAfter?: number; playbackRate?: number
}
function Video({startFrom, endAt, trimBefore, trimAfter, playbackRate = 1, ...props}: VideoProps) {
  const frame = remotion.useCurrentFrame(), {fps} = remotion.useVideoConfig()
  const time = (trimBefore ?? startFrom ?? 0) + frame * playbackRate
  if (time >= (trimAfter ?? endAt ?? Infinity)) return null
  return <video {...props} muted preload="auto" data-time={time/fps}/>
}
function Audio(): never {
  throw new Error('Add audio to the native audio timeline before rendering.')
}

export function sceneRuntime(media: Record<string,string>, values: Props) {
  let Root: React.ComponentType | undefined
  const registrations = new Map<string,Registration>()
  function Composition(props: Registration) {
    registrations.set(props.id, props)
    return null
  }
  const api = {
    ...remotion, Composition, Folder: React.Fragment, Video, Html5Video:Video, OffthreadVideo:Video,
    Audio, Html5Audio:Audio,
    Still: (props:Registration) => <Composition {...props} fps={30} durationInFrames={1}/>,
    registerRoot: (root:React.ComponentType) => { Root = root },
    staticFile: (name:string) => {
      const key = name.startsWith('/') ? name.slice(1) : name
      if (!Object.hasOwn(media,key)) throw new Error('Missing local media: ' + key.slice(0,128))
      return media[key]
    },
    getInputProps: () => values,
  }
  const modules: Record<typeof sceneModules[number], unknown> = {
    react: React, 'react/jsx-runtime': jsxRuntime, remotion: api,
    '@remotion/shapes': lib0,
    '@remotion/paths': lib1,
    '@remotion/noise': lib2,
    '@remotion/animation-utils': lib3,
    '@remotion/layout-utils': lib4,
    '@remotion/transitions': lib5,
    '@remotion/transitions/fade': lib6,
    '@remotion/transitions/slide': lib7,
    '@remotion/transitions/wipe': lib8,
    '@remotion/transitions/flip': lib9,
    '@remotion/transitions/clock-wipe': lib10,
    '@remotion/transitions/iris': lib11,
    '@remotion/transitions/none': lib12,
    '@remotion/transitions/cube': lib13,
  } satisfies Record<typeof sceneModules[number], unknown>
  let ready = Promise.resolve()
  const selectScene = (exports: Record<string,React.ComponentType<Props>>, selected: string) => {
    if (!Root) return exports.default ?? exports.Scene ?? (Object.keys(exports).length === 1 ? Object.values(exports)[0] : undefined)
    const Component = Root
    const registry = createRoot(document.createElement('div'))
    flushSync(() => registry.render(<Component/>))
    registry.unmount()
    const items = [...registrations.values()]
    if (!items.length || items.length > 128) throw new Error('Invalid composition list.')
    const current = selected ? registrations.get(selected) : items[0]
    if (!current) throw new Error('Composition unavailable.')
    let props = current.defaultProps
    ready = Promise.all(items.map(async item => {
      const data = await item.calculateMetadata?.({props:item.defaultProps ?? {},defaultProps:item.defaultProps ?? {},
        abortSignal:new AbortController().signal, compositionId:item.id, isRendering:true})
      if (item === current && data?.props) props = data.props
      const {id, width, height, fps, durationInFrames:frameCount} = {...item,...data}
      return {id,width,height,fps,frameCount}
    })).then(compositions => { Object.assign(globalThis,{__hoodCompositions:compositions}) })
    return (input:Props) => <current.component {...props} {...values} {...input}/>
  }
  return { modules, selectScene, wait: () => ready }
}
