import {
  GAME_SERVERS,
  MAX_COUPON_PROFILES,
  MAX_COUPON_USER_NAME_LENGTH,
  getServerName,
  type CouponProfileInput,
} from '../../../contracts/coupon-redemption'
import { createCouponProfileStore } from '../../../runtime/coupon-profile-store'
import {
  buildCouponSettingsViewModel,
  type CouponSettingsProfileViewModel,
} from '../../../presenters/coupon-redemption-presenter'

const emptyForm = (): CouponProfileInput => ({
  gameServerId: GAME_SERVERS[0].id,
  userNo: '',
})

Page({
  data: {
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
    this.refresh()
  },

  onShow() {
    this.refresh()
  },

  refresh() {
    const viewModel = buildCouponSettingsViewModel(createCouponProfileStore(wx).load())
    if (
      this.data.editingId &&
      !viewModel.profiles.some((profile) => profile.id === this.data.editingId)
    ) {
      this.onAddProfile()
    }
    this.setData({
      profiles: viewModel.profiles,
      isEmpty: viewModel.isEmpty,
    })
  },

  onAddProfile() {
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
    const id = event.currentTarget.dataset.id
    if (typeof id !== 'string') return
    const profile = createCouponProfileStore(wx)
      .load()
      .profiles.find((item) => item.id === id)
    if (!profile) return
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
    if (!this.data.deleteTargetId) return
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
