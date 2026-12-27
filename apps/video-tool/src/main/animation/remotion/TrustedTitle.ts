import { unpackSceneProject } from '../../../shared/animation/remotionProject'
import { readFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import type { AnimationContent } from '../../../shared/animation/contracts'
import { AnimationError, parseAnimationContent, REMOTION_TITLE } from '../../../shared/animation/model'

export type TitleProps = Pick<AnimationContent,'fps'|'frameCount'|'width'|'height'|'background'|'layers'>
export function titleProps(raw: AnimationContent): TitleProps {
  const content = parseAnimationContent(raw)
  // Audio stays with the Main-owned mixer and the editor playback clock.
  // The composition never receives paths, source bytes, URLs or audio metadata.
  if (content.source !== REMOTION_TITLE || content.assets.some(asset => !asset.mimeType.startsWith('audio/')) ||
    new Set(content.audio.map(track => track.id)).size !== content.audio.length || content.parameters.length ||
    content.layers.some(l => l.kind !== 'text' && l.kind !== 'shape' || l.assetId !== undefined)) {
    throw new AnimationError('animation_template_invalid','The built-in Remotion title accepts text and shape layers and managed audio tracks only.')
  }
  const {width,height,fps,frameCount,background,layers} = content
  return {width,height,fps,frameCount,background,layers}
}

/** Application code comes from the build only. Never interpolate document data in JS. */
export async function titlePage(content: AnimationContent, bundle: string) {
  const props = JSON.stringify(titleProps(content)).replaceAll('<','\\u003c')
  const nonce = randomBytes(18).toString('base64')
  const js = await readFile(bundle, 'utf8')
  if (!js || /<\/script/i.test(js)) throw new Error('Invalid trusted composition bundle.')
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; connect-src 'none'; worker-src 'none'"><style>body{margin:0;overflow:hidden}</style></head><body><div id="stage"></div><script type="application/json" id="props">${props}</script><script nonce="${nonce}">${js}</script></body></html>`
}

/** User TSX runs only in the disposable, network-disabled render window.
 * No project paths, modules, shell, IPC or application credentials enter it. */
export async function scenePage(content:AnimationContent, bundle:string, javascript:string,
  assets:readonly import('../animationPage').AnimationPreparedAsset[]) {
  const js=await readFile(bundle,'utf8')
  if(!js || /<\/script/i.test(js) || !javascript) throw new Error('Invalid composition bundle.')
  const {width,height,fps,frameCount,background,layers,values}=content
  const media=Object.fromEntries(assets.filter(a=>/^(image|video)\//.test(a.mimeType)).map(a=>[a.id,a.dataUrl]))
  for (const file of unpackSceneProject(content.source)?.files ?? []) {
    if (!file.path.startsWith('public/')) continue
    const ext = file.path.split('.').pop()!.toLowerCase()
    const mime = ({png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',svg:'image/svg+xml',woff:'font/woff',woff2:'font/woff2'} as Record<string,string>)[ext]
    if (mime) media[file.path.slice(7)] = 'data:' + mime + ';base64,' + file.source
  }
  const props=JSON.stringify({width,height,fps,frameCount,background,layers,values,media}).replaceAll('<','\\u003c')
  const nonce=randomBytes(18).toString('base64')
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; font-src data:; img-src data: 'self'; media-src data: 'self'; connect-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'"><style>body{margin:0;overflow:hidden}</style></head><body><div id="stage"></div><script type="application/json" id="props">${props}</script><script nonce="${nonce}">
  'use strict';
  globalThis.__sceneFactory=__hoodBindings=>{
    const {React,AbsoluteFill,Sequence,Series,Loop,Freeze,Img,useCurrentFrame,useVideoConfig,interpolate,interpolateColors,Easing,spring,measureSpring,random,useCurrentScale,useRemotionEnvironment}=__hoodBindings;
    return (()=>{
    ${javascript.replace(/<\/script/giu,'<\\/script')}
    return Scene
    })()
  }
  </script><script nonce="${nonce}">${js}</script></body></html>`
}
