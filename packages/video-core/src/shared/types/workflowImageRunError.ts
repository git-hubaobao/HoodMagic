/**
 * Main-derived decoded image dimensions for a rejected output contract.
 * This deliberately carries no provider response, URL, file identity, or
 * content identity.
 */
export type WorkflowImageOutputSize = Readonly<{
  expectedWidth: number
  expectedHeight: number
  actualWidth: number
  actualHeight: number
}>

export type WorkflowImageRunError = Readonly<{
  code?: string
  message: string
  /** Present only for image_output_size_mismatch after Main validation. */
  outputSize?: WorkflowImageOutputSize
}>
