import { watchActionAd } from '../../../runtime/action-ad'
import { foreground, inVisit } from '../../../runtime/foreground'
import {
  COUPON_BATCH_SIZE,
  MAX_COUPON_CODE_LENGTH,
  couponPlayerKey,
  getServerName,
  validateCouponRedemptionInput,
  type CouponProfile,
} from '../../../contracts/coupon-redemption'
import {
  getCouponRedemptionService,
  CouponRedemptionError,
} from '../../runtime/coupon-redemption-service'
import { createCouponProfileStore } from '../../../runtime/coupon-profile-store'
import {
  getCouponResultViewModel,
  type CouponResultViewModel,
} from '../../../presenters/coupon-redemption-presenter'

const DEFAULT_COUPON_CODE = 'UPDATE2612'

interface PlayerOption extends CouponProfile {
  serverName: string
  checked: boolean
}

interface PlayerResult {
  id: string
  profile: PlayerOption
  result: CouponResultViewModel | null
}

const profileIdentity = (profile: CouponProfile): string =>
  JSON.stringify([profile.id, couponPlayerKey(profile)])

const emptyResults = () => ({
  results: [] as PlayerResult[],
  completedCount: 0,
  progressPercent: 0,
  processingEnd: 0,
})

Page({
  requestVersion: 0,
  isUnloaded: false,
  activeProfileId: null as string | null,
  data: {
    retryCount: 0,
    watchingAd: false,
    couponNo: DEFAULT_COUPON_CODE,
    couponError: '',
    playerError: '',
    focusCoupon: false,
    players: [] as PlayerOption[],
    selectedCount: 0,
    submitDisabled: true,
    isSubmitting: false,
    ...emptyResults(),
  },

  onLoad() {
    this.requestVersion = 0
    this.isUnloaded = false
    this.activeProfileId = null
  },

  onShow() {
    this.refreshPlayers()
  },

  onUnload() {
    this.isUnloaded = true
    this.requestVersion += 1
  },

  refreshPlayers() {
    const store = createCouponProfileStore(wx).load()
    const activeChanged = this.activeProfileId !== store.activeProfileId
    const previous = this.data.players
    // 歷史設定可重複，兌換清單只顯示一次，優先採用目前設定。
    const unique = new Map<string, CouponProfile>()
    for (const profile of store.profiles) {
      const key = couponPlayerKey(profile)
      if (!unique.has(key) || profile.id === store.activeProfileId) unique.set(key, profile)
    }
    const profiles = [...unique.values()]
    const changed =
      activeChanged ||
      profiles.length !== previous.length ||
      profiles.some(
        (profile, index) => profileIdentity(profile) !== profileIdentity(previous[index]!),
      )
    if (!changed) return
    this.activeProfileId = store.activeProfileId
    this.requestVersion += 1

    const previousSelection = new Set(
      previous.filter(({ checked }) => checked).map(profileIdentity),
    )
    const players = profiles.map((profile) => ({
      ...profile,
      serverName: getServerName(profile.gameServerId),
      checked: activeChanged
        ? profile.id === store.activeProfileId
        : previousSelection.has(profileIdentity(profile)) ||
          (profile.id === store.activeProfileId &&
            previous.some((old) => old.id === profile.id && old.checked)),
    }))
    this.updateSelection(players, true)
  },

  updateSelection(players: PlayerOption[], resetForm = false) {
    const selectedCount = players.filter(({ checked }) => checked).length
    this.setData({
      ...(resetForm ? { isSubmitting: false, couponError: '', focusCoupon: false } : {}),
      retryCount: 0,
      players,
      selectedCount,
      playerError: '',
      submitDisabled: selectedCount === 0,
      ...emptyResults(),
    })
  },

  onSelectionChange(event: WechatMiniprogram.CustomEvent<{ value: string[] }>) {
    if (this.data.watchingAd || this.data.isSubmitting) return
    const selected = new Set(event.detail.value)
    this.updateSelection(
      this.data.players.map((profile) => ({
        ...profile,
        checked: selected.has(profile.id),
      })),
    )
  },

  onToggleAll() {
    if (this.data.watchingAd || this.data.isSubmitting) return
    const checked = this.data.selectedCount !== this.data.players.length
    this.updateSelection(this.data.players.map((profile) => ({ ...profile, checked })))
  },

  onCouponInput(event: WechatMiniprogram.Input) {
    if (this.data.watchingAd || this.data.isSubmitting) return
    this.setData({ retryCount: 0, couponNo: event.detail.value, couponError: '' })
  },

  onCouponBlur() {
    this.setData({ focusCoupon: false })
  },

  onOpenSettings() {
    if (this.data.watchingAd || this.data.isSubmitting) return
    wx.navigateTo({ url: '/subpkg-coupon/pages/settings/index' })
  },

  async onSubmit() {
    if (this.data.watchingAd || this.data.isSubmitting) return
    const version = this.requestVersion
    const visit = foreground()
    if (this.isUnloaded || !visit.visible) return
    this.refreshPlayers()
    if (version !== this.requestVersion) return
    const profiles = this.data.players.filter(({ checked }) => checked)
    if (!profiles.length) return

    const couponNo = this.data.couponNo
    const validation = validateCouponRedemptionInput({ ...profiles[0], couponNo })
    if (validation.code === 'coupon-required' || validation.code === 'coupon-too-long') {
      this.setData({
        couponError:
          validation.code === 'coupon-required'
            ? '請輸入或貼上兌換碼。'
            : `請將兌換碼縮短至 ${MAX_COUPON_CODE_LENGTH} 個字元以內。`,
        focusCoupon: true,
      })
      return
    }
    if (validation.code !== 'valid') {
      this.setData({ playerError: '請到玩家設定確認伺服器與遊戲內暱稱。' })
      return
    }

    if (!this.data.retryCount) {
      this.setData({ watchingAd: true })
      const completed = await watchActionAd('coupon')
      if (this.isUnloaded) return
      this.setData({ watchingAd: false })
      if (!completed || !inVisit(visit)) return
      // 廣告結束後重新核對本機名單，不能將觀看權益移給新玩家。
      this.refreshPlayers()
      if (version !== this.requestVersion) return
    }
    const retry = new Set<string>()
    const requestVersion = ++this.requestVersion
    const isCurrent = () => !this.isUnloaded && requestVersion === this.requestVersion
    const results: PlayerResult[] = profiles.map((profile) => ({
      id: profile.id,
      profile,
      result: null,
    }))
    this.setData({
      ...emptyResults(),
      retryCount: 0,
      results: [...results],
      processingEnd: COUPON_BATCH_SIZE,
      isSubmitting: true,
      couponError: '',
      playerError: '',
      focusCoupon: false,
      submitDisabled: true,
    })

    const service = getCouponRedemptionService()
    for (let index = 0; index < profiles.length; index += COUPON_BATCH_SIZE) {
      const players = profiles.slice(index, index + COUPON_BATCH_SIZE)
      try {
        const replies =
          profiles.length === 1
            ? [await service.submit({ ...players[0]!, couponNo })]
            : await service.submitBatch(players, couponNo)
        replies.forEach((reply, offset) => {
          const profile = players[offset]!
          if (reply.code === 'retry-later' || reply.code === 'rate-limited') retry.add(profile.id)
          results[index + offset] = {
            id: profile.id,
            profile,
            result: getCouponResultViewModel(reply),
          }
        })
      } catch (error) {
        const result = getCouponResultViewModel(
          error instanceof CouponRedemptionError
            ? error
            : { code: 'unknown', message: '結果未確認，請先到官方頁面確認再嘗試。' },
        )
        players.forEach((profile, offset) => {
          if (
            error instanceof CouponRedemptionError &&
            (error.code === 'retry-later' || error.code === 'rate-limited')
          )
            retry.add(profile.id)
          results[index + offset] = { id: profile.id, profile, result }
        })
      }
      if (!isCurrent()) return
      const completedCount = index + players.length
      const isSubmitting = completedCount < profiles.length
      this.setData({
        results: [...results],
        completedCount,
        processingEnd: completedCount + COUPON_BATCH_SIZE,
        progressPercent: Math.round((completedCount * 100) / profiles.length),
        isSubmitting,
        submitDisabled: isSubmitting,
        // 僅保留明確失敗的本次代碼和玩家。結果未知時不能自動重送。
        ...(isSubmitting
          ? {}
          : retry.size
            ? {
                players: this.data.players.map((player) => ({
                  ...player,
                  checked: retry.has(player.id),
                })),
                selectedCount: retry.size,
                retryCount: retry.size,
              }
            : { couponNo: '' }),
      })
    }
  },
})
