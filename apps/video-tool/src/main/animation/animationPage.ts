import type { AnimationContent } from '../../shared/animation/contracts'

export type AnimationPreparedAsset = Readonly<{ id: string; dataUrl: string; mimeType: string }>
/** A complete, single document. It has no app preload, files, imports, IPC or network. */
export function animationPage(content: AnimationContent, javascript: string, assets: readonly AnimationPreparedAsset[], surface: Pick<AnimationContent, 'width'|'height'> = content): string {
  const json = (value: unknown): string => JSON.stringify(value).replace(/</gu, '\\u003c').replace(/\u2028/gu, '\\u2028').replace(/\u2029/gu, '\\u2029')
  const source = javascript.replace(/<\/script/giu, '<\\/script')
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: 'self'; media-src data: 'self'; font-src 'none'; connect-src 'none'; worker-src 'none'; child-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"><style>html,body{margin:0;padding:0;overflow:hidden;background:transparent}canvas{display:block;width:${content.width}px;height:${content.height}px}</style></head><body><canvas id="frame" width="${content.width}" height="${content.height}"></canvas><script>
(() => {
'use strict';
const project=${json(content)}, originals=${json(assets)}, canvas=document.getElementById('frame'), ctx=canvas.getContext('2d',{alpha:false}), media=new Map();
const proxy=${surface.width===content.width && surface.height===content.height ? 'null' : `new OffscreenCanvas(${surface.width},${surface.height}).getContext('2d',{alpha:false,willReadFrequently:true})`};
const wallDate=Date, RealMathRandom=Math.random;let clock=0, seed=project.seed;
Math.random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296};
class FrameDate extends wallDate {constructor(...args){super(...(args.length?args:[clock]));}static now(){return clock;}}
globalThis.Date=FrameDate;
const ready=Promise.all(originals.filter(a=>a.mimeType.startsWith('image/')||a.mimeType.startsWith('video/')).map(async asset=>{
 if(asset.mimeType.startsWith('image/')){const image=new Image();image.src=asset.dataUrl;await image.decode();media.set(asset.id,image);}
 else {const video=document.createElement('video');video.muted=true;video.preload='auto';video.src=asset.dataUrl;await new Promise((resolve,reject)=>{video.onloadeddata=resolve;video.onerror=()=>reject(Error('animation_video_decode_failed'));});media.set(asset.id,video);}
})).then(()=>document.fonts.ready);
function interpolate(keys,frame,fallback){if(!keys?.length)return fallback;if(frame<=keys[0].frame)return keys[0].value;const last=keys[keys.length-1];if(frame>=last.frame)return last.value;const i=keys.findIndex(k=>k.frame>frame),a=keys[i-1],b=keys[i];let t=(frame-a.frame)/(b.frame-a.frame);if(a.easing==='step')t=0;else if(a.easing==='ease-in')t=t*t;else if(a.easing==='ease-out')t=1-(1-t)*(1-t);return a.value+(b.value-a.value)*t;}
${source}
if(typeof render!=='function')throw Error('animation_render_function_missing');
Object.defineProperty(globalThis,'__hoodAnimationReady',{value:ready,writable:false,configurable:false});
Object.defineProperty(globalThis,'__hoodAnimationFrame',{value:async function(frame){
 await ready;if(!Number.isSafeInteger(frame)||frame<0||frame>=project.frameCount)throw Error('animation_frame_invalid');
 clock=frame/project.fps*1000;seed=(project.seed+frame)>>>0;
 ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';ctx.fillStyle=project.background;ctx.fillRect(0,0,project.width,project.height);
 for(const layer of project.layers){if(!layer.visible||frame<layer.startFrame||frame>=layer.endFrame)continue;const t={};for(const key of ['x','y','scale','rotation','opacity'])t[key]=interpolate(layer.keyframes[key],frame,layer.transform[key]);
  ctx.save();try{ctx.translate(t.x,t.y);ctx.rotate(t.rotation*Math.PI/180);ctx.scale(t.scale,t.scale);ctx.globalAlpha=t.opacity;ctx.fillStyle=layer.color;
   if(layer.kind==='shape')ctx.fillRect(-layer.width/2,-layer.height/2,layer.width,layer.height);
   else if(layer.kind==='text'){ctx.font=layer.fontSize+'px Arial, Microsoft YaHei, sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(layer.text,0,0,layer.width);}
   else if(layer.kind==='image'||layer.kind==='video'){const image=media.get(layer.assetId);if(!image)throw Error('animation_asset_missing');if(layer.kind==='video'){const time=Math.min(Math.max(0,(frame-layer.startFrame)/project.fps),Math.max(0,image.duration-0.001));if(Math.abs(image.currentTime-time)>0.00001)await new Promise((resolve,reject)=>{image.onseeked=resolve;image.onerror=()=>reject(Error('animation_video_seek_failed'));image.currentTime=time;});}ctx.drawImage(image,-layer.width/2,-layer.height/2,layer.width,layer.height);}
   else if(layer.kind==='code'){ctx.restore();ctx.save();await render(Object.freeze({ctx,canvas,width:project.width,height:project.height,frame,fps:project.fps,time:frame/project.fps,values:Object.freeze({...project.values}),assets:media,seed:project.seed}));}
  }finally{ctx.restore();}}
 if(canvas.width!==project.width||canvas.height!==project.height)throw Error('animation_frame_invalid');
 const buffer=${surface.width===content.width && surface.height===content.height ? 'ctx' : 'proxy'};
 if(buffer!==ctx)buffer.drawImage(canvas,0,0,buffer.canvas.width,buffer.canvas.height);
 return {frame,width:canvas.width,height:canvas.height,rgba:buffer.getImageData(0,0,buffer.canvas.width,buffer.canvas.height).data.buffer};
},writable:false,configurable:false});
})();</script></body></html>`
}
