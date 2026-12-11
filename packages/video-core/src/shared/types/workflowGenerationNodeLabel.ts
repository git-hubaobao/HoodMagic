/**
 * Generation labels are durable semantic metadata. Renderer-localized text is
 * a projection of `default`; durable custom titles remain exactly as entered.
 */
export type WorkflowGenerationNodeLabelMode = 'default' | 'custom'

export type WorkflowGenerationNodeLabelData = {
  label: string
  /**
   * Omitted only by legacy V1 workflows. Sanitization upgrades it to an
   * explicit semantic mode without changing the workflow major version.
   */
  labelMode?: WorkflowGenerationNodeLabelMode
}
