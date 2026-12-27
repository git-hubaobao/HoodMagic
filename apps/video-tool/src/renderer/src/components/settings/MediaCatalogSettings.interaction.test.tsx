import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createServer } from 'vite'
import { describe, expect, it } from 'vitest'

type SettingsLoadAudit = Record<string, boolean>
const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const browserAuditModule = `
import "/src/renderer/src/management.css";
import "/src/renderer/src/app-design-system.css";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { MediaCatalogSettings } from "/src/renderer/src/components/settings/MediaCatalogSettings.tsx";
import { getMediaCatalogCopy } from "/src/renderer/src/components/settings/mediaCatalogSettingsCopy.ts";
import { providerSettingsErrorMessage } from "/src/renderer/src/components/settings/providerSettingsErrors.ts";
const waitFor = async (predicate, description) => { for (let attempt = 0; attempt < 200; attempt++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 5)); } throw new Error("Timed out: " + description + " modal=" + document.querySelector("[role=dialog]")?.textContent + " sidebar=" + JSON.stringify({selection:document.querySelector(".settings-provider-detail h3")?.textContent,busy:document.querySelector(".media-catalog-settings")?.getAttribute("aria-busy"),groups:[...document.querySelectorAll(".settings-provider-group")].map(group=>({expanded:group.querySelector(".settings-provider-group-toggle")?.getAttribute("aria-expanded"),instances:[...group.querySelectorAll(".settings-provider-instance")].map(item=>({name:item.textContent,selected:item.getAttribute("aria-pressed")}))})),toggleEvidence:window.__settingsToggleEvidence})); };
const fill = (input, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value); flushSync(() => input.dispatchEvent(new Event("input", { bubbles: true }))); };
const click = (button) => { if (!button) throw new Error('Missing button'); flushSync(() => button.click()); };
window.__runMediaCatalogSettingsLoadAudit = async () => {
  const host = document.createElement('div'); host.className='settings-modal'; document.body.append(host); const root = createRoot(host);
  const requests = { save: [], preview: [], add: [], manual: [], cancel: [], sync: [] }; let providers = []; let models = []; let rejectManual = false; let releaseAdd; let rejectRemoval = false; let inspectionState='allowed'; let rejectInspection=false; let releaseInspection; let holdInspection=false; let removalCalls=0; let removalToken; let releaseRemoval; let holdRemoval=false; let rejectSave = false; let rejectSaveReason = 'provider_configuration_conflict'; const editorValues = new Map();
  const definition = { id: 'openai-compatible', displayNameKey: 'provider.openaiCompatible.label', vendorGroupId: 'openai', vendorGroupLabelKey: 'provider.openaiCompatible.label', classification: 'custom', officialUrlPreset: 'https://api.openai.com/v1', mediaKinds: ['text','image'], setupFields: [{key:'baseUrl',labelKey:'endpoint.baseUrl',control:'text',required:true},{key:'apiKey',labelKey:'credential.apiKey',control:'secret_text',required:true}], connectionScopes:[{id:'scope',labelKey:'scope',mediaKinds:['text','image']}], manualTemplates:[{id:'openai-compatible-text-v1',version:1,mediaKind:'text',labelKey:'template',upstreamModelIds:['reviewed-text']},{id:'preset:reviewed-image',version:1,mediaKind:'image',labelKey:'model.openaiCompatible.gptImage2',upstreamModelIds:['gpt-image-2']}] };
  const api = {
    listProviderInstallationDefinitions: async () => ({registryFingerprint:'revision',definitions:[definition,{...definition,id:'minimax',displayNameKey:'provider.minimax.label',vendorGroupId:'minimax'},{...definition,id:'volcengine',displayNameKey:'provider.volcengine.label',vendorGroupId:'volcengine'}],setupTemplates:[{id:'openai-compatible',officialUrlPreset:'https://api.openai.com/v1'},{id:'minimax',officialUrlPreset:'https://api.minimax.cn'},{id:'volcengine',officialUrlPreset:'https://ark.cn-beijing.volces.com/api/v3'}],protocolOptions:[{id:'openai-compatible'},{id:'minimax'},{id:'volcengine'}]}),
    listProviderInstallations: async () => { await new Promise(resolve=>setTimeout(resolve,30)); return providers; },
    listManagedProviderModels: async () => models,
    getProviderInstallationEditorData: async ({providerInstallationId}) => { const provider=providers.find(item=>item.id===providerInstallationId); return {id:provider.id, displayName:provider.displayName, editableValues:editorValues.get(provider.id) ?? {}, fieldStatuses:provider.fieldStatuses}; },
    inspectProviderInstallationRemoval: async ({providerInstallationId}) => { if(rejectInspection) throw new Error('storage unavailable raw private detail'); const inspectedState=inspectionState; if(holdInspection) await new Promise(resolve=>{releaseInspection=resolve}); return {providerInstallationId,state:inspectedState,historicalUnknownCount:inspectedState==='historical_unknown'?1:0,activeTaskCount:inspectedState==='active_execution'?2:0,confirmationToken:'confirmation-'+providerInstallationId}; },
    removeProviderInstallation: async ({providerInstallationId,confirmationToken}) => { removalCalls++; removalToken=confirmationToken; if(holdRemoval) await new Promise(resolve=>{releaseRemoval=resolve}); if(rejectRemoval) throw new Error('provider_configuration_in_flight'); providers=providers.filter(item=>item.id!==providerInstallationId); models=models.filter(item=>item.providerInstallationId!==providerInstallationId); },
    upsertProviderInstallation: async request => { requests.save.push(request); if (request.addService) { const provider=providers.find(p=>p.id===request.providerInstallationId); provider.mediaKinds=[...provider.mediaKinds,request.addService]; return {...provider}; } if(rejectSave) throw new Error(rejectSaveReason); const provider = {id:request.providerInstallationId ?? (providers.length ? 'instance-'+providers.length : 'instance'),providerDefinitionId:request.providerDefinitionId,connectionKind:request.connectionKind,vendorGroupId:'openai',displayName:request.displayName ?? 'OpenAI 1',enabled:true,mediaKinds:['text','image'],modelCount:models.length,configurationRevision:String(requests.save.length),fieldStatuses:[{key:'baseUrl',configured:true},{key:'apiKey',configured:true}],configurationStatus:{state:'ready'}}; providers=providers.some(item=>item.id===provider.id) ? providers.map(item=>item.id===provider.id ? provider : item) : [...providers,provider]; editorValues.set(provider.id, {...editorValues.get(provider.id), ...(request.url ? {baseUrl:request.url} : {})}); return provider; },
    setProviderInstallationEnabled: async request => { providers=providers.map(provider=>provider.id===request.providerInstallationId ? {...provider,enabled:request.enabled} : provider); },
    syncProviderModels: async request => { requests.sync.push(request); throw new Error('Old sync must not be called'); },
    previewProviderModels: async request => { requests.preview.push(request); return {providerInstallationId:'instance',previewToken:'preview-'+requests.preview.length,state:'succeeded',items:[{id:'image',upstreamModel:'gpt-image-2',displayName:'Image Model',protocolLabel:'OpenAI Images',mediaKind:'image',supportState:'supported',catalogSource:'remote',alreadyAdded:models.some(m=>m.id==='image')},{id:'unknown',upstreamModel:'custom-text',displayName:'Custom Text',protocolLabel:'Chat Completions',mediaKind:'unclassified',supportState:'unclassified',catalogSource:'remote',allowedTemplates:['openai-compatible-text-v1'],alreadyAdded:false},{id:'embedding',displayName:'Embedding',upstreamModel:'embedding',mediaKind:'unclassified',supportState:'unsupported',catalogSource:'remote',alreadyAdded:false}],reasonCodes:[],completedAt:'2026-09-09'}; },
    cancelProviderModelPreview: async request => { requests.cancel.push(request); },
    addSelectedProviderModels: async request => { requests.add.push(request); await new Promise(resolve => {releaseAdd=resolve}); models=request.selectedModelIds.map(id=>({id,providerInstallationId:'instance',mediaKind:'image',displayName:'Image Model',upstreamModel:'gpt-image-2',enabled:true,runtimeReadiness:'ready',availability:'available',catalogSource:'remote',supportState:'supported',lifecycle:'managed',isDefault:false})); return {addedCount:models.length,models}; },
    addManagedProviderModel: async request => { requests.manual.push(request); if(rejectManual) throw new Error('manual_model_not_supported'); return {id:'manual'}; },
    setDefaultManagedProviderModel: async request => {models=models.map(model=>({...model,isDefault:model.id===request.modelConfigId}));},
  };
  const toasts=[],errors=[];
  const mount = (section, language='zh') => flushSync(()=>root.render(createElement(MediaCatalogSettings,{api,language,section,onError:message=>errors.push(message),onToast:message=>toasts.push(message)})));
  const button = (text, scope=host) => [...scope.querySelectorAll('button')].find(item=>item.textContent.trim()===text);
  const dialog = () => document.querySelector('[role="dialog"]');
  const audit = {};
  mount('providers'); await waitFor(()=>host.querySelector('.settings-provider-sidebar'),'initial load');
  audit.emptyShowsAdd = Boolean(button('添加供应商')) && host.querySelectorAll('.settings-provider-group').length===3 && providers.length===0;
  audit.initialRequiredNeutral=!host.querySelector('[aria-invalid=true]') && !host.textContent.includes('缺少字段');
  audit.newOfficialFormOmitsCredentialExplanation=!host.textContent.includes(getMediaCatalogCopy('zh').credentialHint);
  audit.inlineActionsDistinct=Boolean(host.querySelector('.settings-form-actions')) && !host.querySelector('.settings-provider-detail .settings-dialog-footer');
  const initialKey=host.querySelector('input[name=apiKey]');flushSync(()=>initialKey.dispatchEvent(new FocusEvent('focusout',{bubbles:true})));await waitFor(()=>initialKey.getAttribute('aria-invalid')==='true','required error after blur');
  audit.blurErrorAssociated=Boolean(document.getElementById(initialKey.getAttribute('aria-describedby'))?.textContent.includes('请填写'));
  audit.officialDirectForm=host.querySelector('input[name=baseUrl]').value==='https://ark.cn-beijing.volces.com/api/v3' && !dialog();
  click(button('添加供应商')); await waitFor(dialog,'new provider dialog');
  audit.newCustomFormOmitsRoutineExplanations=[getMediaCatalogCopy('zh').providerNameHint,getMediaCatalogCopy('zh').thirdPartyHint,getMediaCatalogCopy('zh').credentialHint].every(text=>!dialog().textContent.includes(text));
  const protocolButton=dialog().querySelector('button[aria-label=接口类型]');const protocolBefore=protocolButton.getBoundingClientRect();const nameBefore=dialog().querySelector('input');flushSync(()=>nameBefore.dispatchEvent(new FocusEvent('focusout',{bubbles:true})));const protocolAfter=protocolButton.getBoundingClientRect();audit.emptyNameBlurKeepsProtocolPosition=protocolAfter.y===protocolBefore.y && protocolAfter.height===protocolBefore.height;click(protocolButton);audit.emptyNameDirectProtocolClickOpens=Boolean(document.querySelector('[role=option]'));click(document.querySelector('[role=option]'));
  audit.dialogActionsDistinct=Boolean(dialog().querySelector('.settings-dialog-footer')) && !dialog().querySelector('.settings-form-actions');
  const fields=[...dialog().querySelectorAll('input')]; audit.fieldOrder=fields.length===3 && fields[1].name==='baseUrl' && fields[2].name==='apiKey';
  audit.defaultUrl=fields.find(field=>field.name==="baseUrl").value==='';
  audit.thirdPartyProtocolOnly=Boolean(dialog().querySelector('button[aria-label=接口类型]')) && !dialog().querySelector('button[aria-label=厂商分组]');
  fill(fields.find(field=>field.name==='baseUrl'),'https://custom.example.com/v1');
  fill(fields[0],'My custom service'); fill(fields.find(field=>field.name==='apiKey'),'test-draft-key');
  click(dialog().querySelector('button[aria-label="显示本次输入"]')); audit.showDraft=fields.find(field=>field.name==="apiKey").type==='text';
  dialog().querySelector('form').requestSubmit(); await waitFor(()=>requests.save.length===1 && !dialog(),'provider save');
  audit.saveNoImport=requests.sync.length===0 && requests.preview.length===0 && models.length===0;
  audit.newNameSaved=requests.save[0].displayName==='My custom service' && requests.save[0].connectionKind==='custom';
  await waitFor(()=>host.querySelector('input[name=baseUrl]').value==='https://custom.example.com/v1','saved URL restored'); audit.savedUrlAndMaskedKey=host.querySelector('input[name=apiKey]').value==='' && host.querySelector('input[name=apiKey]').placeholder==='••••••••';
  audit.savedKeyFeedbackRetained=host.textContent.includes(getMediaCatalogCopy('zh').savedKeyHint);
  fill(host.querySelector('input[name="apiKey"]'),'replacement-key'); await waitFor(()=>button('拉取模型').disabled,'dirty connection disables discovery'); audit.dirtyBlocksDiscovery=button('拉取模型').disabled; host.querySelector('form').requestSubmit(); await waitFor(()=>requests.save.length===2 && !host.querySelector('.media-catalog-settings').getAttribute('aria-busy').includes('true'),'replacement save');
  audit.replaceOnlyKey=requests.save[1].credentialUpdates.apiKey.action==='replace' && requests.save[1].credentialUpdates.apiKey.value==='replacement-key' && !('url' in requests.save[1]);
  click(button('添加供应商'));await waitFor(dialog,'second provider dialog');const secondFields=[...dialog().querySelectorAll('input')];fill(secondFields[0],'Second provider');fill(secondFields.find(field=>field.name==='apiKey'),'second-test-key');fill(secondFields.find(field=>field.name==='baseUrl'),'https://second.example.com/v1');dialog().querySelector('form').requestSubmit();await waitFor(()=>providers.length===2 && !dialog(),'second provider saved');
  audit.newSecondProviderSelected=host.querySelector('.settings-provider-detail h3')?.textContent==='Second provider';
  await waitFor(()=>host.querySelector('.settings-provider-detail form input')?.value==='Second provider' && host.querySelector('input[name=baseUrl]')?.value==='https://second.example.com/v1','second editor loaded');
  fill(host.querySelector('.settings-provider-detail form input'),'Second renamed');host.querySelector('.settings-provider-detail form').requestSubmit();await waitFor(()=>providers[1].displayName==='Second renamed' && host.querySelector('.media-catalog-settings').getAttribute('aria-busy')==='false','second rename');audit.renameKeepsSecondSelected=host.querySelector('.settings-provider-detail h3')?.textContent==='Second renamed';
  click(button('停用供应商'));await waitFor(()=>!providers[1].enabled && host.querySelector('.media-catalog-settings').getAttribute('aria-busy')==='false','second disabled');audit.toggleKeepsSecondSelected=host.querySelector('.settings-provider-detail h3')?.textContent==='Second renamed';click(button('启用供应商'));await waitFor(()=>providers[1].enabled && host.querySelector('.media-catalog-settings').getAttribute('aria-busy')==='false','second enabled');
  click(button('拉取模型')); await waitFor(()=>dialog()?.querySelector('.settings-preview-row'),'preview loaded');
  host.style.cssText='position:fixed;left:10%;top:100px;width:80%;height:300px;overflow:hidden;transform:translateZ(0)';
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  const visibleAtCenter = element => { const rect=element.getBoundingClientRect(); const hit=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);return Boolean(hit && element.contains(hit)); };
  audit.previewHeaderAndFooterEscapeSettingsClip=visibleAtCenter(dialog().querySelector('.settings-dialog-header')) && visibleAtCenter(dialog().querySelector('.settings-dialog-footer'));
  host.style.cssText='';
  audit.previewNoImport=models.length===0 && requests.add.length===0;
  audit.previewShowsSourceAndVerification=dialog().textContent.includes('远程目录') && dialog().textContent.includes('未验证账号权限');
  audit.previewNameOnly=dialog().querySelector('.settings-preview-row').textContent.trim()==='Image Model';
  click(dialog().querySelector('input[aria-label="选择模型: Image Model"]') ?? dialog().querySelector('.settings-preview-row input'));
  click(button('取消',dialog())); await waitFor(()=>!dialog(),'cancel');
  audit.cancelNoMutation=requests.add.length===0 && models.length===0 && requests.cancel.length>0;
  click(button('拉取模型')); await waitFor(()=>dialog()?.querySelector('.settings-preview-row'),'second preview');
  const boxes=[...dialog().querySelectorAll('.settings-preview-row > input')]; audit.noSelectionOnReopen=boxes.every(input=>!input.checked);
  audit.onlySelectableByDefault=boxes.length===2 && boxes.every(input=>!input.disabled);
  const unknownRow=dialog().querySelectorAll('.settings-preview-row')[1];
  audit.idOnlyHasExplicitTextChoice=unknownRow.textContent.includes('按文本模型添加');
  click(boxes[1]);audit.idOnlySelectedDirectly=boxes[1].checked;
  click(boxes[1]);audit.revokingConsentClearsSelection=!boxes[1].checked;
  click(dialog().querySelector('button[aria-label=模型协议]'));await waitFor(()=>document.querySelector('[role=option]'),'protocol choices');
  click([...document.querySelectorAll('[role=option]')].find(o=>o.textContent.trim()==='OpenAI Images'));
  await waitFor(()=>dialog().querySelectorAll('.settings-preview-row').length===1,'protocol filtered');
  audit.onlyImageProtocol=dialog().querySelector('.settings-preview-row').textContent.includes('Image Model');
  const search=dialog().querySelector('input[type="search"]');fill(search,'Image Model');click(button('选择当前筛选结果',dialog()));
  click(button('添加所选模型',dialog())); await waitFor(()=>requests.add.length===1,'selection submission');
  audit.busyBlocksSubmit=button('正在加载供应商配置',dialog())?.disabled ?? [...dialog().querySelectorAll('button')].filter(b=>b.classList.contains('primary-button')).every(b=>b.disabled);
  const submitButton=dialog().querySelector('.primary-button'); click(submitButton); audit.duplicateSubmitBlocked=requests.add.length===1;
  const cancelCountBeforeRefresh=requests.cancel.length; releaseAdd(); await waitFor(()=>models.length===1,'selection storage saved');audit.previewStableDuringRefresh=Boolean(dialog()) && requests.cancel.length===cancelCountBeforeRefresh; await waitFor(()=>!dialog(),'selection saved'); audit.onlySelectedAdded=requests.add[0].selectedModelIds.join(',')==='image' && models.length===1;
  click(button('添加模型')); await waitFor(dialog,'manual dialog');
  fill(dialog().querySelector('input[name="upstream-model"]'),'unlisted-id');
  const nameInput=[...dialog().querySelectorAll('input')].find(input=>!input.name);fill(nameInput,'My model');
  const manualTemplate=dialog().querySelector('button[aria-label="模型协议"]');
  audit.unknownHasExplicitManualTemplate=Boolean(manualTemplate);
  click(manualTemplate);await waitFor(()=>document.querySelector('[role=option]'),'basic text options');
  const basicTextOption=[...document.querySelectorAll('[role=option]')].find(item=>item.textContent.includes('按文本模型添加'));
  audit.manualBasicTemplateSelectable=Boolean(basicTextOption);click(basicTextOption);
  audit.manualTextStillUnverified=dialog().textContent.includes('文本兼容 · 未验证');
  rejectManual=true; dialog().querySelector('form').requestSubmit();await waitFor(()=>dialog()?.querySelector('[role="alert"]'),'manual rejected');
  audit.manualTextTemplateAndLiteralIdForwarded=requests.manual.at(-1).templateId==='openai-compatible-text-v1' && requests.manual.at(-1).upstreamModel==='unlisted-id';
  audit.manualFailureRetainsInput=dialog().querySelector('input[name="upstream-model"]').value==='unlisted-id';
  fill(dialog().querySelector('input[name="upstream-model"]'),'gpt-image-2');
  click(dialog().querySelector('button[aria-label=模型协议]'));await waitFor(()=>document.querySelector('[role=option]'),'manual template options');click([...document.querySelectorAll('[role=option]')].find(item=>item.textContent.includes('GPT Image 2')));
  rejectManual=false; dialog().querySelector('form').requestSubmit();await waitFor(()=>!dialog(),'manual success');
  audit.manualDisplayNameSaved=requests.manual.at(-1).displayName==='My model';
  audit.manualImageTemplateForwarded=requests.manual.at(-1).templateId==='preset:reviewed-image';
  mount('models');await waitFor(()=>host.querySelector('.settings-default-models'),'global models');
  audit.noUnusableArkDraftEntry=!host.textContent.includes('Ark 资产本地草稿')&&!host.textContent.includes('Ark local asset drafts');
  audit.auxiliaryResourceEntriesRemoved=['第三方账号资源与草稿成片','Kling 主体 / 元素资源','OpenAI 远端会话（显式上下文）','Google 搜索图片：临时预览'].every(label=>!host.textContent.includes(label));
  audit.modelManagementStartsWithDefaults=host.querySelector('.settings-model-management-body')?.firstElementChild?.classList.contains('settings-default-models');
  audit.fiveDefaults=host.querySelectorAll('.settings-default-grid .field').length===5;
  const modelSections=[...host.querySelectorAll('.settings-model-management-body > .model-management-section')].map(section=>section.getBoundingClientRect());
  audit.modelSectionsAlign=modelSections.length===2&&modelSections.every(rect=>Math.abs(rect.left-modelSections[0].left)<=1&&Math.abs(rect.right-modelSections[0].right)<=1);
  audit.addedVisible=host.textContent.includes('Image Model');
  audit.batchHiddenInitially=!host.querySelector('.media-model-batch-toolbar');
  const moreFilter=host.querySelector('.media-model-filter-toolbar > button');audit.moreFiltersInitiallyClosed=moreFilter.getAttribute('aria-expanded')==='false' && !host.querySelector('.media-model-filter-advanced');click(moreFilter);audit.moreFiltersOpen=host.querySelectorAll('.media-model-filter-advanced button').length===2;click(moreFilter);audit.hiddenFilterSummaryPreserved=!host.querySelector('.media-model-filter-advanced') && Boolean(host.querySelector('.media-model-filter-summary'));
  const idDetails=host.querySelector('.media-model-id-details');click(idDetails.querySelector('summary'));audit.modelIdDetailsAccessible=idDetails.open && idDetails.textContent.includes('gpt-image-2');click(idDetails.querySelector('summary'));
  const rowCheckbox=host.querySelector('.media-model-row input[type=checkbox]');click(rowCheckbox);audit.batchAppearsOnSelection=Boolean(host.querySelector('.media-model-batch-toolbar'));click(rowCheckbox);audit.batchHidesAfterClearing=!host.querySelector('.media-model-batch-toolbar');
  const modelSearchInput=host.querySelector('.media-model-filter-search input');fill(modelSearchInput,'missing-model-search');audit.noMatchingModelsDistinct=host.textContent.includes('没有符合筛选条件的模型');fill(modelSearchInput,'');

  mount('providers'); await waitFor(()=>host.querySelector('.settings-provider-sidebar'),'providers reopened');
  const openaiGroup=()=>[...host.querySelectorAll('.settings-provider-group')].find(group=>group.querySelector('strong')?.textContent==='OpenAI');
  click(openaiGroup().querySelector(':scope > button'));
  await waitFor(()=>host.querySelector('input[name=baseUrl]').value==='https://api.openai.com/v1','official direct');
  fill(host.querySelector('.settings-provider-detail form input'),'Official one');fill(host.querySelector('input[name=apiKey]'),'official-fixture-value');host.querySelector('form').requestSubmit();await waitFor(()=>providers.length===3 && !host.querySelector('input[name=apiKey]').value,'official saved');
  audit.officialExplicitIdentity=providers[2].connectionKind==='official' && requests.save.at(-1).url==='https://api.openai.com/v1';
  click(openaiGroup().querySelector('.settings-provider-group-add'));await waitFor(()=>host.querySelector('input[name=baseUrl]').value==='https://api.openai.com/v1','second official draft');fill(host.querySelector('.settings-provider-detail form input'),'Official two');fill(host.querySelector('input[name=apiKey]'),'official-second-fixture');host.querySelector('form').requestSubmit();await waitFor(()=>providers.length===4 && host.querySelector('.settings-provider-detail h3')?.textContent==='Official two' && host.querySelector('.media-catalog-settings').getAttribute('aria-busy')==='false' && host.querySelector('.settings-provider-instance[aria-pressed=true]')?.textContent.includes('Official two'),'second official saved and refreshed');
  // Save acknowledgement precedes passive selection effects. Observe committed renderer frames before the next user action instead of clicking through the save transition in one JavaScript turn.
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  audit.officialMultiInstance=providers[2].id!==providers[3].id && providers[2].displayName==='Official one' && host.querySelectorAll('.settings-provider-instance').length===2;
  const group=host.querySelector('.settings-provider-instance').closest('.settings-provider-group');
  const groupToggle=group.querySelector('.settings-provider-group-toggle');window.__settingsToggleEvidence={initialExpanded:groupToggle.getAttribute('aria-expanded'),busyBeforeCollapse:host.querySelector('.media-catalog-settings').getAttribute('aria-busy')};click(groupToggle);window.__settingsToggleEvidence.collapsedExpanded=groupToggle.getAttribute('aria-expanded');
  audit.instancesCollapse=groupToggle.getAttribute('aria-expanded')==='false' && !group.querySelector('.settings-provider-instance');
  const sidebarSearch=host.querySelector('.settings-provider-sidebar input[type=search]');fill(sidebarSearch,'Official one');
  audit.instanceSearchKeepsParent=host.querySelectorAll('.settings-provider-group').length===1 && host.querySelectorAll('.settings-provider-instance').length===1 && host.querySelector('.settings-provider-instance').textContent.includes('Official one');
  fill(sidebarSearch,'');audit.searchRestoresCollapsedState=!group.querySelector('.settings-provider-instance');
  Object.assign(window.__settingsToggleEvidence,{groupConnected:group.isConnected,toggleConnected:groupToggle.isConnected,expandedBefore:groupToggle.getAttribute('aria-expanded'),searchValue:sidebarSearch.value,searchConnected:sidebarSearch.isConnected});click(groupToggle);window.__settingsToggleEvidence.expandedAfter=groupToggle.getAttribute('aria-expanded');await waitFor(()=>host.querySelector('.settings-provider-instance[aria-pressed=true]'),'selected official instance');audit.expandPreservesSelection=host.querySelector('.settings-provider-instance[aria-pressed=true]').textContent.includes('Official two');
  models.push({id:'search-only',providerInstallationId:providers[2].id,mediaKind:'text',displayName:'Needle Voice',upstreamModel:'needle-model-id',enabled:true,runtimeReadiness:'ready',availability:'available',catalogSource:'remote',supportState:'supported',lifecycle:'managed',isDefault:false});
  click(host.querySelector('.settings-panel-heading button'));await waitFor(()=>host.querySelector('.media-catalog-settings').getAttribute('aria-busy')==='false','search model refresh');
  fill(sidebarSearch,'needle-model-id');audit.addedModelSearchKeepsParent=host.querySelectorAll('.settings-provider-group').length===1 && host.querySelector('.settings-provider-instance').textContent.includes('Official one');fill(sidebarSearch,'');
  click([...host.querySelectorAll('.settings-provider-sidebar button')].find(item=>item.textContent.includes('Second renamed')));
  await waitFor(()=>host.querySelector('input[name=baseUrl]')?.value==='https://second.example.com/v1','second URL isolated');
  audit.providerSwitchRestoresUrl=true;
  const savedSecondName=host.querySelector('.settings-provider-detail h3').textContent;
  fill(host.querySelector('input[name=baseUrl]'),'https://unsaved.example.com/v1');rejectSave=true;host.querySelector('form').requestSubmit();
  await waitFor(()=>host.querySelector('form [role=alert]'),'save failure');audit.failedSaveKeepsDraft=host.querySelector('input[name=baseUrl]').value==='https://unsaved.example.com/v1';click(host.querySelector('.settings-panel-heading button'));await waitFor(()=>host.querySelector('.media-catalog-settings').getAttribute('aria-busy')==='false','refresh after save failure');audit.refreshClearsOperationError=!host.querySelector('[role=alert]');
  click([...host.querySelectorAll('.settings-provider-sidebar button')].find(item=>item.textContent.includes('My custom service')));await waitFor(()=>host.querySelector('input[name=baseUrl]').value==='https://custom.example.com/v1','other provider isolated');
  click([...host.querySelectorAll('.settings-provider-sidebar button')].find(item=>item.textContent.includes(savedSecondName)));await waitFor(()=>host.querySelector('input[name=baseUrl]').value==='https://unsaved.example.com/v1','failed draft restored');audit.failedDraftSurvivesSwitch=true;
  rejectSave=false;click(button('取消更改'));await waitFor(()=>host.querySelector('input[name=baseUrl]').value==='https://second.example.com/v1','cancel restores saved URL');audit.cancelRestoresBaseline=true;

  click(host.querySelector('.settings-provider-menu-trigger > button')); await waitFor(()=>document.querySelector('[role=menuitem]'),'remove menu');
  flushSync(()=>document.querySelector('[role=menuitem]').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));audit.menuEscapeRestoresFocus=!document.querySelector('[role=menuitem]') && document.activeElement===host.querySelector('.settings-provider-menu-trigger > button');click(host.querySelector('.settings-provider-menu-trigger > button'));
  inspectionState='historical_unknown';click(document.querySelector('[role=menuitem][data-danger=true]'));await waitFor(()=>dialog()?.textContent.includes('不会取消或重新发送'),'historical unknown warning');audit.historicalUnknownAllowsConfirmedRemoval=!button('移除供应商',dialog()).disabled && dialog().textContent.includes('保留历史记录');
  inspectionState='active_execution';click(button('重新检查',dialog()));await waitFor(()=>dialog()?.textContent.includes('2 个任务'),'active task inspection');audit.activeTasksBlock=button('移除供应商',dialog()).disabled;
  inspectionState='recoverable_remote';click(button('重新检查',dialog()));await waitFor(()=>dialog()?.textContent.includes('远端任务'),'remote recovery protection');audit.recoverableRemoteBlocks=button('移除供应商',dialog()).disabled;
  rejectInspection=true;click(button('重新检查',dialog()));await waitFor(()=>dialog()?.textContent.includes('无法确认任务状态'),'transport inspection failure');audit.thrownInspectionSafe=button('移除供应商',dialog()).disabled && !dialog().textContent.includes('private detail');rejectInspection=false;
  inspectionState='recovering';click(button('重新检查',dialog()));await waitFor(()=>dialog()?.textContent.includes('正在恢复'),'recovery inspection');audit.recoveryDistinct=button('移除供应商',dialog()).disabled && !dialog().textContent.includes('仍有任务运行');
  inspectionState='inspection_failed';click(button('重新检查',dialog()));await waitFor(()=>dialog()?.textContent.includes('无法确认任务状态'),'inspection failure');audit.failedInspectionDistinct=button('移除供应商',dialog()).disabled;
  holdInspection=true;click(button('重新检查',dialog()));await waitFor(()=>Boolean(releaseInspection),'pending inspection');click(button('取消',dialog()) ?? button('取消编辑',dialog()));await waitFor(()=>!dialog(),'close pending inspection');holdInspection=false;inspectionState='allowed';click(host.querySelector('.settings-provider-menu-trigger > button'));click(document.querySelector('[role=menuitem][data-danger=true]'));await waitFor(()=>dialog() && !button('移除供应商',dialog()).disabled,'new dialog inspection');releaseInspection();await new Promise(resolve=>setTimeout(resolve,20));await waitFor(dialog,'current removal dialog remains open');audit.staleInspectionIgnored=!dialog().textContent.includes('无法确认') && !button('移除供应商',dialog()).disabled;
  rejectRemoval=true;await waitFor(()=>dialog() && !button('移除供应商',dialog()).disabled,'remove confirmation checked');click(button('移除供应商',dialog()));
  await waitFor(()=>dialog()?.querySelector('[role=alert]'),'removal failure inside confirmation');audit.removalFailureRecoverable=dialog().textContent.includes('仍有任务运行') && providers.length===4;
  audit.removalErrorNotDuplicated=[...host.querySelectorAll('[role=alert]')].every(item=>dialog().contains(item));rejectRemoval=false;inspectionState='historical_unknown';click(button('重新检查',dialog()));await waitFor(()=>!button('移除供应商',dialog()).disabled,'removal rechecked');holdRemoval=true;const previousRemovalCalls=removalCalls;const removeButton=button('移除供应商',dialog());click(removeButton);click(removeButton);await waitFor(()=>Boolean(releaseRemoval),'remove awaiting Main');audit.duplicateRemovalPrevented=removalCalls===previousRemovalCalls+1 && removeButton.disabled;releaseRemoval();holdRemoval=false;audit.confirmationTokenForwarded=removalToken==='confirmation-instance-1'; await waitFor(()=>providers.length===3 && !dialog(),'remove confirmed');
  audit.removeCorrectProvider=!providers.some(item=>item.displayName==='Second renamed') && providers.some(item=>item.displayName==='My custom service');
  mount('models'); mount('providers');await waitFor(()=>host.querySelector('.settings-provider-sidebar'),'reopen after removal');
  audit.removedStaysAbsent=!host.querySelector('.settings-provider-sidebar').textContent.includes('Second renamed');
  providers.push({id:'minimax-fixture',providerDefinitionId:'minimax',connectionKind:'official',vendorGroupId:'minimax',displayName:'MiniMax fixture',enabled:true,mediaKinds:['text'],modelCount:1,configurationRevision:'1',fieldStatuses:[{key:'baseUrl',configured:true},{key:'apiKey',configured:true}],configurationStatus:{state:'ready'}});
  editorValues.set('minimax-fixture',{baseUrl:'https://api.minimax.cn'});
  models[0]={...models[0],isDefault:true};
  const unchangedModels=JSON.stringify(models);
  click(host.querySelector('button[aria-label="刷新目录"]') ?? host.querySelector('.settings-panel-heading button'));
  await waitFor(()=>host.querySelector('.media-catalog-settings').getAttribute('aria-busy')==='false','MiniMax fixture refreshed');
  click([...host.querySelectorAll('.settings-provider-group > button')].find(item=>item.textContent.includes('MiniMax')));
  await waitFor(()=>host.textContent.includes('MiniMax fixture'),'MiniMax group expanded');
  audit.servicesRequireSeparateConfigurations=!host.querySelector('.settings-provider-services') && Boolean(host.querySelector('.settings-provider-group-add'));
  audit.scopeUiKeepsExistingModelsAndDefault=JSON.stringify(models)===unchangedModels;
  if (!host.querySelector('.settings-provider-menu-trigger > button') || host.querySelector('.settings-provider-overview')) throw new Error('Parent must directly select its first configuration');
  click([...host.querySelectorAll('.settings-provider-instance')].find(item=>item.textContent.includes('MiniMax fixture')));
  await waitFor(()=>host.querySelector('.settings-provider-detail h3')?.textContent==='MiniMax fixture' && host.querySelector('.settings-provider-menu-trigger > button'),'MiniMax configuration explicitly selected');
  if (host.querySelectorAll('.settings-provider-sidebar button[aria-pressed=true]').length!==1) throw new Error('Parent and child selection must be exclusive');
  inspectionState='inspection_failed';holdInspection=true;releaseInspection=undefined;click(host.querySelector('.settings-provider-menu-trigger > button'));click(document.querySelector('[role=menuitem][data-danger=true]'));await waitFor(()=>Boolean(releaseInspection),'old provider inspection pending');click(button('取消',dialog()));holdInspection=false;inspectionState='allowed';click([...host.querySelectorAll('.settings-provider-sidebar button')].find(item=>item.textContent.includes('My custom service')));await waitFor(()=>host.querySelector('.settings-provider-detail h3')?.textContent==='My custom service','different provider selected');click(host.querySelector('.settings-provider-menu-trigger > button'));click(document.querySelector('[role=menuitem][data-danger=true]'));await waitFor(()=>dialog() && !button('移除供应商',dialog()).disabled,'different provider inspected');releaseInspection();await new Promise(resolve=>setTimeout(resolve,20));audit.switchedProviderIgnoresOldInspection=dialog().querySelector('h3').textContent.includes('My custom service') && !dialog().querySelector('[role=alert]');click(button('取消',dialog()));
  mount('providers','en');await waitFor(()=>host.querySelector('.settings-provider-menu-trigger > button'),'English provider editor');inspectionState='historical_unknown';await waitFor(()=>host.querySelector('.media-catalog-settings').getAttribute('aria-busy')==='false','English catalog refreshed');click(host.querySelector('.settings-provider-menu-trigger > button'));await waitFor(()=>document.querySelector('[role=menuitem]') && !document.querySelector('[role=menuitem]').disabled,'English remove action enabled');click(document.querySelector('[role=menuitem][data-danger=true]'));await waitFor(()=>dialog()?.textContent.includes('does not cancel or resend') && !button('Remove provider',dialog()).disabled,'English history warning');audit.englishUnknownCopy=dialog().textContent.includes('preserves history') && !button('Remove provider',dialog()).disabled;click(button('Cancel',dialog()));
  audit.failureOnlyFeedback=toasts.length===0&&errors.length>0&&!host.querySelector('.media-catalog-settings > output[aria-live=polite]');
  mount('models','en');await waitFor(()=>host.querySelector('.settings-default-models'),'English model management');
  audit.englishAuxiliaryEntriesRemoved=['Third-party account resources and draft finalization','Kling subjects / element resources','OpenAI remote conversations (explicit context)','Google Search image: transient preview'].every(label=>!host.textContent.includes(label));
  audit.englishDefaultModelsRetained=host.querySelectorAll('.settings-default-grid .field').length===5 && Boolean(host.querySelector('.media-model-filter-search input'));
  models=['force-a','force-b','force-c'].map((id,index)=>({id,providerInstallationId:'instance',mediaKind:'text',displayName:id,upstreamModel:index===0?'gpt-6.1-sol':id,enabled:true,runtimeReadiness:'ready',availability:'available',catalogSource:'remote',supportState:'supported',lifecycle:'managed',isDefault:index===0}));
  let forceDeleteCalls=0,releaseForceDelete,failForceDelete=true;
  api.removeManagedProviderModel=async ({modelConfigId})=>{forceDeleteCalls++;await new Promise(resolve=>{releaseForceDelete=resolve});if(failForceDelete)throw new Error('media_configuration_storage_failed');models=models.filter(model=>model.id!==modelConfigId);};
  api.removeManagedProviderModels=async ({modelConfigIds})=>{forceDeleteCalls++;models=models.filter(model=>!modelConfigIds.includes(model.id));};
  flushSync(()=>root.render(null));mount('models','en');await waitFor(()=>host.querySelectorAll('.media-model-row').length===3 && host.querySelector('.media-catalog-settings').getAttribute('aria-busy')==='false','force-delete fixtures');
  const errorCount=errors.length;
  const deleteA=host.querySelector('button[aria-label="Delete model: force-a"]');click(deleteA);await waitFor(()=>Boolean(releaseForceDelete),'force deletion submitted');click(deleteA);
  audit.modelDeleteDirectAndDeduplicated=forceDeleteCalls===1 && !dialog() && deleteA.disabled;
  audit.modelDeleteKeepsUnrelatedActionsEnabled=!host.querySelector('button[aria-label="Delete model: force-b"]').disabled && host.querySelector('.media-catalog-settings').getAttribute('aria-busy')==='false';
  releaseForceDelete();await waitFor(()=>errors.length===errorCount+1 && !deleteA.disabled,'force deletion failure');
  audit.modelDeleteFailureOnlyPublicNotice=!host.querySelector('.settings-operation-error') && !host.querySelector('.settings-provider-detail [role=alert]');
  failForceDelete=false;releaseForceDelete=undefined;click(deleteA);await waitFor(()=>Boolean(releaseForceDelete),'force delete retried after real storage failure');releaseForceDelete();await waitFor(()=>!host.querySelector('button[aria-label="Delete model: force-a"]') && toasts.includes('Model deleted'),'force deletion successful');
  audit.modelDeleteSuccessOnePublicNotice=toasts.filter(message=>message==='Model deleted').length===1 && !host.querySelector('.settings-operation-error');
  const boxesAfterDelete=[...host.querySelectorAll('.media-model-row input[type=checkbox]')];boxesAfterDelete.forEach(click);click(button('Delete selected'));await waitFor(()=>host.querySelectorAll('.media-model-row').length===0,'force batch deletion');
  audit.batchModelDeleteDirect=forceDeleteCalls===3 && !dialog() && models.length===0 && toasts.filter(message=>message==='Model deleted').length===2;
  const compactForms=[],requiredErrors=[],capacityErrors=[],preservedDrafts=[],unchangedCatalogs=[];
  for(const language of ['zh','en']){
    const copy=getMediaCatalogCopy(language);mount('providers',language);await waitFor(()=>host.querySelector('.settings-provider-sidebar') && host.querySelector('.media-catalog-settings').getAttribute('aria-busy')==='false','capacity form catalog '+language);
    click(button(copy.addProvider));await waitFor(dialog,'capacity new provider '+language);
    compactForms.push([copy.providerNameHint,copy.thirdPartyHint,copy.credentialHint].every(text=>!dialog().textContent.includes(text)) && Boolean(dialog().querySelector('button[aria-label="'+copy.interfaceType+'"]')));
    const form=dialog().querySelector('form'),fields=[...form.querySelectorAll('input')],countBeforeInvalid=requests.save.length;
    form.requestSubmit();await waitFor(()=>fields.every(input=>input.getAttribute('aria-invalid')==='true'),'new provider required errors '+language);
    requiredErrors.push(requests.save.length===countBeforeInvalid && fields.every(input=>Boolean(document.getElementById(input.getAttribute('aria-describedby'))?.textContent.trim())));
    const draft={name:'Capacity draft '+language,key:'local-capacity-draft-'+language,url:'https://capacity-'+language+'.example.invalid/v1'};
    fill(fields[0],draft.name);fill(fields.find(field=>field.name==='apiKey'),draft.key);fill(fields.find(field=>field.name==='baseUrl'),draft.url);
    const before=JSON.stringify({providers,models}),countBeforeSave=requests.save.length;
    await waitFor(()=>!form.querySelector('button[type=submit]').disabled,'capacity draft ready '+language);rejectSave=true;rejectSaveReason='provider_profile_capacity_exceeded';click(form.querySelector('button[type=submit]'));await waitFor(()=>requests.save.length===countBeforeSave+1 && dialog()?.querySelector('output[role=alert]'),'capacity error '+language);
    const message=providerSettingsErrorMessage(rejectSaveReason,copy);capacityErrors.push(dialog().querySelector('output[role=alert]').textContent===message && !message.includes(rejectSaveReason));
    preservedDrafts.push(fields[0].value===draft.name && fields.find(field=>field.name==="apiKey").value===draft.key && fields.find(field=>field.name==="baseUrl").value===draft.url && !fields.find(field=>field.name==="apiKey").disabled);
    unchangedCatalogs.push(JSON.stringify({providers,models})===before);rejectSave=false;rejectSaveReason='provider_configuration_conflict';click(button(copy.cancelEdit,dialog()));await waitFor(()=>!dialog(),'cancel capacity draft '+language);
  }
  audit.newFormsCompactInBothLanguages=compactForms.every(Boolean);
  audit.requiredFailuresRemainAssociatedInBothLanguages=requiredErrors.every(Boolean);
  audit.capacityErrorsLocalizedInBothLanguages=capacityErrors.every(Boolean);
  audit.capacityFailureRetainsAllDraftFieldsInBothLanguages=preservedDrafts.every(Boolean);
  audit.capacityFailurePreservesCatalogInBothLanguages=unchangedCatalogs.every(Boolean);
  root.unmount();host.remove();return audit;
};
`

