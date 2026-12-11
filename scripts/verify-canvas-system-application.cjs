'use strict'
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),{createRequire}=require('node:module');
const root=path.resolve(__dirname,'..'),applicationRoot=path.join(root,'apps/video-tool'),req=createRequire(path.join(applicationRoot,'package.json'));
(async()=>{
 const parent=path.join(root,'tmp/canvas-system-application');fs.mkdirSync(parent,{recursive:true});const temp=fs.mkdtempSync(path.join(parent,'run-'));const output=path.join(root,'output/canvas-system-application',path.basename(temp));fs.mkdirSync(output,{recursive:true});const profile=path.join(temp,'profile');fs.mkdirSync(profile);
 const ffmpeg=req.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe');
 const encode=(args,file)=>{const p=cp.spawnSync(ffmpeg,['-nostdin','-hide_banner','-loglevel','error',...args,'-n',file],{windowsHide:true,timeout:20000});if(p.status!==0)throw Error(p.stderr.toString());return fs.readFileSync(file)};
 const video=encode(['-f','lavfi','-i','color=c=blue:s=320x180:d=1','-pix_fmt','yuv420p'],path.join(temp,'fixture.mp4'));
 const audio=encode(['-f','lavfi','-i','sine=frequency=440:duration=1','-c:a','libmp3lame'],path.join(temp,'fixture.mp3'));
 const image=await req('sharp')({create:{width:1024,height:1024,channels:3,background:'green'}}).png().toBuffer();
 const route=(host,method,p,json)=>({host,method,path:p,json});
 const fixture={captureNativeRequests:true,logPath:path.join(output,'provider-requests.ndjson'),routes:[
 route('canvas-fixture.invalid','POST','/v1/images/generations',{data:[{b64_json:image.toString('base64')}]}),
 route('canvas-fixture.invalid','POST','/v1/images/edits',{data:[{b64_json:image.toString('base64')}]}),
 route('canvas-fixture.invalid','POST','/v1/chat/completions',{id:'synthetic-text',choices:[{message:{role:'assistant',content:'Synthetic durable Canvas text'},finish_reason:'stop'}],usage:{prompt_tokens:1,completion_tokens:1}}),
 route('api.minimax.cn','POST','/v1/music_generation',{base_resp:{status_code:0},data:{status:2,audio:audio.toString('hex')},trace_id:'synthetic-music',extra_info:{music_duration:1000}}),
 ...Array.from({length:8},(_,i)=>[{...route('workspace.cn-beijing.maas.aliyuncs.com','POST','/api/v1/services/aigc/video-generation/video-synthesis',{output:{task_id:'canvas-fixture-video-'+(i+1),task_status:'PENDING'}}),requestIndex:i+1},route('workspace.cn-beijing.maas.aliyuncs.com','GET','/api/v1/tasks/canvas-fixture-video-'+(i+1),{output:{task_id:'canvas-fixture-video-'+(i+1),task_status:i===2?'PENDING':'SUCCEEDED',...(i===2?{}:{video_url:'https://canvas-fixture.invalid/video.mp4'})}})]).flat(),
 route('workspace.cn-beijing.maas.aliyuncs.com','POST','/api/v1/tasks/canvas-fixture-video-3/cancel',{request_id:'synthetic-cancel'}),
 {host:'canvas-fixture.invalid',method:'GET',path:'/video.mp4',base64:video.toString('base64'),contentType:'video/mp4'}]};
 const fixturePath=path.join(temp,'transport.json');fs.writeFileSync(fixturePath,JSON.stringify(fixture));
 const media={image:image.toString('base64'),video:video.toString('base64'),audio:audio.toString('base64')};
 console.log(output);
 const failures=[];for(const phase of ['current','restart','migrate','second-migrate','folder-migrate','folder-restart']){
  let phaseProfile=profile,packagePath,packageFormat='zip';const templatePaths={};
  if(phase==='migrate'){phaseProfile=path.join(temp,'fresh-profile');fs.mkdirSync(phaseProfile);const source=path.join(output,'source-projects');packagePath=path.join(temp,'handoff.zip');fs.copyFileSync(path.join(source,'mixed.zip'),packagePath);for(const mode of ['true','false']){templatePaths[mode]=path.join(temp,'template-'+mode+'.zip');fs.copyFileSync(path.join(source,'template-'+mode+'.zip'),templatePaths[mode]);}const folder=fs.readdirSync(source,{withFileTypes:true}).find(item=>item.isDirectory());if(!folder)throw Error('Folder export absent');fs.cpSync(path.join(source,folder.name),path.join(temp,'folder-handoff'),{recursive:true});fs.renameSync(source,source+'-unavailable');fs.renameSync(profile,profile+'-unavailable');}

  if(phase==='second-migrate'){if(failures.includes('migrate')){failures.push(phase);continue;}phaseProfile=path.join(temp,'second-fresh-profile');fs.mkdirSync(phaseProfile);packagePath=path.join(temp,'second-handoff.zip');fs.copyFileSync(path.join(output,'second-export.zip'),packagePath);for(const mode of ['true','false']){templatePaths[mode]=path.join(temp,'second-template-'+mode+'.zip');fs.copyFileSync(path.join(output,'full12-template-'+mode+'.zip'),templatePaths[mode]);fs.renameSync(path.join(output,'full12-template-'+mode+'.zip'),path.join(output,'full12-template-'+mode+'-source-unavailable.zip'));}fs.renameSync(path.join(output,'second-export.zip'),path.join(output,'second-export-source-unavailable.zip'));fs.renameSync(path.join(temp,'fresh-profile'),path.join(temp,'fresh-profile-unavailable'));}
  if(phase==='folder-migrate'){phaseProfile=path.join(temp,'folder-profile');fs.mkdirSync(phaseProfile);packagePath=path.join(temp,'folder-handoff');packageFormat='folder';}
  if(phase==='folder-restart')phaseProfile=path.join(temp,'folder-profile');
  const dataFile=path.join(phaseProfile,'video-tool/data.json');
  if(!fs.existsSync(dataFile)){
   const initFile=path.join(temp,'init-'+phase+'.json');fs.writeFileSync(initFile,JSON.stringify({root,applicationRoot,profile:phaseProfile,output,phase:'init-'+phase,media}));const initEnv={...process.env,HOODMAGIC_PROVIDER_CHAIN_FIXTURE:fixturePath};delete initEnv.ELECTRON_RUN_AS_NODE;delete initEnv.ELECTRON_RENDERER_URL;
   const initialized=cp.spawnSync(req('electron'),[path.join(applicationRoot,'src/test-support/canvasSystemApplicationAudit.cjs'),initFile,'--user-data-dir='+phaseProfile,'--provider-chain-test'],{cwd:root,env:initEnv,windowsHide:true,timeout:60000,encoding:'utf8'});fs.writeFileSync(path.join(output,'init-'+phase+'-process.log'),(initialized.stdout||'')+(initialized.stderr||''));if(initialized.status!==0)throw Error('Profile init failed '+phase);
   const data=JSON.parse(fs.readFileSync(dataFile,'utf8')),originalPath=path.join(phaseProfile,'video-tool/generated-results/videos/legacy-original.mp4');fs.mkdirSync(path.dirname(originalPath),{recursive:true});fs.copyFileSync(path.join(temp,'fixture.mp4'),originalPath);data.tasks.push({id:'legacy-audit-task',provider:'volcengine',model:'doubao-seedance-2-5-260628',status:'succeeded',prompt:'Synthetic legacy source',localFilePath:originalPath,createdAt:'2026-10-09T00:00:00.000Z',updatedAt:'2026-10-09T00:00:00.000Z',completedAt:'2026-10-09T00:00:00.000Z'});fs.writeFileSync(dataFile,JSON.stringify(data));
  }
  const file=path.join(temp,phase+'.json');fs.writeFileSync(file,JSON.stringify({root,applicationRoot,profile:phaseProfile,output,phase,media,packagePath,packageFormat,templatePaths}));
  const env={...process.env,HOODMAGIC_PROVIDER_CHAIN_FIXTURE:fixturePath};delete env.ELECTRON_RUN_AS_NODE;delete env.ELECTRON_RENDERER_URL;
  const child=cp.spawn(req('electron'),[path.join(applicationRoot,'src/test-support/canvasSystemApplicationAudit.cjs'),file,'--user-data-dir='+phaseProfile,'--provider-chain-test'],{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  const fd=fs.openSync(path.join(output,phase+'-process.log'),'w');child.stdout.on('data',b=>{fs.writeSync(fd,b);process.stdout.write(b)});child.stderr.on('data',b=>fs.writeSync(fd,b));const exit=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve)});fs.closeSync(fd);if(exit!==0)failures.push(phase)
 }
 if(failures.length)throw Error('Failed phases '+failures.join(',')+' '+output);console.log('CANVAS_SYSTEM_APPLICATION_PASSED '+output)
})().catch(e=>{console.error(e);process.exitCode=1});
