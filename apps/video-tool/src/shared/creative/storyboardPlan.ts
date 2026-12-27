import type { CanvasPlanScope } from './canvasPlan'
export type StoryboardShotPlanRequest = Readonly<{
  operationId: string; boardId: string; sourceNodeId: string; bookId: string; attachSource?: true
  expectedGraphRevision: number; expectedBookRevision: number; modelConfigId: string
  shots: readonly Readonly<{ rowId: string; referenceNodeIds?: readonly string[] }>[]
}>
export type StoryboardShotPlanReceipt = Readonly<{
  operationId: string; boardId: string; workflowId: string; graphRevision: number
  nodeIds: readonly string[]; edgeIds: readonly string[]; duplicate: boolean; current: boolean
}>
export type StoryboardPlanChoices = Readonly<{
  boardId:string; workflowRevision:number
  sources:readonly {sourceNodeId:string;attachSource?:true;bookId:string;revision:number;title:string;rowIds:readonly string[]}[]
  references:readonly {nodeId:string;label:string;kind:'image'|'video'}[]
  models:readonly {id:string;label:string}[]
}>
export type StoryboardPlanRequest = CanvasPlanScope & {type:'storyboardPlan'} & (
  | {action:'list'}
  | {action:'delegate';command:StoryboardShotPlanRequest;language:'zh'|'en'}
  | {action:'create'|'undo';command:StoryboardShotPlanRequest}
)
