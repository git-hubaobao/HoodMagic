import alibabaCloudLogo from '../../assets/providers/alibabacloud-color.svg'
import deepseekLogo from '../../assets/providers/deepseek-color.svg'
import geminiLogo from '../../assets/providers/gemini-color.svg'
import minimaxLogo from '../../assets/providers/minimax-color.svg'
import klingLogo from '../../assets/providers/kling-color.svg'
import volcengineLogo from '../../assets/providers/volcengine-color.svg'
import './official-provider-logo.css'

// Original brand artwork from @lobehub/icons-static-svg 1.95.1; kept local for offline settings.
const colorLogos: Readonly<Record<string, string>> = {
  volcengine: volcengineLogo,
  bailian: alibabaCloudLogo,
  minimax: minimaxLogo,
  deepseek: deepseekLogo,
  google: geminiLogo,
  kling: klingLogo,
}

/** The adjacent provider name supplies the accessible label. */
export function OfficialProviderLogo({ vendorGroupId }: Readonly<{ vendorGroupId: string }>) {
  if (vendorGroupId === 'openai') {
    return <span className="official-provider-logo official-provider-logo--openai" aria-hidden="true" />
  }
  const source = colorLogos[vendorGroupId]
  return source ? (
    <img className="official-provider-logo" src={source} width={18} height={18} alt="" aria-hidden="true" />
  ) : null
}
