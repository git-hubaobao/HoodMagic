import type { BrowserWindow, Rectangle, Screen } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'

type Saved = Rectangle & { maximized: boolean }
const valid = (v: Partial<Saved>): v is Saved => !!v && [v.x, v.y, v.width, v.height].every(Number.isSafeInteger) && Number(v.width)>0 && Number(v.height)>0 && typeof v.maximized === 'boolean'
export function fitWindow(area: Rectangle, saved?: Saved) {
  const minWidth = Math.min(area.width,800), minHeight = Math.min(area.height,640)
  const width = Math.max(minWidth, Math.min(area.width, saved?.width ?? Math.min(1440, Math.round(area.width * .9))))
  const height = Math.max(minHeight, Math.min(area.height, saved?.height ?? Math.min(900, Math.round(area.height * .9))))
  const x = Math.max(area.x, Math.min(area.x + area.width - width, saved?.x ?? area.x + Math.floor((area.width - width)/2)))
  const y = Math.max(area.y, Math.min(area.y + area.height - height, saved?.y ?? area.y + Math.floor((area.height - height)/2)))
  return { width, height, x, y, minWidth, minHeight }
}
export function placement(screen: Screen, file: string, remember: () => boolean) {
  let saved: Saved | undefined
  if (remember()) try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (valid(data)) saved = data
  } catch { /* First launch or an unreadable layout. */ }
  const area = saved ? screen.getDisplayMatching(saved).workArea : screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
  return { bounds:fitWindow(area,saved), install(window: BrowserWindow, restoreMaximized = true) {
    const repair = () => {
      if (window.isDestroyed() || window.isFullScreen()) return
      const rect = window.getNormalBounds()
      const {minWidth,minHeight,...bounds} = fitWindow(screen.getDisplayMatching(rect).workArea, {...rect,maximized:false})
      window.setMinimumSize(minWidth,minHeight)
      if (!window.isMaximized()) window.setBounds(bounds)
    }
    screen.on('display-removed',repair)
    screen.on('display-metrics-changed',repair)
    window.on('close', () => {
      if (remember() && !window.isDestroyed()) try {
        writeFileSync(file, JSON.stringify({...window.getNormalBounds(), maximized:window.isMaximized()}))
      } catch { console.warn('[layout] Window position could not be saved.') }
    })
    window.once('closed',()=>{
      screen.off('display-removed',repair)
      screen.off('display-metrics-changed',repair)
    })
    if (restoreMaximized && saved?.maximized) window.maximize()
  }}
}
