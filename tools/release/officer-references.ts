import { readFileSync } from 'node:fs'
import {
  buildMaintenanceReferenceData,
  buildOfficerReferenceData,
  type OfficerReferenceData,
} from '../data-pipeline/build-officer-reference-data'

type MaintenanceReference = ReturnType<typeof buildMaintenanceReferenceData>
interface References {
  maintenance: MaintenanceReference
  custom: OfficerReferenceData
  catalog: string[]
  maintenanceIds: string[]
  catalogVersion: string
  maintenanceVersion: string
  skills: string[]
  jobs: string[]
}

function generated<T>(name: string): T {
  // 只取生成模組的 JSON 資料行，不執行後續還原程式。
  const first = readFileSync('miniprogram/' + name + '.js', 'utf8').split('\n', 1)[0]!
  const prefix = 'module.exports = '
  if (!first.startsWith(prefix)) throw new Error('無法辨識生成資料 ' + name)
  return JSON.parse(first.slice(prefix.length)) as T
}

export function localReferences(): References {
  const editor = generated<{ dataVersion: string; officers: Record<string, unknown> }>(
    'subpkg-maintenance/maintenance-officers',
  )
  return {
    maintenance: JSON.parse(
      readFileSync('cloudfunctions/officer-maintenance/reference-data.json', 'utf8'),
    ),
    custom: JSON.parse(readFileSync('cloudfunctions/officer-custom/reference-data.json', 'utf8')),
    catalog: generated<{ id: string }[]>('generated/catalog').map((o) => o.id),
    maintenanceIds: Object.keys(editor.officers),
    catalogVersion: generated<{ contentVersion: string }>('generated/dataset-meta').contentVersion,
    maintenanceVersion: editor.dataVersion,
    skills: Object.keys(generated<object>('generated/skills')),
    jobs: generated<{ jobs: { id: string }[] }>('generated/dictionaries').jobs.map((j) => j.id),
  }
}

type Difference =
  | { field: string; expected: string; actual: string | null }
  | { field: string; missing: string[]; extra: string[]; duplicates: string[] }
  | { field: string; error: string }

function compare(
  expected: object,
  actual: unknown,
): { matches: boolean; differences: Difference[] } {
  const differences: Difference[] = []
  if (!actual || typeof actual !== 'object' || Array.isArray(actual))
    return { matches: false, differences: [{ field: 'reference', error: '缺少有效參考表' }] }
  const values = actual as Record<string, unknown>
  for (const field of Object.keys(values)) {
    if (!Object.prototype.hasOwnProperty.call(expected, field))
      differences.push({ field, error: '存在尚未核對的額外欄位' })
  }
  for (const [field, target] of Object.entries(expected)) {
    const value = values[field]
    if (typeof target === 'string') {
      if (value !== target)
        differences.push({
          field,
          expected: target,
          actual: typeof value === 'string' ? value : null,
        })
      continue
    }
    if (!Array.isArray(value) || !value.every((v) => typeof v === 'string' && v.trim() !== '')) {
      differences.push({ field, error: '缺少或含有無效 ID' })
      continue
    }
    const required = new Set<string>(target)
    const seen = new Set<string>()
    const repeated = new Set<string>()
    for (const id of value) {
      if (seen.has(id)) repeated.add(id)
      seen.add(id)
    }
    const missing = [...required].filter((id) => !seen.has(id)).sort()
    const extra = [...seen].filter((id) => !required.has(id)).sort()
    if (missing.length || extra.length || repeated.size)
      differences.push({ field, missing, extra, duplicates: [...repeated].sort() })
  }
  return { matches: differences.length === 0, differences }
}

export function checkOfficerReferences(
  local: References,
  online: { maintenance: unknown; custom: unknown },
) {
  const expected = buildMaintenanceReferenceData()
  const custom = buildOfficerReferenceData()
  const checks = [
    [
      '名冊及維護頁',
      compare(
        {
          catalog: expected.officerIds,
          maintenanceIds: expected.officerIds,
          catalogVersion: expected.dataVersion,
          maintenanceVersion: expected.dataVersion,
          skills: expected.skillIds,
          jobs: expected.jobIds,
        },
        {
          catalog: local.catalog,
          maintenanceIds: local.maintenanceIds,
          catalogVersion: local.catalogVersion,
          maintenanceVersion: local.maintenanceVersion,
          skills: local.skills,
          jobs: local.jobs,
        },
      ),
    ],
    ['officer-maintenance', compare(expected, local.maintenance)],
    ['officer-custom', compare(custom, local.custom)],
  ] as const
  return {
    expected: {
      version: expected.dataVersion,
      officers: expected.officerIds.length,
      skills: expected.skillIds.length,
      jobs: expected.jobIds.length,
    },
    local: checks.flatMap(([source, check]) =>
      check.differences.map((issue) => ({ source, ...issue })),
    ),
    active: compare(expected, online.maintenance),
    legacy: compare(custom, online.custom),
  }
}
