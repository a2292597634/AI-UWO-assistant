import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const getMaintenanceOfficer = vi.hoisted(() => vi.fn())
const getMaintenanceDictionaries = vi.hoisted(() => vi.fn())
const uploadScreenshots = vi.hoisted(() => vi.fn())
const createReport = vi.hoisted(() => vi.fn())
const redirectTo = vi.hoisted(() => vi.fn())

const catalogEntry = {
  id: 'officer_1',
  name: '克里斯蒂娜',
  rarityId: 'rarity_5',
  rarityName: 'S',
  rarityClass: 's',
  visualGradeId: 'grade_5',
  typeId: 'type_class_1',
  typeName: '冒險',
  genderId: 'gender_f',
  genderLabel: '女性',
  jobId: 'job_naturalist',
  jobName: '博物學者',
  portraitPath: '/assets/officers/officer_1.png',
  languages: ['lang_nl', 'lang_en'],
  activeSkills: [],
  passiveSkills: [],
  searchAliases: ['Christina'],
}

const maintenanceData = {
  name: '克里斯蒂娜',
  rarityId: 'rarity_5',
  visualGradeId: 'grade_5',
  typeId: 'type_class_1',
  genderId: 'gender_f',
  jobId: 'job_naturalist',
  nationalityId: 'nationality_nl',
  languages: [
    { languageId: 'lang_nl', level: 5 },
    { languageId: 'lang_en', level: 3 },
  ],
  skills: [],
  recruitment: {
    cityIds: [],
    requirementId: null,
    requiredOfficerIds: [],
    note: null,
  },
  portraitId: null,
  displayOrder: 1,
}

const dictionaries = {
  rarities: [{ id: 'rarity_5', name: 'S' }],
  types: [{ id: 'type_class_1', name: '冒險' }],
  genders: [{ id: 'gender_f', name: '女性' }],
  jobs: [{ id: 'job_naturalist', name: '博物學者' }],
  nationalities: [{ id: 'nationality_nl', name: '荷蘭' }],
  languages: [
    { id: 'lang_nl', name: '荷蘭語' },
    { id: 'lang_en', name: '英語' },
  ],
  cities: [],
  requirements: [],
  skillCategories: [],
}

vi.mock('../../miniprogram/runtime/main-data-store', () => ({
  getCatalog: () => [catalogEntry],
  getMaintenanceOfficer,
  getMaintenanceDictionaries,
}))

vi.mock('../../miniprogram/runtime/officer-error-report-service', async (original) => ({
  ...(await original<object>()),
  getOfficerErrorReportService: () => ({ uploadScreenshots, createReport }),
}))

interface TestPage {
  data: {
    officerOptions: Array<{ id: string; name: string; searchableText: string }>
    officerQuery: string
    officerCandidates: Array<{
      id: string
      portraitPath: string
      visuals: { rarityIconPath: string }
    }>
    officerIdentity: null | { id: string; name: string; rarityName: string }
    selectingOfficer: boolean
    failedOfficerLayers: Record<string, true>
    fieldErrors: Record<string, string>
    errorAnchor: string
    focusedField: string
    descriptionCount: number
    correctionCount: number
    evidenceExpanded: boolean
    evidenceSummary: string
    draft: {
      officerId: string
      errorTypes: string[]
      description: string
      suggestedCorrection: string
      sourceUrl: string
      screenshotFileIds: string[]
      supplement: string
    }
    screenshotTempPaths: string[]
    submitting: boolean
    submitError: string
    submittedReportId: string
    returnToOfficerId: string
  }
  setData(update: Record<string, unknown>, callback?: () => void): void
  onLoad(query?: Record<string, string | undefined>): Promise<void>
  onOfficerSearchInput(event: WechatMiniprogram.Input): void
  onOfficerCandidateTap(event: WechatMiniprogram.BaseEvent): Promise<void>
  onOfficerLayerError(event: WechatMiniprogram.BaseEvent): void
  onChangeOfficer(): void
  onErrorTypeTap(event: WechatMiniprogram.BaseEvent): void
  onDescriptionInput(event: WechatMiniprogram.Input): void
  onCorrectionInput(event: WechatMiniprogram.Input): void
  onSourceUrlInput(event: WechatMiniprogram.Input): void
  onToggleEvidence(): void
  onChooseScreenshots(): Promise<void>
  onRemoveScreenshot(event: WechatMiniprogram.BaseEvent): void
  onReturnFromSuccess(): void
  onSubmit(): Promise<void>
}

