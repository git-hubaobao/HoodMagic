'use strict'
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),{createRequire}=require('node:module');
const root=path.resolve(__dirname,'..'),applicationRoot=path.join(root,'apps/video-tool'),req=createRequire(path.join(applicationRoot,'package.json'));
(async()=>{
 const parent=path.join(root,'tmp/canvas-audio-image-modes');fs.mkdirSync(parent,{recursive:true});const temp=fs.mkdtempSync(path.join(parent,'run-')),profile=path.join(temp,'profile');fs.mkdirSync(profile);
 const output=path.join(root,'output/canvas-audio-image-modes',path.basename(temp));fs.mkdirSync(output,{recursive:true});console.log(output);
 const audioFile=path.join(temp,'fixture.mp3'),encoded=cp.spawnSync(req.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe'),['-nostdin','-hide_banner','-loglevel','error','-f','lavfi','-i','sine=frequency=440:duration=1','-c:a','libmp3lame','-n',audioFile],{windowsHide:true});if(encoded.status!==0)throw Error(encoded.stderr.toString());const audio=fs.readFileSync(audioFile);
 const image=await req('sharp')({create:{width:1024,height:1024,channels:3,background:'green'}}).png().toBuffer(),mask=await req('sharp')({create:{width:1024,height:1024,channels:4,background:{r:0,g:0,b:0,alpha:0}}}).png().toBuffer();
 const transport={captureNativeRequests:true,logPath:path.join(output,'requests.ndjson'),routes:[
 {host:'canvas-fixture.invalid',method:'POST',path:'/v1/images/edits',json:{data:[{b64_json:image.toString('base64')}]}},
 {host:'api.minimax.cn',method:'POST',path:'/v1/lyrics_generation',json:{base_resp:{status_code:0},lyrics:'[Verse]\nSynthetic lyrics from the local fixture'}},
 ...['music_generation','t2a_v2'].map(endpoint=>({host:'api.minimax.cn',method:'POST',path:'/v1/'+endpoint,json:{base_resp:{status_code:0},data:{status:2,audio:audio.toString('hex')},extra_info:{music_duration:1000},trace_id:'synthetic-modes'}}))]};
 const fixturePath=path.join(temp,'transport.json');fs.writeFileSync(fixturePath,JSON.stringify(transport));
 for(const phase of ['current','restart','migrate']){
 let phaseProfile=profile,packagePath;
 if(phase==='migrate'){packagePath=path.join(temp,'handoff.zip');fs.renameSync(path.join(output,'mode-source.zip'),packagePath);fs.renameSync(profile,profile+'-unavailable');phaseProfile=path.join(temp,'fresh-profile');fs.mkdirSync(phaseProfile);}
 const configPath=path.join(temp,phase+'.json');fs.writeFileSync(configPath,JSON.stringify({root,applicationRoot,profile:phaseProfile,output,phase,packagePath,image:image.toString('base64'),mask:mask.toString('base64')}));
 const env={...process.env,HOODMAGIC_PROVIDER_CHAIN_FIXTURE:fixturePath};delete env.ELECTRON_RUN_AS_NODE;delete env.ELECTRON_RENDERER_URL;
 const child=cp.spawn(req('electron'),[path.join(applicationRoot,'src/test-support/canvasAudioImageModesApplicationAudit.cjs'),configPath,'--user-data-dir='+phaseProfile,'--provider-chain-test'],{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
 const fd=fs.openSync(path.join(output,phase+'-process.log'),'w');child.stdout.on('data',b=>fs.writeSync(fd,b));child.stderr.on('data',b=>fs.writeSync(fd,b));const exit=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve)});fs.closeSync(fd);if(exit!==0)throw Error('Mode phase failed '+phase+' '+output);
 }console.log('CANVAS_AUDIO_IMAGE_MODES_PASSED '+output);
})().catch(e=>{console.error(e);process.exitCode=1});
