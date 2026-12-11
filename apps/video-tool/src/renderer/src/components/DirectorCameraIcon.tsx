import { createLucideIcon } from 'lucide-react'

/** Shared Director mark: a video camera mounted on a three-legged tripod. */
export const DirectorCameraIcon = createLucideIcon('DirectorCamera', [
  ['rect', { x: '3', y: '3', width: '12', height: '8', rx: '1.5', key: 'camera' }],
  ['path', { d: 'm15 5 6-2v8l-6-2', key: 'lens' }],
  ['path', { d: 'M9 11v3m-5 7 5-7 5 7m-5-7v7', key: 'tripod' }],
])
