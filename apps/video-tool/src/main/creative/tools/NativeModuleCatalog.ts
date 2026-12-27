export const NATIVE_TOOL_MODULES=['canvas','storyboard','director','animation','assets','photocraft'] as const
export type NativeToolModule=typeof NATIVE_TOOL_MODULES[number]
/** This is discovery organization only. Main authorization is independent. */
export function nativeToolModule(name:string):NativeToolModule|undefined {
  for(const module of NATIVE_TOOL_MODULES)if(name.startsWith(`${module}_`))return module
  if(/^(?:library_|template_|project_canvas_|project_publish_canvas)/u.test(name))return 'assets'
  return undefined
}
