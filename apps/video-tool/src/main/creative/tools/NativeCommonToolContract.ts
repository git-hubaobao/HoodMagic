import { STORYBOARD_REFERENCE_ROLES } from '../../../shared/workbench/storyboardContracts'
import {validateNativeDomainSchema,type NativeDomainJsonSchema as Schema} from './CreativeDomainToolContract'
import {nativeObjectRefSchema} from '../../../shared/nativeTools/contracts'
const text:Schema={type:'string'},id:Schema={type:'string',minLength:1,maxLength:500},revision:Schema={type:'integer',minimum:0}
const obj=(properties:Record<string,Schema>,required:string[]=Object.keys(properties)):Schema=>({type:'object',properties,required,additionalProperties:false})
const array=(items:Schema):Schema=>({type:'array',items})
const choice=obj({id:{type:'string',pattern:'^[\\w-]{1,80}$'},label:{type:'string',minLength:1,maxLength:240}})
const question:Schema={type:'string',minLength:1,maxLength:8000,pattern:'\\S'}
const decisionRequest:Schema={...obj({question,choices:array(choice),answerType:{enum:['choice','text']},maxLength:{type:'integer',minimum:1,maximum:8000}},['question','choices']),oneOf:[
 obj({question,choices:{type:'array',minItems:2,maxItems:12,items:choice},answerType:{const:'choice'}},['question','choices']),
 obj({question,choices:{type:'array',maxItems:0,items:choice},answerType:{const:'text'},maxLength:{type:'integer',minimum:1,maximum:8000}},['question','choices','answerType'])
]}
const storyboardTarget=obj({bookId:id,rowId:id,columnId:id,cellId:id},['bookId','rowId','columnId','cellId'])
const adoptionTarget:Schema={oneOf:[obj({kind:{const:'canvas'},workspaceItemId:id,expectedGraphRevision:revision,x:{type:'number'},y:{type:'number'}},['kind','workspaceItemId','expectedGraphRevision']),obj({kind:{const:'chat'},workspaceItemId:id}),obj({kind:{const:'storyboard'},target:storyboardTarget,expectedValueRevision:revision,role:{enum:STORYBOARD_REFERENCE_ROLES},slotId:id},['kind','target','expectedValueRevision','role'])]}
export const nativeCommonToolInputSchemas:Readonly<Record<string,Schema>>={
 request_decision:decisionRequest,read_decision:obj({decisionId:id}),
 animation_import_asset:obj({animationId:id,expectedRevision:revision,entryId:id,placementId:id,expectedEntryRevision:revision,expectedPlacementRevision:revision}),
 animation_adopt:obj({animationId:id,renderId:id,target:adoptionTarget}),
 delivery_collect:obj({sourceOperationId:id}),
}
const decision=obj({decisionId:id,projectId:id,revision,state:{enum:['waiting_user','answered']},question:text,choices:array(choice),status:{enum:['pending','answered']},answerType:{enum:['choice','text']},maxLength:revision,contractVersion:{const:1},sessionId:id,workItemId:id,answer:text,contextRevision:revision,workspaceId:id,affectedWorkIds:array(id),reviewRequired:{type:'boolean'}},['decisionId','projectId','revision','state','question','choices','status','sessionId'])
const proof=obj({ref:nativeObjectRefSchema,state:{enum:['completed','accepted','outcome_unknown','cancelled','unavailable']},originals:array(obj({id,sha256:{type:'string',pattern:'^[a-f0-9]{64}$'},sizeBytes:revision})),reason:text,terminalFailure:{type:'boolean'}},['ref','state'])
export const nativeCommonToolResultSchemas:Readonly<Record<string,Schema>>={request_decision:decision,read_decision:decision,delivery_collect:obj({sourceOperationId:id,sourceTool:id,proofs:array(proof),terminalFailure:{type:'boolean'}},['sourceOperationId','sourceTool','proofs'])}
export function validateNativeCommonToolInput(name:string,value:unknown):void{const schema=nativeCommonToolInputSchemas[name];if(schema)validateNativeDomainSchema(schema,value,'$')}
