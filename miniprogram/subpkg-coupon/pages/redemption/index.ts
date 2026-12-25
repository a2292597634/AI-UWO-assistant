import { watchActionAd } from '../../../runtime/action-ad'
import {
  COUPON_BATCH_SIZE,
  MAX_COUPON_CODE_LENGTH,
  couponPlayerKey,
  getServerName,
  validateCouponRedemptionInput,
  type CouponProfile,
  type CouponRedemptionServiceCode,
} from '../../../contracts/coupon-redemption'
import {
  getCouponRedemptionService,
  CouponRedemptionError,
} from '../../runtime/coupon-redemption-service'
import { foreground, inVisit } from '../../../runtime/foreground'
import { openProfileSession } from '../../runtime/profile-session'
import {
  createCouponProfileStore,
  type ProfileSnapshot,
} from '../../../runtime/coupon-profile-store'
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

const canRetry = (code: CouponRedemptionServiceCode) =>
  code === 'retry-later' || code === 'rate-limited'

const emptyResults = () => ({
  results: [] as PlayerResult[],
  completedCount: 0,
  progressPercent: 0,
  processingEnd: 0,
})

Page({
  session: undefined as ReturnType<typeof openProfileSession> | undefined,
  preview: undefined as ProfileSnapshot | undefined,
  receipt: undefined as { original: string; progress: ReturnType<typeof emptyResults> } | undefined,
  requestVersion: 0,
  isUnloaded: false,
  activeProfileId: null as string | null,
  data: {
    retryCount: 0,
    watchingAd: false,
    couponNo: DEFAULT_COUPON_CODE,
    couponError: '',
    playerError: '',
    storageNotice: '',
    focusCoupon: false,
    players: [] as PlayerOption[],
    selectedCount: 0,
    submitDisabled: true,
    isSubmitting: false,
    ...emptyResults(),
  },

  onLoad() {
    this.session = openProfileSession('coupon-redeem')
    this.requestVersion = 0
    this.isUnloaded = false
    this.activeProfileId = null
  },

  onShow() {
    this.refreshPlayers()
  },

  onUnload() {
    this.session?.release()
    this.preview = undefined
    this.receipt = undefined
    this.isUnloaded = true
    this.requestVersion += 1
  },

  refreshPlayers(
    snapshot = createCouponProfileStore(wx).inspect(),
    resetSelection = false,
    verified?: 'same' | 'different' | 'unavailable',
  ) {
    const identity = verified ?? this.session?.status()
    const differentAccount = identity !== 'same'
    if (differentAccount) {
      if (identity !== 'unavailable') {
        this.receipt = undefined
        this.session?.release()
        this.session = openProfileSession('coupon-redeem')
      }
      this.setData({ couponNo: '' })
    }
    const storageNotice =
      identity === 'unavailable' || snapshot.status === 'unavailable'
        ? '玩家設定讀取失敗，請到玩家設定重新讀取。'
        : snapshot.status === 'damaged'
          ? '玩家設定需要核對，請先查看並復原。'
          : ''
    // 回包前的暫時讀取錯誤只遮蔽畫面，不丟掉同一頁正在等待的回執。
    if (
      this.data.isSubmitting &&
      !resetSelection &&
      identity !== 'different' &&
      (storageNotice || snapshot.original === this.preview?.original)
    ) {
      if (storageNotice)
        this.setData({ players: [], selectedCount: 0, ...emptyResults(), storageNotice })
      return
    }
    const clear = resetSelection || differentAccount || !!storageNotice || !!this.data.storageNotice
    this.preview = snapshot
    const store = storageNotice ? { profiles: [], activeProfileId: null } : snapshot.store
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
    if (
      !changed &&
      !clear &&
      (!this.data.retryCount || snapshot.original === this.receipt?.original)
    )
      return
    this.activeProfileId = store.activeProfileId
    this.requestVersion += 1

    const previousSelection = new Set(
      previous.filter(({ checked }) => checked).map(profileIdentity),
    )
    const players = profiles.map((profile) => ({
      ...profile,
      serverName: getServerName(profile.gameServerId),
      checked: clear
        ? false
        : activeChanged
          ? profile.id === store.activeProfileId
          : previousSelection.has(profileIdentity(profile)),
    }))
    if (!storageNotice && snapshot.original !== this.receipt?.original) this.receipt = undefined
    this.updateSelection(
      players,
      true,
      storageNotice,
      clear && players.length ? '請重新勾選玩家。' : '',
      !differentAccount ? this.receipt?.progress : undefined,
    )
  },

  updateSelection(
    players: PlayerOption[],
    resetForm = false,
    storageNotice = '',
    playerError = '',
    progress = emptyResults(),
  ) {
    if (!resetForm) this.receipt = undefined
    const selectedCount = players.filter(({ checked }) => checked).length
    this.setData({
      ...(resetForm ? { isSubmitting: false, couponError: '', focusCoupon: false } : {}),
      retryCount: 0,
      players,
      selectedCount,
      playerError,
      storageNotice,
      submitDisabled: selectedCount === 0,
      ...progress,
    })
  },

  onSelectionChange(event: WechatMiniprogram.CustomEvent<{ value: string[] }>) {
    if (this.data.watchingAd || this.data.isSubmitting || this.data.storageNotice) return
    const selected = new Set(event.detail.value)
    this.updateSelection(
      this.data.players.map((profile) => ({
        ...profile,
        checked: selected.has(profile.id),
      })),
    )
  },

  onToggleAll() {
    if (this.data.watchingAd || this.data.isSubmitting || this.data.storageNotice) return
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

  selectionCurrent() {
    const latest = createCouponProfileStore(wx).inspect()
    const identity = this.session?.status()
    if (
      identity !== 'same' ||
      latest.status !== 'ready' ||
      latest.original !== this.preview?.original
    ) {
      this.refreshPlayers(latest, true, identity)
      return false
    }
    return true
  },

  async onSubmit() {
    if (
      this.data.watchingAd ||
      this.isUnloaded ||
      this.data.isSubmitting ||
      !foreground().visible ||
      !this.selectionCurrent()
    )
      return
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

    const visit = foreground()
    const original = this.preview!.original
    if (!this.data.retryCount) {
      const version = this.requestVersion
      this.setData({ watchingAd: true })
      const completed = await watchActionAd('coupon')
      if (this.isUnloaded) return
      this.setData({ watchingAd: false })
      if (
        !completed ||
        version !== this.requestVersion ||
        !this.selectionCurrent() ||
        this.preview?.original !== original ||
        !inVisit(visit)
      )
        return
    }
    const retry = new Set<string>()
    this.receipt = undefined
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
          if (canRetry(reply.code)) retry.add(profile.id)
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
          if (error instanceof CouponRedemptionError && canRetry(error.code)) retry.add(profile.id)
          results[index + offset] = { id: profile.id, profile, result }
        })
      }
      if (!isCurrent()) return
      const latest = createCouponProfileStore(wx).inspect()
      const identity = this.session?.status()
      const unchanged =
        identity === 'same' &&
        latest.status === 'ready' &&
        latest.original === original &&
        !this.data.storageNotice
      const completedCount = index + players.length
      const isSubmitting = completedCount < profiles.length && inVisit(visit) && unchanged
      const paused = !isSubmitting && completedCount < profiles.length
      if (paused) {
        for (const row of results.slice(completedCount)) {
          row.result = {
            statusClass: 'ui-status--review',
            label: '未送出',
            message: '已暫停後續提交，請重新選擇。',
          }
        }
      }
      const progress = {
        results: [...results],
        completedCount,
        processingEnd: completedCount + COUPON_BATCH_SIZE,
        progressPercent: Math.round((completedCount * 100) / profiles.length),
      }
      if (!isSubmitting) this.receipt = { original, progress }
      if (!unchanged) {
        this.setData({ couponNo: '' })
        this.refreshPlayers(latest, true, identity)
        return
      }
      this.setData({
        ...progress,
        isSubmitting,
        submitDisabled: isSubmitting || paused || !unchanged,
        ...(paused
          ? {
              players: this.data.players.map((player) => ({ ...player, checked: false })),
              selectedCount: 0,
            }
          : {}),
        ...(isSubmitting
          ? {}
          : !paused && retry.size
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
      if (!isSubmitting) return
    }
  },
})
