import { createHash } from 'node:crypto'
import { loadOfficerMasterCollections } from '../../tools/data-pipeline/load-officers'
import { DATA_GENERATION_OUTPUT_PATHS } from '../../tools/data-pipeline/generated-output-paths'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  existsSync,
  mkdirSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import {
  applyApprovedWorkOrders,
  runMaintenanceRelease,
  runMaintenanceSync,
  type MaintenanceMaster,
  type ApprovedWorkOrder,
} from '../../tools/sync-maintenance-work-orders'
import { buildMaintenanceReferenceData } from '../../tools/data-pipeline/build-officer-reference-data'
import type { MaintenanceOfficerData } from '../../miniprogram/contracts/officer-maintenance'

// 僅在隔離樣本的檔案系統邊界注入一次性錯誤。
const faults = vi.hoisted(() => ({
  missingOnce: '',
  before: undefined as ((method: string, a: string, b: string) => void) | undefined,
}))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  const wrapped = Object.fromEntries(
    [
      'cpSync',
      'copyFileSync',
      'renameSync',
      'rmSync',
      'unlinkSync',
      'fstatSync',
      'lstatSync',
      'writeFileSync',
    ].map((method) => [
      method,
      (...args: unknown[]) => {
        faults.before?.(method, String(args[0]), typeof args[1] === 'string' ? args[1] : '')
        return Reflect.apply(
          fs[method as keyof typeof fs] as (...inputs: unknown[]) => unknown,
          fs,
          args,
        )
      },
    ]),
  )
  return {
    ...fs,
    ...wrapped,
    existsSync: (file: import('node:fs').PathLike) => {
      if (faults.missingOnce && String(file) === faults.missingOnce) {
        faults.missingOnce = ''
        return false
      }
      return fs.existsSync(file)
    },
  }
})
afterEach(() => {
  faults.missingOnce = ''
  faults.before = undefined
})
const directories: string[] = []
afterEach(() => directories.splice(0).forEach((dir) => rmSync(dir, { recursive: true })))

const accepted = (payload: Record<string, unknown>) => ({
  ok: true,
  data: {
    status: 'published',
    workOrderId: payload.workOrderId,
    publishedDatasetVersion: payload.datasetVersion,
  },
})

const data: MaintenanceOfficerData = {
  name: '既有航海士',
  rarityId: 'rarity_5',
  visualGradeId: 'grade_6',
  typeId: 'type_1',
  genderId: 'gender_f',
  jobId: 'job_1',
  nationalityId: 'nationality_1',
  languages: [{ languageId: 'language_1', level: 1 }],
  skills: [],
  recruitment: { cityIds: [], requirementId: null, requiredOfficerIds: [], note: null },
  portraitId: null,
  displayOrder: 1,
}
const master = (): MaintenanceMaster => ({
  officers: [
    {
      ...structuredClone(data),
      languages: [{ languageId: 'language_1', level: 1 }],
      skills: [],
      recruitment: { cityIds: [], requirementId: null, requiredOfficerIds: [], note: null },
      id: 'officer_9',
      sourceRefs: { voyageTw: 'existing' },
    },
  ],
  skills: [],
  dictionaries: Object.fromEntries(
    [
      ['rarities', 'rarity_5'],
      ['types', 'type_1'],
      ['genders', 'gender_f'],
      ['jobs', 'job_1'],
      ['nationalities', 'nationality_1'],
      ['languages', 'language_1'],
      ['skillCategories', 'skill_category_1'],
    ].map(([group, id]) => [
      group,
      [{ id, name: id, displayOrder: 0, sourceRefs: { voyageTw: id } }],
    ]),
  ),
  dataset: {
    schemaVersion: '1.0.0',
    contentVersion: 'v1',
    updatedAt: '2026-09-01T00:00:00.000Z',
    sourceSnapshot: 'fixture',
    counts: { officers: 1, skills: 0, assets: 0, dictionaryItems: 7 },
  },
})
const order = (overrides: Partial<ApprovedWorkOrder> = {}): ApprovedWorkOrder => ({
  workOrderId: 'wo_1',
  revision: 2,
  updatedAt: '2026-09-09T00:00:00.000Z',
  status: 'approvedPendingPublish',
  operation: 'updateOfficer',
  targetOfficerId: 'officer_9',
  baseDataVersion: 'v1',
  baseSnapshot: structuredClone(data),
  reviewedData: { ...structuredClone(data), name: '修訂航海士' },
  referenceCandidates: [],
  ...overrides,
})
const create = (id = 'wo_2'): ApprovedWorkOrder =>
  order({
    workOrderId: id,
    operation: 'createOfficer',
    targetOfficerId: null,
    baseDataVersion: null,
    baseSnapshot: null,
    portraitFileId: `cloud://portrait/${id}`,
    reviewedData: { ...structuredClone(data), name: `新航海士${id}` },
  })
const directory = () => {
  const dir = mkdtempSync(join(tmpdir(), 'uwo-maintenance-sync-'))
  directories.push(dir)
  for (const [name, value] of Object.entries(master()))
    writeFileSync(join(dir, `${name}.json`), JSON.stringify(value))
  return dir
}

// 模擬已具備可核實清單的發布器，缺檔情境另用空工程測試。
const publishedDirectory = () => {
  const dir = directory()
  mkdirSync(join(dir, 'data/assets'), { recursive: true })
  writeFileSync(join(dir, 'data/assets/cloudbase-manifest.json'), '測試清單')
  return dir
}

const portraitLoader = async (): Promise<Buffer> =>
  sharp({
    create: { width: 32, height: 24, channels: 4, background: { r: 18, g: 52, b: 86, alpha: 0.5 } },
  })
    .png()
    .toBuffer()

const sourceStyleData: MaintenanceOfficerData = {
  name: '既有來源航海士',
  rarityId: 'rarity_5',
  visualGradeId: 'grade_5',
  typeId: 'type_class_2',
  genderId: 'gender_f',
  jobId: 'job_jobchasT089',
  nationalityId: 'nationality_ctn_swe',
  languages: [{ languageId: 'language_lang70', level: 1 }],
  skills: [],
  recruitment: { cityIds: [], requirementId: null, requiredOfficerIds: [], note: null },
  portraitId: null,
  displayOrder: 1,
}

const sourceStyleMaster = (): MaintenanceMaster => ({
  officers: [
    {
      ...structuredClone(sourceStyleData),
      languages: sourceStyleData.languages.map((item) => ({ ...item })),
      skills: sourceStyleData.skills.map((item) => ({ ...item })),
      recruitment: {
        ...sourceStyleData.recruitment,
        cityIds: [...sourceStyleData.recruitment.cityIds],
        requiredOfficerIds: [...sourceStyleData.recruitment.requiredOfficerIds],
      },
      id: 'officer_chast089',
      sourceRefs: { voyageTw: 'chasT089' },
    },
  ],
  skills: [],
  dictionaries: Object.fromEntries(
    [
      ['rarities', ['rarity_5', '★★★★★']],
      ['types', ['type_class_2', '交易']],
      ['genders', ['gender_f', '女性']],
      ['jobs', ['job_jobchasT089', '北方的工藝家']],
      ['nationalities', ['nationality_ctn_swe', '瑞典']],
      ['languages', ['language_lang70', '瑞典語']],
      ['skillCategories', ['skill_category_trade', '貿易']],
    ].map(([group, [id, name]]) => [
      group,
      [{ id, name, displayOrder: 0, sourceRefs: { voyageTw: id } }],
    ]),
  ),
  dataset: {
    schemaVersion: '1.0.0',
    contentVersion: 'v1',
    updatedAt: '2026-09-01T00:00:00.000Z',
    sourceSnapshot: 'fixture',
    counts: { officers: 1, skills: 0, assets: 0, dictionaryItems: 7 },
  },
})

