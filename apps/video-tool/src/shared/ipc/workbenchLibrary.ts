export const WORKBENCH_LIBRARY_IPC = Object.freeze({
  status: 'hoodmagic:workbench-library:status', list: 'hoodmagic:workbench-library:list', mutate: 'hoodmagic:workbench-library:mutate',
  usage:'hoodmagic:workbench-library:usage', changeOriginal:'hoodmagic:workbench-library:change-original',
  folderImpact: 'hoodmagic:workbench-library:folder-impact', preview: 'hoodmagic:workbench-library:preview', exportOriginal: 'hoodmagic:workbench-library:export',
  copy: 'hoodmagic:workbench-library:copy', createText: 'hoodmagic:workbench-library:create-text', importNative: 'hoodmagic:workbench-library:import-native',
  importFiles: 'hoodmagic:workbench-library:import-files', imports: 'hoodmagic:workbench-library:imports', cancel: 'hoodmagic:workbench-library:cancel',
  retry: 'hoodmagic:workbench-library:retry', upload: 'hoodmagic:workbench-library:upload', changed: 'hoodmagic:workbench-library:changed',
  prepareAsset: 'hoodmagic:workbench-library:prepare-asset',
  classifyAsset: 'hoodmagic:workbench-library:classify-asset',
})
export type WorkbenchLibraryReply<T> = Readonly<{ ok: true; value: T } | { ok: false; error: { code: string; message: string } }>
export class WorkbenchLibraryClientError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'WorkbenchLibraryClientError' }
}
