import {spawnSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
/** Existing bundled encoder, synthetic non-production media only. */
export const createKlingEditSessionMedia=async(directory:string)=>{
 const executable=createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
 const source=join(directory,'original.mp4'),result=join(directory,'edited.mp4')
 for(const [path,color,duration]of [[source,'blue','2'],[result,'green','5']]){
  const run=spawnSync(executable,['-nostdin','-hide_banner','-loglevel','error','-n','-f','lavfi','-i','color=c='+color+':size=720x720:rate=24','-t',duration!,'-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',path!],{windowsHide:true,timeout:20000})
  if(run.status!==0)throw Error('Synthetic edit fixture failed: '+String(run.stderr))
 }
 return{source,result,sourceBytes:await readFile(source),resultBytes:await readFile(result)}
}
