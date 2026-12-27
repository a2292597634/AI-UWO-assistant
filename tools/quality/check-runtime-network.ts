import { existsSync, readFileSync } from 'node:fs'
import { findRuntimeNetworkReferences } from './find-runtime-network-references'

const manifestPath =
  process.env.CLOUDBASE_ASSET_MANIFEST_PATH ?? 'data/assets/cloudbase-manifest.json'
let generatedCdnOrigin: string | undefined
let generatedAssetPathPrefix: string | undefined
if (existsSync(manifestPath)) {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    cdnOrigin?: string
    cloudPathPrefix?: string
  }
  generatedCdnOrigin = manifest.cdnOrigin
  generatedAssetPathPrefix = manifest.cloudPathPrefix ? `/${manifest.cloudPathPrefix}/` : undefined
}

const findings = findRuntimeNetworkReferences('miniprogram', {
  generatedCdnOrigin,
  generatedAssetPathPrefix,
  allowStaticAnnouncements: true,
  allowedCloudFunctionFiles: [
    'runtime/shared-cloud-client.ts',
    'runtime/fleet-config-service.ts',
    'runtime/officer-editor-service.ts',
    'runtime/officer-maintenance-service.ts',
    'runtime/main-data-store.ts',
    'runtime/coupon-redemption-service.ts',
    'runtime/officer-error-report-service.ts',
    'runtime/message-board-service.ts',
    'runtime/major-event-reminder-service.ts',
  ],
  allowedCloudUploadFiles: [
    'runtime/officer-error-report-service.ts',
    'runtime/shared-cloud-client.ts',
  ],
  allowedCloudInitFiles: ['app.ts', 'runtime/shared-cloud-client.ts'],
  allowedSharedCloudConstructorFile: 'runtime/shared-cloud-client.ts',
})

if (findings.length > 0) {
  for (const finding of findings) {
    console.error(`${finding.file}:${finding.line} ${finding.reason}`)
  }
  process.exitCode = 1
} else {
  console.log('Runtime network boundary: PASS')
}
