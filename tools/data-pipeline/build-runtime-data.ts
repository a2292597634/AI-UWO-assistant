import { isAllowedAssetOrigin } from '../asset-pipeline/cloudbase-config'
import { writeFileSync, mkdirSync } from 'node:fs'
import type {
  CanonicalDatasetHeader,
  CanonicalOfficer,
  CanonicalSkill,
  DictionaryItem,
} from '../import/types'
import type { AssetDependencyIndex } from './asset-dependencies'
import type {
  MaintenanceDictionaries,
  MaintenanceOfficerData,
} from '../../miniprogram/contracts/officer-maintenance'
import type {
  RuntimeCatalogEntry,
  RuntimeSkill,
  RuntimeFleetOfficer,
  RuntimeDictionaryItem,
  RuntimeDictionaries,
  RuntimeDetailRecord,
} from '../../miniprogram/contracts/runtime-data'

export interface RuntimeAssetUrlManifest {
  releaseId: string
  contentVersion?: string
  cdnOrigin: string
  cloudPathPrefix?: string
  assets: Array<{
    filename: string
    publicUrl: string
    cloudPath?: string
    releaseId?: string
  }>
}

export type RuntimeDatasetMetaInput = Pick<
  CanonicalDatasetHeader,
  'contentVersion' | 'updatedAt' | 'sourceSnapshot'
>

// ── Helpers ──

/** Rarity grade letters: S (best) → A → B → C (worst). */
const RARITY_GRADE: Record<string, string> = {
  '2': 'C',
  '3': 'B',
  '4': 'A',
  '5': 'S',
  '6': 'S',
  '7': 'S',
}

const rarityGrade = (rarityId: string): string => {
  const num = rarityId.replace('rarity_', '')
  return RARITY_GRADE[num] ?? 'C'
}

/** CSS class suffix for rarity-grade badge color. */
const rarityClass = (rarityId: string): string => {
  return rarityGrade(rarityId).toLowerCase()
}

/** Strip canonical prefix like `language_` → bare ID `lang70`. */
const unprefix = (id: string): string => {
  const idx = id.indexOf('_')
  return idx >= 0 ? id.slice(idx + 1) : id
}

/** Portrait asset path from officer ID. */
const legacyPortraitPath = (officerId: string): string => {
  const filename = `${officerId}.png`
  return `/subpkg-assets-0/imgs/${filename}`
}

export const filenameFromPath = (path: string): string => path.split('/').pop() ?? path

export const publicAssetUrl = (
  filename: string,
  manifest?: RuntimeAssetUrlManifest,
): string | undefined => {
  if (!manifest) return undefined
  const asset = manifest.assets.find((entry) => entry.filename === filename)
  if (!asset) throw new Error(`published asset manifest is missing ${filename}`)
  let origin: URL
  let publicUrl: URL
  try {
    origin = new URL(manifest.cdnOrigin)
    publicUrl = new URL(asset.publicUrl)
  } catch {
    throw new Error(`CloudBase CDN origin is invalid: ${manifest.cdnOrigin}`)
  }
  const cloudPathPrefix = manifest.cloudPathPrefix ?? 'assets'
  const expectedPathPrefix = `/${cloudPathPrefix}/${manifest.releaseId}/`
  const expectedAssetPath = asset.cloudPath
    ? `/${asset.cloudPath}`
    : asset.releaseId
      ? `/${cloudPathPrefix}/${asset.releaseId}/${asset.filename}`
      : undefined
  if (
    !isAllowedAssetOrigin(origin, cloudPathPrefix) ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash
  ) {
    throw new Error(`CloudBase CDN origin is invalid: ${manifest.cdnOrigin}`)
  }
  if (
    publicUrl.protocol !== 'https:' ||
    publicUrl.origin !== origin.origin ||
    publicUrl.search ||
    publicUrl.hash ||
    (expectedAssetPath
      ? publicUrl.pathname !== expectedAssetPath
      : !publicUrl.pathname.startsWith(expectedPathPrefix))
  ) {
    throw new Error(`asset publicUrl is outside the configured CloudBase CDN release: ${filename}`)
  }
  return asset.publicUrl
}

