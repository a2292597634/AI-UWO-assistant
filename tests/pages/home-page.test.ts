import * as fs from 'node:fs'
import * as path from 'node:path'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

interface HomeModule {
  id: string
  name: string
  iconPath: string
  route: string
  iconFailed: boolean
  isNew?: boolean
}

interface HomePageData {
  title: string
  count: number
  bannerFailed: boolean
  modules: HomeModule[]
  supportEntries: Array<{ id: string; name: string; hint: string; route: string }>
}

interface HomePageConfig {
  data: HomePageData
  onLoad(): void
  onShareAppMessage(): { title: string; path: string; imageUrl: string }
  onShareTimeline(): { title: string; query: string; imageUrl: string }
  onBannerError(): void
  onModuleIconError(event: WechatMiniprogram.BaseEvent): void
  onModuleTap(event: WechatMiniprogram.BaseEvent): void
}

interface HomePageInstance extends HomePageConfig {
  data: HomePageData
  setData(update: Record<string, unknown>): void
}

let homePage: HomePageConfig

const wxStub = {
  navigateTo: vi.fn(),
  showShareMenu: vi.fn(),
}

const createPageInstance = (): HomePageInstance => {
  const instance = Object.create(homePage) as HomePageInstance
  instance.data = structuredClone(homePage.data)
  instance.setData = (update) => {
    for (const [key, value] of Object.entries(update)) {
      const moduleIconMatch = /^modules\[(\d+)\]\.iconFailed$/.exec(key)
      if (moduleIconMatch) {
        const moduleIndex = Number(moduleIconMatch[1])
        if (instance.data.modules[moduleIndex] !== undefined) {
          instance.data.modules[moduleIndex]!.iconFailed = value === true
        }
      } else {
        Object.assign(instance.data, { [key]: value })
      }
    }
  }
  return instance
}

beforeAll(async () => {
  vi.stubGlobal('Page', (config: HomePageConfig) => {
    homePage = config
  })
  vi.stubGlobal('wx', wxStub)

  await import('../../miniprogram/pages/home/index')
})

beforeEach(() => {
  vi.clearAllMocks()
})

const homeWxml = fs.readFileSync(
  path.resolve(__dirname, '../../miniprogram/pages/home/index.wxml'),
  'utf8',
)
const homeWxss = fs.readFileSync(
  path.resolve(__dirname, '../../miniprogram/pages/home/index.wxss'),
  'utf8',
)

