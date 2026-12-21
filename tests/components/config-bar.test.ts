import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'

const wxml = readFileSync(
  resolve(__dirname, '../../miniprogram/components/config-bar/index.wxml'),
  'utf8',
)

type Context = { data: { busy: string }; triggerEvent: (name: string, detail?: object) => void }
type Tap = { currentTarget: { dataset: { id: string; scope: string } } }
let methods: Record<string, (this: Context, event: Tap) => void>

beforeAll(async () => {
  vi.stubGlobal('Component', (definition: { methods: typeof methods }) => {
    methods = definition.methods
  })
  const entry = '../../miniprogram/components/config-bar/index'
  try {
    await import(entry)
  } finally {
    vi.unstubAllGlobals()
  }
})

describe('配置欄的載入退路與操作互斥', () => {
  it('單筆載入錯誤不遮住可選列表，列表出錯時只提供列表重試', () => {
    expect(wxml.match(/bindtap="onRetry"/g)).toHaveLength(1)
    expect(wxml).toContain("listState === 'error' || loadError")
    expect(wxml).toContain("listState === 'error' ? '重試載入列表' : '重試載入配置'")
    expect(wxml).toMatch(
      /<block wx:if="{{listState === 'ready'}}">\s*<view wx:for="{{configList}}"/,
    )
  })

  it('等待時顯示進度說明，禁用衝突按鈕，載入時可改選', () => {
    expect(wxml).toMatch(/config-bar__action-row">\s*<[^>]+wx:if="{{busy}}"[^>]*>[^<]*請稍候/)
    expect(wxml).toContain('可改選其他配置')
    for (const tag of wxml.match(/<button\b[^>]*>/g) ?? []) {
      if (/bindtap="on(Retry|Classify|Exit)"/.test(tag))
        expect(tag).toContain('disabled="{{!!busy}}"')
      if (tag.includes('bindtap="onLoad"'))
        expect(tag).toContain(`disabled="{{!!busy && busy !== 'loading'}}"`)
    }
  })

  it.each(['loading', 'saving', 'deleting', 'renaming'])(
    '%s 期間不轉發衝突事件，完成後恢復',
    (busy) => {
      const triggerEvent = vi.fn()
      const context = { data: { busy }, triggerEvent }
      const event = { currentTarget: { dataset: { id: 'B', scope: 'adventure' } } }
      const tap = () => {
        for (const name of [
          'Save',
          'SaveAs',
          'Rename',
          'Delete',
          'New',
          'Exit',
          'Classify',
          'Retry',
          'Load',
          'Toggle',
          'Share',
        ])
          methods['on' + name]!.call(context, event)
      }

      tap()
      expect(triggerEvent.mock.calls).toEqual(
        busy === 'loading' ? [['load', { id: 'B' }], ['toggle']] : [['toggle']],
      )
      triggerEvent.mockClear()
      context.data.busy = ''
      tap()
      expect(triggerEvent.mock.calls).toEqual([
        ['save'],
        ['save-as'],
        ['rename'],
        ['delete'],
        ['new'],
        ['exit'],
        ['classify', { id: 'B', scope: 'adventure' }],
        ['retry'],
        ['load', { id: 'B' }],
        ['toggle'],
        ['share'],
      ])
    },
  )
})
