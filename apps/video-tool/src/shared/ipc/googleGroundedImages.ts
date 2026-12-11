/** Ephemeral, user-requested Google Search image previews. Never a generation artifact DTO. */
export type GoogleGroundedImageMode = 'web' | 'images' | 'web_and_images'
export type GoogleGroundedImageResult = Readonly<{
  resultId: string; expiresAt: number; imageDataUrl: string; text: string
  suggestionsHtml: string; citations: readonly Readonly<{ url: string; title: string }>[]
}>
export type GoogleGroundedImageApi = {
  listGoogleGroundedImageModels(): Promise<readonly { id: string; label: string }[]>
  prepareGoogleGroundedImage(input: { modelConfigId: string }): Promise<{ contextId: string }>
  generateGoogleGroundedImage(input: { contextId: string; requestId: string; prompt: string; aspectRatio: '1:1'|'16:9'|'9:16'; search: GoogleGroundedImageMode; confirmed: true }): Promise<GoogleGroundedImageResult>
  acknowledgeGoogleGroundedImage(input: { resultId: string }): Promise<void>
  saveGoogleGroundedImage(input: { resultId: string; confirmed: true }): Promise<{ saved: boolean }>
  releaseGoogleGroundedImage(input: { contextId: string }): Promise<void>
  openGoogleGroundedImageSource(input: { resultId: string; url: string }): Promise<void>
}
export const GOOGLE_GROUNDED_IMAGE_CHANNELS = Object.freeze({
  models:'video-tool:google-grounded-image:models', prepare:'video-tool:google-grounded-image:prepare',
  generate:'video-tool:google-grounded-image:generate', displayed:'video-tool:google-grounded-image:displayed',
  save:'video-tool:google-grounded-image:save', release:'video-tool:google-grounded-image:release', open:'video-tool:google-grounded-image:open',
})
export const groundedImageHttpsUrl = (value: unknown): string => {
  if(typeof value!=='string'||value.length>4096||/[\u0000-\u0020\u007f]/u.test(value))throw Error('Invalid grounding source.')
  const url=new URL(value)
  if(url.protocol!=='https:'||url.username||url.password||url.port||!url.hostname.includes('.')||/^(?:localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.)/u.test(url.hostname)||/^[\d.]+$/u.test(url.hostname)||url.hostname.includes(':')||url.hostname.endsWith('.local'))throw Error('Invalid grounding source.')
  return url.toString()
}
/** Validate, do not rewrite, the original provider suggestion fragment.
 * The narrowly accepted passive grammar is also checked in Renderer before Shadow DOM insertion.
 * Unknown markup fails closed. No iframe, scripts, handlers, external assets, forms or CSS imports.
 */
export const validateGroundedSearchSuggestions = (html: unknown): readonly string[] => {
  if(typeof html!=='string'||!html.trim()||html.length>65536||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(html)||/<!--|<!|<\?|\\/u.test(html))throw Error('Unsafe or missing search suggestions.')
  const allowed=new Set(['div','span','p','strong','em','b','a','style','svg','path','g','circle','rect','br'])
  const attrs=new Set(['class','style','href','target','rel','title','aria-label','aria-hidden','role','xmlns','viewbox','width','height','fill','fill-rule','clip-rule','stroke','stroke-width','stroke-linecap','stroke-linejoin','d','cx','cy','r','x','y','rx'])
  const stack:string[]=[],links:string[]=[];let cursor=0,count=0
  const css=(text:string)=>{for(const match of text.matchAll(/([a-z-]+)\s*\(/giu))if(!['rgb','rgba','hsl','hsla','var','calc','min','max','clamp','linear-gradient'].includes(match[1]!.toLowerCase()))throw Error('Unsupported suggestion CSS function.');if(/@(?!media\b|supports\b)/iu.test(text))throw Error('Unsupported suggestion CSS rule.');if(/url\s*\(|@import|expression\s*\(|behavior\s*:|-moz-binding|javascript:|[<>\\]|\/\*/iu.test(text))throw Error('External or active suggestion CSS is not permitted.')}
  while(cursor<html.length){
    const start=html.indexOf('<',cursor);if(start<0)break
    const end=html.indexOf('>',start);if(end<0||++count>500)throw Error('Invalid suggestion markup.')
    const token=html.slice(start+1,end),match=/^(\/)?([a-zA-Z][a-zA-Z0-9]*)([\s\S]*?)(\/)?$/u.exec(token)
    if(!match)throw Error('Invalid suggestion markup.')
    const tag=match[2]!.toLowerCase(),closing=!!match[1],tail=match[3]!,selfClosing=!!match[4]
    if(!allowed.has(tag))throw Error('Unsupported suggestion markup.')
    if(closing){if(tail.trim()||selfClosing||stack.pop()!==tag)throw Error('Invalid suggestion nesting.');cursor=end+1;continue}
    let remaining=tail
    while(remaining.trim()){
      const attribute=/^\s+([a-zA-Z][a-zA-Z0-9:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/u.exec(remaining)
      if(!attribute)throw Error('Invalid suggestion attribute.')
      const key=attribute[1]!.toLowerCase(),value=attribute[2]??attribute[3]??''
      if(!attrs.has(key)||/[<>\u0000-\u001f]/u.test(value))throw Error('Unsupported suggestion attribute.')
      if(key==='href'){
        if(tag!=='a'||/&(?!amp;)/u.test(value))throw Error('Invalid suggestion link.')
        links.push(groundedImageHttpsUrl(value.replace(/&amp;/gu,'&')))
      }
      if(key==='fill'||key==='stroke'){if(!/^(?:none|currentColor|transparent|[a-zA-Z]+|#[0-9a-fA-F]{3,8})$/u.test(value))throw Error('External SVG paint is not supported.')}
      if(key==='style'){if(value.includes('&'))throw Error('Encoded suggestion CSS is not supported.');css(value)}
      if(key==='xmlns'&&value!=='http://www.w3.org/2000/svg')throw Error('Invalid suggestion SVG.')
      if(key==='target'&&!['_blank','_self'].includes(value))throw Error('Invalid suggestion target.')
      remaining=remaining.slice(attribute[0].length)
    }
    cursor=end+1
    if(tag==='style'){
      const close=html.indexOf('</style>',cursor);if(close<0)throw Error('Invalid suggestion style.')
      css(html.slice(cursor,close));cursor=close+8;continue
    }
    if(tag!=='br'&&!selfClosing){stack.push(tag);if(stack.length>20)throw Error('Suggestion nesting is too deep.')}
  }
  if(stack.length||!links.length||links.length>20)throw Error('Incomplete search suggestions.')
  return Object.freeze([...new Set(links)])
}
