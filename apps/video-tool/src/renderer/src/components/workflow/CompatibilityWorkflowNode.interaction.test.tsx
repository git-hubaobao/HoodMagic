import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { archiveUnsupportedWorkflowNode } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { WorkflowRepository } from '../../../../main/workflows/workflowRepository'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';
import {createElement as h,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ReactFlow,applyNodeChanges} from '@xyflow/react';
import {CompatibilityWorkflowNode} from '/src/renderer/src/components/workflow/CompatibilityWorkflowNode.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {CanvasArchiveNotice} from '/src/renderer/src/features/canvas/components/CanvasArchiveNotice.tsx';
import {copyCanvasSelection,createCanvasPasteIdentity,applyCanvasPasteSelection} from '/src/renderer/src/workflow/canvasClipboardModel.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const request=async(body)=>{const response=await fetch('/__owned-main',{method:'POST',headers:{'Content-Type':'application/json','x-hoodmagic-test-token':__ownedMainToken},body:JSON.stringify(body)});const data=await response.json();if(!data.ok)throw Error(data.error);return data.result};
const host=document.createElement('main');host.className='canvas-workbench';host.style.cssText='position:fixed;inset:0';document.body.append(host);
let live,replace,flow,located;
const nodeTypes={compatibility:CompatibilityWorkflowNode};
const initial=await request({kind:'load'});
function Graph(){
 const [workflow,setWorkflow]=useState(initial);live=workflow;replace=setWorkflow;
 const actions={language:'en',workflow,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,onRunNode:()=>{throw Error('Compatibility node executed')}};
 return h(WorkflowNodeActionsProvider,{value:actions},
  h('section',{className:'canvas-stage',style:{position:'absolute',inset:0}},
   h('div',{style:{position:'absolute',left:20,top:12,zIndex:20}},h(CanvasArchiveNotice,{workflow,language:'en',onLocate:id=>{located=id}})),
   h(ReactFlow,{nodeTypes,nodes:workflow.nodes,edges:workflow.edges,onInit:api=>flow=api,panOnDrag:false,onNodesChange:changes=>setWorkflow(previous=>({...previous,nodes:applyNodeChanges(changes,previous.nodes)})),defaultViewport:{x:0,y:0,zoom:1}})));
}
createRoot(host).render(h(Graph));
const point=el=>{const b=el.getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]};
const pointer=async(type,p)=>{await auditBridge().input({type,x:p[0],y:p[1],button:'left'});await paint()};
runRendererAudit(async()=>{
 await wait(()=>flow&&host.querySelector('img')?.naturalWidth>0,'archived original preview');
 check(!host.querySelector('.react-flow__edge'),'Disconnected record must never be a React Flow edge');
 const card=host.querySelector('.workflow-node-compatibility');
 check(card.textContent.includes('Original content is preserved'),'Visible preserved-content explanation');
 check(!Array.from(card.querySelectorAll('button')).some(button=>/generate|run/i.test(button.textContent)),'No executable control');
 const summary=host.querySelector('summary');summary.click();await paint();
 const locate=Array.from(host.querySelectorAll('button')).find(button=>button.textContent==='Locate related node');check(locate,'Disconnected record is locatable');locate.click();check(located==='future-node','Locate exact existing endpoint');
 const preview=card.querySelector('.unified-node-preview'),from=point(preview),to=[from[0]+110,from[1]+70];
 await pointer('mouseMove',from);await pointer('mouseDown',from);for(let i=1;i<=8;i++)await pointer('mouseMove',[from[0]+110*i/8,from[1]+70*i/8]);await pointer('mouseUp',to);
 check(live.nodes[0].position.x>100,'Real mouse dragging changes archived node geometry');
 const moved=live.nodes[0].position;
 // Persist only domain nodes, never React Flow measurement or selection state.
 const draft={...live,nodes:live.nodes.map(({selected,measured,dragging,width,height,...node})=>node)};
 const saved=await request({kind:'save',workflow:draft});replace(saved);await paint();
 for(let i=0;i<3;i++){const reopened=await request({kind:'load'});check(JSON.stringify(reopened.nodes[0].position)===JSON.stringify(moved),'Restart retains geometry');replace(reopened);await paint()}
 const domain={...live,nodes:live.nodes.map(({selected,measured,dragging,width,height,...node})=>node)};
 const clipboard=copyCanvasSelection(domain,new Set(['future-node']));
 const copied=applyCanvasPasteSelection(domain,{type:'paste-selection',clipboard,identity:createCanvasPasteIdentity(clipboard),offset:{x:390,y:0}});
 const pasted=copied.workflow.nodes.find(node=>node.id!=='future-node');
 check(pasted.data.archive.payload.data.literal==='future-node is literal','Unknown strings never remapped');
 check(pasted.data.archive.identityMap.nodes['future-node']===pasted.id,'Typed provenance remaps');
 const copiedSaved=await request({kind:'save',workflow:copied.workflow});replace(copiedSaved);await paint();
 check(copiedSaved.archivedEdges.length===2&&new Set(copiedSaved.archivedEdges.map(edge=>edge.id)).size===2,'Copy preserves independent disconnected records');
 await auditBridge().capture('archive-disconnected-details');
 host.querySelector('details').open=false;await paint();
 const records=[];
 for(const theme of ['dark','light'])for(const zoom of [1.25,1.5]){document.documentElement.dataset.theme=theme;await auditBridge().viewport({width:1180,height:820,zoom});await flow.setViewport({x:0,y:0,zoom:0.8});await paint();check(host.querySelector('img').naturalWidth>0,'Preview survives theme/zoom');check(getComputedStyle(host.querySelector('.workflow-node-title')).backgroundColor==='rgba(0, 0, 0, 0)','Archived title is transparent');await auditBridge().capture('archive-'+theme+'-'+Math.round(zoom*100));records.push({theme,zoom})}
 return {savedNodes:copiedSaved.nodes.length,archivedEdges:copiedSaved.archivedEdges.length,records};
});
`

describe('archival node in the actual Electron renderer', () => {
  it('previews, drags, copies and reopens compatibility content without executing or connecting missing endpoints', async () => {
    const parent = resolve('tmp/archive-node-audits'); await mkdir(parent, { recursive: true })
    const root = await mkdtemp(join(parent, 'profile-'))
    try {
      const image = join(root, 'original.png')
      const bytes = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><rect width="240" height="160" fill="#597b91"/><circle cx="120" cy="70" r="32" fill="#e8ceb0"/><path d="M55 150L120 98L185 150" fill="#e6eced"/></svg>')).png().toBuffer()
      await writeFile(image, bytes)
      const sha256 = createHash('sha256').update(bytes).digest('hex'), contentId = `${sha256}.png`
      const repository = new WorkflowRepository({ dataDirectory: root })
      const initial = await repository.getPrimaryWorkflow('archive-ui')
      const node = archiveUnsupportedWorkflowNode({ id: 'future-node', type: 'future_painter', position: { x: 100, y: 160 }, data: { label: 'Future painter', literal: 'future-node is literal', parameters: { pressure: 0.7 } } }, initial.id)!
      node.data.archive.files = [{ contentId, sha256, mimeType: 'image/png', sizeBytes: bytes.length, name: 'Archived original' }]
      await repository.saveWorkflow({ expectedRevision: initial.revision, workflow: { ...initial, nodes: [node], edges: [], archivedEdges: [{ id: 'missing-edge', sourceNodeId: 'absent-upstream', sourceHandle: 'image', targetNodeId: node.id, targetHandle: 'referenceImages', order: 0 }] } })
      const { result } = await runElectronRendererAudit<{ savedNodes: number; archivedEdges: number; records: unknown[] }>({
        label: 'canvas-archive-node', module, graphics: 'warp', evidenceDirectory: 'ui-optimization', width: 1180, height: 820,
        mediaFixtures: { [`hoodmagic-image://workbench/${contentId}`]: { filePath: image, mimeType: 'image/png' } },
        mainBridge: async value => {
          const request = value as { kind: string; workflow?: typeof initial }
          if (request.kind === 'load') return new WorkflowRepository({ dataDirectory: root }).getWorkflow(initial.id)
          if (request.kind === 'save' && request.workflow?.id === initial.id) return repository.saveWorkflow({ workflow: request.workflow, expectedRevision: request.workflow.revision })
          throw new Error('Invalid owned archival fixture request')
        },
      })
      expect(result.savedNodes).toBe(2); expect(result.archivedEdges).toBe(2); expect(result.records).toHaveLength(4)
    } finally { await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }) }
  }, 90_000)
})