const runBrowserAudit = async (): Promise<SettingsLoadAudit> => {
  const moduleId = 'virtual:hoodmagic-media-catalog-settings-load-audit.tsx'
  const resolvedModuleId = `\0${moduleId}`
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporaryDirectory = await mkdtemp(join(temporaryRoot, 'media-catalog-settings-load-audit-'))
  const server = await createServer({
    cacheDir: join(temporaryDirectory, 'vite-cache'),
    configFile: false,
    root: appRoot,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-media-catalog-settings-load-audit',
        enforce: 'pre',
        resolveId(id) {
          return id === moduleId ? resolvedModuleId : undefined
        },
        load(id) {
          return id === resolvedModuleId ? browserAuditModule : undefined
        },
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] !== '/__media-catalog-settings-load-audit') {
              next()
              return
            }
            const html = await devServer.transformIndexHtml(
              request.url ?? '/__media-catalog-settings-load-audit',
              `<!doctype html><html><body><script type="module" src="/@id/${moduleId}"></script></body></html>`,
            )
            response.statusCode = 200
            response.setHeader('Content-Type', 'text/html; charset=utf-8')
            response.end(html)
          })
        },
      },
    ],
    server: { host: '127.0.0.1', port: 0, strictPort: false },
  })
  const mainPath = join(temporaryDirectory, 'main.cjs')
  const userDataPath = join(temporaryDirectory, 'user-data')
  const mainSource = `
const { app, BrowserWindow } = require("electron");
app.commandLine.appendSwitch("disable-gpu");
app.setPath("userData", process.env.HOODMAGIC_SETTINGS_LOAD_AUDIT_USER_DATA);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false });
  const diagnostics = [];
  window.webContents.on("console-message", (details) => diagnostics.push(details.message));
  await window.loadURL(process.env.HOODMAGIC_SETTINGS_LOAD_AUDIT_URL);
  let ready = "undefined";
  for (let attempt = 0; attempt < 200; attempt += 1) {
    ready = await window.webContents.executeJavaScript(
      "typeof window.__runMediaCatalogSettingsLoadAudit",
      true,
    );
    if (ready === "function") break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (ready !== "function") {
    throw new Error("Settings load audit did not initialize: " + diagnostics.join(" | "));
  }
  const result = await window.webContents.executeJavaScript(
    "window.__runMediaCatalogSettingsLoadAudit().catch(error => ({auditError:error.stack}))",
    true,
  );
  process.stdout.write("HOODMAGIC_SETTINGS_LOAD_AUDIT:" + JSON.stringify(result) + "\\n");
  app.exit(0);
}).catch((error) => {
  process.stderr.write(String(error?.stack ?? error) + "\\n");
  app.exit(1);
});
`
  try {
    await writeFile(mainPath, mainSource, 'utf8')
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Settings load audit port unavailable.')
    const electronPath = createRequire(import.meta.url)('electron') as string
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(electronPath, [mainPath], {
        cwd: appRoot,
        env: {
          ...process.env,
          HOODMAGIC_SETTINGS_LOAD_AUDIT_URL: `http://127.0.0.1:${address.port}/__media-catalog-settings-load-audit`,
          HOODMAGIC_SETTINGS_LOAD_AUDIT_USER_DATA: userDataPath,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      const timeout = setTimeout(() => {
        child.kill()
        reject(new Error(`Settings load audit timed out: ${stderr}`))
      }, 30_000)
      child.stdout.on('data', (chunk) => {
        stdout += String(chunk)
      })
      child.stderr.on('data', (chunk) => {
        stderr += String(chunk)
      })
      child.once('error', reject)
      child.once('close', (code) => {
        clearTimeout(timeout)
        if (code === 0) resolve(stdout)
        else reject(new Error(`Settings load audit exited ${String(code)}: ${stderr}`))
      })
    })
    const marker = 'HOODMAGIC_SETTINGS_LOAD_AUDIT:'
    const line = output.split(/\r?\n/u).find((candidate) => candidate.startsWith(marker))
    if (!line) throw new Error(`Settings load audit result missing: ${output}`)
    return JSON.parse(line.slice(marker.length)) as SettingsLoadAudit
  } finally {
    await server.close()
    await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

describe('MediaCatalogSettings explicit configuration workflow', () => {
  it('saves without importing, previews and cancels safely, submits only selected models, and preserves manual drafts on failure', async () => {
    const audit = await runBrowserAudit()
    if (audit.auditError) throw new Error(String(audit.auditError))
    for (const [scenario, passed] of Object.entries(audit)) expect(passed, scenario).toBe(true)
    expect(Object.keys(audit).length).toBeGreaterThanOrEqual(48)
  }, 60_000)
})
