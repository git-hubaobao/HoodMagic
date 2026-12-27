export type ProjectTemplateSummary = Readonly<{
  id: string; title: string; createdAt: string; boards: number; documents: number; examples?: number; missing: readonly string[]
}>
export type ProjectTemplateRequest = { type: 'projectTemplate' } & (
  | {action:'list'}
  | {action:'save'; operationId:string; title:string; chooseExamples?:true}
  | {action:'import'; operationId:string}
  | {action:'instantiate'|'export'; operationId:string; id:string}
)
export type ProjectTemplateResult = Readonly<{
  templates: readonly ProjectTemplateSummary[]; cancelled?: boolean; launched?: boolean
}>
