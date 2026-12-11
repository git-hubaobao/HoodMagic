import { createRequire } from 'node:module'
import { Worker } from 'node:worker_threads'
import { createHash } from 'node:crypto'
import type { AnimationCompilation } from '../../shared/animation/contracts'
import { AnimationError } from '../../shared/animation/model'

const require = createRequire(import.meta.url)
/** The worker parses/transpiles text only. No source module or project plugin is loaded. */
const compilerWorker = String.raw`
const { parentPort, workerData } = require('node:worker_threads');
const ts = require(workerData.compiler);
const source = ts.createSourceFile('animation.ts', workerData.source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
const diagnostics = [];
let hasRender = false;
const report = (node, message, code = 98001) => { const location = source.getLineAndCharacterOfPosition(node.getStart(source)); diagnostics.push({line:location.line+1,column:location.character+1,message,code}); };
const visit = node => {
 if (ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node) || ts.isExportDeclaration(node) || ts.isExportAssignment(node)) report(node,'Imports and exports are disabled. Define the local render function and use managed assets.');
 if (node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) report(node,'Exported declarations are disabled. Define function render(context: AnimationContext) without export.');
 if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(node.expression) && ['require','eval','Function'].includes(node.expression.text))) report(node,'Dynamic code loading is disabled.');
 if (ts.isFunctionDeclaration(node) && node.name?.text === 'render') hasRender = true;
 ts.forEachChild(node,visit);
};
visit(source);
if (!hasRender) diagnostics.push({line:1,column:1,message:'Define function render(context: AnimationContext).',code:98002});
const result = ts.transpileModule(workerData.source,{fileName:'animation.ts',reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None,strict:true,removeComments:false}});
for (const item of result.diagnostics ?? []) {
 if (item.category !== ts.DiagnosticCategory.Error) continue;
 const point = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : {line:0,character:0};
 diagnostics.push({line:point.line+1,column:point.character+1,message:ts.flattenDiagnosticMessageText(item.messageText,'\n'),code:item.code});
}
parentPort.postMessage({ok:diagnostics.length === 0,javascript:diagnostics.length ? '' : result.outputText,diagnostics,compiler:'TypeScript '+ts.version});
`
export async function compileAnimation(source: string, signal?: AbortSignal): Promise<AnimationCompilation> {
  if (typeof source !== 'string' || source.length > 512000) throw new AnimationError('animation_source_invalid', 'The animation source exceeds its supported size.')
  signal?.throwIfAborted()
  const sourceHash = createHash('sha256').update(source).digest('hex')
  const worker = new Worker(compilerWorker, { eval: true, workerData: { compiler: require.resolve('typescript'), source }, resourceLimits: { maxOldGenerationSizeMb: 96, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 } })
  let timer: ReturnType<typeof setTimeout> | undefined
  let abort: (() => void) | undefined
  try {
    const result = await new Promise<Omit<AnimationCompilation, 'sourceHash'>>((resolve, reject) => {
      worker.once('message', resolve)
      worker.once('error', () => reject(new AnimationError('animation_compiler_failed', 'The isolated TypeScript compiler could not complete.')))
      worker.once('exit', (code) => { if (code !== 0) reject(new AnimationError('animation_compiler_failed', 'The isolated TypeScript compiler exited.')) })
      timer = setTimeout(() => { void worker.terminate(); reject(new AnimationError('animation_compiler_timeout', 'The animation compiler exceeded its time limit.')) }, 15000)
      abort = () => { void worker.terminate(); reject(new AnimationError('animation_cancelled', 'The animation compile was cancelled.')) }
      signal?.addEventListener('abort', abort, { once: true })
    })
    return { ...result, sourceHash }
  } finally { if (timer) clearTimeout(timer); if (abort) signal?.removeEventListener('abort', abort); await worker.terminate() }
}
