import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(__dirname, '../..')
const COMPONENT_ROOT = 'miniprogram/components'
const COMPONENT_FILES = ['index.ts', 'index.wxml', 'index.wxss', 'index.json'] as const

const P3_COLOR_TOKENS = [
  '--uwo-color-canvas',
  '--uwo-color-surface',
  '--uwo-color-surface-muted',
  '--uwo-color-ink',
  '--uwo-color-text-primary',
  '--uwo-color-text-secondary',
  '--uwo-color-accent-brass',
  '--uwo-color-accent-text',
  '--uwo-color-success',
  '--uwo-color-warning',
  '--uwo-color-danger',
  '--uwo-color-border-subtle',
  '--uwo-color-border-strong',
] as const

const P3_FONT_TOKENS = [
  '--uwo-font-family-body',
  '--uwo-font-family-display',
  '--uwo-font-size-page-title',
  '--uwo-font-size-section-title',
  '--uwo-font-size-emphasis',
  '--uwo-font-size-body',
  '--uwo-font-size-supporting',
  '--uwo-font-size-minimum-action',
] as const

const P3_SPACE_TOKENS = [
  '--uwo-space-1',
  '--uwo-space-2',
  '--uwo-space-3',
  '--uwo-space-4',
  '--uwo-space-6',
  '--uwo-space-8',
  '--uwo-space-12',
] as const

const P3_RADIUS_TOKENS = [
  '--uwo-radius-control',
  '--uwo-radius-card',
  '--uwo-radius-sheet',
  '--uwo-radius-pill',
] as const

const P3_SHADOW_TOKENS = ['--uwo-shadow-elevated', '--uwo-shadow-sheet'] as const

const P3_TOKENS = new Set<string>([
  ...P3_COLOR_TOKENS,
  ...P3_FONT_TOKENS,
  ...P3_SPACE_TOKENS,
  ...P3_RADIUS_TOKENS,
  ...P3_SHADOW_TOKENS,
])

const COLOR_PROPERTIES =
  /^(?:color|background(?:-color)?|border(?:-(?:top|right|bottom|left))?|border(?:-[a-z]+)?-color|outline|outline-color|fill|stroke)$/
