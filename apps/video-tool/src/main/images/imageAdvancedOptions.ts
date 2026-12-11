import { imageAdvancedOptionKeys, sanitizeImageAdvancedOptions, type ImageAdvancedOptions } from '@hoodmagic/image-core'
export const compileImageAdvancedOptions = (value: unknown, adapterId: string, model: string, hasReferences: boolean): ImageAdvancedOptions => {
  const options = sanitizeImageAdvancedOptions(value)
  const allowed = imageAdvancedOptionKeys(adapterId, model, hasReferences)
  if (Object.keys(options).some(key => !allowed.includes(key as keyof ImageAdvancedOptions))) throw Object.assign(new Error('An advanced image option is not supported by this exact model and operation.'), { code: 'image_adapter_parameter_unsupported' })
  if (options.styleWeight !== undefined && options.styleType === undefined) throw new TypeError('A style weight requires a style.')
  return options
}
