import * as fs from 'node:fs'
import * as path from 'node:path'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

interface SettingsPageData {
  gameServers: Array<{ id: string; name: string }>
  profiles: unknown[]
  form: { gameServerId: string; userNo: string }
  editingId: string | null
  deleteTargetId: string | null
  isEmpty: boolean
  storageNotice: string
}

interface SettingsPageConfig {
  data: SettingsPageData
  onLoad(): void
  onShow(): void
  onUnload(): void
  onRecoverProfiles(): void
  onServerChange(event: WechatMiniprogram.PickerChange): void
  onUserNoInput(event: WechatMiniprogram.Input): void
  onSaveProfile(): void
  onRequestDeleteProfile(event: WechatMiniprogram.BaseEvent): void
  onCancelDeleteProfile(): void
  onConfirmDeleteProfile(): void
  onEditProfile(event: WechatMiniprogram.BaseEvent): void
  onUseProfile(event: WechatMiniprogram.BaseEvent): void
}

interface SettingsPageInstance extends SettingsPageConfig {
  data: SettingsPageData
  setData(update: Record<string, unknown>): void
}

let settingsPage: SettingsPageConfig
let storageValue: unknown

const wxStub = {
  getStorageSync: vi.fn(() => storageValue),
  setStorageSync: vi.fn((_key: string, value: unknown) => {
    storageValue = value
  }),
  showToast: vi.fn(),
  showModal: vi.fn(),
  navigateBack: vi.fn(),
}

const createPageInstance = (): SettingsPageInstance => {
  const instance = Object.create(settingsPage) as SettingsPageInstance
  instance.data = structuredClone(settingsPage.data)
  instance.setData = (update) => Object.assign(instance.data, update)
  return instance
}

beforeAll(async () => {
  vi.stubGlobal('Page', (config: SettingsPageConfig) => {
    settingsPage = config
  })
  vi.stubGlobal('wx', wxStub)
  await import('../../miniprogram/subpkg-coupon/pages/settings/index')
})

beforeEach(() => {
  storageValue = undefined
  vi.clearAllMocks()
})

const settingsWxml = fs.readFileSync(
  path.resolve(__dirname, '../../miniprogram/subpkg-coupon/pages/settings/index.wxml'),
  'utf8',
)
const settingsWxss = fs.readFileSync(
  path.resolve(__dirname, '../../miniprogram/subpkg-coupon/pages/settings/index.wxss'),
  'utf8',
)

