import { getCatalog, getDatasetMeta } from '../../runtime/main-data-store'

const shareTitle = '航海助手｜航海士查询与舰队搭配'

const errorReportEntry = {
  id: 'error-report',
  name: '資料錯誤回報',
  route: '/pages/officer-editor/index',
}

Page({
  data: {
    title: '航海助手',
    ownershipPortrait: getCatalog().find((o) => o.id === 'officer_chast089')?.portraitPath ?? '',
    ownershipPortraitFailed: false,
    count: 0,
    bannerFailed: false,
    modules: [
      {
        id: 'officer-catalog',
        name: '航海士名鑑',
        iconPath: '/assets/ui/feature-officer-catalog.png',
        route: '/pages/catalog/index',
        iconFailed: false,
      },
      {
        id: 'battle-fleet',
        name: '戰鬥模擬艦隊',
        iconPath: '/assets/ui/feature-battle-fleet.png',
        route: '/subpkg-fleet/pages/index/index',
        iconFailed: false,
      },
      {
        id: 'adventure-fleet',
        name: '冒險模擬艦隊',
        iconPath: '/assets/ui/feature-adventure-fleet.png',
        route: '/pages/adventure-fleet/index',
        iconFailed: false,
      },
      {
        id: 'trade-goods',
        name: '貿易品查詢',
        iconPath: '/assets/ui/feature-trade-goods.png',
        route: '/subpkg-trade/pages/index/index',
        iconFailed: false,
      },
      {
        id: 'major-events',
        name: '大流行時刻表',
        iconPath: '/assets/ui/feature-major-events.png',
        route: '/subpkg-trade/pages/popularity/index',
        iconFailed: false,
      },
      {
        id: 'coupon-redemption',
        name: '兌換碼',
        iconPath: '/assets/ui/feature-coupon.png',
        route: '/subpkg-coupon/pages/redemption/index',
        iconFailed: false,
      },
      {
        id: 'game-announcements',
        name: '遊戲公告',
        iconPath: '/assets/ui/feature-game-announcements.png',
        route: '/subpkg-game-announcements/pages/list/index',
        iconFailed: false,
        isNew: true,
      },
      {
        id: 'world-map',
        name: '世界地圖',
        iconPath: '/assets/ui/feature-world-map.png',
        route: '/subpkg-world-map/pages/index/index',
        iconFailed: false,
      },
    ],
    supportEntries: [{ ...errorReportEntry, hint: '校正航海士資料，查看處理進度' }],
  },

  onLoad() {
    wx.showShareMenu?.({ menus: ['shareAppMessage', 'shareTimeline'] })
    const meta = getDatasetMeta()
    this.setData({ count: meta.officerCount })
  },

  onOwnershipPortraitError() {
    this.setData({ ownershipPortraitFailed: true })
  },

  onShareAppMessage() {
    return {
      title: shareTitle,
      path: '/pages/home/index',
      imageUrl: '/assets/ui/home-share-chat.jpg',
    }
  },

  onShareTimeline() {
    return { title: shareTitle, query: '', imageUrl: '/assets/ui/home-share-timeline.jpg' }
  },

  onBannerError() {
    this.setData({ bannerFailed: true })
  },

  onModuleIconError(event: WechatMiniprogram.BaseEvent) {
    const moduleIndex = Number(event.currentTarget.dataset.index)
    if (Number.isNaN(moduleIndex)) return

    this.setData({ [`modules[${moduleIndex}].iconFailed`]: true })
  },

  onModuleTap(event: WechatMiniprogram.BaseEvent) {
    const route = event.currentTarget.dataset.route
    if (typeof route !== 'string' || !route) return

    wx.navigateTo({ url: route })
  },
})
