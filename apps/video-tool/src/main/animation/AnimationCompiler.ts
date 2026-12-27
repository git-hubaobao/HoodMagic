import { MAX_PROJECT_SOURCE, isSceneProject, unpackSceneProject } from '../../shared/animation/remotionProject'
import { bundleScene } from './remotion/SceneBundle'
import { sceneModules } from './remotion/SceneModules'
import { createRequire } from 'node:module'
import { Worker } from 'node:worker_threads'
import { createHash } from 'node:crypto'
import type { AnimationCompilation } from '../../shared/animation/contracts'
import { AnimationError, isRemotionSource } from '../../shared/animation/model'

const require = createRequire(import.meta.url)
/** The worker parses/transpiles text only. No source module or project plugin is loaded. */
const compilerWorker = String.raw`
const { parentPort, workerData } = require('node:worker_threads');
const ts = require(workerData.compiler);
const tsx = workerData.tsx;
const fileName = tsx ? 'animation.tsx' : 'animation.ts';
const source = ts.createSourceFile(fileName, workerData.source, ts.ScriptTarget.ES2022, true, tsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const diagnostics = [];
let hasRender = false;
const remotionNames = new Set(['AbsoluteFill','Sequence','Series','Loop','Freeze','Img','useCurrentFrame','useVideoConfig','interpolate','interpolateColors','Easing','spring','measureSpring','random','useCurrentScale','useRemotionEnvironment','staticFile','getInputProps','Solid','Html5Video','Video','OffthreadVideo','usePixelDensity','getRemotionEnvironment','useDelayRender','delayRender','continueRender','cancelRender']);
const components = [], exported = [];
let defaultName;
const replacements = [];
function replace(node,text) {
  const start=node.getStart(source), end=node.getEnd();
  replacements.push({start,end,text:text+'\n'.repeat((workerData.source.slice(start,end).match(/\n/g)||[]).length)});
}
// Resolve syntax against an in-memory allowlist. The compiler never resolves a project path.
function bindImport(node) {
  const from = node.moduleSpecifier.text, clause=node.importClause;
  if(!clause || !workerData.modules.includes(from) || node.attributes)
    return report(node,'Use a bundled import or a local project module.');
  const locals = [];
  const namespace = from === 'react' ? '__hoodBindings.React' : '__hoodBindings.modules['+JSON.stringify(from)+']';
  if(!clause.isTypeOnly){
    if(clause.name){
      if(from!=='react') return report(node,'Use a named Remotion import.');
      locals.push(clause.name.text+'='+namespace);
    }
    const named=clause.namedBindings;
    if(named && ts.isNamespaceImport(named)) locals.push(named.name.text+'='+namespace);
    else for(const spec of named?.elements ?? []){
      if(spec.isTypeOnly)continue;
      const key=(spec.propertyName??spec.name).text;
      if(from==='remotion' && !remotionNames.has(key)) return report(spec,'This Remotion export is not bundled: '+key);
      locals.push(spec.name.text+'='+namespace+'['+JSON.stringify(key)+']');
    }
  }
  replace(node, locals.length?'const '+locals.join(',')+';':'');
}
function sceneDeclaration(node){
  const isExport=node.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword);
  const names=[];
  if(ts.isFunctionDeclaration(node)&&node.name&&node.body)names.push(node.name.text);
  if(ts.isVariableStatement(node))for(const d of node.declarationList.declarations){
    if(ts.isIdentifier(d.name)&&d.initializer&&(ts.isArrowFunction(d.initializer)||ts.isFunctionExpression(d.initializer)||ts.isCallExpression(d.initializer)))names.push(d.name.text);
  }
  if(names.some(name=>components.includes(name)))report(node,'Duplicate scene component declaration.');
  components.push(...names);
  if(!isExport)return;
  if(node.modifiers.some(m=>m.kind===ts.SyntaxKind.DefaultKeyword)){
    if(!names.length)return report(node,'Name the default scene component.');
    defaultName=names[0];
  }
  exported.push(...names.filter(name=>/^[A-Z]/.test(name)));
  for(const m of node.modifiers)if(m.kind===ts.SyntaxKind.ExportKeyword||m.kind===ts.SyntaxKind.DefaultKeyword)replace(m,'');
}
const report = (node, message, code = 98001) => { const location = source.getLineAndCharacterOfPosition(node.getStart(source)); diagnostics.push({line:location.line+1,column:location.character+1,message,code}); };
const visit = node => {
 if(tsx && ts.isImportDeclaration(node) && node.parent===source) return bindImport(node);
 if(tsx && ts.isExportAssignment(node) && !node.isExportEquals && ts.isIdentifier(node.expression) && node.parent===source){
   defaultName=node.expression.text;replace(node,'');return;
 }
 if (ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node) || ts.isExportDeclaration(node) || ts.isExportAssignment(node)) report(node,'Imports and exports are disabled. Define the local render function and use managed assets.');
 if (tsx && node.parent===source) sceneDeclaration(node);
 else if (node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) report(node,'Exported declarations are disabled. Define function render(context: AnimationContext) without export.');
 if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(node.expression) && ['require','eval','Function'].includes(node.expression.text))) report(node,'Dynamic code loading is disabled.');
 if (ts.isFunctionDeclaration(node) && node.name?.text === (tsx ? 'Scene' : 'render') && node.parent===source && node.body) hasRender = true;
 ts.forEachChild(node,visit);
};
visit(source);
const entry=defaultName ?? (components.includes('Scene') ? 'Scene' : exported.length===1 ? exported[0] : undefined);
let program=workerData.source;
if(tsx){
  hasRender=!!entry && components.includes(entry);
  const parts=[];
  let offset=0;
  for(const edit of replacements){
    parts.push(program.slice(offset,edit.start),edit.text);
    offset=edit.end;
  }
  parts.push(program.slice(offset));
  program=parts.join('');
}
if (!hasRender) diagnostics.push({line:1,column:1,message:tsx?'Define function Scene({values, assets}) returning JSX.':'Define function render(context: AnimationContext).',code:98002});
const result = ts.transpileModule(program,{fileName,reportDiagnostics:true,compilerOptions:{...(tsx ? {jsx:ts.JsxEmit.React} : {}),target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None,strict:true,removeComments:false}});
for (const item of result.diagnostics ?? []) {
 if (item.category !== ts.DiagnosticCategory.Error) continue;
 const point = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : {line:0,character:0};
 diagnostics.push({line:point.line+1,column:point.character+1,message:ts.flattenDiagnosticMessageText(item.messageText,'\n'),code:item.code});
}
parentPort.postMessage({ok:diagnostics.length === 0,javascript:diagnostics.length ? '' : tsx ? 'const Scene = (()=>{\n'+result.outputText+'\nreturn '+entry+';\n})();' : result.outputText,diagnostics,compiler:'TypeScript '+ts.version});
`
export async function compileAnimation(source: string, signal?: AbortSignal): Promise<AnimationCompilation> {
  if (typeof source !== 'string' || source.length > (isSceneProject(source) ? MAX_PROJECT_SOURCE : 512000)) throw new AnimationError('animation_source_invalid', 'The animation source exceeds its supported size.')
  signal?.throwIfAborted()
  const sourceHash = createHash('sha256').update(source).digest('hex')
  const project = unpackSceneProject(source)
  if (project) return { ...await bundleScene(project, signal), sourceHash }
  const worker = new Worker(compilerWorker, { eval: true, workerData: { modules:sceneModules, compiler: require.resolve('typescript'), source, tsx:isRemotionSource(source) }, resourceLimits: { maxOldGenerationSizeMb: 96, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 } })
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
