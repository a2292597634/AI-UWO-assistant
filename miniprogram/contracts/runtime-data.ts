/**
 * Runtime Data Contract
 *
 * Shared type definitions for the generated runtime data consumed by the
 * WeChat Mini Program. This file is the single source of truth for both the
 * data pipeline (tools/data-pipeline/) and the runtime stores/presenters.
 *
 * IMPORTANT: These types mirror the ACTUAL generated output in
 * miniprogram/generated/ and miniprogram/subpkg-detail/. Any discrepancy
 * between these types and the real generated files must be resolved by
 * updating this file to match reality — never by silently mutating the data.
 */

// ── Catalog (miniprogram/generated/catalog.js) ──

export interface RuntimeCatalogEntry {
  id: string
  name: string
  rarityId: string
  rarityName: string // grade letter: S/A/B/C
  rarityClass: string // CSS class suffix for badge color
  visualGradeId: string
  typeId: string
  typeName: string
  genderId: string
  genderLabel: string
  jobId: string
  jobName: string
  portraitPath: string
  languages: string[] // language IDs (short form, no prefix)
  activeSkills: string[] // skill IDs
  passiveSkills: string[] // skill IDs
  skillLevels?: Record<string, number> // skill ID → canonical level; absent means level 1
  skillUnlockLevels?: Record<string, number> // skill ID → unlock threshold; absent means level 1
  searchAliases: string[] // name parts for search matching
}

// ── Skills dictionary (miniprogram/generated/skills.js) ──

export interface RuntimeSkill {
  id: string
  n: string // name
  cat: string // categoryId
  cn: string // categoryName
  ip: string // iconPath
  d: string // description
  li: string // levelInfo — compact per-level effect summary
}

// ── Fleet officer index (miniprogram/subpkg-fleet/generated/fleet-officers.js) ──

export interface RuntimeFleetSkillRelation {
  skillId: string
  kind: 'active' | 'passive'
  categoryId: string
  level: number
  unlockLevel: number
}

export interface RuntimeFleetOfficer {
  id: string
  name: string
  jobName: string
  rarityName: string
  portraitPath: string
  visualGradeId: string
  typeId: string
  genderId: string
  skills: RuntimeFleetSkillRelation[]
}

// ── Dictionaries (miniprogram/generated/dictionaries.js) ──

export interface RuntimeDictionaryItem {
  id: string
  name: string
}

export interface RuntimeDictionaries {
  rarities: RuntimeDictionaryItem[]
  types: RuntimeDictionaryItem[]
  genders: RuntimeDictionaryItem[]
  jobs: RuntimeDictionaryItem[]
  nationalities: RuntimeDictionaryItem[]
  languages: RuntimeDictionaryItem[]
  cities: RuntimeDictionaryItem[]
  requirements: RuntimeDictionaryItem[]
  skillCategories: RuntimeDictionaryItem[]
}

// ── Dataset metadata (miniprogram/generated/dataset-meta.js) ──

export interface RuntimeDatasetMeta {
  officerCount: number
  skillCount: number
  contentVersion: string
  updatedAt: string
  sourceSnapshot: string
}

// ── 貿易品索引與參照資料 ──

export type RuntimeTradeSalesMode = 'fixed-port' | 'barter' | 'special'

export interface RuntimeTradeGoodIndexEntry {
  id: string
  name: string
  categoryId: string
  categoryName: string
  rank: number | null
  salesMode: RuntimeTradeSalesMode
  exchangeCount?: number
  materialCount?: number
  salesPortCount: number
  peakSeasonIds: string[]
  lowSeasonIds: string[]
  seasonDataPending?: true
  searchAliases: string[]
  iconPath: string
}

export interface RuntimeTradeExchange {
  village: string
  materials: Array<{ id: string; name: string; quantity?: number }>
  conditions: string[]
  quantity?: number
  maxQuantity?: number
}

