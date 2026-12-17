import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

const eslint = new ESLint({ cache: false })
await eslint.calculateConfigForFile('miniprogram/pages/home/index.ts')
const lint = async (source: string, extension = 'ts') => {
  const [result] = await eslint.lintText(source, {
    filePath: 'miniprogram/pages/home/index.' + extension,
  })
  expect(result.fatalErrorCount).toBe(0)
  return result.messages.filter((m) => m.ruleId === 'uwo/no-manual-subpackage')
}

describe('普通分包禁止由 wx 手動載入', () => {
  it.each([
    'wx.loadSubpackage({})',
    "wx['loadSubpackage']({})",
    'const {loadSubpackage: go} = wx; go({})',
    'const api = wx; const alias=api; alias?.loadSubpackage({})',
    "const key='loadSubpackage'; wx[key]({})",
    "wx.preDownloadSubpackage({packageType:'detail'})",
    'const api = wx; api.preDownloadSubpackage({})',
    "const {preDownloadSubpackage: go} = wx; go({packageType:'coupon'})",
    "const opts={packageType:'workers', ...rest}; wx.preDownloadSubpackage(opts)",
    "const opts={packageType:'workers'}; opts.packageType='coupon'; wx.preDownloadSubpackage(opts)",
    'globalThis.wx.loadSubpackage({})',
    'const {wx:api}=globalThis;api.loadSubpackage({})',
    "const {preDownloadSubpackage:go}=wx; const opts={packageType:'workers'}; opts.packageType='trade'; go(opts)",
    "const go=wx.preDownloadSubpackage; const opts={packageType:'workers'}; const b=opts; b.packageType='trade'; go(opts)",
    "const go=wx.preDownloadSubpackage; const pre=go; const opts={packageType:'workers'}; opts.packageType='trade'; pre(opts)",
    "const opts={packageType:'workers'};const b=opts;b.packageType='other';wx.preDownloadSubpackage(opts)",
    "const opts={packageType:'workers'};const b=opts;delete b.packageType;wx.preDownloadSubpackage(opts)",
    'let api=wx; api.loadSubpackage({}); api=other',
  ])('攔截 %s', async (source) => {
    for (const ext of ['ts', 'js']) expect((await lint(source, ext)).length).toBeGreaterThan(0)
  })
  it.each([
    '(wx as unknown as {loadSubpackage(a:object):void}).loadSubpackage({})',
    'const api=wx as unknown as {loadSubpackage(a:object):void}; api.loadSubpackage({})',
    'wx!.loadSubpackage({})',
  ])('穿透型別斷言 %s', async (source) => expect((await lint(source)).length).toBeGreaterThan(0))
  it.each([
    'function go(wx:{loadSubpackage():void}){ wx.loadSubpackage() }',
    'const wx={loadSubpackage(){}};wx.loadSubpackage()',
    'function f(globalThis){ globalThis.wx.loadSubpackage({}) }',
    "wx.preDownloadSubpackage({packageType:'workers'})",
    "const go=wx.preDownloadSubpackage;const opts={packageType:'workers'}; go(opts); opts.packageType='trade'",
    "const {preDownloadSubpackage:go}=wx; const opts={packageType:'workers'}; opts.success=()=>{}; go(opts)",
    "const opts={packageType:'workers'}; opts.success=()=>{};wx.preDownloadSubpackage(opts)",
    'function local(globalThis){const {wx:api}=globalThis;api.loadSubpackage({})}',
    "const opts={packageType:'workers'} as const; wx.preDownloadSubpackage(opts)",
    "const {preDownloadSubpackage:go}=wx;go({packageType:'workers'})",
    "wx.navigateTo({url:'/pages/catalog/index'})",
  ])('保留合法呼叫 %s', async (source) => expect(await lint(source)).toEqual([]))
})