describe('兌換設定頁', () => {
  it('前台重讀標記異常時遮住草稿，確認同號才恢復，釋放原本標記', () => {
    const area = new Map<string, string>()
    let hide!: () => void,
      show!: () => void,
      broken = false
    vi.stubGlobal('wx', {
      ...wxStub,
      onAppHide: (fn: () => void) => {
        hide = fn
      },
      onAppShow: (fn: () => void) => {
        show = fn
      },
      getStorageSync: (key: string) => {
        if (broken) throw Error()
        return area.get(key)
      },
      setStorageSync: (key: string, value: string) => area.set(key, value),
      removeStorageSync: (key: string) => area.delete(key),
    })
    try {
      const page = createPageInstance()
      page.onLoad()
      page.data.form.userNo = '保留我'
      hide()
      broken = true
      show()
      page.onShow()
      expect(page.data.storageNotice).toContain('讀取')
      expect(page.data.profiles).toEqual([])
      broken = false
      page.onShow()
      expect(page.data.storageNotice).toBe('')
      expect(page.data.form.userNo).toBe('保留我')
      page.onUnload()
      expect(area.size).toBe(0)
    } finally {
      vi.stubGlobal('wx', wxStub)
    }
  })
  it('讀取失敗不清掉同頁草稿，保留原件並可重讀，保存異常不洩露儲存資訊', () => {
    const page = createPageInstance()
    page.onLoad()
    page.data.form.userNo = '草稿'
    wxStub.getStorageSync.mockImplementationOnce(() => {
      throw Error('private')
    })
    page.onShow()
    expect(page.data.storageNotice).toContain('讀取')
    expect(page.data.form.userNo).toBe('草稿')
    page.onSaveProfile()
    expect(wxStub.setStorageSync).not.toHaveBeenCalled()
    page.onShow()
    wxStub.setStorageSync.mockImplementationOnce(() => {
      throw Error('private')
    })
    page.onSaveProfile()
    expect(page.data.form.userNo).toBe('草稿')
    expect(wxStub.showToast).toHaveBeenLastCalledWith({
      icon: 'none',
      title: expect.stringContaining('保存'),
    })
  })

  it('檢閱畫面列有效玩家，按備份復原前不寫入，確認時再次核對整份原件', () => {
    const original = JSON.stringify({
      profiles: [{ id: 'a', gameServerId: 'UWOGL-US-01', userNo: '甲' }, { id: 'b' }],
      activeProfileId: 'a',
    })
    storageValue = original
    const page = createPageInstance()
    page.onLoad()
    expect(page.data.profiles).toMatchObject([{ name: '甲' }])
    expect(page.data.storageNotice).toContain('1 筆')
    expect(wxStub.setStorageSync).not.toHaveBeenCalled()
    storageValue = original + ' '
    page.onRecoverProfiles()
    expect(wxStub.setStorageSync).not.toHaveBeenCalled()
    expect(settingsWxml).toContain('bindtap="onRecoverProfiles"')
  })
  it('只在所選玩家的操作後展開確認，取消後保留四位玩家與原有排序', () => {
    const page = createPageInstance()
    for (const userNo of ['甲', '乙', '丙', '丁']) {
      page.data.form = { gameServerId: 'UWOGL-US-01', userNo }
      page.onSaveProfile()
    }
    const saved = storageValue
    const first = JSON.parse(String(saved)).profiles[0].id
    page.onRequestDeleteProfile({ currentTarget: { dataset: { id: first } } } as never)
    expect(page.data.deleteTargetId).toBe(first)
    page.onCancelDeleteProfile()
    expect(page.data.deleteTargetId).toBeNull()
    expect(storageValue).toBe(saved)
    const row =
      settingsWxml.match(/<block wx:for="{{profiles}}"[^>]*>([\s\S]*?)<\/block>/)?.[1] ?? ''
    expect(row).toMatch(
      /onRequestDeleteProfile[\s\S]*wx:if="{{deleteTargetId === item.id}}"[^>]*class="coupon-settings__confirm"/,
    )
    expect(row).toContain('bindtap="onConfirmDeleteProfile"')
    expect(row).toContain('bindtap="onCancelDeleteProfile"')
  })

  it('刪除其他玩家保留草稿，刪除正在編輯的玩家才重設表單', () => {
    const page = createPageInstance()
    for (const userNo of ['甲', '乙']) {
      page.data.form = { gameServerId: 'UWOGL-US-01', userNo }
      page.onSaveProfile()
    }
    const profiles = JSON.parse(String(storageValue)).profiles as Array<{ id: string }>
    const tap = (id: string) => ({ currentTarget: { dataset: { id } } }) as never
    page.onEditProfile(tap(profiles[0]!.id))
    page.data.form.userNo = '未儲存的名稱'
    page.onRequestDeleteProfile(tap(profiles[1]!.id))
    page.onConfirmDeleteProfile()
    expect(page.data.form.userNo).toBe('未儲存的名稱')
    page.onRequestDeleteProfile(tap(profiles[0]!.id))
    page.onConfirmDeleteProfile()
    expect(page.data.editingId).toBeNull()
    expect(page.data.form.userNo).toBe('')
  })

  it('空設定時顯示新增狀態', () => {
    const page = createPageInstance()
    page.onLoad()

    expect(page.data.isEmpty).toBe(true)
    expect(page.data.profiles).toEqual([])
  })

  it('沒有暱稱時阻止保存，輸入後清除欄位錯誤', () => {
    const page = createPageInstance()
    page.onSaveProfile()
    expect(wxStub.setStorageSync).not.toHaveBeenCalled()
    expect(page.data).toMatchObject({ userNoError: '請輸入遊戲內暱稱。' })
    page.onUserNoInput({ detail: { value: '航海家小明' } } as never)
    expect(page.data).toMatchObject({ userNoError: '' })
  })

  it('保存設定後寫入本機 storage', () => {
    const page = createPageInstance()
    page.data.form = {
      gameServerId: 'UWOGL-US-01',
      userNo: '航海家小明',
    }

    page.onSaveProfile()

    expect(wxStub.setStorageSync).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(storageValue)).profiles).toEqual([
      expect.objectContaining({
        name: '航海家小明',
        gameServerId: 'UWOGL-US-01',
        userNo: '航海家小明',
      }),
    ])
  })

  it('使用官方伺服器 picker、刪除確認與 Design Foundation 控件', () => {
    expect(settingsWxml).toContain('picker mode="selector"')
    expect(settingsWxml).toContain('range="{{gameServers}}"')
    expect(settingsWxml).toContain('bindtap="onConfirmDeleteProfile"')
    expect(settingsWxml).not.toContain('設定名稱')
    expect(settingsWxml).not.toContain('form.name')
    expect(settingsWxml).toContain('coupon-settings__profile-actions--row')
    expect(settingsWxml).toContain('ui-button--compact')
    expect(settingsWxss).toContain('var(--uwo-color-canvas)')
    expect(settingsWxss).toContain('min-height: 88rpx')
    expect(settingsWxss).not.toMatch(
      /\.coupon-settings__profile-actions\s*\{[^}]*flex-direction:\s*column/s,
    )
  })
})
