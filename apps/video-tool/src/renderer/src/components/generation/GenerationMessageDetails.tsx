export function GenerationMessageDetails({language, rows}: Readonly<{language:'zh'|'en'; rows:readonly (readonly [string,string])[]}>) {
  return <details className="generation-message-details"><summary>{language === 'zh' ? '详细信息' : 'Details'}</summary><dl>{rows.filter(([,value])=>value).map(([label,value],index)=><div key={`${label}:${index}`}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></details>
}