const resolvedPortraitPath = (
  officerId: string,
  dependencies?: AssetDependencyIndex,
  manifest?: RuntimeAssetUrlManifest,
): string => {
  const path = dependencies?.officerPortraits[officerId]?.path ?? legacyPortraitPath(officerId)
  try {
    return publicAssetUrl(filenameFromPath(path), manifest) ?? path
  } catch (err) {
    // 仅当错误是"资源不在 CDN 清单中"时才回退到本地路径
    // 其他错误（如 CDN origin 无效）仍需抛出
    if (err instanceof Error && err.message.includes('missing')) {
      return path
    }
    throw err
  }
}

/** Skill icon path from skill ID, with fallback for variant skills. */
const iconPath = (
  skillId: string,
  iconSet: Set<string>,
  categoryFallback: Map<string, string>,
  categoryId: string,
  globalFallback?: string,
  dependencies?: AssetDependencyIndex,
  manifest?: RuntimeAssetUrlManifest,
): string => {
  const mapped = dependencies?.skillIcons[skillId]?.path
  if (mapped) return publicAssetUrl(filenameFromPath(mapped), manifest) ?? mapped
  const filename = `${skillId}.png`
  if (iconSet.has(filename)) {
    return publicAssetUrl(filename, manifest) ?? `/subpkg-assets-0/imgs/${filename}`
  }
  // Variant skill (e.g. skillT*) — use category fallback, then global fallback
  const catFB = categoryFallback.get(categoryId)
  if (catFB) {
    const localPath = catFB.replace(/^\/subpkg-a\d\//, '/subpkg-assets-0/')
    return publicAssetUrl(filenameFromPath(localPath), manifest) ?? localPath
  }
  if (globalFallback) {
    const localPath = globalFallback.replace(/^\/subpkg-a\d\//, '/subpkg-assets-0/')
    return publicAssetUrl(filenameFromPath(localPath), manifest) ?? localPath
  }
  if (manifest) return ''
  return publicAssetUrl(filename, manifest) ?? `/subpkg-assets-0/imgs/${filename}`
}

// ── Catalog (compact: skill IDs only, names/icons looked up from skills.js) ──

export type { RuntimeCatalogEntry } from '../../miniprogram/contracts/runtime-data'

// 僅在展示投影移除首尾空白。維護索引完整保留主資料，不改動姓名中間的空格。
const displayName = (officer: CanonicalOfficer) => officer.name.trim()

export const buildCatalog = (
  officers: CanonicalOfficer[],
  _skills: CanonicalSkill[],
  dictionaries: Record<string, DictionaryItem[]>,
  dependencies?: AssetDependencyIndex,
  manifest?: RuntimeAssetUrlManifest,
): RuntimeCatalogEntry[] => {
  const dictName = (group: string, id: string): string =>
    dictionaries[group]?.find((d) => d.id === id)?.name ?? unprefix(id)

  return officers.map((o) => {
    const nameTrimmed = displayName(o)
    const aliases = [nameTrimmed]
    const parts = nameTrimmed.split(/[·\s]+/)
    for (const part of parts) {
      if (part.length > 1 && aliases.indexOf(part) < 0) {
        aliases.push(part)
      }
    }

    const skillLevels: Record<string, number> = {}
    const skillUnlockLevels: Record<string, number> = {}
    for (const relation of o.skills) {
      if (relation.level !== 1) {
        skillLevels[relation.skillId] = relation.level
      }
      if (relation.unlockLevel !== 1) {
        skillUnlockLevels[relation.skillId] = relation.unlockLevel
      }
    }

    return {
      id: o.id,
      name: nameTrimmed,
      rarityId: o.rarityId,
      rarityName: rarityGrade(o.rarityId),
      rarityClass: rarityClass(o.rarityId),
      visualGradeId: o.visualGradeId,
      typeId: o.typeId,
      typeName: dictName('types', o.typeId),
      genderId: o.genderId,
      genderLabel: dictName('genders', o.genderId),
      jobId: o.jobId,
      jobName: dictName('jobs', o.jobId),
      portraitPath: resolvedPortraitPath(o.id, dependencies, manifest),
      languages: o.languages.map((l) => unprefix(l.languageId)),
      activeSkills: o.skills.filter((r) => r.kind === 'active').map((r) => r.skillId),
      passiveSkills: o.skills.filter((r) => r.kind === 'passive').map((r) => r.skillId),
      skillLevels: Object.keys(skillLevels).length > 0 ? skillLevels : undefined,
      skillUnlockLevels: Object.keys(skillUnlockLevels).length > 0 ? skillUnlockLevels : undefined,
      searchAliases: aliases,
    }
  })
}

const isBattleFleetRelation = (kind: 'active' | 'passive', categoryId: string): boolean => {
  if (kind === 'active') return categoryId.startsWith('skill_category_naval_active_')
  return (
    categoryId.startsWith('skill_category_naval_passive_') ||
    categoryId === 'skill_category_combat_other'
  )
}

export const buildFleetOfficers = (
  officers: CanonicalOfficer[],
  skills: CanonicalSkill[],
  dictionaries: Record<string, DictionaryItem[]>,
  dependencies?: AssetDependencyIndex,
  manifest?: RuntimeAssetUrlManifest,
): RuntimeFleetOfficer[] => {
  const skillMap = new Map(skills.map((skill) => [skill.id, skill]))
  const dictName = (group: string, id: string): string =>
    dictionaries[group]?.find((item) => item.id === id)?.name ?? unprefix(id)

  return officers.map((officer) => ({
    id: officer.id,
    name: displayName(officer),
    jobName: dictName('jobs', officer.jobId),
    rarityName: rarityGrade(officer.rarityId),
    portraitPath: resolvedPortraitPath(officer.id, dependencies, manifest),
    visualGradeId: officer.visualGradeId,
    typeId: officer.typeId,
    genderId: officer.genderId,
    skills: officer.skills
      .map((relation) => ({ ...relation, categoryId: skillMap.get(relation.skillId)?.categoryId }))
      .filter(
        (relation): relation is typeof relation & { categoryId: string } =>
          typeof relation.categoryId === 'string' &&
          isBattleFleetRelation(relation.kind, relation.categoryId),
      )
      .map((relation) => ({
        skillId: relation.skillId,
        kind: relation.kind,
        categoryId: relation.categoryId,
        level: relation.level,
        unlockLevel: relation.unlockLevel,
      })),
  }))
}

// Re-export contract types used by downstream consumers and tests
export type { RuntimeDetailRecord } from '../../miniprogram/contracts/runtime-data'

export const buildDetails = (
  officers: CanonicalOfficer[],
  _skills: CanonicalSkill[],
  dictionaries: Record<string, DictionaryItem[]>,
  _iconSet?: Set<string>,
  _categoryFallback?: Map<string, string>,
  _globalFallback?: string,
  dependencies?: AssetDependencyIndex,
  manifest?: RuntimeAssetUrlManifest,
): Record<string, RuntimeDetailRecord> => {
  const dictName = (group: string, id: string): string =>
    dictionaries[group]?.find((d) => d.id === id)?.name ?? id

  const result: Record<string, RuntimeDetailRecord> = {}
  const officerNames = new Map(officers.map((officer) => [officer.id, displayName(officer)]))

  for (const o of officers) {
    result[o.id] = {
      n: displayName(o),
      rn: rarityGrade(o.rarityId),
      vg: o.visualGradeId,
      ti: o.typeId,
      gi: o.genderId,
      tn: dictName('types', o.typeId),
      gn: dictName('genders', o.genderId),
      jn: dictName('jobs', o.jobId),
      nn: dictName('nationalities', o.nationalityId),
      pp: resolvedPortraitPath(o.id, dependencies, manifest),
      ls: o.languages.map((l) => ({
        li: unprefix(l.languageId),
        lv: l.level,
        n: dictName('languages', l.languageId),
      })),
      ss: o.skills.map((rel) => {
        return {
          si: rel.skillId,
          k: rel.kind,
          ul: rel.unlockLevel,
          lv: rel.level,
        }
      }),
      rc: {
        cn: o.recruitment.cityIds.map((id) => dictName('cities', id)),
        ...(o.recruitment.requiredOfficerIds.length > 0 && {
          pn: o.recruitment.requiredOfficerIds.map((id) => {
            const name = officerNames.get(id)
            if (!name) throw new Error(`招募前置航海士不存在：${o.id} / ${id}`)
            return name
          }),
        }),
        rn: o.recruitment.requirementId
          ? dictName('requirements', o.recruitment.requirementId)
          : null,
        nt: o.recruitment.note,
      },
    }
  }

  return result
}

/** Shard an officer ID for chunked detail files. */
const detailShard = (officerId: string): number => {
  const filename = `${officerId}.png`
  const id = filename.replace(/\.png$/, '').replace(/^(officer|skill)_/, '')
  let hash = 0
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0
  return hash % 10
}

/** Write sharded detail files (one chunk per shard) for lazy loading. */
export const writeShardedDetails = (
  officers: CanonicalOfficer[],
  skills: CanonicalSkill[],
  dictionaries: Record<string, DictionaryItem[]>,
  outputDir: string,
  iconSet?: Set<string>,
  categoryFallback?: Map<string, string>,
  globalFallback?: string,
  dependencies?: AssetDependencyIndex,
  manifest?: RuntimeAssetUrlManifest,
): void => {
  const all = buildDetails(
    officers,
    skills,
    dictionaries,
    iconSet,
    categoryFallback,
    globalFallback,
    dependencies,
    manifest,
  )

  // Group by shard
  const shards: Record<string, RuntimeDetailRecord>[] = Array.from({ length: 10 }, () => ({}))
  for (const [id, entry] of Object.entries(all)) {
    shards[detailShard(id)]![id] = entry
  }

  // Write each shard
  for (let s = 0; s < 10; s++) {
    const count = Object.keys(shards[s]!).length
    writeFileSync(`${outputDir}/details-${s}.js`, `module.exports = ${JSON.stringify(shards[s])}\n`)
    console.log(`  subpkg-detail/details-${s}.js: ${count} entries`)
  }
}

/** Write detail-index.js: maps every officer ID → shard number. */
export const writeDetailIndex = (officers: CanonicalOfficer[], outputDir: string): void => {
  const index: Record<string, number> = {}
  for (const o of officers) {
    index[o.id] = detailShard(o.id)
  }
  writeFileSync(`${outputDir}/detail-index.js`, `module.exports = ${JSON.stringify(index)}\n`)
  console.log(`  subpkg-detail/detail-index.js: ${Object.keys(index).length} entries`)
}

/** Write detail-loaders.js: static loader functions + skills data bridge. */
export const writeDetailLoaders = (outputDir: string): void => {
  const lines = [
    'var loaders = [',
    ...Array.from(
      { length: 10 },
      (_, s) => `  function () { return require('./details-${s}.js') },`,
    ),
    ']',
    '',
    'module.exports = function loadDetail(id, index) {',
    '  var shard = index[id]',
    '  if (typeof shard !== "number" || !loaders[shard]) return null',
    '  return loaders[shard]()[id] || null',
    '}',
    '',
    '// Bridge: skills data from main package for detail page lookups',
    "module.exports.skills = require('../generated/skills')",
    '',
  ]
  writeFileSync(`${outputDir}/detail-loaders.js`, lines.join('\n'))
  console.log('  subpkg-detail/detail-loaders.js: written')
}

// ── Skills (runtime, compact: dictionary format for fast lookup) ──

export type { RuntimeSkill } from '../../miniprogram/contracts/runtime-data'

export const buildSkills = (
  skills: CanonicalSkill[],
  dictionaries: Record<string, DictionaryItem[]>,
  iconSet?: Set<string>,
  categoryFallback?: Map<string, string>,
  globalFallback?: string,
  dependencies?: AssetDependencyIndex,
  manifest?: RuntimeAssetUrlManifest,
): Record<string, RuntimeSkill> => {
  const _iconSet = iconSet ?? new Set<string>()
  const _catFB = categoryFallback ?? new Map<string, string>()
  const categoryNames = new Map(
    (dictionaries.skillCategories ?? []).map((category) => [category.id, category.name]),
  )
  const result: Record<string, RuntimeSkill> = {}
  for (const s of skills) {
    result[s.id] = {
      id: s.id,
      n: s.name,
      cat: s.categoryId,
      cn: categoryNames.get(s.categoryId) ?? '未分類',
      ip: iconPath(s.id, _iconSet, _catFB, s.categoryId, globalFallback, dependencies, manifest),
      d: s.description,
      li: s.levelInfo,
    }
  }
  return result
}

// ── Dictionaries (runtime) ──

export type {
  RuntimeDictionaryItem,
  RuntimeDictionaries,
} from '../../miniprogram/contracts/runtime-data'

export const buildDictionaries = (
  _officers: CanonicalOfficer[],
  _skills: CanonicalSkill[],
  dictionaries: Record<string, DictionaryItem[]>,
): RuntimeDictionaries => {
  const map = (group: string): RuntimeDictionaryItem[] =>
    (dictionaries[group] ?? []).map((d) => ({
      id: d.id,
      name: group === 'rarities' ? rarityGrade(d.id) : d.name,
    }))

  // ── Job ordering by type group (matches voyage.tw: 交易 → 战斗 → 冒险 → 未知) ──

  // Build job→type mapping from officer data
  const jobTypeMap = new Map<string, string>()
  for (const o of _officers) {
    if (!jobTypeMap.has(o.jobId)) jobTypeMap.set(o.jobId, o.typeId)
  }

  const JOB_TYPE_ORDER: Record<string, number> = {
    type_class_2: 0, // 交易
    type_class_3: 1, // 战斗
    type_class_1: 2, // 冒险
  }

  const sortByTypeGroup = (items: RuntimeDictionaryItem[]): RuntimeDictionaryItem[] => {
    return [...items].sort((a, b) => {
      const typeA = jobTypeMap.get(a.id) ?? ''
      const typeB = jobTypeMap.get(b.id) ?? ''
      const orderA = JOB_TYPE_ORDER[typeA] ?? 99
      const orderB = JOB_TYPE_ORDER[typeB] ?? 99
      if (orderA !== orderB) return orderA - orderB
      // Within same type group, sort by ID for stable ordering
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    })
  }

  // ── Skill category ordering by type affiliation ──

  const SKILL_CAT_ORDER: Record<string, number> = {
    // 冒险 (Adventure)
    skill_category_adventure: 0,
    skill_category_navigation: 1,
    skill_category_salvage: 2,
    skill_category_certificate: 3,
    // 交易 (Trade)
    skill_category_trade_expertise: 10,
    skill_category_trade_price_adjustment: 11,
    skill_category_barter: 12,
    skill_category_negotiation: 13,
    // 战斗 (Battle) — active
    skill_category_naval_active_cannon: 20,
    skill_category_naval_active_melee: 21,
    skill_category_naval_active_boarding: 22,
    skill_category_naval_active_enhancement: 23,
    // 战斗 (Battle) — passive
    skill_category_naval_passive_cannon: 30,
    skill_category_naval_passive_melee: 31,
    skill_category_naval_passive_boarding: 32,
    skill_category_naval_passive_defense: 33,
    skill_category_naval_passive_other: 34,
    skill_category_combat_other: 35,
    // 通用 / 其他 (General)
    skill_category_admiral: 40,
    skill_category_medicine: 41,
    skill_category_repair: 42,
    skill_category_innate_buff: 43,
    skill_category_innate_debuff: 44,
  }

  const sortSkillCategories = (items: RuntimeDictionaryItem[]): RuntimeDictionaryItem[] => {
    return [...items].sort((a, b) => {
      const orderA = SKILL_CAT_ORDER[a.id] ?? 99
      const orderB = SKILL_CAT_ORDER[b.id] ?? 99
      return orderA - orderB
    })
  }

  return {
    rarities: map('rarities'),
    types: map('types'),
    genders: map('genders'),
    jobs: sortByTypeGroup(map('jobs')),
    nationalities: map('nationalities').map((n) => ({ ...n, id: unprefix(n.id) })),
    languages: map('languages').map((l) => ({ ...l, id: unprefix(l.id) })),
    cities: map('cities').map((c) => ({ ...c, id: unprefix(c.id) })),
    requirements: map('requirements').map((r) => ({ ...r, id: unprefix(r.id) })),
    skillCategories: sortSkillCategories(map('skillCategories')),
  }
}

// ── Write all runtime files ──

/** 將完整維護欄位生成到維護子包，避免有損查詢投影與主包膨脹。 */
export const writeMaintenanceOfficerIndex = (
  officers: CanonicalOfficer[],
  dataVersion: string,
  outputDir: string,
  dictionaries: Record<string, DictionaryItem[]>,
): void => {
  const groups: readonly (keyof MaintenanceDictionaries)[] = [
    'rarities',
    'types',
    'genders',
    'jobs',
    'nationalities',
    'languages',
    'cities',
    'requirements',
    'skillCategories',
  ]
  const maintenanceDictionaries = Object.fromEntries(
    groups.map((group) => [
      group,
      (dictionaries[group] ?? [])
        .map(({ id, name }) => ({ id, name }))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    ]),
  )
  const entries = [...officers]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((officer) => {
      const data: MaintenanceOfficerData = {
        name: officer.name,
        rarityId: officer.rarityId,
        visualGradeId: officer.visualGradeId,
        typeId: officer.typeId,
        genderId: officer.genderId,
        jobId: officer.jobId,
        nationalityId: officer.nationalityId,
        languages: officer.languages,
        skills: officer.skills,
        recruitment: officer.recruitment,
        portraitId: officer.portraitId,
        displayOrder: officer.displayOrder,
        ...(officer.maintenanceNote !== undefined
          ? { maintenanceNote: officer.maintenanceNote }
          : {}),
      }
      return [officer.id, data]
    })
  mkdirSync(outputDir, { recursive: true })
  writeFileSync(
    `${outputDir}/maintenance-officers.js`,
    `module.exports = ${JSON.stringify({ dataVersion, dictionaries: maintenanceDictionaries, officers: Object.fromEntries(entries) })}\n`,
  )
}

export const writeRuntimeData = (
  officers: CanonicalOfficer[],
  skills: CanonicalSkill[],
  dictionaries: Record<string, DictionaryItem[]>,
  outputDir: string,
  iconSet?: Set<string>,
  categoryFallback?: Map<string, string>,
  globalFallback?: string,
  dependencies?: AssetDependencyIndex,
  manifest?: RuntimeAssetUrlManifest,
  datasetMeta?: RuntimeDatasetMetaInput,
  fleetOutputDir?: string,
): void => {
  mkdirSync(outputDir, { recursive: true })

  const resolvedDatasetMeta = datasetMeta ?? {
    contentVersion: manifest?.contentVersion ?? '1.0.0',
    updatedAt: 'unknown',
    sourceSnapshot: 'unknown',
  }

  const catalog = buildCatalog(officers, skills, dictionaries, dependencies, manifest)
  const fleetOfficers = buildFleetOfficers(officers, skills, dictionaries, dependencies, manifest)
  const runtimeSkills = buildSkills(
    skills,
    dictionaries,
    iconSet,
    categoryFallback,
    globalFallback,
    dependencies,
    manifest,
  )
  const runtimeDicts = buildDictionaries(officers, skills, dictionaries)

  const write = (name: string, data: unknown) =>
    writeFileSync(`${outputDir}/${name}.js`, `module.exports = ${JSON.stringify(data)}\n`)

  writeFileSync(outputDir + '/catalog.js', catalogModule(catalog))
  const fleetWriteDir = fleetOutputDir ?? outputDir
  mkdirSync(fleetWriteDir, { recursive: true })
  writeFileSync(
    `${fleetWriteDir}/fleet-officers.js`,
    `module.exports = ${JSON.stringify(fleetOfficers)}\n`,
  )
  // 技能 ID 已由字典鍵保存，載入時補回欄位以維持執行期資料契約。
  const compactSkills = JSON.stringify(runtimeSkills, (key, value: unknown) =>
    key === 'id' ? undefined : value,
  )
  writeFileSync(
    `${outputDir}/skills.js`,
    `module.exports = ${compactSkills}\nfor (const id of Object.keys(module.exports)) module.exports[id].id = id\n`,
  )
  write('dictionaries', runtimeDicts)
  // Lightweight metadata for home page (avoids loading full catalog)
  write('dataset-meta', {
    officerCount: catalog.length,
    skillCount: Object.keys(runtimeSkills).length,
    contentVersion: resolvedDatasetMeta.contentVersion,
    updatedAt: resolvedDatasetMeta.updatedAt,
    sourceSnapshot: resolvedDatasetMeta.sourceSnapshot,
  })
  // Note: sharded details-*.js files are written separately to the detail subpackage

  console.log(`Runtime data written to ${outputDir}/`)
  console.log(`  catalog.js: ${catalog.length} officers`)
  console.log(`  fleet-officers.js: ${fleetOfficers.length} officers`)
  console.log(`  skills.js: ${Object.keys(runtimeSkills).length} entries (dict format)`)
  console.log(
    `  dictionaries.js: rarities=${runtimeDicts.rarities.length}, types=${runtimeDicts.types.length}, genders=${runtimeDicts.genders.length}, jobs=${runtimeDicts.jobs.length}, nationalities=${runtimeDicts.nationalities.length}, languages=${runtimeDicts.languages.length}, cities=${runtimeDicts.cities.length}, requirements=${runtimeDicts.requirements.length}, categories=${runtimeDicts.skillCategories.length}`,
  )
  console.log(
    `  dataset-meta.js: officerCount=${catalog.length}, skillCount=${Object.keys(runtimeSkills).length}`,
  )
}

// 按首次出現的順序共用技能 ID。解鎖等級仍按該人物原有技能順序還原，不改動技能等級。
export function catalogModule(catalog: readonly RuntimeCatalogEntry[]) {
  const skills = new Map<string, number>()
  const encode = (id: string) => {
    const existing = skills.get(id)
    if (existing !== undefined) return existing
    const index = skills.size
    skills.set(id, index)
    return index
  }
  const compact = catalog.map((row) => {
    const ids = row.activeSkills.concat(row.passiveSkills)
    const skillUnlockLevels =
      row.skillUnlockLevels &&
      Object.entries(row.skillUnlockLevels).map(([id, level]) => {
        const index = ids.indexOf(id)
        if (index < 0) throw Error('找不到解鎖技能 ' + id)
        return [index, level]
      })
    return {
      ...row,
      activeSkills: row.activeSkills.map(encode),
      passiveSkills: row.passiveSkills.map(encode),
      skillUnlockLevels,
    }
  })
  return `module.exports = ${JSON.stringify(compact)}
const skillIds = ${JSON.stringify([...skills.keys()])}
const decode = index => skillIds[index]
for (const row of module.exports) {
  row.activeSkills = row.activeSkills.map(decode)
  row.passiveSkills = row.passiveSkills.map(decode)
  if (!row.skillUnlockLevels) continue
  const ids = row.activeSkills.concat(row.passiveSkills), levels = {}
  for (const pair of row.skillUnlockLevels) levels[ids[pair[0]]] = pair[1]
  row.skillUnlockLevels = levels
}
`
}
