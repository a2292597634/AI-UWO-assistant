Component({
  options: {
    styleIsolation: 'apply-shared',
  },

  properties: {
    configOpened: { type: Boolean, value: false },
    configName: {
      type: String,
      value: '',
    },
    configStatus: {
      type: String,
      value: 'new',
    },
    authStatus: {
      type: String,
      value: 'guest',
    },
    activeConfigId: {
      type: String,
      value: '',
    },
    configList: {
      type: Array,
      value: [],
    },
    unclassifiedConfigs: {
      type: Array,
      value: [],
    },
    listState: {
      type: String,
      value: 'idle',
    },
    listError: {
      type: String,
      value: '',
    },
    loadError: {
      type: String,
      value: '',
    },
    busy: {
      type: String,
      value: '',
    },
    expanded: {
      type: Boolean,
      value: false,
    },
    shareStatus: {
      type: String,
      value: 'idle',
    },
    integratedHeader: {
      type: Boolean,
      value: false,
    },
    prominentShare: {
      type: Boolean,
      value: false,
    },
  },

  observers: {
    'expanded, busy, activeConfigId'() {
      if (this.data.moreOpen) this.setData({ moreOpen: false })
    },
  },

  data: {
    moreOpen: false,
    busyLabels: {
      loading: '載入中',
      saving: '保存中',
      deleting: '刪除中',
      renaming: '改名中',
    },
  },

  methods: {
    onToggle() {
      this.triggerEvent('toggle')
    },

    onShare() {
      if (!this.data.busy) this.triggerEvent('share')
    },

    onLogin() {
      if (!this.data.busy) this.triggerEvent('login')
    },

    onSave() {
      if (!this.data.busy) this.triggerEvent('save')
    },

    onSaveAs() {
      if (!this.data.busy) this.triggerEvent('save-as')
    },

    onRename() {
      if (!this.data.busy) this.triggerEvent('rename')
    },

    onDelete() {
      if (!this.data.busy) this.triggerEvent('delete')
    },

    onNew() {
      if (!this.data.busy) this.triggerEvent('new')
    },

    onMore() {
      if (!this.data.busy) this.setData({ moreOpen: !this.data.moreOpen })
    },

    onReload() {
      if (!this.data.busy) this.triggerEvent('reload')
    },

    onLoad(event: WechatMiniprogram.BaseEvent) {
      if (this.data.busy && this.data.busy !== 'loading') return
      const id = event.currentTarget.dataset.id
      this.triggerEvent('load', { id })
    },

    onClassify(event: WechatMiniprogram.BaseEvent) {
      if (this.data.busy) return
      const { id, scope } = event.currentTarget.dataset
      this.triggerEvent('classify', { id, scope })
    },

    onRetry() {
      if (!this.data.busy) this.triggerEvent('retry')
    },
  },
})
