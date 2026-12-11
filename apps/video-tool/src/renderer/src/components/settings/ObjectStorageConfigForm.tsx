import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { ObjectStorageConfig, ObjectStorageVendor } from '@hoodmagic/video-core'
import type { JSX } from 'react'

import { getCopy } from '../../i18n'
import { SelectMenu } from '../SelectMenu'

type ObjectStorageConfigFormProps = Readonly<{
  config: ObjectStorageConfig
  disabled: boolean
  language: InterfaceLanguage
  unsupportedVendor: boolean
  vendorLabel: string
  onChange: (patch: Partial<ObjectStorageConfig>) => void
}>

export function ObjectStorageConfigForm({
  config,
  disabled,
  language,
  unsupportedVendor,
  vendorLabel,
  onChange,
}: ObjectStorageConfigFormProps): JSX.Element {
  const t = getCopy(language).storage

  return (
    <div className="settings-form-grid">
      <label className="toggle-card span-all">
        <input
          checked={config.enabled}
          disabled={disabled}
          onChange={(event) => onChange({ enabled: event.target.checked })}
          type="checkbox"
        />
        <span>{t.enabled}</span>
      </label>
      <div className="field">
        <span>{t.currentVendor}</span>
        {unsupportedVendor ? (
          <output aria-label={t.currentVendor}>{vendorLabel}</output>
        ) : (
          <SelectMenu
            disabled={disabled}
            onChange={(value) =>
              onChange({
                vendor: value as ObjectStorageVendor,
                accessKeyId: '',
                accessKeySecret: '',
                secretId: '',
                secretKey: '',
                securityToken: '',
                stsToken: '',
                stsRequestHeaders: '',
                bucket: '',
                publicDomain: '',
                region:
                  value === 'tencent-cos' ? 'ap-beijing' : value === 'volcengine-tos' ? 'cn-beijing' : 'oss-cn-beijing',
                endpoint:
                  value === 'volcengine-tos'
                    ? 'tos-cn-beijing.volces.com'
                    : value === 'aliyun-oss'
                      ? 'oss-cn-beijing.aliyuncs.com'
                      : '',
              })
            }
            options={[
              { value: 'aliyun-oss', label: t.vendors.aliyun },
              { value: 'volcengine-tos', label: t.vendors.volcano },
              { value: 'tencent-cos', label: t.vendors.tencent },
            ]}
            value={config.vendor}
          />
        )}
      </div>
      <div className="field">
        <span>{t.uploadMode}</span>
        <SelectMenu
          disabled={disabled}
          onChange={(value) =>
            onChange({
              authMode: value as ObjectStorageConfig['authMode'],
            })
          }
          options={[
            { value: 'long_term_key', label: t.longTerm },
            { value: 'sts', label: t.sts },
          ]}
          value={config.authMode}
        />
      </div>
      <label className="field">
        <span>{t.accessKeyId}</span>
        <input
          disabled={disabled}
          onChange={(event) =>
            config.vendor === 'tencent-cos'
              ? onChange({ secretId: event.target.value })
              : onChange({ accessKeyId: event.target.value })
          }
          value={config.vendor === 'tencent-cos' ? (config.secretId ?? '') : (config.accessKeyId ?? '')}
        />
      </label>
      <label className="field">
        <span>{t.secretAccessKey}</span>
        <input
          disabled={disabled}
          onChange={(event) =>
            config.vendor === 'tencent-cos'
              ? onChange({ secretKey: event.target.value })
              : onChange({ accessKeySecret: event.target.value })
          }
          type="password"
          value={config.vendor === 'tencent-cos' ? (config.secretKey ?? '') : (config.accessKeySecret ?? '')}
        />
      </label>
      <label className="field">
        <span>{t.sessionToken}</span>
        <input
          disabled={disabled}
          onChange={(event) =>
            onChange({
              securityToken: event.target.value,
              stsToken: event.target.value,
            })
          }
          type="password"
          value={config.securityToken ?? config.stsToken ?? ''}
        />
      </label>
      <label className="field">
        <span>{t.region}</span>
        <input
          disabled={disabled}
          onChange={(event) => onChange({ region: event.target.value })}
          value={config.region}
        />
      </label>
      <label className="field">
        <span>{t.endpoint}</span>
        <input
          disabled={disabled}
          onChange={(event) => onChange({ endpoint: event.target.value })}
          placeholder={
            config.vendor === 'tencent-cos'
              ? t.tencentEndpointPlaceholder
              : config.vendor === 'volcengine-tos'
                ? 'tos-cn-beijing.volces.com'
                : 'oss-cn-beijing.aliyuncs.com'
          }
          value={config.endpoint ?? ''}
        />
      </label>
      <label className="field">
        <span>{t.bucket}</span>
        <input
          disabled={disabled}
          onChange={(event) => onChange({ bucket: event.target.value })}
          value={config.bucket}
        />
      </label>
      <label className="field">
        <span>{t.keyPrefix}</span>
        <input
          disabled={disabled}
          onChange={(event) => onChange({ keyPrefix: event.target.value })}
          value={config.keyPrefix ?? ''}
        />
      </label>
      <label className="field">
        <span>{t.publicBaseUrl}</span>
        <input
          disabled={disabled}
          onChange={(event) => onChange({ publicDomain: event.target.value })}
          placeholder="https://cdn.example.com"
          value={config.publicDomain ?? ''}
        />
      </label>
      <label className="field">
        <span>{t.stsEndpoint}</span>
        <input
          disabled={disabled}
          onChange={(event) => onChange({ stsEndpointUrl: event.target.value })}
          value={config.stsEndpointUrl ?? ''}
        />
      </label>
      <label className="field">
        <span>{t.customHeaders}</span>
        <input
          disabled={disabled}
          onChange={(event) => onChange({ stsRequestHeaders: event.target.value })}
          placeholder='{"x-api-key":"..."}'
          value={config.stsRequestHeaders ?? ''}
        />
      </label>
      <label className="field">
        <span>{t.credentialRefresh}</span>
        <input
          disabled={disabled}
          onChange={(event) =>
            onChange({
              credentialRefreshBeforeExpireSeconds: Number(event.target.value),
            })
          }
          type="number"
          value={config.credentialRefreshBeforeExpireSeconds}
        />
      </label>
      <div className="toggle-row span-all">
        <label>
          <input
            checked={config.generatePublicUrl}
            disabled={disabled}
            onChange={(event) => onChange({ generatePublicUrl: event.target.checked })}
            type="checkbox"
          />
          <span>{t.generatePublicUrl}</span>
        </label>
      </div>
    </div>
  )
}