const setByPath = (target: Record<string, unknown>, path: string, value: unknown): void => {
  const parts = path.split('.')
  let current = target
  for (const part of parts.slice(0, -1)) {
    current = current[part] as Record<string, unknown>
  }
  current[parts[parts.length - 1]!] = value
}

const loadPage = async (): Promise<TestPage> => {
  let page: TestPage | undefined
  vi.stubGlobal('wx', {
    redirectTo,
    navigateBack: vi.fn(),
    navigateTo: vi.fn(),
    chooseMedia: vi.fn(),
    showToast: vi.fn(),
  })
  vi.stubGlobal('Page', (definition: TestPage) => {
    page = {
      ...definition,
      data: structuredClone(definition.data),
      setData(update, callback) {
        Object.entries(update).forEach(([path, value]) => setByPath(this.data, path, value))
        callback?.()
      },
    }
  })
  await import('../../miniprogram/pages/officer-editor/index')
  return page!
}

const input = (value: string): WechatMiniprogram.Input => ({ detail: { value } }) as never
const tap = (id: string): WechatMiniprogram.BaseEvent =>
  ({ currentTarget: { dataset: { id } } }) as never

const submittedReport = {
  reportId: 'report_123',
  officerId: 'officer_1',
  errorTypes: ['basic'],
  description: '錯誤內容',
  suggestedCorrection: '正確內容',
  sourceUrl: '',
  screenshotFileIds: [],
  supplement: '',
  status: 'pending',
  reviewReply: null,
  fixedDatasetVersion: null,
  supplements: [],
  history: [],
  revision: 1,
  createdAt: '2026-09-14T01:00:00.000Z',
  updatedAt: '2026-09-14T01:00:00.000Z',
}

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  getMaintenanceOfficer.mockResolvedValue({ dataVersion: '2026.09.14', data: maintenanceData })
  getMaintenanceDictionaries.mockResolvedValue(dictionaries)
  uploadScreenshots.mockResolvedValue([])
  createReport.mockResolvedValue(submittedReport)
})

afterEach(() => vi.unstubAllGlobals())