describe('核准工單純轉換', () => {
  it('新資料 ID 以維護來源前綴追蹤工單，不退化為數字序號', () => {
    const candidateOrder = create('wo_source_style')
    candidateOrder.reviewedData = {
      ...structuredClone(sourceStyleData),
      name: '新來源航海士',
      jobId: 'candidate_job',
      nationalityId: 'candidate_nationality',
      languages: [{ languageId: 'candidate_language', level: 1 }],
      skills: [
        {
          skillId: 'candidate_skill',
          kind: 'passive',
          sourceGroup: 'sk0',
          slot: 0,
          unlockLevel: 1,
          level: 1,
        },
      ],
    }
    candidateOrder.referenceCandidates = [
      {
        key: 'candidate_skill',
        kind: 'skill',
        name: '新來源技能',
        aliases: [],
        categoryId: 'skill_category_trade',
        description: '說明',
      },
      { key: 'candidate_job', kind: 'job', name: '新來源職業', aliases: [] },
      { key: 'candidate_language', kind: 'language', name: '新來源語言', aliases: [] },
      { key: 'candidate_nationality', kind: 'nationality', name: '新來源國籍', aliases: [] },
    ]

    const result = applyApprovedWorkOrders(sourceStyleMaster(), [candidateOrder])

    expect(result.officers[1]?.id).toBe('officer_wo_source_style')
    expect(result.skills[0]?.id).toBe('skill_wo_source_style_candidate_skill')
    expect(result.dictionaries.jobs?.[1]?.id).toBe('job_wo_source_style_candidate_job')
    expect(result.dictionaries.languages?.[1]?.id).toBe(
      'language_wo_source_style_candidate_language',
    )
    expect(result.dictionaries.nationalities?.[1]?.id).toBe(
      'nationality_wo_source_style_candidate_nationality',
    )
    expect(result.officers[1]?.id).not.toMatch(/_(?:1|2)$/)
  })

  it('以真實 data/master 樣本新增資料時保留來源式正式 ID', () => {
    const realMaster = Object.fromEntries(
      ['officers', 'skills', 'dictionaries', 'dataset'].map((name) => [
        name,
        JSON.parse(readFileSync(`data/master/${name}.json`, 'utf8')),
      ]),
    ) as unknown as MaintenanceMaster
    const sample = realMaster.officers[0]
    if (!sample) throw new Error('缺少真實航海士樣本')
    const { id: _id, sourceRefs: _sourceRefs, ...sampleData } = sample
    const newOrder = create('wo_real_master_sample')
    newOrder.reviewedData = { ...sampleData, name: '真實資料新增樣本' }

    const result = applyApprovedWorkOrders(realMaster, [newOrder])

    expect(result.officers.map((item) => item.id)).toContain('officer_chast089')
    expect(result.officers.find((item) => item.name === '真實資料新增樣本')).toMatchObject({
      id: 'officer_wo_real_master_sample',
      sourceRefs: { workOrderId: 'wo_real_master_sample' },
    })
  })

  it('修改航海士保留既有 ID 與來源，完整輸入保持不變', () => {
    const input = master()
    const before = structuredClone(input)
    const result = applyApprovedWorkOrders(input, [order()])
    expect(result.officers[0]).toMatchObject({
      id: 'officer_9',
      name: '修訂航海士',
      sourceRefs: { voyageTw: 'existing' },
    })
    expect(input).toEqual(before)
  })

  it('系統欄位由同步工具設定：修改保留既有值，新增分配下一個顯示排序', () => {
    const input = master()
    const update = order({
      reviewedData: {
        ...structuredClone(data),
        name: '修訂航海士',
        visualGradeId: 'grade_2',
        portraitId: '不應由工單寫入',
        displayOrder: 999,
      },
    })
    const createOrder = create('wo_system-fields')
    createOrder.reviewedData = {
      ...createOrder.reviewedData!,
      visualGradeId: 'grade_6',
      portraitId: '不應由工單寫入',
      displayOrder: 999,
    }
    const result = applyApprovedWorkOrders(input, [update, createOrder])
    expect(result.officers[0]).toMatchObject({
      visualGradeId: 'grade_6',
      portraitId: null,
      displayOrder: 1,
    })
    expect(result.officers[1]).toMatchObject({
      visualGradeId: 'grade_2',
      portraitId: null,
      displayOrder: 2,
    })
  })

  it('同步允許 kind 與 sourceGroup 依真實分類混合，不把來源組當成主被動規則', () => {
    const input = master()
    input.skills.push(
      {
        id: 'skill_navigation',
        name: '航海技能',
        categoryId: 'skill_category_1',
        description: '說明',
        levelInfo: '',
        iconId: null,
        sourceRefs: { voyageTw: 'skill-1' },
      },
      {
        id: 'skill_navigation_2',
        name: '航海技能二',
        categoryId: 'skill_category_1',
        description: '說明',
        levelInfo: '',
        iconId: null,
        sourceRefs: { voyageTw: 'skill-2' },
      },
    )
    const mixed = {
      ...structuredClone(data),
      skills: [
        {
          skillId: 'skill_navigation',
          kind: 'active' as const,
          sourceGroup: 'sk0' as const,
          slot: 0,
          unlockLevel: 1,
          level: 1,
        },
        {
          skillId: 'skill_navigation_2',
          kind: 'passive' as const,
          sourceGroup: 'sk2' as const,
          slot: 0,
          unlockLevel: 1,
          level: 1,
        },
      ],
    }
    const result = applyApprovedWorkOrders(input, [order({ reviewedData: mixed })])
    expect(result.officers[0]!.skills).toEqual(mixed.skills)
  })

  it.each([0, 10, 50])('拒絕把解鎖門檻值寫成維護工單的技能等級 %s', (level) => {
    const input = master()
    input.skills.push({
      id: 'skill_existing',
      name: '既有技能',
      categoryId: 'skill_category_1',
      description: '說明',
      levelInfo: '',
      iconId: null,
      sourceRefs: { voyageTw: 'skill-existing' },
    })
    const reviewedData = {
      ...structuredClone(data),
      skills: [
        {
          skillId: 'skill_existing',
          kind: 'passive' as const,
          sourceGroup: 'sk0' as const,
          slot: 0,
          unlockLevel: 50,
          level,
        },
      ],
    }

    expect(() => applyApprovedWorkOrders(input, [order({ reviewedData })])).toThrow(
      '技能槽位、類型或等級無效',
    )
  })

  it('拒絕把 sk2 醫術技能審核為被動技能', () => {
    const input = master()
    input.dictionaries.skillCategories!.push({
      id: 'skill_category_medicine',
      name: '醫術',
      displayOrder: 1,
      sourceRefs: { voyageTw: 'menuskt15' },
    })
    input.skills.push({
      id: 'skill_skill400441',
      name: '醫術：大規模',
      categoryId: 'skill_category_medicine',
      description: '恢復船員體力',
      levelInfo: '',
      iconId: null,
      sourceRefs: { voyageTw: 'skill400441' },
    })
    const reviewedData = {
      ...structuredClone(data),
      skills: [
        {
          skillId: 'skill_skill400441',
          kind: 'passive' as const,
          sourceGroup: 'sk2' as const,
          slot: 0,
          unlockLevel: 1,
          level: 1,
        },
      ],
    }

    expect(() => applyApprovedWorkOrders(input, [order({ reviewedData })])).toThrow(
      '技能類型與來源分類不符',
    )
  })

  it('同名相同候選技能只產生一次正式 ID 並回填各工單引用，輸入次序不影響輸出', () => {
    const candidate = {
      key: 'candidate_a',
      kind: 'skill' as const,
      name: '新技能',
      aliases: [],
      categoryId: 'skill_category_1',
      description: '技能效果',
      levelInfo: '等級一',
    }
    const a = create('wo_a')
    const b = create('wo_b')
    for (const item of [a, b]) {
      item.referenceCandidates = [candidate]
      item.reviewedData = {
        ...item.reviewedData!,
        skills: [
          {
            skillId: candidate.key,
            kind: 'passive',
            sourceGroup: 'sk0',
            slot: 0,
            unlockLevel: 1,
            level: 1,
          },
        ],
      }
    }
    const result = applyApprovedWorkOrders(master(), [b, a])
    expect(result.skills).toEqual([
      {
        id: 'skill_wo_a_candidate_a',
        name: '新技能',
        categoryId: 'skill_category_1',
        description: '技能效果',
        levelInfo: '等級一',
        iconId: null,
        sourceRefs: { workOrderId: 'wo_a:candidate_a' },
      },
    ])
    expect(result.officers.slice(1).map((item) => [item.id, item.skills[0]?.skillId])).toEqual([
      ['officer_wo_a', 'skill_wo_a_candidate_a'],
      ['officer_wo_b', 'skill_wo_a_candidate_a'],
    ])
    expect(applyApprovedWorkOrders(master(), [a, b])).toEqual(result)
  })

  it('候選職業、語言與國籍轉為正式 ID 並可由既有名稱重用 ID', () => {
    const item = create()
    item.referenceCandidates = [
      { key: 'job_new', kind: 'job', name: '新職業', aliases: [] },
      { key: 'lang_new', kind: 'language', name: '新語言', aliases: [] },
      { key: 'country', kind: 'nationality', name: 'nationality_1', aliases: [] },
    ]
    item.reviewedData = {
      ...item.reviewedData!,
      jobId: 'job_new',
      nationalityId: 'country',
      languages: [{ languageId: 'lang_new', level: 1 }],
    }
    const result = applyApprovedWorkOrders(master(), [item])
    expect(result.officers[1]).toMatchObject({
      jobId: 'job_wo_2_job_new',
      nationalityId: 'nationality_1',
      languages: [{ languageId: 'language_wo_2_lang_new', level: 1 }],
    })
    expect(result.dictionaries.nationalities).toHaveLength(1)
  })

  it.each([
    ['過期資料版本', () => order({ baseDataVersion: 'old' })],
    ['基準快照衝突', () => order({ baseSnapshot: { ...data, name: '不同快照' } })],
    ['未核准工單', () => order({ status: 'pendingReview' })],
    ['同名航海士', () => ({ ...create(), reviewedData: data })],
    [
      '非法欄位',
      () => order({ reviewedData: { ...data, unexpected: true } as MaintenanceOfficerData }),
    ],
    ['不存在引用', () => order({ reviewedData: { ...data, jobId: 'missing' } })],
  ])('%s 時拒絕整批轉換', (_label, makeOrder) => {
    expect(() => applyApprovedWorkOrders(master(), [makeOrder()])).toThrow()
  })

  it('拒絕既有正式 ID 衝突、重複工單與同時修改同一航海士', () => {
    const input = master()
    input.officers.push(structuredClone(input.officers[0]!))
    expect(() => applyApprovedWorkOrders(input, [order()])).toThrow(/ID/)
    expect(() => applyApprovedWorkOrders(master(), [order(), order()])).toThrow(/工單/)
    expect(() =>
      applyApprovedWorkOrders(master(), [order(), order({ workOrderId: 'wo_other' })]),
    ).toThrow(/目標/)
  })

  it('相同候選名稱效果不一致或別名指向多個正式項目時拒絕', () => {
    const a = create('wo_a')
    a.referenceCandidates = [
      {
        key: 'a',
        kind: 'skill',
        name: '重名',
        aliases: [],
        categoryId: 'skill_category_1',
        description: '效果一',
      },
    ]
    const b = create('wo_b')
    b.referenceCandidates = [{ ...a.referenceCandidates[0]!, description: '效果二' }]
    expect(() => applyApprovedWorkOrders(master(), [a, b])).toThrow(/衝突/)
    const input = master()
    input.dictionaries.jobs!.push({
      id: 'job_2',
      name: '第二職業',
      displayOrder: 1,
      sourceRefs: { voyageTw: '2' },
    })
    a.referenceCandidates = [{ key: 'a', kind: 'job', name: 'job_1', aliases: ['第二職業'] }]
    expect(() => applyApprovedWorkOrders(input, [a])).toThrow(/衝突/)
  })

  it('版本由實際結果確定，計數更新且空工單不改版本', () => {
    const input = master()
    expect(applyApprovedWorkOrders(input, [])).toEqual(input)
    const result = applyApprovedWorkOrders(input, [create()])
    expect(result.dataset.contentVersion).not.toBe('v1')
    expect(result.dataset.counts.officers).toBe(2)
    expect(result.dataset.updatedAt).toBe('2026-09-09T00:00:00.000Z')
  })

  it('本地已同步但仍待發布的同一批工單重跑保留 ID、計數與版本', () => {
    const orders = [order(), create()]
    orders[1]!.updatedAt = '2026-09-08T00:00:00.000Z'
    const first = applyApprovedWorkOrders(master(), orders)
    expect(applyApprovedWorkOrders(first, orders)).toEqual(first)
    expect(applyApprovedWorkOrders(first, [orders[1]!])).toEqual(first)
  })

  it('工單來源必須唯一且不能與快照來源混用', () => {
    const input = master()
    input.officers[0]!.sourceRefs = { voyageTw: 'existing', workOrderId: 'wo_fake' } as never
    expect(() => applyApprovedWorkOrders(input, [])).toThrow(/schema/)
  })

  it('同步保留完整正式 master 的既有 ID，校驗不要求修改既有審計 metadata', () => {
    const input = Object.fromEntries(
      ['officers', 'skills', 'dictionaries', 'dataset'].map((name) => [
        name,
        JSON.parse(readFileSync(`data/master/${name}.json`, 'utf8')),
      ]),
    ) as unknown as MaintenanceMaster
    const before = input.officers.map((item) => item.id)
    expect(applyApprovedWorkOrders(input, []).officers.map((item) => item.id)).toEqual(before)
  })
})