describe('首頁功能入口', () => {
  it('僅由原生選單分享首頁，聊天和朋友圈使用不同尺寸封面', async () => {
    const page = createPageInstance()
    page.onLoad()
    expect(wxStub.showShareMenu).toHaveBeenCalledWith({
      menus: ['shareAppMessage', 'shareTimeline'],
    })
    const chat = page.onShareAppMessage()
    const timeline = page.onShareTimeline()
    expect(chat.path).toBe('/pages/home/index')
    expect(chat.title).toContain('航海助手')
    expect(timeline).toMatchObject({ title: chat.title, query: '' })
    expect(homeWxml).not.toContain('open-type="share"')
    const sharp = (await import('sharp')).default
    for (const [imageUrl, ratio] of [
      [chat.imageUrl, 1.25],
      [timeline.imageUrl, 1],
    ] as const) {
      const meta = await sharp(path.join(__dirname, '../../miniprogram', imageUrl)).metadata()
      expect(meta.width / meta.height).toBe(ratio)
    }
  })
  it('首頁次級入口只顯示資料錯誤回報，且可開啟回報頁', () => {
    const page = createPageInstance()
    expect(page.data.supportEntries.map((entry) => entry.id)).toEqual(['error-report'])
    expect(page.data.modules.some((item) => item.id === 'message-board')).toBe(false)
    const entry = page.data.supportEntries[0]!
    page.onModuleTap({ currentTarget: { dataset: { route: entry.route } } } as never)
    expect(wxStub.navigateTo).toHaveBeenCalledWith({
      url: '/pages/officer-editor/index',
    })
  })

  it('小程序包停用留言板分包並排除其前端檔案', () => {
    const app = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../../miniprogram/app.json'), 'utf8'),
    ) as { pages: string[]; subpackages: Array<{ root: string }> }
    expect(app.pages.some((route) => route.startsWith('subpkg-message-board/'))).toBe(false)
    expect(app.subpackages.some((part) => part.root === 'subpkg-message-board')).toBe(false)

    const project = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../../project.config.json'), 'utf8'),
    ) as { packOptions: { ignore: Array<{ type: string; value: string }> } }
    expect(project.packOptions.ignore).toContainEqual({
      type: 'folder',
      value: 'subpkg-message-board',
    })
  })
  it('保留現有模組路由事件', () => {
    const page = createPageInstance()

    page.onModuleTap({
      currentTarget: { dataset: { route: '/subpkg-fleet/pages/index/index' } },
    } as never)

    expect(wxStub.navigateTo).toHaveBeenCalledWith({ url: '/subpkg-fleet/pages/index/index' })
  })

  it('顯示八個同款主要模組並將資料錯誤回報留在次級入口', () => {
    expect(homePage.data.modules.map((module) => module.id)).toEqual([
      'officer-catalog',
      'battle-fleet',
      'adventure-fleet',
      'trade-goods',
      'major-events',
      'coupon-redemption',
      'game-announcements',
      'world-map',
    ])
    expect(homePage.data.modules).toHaveLength(8)
    expect(homePage.data.modules[3]).toMatchObject({
      name: '貿易品查詢',
      iconPath: '/assets/ui/feature-trade-goods.png',
      route: '/subpkg-trade/pages/index/index',
    })
    expect(homePage.data.modules[1]).toMatchObject({
      name: '戰鬥模擬艦隊',
      iconPath: '/assets/ui/feature-battle-fleet.png',
    })
    expect(homePage.data.modules[2]).toMatchObject({
      name: '冒險模擬艦隊',
      iconPath: '/assets/ui/feature-adventure-fleet.png',
    })
    expect(homePage.data.modules[4]).toMatchObject({
      id: 'major-events',
      name: '大流行時刻表',
      iconPath: '/assets/ui/feature-major-events.png',
      iconFailed: false,
      route: '/subpkg-trade/pages/popularity/index',
    })
    expect(homePage.data.modules[5]).toMatchObject({
      id: 'coupon-redemption',
      name: '兌換碼',
      iconPath: '/assets/ui/feature-coupon.png',
      iconFailed: false,
      route: '/subpkg-coupon/pages/redemption/index',
    })
    expect(homePage.data.modules[6]).toMatchObject({
      id: 'game-announcements',
      name: '遊戲公告',
      iconPath: '/assets/ui/feature-game-announcements.png',
      route: '/subpkg-game-announcements/pages/list/index',
    })
    expect(homePage.data.modules[7]).toMatchObject({
      id: 'world-map',
      name: '世界地圖',
      route: '/subpkg-world-map/pages/index/index',
      iconPath: '/assets/ui/feature-world-map.png',
    })
    expect(homePage.data.modules.filter(({ isNew }) => isNew).map(({ id }) => id)).toEqual([
      'game-announcements',
    ])
    expect(homeWxml).toContain('id="home-{{item.id}}"')
    expect(homeWxml).not.toContain('home-map-entry')
    expect(homeWxml).toContain('supportEntries')
    expect(homeWxss).toMatch(/width:\s*25%/)
  })

  it('keeps the major-event entry visible and navigable after its icon fails', () => {
    const page = createPageInstance()
    page.onModuleIconError({ currentTarget: { dataset: { index: '4' } } } as never)

    expect(page.data.modules[4]).toMatchObject({
      id: 'major-events',
      name: '大流行時刻表',
      iconFailed: true,
    })
    page.onModuleTap({
      currentTarget: { dataset: { route: page.data.modules[4]?.route } },
    } as never)
    expect(wxStub.navigateTo).toHaveBeenCalledWith({
      url: '/subpkg-trade/pages/popularity/index',
    })
    expect(homeWxml).toContain('module-grid__icon-fallback')
  })

  it('不以 Emoji、Unicode 或首字作為正式圖標回退', () => {
    const legacyFallbackBinding = ['icon', 'Fallback'].join('')

    expect(homeWxml).not.toContain(legacyFallbackBinding)
    expect(homeWxml).toContain('module-grid__icon-fallback')
    expect(homeWxss).not.toMatch(/font-size:\s*34rpx/)
  })

  it('收斂 Hero 並保留資料錯誤回報次級入口的結構鉤子', () => {
    expect(homeWxss).toContain('min-height: 224rpx')
    expect(homeWxml).toContain('module-grid--secondary')
    expect(homeWxml).toContain('資料回報')
  })
})

it('港景內的持有入口排在名鑑總數下方，獨立於八個主要模組', () => {
  const page = createPageInstance()
  expect(homeWxml).toContain('id="home-ownership"')
  expect(homeWxml).toContain('data-route="/subpkg-fleet/pages/ownership/index"')
  expect(homeWxml.indexOf('id="home-ownership"')).toBeGreaterThan(
    homeWxml.indexOf('收錄 {{count}}'),
  )
  expect(homeWxml.indexOf('id="home-ownership"')).toBeLessThan(
    homeWxml.indexOf('class="feature-hub"'),
  )
  expect(page.data.modules).toHaveLength(8)
})