describe('航海士資料錯誤回報 Controller', () => {
  it.each([false, true])(
    '相機回調早於 onShow，僅原帳號可取回所選圖片，換帳號 %s',
    async (switchAccount) => {
      const page = (await loadPage()) as TestPage & { onShow(): void; onUnload(): void }
      let hide!: () => void, show!: () => void
      const area = new Map<string, string>()
      const blank = false
      Object.assign(wx, {
        getStorageSync: (k: string) => (blank ? '' : area.get(k)),
        getStorageInfoSync: () => ({ keys: [...area.keys()] }),
        setStorageSync: (k: string, v: string) => area.set(k, v),
        removeStorageSync: (k: string) => area.delete(k),
        onAppHide: (cb: () => void) => {
          hide = cb
        },
        onAppShow: (cb: () => void) => {
          show = cb
        },
      })
      await page.onLoad({ officerId: 'officer_1' })
      Object.assign(wx, {
        chooseMedia: vi.fn(async () => {
          hide()
          return { tempFiles: [{ tempFilePath: 'local.png' }] }
        }),
      })
      await page.onChooseScreenshots()
      if (switchAccount) area.clear()
      show()
      page.onShow()
      expect(page.data.screenshotTempPaths).toEqual(switchAccount ? [] : ['local.png'])
      page.onUnload()
    },
  )
  const filled = async () => {
    const page = await loadPage()
    await page.onLoad({ officerId: 'officer_1' })
    page.onErrorTypeTap(tap('basic'))
    page.onDescriptionInput(input('錯誤內容'))
    page.onCorrectionInput(input('正確內容'))
    return page
  }

  it('提交中凍結換人、來源及選圖，失敗解除凍結且保有原稿', async () => {
    const page = await filled()
    let reject!: (e: Error) => void
    uploadScreenshots.mockImplementationOnce(
      () =>
        new Promise((_, no) => {
          reject = no
        }),
    )
    const pending = page.onSubmit()
    page.onChangeOfficer()
    await page.onOfficerCandidateTap(tap('officer_2'))
    page.onSourceUrlInput(input('更動'))
    await page.onChooseScreenshots()
    expect(wx.chooseMedia).not.toHaveBeenCalled()
    expect(page.data.draft).toMatchObject({ officerId: 'officer_1', sourceUrl: '' })
    reject(new Error('原稿保留'))
    await pending
    expect(page.data.submitting).toBe(false)
    page.onDescriptionInput(input('改後'))
    expect(page.data.draft.description).toBe('改後')
  })

  it('取消選圖靜默返回，權限拒絕有可行指引，選圖期間禁止建單及重複打開', async () => {
    const page = await filled()
    let release!: (v: object) => void
    Object.assign(wx, {
      chooseMedia: vi
        .fn()
        .mockRejectedValueOnce({ errMsg: 'chooseMedia:fail cancel' })
        .mockRejectedValueOnce({ errMsg: 'chooseMedia:fail auth deny' })
        .mockImplementationOnce(
          () =>
            new Promise((yes) => {
              release = yes
            }),
        ),
    })
    await page.onChooseScreenshots()
    expect(wx.showToast).not.toHaveBeenCalled()
    await page.onChooseScreenshots()
    expect(wx.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ icon: 'none', title: expect.stringContaining('權限') }),
    )
    const choosing = page.onChooseScreenshots()
    await page.onChooseScreenshots()
    await page.onSubmit()
    expect(wx.chooseMedia).toHaveBeenCalledTimes(3)
    expect(createReport).not.toHaveBeenCalled()
    release({ tempFiles: [{ tempFilePath: 'a.png' }] })
    await choosing
    expect(page.data.screenshotTempPaths).toEqual(['a.png'])
  })

  it('同路徑圖片內容被替換後建單須更新操作號，原樣重試才沿用', async () => {
    const page = await filled()
    page.data.screenshotTempPaths = ['a.jpg']
    uploadScreenshots
      .mockResolvedValueOnce(['cloud://one'])
      .mockResolvedValueOnce(['cloud://two'])
      .mockResolvedValueOnce(['cloud://two'])
    createReport.mockRejectedValue(new Error('結果未確認'))
    await page.onSubmit()
    await page.onSubmit()
    await page.onSubmit()
    const [first, changed, retry] = createReport.mock.calls.map((args) => args[0])
    expect(first.operationId).not.toBe(changed.operationId)
    expect(changed).toEqual(retry)
  })
  it('成功後返回原人物詳情，獨立進入則跳到目標詳情', async () => {
    const page = await loadPage()
    page.data.returnToOfficerId = 'officer_1'
    vi.stubGlobal('getCurrentPages', () => [
      { route: 'subpkg-detail/pages/detail/index', options: { id: 'officer_1' } },
      page,
    ])
    page.onReturnFromSuccess()
    expect(wx.navigateBack).toHaveBeenCalled()
    vi.stubGlobal('getCurrentPages', () => [page])
    page.onReturnFromSuccess()
    expect(redirectTo).toHaveBeenCalledWith({
      url: '/subpkg-detail/pages/detail/index?id=officer_1',
    })
  })

  it('從詳情頁 query 載入完整身份資訊並保留返回目標', async () => {
    const page = await loadPage()
    await page.onLoad({ officerId: 'officer_1' })

    expect(page.data.officerIdentity).toMatchObject({
      id: 'officer_1',
      name: '克里斯蒂娜',
      rarityName: 'S',
    })
    expect(page.data.returnToOfficerId).toBe('officer_1')
    expect(page.data.officerOptions[0]?.searchableText).toContain('Christina')
  })

  it('輸入姓名或別名立即顯示帶頭像候選並可選中', async () => {
    const page = await loadPage()
    await page.onLoad()
    page.onOfficerSearchInput(input('Christina'))

    expect(page.data.officerCandidates).toMatchObject([
      {
        id: 'officer_1',
        portraitPath: '/assets/officers/officer_1.png',
        visuals: { rarityIconPath: '/assets/ui/uwo-icon-grade-5.png' },
      },
    ])

    await page.onOfficerCandidateTap(tap('officer_1'))

    expect(page.data.selectingOfficer).toBe(false)
    expect(page.data.officerIdentity?.id).toBe('officer_1')
    expect(page.data.officerIdentity?.name).toBe('克里斯蒂娜')
    expect(page.data.officerQuery).toBe('')
    expect(page.data.officerCandidates).toEqual([])
  })

  it('更換航海士時清空舊查詢但保留表單草稿', async () => {
    const page = await loadPage()
    await page.onLoad({ officerId: 'officer_1' })
    page.onDescriptionInput(input('已填錯誤內容'))
    page.onOfficerSearchInput(input('Christina'))

    page.onChangeOfficer()
    expect(page.data).toMatchObject({
      selectingOfficer: true,
      officerQuery: '',
      officerCandidates: [],
    })
    expect(page.data.draft.description).toBe('已填錯誤內容')
  })

  it('更換對象期間保留已填內容，並阻擋回報送給舊航海士', async () => {
    const page = await loadPage()
    await page.onLoad({ officerId: 'officer_1' })
    page.onErrorTypeTap(tap('basic'))
    page.onDescriptionInput(input('錯誤內容'))
    page.onCorrectionInput(input('正確內容'))

    page.onChangeOfficer()
    await page.onSubmit()

    expect(page.data.draft.description).toBe('錯誤內容')
    expect(page.data.fieldErrors.officerId).toBeTruthy()
    expect(uploadScreenshots).not.toHaveBeenCalled()
    expect(createReport).not.toHaveBeenCalled()

    await page.onOfficerCandidateTap(tap('officer_1'))
    await page.onSubmit()
    expect(createReport).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ officerId: 'officer_1', description: '錯誤內容' }),
    )
  })

  it('按候選 ID 與圖片層記錄失敗且不影響其他候選', async () => {
    const page = await loadPage()
    page.onOfficerLayerError({
      currentTarget: { dataset: { id: 'officer_1', layer: 'portrait' } },
    } as never)

    expect(page.data.failedOfficerLayers).toEqual({ officer_1_portrait: true })
  })

  it('輸入時計算字符數並即時清除對應字段錯誤', async () => {
    const page = await loadPage()
    await page.onLoad()
    page.data.fieldErrors = {
      description: '請填寫錯誤說明',
      suggestedCorrection: '請填寫建議的正確內容',
    }

    page.onDescriptionInput(input('錯誤內容'))
    page.onCorrectionInput(input('正確內容'))

    expect(page.data.descriptionCount).toBe(4)
    expect(page.data.correctionCount).toBe(4)
    expect(page.data.fieldErrors.description).toBeUndefined()
    expect(page.data.fieldErrors.suggestedCorrection).toBeUndefined()
  })

  it('提交校驗錯誤映射到字段並捲動至第一個錯誤', async () => {
    const page = await loadPage()
    await page.onLoad({ officerId: 'officer_1' })

    await page.onSubmit()

    expect(page.data.fieldErrors).toMatchObject({
      errorTypes: '請至少選擇一種錯誤類型',
      description: '請填寫錯誤說明',
    })
    expect(page.data.errorAnchor).toBe('field-errorTypes')
    expect(page.data.focusedField).toBe('errorTypes')
    expect(createReport).not.toHaveBeenCalled()
  })

  it('再次提交相同錯誤時重新定位錯誤類型', async () => {
    const page = await loadPage()
    await page.onLoad({ officerId: 'officer_1' })
    await page.onSubmit()
    const update = vi.spyOn(page, 'setData')

    await page.onSubmit()

    expect(update).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ errorAnchor: '' }),
      expect.any(Function),
    )
    expect(update).toHaveBeenNthCalledWith(2, { errorAnchor: 'field-errorTypes' })
  })

  it('待上傳截圖超過三張時在證據區顯示錯誤', async () => {
    const page = await loadPage()
    await page.onLoad({ officerId: 'officer_1' })
    page.onErrorTypeTap(tap('text'))
    page.onDescriptionInput(input('請核對技能敘述'))
    page.onCorrectionInput(input('請改正技能名稱'))
    page.data.screenshotTempPaths = ['a.png', 'b.png', 'c.png', 'd.png']

    await page.onSubmit()

    expect(page.data.errorAnchor).toBe('field-screenshotFileIds')
    expect(page.data.evidenceExpanded).toBe(true)
    expect(page.data.fieldErrors.screenshotFileIds).toBe('請移除多餘的截圖，最多保留 3 張。')
    expect(uploadScreenshots).not.toHaveBeenCalled()
    expect(createReport).not.toHaveBeenCalled()
  })

  it('證據區收合只改變顯示並保留網址及截圖', async () => {
    const page = await loadPage()
    await page.onLoad()
    page.onSourceUrlInput(input('https://example.com/source'))
    page.data.screenshotTempPaths = ['one.png', 'two.png']

    page.onToggleEvidence()
    page.onToggleEvidence()

    expect(page.data.evidenceExpanded).toBe(false)
    expect(page.data.draft.sourceUrl).toBe('https://example.com/source')
    expect(page.data.screenshotTempPaths).toEqual(['one.png', 'two.png'])
    expect(page.data.evidenceSummary).toBe('1 個網址 · 2 張截圖')
  })

  it('來源及截圖皆空仍可提交，提交期間防重並保留服務端編號', async () => {
    let resolveReport: ((value: typeof submittedReport) => void) | undefined
    createReport.mockImplementation(
      () => new Promise<typeof submittedReport>((resolve) => (resolveReport = resolve)),
    )
    const page = await loadPage()
    await page.onLoad({ officerId: 'officer_1' })
    page.onErrorTypeTap(tap('basic'))
    page.onDescriptionInput(input('錯誤內容'))
    page.onCorrectionInput(input('正確內容'))

    const firstSubmit = page.onSubmit()
    await Promise.resolve()
    const secondSubmit = page.onSubmit()
    expect(page.data.submitting).toBe(true)
    expect(createReport).toHaveBeenCalledOnce()

    resolveReport!(submittedReport)
    await Promise.all([firstSubmit, secondSubmit])
    expect(uploadScreenshots).toHaveBeenCalledWith([])
    expect(page.data.submittedReportId).toBe('report_123')
    expect(page.data.submitting).toBe(false)
    expect(redirectTo).not.toHaveBeenCalled()
  })

  it('未收到回報結果時重試沿用操作編號及已上傳截圖，修改正文後建立新操作', async () => {
    createReport.mockRejectedValue(new Error('結果未收到'))
    uploadScreenshots.mockResolvedValue(['cloud://proof'])
    const page = await loadPage()
    await page.onLoad({ officerId: 'officer_1' })
    page.onErrorTypeTap(tap('basic'))
    page.onDescriptionInput(input('錯誤內容'))
    page.onCorrectionInput(input('正確內容'))
    page.data.screenshotTempPaths = ['one.png']
    await page.onSubmit()
    await page.onSubmit()
    // 每次重試先核對位元組，傳輸服務只補缺少的圖片。
    expect(uploadScreenshots).toHaveBeenCalledTimes(2)
    expect(uploadScreenshots.mock.calls[0]![1].operationId).toBeTruthy()
    expect(uploadScreenshots.mock.calls[1]![1]).toBe(uploadScreenshots.mock.calls[0]![1])
    const first = createReport.mock.calls[0]![0]
    expect(first.operationId).toEqual(expect.any(String))
    expect(createReport.mock.calls[1]![0]).toEqual(first)
    page.onDescriptionInput(input('修改後的內容'))
    await page.onSubmit()
    expect(createReport.mock.calls[2]![0].operationId).not.toBe(first.operationId)
  })

  it('提交失敗後保留所有內容並顯示可理解錯誤', async () => {
    createReport.mockRejectedValue(new Error('登入已失效'))
    const page = await loadPage()
    await page.onLoad({ officerId: 'officer_1' })
    page.onErrorTypeTap(tap('basic'))
    page.onDescriptionInput(input('錯誤內容'))
    page.onCorrectionInput(input('正確內容'))
    page.onSourceUrlInput(input('https://example.com/source'))

    await page.onSubmit()

    expect(page.data.draft).toMatchObject({
      officerId: 'officer_1',
      description: '錯誤內容',
      sourceUrl: 'https://example.com/source',
    })
    expect(page.data.submitError).toBe('登入已失效')
    expect(page.data.submitting).toBe(false)
  })
})