describe('同步寫入與發布門禁', () => {
  it.each(['已有圖片', '原本缺檔'])(
    '等待第一張頭像期間手工更新第二張（%s），首次落盤前停止，原件留在原位',
    async (mode) => {
      const dir = publishedDirectory()
      const staging = join(dir, 'data/assets/staging')
      mkdirSync(staging, { recursive: true })
      const first = join(staging, 'officer_9.png')
      const second = join(staging, 'officer_wo_2.png')
      writeFileSync(first, 'A')
      if (mode === '已有圖片') writeFileSync(second, 'A')
      const publish = vi.fn(),
        invoke = vi.fn(accepted)
      const loader = vi.fn(async () => {
        writeFileSync(second, '人工修改')
        return portraitLoader()
      })
      await expect(
        runMaintenanceSync({
          masterDir: dir,
          syncToken: 'fixture',
          approved: [order({ portraitFileId: 'cloud://sample/one' }), create()],
          portraitLoader: loader,
          publish,
          invoke,
          runGate: () => {},
        }),
      ).rejects.toThrow(/暫存區|外部變更/)
      expect(publish).not.toHaveBeenCalled()
      expect(invoke).not.toHaveBeenCalled()
      expect(readFileSync(first, 'utf8')).toBe('A')
      expect(readFileSync(second, 'utf8')).toBe('人工修改')
      expect(existsSync(join(dir, '.maintenance-sync.lock'))).toBe(false)
    },
  )

  it('僅一張既有頭像在下載期間被同名覆寫，必須停止且不抹除人工內容', async () => {
    const dir = publishedDirectory()
    const staging = join(dir, 'data/assets/staging')
    mkdirSync(staging, { recursive: true })
    const file = join(staging, 'officer_9.png')
    writeFileSync(file, 'A')
    const gate = vi.fn()
    await expect(
      runMaintenanceSync({
        masterDir: dir,
        approved: [order({ portraitFileId: 'cloud://sample/one' })],
        portraitLoader: async () => {
          writeFileSync(file, 'B')
          return portraitLoader()
        },
        runGate: gate,
      }),
    ).rejects.toThrow(/暫存區|外部變更/)
    expect(readFileSync(file, 'utf8')).toBe('B')
    expect(gate).not.toHaveBeenCalled()
  })

  it('新單的舊版基準不擋住已發布舊單的補標，續辦後新單仍需獨立核對衝突', async () => {
    const dir = publishedDirectory()
    const m = master()
    const next = { ...structuredClone(data), name: '第二航海士', displayOrder: 2 }
    m.officers.push({
      ...structuredClone(m.officers[0]!),
      name: next.name,
      displayOrder: 2,
      id: 'officer_10',
      sourceRefs: { voyageTw: 'second' },
    })
    m.dataset.counts.officers = 2
    for (const [name, value] of Object.entries(m))
      writeFileSync(join(dir, name + '.json'), JSON.stringify(value))
    const one = order()
    const two = order({
      workOrderId: 'wo_2',
      targetOfficerId: 'officer_10',
      baseSnapshot: next,
      reviewedData: { ...next, name: '第二修訂' },
    })
    let approvals = [one]
    const events: string[] = []
    const run = () =>
      runMaintenanceSync({
        masterDir: dir,
        syncToken: 'fixture',
        runGate: () => {},
        publish: () => {
          events.push('發布')
        },
        invoke: (payload) => {
          if (payload.action === 'listApprovedForSync') return { ok: true, data: approvals }
          events.push('標記 ' + payload.workOrderId)
          if (events.length === 2) throw Error('回寫中斷')
          return accepted(payload)
        },
      })
    await expect(run()).rejects.toThrow('回寫中斷')
    approvals = [one, two, two]
    await expect(run()).rejects.toThrow(/工單/)
    approvals = [two, one]
    await expect(run()).resolves.toMatchObject({ published: ['wo_1'], deferred: ['wo_2'] })
    approvals = [two]
    await expect(run()).rejects.toThrow(/基準資料版本或快照衝突/)
    expect(events).toEqual(['發布', '標記 wo_1', '標記 wo_1'])
  })

  it('未確認的舊版發佈不能因後續工單改變主資料版本而重新送出', async () => {
    const dir = publishedDirectory()
    const first = order({
      reviewedData: structuredClone(data),
      portraitFileId: 'cloud://sample/one',
    })
    const publish = vi.fn(() => {
      faults.before = (method, file) => {
        if (method === 'writeFileSync' && file.endsWith('.ok')) throw Error('回執無法落盤')
      }
    })
    const invoke = vi.fn(accepted)
    const options = {
      masterDir: dir,
      syncToken: 'fixture',
      portraitLoader,
      runGate: () => {},
      publish,
      invoke,
    }
    await expect(runMaintenanceSync({ ...options, approved: [first] })).rejects.toThrow(
      '回執無法落盤',
    )
    faults.before = undefined
    await expect(runMaintenanceSync({ ...options, approved: [first, create()] })).rejects.toThrow(
      /待確認/,
    )
    expect(publish).toHaveBeenCalledOnce()
    expect(invoke).not.toHaveBeenCalled()
  })
  it.each(['同版本純頭像', '新版主資料'])(
    '先補標已發佈的舊單，再處理新加入的%s工單',
    async (mode) => {
      const dir = publishedDirectory()
      const m = master()
      const next = { ...structuredClone(data), name: '第二航海士', displayOrder: 2 }
      m.officers.push({
        ...structuredClone(m.officers[0]!),
        id: 'officer_10',
        name: next.name,
        displayOrder: next.displayOrder,
        sourceRefs: { voyageTw: 'second' },
      })
      m.dataset.counts.officers = 2
      for (const [name, value] of Object.entries(m))
        writeFileSync(join(dir, name + '.json'), JSON.stringify(value))
      const manifest = join(dir, 'data/assets/cloudbase-manifest.json')
      const first = order({
        reviewedData: structuredClone(data),
        portraitFileId: 'cloud://sample/one',
      })
      const second = order({
        workOrderId: 'wo_2',
        targetOfficerId: 'officer_10',
        baseSnapshot: next,
        reviewedData: mode === '同版本純頭像' ? next : { ...next, name: '第二航海士修正' },
        portraitFileId: 'cloud://sample/two',
      })
      let approvals = [first]
      const events: string[] = []
      let lost = true
      const loader = vi.fn(portraitLoader)
      const run = () =>
        runMaintenanceSync({
          masterDir: dir,
          syncToken: 'fixture',
          portraitLoader: loader,
          runGate: () => {},
          publish: async (_version, _id, guard) => {
            const bytes = events.length ? 'C' : 'B'
            events.push('publish ' + bytes)
            writeFileSync(manifest, bytes)
            guard.installed(createHash('sha256').update(bytes).digest('hex'))
          },
          invoke: (payload) => {
            if (payload.action === 'listApprovedForSync') return { ok: true, data: approvals }
            events.push('mark ' + payload.workOrderId)
            if (lost) {
              lost = false
              throw Error('回寫中斷')
            }
            return accepted(payload)
          },
        })
      await expect(run()).rejects.toThrow('回寫中斷')
      approvals = [first, second]
      expect(await run()).toMatchObject({ published: ['wo_1'], deferred: ['wo_2'] })
      expect(readFileSync(manifest, 'utf8')).toBe('B')
      expect(loader).toHaveBeenCalledOnce()
      approvals = [second]
      expect(await run()).toMatchObject({ published: ['wo_2'] })
      expect(events).toEqual(['publish B', 'mark wo_1', 'mark wo_1', 'publish C', 'mark wo_2'])
      expect(loader).toHaveBeenCalledTimes(2)
      expect(readFileSync(manifest, 'utf8')).toBe('C')
    },
  )

  it('確認發布回執完整且 pending 內容相符後，才可清掉殘留並補標', async () => {
    const dir = publishedDirectory()
    const publish = vi.fn(() => {
      faults.before = (method, path) => {
        if (method === 'unlinkSync' && path.endsWith('.pending')) throw Error('回執清理中斷')
      }
    })
    const invoke = vi.fn(accepted)
    const opts = {
      masterDir: dir,
      syncToken: 'fixture',
      approved: [order()],
      publish,
      invoke,
      runGate: () => {},
    }
    await expect(runMaintenanceSync(opts)).rejects.toThrow('回執清理中斷')
    faults.before = undefined
    const folder = join(dir, 'artifacts/maintenance-sync')
    const file = join(
      folder,
      readdirSync(folder).find((n) => n.endsWith('.pending'))!,
    )
    const key = readFileSync(file, 'utf8')
    writeFileSync(file, '人工作業')
    await expect(runMaintenanceSync(opts)).rejects.toThrow(/回執/)
    expect(readFileSync(file, 'utf8')).toBe('人工作業')
    expect(invoke).not.toHaveBeenCalled()
    writeFileSync(file, key)
    await expect(runMaintenanceSync(opts)).resolves.toMatchObject({ published: ['wo_1'] })
    expect(existsSync(file)).toBe(false)
    expect(publish).toHaveBeenCalledOnce()
  })
  it.each(['相同清單', '遭退回舊版', '只剩舊回執', '清單不見'])(
    '未更動資料版本的頭像發布在標記前中斷，%s 時必須核對收到的那一份清單',
    async (mode) => {
      const dir = directory()
      const manifest = join(dir, 'data/assets/cloudbase-manifest.json')
      mkdirSync(join(dir, 'data/assets'), { recursive: true })
      writeFileSync(manifest, 'A')
      const item = order({
        reviewedData: structuredClone(data),
        portraitFileId: 'cloud://sample/replacement',
      })
      const loader = vi.fn(portraitLoader)
      let marks = 0,
        releases = 0
      const retry = () =>
        runMaintenanceSync({
          masterDir: dir,
          syncToken: 'fixture',
          runGate: () => {},
          portraitLoader: loader,
          publish: async (_version, _id, guard) => {
            releases++
            writeFileSync(manifest, 'B')
            guard.installed(createHash('sha256').update('B').digest('hex'))
          },
          invoke: (payload) => {
            if (payload.action === 'listApprovedForSync') return { ok: true, data: [item] }
            if (++marks === 1) throw Error('回寫中斷')
            return accepted(payload)
          },
        })
      await expect(retry()).rejects.toThrow('回寫中斷')
      expect(JSON.parse(readFileSync(join(dir, 'dataset.json'), 'utf8')).contentVersion).toBe('v1')
      const receipts = join(dir, 'artifacts/maintenance-sync')
      const logged = readdirSync(receipts).find((name) => name.endsWith('.ok'))!
      if (mode === '遭退回舊版') writeFileSync(manifest, 'A')
      if (mode === '只剩舊回執') writeFileSync(join(receipts, logged), logged.slice(0, -3))
      if (mode === '清單不見') rmSync(manifest)
      if (mode === '相同清單') {
        await expect(retry()).resolves.toMatchObject({ published: ['wo_1'] })
      } else {
        await expect(retry()).rejects.toThrow(/清單|回執/)
        expect(marks).toBe(1)
        expect(existsSync(join(receipts, logged))).toBe(true)
        if (mode === '遭退回舊版') {
          writeFileSync(manifest, 'B')
          await expect(retry()).resolves.toMatchObject({ published: ['wo_1'] })
        }
      }
      expect(loader).toHaveBeenCalledOnce()
      expect(releases).toBe(1)
    },
  )
  it('回退保留無法判定來源的暫存區變更，不能刪掉其他人的新檔', async () => {
    const dir = directory()
    const staging = join(dir, 'data/assets/staging')
    mkdirSync(staging, { recursive: true })
    writeFileSync(join(staging, 'unrelated.png'), 'A')
    const before = readFileSync(join(dir, 'officers.json'))
    const issue = await runMaintenanceSync({
      masterDir: dir,
      approved: [order()],
      runGate: (gate) => {
        if (gate === 'data:check') {
          writeFileSync(join(staging, 'unrelated.png'), 'B')
          writeFileSync(join(staging, 'new.png'), 'C')
          throw Error('門禁中斷')
        }
      },
    }).catch((e) => e as Error)
    expect(issue).toBeInstanceOf(Error)
    expect((issue as Error).message).toContain('門禁中斷')
    expect(readFileSync(join(dir, 'officers.json'))).toEqual(before)
    expect(existsSync(join(dir, '.maintenance-sync.lock'))).toBe(false)
    const logs = join(dir, 'artifacts/maintenance-sync')
    const saved = readdirSync(logs).find((p) => p.startsWith('rollback-'))!
    expect((issue as Error).message).toContain(saved)
    const plan = JSON.parse(readFileSync(join(logs, saved, 'plan.json'), 'utf8'))
    const entry = plan.entries.findIndex((p: { path: string }) => p.path === 'data/assets/staging')
    expect(entry).toBeGreaterThanOrEqual(0)
    const folder = join(logs, saved, 'displaced-' + entry)
    expect(readFileSync(join(folder, 'unrelated.png'), 'utf8')).toBe('B')
    expect(readFileSync(join(folder, 'new.png'), 'utf8')).toBe('C')
    expect(readFileSync(join(staging, 'unrelated.png'), 'utf8')).toBe('A')
    await runMaintenanceSync({ masterDir: dir, approved: [order()], runGate: () => {} })
    expect(readFileSync(join(folder, 'new.png'), 'utf8')).toBe('C')
  })

  it('沒有可核實的清單，不能把模擬發布成功當成可標記', async () => {
    const dir = directory()
    const invoke = vi.fn(accepted)
    await expect(
      runMaintenanceSync({
        masterDir: dir,
        syncToken: 'fixture',
        approved: [order()],
        runGate: () => {},
        publish: () => {},
        invoke,
      }),
    ).rejects.toThrow(/清單/)
    expect(invoke).not.toHaveBeenCalled()
  })
  it.each(['外部變更', '本次成功換入', '成功後又遭外部修改', '子程序交接前變更'])(
    '發布清單%s遇到門禁故障時只能撤回本次已確認的替換',
    async (mode) => {
      const dir = directory()
      mkdirSync(join(dir, 'data/assets'), { recursive: true })
      const file = join(dir, 'data/assets/cloudbase-manifest.json')
      writeFileSync(file, 'A')
      await expect(
        runMaintenanceSync({
          masterDir: dir,
          approved: [order()],
          syncToken: 'fixture',
          invoke: accepted,
          publish: async (_version, _id, guard) => {
            if (mode === '外部變更') {
              writeFileSync(file, 'B')
              throw Error('原清單已變更')
            }
            writeFileSync(file, 'C')
            if (mode === '子程序交接前變更') writeFileSync(file, 'D')
            guard.installed(createHash('sha256').update('C').digest('hex'))
            if (mode === '成功後又遭外部修改') writeFileSync(file, 'D')
          },
          runGate: (gate) => {
            if (gate === 'verify') throw Error('門禁失敗')
          },
        }),
      ).rejects.toThrow()
      expect(readFileSync(file, 'utf8')).toBe(
        mode === '外部變更' ? 'B' : mode === '本次成功換入' ? 'A' : 'D',
      )
      expect(existsSync(join(dir, '.maintenance-sync-recovery'))).toBe(mode !== '本次成功換入')
    },
  )

  it('複製產物途中發生人工編輯，先前讀取的主資料不能覆蓋新內容', async () => {
    const dir = directory(),
      path = join(dir, 'dictionaries.json'),
      generated = join(dir, 'gen')
    mkdirSync(generated)
    const changed = readFileSync(path, 'utf8').replace(
      'language_1","displayOrder',
      '編輯後","displayOrder',
    )
    expect(changed).toContain('編輯後')
    faults.before = (method, src) => {
      if (method === 'cpSync' && src === generated) writeFileSync(path, changed)
    }
    const publish = vi.fn()
    await expect(
      runMaintenanceSync({
        masterDir: dir,
        rollbackPaths: [generated],
        approved: [order()],
        syncToken: 'fixture',
        invoke: accepted,
        publish,
        runGate: () => {},
      }),
    ).rejects.toThrow(/外部變更/)
    expect(readFileSync(path, 'utf8')).toBe(changed)
    expect(publish).not.toHaveBeenCalled()
  })
  it('正式維護發布拒絕清單或資料來源指向回復範圍之外，未發出任何命令', async () => {
    const call = vi.fn()
    vi.stubEnv('CLOUDBASE_ASSET_MANIFEST_PATH', 'alternative.json')
    try {
      await expect(runMaintenanceRelease('renew', call)).rejects.toThrow(/清單|範圍/)
      expect(call).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  })
  it.each(['寫入前', '載入失敗', '門禁期間'])(
    '%s 發生外部編輯，不得回復未替換檔案或覆蓋新內容',
    async (stage) => {
      const dir = directory(),
        skills = join(dir, 'skills.json'),
        officers = join(dir, 'officers.json')
      const original = readFileSync(officers, 'utf8')
      const changed = readFileSync(skills, 'utf8') + '\n'
      const publish = vi.fn()
      const options = {
        masterDir: dir,
        approved: [create()],
        publish,
        syncToken: 'mock',
        invoke: accepted,
        portraitLoader: async () => {
          if (stage !== '門禁期間') writeFileSync(skills, changed)
          if (stage === '載入失敗') throw Error('載入失敗')
          return portraitLoader()
        },
        runGate: (gate: string) => {
          if (gate === 'data:check' && stage === '門禁期間')
            writeFileSync(officers, original + '\n')
        },
      }
      await expect(runMaintenanceSync(options)).rejects.toThrow(/變更|載入失敗|外部/)
      expect(publish).not.toHaveBeenCalled()
      expect(readFileSync(officers, 'utf8')).toBe(stage === '門禁期間' ? original + '\n' : original)
      if (stage !== '門禁期間') expect(readFileSync(skills, 'utf8')).toBe(changed)
      else expect(existsSync(join(dir, '.maintenance-sync-recovery', 'plan.json'))).toBe(true)
    },
  )
  it('既有回執不因存在性查詢誤報而重複發布或重複回寫', async () => {
    const dir = publishedDirectory(),
      publish = vi.fn(),
      invoke = vi.fn(accepted)
    const opts = {
      masterDir: dir,
      approved: [order()],
      syncToken: 'fixture',
      publish,
      invoke,
      runGate: () => {},
    }
    await runMaintenanceSync(opts)
    const log = join(dir, 'artifacts/maintenance-sync')
    for (const name of readdirSync(log)) {
      faults.missingOnce = join(log, name)
      await runMaintenanceSync(opts)
      faults.missingOnce = ''
    }
    expect(publish).toHaveBeenCalledOnce()
    expect(invoke).toHaveBeenCalledOnce()
  })

  it('已存在的產物不可因一次讀取異常誤認為新增檔案後移除', async () => {
    const dir = directory(),
      target = join(dir, 'original.js')
    writeFileSync(target, '不能遺失')
    faults.missingOnce = target
    const gate = vi.fn(() => {
      throw Error('故障')
    })
    await expect(
      runMaintenanceSync({
        masterDir: dir,
        approved: [order()],
        runGate: gate,
        rollbackPaths: [target],
      }),
    ).rejects.toThrow()
    expect(readFileSync(target, 'utf8')).toBe('不能遺失')
    expect(gate).not.toHaveBeenCalled()
  })
  it.each(['lstatSync', 'unlinkSync'])(
    '釋放本次鎖遇到一次性 %s 錯誤時重新核實後釋放',
    async (io) => {
      const dir = directory(),
        lock = join(dir, '.maintenance-sync.lock')
      const run = runMaintenanceSync({
        masterDir: dir,
        approved: [order()],
        runGate: (gate) => {
          if (gate === 'verify')
            faults.before = (method, path) => {
              if (method === io && lock === path) {
                faults.before = undefined
                throw Error('清理失敗')
              }
            }
        },
      })
      await expect(run).rejects.toThrow('清理失敗')
      expect(existsSync(lock)).toBe(false)
    },
  )
  it('重試釋放前遇到替換鎖必須保留其他執行者的檔案', async () => {
    const dir = directory(),
      lock = join(dir, '.maintenance-sync.lock')
    const run = runMaintenanceSync({
      masterDir: dir,
      approved: [order()],
      runGate: (gate) => {
        if (gate === 'verify')
          faults.before = (method, path) => {
            if (method === 'unlinkSync' && lock === path) {
              faults.before = undefined
              rmSync(lock)
              writeFileSync(lock, '其他工作者')
              throw Error('釋放失敗')
            }
          }
      },
    })
    await expect(run).rejects.toThrow()
    expect(readFileSync(lock, 'utf8')).toBe('其他工作者')
  })
  it('發布成功但寫回執中斷時停止重發，要求核實版本', async () => {
    const dir = publishedDirectory(),
      publish = vi.fn(() => {
        faults.before = (method, src, dst) => {
          if (
            (method === 'writeFileSync' && src.endsWith('.ok')) ||
            (method === 'renameSync' && dst.endsWith('.ok'))
          )
            throw Error('寫盤中斷')
        }
      })
    const options = {
      masterDir: dir,
      approved: [order()],
      publish,
      syncToken: 'fixture',
      invoke: accepted,
      runGate: () => {},
    }
    await expect(runMaintenanceSync(options)).rejects.toThrow('寫盤中斷')
    faults.before = undefined
    await expect(runMaintenanceSync(options)).rejects.toThrow(/核對/)
    expect(publish).toHaveBeenCalledOnce()
  })
  it('只有 published 狀態不足以確認工單編號和資料集', async () => {
    const dir = publishedDirectory()
    await expect(
      runMaintenanceSync({
        masterDir: dir,
        approved: [order()],
        publish: () => {},
        syncToken: 'fixture',
        invoke: () => ({ ok: true, data: { status: 'published' } }),
        runGate: () => {},
      }),
    ).rejects.toThrow(/回執/)
  })
  it('純頭像維護也必須檢核本地樣本，未完成不能報成功', async () => {
    const dir = directory()
    await expect(
      runMaintenanceSync({
        masterDir: dir,
        approved: [order({ reviewedData: structuredClone(data), portraitFileId: 'fixture' })],
        runGate: () => {},
        portraitLoader: async () => {
          throw Error('無法準備頭像')
        },
      }),
    ).rejects.toThrow('無法準備頭像')
  })
  it('鎖已取得但首次查檔失敗，只釋放自己的鎖', async () => {
    const dir = directory()
    faults.before = (method) => {
      if (method === 'fstatSync') {
        faults.before = undefined
        throw Error('控制代碼讀取失敗')
      }
    }
    await expect(
      runMaintenanceSync({ masterDir: dir, approved: [order()], runGate: () => {} }),
    ).rejects.toThrow('控制代碼讀取失敗')
    expect(existsSync(join(dir, '.maintenance-sync.lock'))).toBe(false)
  })

  it.each(['回包遺失', '回執寫盤失敗'])(
    '%s 時保留待確認狀態，靜態清單重跑不可重送',
    async (mode) => {
      const dir = publishedDirectory(),
        published = vi.fn()
      const invoke = vi.fn((payload: Record<string, unknown>) => {
        if (mode === '回包遺失') throw Error('連線中斷')
        faults.before = (method, src, dst) => {
          if (
            (method === 'writeFileSync' && src.endsWith('.ok')) ||
            (method === 'renameSync' && dst.endsWith('.ok'))
          )
            throw Error('原件保留')
        }
        return accepted(payload)
      })
      const opts = {
        masterDir: dir,
        approved: [order()],
        syncToken: 'fixture',
        runGate: () => {},
        publish: published,
        invoke,
      }
      await expect(runMaintenanceSync(opts)).rejects.toThrow()
      faults.before = undefined
      await expect(runMaintenanceSync(opts)).rejects.toThrow(/待確認|核對/)
      expect(invoke).toHaveBeenCalledOnce()
      expect(published).toHaveBeenCalledOnce()
    },
  )
  it('暫存檔被截短時中止並還原主資料，失敗後可重新取得本次鎖', async () => {
    const dir = directory(),
      before = readFileSync(join(dir, 'officers.json'))
    const gate = vi.fn()
    faults.before = (method, from) => {
      if (method === 'renameSync' && from.endsWith('stage-0')) writeFileSync(from, '{}')
    }
    await expect(
      runMaintenanceSync({ masterDir: dir, approved: [order()], runGate: gate }),
    ).rejects.toThrow(/寫入|核對/)
    faults.before = undefined
    expect(readFileSync(join(dir, 'officers.json'))).toEqual(before)
    expect(gate).not.toHaveBeenCalled()
    expect(existsSync(join(dir, '.maintenance-sync.lock'))).toBe(false)
  })

  it('回寫回執指向不同工單時拒絕記為成功，重試只補標記', async () => {
    const dir = publishedDirectory(),
      publish = vi.fn()
    const options = {
      masterDir: dir,
      approved: [order()],
      syncToken: 'secret',
      publish,
      runGate: () => {},
    }
    await expect(
      runMaintenanceSync({
        ...options,
        invoke: () => ({ ok: true, data: { status: 'published', workOrderId: 'another' } }),
      }),
    ).rejects.toThrow(/回執/)
    const result = await runMaintenanceSync({
      ...options,
      approved: undefined,
      invoke: (payload) =>
        payload.action === 'listApprovedForSync'
          ? { ok: true, data: [order()] }
          : accepted(payload),
    })
    expect(publish).toHaveBeenCalledOnce()
    expect(result.published).toEqual(['wo_1'])
  })

  it('已確認的同一版本不重複發佈或標記，僅完成本機驗證仍須實際發佈', async () => {
    const dir = publishedDirectory(),
      events: string[] = []
    const options = { masterDir: dir, approved: [order()], runGate: () => {}, rollbackPaths: [] }
    await runMaintenanceSync(options)
    const retry = {
      ...options,
      syncToken: 'fixture',
      publish: () => {
        events.push('publish')
      },
      invoke: (payload: Record<string, unknown>) => {
        events.push('mark')
        return accepted(payload)
      },
    }
    await runMaintenanceSync(retry)
    await runMaintenanceSync(retry)
    expect(events).toEqual(['publish', 'mark'])
  })

  it.each(['暫存寫入', '第二次替換', '清理快照'] as const)(
    '%s 失敗時鎖能釋放，不會誤報成功或重複標記',
    async (mode) => {
      const dir = publishedDirectory(),
        original = readFileSync(join(dir, 'officers.json'))
      let marked = 0,
        attempts = 0
      faults.before = (name, source) => {
        if (mode === '暫存寫入' && name === 'writeFileSync' && source.endsWith('stage-0'))
          throw Error(mode)
        if (
          mode === '第二次替換' &&
          name === 'renameSync' &&
          source.includes('stage-') &&
          ++attempts === 2
        )
          throw Error(mode)
        if (
          mode === '清理快照' &&
          name === 'rmSync' &&
          source.endsWith('.maintenance-sync-recovery')
        )
          throw Error(mode)
      }
      const options = {
        masterDir: dir,
        approved: [order()],
        syncToken: 'fixture',
        runGate: () => {},
        publish: () => {},
        invoke: (payload: Record<string, unknown>) => {
          marked++
          return accepted(payload)
        },
      }
      await expect(runMaintenanceSync(options)).rejects.toThrow(mode)
      faults.before = undefined
      expect(existsSync(join(dir, '.maintenance-sync.lock'))).toBe(false)
      expect(marked).toBe(mode === '清理快照' ? 1 : 0)
      if (mode !== '清理快照') expect(readFileSync(join(dir, 'officers.json'))).toEqual(original)
      else {
        await expect(runMaintenanceSync(options)).rejects.toThrow(/待復原/)
        expect(marked).toBe(1)
      }
    },
  )
  it('製作快照遇到複製錯誤時釋放本次鎖，原件未改且能重試，不碰另一個工作者的鎖', async () => {
    const dir = directory(),
      output = join(dir, 'output')
    mkdirSync(output)
    writeFileSync(join(output, 'a'), '原件')
    const opts = { masterDir: dir, approved: [order()], runGate: () => {}, rollbackPaths: [output] }
    const lock = join(dir, '.maintenance-sync.lock')
    writeFileSync(lock, '別人的鎖')
    await expect(runMaintenanceSync(opts)).rejects.toThrow(/EEXIST|同步中/)
    expect(readFileSync(lock, 'utf8')).toBe('別人的鎖')
    rmSync(lock)
    faults.before = (method, src) => {
      if (method === 'cpSync' && src === output) throw Error('快照空間不足')
    }
    await expect(runMaintenanceSync(opts)).rejects.toThrow('快照空間不足')
    faults.before = undefined
    expect(existsSync(lock)).toBe(false)
    expect(readFileSync(join(output, 'a'), 'utf8')).toBe('原件')
    expect(readFileSync(join(dir, 'officers.json'), 'utf8')).toBe(JSON.stringify(master().officers))
    await expect(runMaintenanceSync(opts)).resolves.toMatchObject({ published: [] })
  })
  it('回復一項失敗仍復原其他產物及主資料，保留可用副本和原始失敗，後續不得覆蓋待救援資料', async () => {
    const dir = directory(),
      first = join(dir, 'first'),
      last = join(dir, 'last')
    mkdirSync(first)
    writeFileSync(join(first, 'original.js'), '原生成')
    writeFileSync(last, '原素材')
    const before = readFileSync(join(dir, 'officers.json'))
    const options = {
      masterDir: dir,
      approved: [order()],
      rollbackPaths: [first, last],
      runGate: (name: string) => {
        if (name === 'verify') {
          writeFileSync(join(first, 'original.js'), '異動')
          writeFileSync(last, '異動')
          faults.before = (method, src) => {
            if (method === 'cpSync' && src !== first) throw Error('模擬回復佔用')
          }
          throw Error('完整門禁失敗')
        }
      },
    }
    const error = await runMaintenanceSync(options).catch((e) => e as Error)
    faults.before = undefined
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain('完整門禁失敗')
    expect((error as Error).message).toContain('模擬回復佔用')
    expect(readFileSync(last, 'utf8')).toBe('原素材')
    expect(readFileSync(join(dir, 'officers.json'))).toEqual(before)
    expect(existsSync(join(dir, '.maintenance-sync.lock'))).toBe(false)
    const recovery = join(dir, '.maintenance-sync-recovery')
    const manifest = JSON.parse(readFileSync(join(recovery, 'plan.json'), 'utf8'))
    const entry = manifest.entries.find((item: { path: string }) => item.path === 'first')
    expect(readFileSync(join(recovery, entry.backup, 'original.js'), 'utf8')).toBe('原生成')
    expect(readFileSync(join(recovery, 'RECOVERY.md'), 'utf8')).toContain('first')
    await expect(runMaintenanceSync({ ...options, runGate: () => {} })).rejects.toThrow(/復原|回復/)
    expect(readFileSync(join(recovery, entry.backup, 'original.js'), 'utf8')).toBe('原生成')
  })

  it('schema 或引用失敗不寫入任一 master 檔案', async () => {
    for (const patch of [{ jobId: 'missing' }, { displayOrder: 'bad' }]) {
      const dir = directory()
      const before = readdirSync(dir).map((name) => [name, readFileSync(join(dir, name), 'utf8')])
      await expect(
        runMaintenanceSync({
          masterDir: dir,
          approved: [order({ reviewedData: { ...data, ...patch } as MaintenanceOfficerData })],
        }),
      ).rejects.toThrow()
      expect(readdirSync(dir).map((name) => [name, readFileSync(join(dir, name), 'utf8')])).toEqual(
        before,
      )
    }
  })

  it('生成或資產門禁失敗時回復 staging 與 generated 中間結果', async () => {
    const dir = directory()
    const stagingDir = join(dir, 'staging')
    const generatedDir = join(dir, 'generated')
    mkdirSync(stagingDir, { recursive: true })
    mkdirSync(generatedDir, { recursive: true })
    writeFileSync(join(stagingDir, 'existing.png'), 'before')
    writeFileSync(join(generatedDir, 'existing.js'), 'before')

    await expect(
      runMaintenanceSync({
        masterDir: dir,
        approved: [order()],
        runGate: async (name) => {
          if (name === 'data:generate') writeFileSync(join(generatedDir, 'partial.js'), 'partial')
          if (name === 'verify') {
            writeFileSync(join(stagingDir, 'partial.png'), 'partial')
            throw new Error('門禁失敗')
          }
        },
        assetStagingDir: stagingDir,
        rollbackPaths: [stagingDir, generatedDir],
      }),
    ).rejects.toThrow(/門禁失敗/)

    expect(readdirSync(stagingDir).sort()).toEqual(['existing.png'])
    expect(readdirSync(generatedDir).sort()).toEqual(['existing.js'])
    expect(readFileSync(join(stagingDir, 'existing.png'), 'utf8')).toBe('before')
    expect(readFileSync(join(generatedDir, 'existing.js'), 'utf8')).toBe('before')
  })

  it('依序完成 data:check、生成、資產檢查與發布後，才以相同版本及工單 revision 標記發布', async () => {
    const dir = publishedDirectory()
    const events: string[] = []
    let publishedVersion = ''
    const result = await runMaintenanceSync({
      masterDir: dir,
      approved: [order()],
      syncToken: 'secret',
      runGate: async (name) => {
        events.push(name)
      },
      publish: async (version) => {
        events.push('publish')
        publishedVersion = version
      },
      invoke: async (payload) => {
        expect(payload).toMatchObject({
          action: 'markPublished',
          syncToken: 'secret',
          workOrderId: 'wo_1',
          revision: 2,
          updatedAt: '2026-09-09T00:00:00.000Z',
          datasetVersion: publishedVersion,
        })
        events.push('markPublished')
        return accepted(payload)
      },
    })
    expect(events).toEqual([
      'data:check',
      'publish',
      'assets:manifest:check',
      'verify',
      'markPublished',
    ])
    expect(result.published).toEqual(['wo_1'])
    expect(JSON.parse(readFileSync(join(dir, 'dataset.json'), 'utf8')).contentVersion).toBe(
      publishedVersion,
    )
  })

  it.each(['data:check', 'data:generate', 'assets:manifest:check', 'verify', 'publish'])(
    '%s 失敗時不標記發布，門禁失敗回復 master',
    async (failure) => {
      const dir = publishedDirectory()
      const before = readFileSync(join(dir, 'officers.json'), 'utf8')
      const marked: unknown[] = []
      await expect(
        runMaintenanceSync({
          masterDir: dir,
          approved: [order()],
          syncToken: 'secret',
          runGate: async (name) => {
            if (name === failure) throw new Error('門禁失敗')
          },
          publish: async () => {
            if (failure === 'data:generate') throw new Error('門禁失敗')
            if (failure === 'publish') throw new Error('發布失敗')
          },
          invoke: async (payload) => {
            marked.push(payload)
            return { ok: true }
          },
        }),
      ).rejects.toThrow()
      expect(marked).toEqual([])
      expect(readFileSync(join(dir, 'officers.json'), 'utf8')).toBe(before)
    },
  )

  it('預設同步只完成本地門禁，沒有發布器時維持待發布', async () => {
    const dir = directory()
    const result = await runMaintenanceSync({
      masterDir: dir,
      approved: [order()],
      runGate: async () => {},
    })
    expect(result.published).toEqual([])
    expect(result.master.officers[0]?.name).toBe('修訂航海士')
  })

  it('發布已完成但回寫失敗時保留已發布 master，重試可補標記且不重建 ID', async () => {
    const dir = publishedDirectory()
    const approved = [order(), create()]
    await expect(
      runMaintenanceSync({
        masterDir: dir,
        approved,
        syncToken: 'secret',
        runGate: async () => {},
        publish: async () => {},
        portraitLoader,
        invoke: async () => ({ ok: false, code: 'conflict' }),
      }),
    ).rejects.toThrow(/雲端同步失敗/)
    const before = readFileSync(join(dir, 'officers.json'), 'utf8')
    expect(JSON.parse(before)).toHaveLength(2)
    const retried = await runMaintenanceSync({
      masterDir: dir,
      approved,
      syncToken: 'secret',
      runGate: async () => {},
      publish: async () => {},
      portraitLoader,
      invoke: accepted,
    })
    expect(retried.published).toEqual(['wo_1', 'wo_2'])
    expect(readFileSync(join(dir, 'officers.json'), 'utf8')).toBe(before)
  })

  it('部分回寫失敗後伺服端只返回剩餘工單時，沿用已寫入版本並只補標記', async () => {
    const dir = publishedDirectory()
    const approved = [order(), create()]
    const firstEvents: string[] = []
    await expect(
      runMaintenanceSync({
        masterDir: dir,
        approved,
        syncToken: 'secret',
        runGate: async () => {},
        publish: async () => {
          firstEvents.push('publish')
        },
        portraitLoader,
        invoke: async (payload) => {
          if (payload.action !== 'markPublished') return { ok: true, data: [] }
          firstEvents.push(`mark:${payload.workOrderId}`)
          return payload.workOrderId === 'wo_2'
            ? { ok: false, code: 'conflict' }
            : accepted(payload)
        },
      }),
    ).rejects.toThrow(/雲端同步失敗/)
    const afterFirstRun = readFileSync(join(dir, 'officers.json'), 'utf8')

    const retryEvents: string[] = []
    const retried = await runMaintenanceSync({
      masterDir: dir,
      syncToken: 'secret',
      runGate: async () => {},
      publish: async () => {
        retryEvents.push('publish')
      },
      portraitLoader,
      invoke: async (payload) => {
        if (payload.action === 'listApprovedForSync') return { ok: true, data: [approved[1]] }
        retryEvents.push(`mark:${payload.workOrderId}`)
        return accepted(payload)
      },
    })

    expect(retried.published).toEqual(['wo_2'])
    expect(retryEvents).toEqual(['mark:wo_2'])
    expect(readFileSync(join(dir, 'officers.json'), 'utf8')).toBe(afterFirstRun)
  })

  it('實際同步從伺服端核准清單取工單，未核准資料不進入 master', async () => {
    const dir = directory()
    const requests: unknown[] = []
    const result = await runMaintenanceSync({
      masterDir: dir,
      syncToken: 'secret',
      runGate: async () => {},
      invoke: async (payload) => {
        requests.push(payload)
        return { ok: true, data: [order()] }
      },
    })
    expect(requests).toEqual([{ action: 'listApprovedForSync', syncToken: 'secret' }])
    expect(result.master.officers[0]?.name).toBe('修訂航海士')
  })

  it('生成維護 reference-data 保留語言前綴並包含資料版本、技能分類與工單來源航海士', async () => {
    const dir = directory()
    const result = await runMaintenanceSync({
      masterDir: dir,
      approved: [create()],
      runGate: async () => {},
      portraitLoader,
    })
    const reference = buildMaintenanceReferenceData(dir)
    expect(reference).toMatchObject({
      dataVersion: result.master.dataset.contentVersion,
      languageIds: ['language_1'],
      skillCategoryIds: ['skill_category_1'],
      officerIds: ['officer_9', 'officer_wo_2'],
    })
  })

  it('新增工單頭像會轉成正式 officer ID 對應的 PNG 並寫入 staging', async () => {
    const dir = directory()
    const stagingDir = join(dir, 'staging')
    const source = await sharp({
      create: {
        width: 32,
        height: 24,
        channels: 4,
        background: { r: 18, g: 52, b: 86, alpha: 0.5 },
      },
    })
      .png()
      .toBuffer()

    await runMaintenanceSync({
      masterDir: dir,
      approved: [create()],
      syncToken: 'secret',
      runGate: async () => {},
      assetStagingDir: stagingDir,
      rollbackPaths: [stagingDir],
      portraitLoader: async () => source,
    })

    const portraitPath = join(stagingDir, 'officer_wo_2.png')
    expect(existsSync(portraitPath)).toBe(true)
    await expect(sharp(readFileSync(portraitPath)).metadata()).resolves.toMatchObject({
      format: 'png',
      width: 32,
      height: 24,
    })
  })

  it('新增工單頭像缺少透明背景時拒絕同步', async () => {
    const dir = directory()
    const stagingDir = join(dir, 'staging')
    const source = await sharp({
      create: { width: 32, height: 24, channels: 3, background: '#123456' },
    })
      .png()
      .toBuffer()

    await expect(
      runMaintenanceSync({
        masterDir: dir,
        approved: [create()],
        runGate: async () => {},
        assetStagingDir: stagingDir,
        rollbackPaths: [stagingDir],
        portraitLoader: async () => source,
      }),
    ).rejects.toThrow('工單 wo_2 頭像必須保留透明背景')
    expect(existsSync(join(stagingDir, 'officer_wo_2.png'))).toBe(false)
  })

  it('CLI 發布入口依序執行資產準備、資產發布與資料生成', async () => {
    const events: string[] = []
    await runMaintenanceRelease('maintenance-test', async (name) => {
      events.push(name)
    })
    expect(events).toEqual(['assets:setup', 'assets:publish', 'data:generate'])
  })
})

describe('正式預設生成回復範圍', () => {
  it.each(['data:generate', 'assets:manifest:check', 'verify'] as const)(
    '%s 失敗回復 fleet、全部產物及缺檔狀態',
    async (failedGate) => {
      const root = mkdtempSync(join(tmpdir(), 'uwo-default-rollback-'))
      directories.push(root)
      const masterDir = join(root, 'data/master')
      mkdirSync(masterDir, { recursive: true })
      for (const [name, value] of Object.entries(master()))
        writeFileSync(join(masterDir, `${name}.json`), JSON.stringify(value))
      const outputs = DATA_GENERATION_OUTPUT_PATHS.map((path) =>
        path === 'miniprogram/generated' ? join(root, path, 'catalog.js') : join(root, path),
      )
      for (const path of outputs) {
        mkdirSync(join(path, '..'), { recursive: true })
        writeFileSync(path, '既有產物')
      }
      const absent = outputs.pop()!
      rmSync(absent)
      const page = join(root, 'miniprogram/subpkg-detail/pages/detail/index.ts')
      mkdirSync(join(page, '..'), { recursive: true })
      writeFileSync(page, '人工頁面')
      const paths = [
        ...outputs,
        ...Object.keys(master()).map((name) => join(masterDir, `${name}.json`)),
        page,
      ]
      const hashes = paths.map((path) =>
        createHash('sha256').update(readFileSync(path)).digest('hex'),
      )
      await expect(
        runMaintenanceSync({
          masterDir,
          approved: [order()],
          runGate: (name) => {
            if (name === 'data:generate') {
              for (const path of [...outputs, absent]) {
                mkdirSync(join(path, '..'), { recursive: true })
                writeFileSync(path, '失敗後新產物')
              }
            }
            if (name === failedGate) throw new Error('隔離門禁失敗')
          },
        }),
      ).rejects.toThrow('隔離門禁失敗')
      expect(
        paths.map((path) => createHash('sha256').update(readFileSync(path)).digest('hex')),
      ).toEqual(hashes)
      expect(existsSync(absent)).toBe(false)
    },
  )
})

describe('自訂主資料來源文件寫回', () => {
  const setup = () => {
    const dir = directory()
    const custom = {
      ...master().officers[0],
      id: 'officer_custom_test',
      name: '自訂航海士',
      sourceRefs: { submissionId: 'submission_test' },
    }
    writeFileSync(join(dir, 'custom-officers.json'), JSON.stringify([custom]))
    const dataset = master().dataset
    dataset.counts.officers = 2
    writeFileSync(join(dir, 'dataset.json'), JSON.stringify(dataset))
    const customOrder = order({
      targetOfficerId: custom.id,
      baseSnapshot: { ...structuredClone(data), name: custom.name },
      reviewedData: { ...structuredClone(data), name: '自訂修訂' },
    })
    return { dir, customOrder }
  }

  it('存在性探測誤報不能清空已保存的自訂人物', async () => {
    const { dir } = setup()
    const raw = readFileSync(join(dir, 'custom-officers.json'))
    faults.missingOnce = dir + '/custom-officers.json'
    expect(loadOfficerMasterCollections(dir).custom).toHaveLength(1)
    faults.missingOnce = ''
    const outcome = await runMaintenanceSync({
      masterDir: dir,
      approved: [order()],
      runGate: () => {},
    })
    expect(outcome.master.officers).toHaveLength(2)
    expect(readFileSync(join(dir, 'custom-officers.json'))).toEqual(raw)
  })
  it('自訂核准更新保留來源、官方 byte 不變、合併計數與重跑冪等', async () => {
    const { dir, customOrder } = setup()
    const official = readFileSync(join(dir, 'officers.json'))
    const first = await runMaintenanceSync({
      masterDir: dir,
      approved: [customOrder],
      runGate: () => {},
    })
    expect(readFileSync(join(dir, 'officers.json'))).toEqual(official)
    const custom = JSON.parse(readFileSync(join(dir, 'custom-officers.json'), 'utf8'))
    expect(custom).toHaveLength(1)
    expect(custom[0]).toMatchObject({
      id: 'officer_custom_test',
      name: '自訂修訂',
      sourceRefs: { submissionId: 'submission_test' },
    })
    expect(first.master.dataset.counts.officers).toBe(2)
    const before = readFileSync(join(dir, 'custom-officers.json'))
    const second = await runMaintenanceSync({
      masterDir: dir,
      approved: [customOrder],
      runGate: () => {},
    })
    expect(second.master).toEqual(first.master)
    expect(readFileSync(join(dir, 'custom-officers.json'))).toEqual(before)
  })
  it('custom 已替換後門禁失敗完整回復兩文件與 dataset', async () => {
    const { dir, customOrder } = setup()
    const paths = ['officers', 'custom-officers', 'dataset'].map((name) =>
      join(dir, `${name}.json`),
    )
    const bytes = paths.map((path) => readFileSync(path))
    await expect(
      runMaintenanceSync({
        masterDir: dir,
        approved: [customOrder],
        runGate: () => {
          expect(JSON.parse(readFileSync(join(dir, 'custom-officers.json'), 'utf8'))[0].name).toBe(
            '自訂修訂',
          )
          throw new Error('custom gate failed')
        },
      }),
    ).rejects.toThrow('custom gate failed')
    expect(paths.map((path) => readFileSync(path))).toEqual(bytes)
  })
  it('跨文件 ID 重複與未知目標均拒絕，無寫入', async () => {
    const { dir, customOrder } = setup()
    await expect(
      runMaintenanceSync({
        masterDir: dir,
        approved: [{ ...customOrder, targetOfficerId: 'officer_unknown' }],
        runGate: () => {},
      }),
    ).rejects.toThrow()
    writeFileSync(join(dir, 'custom-officers.json'), JSON.stringify([master().officers[0]]))
    await expect(
      runMaintenanceSync({ masterDir: dir, approved: [order()], runGate: () => {} }),
    ).rejects.toThrow(/Duplicate officer ID/)
  })
})
