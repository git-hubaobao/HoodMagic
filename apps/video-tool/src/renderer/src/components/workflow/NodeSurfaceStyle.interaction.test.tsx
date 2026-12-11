import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
const module = `
import '/src/renderer/src/styles/renderer.css';import '@xyflow/react/dist/style.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';import {ReactFlowProvider} from '@xyflow/react';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {ImageAssetWorkflowNode,VideoAssetWorkflowNode,AudioAssetWorkflowNode} from '/src/renderer/src/components/workflow/AssetWorkflowNodes.tsx';
import {PromptWorkflowNode} from '/src/renderer/src/components/workflow/PromptWorkflowNode.tsx';
import {ImageResultWorkflowNode} from '/src/renderer/src/components/workflow/ImageResultWorkflowNode.tsx';
import {ImageGenerationWorkflowNode} from '/src/renderer/src/components/workflow/ImageGenerationWorkflowNode.tsx';
import {TextGenerationWorkflowNode} from '/src/renderer/src/components/workflow/TextGenerationWorkflowNode.tsx';
import {VideoGenerationWorkflowNode} from '/src/renderer/src/components/workflow/VideoGenerationWorkflowNode.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const base=createPrimaryWorkflow('surface-style'),asset={name:'Local material',assetId:'fixture',assetUrl:'',status:'Active',namespace:'local',placeholder:true};
const specs=[
['image',ImageAssetWorkflowNode,asset],['video',VideoAssetWorkflowNode,asset],['audio',AudioAssetWorkflowNode,asset],
['prompt',PromptWorkflowNode,{label:'Prompt',text:'Saved prompt content'}],
['result',ImageResultWorkflowNode,{name:'Archived image',binding:{mode:'pinned',sourceNodeId:'image-generation',runId:'run',artifactId:'artifact'}}],
['image-generation',ImageGenerationWorkflowNode,{label:'Image generator',prompt:'',providerProfileId:'',modelConfigId:'',size:'1024x1024',quality:'auto',outputFormat:'png',count:1}],
['text-generation',TextGenerationWorkflowNode,{label:'Text generator',prompt:'',providerId:'',model:'',temperature:0.7,maxTokens:1024}],
['video-generation',VideoGenerationWorkflowNode,base.nodes.find(n=>n.type==='video_generation').data]];
const workflow={...base,nodes:specs.map(([id,,data])=>({id,type:id,position:{x:0,y:0},data})),edges:[]};
const actions={language:'en',workflow,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,onRunNode:()=>{},getRunDisabledReason:()=>undefined};
const host=document.createElement('main');host.className='canvas-workbench';host.style.cssText='height:100vh;padding:28px;display:grid;grid-template-columns:repeat(auto-fit,minmax(360px,1fr));grid-template-rows:none;grid-auto-rows:max-content;align-content:start;gap:36px;overflow:auto';document.body.append(host);const root=createRoot(host);
const render=selected=>flushSync(()=>root.render(h(ReactFlowProvider,null,h(WorkflowNodeActionsProvider,{value:actions},specs.map(([id,Node,data])=>h('section',{key:id,className:'react-flow__node',style:{position:'relative',minHeight:'340px',paddingTop:'28px'},'data-sample':id},h(Node,{id,data,selected})))))));
const contentOf=node=>node.querySelector(':scope > :is(.workflow-generator-preview,.workflow-node-thumbnail,.workflow-result-preview,.workflow-prompt-input,.unified-node-preview)');
runRendererAudit(async()=>{let kinds=0;
await auditBridge().viewport({width:1024,height:768,zoom:1});for(const theme of ['dark','light']){host.scrollTop=0;document.documentElement.dataset.theme=theme;render(false);await paint();await auditBridge().input({type:'mouseMove',x:1,y:1});await new Promise(r=>setTimeout(r,220));
const samples=[...host.querySelectorAll('[data-sample]')];for(let i=0;i<samples.length;i++)for(let j=i+1;j<samples.length;j++){const a=samples[i].getBoundingClientRect(),b=samples[j].getBoundingClientRect();check(a.right<=b.left||b.right<=a.left||a.bottom<=b.top||b.bottom<=a.top,'Audit fixture samples overlap');}const nodes=[...host.querySelectorAll('.workflow-node')];check(nodes.length===8,'Actual node variants missing');kinds=nodes.length;
for(const node of nodes){check(getComputedStyle(node).backgroundColor==='rgba(0, 0, 0, 0)','Node shell background '+node.className);check(getComputedStyle(node).boxShadow==='none','Node shell casts shadow');const title=node.querySelector('.workflow-node-header');check(getComputedStyle(title).backgroundColor==='rgba(0, 0, 0, 0)'&&getComputedStyle(title).boxShadow==='none','Title forms a container');const content=contentOf(node);check(content,'Node content missing '+node.className);check(getComputedStyle(content).boxShadow==='none','Default content shadow '+node.className);}
await auditBridge().capture('node-surfaces-'+theme+'-default');
render(true);await paint();await new Promise(r=>setTimeout(r,220));for(const node of host.querySelectorAll('.workflow-node'))check(getComputedStyle(contentOf(node)).boxShadow!=='none','Selected content has no shadow '+node.className);await auditBridge().capture('node-surfaces-'+theme+'-selected');host.scrollTop=host.scrollHeight;await paint();await auditBridge().capture('node-surfaces-'+theme+'-selected-generators');host.scrollTop=0;
render(false);await paint();for(const sample of host.querySelectorAll('[data-sample]'))sample.classList.add('dragging');await new Promise(r=>setTimeout(r,220));for(const node of host.querySelectorAll('.workflow-node'))check(getComputedStyle(contentOf(node)).boxShadow!=='none','Drag shadow missing');for(const sample of host.querySelectorAll('[data-sample]'))sample.classList.remove('dragging');
}root.unmount();return {kinds,themes:2,transparentShell:true,contentOnlyShadow:true};});`
it('keeps actual material, generator, prompt and legacy nodes transparent with content-only interaction shadows',async()=>{
 const {result}=await runElectronRendererAudit({label:'node-surface-style',module,width:1520,height:1000,graphics:'warp',evidenceDirectory:'visual-unification'})
 expect(result).toEqual({kinds:8,themes:2,transparentShell:true,contentOnlyShadow:true})
},90000)