it.each([true, false])(
  '上傳最後一張圖片時離開前台，切換儲存區=%s，不會自動在新前台提交',
  async (changed) => {
    const p = (await loadPage()) as TestPage & { onShow(): void; onUnload(): void }
    let hide = () => {},
      show = () => {},
      space = new Map<string, unknown>()
    Object.assign(wx, {
      onAppHide: (cb: () => void) => {
        hide = cb
      },
      onAppShow: (cb: () => void) => {
        show = cb
      },
      getStorageSync: (k: string) => space.get(k),
      setStorageSync: (k: string, v: unknown) => space.set(k, v),
      removeStorageSync: (k: string) => space.delete(k),
    })
    await p.onLoad({ officerId: 'officer_1' })
    p.onShow?.()
    p.onErrorTypeTap(tap('basic'))
    p.onDescriptionInput(input('原描述'))
    p.onCorrectionInput(input('原正確內容'))
    p.data.screenshotTempPaths = ['proof.png']
    let finish!: (v: string[]) => void
    uploadScreenshots.mockImplementationOnce(
      () =>
        new Promise((r) => {
          finish = r
        }),
    )
    const started = p.onSubmit()
    hide()
    if (changed) space = new Map()
    show()
    p.onShow?.()
    finish(['cloud://old'])
    await started
    expect(createReport).not.toHaveBeenCalled()
    expect(p.data.submitting).toBe(false)
    if (changed) {
      expect(p.data).toMatchObject({ editorLocked: true })
      await p.onSubmit()
      expect(createReport).not.toHaveBeenCalled()
    } else {
      expect(p.data.draft.description).toBe('原描述')
      expect(p.data.submitError).toContain('確認')
      await p.onSubmit()
      expect(createReport).toHaveBeenCalledOnce()
      expect(uploadScreenshots).toHaveBeenCalledTimes(2)
    }
    p.onUnload()
  },
)
