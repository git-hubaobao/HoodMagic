export const isWorkflowImageReferenceRole = (
  value: unknown,
): value is 'first_frame' | 'last_frame' | 'reference_image' =>
  value === 'first_frame' || value === 'last_frame' || value === 'reference_image'