export interface RuntimeTradeGoodDetail {
  preferredPorts?: string[]
  exchanges?: RuntimeTradeExchange[]
  purchaseConditions?: Record<string, string[]>
  id: string
  name: string
  categoryId: string
  categoryName: string
  rank: number | null
  salesMode: RuntimeTradeSalesMode
  salesPortIds: string[]
  peakSeasonIds: string[]
  lowSeasonIds: string[]
  seasonDataPending?: true
  iconId: string | null
  iconPath: string
}

export interface RuntimeTradeType {
  id: string
  name: string
  peakSeasonIds: string[]
  lowSeasonIds: string[]
}

export interface RuntimeTradePortReference {
  id: string
  name: string
  regionName: string | null
  seasonProfileId: string | null
}

export interface RuntimeTradeSeasonProfile {
  id: string
  monthSeasonIds: string[]
}

export interface RuntimeTradeGlyphs {
  season: Record<string, string>
  status: { peak: string; low: string; normal: string }
}

export interface RuntimeTradeReference {
  tradeTypes: RuntimeTradeType[]
  ports: RuntimeTradePortReference[]
  seasonProfiles: RuntimeTradeSeasonProfile[]
  seasonNames: Record<string, string>
  glyphs: RuntimeTradeGlyphs
}

export interface RuntimeMajorEventType {
  id: string
  name: string
  periodHours: number
  tradeTypeIds: string[]
}

export interface RuntimeMajorEventZone {
  id: string
  name: string
  phaseHours: number
  delaySeconds: number
  iconPath: string
}

export interface RuntimeMajorEventReference {
  sourceSnapshot: string
  sourceVersion: string
  sourceManifestSha256: string
  sourceVerifiedOn: string
  anchorEpochSeconds: number
  eventTypes: RuntimeMajorEventType[]
  zones: RuntimeMajorEventZone[]
}

// ── Asset dependencies (miniprogram/generated/asset-dependencies.js) ──

export interface RuntimeAssetRootDependency {
  root: string
  name: string
  officerIds: string[]
  files: string[]
}

export interface RuntimeAssetReference {
  path: string
  root: string
}

export interface RuntimeAssetDependencyIndex {
  roots: RuntimeAssetRootDependency[]
  pathToRoot: Record<string, string>
  skillIcons: Record<string, RuntimeAssetReference>
  officerPortraits: Record<string, RuntimeAssetReference>
  officerCatalogRoots: Record<string, string[]>
  officerDetailRoots: Record<string, string[]>
  tradeIcons: Record<string, RuntimeAssetReference>
}

// ── Detail records (miniprogram/subpkg-detail/details-N.js) ──
//
// Compact field names:
//   n  = name,  rn = rarityName,  tn = typeName
//   gn = genderName,  jn = jobName,  nn = nationalityName
//   pp = portraitPath,  ls = languages,  ss = skills,  rc = recruitment
//   li = languageId,  lv = level
//   si = skillId,  k  = kind,  ul = unlockLevel,  ip = iconPath
//   cn = cityNames,  rn = requirementName,  nt = note

export interface RuntimeDetailLanguage {
  li: string // languageId
  lv: number // level
  n: string // name
}

export interface RuntimeDetailSkill {
  si: string // skillId
  k: 'active' | 'passive' // kind
  ul: number // unlockLevel
  lv: number // level
  // Skill metadata and iconPath are optional in generated detail shards;
  // they are patched at runtime from the shared skills.js dictionary.
  ip?: string // iconPath
  n?: string // name
  d?: string // description
  li?: string // levelInfo — compact per-level effect summary
}

export interface RuntimeDetailRecruitment {
  cn: string[] // cityNames
  pn?: string[] // 前置航海士名稱，無前置時省略
  rn: string | null // requirementName
  nt: string | null // note
}

export interface RuntimeDetailRecord {
  n: string // name
  rn: string // rarityName
  vg: string // visualGradeId
  ti: string // typeId
  gi: string // genderId
  tn: string // typeName
  gn: string // genderName
  jn: string // jobName
  nn: string // nationalityName
  pp: string // portraitPath
  ls: RuntimeDetailLanguage[]
  ss: RuntimeDetailSkill[]
  rc: RuntimeDetailRecruitment
}
