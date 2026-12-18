import { existsSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../..')
const read = (relativePath: string): string => readFileSync(resolve(root, relativePath), 'utf8')

describe('配隊分享圖架構契約', () => {
  it('預覽元件具備四個操作事件與安全區樣式', () => {
    const wxml = read('miniprogram/components/fleet-share-preview/index.wxml')
    const wxss = read('miniprogram/components/fleet-share-preview/index.wxss')
    expect(existsSync(resolve(root, 'miniprogram/components/fleet-share-preview/index.ts'))).toBe(
      true,
    )
    expect(existsSync(resolve(root, 'miniprogram/components/fleet-share-preview/index.json'))).toBe(
      true,
    )
    expect(wxml).toContain('分享图片')
    expect(wxml).toContain('保存到相册')
    expect(wxml).toContain('关闭')
    expect(wxml).toContain('bindtap="onShare"')
    expect(wxml).toContain('bindtap="onSave"')
    expect(wxml).toContain('bindtap="onClose"')
    expect(wxml).toContain('bindtap="onRetry"')
    expect(wxss).toContain('env(safe-area-inset-bottom)')
  })

  it('為開發者工具驗收提供真實標題讀取與內層滾動錨點', () => {
    const componentWxml = read('miniprogram/components/fleet-share-preview/index.wxml')
    const componentScript = read('miniprogram/components/fleet-share-preview/index.ts')
    expect(componentWxml).toContain('{{title}}')
    expect(componentWxml).toContain('scroll-into-view="{{automationScrollIntoView}}"')
    expect(componentWxml).toContain('id="fleet-share-preview__bottom-anchor"')
    expect(componentScript).toContain("title: { type: String, value: '分享图预览' }")
    expect(componentScript).toContain("automationScrollIntoView: { type: String, value: '' }")
    for (const relativePath of [
      'miniprogram/subpkg-fleet/pages/index/index.wxml',
      'miniprogram/pages/adventure-fleet/index.wxml',
    ]) {
      expect(read(relativePath)).toContain('id="fleet-share-preview"')
    }
  })

  it('首頁碼是非空 PNG 且兩個頁面註冊預覽元件', () => {
    const qrPath = resolve(root, 'miniprogram/assets/ui/mini-program-home-code.png')
    expect(existsSync(qrPath)).toBe(true)
    expect(statSync(qrPath).size).toBeGreaterThan(100)
    expect(read('miniprogram/pages/adventure-fleet/index.json')).toContain('fleet-share-preview')
    expect(read('miniprogram/subpkg-fleet/pages/index/index.json')).toContain('fleet-share-preview')
  })

  it('兩個頁面從配置欄分享且不保留底部固定入口', () => {
    for (const relativePath of [
      'miniprogram/subpkg-fleet/pages/index/index.wxml',
      'miniprogram/pages/adventure-fleet/index.wxml',
    ]) {
      const wxml = read(relativePath)
      expect(wxml).toContain('share-status="{{shareStatus}}"')
      expect(wxml).toContain('bind:share="onShareFleet"')
      expect(wxml).not.toContain('fleet-share-bar')
      expect(wxml.match(/id="fleet-share-canvas"/g)).toHaveLength(1)
      const scrollEnd = wxml.lastIndexOf('</scroll-view>')
      expect(wxml.indexOf('<fleet-share-preview')).toBeGreaterThan(scrollEnd)
    }
  })

  it('方案預覽與未保存守衛維持獨立且明確的層級', () => {
    const resultPreviewWxss = read('miniprogram/components/result-preview-sheet/index.wxss')
    const sharePreviewWxss = read('miniprogram/components/fleet-share-preview/index.wxss')
    const resultMaskZIndex = Number(
      resultPreviewWxss.match(/\.result-preview-sheet__mask\s*\{[\s\S]*?z-index:\s*(\d+)/)?.[1],
    )
    const resultSheetZIndex = Number(
      resultPreviewWxss.match(/\.result-preview-sheet\s*\{[\s\S]*?z-index:\s*(\d+)/)?.[1],
    )
    const undoBarZIndex = Number(
      resultPreviewWxss.match(/\.result-preview-sheet__undo-bar\s*\{[\s\S]*?z-index:\s*(\d+)/)?.[1],
    )
    const sharePreviewMaskZIndex = Number(
      sharePreviewWxss.match(/\.fleet-share-preview__mask\s*\{[\s\S]*?z-index:\s*(\d+)/)?.[1],
    )

    for (const relativePath of [
      'miniprogram/subpkg-fleet/pages/index/index.wxss',
      'miniprogram/pages/adventure-fleet/index.wxss',
    ]) {
      const wxss = read(relativePath)
      expect(wxss).not.toContain('.fleet-share-bar')
      expect(resultMaskZIndex).toBeGreaterThan(0)
      expect(undoBarZIndex).toBeGreaterThan(0)
      expect(resultSheetZIndex).toBeGreaterThan(resultMaskZIndex)
      expect(sharePreviewMaskZIndex).toBeGreaterThan(resultSheetZIndex)

      const guardMaskZIndex = Number(
        wxss.match(/\.config-unsaved-guard__mask\s*\{[\s\S]*?z-index:\s*(\d+)/)?.[1],
      )
      const guardDialogZIndex = Number(
        wxss.match(/\.config-unsaved-guard__dialog\s*\{[\s\S]*?z-index:\s*(\d+)/)?.[1],
      )
      expect(wxss).toMatch(
        /\.config-unsaved-guard__dialog\s*\{[\s\S]*?position:\s*fixed[\s\S]*?top:\s*50%[\s\S]*?left:\s*50%/,
      )
      expect(guardDialogZIndex).toBeGreaterThan(guardMaskZIndex)
    }
  })

  it('Runtime 只繪製已提供的碼，禁止降級到舊端首頁碼', () => {
    const files = [
      'miniprogram/runtime/fleet-share-layout.ts',
      'miniprogram/runtime/fleet-share-renderer.ts',
      'miniprogram/presenters/fleet-share-presenter.ts',
    ]
    for (const file of files) {
      const source = read(file)
      expect(source).not.toMatch(/https?:\/\//)
      expect(source).not.toContain('wx.request')
      expect(source).not.toContain('wx.cloud')
      expect(source).not.toMatch(/from ['"]node:/)
    }
    expect(read('miniprogram/runtime/fleet-share-renderer.ts')).not.toContain(
      "'/assets/ui/mini-program-home-code.png'",
    )
    expect(read('miniprogram/contracts/fleet-share.ts')).toContain("'pages/adventure-fleet/index'")
    expect(read('miniprogram/contracts/fleet-share.ts')).toContain(
      "'subpkg-fleet/pages/index/index'",
    )
  })

  it('Canvas 視覺層先鋪品質背景、再繪製頭像，並以分區底框區分技能', () => {
    const source = read('miniprogram/runtime/fleet-share-renderer.ts')
    const layoutSource = read('miniprogram/runtime/fleet-share-layout.ts')
    const adventurePageSource = read('miniprogram/pages/adventure-fleet/index.ts')
    const battlePageSource = read('miniprogram/subpkg-fleet/pages/index/index.ts')
    expect(source.indexOf('const dimensions = getShareCanvasDimensions(layout)')).toBeLessThan(
      source.indexOf("const context = canvas.getContext('2d')"),
    )
    expect(adventurePageSource).toContain('getShareCanvasDimensions(layout)')
    expect(battlePageSource).toContain('getShareCanvasDimensions(layout)')
    const frameDraw = source.indexOf('drawImageFit(context, frame, visualRects.frame)')
    const portraitDraw = source.indexOf(
      'drawImageOptional(context, portrait, visualRects.portrait)',
    )
    const rarityDraw = source.indexOf('drawImageOptional(context, rarity, visualRects.rarity)')
    const typeDraw = source.indexOf('drawImageOptional(context, typeIcon, visualRects.type, true)')

    expect(frameDraw).toBeGreaterThan(-1)
    expect(portraitDraw).toBeGreaterThan(frameDraw)
    expect(rarityDraw).toBeGreaterThan(portraitDraw)
    expect(typeDraw).toBeGreaterThan(rarityDraw)
    expect(source).toContain('rarityIconPath')
    expect(source).toContain("add(officer.visuals.rarityIconPath, 'ui')")
    expect(source).not.toContain('品質由 framePath 對應的背景框顏色表達，不再繪製品質角標')
    expect(source).not.toContain("'主動技能 TOP 5'")
    expect(source).not.toContain("'戰鬥被動技能'")
    expect(source).toContain('COLORS.activePanel')
    expect(source).toContain('COLORS.passivePanel')
    expect(source).toContain('全艦冒險技能累計')
    expect(source).toContain('統計上方全部航海士的累計效果 · 只列出已選技能範圍')
    expect(source).toContain('`${group.officers.length} 人`')
    expect(source).toContain("const FONT_SKILL = '600 20px sans-serif'")
    expect(source).toContain('尚未配置航海士')
    expect(layoutSource).toContain('const SKILL_COLUMNS = 5')
  })

  it('分享長圖底板使用受控本地素材、透明頁首與繁體中文模式文案', () => {
    const source = read('miniprogram/runtime/fleet-share-renderer.ts')
    const recipeSource = read('tools/ui-assets/config.ts')
    expect(existsSync(resolve(root, 'miniprogram/assets/ui/fleet-share-map.jpg'))).toBe(true)
    expect(existsSync(resolve(root, 'miniprogram/assets/ui/fleet-share-nautical-motifs.png'))).toBe(
      true,
    )
    expect(source).toContain("'/assets/ui/fleet-share-map.jpg'")
    expect(source).toContain("'/assets/ui/fleet-share-nautical-motifs.png'")
    expect(source).toContain('drawShareBackground')
    expect(source).toContain('drawModeEmblem')
    expect(source).toContain('drawMotifDecorations')
    expect(source).toContain('FLEET_SHARE_MOTIF_SOURCE_RECTS')
    expect(source).toContain('context.drawImage(')
    expect(source).toContain('drawSectionAccent')
    expect(source).toContain('drawFooter')
    expect(source).toContain('遠洋艦隊・航海檔案')
    expect(source).toContain('戰鬥配隊記錄')
    expect(source).toContain('冒險配隊記錄')
    expect(source).toContain('定航向・統全艦・赴遠洋')
    expect(source).toContain('向未知海域・寫下下一段航跡')
    expect(source).toContain('航海助手')
    expect(source).toContain('扫码进入冒险配队')
    expect(source).not.toContain('戰鬥配隊分享')
    expect(source).not.toContain('冒險配隊分享')
    expect(source).not.toMatch(/[⚓🧭🌊]/u)
    expect(recipeSource).toContain("id: 'fleet-share-map'")
    expect(recipeSource).toContain("id: 'fleet-share-nautical-motifs'")
    expect(recipeSource).toContain("output: 'fleet-share-nautical-motifs.png'")
    expect(recipeSource).toContain('width: 750')
    expect(recipeSource).toContain('height: 1125')
    expect(recipeSource).toContain('maxBytes: 80 * 1024')
  })
})
