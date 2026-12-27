export type MaterialRequest = {type:'projectMaterial'} & (
  | {action:'list'; search?:string; cursor?:string}
  | {action:'copy'; token:string; operationId:string}
)
