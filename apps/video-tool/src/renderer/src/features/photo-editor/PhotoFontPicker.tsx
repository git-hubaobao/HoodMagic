import { useEffect, useState } from 'react'
import { SelectMenu } from '../../components/SelectMenu'

const aliases: Record<string, string> = {
  'Microsoft YaHei': '微软雅黑',
  'Microsoft YaHei UI': '微软雅黑 UI',
  SimHei: '黑体',
  SimSun: '宋体',
  NSimSun: '新宋体',
  KaiTi: '楷体',
  FangSong: '仿宋',
  'Microsoft JhengHei': '微软正黑体',
  DengXian: '等线',
  'SimSun-ExtB': '宋体扩展 B',
}
type Props = {
  fonts: (input: Record<string, never>) => Promise<string[]>
  zh: boolean
  value: string
  onChange: (family: string) => void
}

export function PhotoFontPicker({ fonts, zh, value, onChange }: Props) {
  const [families, setFamilies] = useState<string[]>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let current = true
    setFamilies(undefined)
    void Promise.resolve()
      .then(() => fonts({}))
      .then((list) => {
        if (current) setFamilies(list)
      })
      .catch(() => {
        if (current) setFamilies([])
      })
    return () => {
      current = false
    }
  }, [fonts, attempt])
  const options = (families ?? []).map((family) => ({
    value: family,
    label: zh && Object.hasOwn(aliases, family) ? aliases[family] + ' · ' + family : family,
  }))
  const missing = !!value && !!families?.length && !families.includes(value)
  const t = (cn: string, en: string) => (zh ? cn : en)
  return (
    <div className="photo-font">
      <span>{t('字体', 'Font')}</span>
      <SelectMenu
        value={value}
        options={options}
        onChange={onChange}
        ariaLabel={t('字体', 'Font')}
        searchLabel={t('搜索字体', 'Search fonts')}
        disabled={!options.length}
        displayValue={
          !families ? t('正在读取字体…', 'Loading fonts…') : !value ? t('默认字体', 'Default font') : missing ? value : undefined
        }
      />
      {missing && (
        <small role="status">
          {t('本机缺少此字体。修改文字前请先换用已安装的字体。', 'Font unavailable. Choose an installed font before editing text.')}
        </small>
      )}
      {families && !families.length && (
        <small role="status">
          {t('无法读取本机字体。', 'No system fonts available.')}{' '}
          <button type="button" onClick={() => retry((n) => n + 1)}>
            {t('重试', 'Retry')}
          </button>
        </small>
      )}
    </div>
  )
}