const IMAGE_PROPERTIES = /^(?:background-image|mask-image|-webkit-mask-image)$/
const SPACE_PROPERTIES =
  /^(?:margin|padding|gap|row-gap|column-gap)(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?$/
const RADIUS_PROPERTIES =
  /^border-(?:radius|(?:top|bottom)-(?:left|right)-radius|(?:start|end)-(?:start|end)-radius)$/
const FILTER_PROPERTIES = /^(?:-webkit-)?(?:backdrop-)?filter$/
const NON_ZERO_CSS_LENGTH = /(?:^|[\s(,+-])[1-9]\d*(?:\.\d+)?(?:rpx|px|em|rem|vw|vh|%)\b/i
const CSS_WIDE_VALUE = /^(?:inherit|initial|revert|revert-layer|unset)$/i
const NO_VISUAL_VALUE = /^(?:none|inherit|initial|revert|revert-layer|unset)$/i

const COMPONENT_CONTRACTS = [
  {
    name: 'config-bar',
    events: [
      'toggle',
      'login',
      'save',
      'save-as',
      'rename',
      'delete',
      'new',
      'reload',
      'load',
      'classify',
      'retry',
    ],
  },
  { name: 'config-list-modal', events: ['close', 'select'] },
  { name: 'config-name-modal', events: ['cancel', 'confirm', 'input'] },
  { name: 'config-conflict-modal', events: ['reload', 'force', 'cancel'] },
  { name: 'mode-tabs', events: ['change'] },
  { name: 'officer-action-sheet', events: ['dismiss', 'lock', 'remove', 'ban'] },
  {
    name: 'skill-picker-sheet',
    events: [
      'dismiss',
      'kind-change',
      'category-change',
      'search-input',
      'skill-tap',
      'select',
      'reach-end',
    ],
  },
  { name: 'result-preview-sheet', events: ['cancel', 'apply', 'undo', 'dismiss-undo'] },
  { name: 'status-badge', events: [] },
  { name: 'empty-state', events: ['action'] },
] as const

const PAGE_PATHS = [
  'miniprogram/subpkg-fleet/pages/index',
  'miniprogram/pages/adventure-fleet',
] as const
const PAGE_COMPONENT_CONTRACTS = COMPONENT_CONTRACTS.filter(
  ({ name }) => name !== 'config-list-modal',
)
const PAGE_COMPONENT_OMISSIONS: Partial<Record<(typeof PAGE_PATHS)[number], Set<string>>> = {
  'miniprogram/subpkg-fleet/pages/index': new Set(['status-badge']),
}

const pageComponentContracts = (pagePath: (typeof PAGE_PATHS)[number]) =>
  PAGE_COMPONENT_CONTRACTS.filter(({ name }) => !PAGE_COMPONENT_OMISSIONS[pagePath]?.has(name))

const readProjectFile = (relativePath: string): string =>
  readFileSync(resolve(ROOT, relativePath), 'utf8')

const projectFileExists = (relativePath: string): boolean => existsSync(resolve(ROOT, relativePath))

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const readDeclarations = (wxss: string): Array<{ property: string; value: string }> =>
  [
    ...wxss.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(?:^|[;{])\s*([a-z-]+)\s*:\s*([^;{}]+)/gim),
  ].map(([, property, value]) => ({ property: property.toLowerCase(), value: value.trim() }))

const readTokenReferences = (value: string): string[] =>
  [...value.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)].map((match) => match[1])

const isLocalUrlValue = (value: string): boolean => {
  const match = /^url\(\s*(?:(['"])(.*?)\1|([^'"]+?))\s*\)$/i.exec(value)
  const path = (match?.[2] ?? match?.[3])?.trim()
  return (
    path !== undefined &&
    path !== '' &&
    !/^[a-z][a-z0-9+.-]*:/i.test(path) &&
    !path.startsWith('//') &&
    !path.startsWith('#') &&
    !path.includes('\\')
  )
}

const removeTokenReferences = (value: string, tokens: readonly string[]): string =>
  tokens.reduce(
    (remaining, token) => remaining.replace(new RegExp(`var\\(\\s*${token}\\s*\\)`, 'gi'), ' '),
    value,
  )

describe('配隊共享元件文件架構', () => {
  it('共享元件均提供微信原生 Component 的四件必要文件', () => {
    const missingFiles = COMPONENT_CONTRACTS.flatMap(({ name }) =>
      COMPONENT_FILES.map((file) => `${COMPONENT_ROOT}/${name}/${file}`),
    ).filter((relativePath) => !projectFileExists(relativePath))

    expect(missingFiles).toEqual([])
  })

  describe.each(COMPONENT_CONTRACTS)('$name 契約', ({ name, events }) => {
    const componentPath = `${COMPONENT_ROOT}/${name}`

    it('index.json 宣告為微信原生 Component', () => {
      const jsonPath = `${componentPath}/index.json`
      if (!projectFileExists(jsonPath)) return

      expect(JSON.parse(readProjectFile(jsonPath))).toMatchObject({ component: true })
    })

    it('只使用 P3 Design Foundation Token 建立元件視覺', () => {
      const wxssPath = `${componentPath}/index.wxss`
      if (!projectFileExists(wxssPath)) return

      const wxss = readProjectFile(wxssPath)
      const tokenReferences = readTokenReferences(wxss)
      const unsupportedTokens = tokenReferences.filter((token) => !P3_TOKENS.has(token))
      const declarations = readDeclarations(wxss)

      expect(tokenReferences.length).toBeGreaterThan(0)
      expect(unsupportedTokens).toEqual([])
      expect(wxss).not.toMatch(/#[0-9a-f]{3,8}\b|(?:rgb|hsl)a?\s*\(/i)
      expect(wxss).not.toMatch(/(?:repeating-)?(?:linear|radial|conic)-gradient\s*\(/i)

      for (const { property, value } of declarations) {
        if (COLOR_PROPERTIES.test(property)) {
          const declarationTokens = readTokenReferences(value)
          const usesColorToken = declarationTokens.some((token) =>
            P3_COLOR_TOKENS.includes(token as (typeof P3_COLOR_TOKENS)[number]),
          )
          expect(
            usesColorToken ||
              /^(?:0|none|transparent|currentcolor|inherit|initial|unset)$/i.test(value),
          ).toBe(true)
        }

        if (IMAGE_PROPERTIES.test(property)) {
          expect(NO_VISUAL_VALUE.test(value) || isLocalUrlValue(value)).toBe(true)
        }

        if (SPACE_PROPERTIES.test(property)) {
          expect(value).not.toMatch(NON_ZERO_CSS_LENGTH)
        }

        if (property === 'font') {
          const declarationTokens = readTokenReferences(value)
          const fontFamilyTokens = declarationTokens.filter((token) =>
            P3_FONT_TOKENS.slice(0, 2).includes(token as (typeof P3_FONT_TOKENS)[number]),
          )
          const fontSizeTokens = declarationTokens.filter((token) =>
            P3_FONT_TOKENS.slice(2).includes(token as (typeof P3_FONT_TOKENS)[number]),
          )
          const unsupportedShorthand = removeTokenReferences(value, P3_FONT_TOKENS)
            .replace(/\b(?:normal|italic|oblique|small-caps|bold|bolder|lighter|[1-9]00)\b/gi, ' ')
            .replace(/(?:^|\s|\/)\d+(?:\.\d+)?(?=\s|\/|$)/g, ' ')
            .replace(/[\s/]+/g, '')

          expect(
            CSS_WIDE_VALUE.test(value) ||
              (fontFamilyTokens.length === 1 &&
                fontSizeTokens.length === 1 &&
                unsupportedShorthand === '' &&
                /var\(\s*--uwo-font-family-(?:body|display)\s*\)\s*$/i.test(value)),
          ).toBe(true)
        }

        if (property === 'font-family') {
          const declarationTokens = readTokenReferences(value)
          expect(
            declarationTokens.some((token) =>
              P3_FONT_TOKENS.slice(0, 2).includes(token as (typeof P3_FONT_TOKENS)[number]),
            ) || /^(?:inherit|initial|unset)$/i.test(value),
          ).toBe(true)
        }

        if (property === 'font-size') {
          const declarationTokens = readTokenReferences(value)
          expect(
            declarationTokens.some((token) =>
              P3_FONT_TOKENS.slice(2).includes(token as (typeof P3_FONT_TOKENS)[number]),
            ),
          ).toBe(true)
        }

        if (RADIUS_PROPERTIES.test(property)) {
          const declarationTokens = readTokenReferences(value)
          const unsupportedRadiusValue = removeTokenReferences(value, P3_RADIUS_TOKENS)
            .replace(/\b0\b/g, ' ')
            .replace(/[\s/]+/g, '')
          expect(
            declarationTokens.every((token) =>
              P3_RADIUS_TOKENS.includes(token as (typeof P3_RADIUS_TOKENS)[number]),
            ) && unsupportedRadiusValue === '',
          ).toBe(true)
        }

        if (property === 'box-shadow' || property === 'text-shadow') {
          const declarationTokens = readTokenReferences(value)
          expect(
            declarationTokens.some((token) =>
              P3_SHADOW_TOKENS.includes(token as (typeof P3_SHADOW_TOKENS)[number]),
            ) || /^none$/i.test(value),
          ).toBe(true)
        }

        if (FILTER_PROPERTIES.test(property)) {
          expect(NO_VISUAL_VALUE.test(value)).toBe(true)
        }
      }
    })

    it.each(events)('以 %s 發出規格指定事件', (eventName) => {
      const scriptPath = `${componentPath}/index.ts`
      if (!projectFileExists(scriptPath)) return

      const script = readProjectFile(scriptPath)
      expect(script).toMatch(new RegExp(`\\.triggerEvent\\(\\s*['"]${escapeRegExp(eventName)}['"]`))
    })
  })
})

describe.each(PAGE_PATHS)('%s 共享元件接線', (pagePath) => {
  it('以固定路徑註冊頁面使用的共享元件', () => {
    const pageConfig = JSON.parse(readProjectFile(`${pagePath}/index.json`)) as {
      usingComponents?: Record<string, string>
    }

    const expectedRegistrations = Object.fromEntries(
      pageComponentContracts(pagePath).map(({ name }) => [
        name,
        `${pagePath.includes('/subpkg-fleet/') ? '../../../' : '../../'}components/${name}/index`,
      ]),
    )

    expect(pageConfig.usingComponents).toMatchObject(expectedRegistrations)
  })

  it('WXML 使用頁面需要的共享元件標籤', () => {
    const wxml = readProjectFile(`${pagePath}/index.wxml`)

    for (const { name } of pageComponentContracts(pagePath)) {
      expect(wxml).toMatch(new RegExp(`<${escapeRegExp(name)}(?:\\s|/?>)`))
    }
  })
})

describe('Task 5 單一配置管理共享元件契約', () => {
  const readComponentFile = (component: string, file: (typeof COMPONENT_FILES)[number]): string => {
    const relativePath = `${COMPONENT_ROOT}/${component}/${file}`
    expect(projectFileExists(relativePath), `${relativePath} 應存在`).toBe(true)
    return projectFileExists(relativePath) ? readProjectFile(relativePath) : ''
  }

  it('ConfigBar 顯示折疊配置管理模組並提供完整事件入口', () => {
    const script = readComponentFile('config-bar', 'index.ts')
    const wxml = readComponentFile('config-bar', 'index.wxml')
    const wxss = readComponentFile('config-bar', 'index.wxss')

    for (const property of [
      'configName',
      'configStatus',
      'authStatus',
      'activeConfigId',
      'configList',
      'unclassifiedConfigs',
      'listState',
      'listError',
      'loadError',
      'expanded',
      'shareStatus',
      'prominentShare',
    ]) {
      expect(script).toMatch(new RegExp(`\\b${property}\\s*:`))
    }
    expect(wxml).toContain('我的配置')
    expect(wxml).toContain('config-bar--expanded')
    expect(wxml).toContain('config-bar__status')
    expect(wxml).toMatch(/bindtap="onSave"/)
    expect(wxml).toMatch(/catchtap="onToggle"/)
    expect(wxml).toMatch(/bindtap="onLoad"/)
    expect(wxml).toMatch(/bindtap="onClassify"/)
    expect(wxml).toContain('待分類舊配置')
    expect(wxml).toContain('已保存')
    expect(wxml).toContain('尚未保存')
    expect(wxml).toContain('未選擇配置')
    expect(wxml).toContain('config-bar__login')
    expect(wxml).toContain('bindtap="onReload"')
    expect(wxml).not.toContain('離開配置')
    expect(script).toMatch(/triggerEvent\(\s*['"]share['"]\s*\)/)
    expect(wxml).toContain('class="config-bar__share"')
    expect(wxml).toContain('{{configList.length}} 套')
    expect(wxml).toMatch(/bindtap="onLoad"[\s\S]*目前使用/)
    expect(wxml).toMatch(
      /bindtap="onNew"[\s\S]*bindtap="onMore"[\s\S]*wx:if="{{moreOpen}}"[\s\S]*bindtap="onSaveAs"[\s\S]*bindtap="onRename"[\s\S]*bindtap="onDelete"/,
    )
    expect(wxml).not.toContain('配置類型')
    expect(wxml).not.toContain('戰鬥配置</button>')
    expect(wxml).toContain('config-bar__summary-copy')
    expect(wxml).toContain('config-bar__summary-meta')
    expect(wxml).toContain('config-bar__toggle-icon')
    expect(wxml).toContain('src="/assets/ui/uwo-disclosure-chevron-up.png"')
    expect(wxml).toContain('src="/assets/ui/uwo-disclosure-chevron-down.png"')
    expect(wxml).not.toMatch(/class="config-bar__summary"[\s\S]*bindtap="onToggle"/)
    expect(wxml).toMatch(/class="config-bar__toggle"[\s\S]*catchtap="onToggle"/)
    expect(wxml).not.toContain("{{expanded ? '收起' : '展開'}}")
    expect(wxss).toMatch(
      /\.config-bar__toggle\s*\{[\s\S]*width:\s*88rpx\s*!important[\s\S]*min-width:\s*88rpx\s*!important[\s\S]*max-width:\s*88rpx\s*!important[\s\S]*min-height:\s*88rpx[\s\S]*margin:\s*0\s*!important[\s\S]*flex:\s*0\s+0\s+88rpx\s*!important[\s\S]*padding:\s*0\s*!important[\s\S]*background:\s*transparent/,
    )
    expect(wxss).toMatch(
      /\.config-bar__summary\s*\{[\s\S]*width:\s*100%[\s\S]*justify-content:\s*space-between/,
    )
    expect(wxss).toMatch(
      /\.config-bar__summary-copy\s*\{[\s\S]*min-width:\s*0[\s\S]*flex:\s*1\s+1\s+auto/,
    )
    expect(wxss).toMatch(
      /\.config-bar__summary-meta\s*\{[\s\S]*flex:\s*0\s+0\s+auto[\s\S]*margin-left:\s*0/,
    )
    expect(wxss).toMatch(/\.config-bar__button\s*\{[\s\S]*margin:\s*0/)
    expect(wxss).toMatch(
      /\.config-bar__management-actions\s*\{[^}]*grid-auto-flow:\s*column[^}]*grid-auto-columns:\s*minmax\(0,\s*1fr\)/,
    )
    expect(wxss).toMatch(
      /\.config-bar__share\s*\{[\s\S]*width:\s*104rpx\s*!important[\s\S]*min-width:\s*104rpx\s*!important[\s\S]*max-width:\s*104rpx\s*!important[\s\S]*min-height:\s*88rpx[\s\S]*flex:\s*0\s+0\s+104rpx\s*!important/,
    )
    expect(wxml).toMatch(
      /<scroll-view scroll-y class="config-bar__scroll">[\s\S]*config-bar__load[\s\S]*<\/scroll-view>\s*<view class="config-bar__action-row">/,
    )
    expect(wxss).toMatch(/\.config-bar__scroll\s*\{[^}]*max-height:\s*352rpx/)
    expect(wxml).toContain('config-bar__load')
    expect(wxss).toMatch(/\.config-bar__load\s*\{[^}]*width:\s*100%[^}]*height:\s*88rpx/)
    expect(wxss).toContain('.config-bar__load--active')
    expect(wxss).toMatch(
      /\.config-bar__list-name\s*\{[\s\S]*overflow:\s*hidden[\s\S]*text-overflow:\s*ellipsis[\s\S]*white-space:\s*nowrap/,
    )
    expect(wxss).toMatch(
      /\.config-bar__toggle-icon\s*\{[\s\S]*width:\s*64rpx[\s\S]*height:\s*64rpx[\s\S]*transform:\s*scale\(3\)/,
    )
    expect(wxss).toMatch(
      /\.config-bar__toggle-icon--expanded\s*\{[\s\S]*transform:\s*scaleX\(2\.85\)\s+scaleY\(2\.82\)/,
    )
  })

  it('ConfigBar 以默認關閉的變體提供雙層配置入口與獨立分享操作', () => {
    const script = readComponentFile('config-bar', 'index.ts')
    const wxml = readComponentFile('config-bar', 'index.wxml')
    const wxss = readComponentFile('config-bar', 'index.wxss')
    const prominentWxml = wxml.split('class="config-bar__summary"')[0]

    expect(script).toMatch(
      /prominentShare:\s*\{[\s\S]*type:\s*Boolean[\s\S]*value:\s*false[\s\S]*\}/,
    )
    expect(wxml).toContain('config-bar--prominent-share')
    expect(wxml).toContain('wx:if="{{prominentShare}}"')
    expect(wxml).toContain('class="config-bar__config-toggle"')
    expect(wxml).toContain('class="config-bar__config-row config-bar__config-row--meta"')
    expect(wxml).toContain('class="config-bar__config-row config-bar__config-row--identity"')
    expect(wxml).toMatch(
      /class="config-bar__config-toggle"[\s\S]*catchtap="onToggle"[\s\S]*class="config-bar__share config-bar__share--prominent"[\s\S]*catchtap="onShare"/,
    )
    expect(wxml.match(/class="config-bar__content"/g)).toHaveLength(1)
    expect(wxss).toMatch(
      /\.config-bar--prominent-share\s+\.config-bar__summary--prominent\s*\{[\s\S]*display:\s*flex[\s\S]*align-items:\s*stretch[^}]*gap:\s*var\(--uwo-space-3\)/,
    )
    expect(wxss).toMatch(/\.config-bar\s*\{[\s\S]*flex:\s*0\s+0\s+auto/)
    // 尺寸與裝飾交由真實畫面驗收；這裡保護獨立操作、熱區與焦點契約。
    expect(wxss).toMatch(
      /\.config-bar--prominent-share\s+\.config-bar__config-toggle\s*\{[\s\S]*min-height:\s*96rpx/,
    )
    expect(wxss).toMatch(
      /\.config-bar--prominent-share\s+\.config-bar__share--prominent\s*\{[\s\S]*min-height:\s*88rpx/,
    )
    expect(wxss).toMatch(
      /\.config-bar--prominent-share\s+\.config-bar__config-label\s*\{[^}]*font-size:\s*var\(--uwo-font-size-minimum-action\)[^}]*font-weight:\s*400/,
    )
    expect(prominentWxml).toMatch(
      /config-bar__config-row config-bar__config-row--meta[\s\S]*config-bar__config-meta[\s\S]*config-bar__config-label[\s\S]*config-bar__count[\s\S]*config-bar__status/,
    )
    const [identity, meta] = prominentWxml.split('config-bar__config-row--meta')
    expect(identity).toContain('config-bar__config-row--identity')
    expect(identity).not.toContain('config-bar__count')
    expect(meta).toContain('config-bar__count')
    expect(prominentWxml).not.toContain('config-bar__share-hint')
    expect(prominentWxml).toMatch(
      /config-bar__status config-bar__status--\{\{configStatus\}\}[\s\S]*config-bar__status-label/,
    )
    expect(wxss).toMatch(
      /\.config-bar--prominent-share\s+\.config-bar__status\s*\{[\s\S]*display:\s*flex[\s\S]*min-height:\s*32rpx[\s\S]*align-items:\s*center[\s\S]*justify-content:\s*center[^}]*margin-left:\s*auto/,
    )
    expect(wxss).toMatch(
      /\.config-bar--prominent-share\s+\.config-bar__name\s*\{[\s\S]*font-size:\s*var\(--uwo-font-size-emphasis\)[\s\S]*font-weight:\s*700/,
    )
    expect(wxss).toMatch(
      /\.config-bar--prominent-share\s+\.config-bar__share--prominent\s*\{[\s\S]*font-size:\s*var\(--uwo-font-size-minimum-action\)/,
    )
    expect(wxss).toMatch(
      /\.config-bar--prominent-share\s+\.config-bar__config-toggle:focus,[\s\S]*\.config-bar__share--prominent:focus[\s\S]*outline:\s*4rpx\s+solid\s+var\(--uwo-color-accent-brass\)[\s\S]*outline-offset:\s*4rpx/,
    )
  })

  it('配隊工具列左側整合艦隊摘要，右側登入與分享相鄰', () => {
    for (const [i, page] of PAGE_PATHS.entries()) {
      const mark = '/assets/ui/feature-' + (i === 0 ? 'battle' : 'adventure') + '-fleet.png'
      expect(readProjectFile(page + '/index.wxml')).toContain('src="' + mark + '"')
      expect(projectFileExists('miniprogram' + mark)).toBe(true)
      expect(readProjectFile(page + '/index.wxss')).toContain('/config-bar/fleet-context.wxss')
    }
    const styles = readProjectFile('miniprogram/components/config-bar/fleet-context.wxss')
    expect(styles).toMatch(/\.fleet-context\s*\{[^}]*var\(--uwo-/)
    const css = readComponentFile('config-bar', 'index.wxss')
    expect(css).toMatch(/\.config-bar__login\s*\{[^}]*margin:\s*0 0 0 auto !important/)
    expect(css).toMatch(/\.config-bar__login-label\s*\{[^}]*background:\s*var\(--uwo-color-ink\)/)
  })

  it('配隊登入與分享共用緊湊外觀及完整點擊範圍', () => {
    const wxml = readComponentFile('config-bar', 'index.wxml')
    const wxss = readComponentFile('config-bar', 'index.wxss')
    expect(wxml).toMatch(
      /<button\s+[^>]*class="config-bar__login"[^>]*catchtap="onLogin"[^>]*>\s*<text class="config-bar__login-label">/,
    )
    expect(wxml).toContain("aria-label=\"{{authStatus === 'loading' ? '登入中' : '配置登入'}}\"")
    expect(wxml).toContain("{{authStatus === 'loading' ? '登入中' : '配置登入'}}</text>")
    expect(wxss).toMatch(
      /\.config-bar__login,\s*\.config-bar--prominent-share \.config-bar__share--prominent\s*\{[^}]*width:\s*112rpx[^}]*min-height:\s*88rpx[^}]*flex:\s*0 0 112rpx/,
    )
    expect(wxss).toMatch(
      /\.config-bar__login-label,\s*\.config-bar--prominent-share \.config-bar__share-label\s*\{[^}]*min-height:\s*64rpx[^}]*border:\s*2rpx solid var\(--uwo-color-border-strong\)[^}]*font-size:\s*var\(--uwo-font-size-minimum-action\)/,
    )
  })

  it('ConfigBar 的突出配置卡提供统一的分享层级文字', () => {
    const wxml = readComponentFile('config-bar', 'index.wxml')
    const wxss = readComponentFile('config-bar', 'index.wxss')
    const prominentWxml = wxml.split('class="config-bar__summary"')[0]

    expect(wxml).toContain('config-bar__share-label')
    expect(wxml).toContain('config-bar__share-hint')
    expect(wxml).toContain('config-bar__share-image')
    expect(wxml).not.toContain('config-bar__share-glyph')
    expect(wxml).not.toContain('config-bar__share-node')
    expect(wxml).not.toContain('config-bar__share-link')
    expect(wxml).toContain('src="/assets/ui/share-action-icon.png"')
    expect(projectFileExists('miniprogram/assets/ui/share-action-icon.png')).toBe(true)
    expect(wxml).toContain('config-bar__toggle-chevron')
    expect(wxss).toMatch(
      /\.config-bar--prominent-share\s+\.config-bar__share--prominent\s*\{[\s\S]*display:\s*flex[\s\S]*min-height:\s*88rpx[\s\S]*flex-direction:\s*column/,
    )
    expect(wxss).toMatch(
      /\.config-bar--prominent-share\s+\.config-bar__name\s*\{[\s\S]*font-size:\s*var\(--uwo-font-size-emphasis\)/,
    )
    expect(wxss).toMatch(
      /\.config-bar--prominent-share\s+\.config-bar__share-label\s*\{[\s\S]*font-size:\s*var\(--uwo-font-size-minimum-action\)/,
    )
    expect(wxss).toMatch(
      /\.config-bar--prominent-share\s+\.config-bar__share-image\s*\{[\s\S]*width:\s*56rpx[\s\S]*height:\s*52rpx[\s\S]*flex-basis:\s*52rpx/,
    )
    expect(prominentWxml).not.toContain('config-bar__share-hint')
  })

  it('ModeTabs 以選項值發出 change 並提供可見選中語義', () => {
    const script = readComponentFile('mode-tabs', 'index.ts')
    const wxml = readComponentFile('mode-tabs', 'index.wxml')
    const wxss = readComponentFile('mode-tabs', 'index.wxss')

    expect(script).toMatch(/\bvalue\s*:/)
    expect(script).toMatch(/\boptions\s*:/)
    expect(script).toMatch(/triggerEvent\(\s*['"]change['"]\s*,\s*\{\s*value\s*\}/)
    expect(wxml).toContain('data-value="{{item.value}}"')
    expect(wxml).toContain('mode-tabs__item--active')
    expect(wxss).toMatch(/\.mode-tabs__face\s*\{[^}]*min-height:\s*64rpx/)
    expect(wxss).toMatch(/\.mode-tabs__item\s*\{[\s\S]*min-height:\s*88rpx[\s\S]*margin:\s*0/)
  })

  it('StatusBadge 以文字區分四種狀態', () => {
    const script = readComponentFile('status-badge', 'index.ts')
    const wxml = readComponentFile('status-badge', 'index.wxml')
    const wxss = readComponentFile('status-badge', 'index.wxss')

    for (const property of ['status', 'label', 'description']) {
      expect(script).toMatch(new RegExp(`\\b${property}\\s*:`))
    }
    expect(wxml).toContain('ui-status__label')
    for (const status of ['achieved', 'unmet', 'review', 'error']) {
      expect(wxss).toContain(`ui-status--${status}`)
    }
  })

  it('DisclosureSection 支援頁面局部緊湊內距並保留標題列高度', () => {
    const script = readComponentFile('disclosure-section', 'index.ts')
    const wxml = readComponentFile('disclosure-section', 'index.wxml')
    const wxss = readComponentFile('disclosure-section', 'index.wxss')

    expect(script).toMatch(/\bcompact\s*:/)
    expect(wxml).toContain('disclosure-section--compact')
    expect(wxss).toMatch(
      /\.disclosure-section--compact\s+\.disclosure-section__body\s*\{[\s\S]*padding-right:\s*var\(--uwo-space-2\)[\s\S]*padding-bottom:\s*var\(--uwo-space-2\)[\s\S]*padding-left:\s*var\(--uwo-space-2\)/,
    )
    expect(wxss).toMatch(/\.disclosure-section__header\s*\{[\s\S]*min-height:\s*88rpx/)
  })

  it('DisclosureSection 將標題左對齊並把展開控制獨立為生圖箭頭圖標按鈕', () => {
    const wxml = readComponentFile('disclosure-section', 'index.wxml')
    const wxss = readComponentFile('disclosure-section', 'index.wxss')

    expect(wxml).toContain('disclosure-section__header')
    expect(wxml).toContain('src="/assets/ui/uwo-disclosure-chevron-up.png"')
    expect(wxml).toContain('src="/assets/ui/uwo-disclosure-chevron-down.png"')
    expect(wxml).toContain('aria-hidden="true"')
    expect(wxml).toMatch(
      /class="disclosure-section__toggle"[\s\S]*aria-expanded="\{\{expanded\}\}"/,
    )
    expect(wxml).not.toContain('disclosure-section__action')
    expect(wxml).not.toContain('disclosure-section__chevron')
    expect(projectFileExists('miniprogram/assets/ui/uwo-disclosure-chevron-up.png')).toBe(true)
    expect(projectFileExists('miniprogram/assets/ui/uwo-disclosure-chevron-down.png')).toBe(true)
    expect(wxss).toMatch(
      /\.disclosure-section__header\s*\{[\s\S]*display:\s*flex[\s\S]*padding:\s*0\s+var\(--uwo-space-4\)/,
    )
    expect(wxss).toMatch(
      /\.disclosure-section__header\s*\{[\s\S]*width:\s*100%[\s\S]*justify-content:\s*space-between/,
    )
    expect(wxss).toMatch(
      /\.disclosure-section__copy\s*\{[\s\S]*align-items:\s*flex-start[\s\S]*text-align:\s*left/,
    )
    expect(wxss).toMatch(
      /\.disclosure-section__toggle\s*\{[\s\S]*width:\s*64rpx[\s\S]*min-width:\s*64rpx[\s\S]*min-height:\s*64rpx[\s\S]*margin:\s*0[\s\S]*padding:\s*0[\s\S]*border:\s*0[\s\S]*border-radius:\s*0[\s\S]*background:\s*transparent/,
    )
    expect(wxss).toMatch(
      /\.disclosure-section__toggle\s*\{[\s\S]*width:\s*64rpx\s*!important[\s\S]*min-width:\s*64rpx\s*!important[\s\S]*max-width:\s*64rpx\s*!important[\s\S]*min-height:\s*64rpx[\s\S]*margin:\s*0\s*!important[\s\S]*padding:\s*0\s*!important[\s\S]*flex:\s*0\s+0\s+64rpx\s*!important/,
    )
    expect(wxss).toMatch(
      /\.disclosure-section__meta\s*\{[\s\S]*flex:\s*0\s+0\s+auto[\s\S]*margin-left:\s*0/,
    )
    expect(wxss).toMatch(
      /\.disclosure-section__icon\s*\{[\s\S]*width:\s*64rpx[\s\S]*height:\s*64rpx[\s\S]*transform:\s*scale\(3\)/,
    )
    expect(wxss).toMatch(
      /\.disclosure-section__icon--expanded\s*\{[\s\S]*transform:\s*scaleX\(2\.85\)\s+scaleY\(2\.82\)/,
    )
  })

  it('EmptyState 顯示標題與說明並以 action 交回操作', () => {
    const script = readComponentFile('empty-state', 'index.ts')
    const wxml = readComponentFile('empty-state', 'index.wxml')

    for (const property of ['title', 'description', 'actionLabel', 'showAction']) {
      expect(script).toMatch(new RegExp(`\\b${property}\\s*:`))
    }
    expect(wxml).toContain('empty-state__description')
    expect(wxml).toMatch(/bindtap="onAction"/)
    expect(script).toMatch(/triggerEvent\(\s*['"]action['"]\s*\)/)
  })

  it('本任務操作入口維持至少 88rpx 熱區', () => {
    for (const component of ['config-bar', 'mode-tabs', 'empty-state']) {
      const wxss = readComponentFile(component, 'index.wxss')
      expect(wxss).toMatch(/min-height\s*:\s*88rpx/)
    }
  })
})

describe('Task 6 配置管理共享契約', () => {
  it('共享 Presenter 覆蓋完整配置動作與共用狀態決策', () => {
    const presenterPath = 'miniprogram/presenters/config-management-presenter.ts'
    expect(projectFileExists(presenterPath)).toBe(true)
    const presenter = projectFileExists(presenterPath) ? readProjectFile(presenterPath) : ''

    for (const action of [
      'load',
      'new',
      'save',
      'saveAs',
      'rename',
      'delete',
      'exit',
      'conflict',
    ]) {
      expect(presenter).toContain(`'${action}'`)
    }
    expect(presenter).toContain('validateConfigName')
    expect(presenter).toContain('buildConfigModalData')
    expect(presenter).toContain('resolveConfigAction')
  })

  it('共享 Modal 提供列表、命名與衝突操作語義', () => {
    const readOrEmpty = (relativePath: string): string =>
      projectFileExists(relativePath) ? readProjectFile(relativePath) : ''
    const listWxml = readOrEmpty('miniprogram/components/config-list-modal/index.wxml')
    const nameWxml = readOrEmpty('miniprogram/components/config-name-modal/index.wxml')
    const conflictWxml = readOrEmpty('miniprogram/components/config-conflict-modal/index.wxml')

    expect(listWxml).toContain('config-list-modal__mask')
    expect(listWxml).toContain('bindtap="onSelect"')
    expect(nameWxml).toContain('bindinput="onInput"')
    expect(nameWxml).toContain('bindtap="onConfirm"')
    expect(conflictWxml).toContain('bindtap="onReload"')
    expect(conflictWxml).toContain('bindtap="onForce"')
    expect(conflictWxml).toContain('bindtap="onCancel"')
  })
})

describe('Task 4 航海士操作共享元件契約', () => {
  const readOfficerActionFile = (file: (typeof COMPONENT_FILES)[number]): string => {
    const relativePath = `${COMPONENT_ROOT}/officer-action-sheet/${file}`
    expect(projectFileExists(relativePath), `${relativePath} 應存在`).toBe(true)
    return projectFileExists(relativePath) ? readProjectFile(relativePath) : ''
  }

  it('提供單一入口與頁面級 Bottom Sheet 模式', () => {
    const script = readOfficerActionFile('index.ts')
    const wxml = readOfficerActionFile('index.wxml')

    for (const property of [
      'officerId',
      'officerName',
      'status',
      'statusLabel',
      'variant',
      'presentation',
      'visible',
      'allowBan',
      'disabledActions',
      'lockDisabledReason',
      'removeDisabledReason',
      'banDisabledReason',
    ]) {
      expect(script).toMatch(new RegExp(`\\b${property}\\s*:`))
    }
    expect(wxml).toContain("presentation === 'trigger'")
    expect(wxml).toContain("presentation === 'sheet'")
    expect(wxml).toContain('officer-action-sheet__trigger-actions')
    expect(wxml).toContain('officer-action-sheet__icon-button')
    expect(wxml).toContain('officer-action-sheet__mask')
    expect(wxml).toContain('officer-action-sheet__panel')
    expect(wxml).toContain('bindtap="onDismiss"')
  })

  it('從入口與面板以一致 detail 轉發操作事件', () => {
    const script = readOfficerActionFile('index.ts')
    const wxml = readOfficerActionFile('index.wxml')

    expect(wxml).not.toContain('bindtap="onOpen"')
    expect(wxml.match(/data-id="\{\{officerId\}\}"/g)).toHaveLength(6)
    for (const action of ['lock', 'remove', 'ban']) {
      expect(wxml).toContain(`bindtap="on${action[0]!.toUpperCase()}${action.slice(1)}"`)
    }
    expect(script).toMatch(/currentTarget\.dataset\.id/)
    for (const eventName of ['lock', 'remove', 'ban']) {
      expect(script).toMatch(
        new RegExp(`triggerEvent\\(\\s*['"]${eventName}['"]\\s*,\\s*\\{\\s*officerId\\s*\\}`),
      )
    }
    expect(script).toMatch(/triggerEvent\(\s*['"]dismiss['"]\s*\)/)
    expect(script).not.toMatch(/triggerEvent\(\s*['"]open['"]\s*,/)
  })

  it('禁用操作同時提供原生 disabled、原因與 aria-disabled 語義', () => {
    const script = readOfficerActionFile('index.ts')
    const wxml = readOfficerActionFile('index.wxml')

    for (const state of ['lockDisabled', 'removeDisabled', 'banDisabled']) {
      expect(script).toContain(state)
      const disabledExpression =
        state === 'lockDisabled' ? state : `${state} || status === 'locked'`
      expect(wxml).toContain(`disabled="{{${disabledExpression}}}"`)
      expect(wxml).toContain(`aria-disabled="{{${disabledExpression}}}"`)
    }
    for (const reason of ['lockDisabledReason', 'removeDisabledReason', 'banDisabledReason']) {
      expect(wxml).toContain(reason)
    }
  })

  it('操作文字與頁面級 Bottom Sheet 符合 Design Foundation', () => {
    const wxss = readOfficerActionFile('index.wxss')

    expect(wxss).toMatch(
      /\.officer-action-sheet__trigger-actions\s*\{[\s\S]*display\s*:\s*flex[\s\S]*gap\s*:/,
    )
    expect(wxss).toMatch(
      /\.officer-action-sheet__icon-button\s*\{[\s\S]*min-width\s*:\s*0\s*!important[\s\S]*min-height\s*:\s*64rpx\s*!important[\s\S]*margin\s*:\s*0\s*!important/,
    )
    expect(wxss).toMatch(
      /\.officer-action-sheet__icon-button\s*\{[\s\S]*width:\s*0\s*!important[\s\S]*min-width:\s*0\s*!important[\s\S]*max-width:\s*100%\s*!important[\s\S]*height:\s*64rpx\s*!important[\s\S]*min-height:\s*64rpx\s*!important[\s\S]*flex:\s*1\s+1\s+0\s*!important[\s\S]*margin:\s*0\s*!important[\s\S]*padding:\s*0\s*!important/,
    )
    expect(wxss).toMatch(/\.officer-action-sheet__close\s*\{[\s\S]*margin:\s*0/)
    expect(wxss).toMatch(/\.officer-action-sheet__action\s*\{[\s\S]*margin:\s*0/)
    expect(wxss).toMatch(/\.officer-action-sheet__mask\s*\{[\s\S]*position\s*:\s*fixed/)
    expect(wxss).toMatch(
      /\.officer-action-sheet__panel\s*\{[\s\S]*max-height\s*:\s*82vh[\s\S]*overflow\s*:\s*hidden/,
    )
    expect(wxss).toMatch(/padding-bottom\s*:\s*calc\([^;]*env\(safe-area-inset-bottom\)\)/)
    expect(wxss).toContain('var(--uwo-shadow-sheet)')
    expect(wxss).toMatch(/font-size\s*:\s*var\(--uwo-font-size-(?:body|minimum-action)\)/)
  })

  it('入口與操作保留可見文字語義，不再隱藏槽位操作文字', () => {
    const wxml = readOfficerActionFile('index.wxml')
    const wxss = readOfficerActionFile('index.wxss')

    expect(wxml.match(/officer-action-sheet__icon-button/g)).toHaveLength(6)
    expect(wxml).toContain('鎖定')
    expect(wxml).toContain('移除')
    expect(wxml).toContain('排除')
    expect(wxml).not.toContain('width: 1rpx')
    expect(wxss).toContain('overflow-wrap: anywhere')
  })
})

describe('Task 4 技能選擇共享元件契約', () => {
  const readSkillPickerFile = (file: (typeof COMPONENT_FILES)[number]): string => {
    const relativePath = `${COMPONENT_ROOT}/skill-picker-sheet/${file}`
    expect(projectFileExists(relativePath), `${relativePath} 應存在`).toBe(true)
    return projectFileExists(relativePath) ? readProjectFile(relativePath) : ''
  }

  it('提供兩種展示模式與完整技能篩選屬性', () => {
    const script = readSkillPickerFile('index.ts')
    const wxml = readSkillPickerFile('index.wxml')

    for (const property of [
      'presentation',
      'visible',
      'skillKinds',
      'skillCategories',
      'skills',
      'selectedKindId',
      'selectedCategoryId',
      'selectedSkillId',
      'searchText',
      'showSearch',
      'hasMore',
      'selectionLabel',
      'title',
      'hint',
      'searchPlaceholder',
      'emptyLabel',
      'loadMoreLabel',
    ]) {
      expect(script).toMatch(new RegExp(`\\b${property}\\s*:`))
    }
    expect(wxml).toContain("presentation === 'inline'")
    expect(wxml).toContain("presentation === 'sheet'")
    expect(wxml).toContain('skill-picker-sheet__mask')
    expect(wxml).toContain('item.id === selectedKindId')
    expect(wxml).toContain('item.id === selectedCategoryId')
    expect(wxml).not.toContain('item.isActive')
    expect(wxml).toContain('{{title}}')
    expect(wxml).toContain('{{hint}}')
    expect(wxml).toContain('wx:if="{{showSearch}}"')
    expect(wxml).toContain('placeholder="{{searchPlaceholder}}"')
    expect(wxml).toContain('{{emptyLabel}}')
    expect(wxml).toContain('{{loadMoreLabel}}')
  })

  it('顯示類型、分類、搜尋、技能詳情、選擇與載入入口', () => {
    const wxml = readSkillPickerFile('index.wxml')

    expect(wxml).toContain('skill-picker-sheet__kind-tabs')
    expect(wxml).toContain('skill-picker-sheet__category-tabs')
    expect(wxml).toContain(
      "selectedCategoryId === '' || selectedCategoryId === null ? 'skill-picker-sheet__tab--active' : ''",
    )
    expect(wxml).toContain('data-value=""')
    expect(wxml).toContain('全部分類')
    expect(wxml).toMatch(/<input[\s\S]*?bindinput="onSearchInput"/)
    expect(wxml).toMatch(/wx:for="\{\{skills\}\}"/)
    expect(wxml).toMatch(/bindtap="onSkillTap"/)
    expect(wxml).toMatch(/catchtap="onSelect"/)
    expect(wxml).toMatch(/bindscrolltolower="onReachEnd"/)
    expect(wxml).toContain('item.metaLabel')
    expect(wxml).toContain('item.kindLabel')
    expect(wxml).toContain('item.categoryName')
    expect(wxml).toContain('item.officerCount')
  })

  it('所有事件只攜帶必要識別值並交回頁面', () => {
    const script = readSkillPickerFile('index.ts')

    expect(script).toMatch(/triggerEvent\(\s*['"]dismiss['"]\s*\)/)
    expect(script).toMatch(/triggerEvent\(\s*['"]kind-change['"]\s*,\s*\{\s*value\s*\}\s*\)/)
    expect(script).toMatch(/triggerEvent\(\s*['"]category-change['"]\s*,\s*\{\s*value\s*\}\s*\)/)
    expect(script).toMatch(/triggerEvent\(\s*['"]search-input['"]\s*,\s*\{\s*value\s*\}\s*\)/)
    expect(script).toMatch(/triggerEvent\(\s*['"]skill-tap['"]\s*,\s*\{\s*skillId\s*\}\s*\)/)
    expect(script).toMatch(/triggerEvent\(\s*['"]select['"]\s*,\s*\{\s*skillId\s*\}\s*\)/)
    expect(script).toMatch(/triggerEvent\(\s*['"]reach-end['"]\s*\)/)
  })

  it('技能圖標載入失敗時使用元件本地文字占位', () => {
    const script = readSkillPickerFile('index.ts')
    const wxml = readSkillPickerFile('index.wxml')
    const wxss = readSkillPickerFile('index.wxss')

    expect(script).toMatch(/\bfailedIcons\s*:/)
    expect(script).toMatch(/\bonIconError\s*\(/)
    expect(wxml).toContain('!failedIcons[item.id]')
    expect(wxml).toContain('binderror="onIconError"')
    expect(wxml).toContain('skill-picker-sheet__icon-placeholder')
    expect(wxml).toContain('技能圖標無法載入')
    expect(wxss).toMatch(/\.skill-picker-sheet__icon-placeholder\s*\{/)
  })

  it('長文字、安全區與操作熱區符合 Design Foundation', () => {
    const wxss = readSkillPickerFile('index.wxss')

    for (const element of ['name', 'meta', 'description']) {
      expect(wxss).toMatch(
        new RegExp(
          `\\.skill-picker-sheet__${element}\\s*\\{[\\s\\S]*?overflow-wrap\\s*:\\s*anywhere`,
        ),
      )
    }
    expect(wxss).toMatch(/padding(?:-bottom)?\s*:\s*calc\([^;]*env\(safe-area-inset-bottom\)\)/)
    expect(wxss).toMatch(/min-height\s*:\s*88rpx/)
    expect(wxss).toMatch(/font-size\s*:\s*var\(--uwo-font-size-(?:body|minimum-action)\)/)
  })

  it('戰鬥頁 inline 模式保留緊湊篩選與圖標，並給加入目標足夠熱區', () => {
    const wxss = readSkillPickerFile('index.wxss')

    expect(wxss).toMatch(
      /\.skill-picker-sheet__dismiss,\s*\.skill-picker-sheet__tab,\s*\.skill-picker-sheet__select\s*\{[\s\S]*margin:\s*0/,
    )
    expect(wxss).toMatch(
      /\.skill-picker-sheet--inline\s+\.skill-picker-sheet__tab\s*\{[\s\S]*width:\s*auto[\s\S]*min-width:\s*0[\s\S]*min-height:\s*64rpx[\s\S]*padding:\s*0\s+var\(--uwo-space-1\)/,
    )
    expect(wxss).toMatch(
      /\.skill-picker-sheet--inline\s+\.skill-picker-sheet__icon(?:,|\s*\{)[\s\S]*width:\s*40rpx[\s\S]*height:\s*40rpx/,
    )
    expect(wxss).toMatch(
      /\.skill-picker-sheet--inline\s+\.skill-picker-sheet__detail\s*\{[\s\S]*min-height:\s*56rpx/,
    )
    expect(wxss).toMatch(
      /\.skill-picker-sheet__dismiss,\s*\.skill-picker-sheet__tab,\s*\.skill-picker-sheet__select\s*\{[^}]*min-height:\s*64rpx/,
    )
    expect(wxss).toMatch(/\.skill-picker-sheet__select\s*\{[^}]*min-width:\s*88rpx/)
    expect(wxss).toMatch(
      /\.skill-picker-sheet--inline\s+\.skill-picker-sheet__tabs-content\s*\{[\s\S]*gap:\s*var\(--uwo-space-1\)/,
    )
    expect(wxss).toMatch(
      /\.skill-picker-sheet__tabs-content\s*\{[\s\S]*gap:\s*var\(--uwo-space-2\)/,
    )
    expect(wxss).toMatch(
      /\.skill-picker-sheet--inline\s+\.skill-picker-sheet__tab\s*\{[\s\S]*color:\s*var\(--uwo-color-text-secondary\)[\s\S]*background:\s*var\(--uwo-color-surface\)[\s\S]*border-color:\s*var\(--uwo-color-border-subtle\)/,
    )
    expect(wxss).toMatch(
      /\.skill-picker-sheet--inline\s+\.skill-picker-sheet__tab--active\s*\{[\s\S]*color:\s*var\(--uwo-color-surface\)[\s\S]*background:\s*var\(--uwo-color-ink\)[\s\S]*border-color:\s*var\(--uwo-color-ink\)/,
    )
  })

  it('10A inline 技能行隱藏重複描述並收緊行內高度', () => {
    const wxss = readSkillPickerFile('index.wxss')

    expect(wxss).toMatch(
      /\.skill-picker-sheet--inline\s+\.skill-picker-sheet__description\s*\{[\s\S]*display:\s*none/,
    )
    expect(wxss).toMatch(
      /\.skill-picker-sheet--inline\s+\.skill-picker-sheet__skill\s*\{[\s\S]*gap:\s*var\(--uwo-space-2\)/,
    )
    expect(wxss).toMatch(
      /\.skill-picker-sheet--inline\s+\.skill-picker-sheet__detail\s*\{[\s\S]*min-height:\s*56rpx[\s\S]*gap:\s*var\(--uwo-space-2\)/,
    )
    expect(wxss).toMatch(
      /\.skill-picker-sheet--inline\s+\.skill-picker-sheet__meta\s*\{[\s\S]*margin-top:\s*0/,
    )
  })
})

describe('Task 5 方案預覽共享元件契約', () => {
  const readResultPreviewFile = (file: (typeof COMPONENT_FILES)[number]): string => {
    const relativePath = `${COMPONENT_ROOT}/result-preview-sheet/${file}`
    expect(projectFileExists(relativePath), `${relativePath} 應存在`).toBe(true)
    return projectFileExists(relativePath) ? readProjectFile(relativePath) : ''
  }

  it('接收預覽與撤銷狀態，且只將四種操作交回頁面', () => {
    const script = readResultPreviewFile('index.ts')

    for (const property of ['visible', 'preview', 'canUndo']) {
      expect(script).toMatch(new RegExp(`\\b${property}\\s*:`))
    }
    for (const eventName of ['cancel', 'apply', 'undo', 'dismiss-undo']) {
      expect(script).toMatch(new RegExp(`triggerEvent\\(\\s*['"]${eventName}['"]\\s*\\)`))
    }
    expect(script).not.toMatch(/buildFleetProposalPreview|FleetProposal|domain|solver/i)
  })

  it('顯示目標進度、成員差異、鎖定保留與約束語義', () => {
    const wxml = readResultPreviewFile('index.wxml')
    const wxss = readResultPreviewFile('index.wxss')

    expect(wxml).toContain('目標達成')
    expect(wxml).toContain('目前 Lv.')
    expect(wxml).toContain('預期 Lv.')
    for (const label of ['保留', '新增', '移除']) {
      expect(wxml).toContain(label)
    }
    expect(wxml).toContain('鎖定成員')
    expect(wxml).toContain('有成員未保留')
    expect(wxml).toContain('約束與提示')
    expect(wxml).toContain("item.reached ? '已達成' : '差 Lv.' + item.difference")
    expect(wxml).toContain('ui-status__label')
    expect(wxml).toContain('ui-status--achieved')
    expect(wxml).toContain('ui-status--unmet')
    expect(wxss).not.toMatch(
      /\.result-preview-sheet__target-state--(?:achieved|unmet)\s*\{[^}]*\bcolor\s*:/,
    )
  })

  it('不可應用時保留原生禁用、無障礙語義與可見原因', () => {
    const wxml = readResultPreviewFile('index.wxml')

    expect(wxml).toContain('取消')
    expect(wxml).toContain('應用方案')
    expect(wxml).toContain('disabled="{{!preview.canApply}}"')
    expect(wxml).toContain('aria-disabled="{{!preview.canApply}}"')
    expect(wxml).toContain('方案目前不可應用')
    expect(wxml).toMatch(/wx:if="\{\{!preview\.canApply\}\}"/)
  })

  it('canUndo 只顯示一次撤銷入口', () => {
    const wxml = readResultPreviewFile('index.wxml')

    expect(wxml).toContain('wx:if="{{canUndo}}"')
    expect(wxml.match(/bindtap="onUndo"/g)).toHaveLength(1)
    expect(wxml).toContain('撤銷本次配隊')
    expect(wxml).toContain('bindtap="onDismissUndo"')
    expect(wxml).toContain('關閉撤銷提示')
  })

  it('使用 P3 Sheet、按鈕、長文字與安全區規範', () => {
    const wxss = readResultPreviewFile('index.wxss')

    expect(wxss).toMatch(/\.result-preview-sheet__close\s*\{[\s\S]*margin:\s*0/)
    expect(wxss).toMatch(/\.result-preview-sheet__action\s*\{[\s\S]*margin:\s*0/)
    expect(wxss).toMatch(/\.result-preview-sheet__undo-action\s*\{[\s\S]*margin:\s*0/)
    expect(wxss).toMatch(/\.result-preview-sheet__undo-close\s*\{[\s\S]*margin:\s*0/)
    expect(wxss).toContain('var(--uwo-radius-sheet)')
    expect(wxss).toContain('var(--uwo-shadow-sheet)')
    expect(wxss).toMatch(/padding(?:-bottom)?\s*:\s*calc\([^;]*env\(safe-area-inset-bottom\)\)/)
    expect(wxss).toMatch(/min-height\s*:\s*88rpx/)
    expect(wxss).toMatch(
      /\.result-preview-sheet__undo-close\s*\{[\s\S]*width:\s*56rpx[\s\S]*min-height:\s*56rpx/,
    )
    expect(wxss).toMatch(
      /\.result-preview-sheet__undo-close\s*\{[\s\S]*width:\s*56rpx\s*!important[\s\S]*min-width:\s*56rpx\s*!important[\s\S]*max-width:\s*56rpx\s*!important[\s\S]*height:\s*56rpx\s*!important[\s\S]*min-height:\s*56rpx\s*!important[\s\S]*flex:\s*0\s+0\s+56rpx\s*!important[\s\S]*margin:\s*0\s*!important[\s\S]*padding:\s*0\s*!important/,
    )
    expect(wxss).toMatch(/font-size\s*:\s*var\(--uwo-font-size-(?:body|minimum-action)\)/)
    expect(wxss).toMatch(/overflow-wrap\s*:\s*anywhere/)
  })
})
