import {
  GAME_SERVERS,
  MAX_COUPON_PROFILES,
  MAX_COUPON_USER_NAME_LENGTH,
  getServerName,
  type CouponProfileInput,
} from '../../../contracts/coupon-redemption'
import { openProfileSession } from '../../runtime/profile-session'
import {
  createCouponProfileStore,
  type ProfileSnapshot,
} from '../../../runtime/coupon-profile-store'
import {
  buildCouponSettingsViewModel,
  type CouponSettingsProfileViewModel,
} from '../../../presenters/coupon-redemption-presenter'

const emptyForm = (): CouponProfileInput => ({
  gameServerId: GAME_SERVERS[0].id,
  userNo: '',
})

Page({
  session: undefined as ReturnType<typeof openProfileSession> | undefined,
  preview: undefined as ProfileSnapshot | undefined,
  editingOriginal: '',
  data: {
    storageNotice: '',
    canRecover: false,
    gameServers: GAME_SERVERS,
    maxProfiles: MAX_COUPON_PROFILES,
    profiles: [] as CouponSettingsProfileViewModel[],
    form: emptyForm(),
    serverError: '',
    userNoError: '',
    focusUserNo: false,
    gameServerName: getServerName(GAME_SERVERS[0].id),
    gameServerIndex: 0,
    editingId: null as string | null,
    deleteTargetId: null as string | null,
    deleteTargetName: '',
    isEmpty: true,
  },

  onLoad() {
    this.session = openProfileSession('coupon-profiles')
    this.refresh()
  },

  onShow() {
    this.refresh()
  },

  onUnload() {
    this.session?.release()
    this.preview = undefined
  },

  refresh() {
    const identity = this.session?.status()
    if (identity === 'unavailable') {
      this.onCancelDeleteProfile()
      this.setData({
        profiles: [],
        isEmpty: true,
        storageNotice: '無法讀取玩家設定。請重新讀取後再操作。',
        canRecover: false,
      })
      return
    }
    if (identity === 'different') {
      this.session?.release()
      this.session = openProfileSession('coupon-profiles')
      this.onAddProfile()
      this.onCancelDeleteProfile()
    }
    const snapshot = createCouponProfileStore(wx).inspect()
    if (this.preview?.original !== snapshot.original || this.preview.status !== snapshot.status)
      this.onCancelDeleteProfile()
    this.preview = snapshot
    const viewModel = buildCouponSettingsViewModel(snapshot.store)
    const damaged = snapshot.status === 'damaged'
    const unavailable = snapshot.status === 'unavailable'
    if (
      !unavailable &&
      !damaged &&
      this.data.editingId &&
      !viewModel.profiles.some((p) => p.id === this.data.editingId)
    )
      this.onAddProfile()
    const issue = snapshot.invalidCount
      ? snapshot.invalidCount + ' 筆資料無法使用。'
      : '目前選擇已失效。'
    this.setData({
      profiles: viewModel.profiles,
      isEmpty: viewModel.isEmpty,
      storageNotice: unavailable
        ? '無法讀取玩家設定。請重新讀取後再操作。'
        : damaged
          ? issue +
            '可復原 ' +
            viewModel.profiles.length +
            ' 位玩家。請核對清單，原件將另存於此裝置，復原後需重新選用。'
          : '',
      canRecover: damaged,
    })
  },

  canWrite() {
    if (this.data.storageNotice) return false
    if (this.session && !this.session.current()) {
      this.refresh()
      return false
    }
    const latest = createCouponProfileStore(wx).inspect()
    if (
      latest.status === 'unavailable' ||
      latest.status === 'damaged' ||
      (this.preview &&
        (this.preview.original !== latest.original || this.preview.status !== latest.status))
    ) {
      this.refresh()
      wx.showToast({ title: '設定已變更，請重新核對', icon: 'none' })
      return false
    }
    return true
  },

  onRecoverProfiles() {
    if (!this.data.canRecover || !this.preview || !this.session?.current()) return
    try {
      createCouponProfileStore(wx).recover(this.preview)
      this.onCancelDeleteProfile()
      wx.showToast({ title: '已備份並復原', icon: 'success' })
    } catch (error) {
      wx.showToast({ title: error instanceof Error ? error.message : '無法復原設定', icon: 'none' })
    }
    this.refresh()
  },

  onAddProfile() {
    this.editingOriginal = ''
    this.setData({
      form: emptyForm(),
      serverError: '',
      userNoError: '',
      focusUserNo: false,
      editingId: null,
      gameServerName: getServerName(GAME_SERVERS[0].id),
      gameServerIndex: 0,
    })
  },

  onEditProfile(event: WechatMiniprogram.BaseEvent) {
    if (!this.canWrite()) return
    const id = event.currentTarget.dataset.id
    if (typeof id !== 'string') return
    const profile = createCouponProfileStore(wx)
      .load()
      .profiles.find((item) => item.id === id)
    if (!profile) return
    this.editingOriginal = JSON.stringify(profile)
    this.setData({
      editingId: id,
      serverError: '',
      userNoError: '',
      focusUserNo: false,
      form: {
        gameServerId: profile.gameServerId,
        userNo: profile.userNo,
      },
      gameServerName: getServerName(profile.gameServerId),
      gameServerIndex: GAME_SERVERS.findIndex((server) => server.id === profile.gameServerId),
    })
  },

  onServerChange(event: WechatMiniprogram.PickerChange) {
    const index = Number(event.detail.value)
    const server = GAME_SERVERS[index]
    if (!server) return
    this.setData({
      'form.gameServerId': server.id,
      serverError: '',
      gameServerName: server.name,
      gameServerIndex: index,
    })
  },

  onUserNoInput(event: WechatMiniprogram.Input) {
    this.setData({ 'form.userNo': event.detail.value, userNoError: '' })
  },

  onUserNoBlur() {
    this.setData({ focusUserNo: false })
  },

  onSaveProfile() {
    if (!this.canWrite()) return
    const { gameServerId, userNo } = this.data.form
    const nickname = userNo.trim()
    const serverError = GAME_SERVERS.some(({ id }) => id === gameServerId)
      ? ''
      : '請從清單選擇伺服器。'
    const userNoError = !nickname
      ? '請輸入遊戲內暱稱。'
      : [...nickname].length > MAX_COUPON_USER_NAME_LENGTH
        ? `請將遊戲內暱稱縮短至 ${MAX_COUPON_USER_NAME_LENGTH} 個字元以內。`
        : ''
    if (serverError || userNoError) {
      this.setData({ serverError, userNoError, focusUserNo: !serverError })
      return
    }
    const store = createCouponProfileStore(wx)
    try {
      if (this.data.editingId) {
        if (
          this.editingOriginal !==
          JSON.stringify(store.load().profiles.find((item) => item.id === this.data.editingId))
        ) {
          wx.showToast({ title: '玩家已變更，請重新編輯', icon: 'none' })
          return
        }
        store.updateProfile(this.data.editingId, this.data.form)
      } else {
        store.saveProfile(this.data.form)
      }
      wx.showToast({ title: '設定已保存', icon: 'success' })
      this.onAddProfile()
      this.refresh()
    } catch (error) {
      wx.showToast({
        title: error instanceof Error ? error.message : '設定無法保存',
        icon: 'none',
      })
    }
  },

  onUseProfile(event: WechatMiniprogram.BaseEvent) {
    if (!this.canWrite()) return
    const id = event.currentTarget.dataset.id
    if (typeof id !== 'string') return
    try {
      createCouponProfileStore(wx).setActiveProfile(id)
      wx.navigateBack()
    } catch (error) {
      wx.showToast({
        title: error instanceof Error ? error.message : '設定無法使用',
        icon: 'none',
      })
    }
  },

  onRequestDeleteProfile(event: WechatMiniprogram.BaseEvent) {
    if (!this.canWrite()) return
    const id = event.currentTarget.dataset.id
    if (typeof id !== 'string') return
    const profile = createCouponProfileStore(wx)
      .load()
      .profiles.find((item) => item.id === id)
    if (!profile) return
    this.setData({ deleteTargetId: id, deleteTargetName: profile.userNo })
  },

  onCancelDeleteProfile() {
    this.setData({ deleteTargetId: null, deleteTargetName: '' })
  },

  onConfirmDeleteProfile() {
    if (!this.data.deleteTargetId || !this.canWrite()) return
    try {
      createCouponProfileStore(wx).deleteProfile(this.data.deleteTargetId)
      wx.showToast({ title: '設定已刪除', icon: 'success' })
      this.setData({ deleteTargetId: null, deleteTargetName: '' })
      this.refresh()
    } catch (error) {
      wx.showToast({
        title: error instanceof Error ? error.message : '設定無法刪除',
        icon: 'none',
      })
    }
  },
})
