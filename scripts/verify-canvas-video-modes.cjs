'use strict'
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),{createRequire}=require('node:module');
const root=path.resolve(__dirname,'..'),applicationRoot=path.join(root,'apps/video-tool'),req=createRequire(path.join(applicationRoot,'package.json'));
(async()=>{
 const parent=path.join(root,'tmp/canvas-video-modes');fs.mkdirSync(parent,{recursive:true});const temp=fs.mkdtempSync(path.join(parent,'run-'));const output=path.join(root,'output/canvas-video-modes',path.basename(temp));fs.mkdirSync(output,{recursive:true});const profile=path.join(temp,'profile');fs.mkdirSync(profile);
 const ffmpeg=req.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe');
 const encode=(args,file)=>{const p=cp.spawnSync(ffmpeg,['-nostdin','-hide_banner','-loglevel','error',...args,'-n',file],{windowsHide:true,timeout:20000});if(p.status!==0)throw Error(p.stderr.toString());return fs.readFileSync(file)};
 const video=encode(['-f','lavfi','-i','color=c=blue:s=1280x720:d=5','-pix_fmt','yuv420p'],path.join(temp,'fixture.mp4'));
 const videoResult=encode(['-f','lavfi','-i','color=c=green:s=1280x720:d=5','-pix_fmt','yuv420p'],path.join(temp,'result.mp4'));
 const audio=encode(['-f','lavfi','-i','sine=frequency=440:duration=1','-c:a','libmp3lame'],path.join(temp,'fixture.mp3'));
 const image=await req('sharp')({create:{width:1024,height:1024,channels:3,background:'green'}}).png().toBuffer();
 const last=await req('sharp')({create:{width:1024,height:1024,channels:3,background:'red'}}).png().toBuffer();
 const route=(host,method,p,json)=>({host,method,path:p,json});
 const fixture={localObjectStorage:true,captureNativeRequests:true,logPath:path.join(output,'provider-requests.ndjson'),routes:[
 route('canvas-fixture.invalid','POST','/v1/images/generations',{data:[{b64_json:image.toString('base64')}]}),
 route('canvas-fixture.invalid','POST','/v1/images/edits',{data:[{b64_json:image.toString('base64')}]}),
 route('canvas-fixture.invalid','POST','/v1/chat/completions',{id:'synthetic-text',choices:[{message:{role:'assistant',content:'Synthetic durable Canvas text'},finish_reason:'stop'}],usage:{prompt_tokens:1,completion_tokens:1}}),
 route('api.minimax.cn','POST','/v1/music_generation',{base_resp:{status_code:0},data:{status:2,audio:audio.toString('hex')},trace_id:'synthetic-music',extra_info:{music_duration:1000}}),
 ...Array.from({length:8},(_,i)=>[{...route('workspace.cn-beijing.maas.aliyuncs.com','POST','/api/v1/services/aigc/video-generation/video-synthesis',{output:{task_id:'canvas-fixture-video-'+(i+1),task_status:'PENDING'}}),requestIndex:i+1},route('workspace.cn-beijing.maas.aliyuncs.com','GET','/api/v1/tasks/canvas-fixture-video-'+(i+1),{output:{task_id:'canvas-fixture-video-'+(i+1),task_status:'SUCCEEDED',video_url:'https://canvas-fixture.invalid/video.mp4'}})]).flat(),
 ...Array.from({length:4},(_,i)=>[{...route('ark.cn-beijing.volces.com','POST','/api/v3/contents/generations/tasks',{id:'mode-annotation-'+i}),requestIndex:i+1},route('ark.cn-beijing.volces.com','GET','/api/v3/contents/generations/tasks/mode-annotation-'+i,{id:'mode-annotation-'+i,status:'succeeded',content:{video_url:'https://canvas-fixture.invalid/video.mp4'}})]).flat(),
 {host:'canvas-fixture.invalid',method:'GET',path:'/video.mp4',base64:videoResult.toString('base64'),contentType:'video/mp4'}]};
 const fixturePath=path.join(temp,'transport.json');fs.writeFileSync(fixturePath,JSON.stringify(fixture));
 const media={videoResult:videoResult.toString('base64'),last:last.toString('base64'),image:image.toString('base64'),video:video.toString('base64'),audio:audio.toString('base64')};
 console.log(output);
 const failures=[];for(const phase of ['current','restart','migrate','download']){
  if(phase==='download'&&failures.length)continue;
  let phaseProfile=profile,packagePath;
  if(phase==='migrate'){phaseProfile=path.join(temp,'fresh-profile');fs.mkdirSync(phaseProfile);packagePath=path.join(temp,'handoff.zip');fs.copyFileSync(path.join(output,'video-modes.zip'),packagePath);fs.renameSync(path.join(output,'video-modes.zip'),path.join(output,'video-modes.zip.unavailable'));fs.renameSync(profile,profile+'-unavailable');}
  if(phase==='download')phaseProfile=path.join(temp,'fresh-profile');

  const file=path.join(temp,phase+'.json');fs.writeFileSync(file,JSON.stringify({root,applicationRoot,profile:phaseProfile,output,phase:phase==='download'?'native-video-download':phase,media,packagePath,...(phase==='download'?{evidence:path.join(output,'migrate-result.json')}:{})}));
  const env={...process.env,HOODMAGIC_PROVIDER_CHAIN_FIXTURE:fixturePath};delete env.ELECTRON_RUN_AS_NODE;delete env.ELECTRON_RENDERER_URL;
  const audit=phase==='download'?'canvasVideoDownloadApplicationAudit.cjs':'canvasVideoModesApplicationAudit.cjs';
  const child=cp.spawn(req('electron'),[path.join(applicationRoot,'src/test-support',audit),file,'--user-data-dir='+phaseProfile,'--provider-chain-test'],{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  const fd=fs.openSync(path.join(output,phase+'-process.log'),'w');child.stdout.on('data',b=>{fs.writeSync(fd,b);process.stdout.write(b)});child.stderr.on('data',b=>fs.writeSync(fd,b));const exit=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve)});fs.closeSync(fd);if(exit!==0)failures.push(phase)
 }
 if(failures.length)throw Error('Failed phases '+failures.join(',')+' '+output);console.log('CANVAS_VIDEO_MODES_PASSED '+output)
})().catch(e=>{console.error(e);process.exitCode=1});



