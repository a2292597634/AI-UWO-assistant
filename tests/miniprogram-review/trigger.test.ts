import { describe, expect, it } from 'vitest'

import { createTriggerPlan, isPageRelatedPath } from '../../tools/miniprogram-review/trigger'
import type { ReviewScenario } from '../../tools/miniprogram-review/types'

const scenario = (
  name: string,
  steps: number,
  watchPaths?: string[],
  entry = `/pages/${name}/index`,
): ReviewScenario => ({
  name,
  entry,
  watchPaths,
  state: 'normal',
  devices: ['iphone-standard'],
  steps: Array.from({ length: steps }, (_, index) => ({
    action: 'screenshot' as const,
    name: `screen-${index}`,
  })),
})

describe('小程序页面变更触发器', () => {
  it.each(['iterate', 'final'] as const)(
    '在 %s 中明確關聯名鑑生成邏輯，忽略單純生成物與其他工具',
    (mode) => {
      const generator = 'tools/data-pipeline/build-runtime-data.ts'
      const notWatched = 'tools/data-pipeline/load-officers.ts'
      const generated = [
        'miniprogram/generated/catalog.js',
        'miniprogram/subpkg-detail/details-4.js',
      ]
      const view = scenario('catalog-name', 1, [generator, ...generated])
      const plan = createTriggerPlan({
        mode,
        changedFiles: [notWatched, generator, ...generated],
        scenarios: [view],
      })
      expect(plan.pageFiles).toEqual([generator])
      expect(plan.scenarios).toEqual([view])
      const unmatched = mode === 'iterate' ? 'skipped' : 'blocked'
      expect(createTriggerPlan({ mode, changedFiles: generated, scenarios: [view] }).outcome).toBe(
        unmatched,
      )
      expect(createTriggerPlan({ mode, changedFiles: [generator], scenarios: [] }).outcome).toBe(
        unmatched,
      )
    },
  )
  it.each(['iterate', 'final'] as const)('混合覆蓋在 %s 逐頁阻塞並保留候選場景', (mode) => {
    const plan = createTriggerPlan({
      mode,
      changedFiles: [
        'miniprogram/pages/catalog/index.wxml',
        'miniprogram/subpkg-maintenance/pages/work-order-review/index.wxml',
      ],
      scenarios: [scenario('catalog', 1)],
    })
    expect(plan.outcome).toBe('blocked')
    expect(plan.unmatchedPageFiles).toEqual([
      'miniprogram/subpkg-maintenance/pages/work-order-review/index.wxml',
    ])
    expect(plan.scenarios.map(({ name }) => name)).toEqual(['catalog'])
  })

  it.each(['iterate', 'final'] as const)('明確監聽的主資料進入 %s 的場景匹配', (mode) => {
    const scenarioFile = 'data/master/trade-goods.json'
    const matched = scenario('world-map-refresh', 1, [scenarioFile])
    const plan = createTriggerPlan({
      mode,
      changedFiles: [
        scenarioFile,
        'miniprogram/subpkg-trade/trade-goods.js',
        'data/master/unwatched.json',
      ],
      scenarios: [matched],
    })
    expect(plan.outcome).toBe('run')
    expect(plan.pageFiles).toEqual([scenarioFile])
    expect(plan.scenarios).toEqual([matched])
  })

  it('路由要求獨立覆蓋，導航覆蓋必須明確 watch 目標頁目錄', () => {
    const detail = '/subpkg-detail/pages/detail/index'
    const catalog = {
      ...scenario('catalog', 1),
      steps: [{ action: 'navigate' as const, path: detail }],
    }
    const input = {
      mode: 'final' as const,
      changedFiles: ['miniprogram/app.json'],
      registeredPagePaths: ['/pages/catalog/index', detail],
      scenarios: [catalog],
    }
    expect(createTriggerPlan(input).unmatchedPagePaths).toEqual([detail])
    expect(createTriggerPlan(input).outcome).toBe('blocked')
    expect(
      createTriggerPlan({
        ...input,
        scenarios: [{ ...catalog, watchPaths: ['miniprogram/subpkg-detail/pages/detail/'] }],
      }).outcome,
    ).toBe('run')
    expect(createTriggerPlan({ ...input, registeredPagePaths: undefined }).outcome).toBe('blocked')
  })

  it('頁面 JSON 觸發而所有生成分包均排除', () => {
    expect(isPageRelatedPath('miniprogram/pages/catalog/index.json')).toBe(true)
    expect(isPageRelatedPath('miniprogram/components/picker/index.json')).toBe(true)
    expect(isPageRelatedPath('miniprogram/subpkg-fleet/generated/fleet.js')).toBe(false)
    expect(isPageRelatedPath('miniprogram/subpkg-trade/major-event-reference.js')).toBe(false)
  })
  it('只把页面相关变更送入最小迭代场景', () => {
    const plan = createTriggerPlan({
      mode: 'iterate',
      changedFiles: [
        'miniprogram/pages/catalog/index.wxss',
        'data/master/officers.json',
        'docs/miniprogram-review.md',
      ],
      scenarios: [
        scenario('catalog', 3, ['miniprogram/pages/catalog/']),
        scenario('catalog-detail', 1, ['miniprogram/pages/catalog/'], '/pages/catalog/index'),
      ],
    })

    expect(plan.outcome).toBe('run')
    expect(plan.pageFiles).toEqual(['miniprogram/pages/catalog/index.wxss'])
    expect(plan.scenarios.map(({ name }) => name)).toEqual(['catalog-detail'])
  })

  it('final 模式选择受影响入口的全部场景，共享组件可命中多个入口', () => {
    const plan = createTriggerPlan({
      mode: 'final',
      changedFiles: ['miniprogram/components/catalog/row.ts'],
      scenarios: [
        scenario('catalog', 2, ['miniprogram/components/catalog/']),
        scenario('detail', 2, ['miniprogram/components/catalog/']),
      ],
    })

    expect(plan.scenarios.map(({ name }) => name)).toEqual(['catalog', 'detail'])
  })

  it('没有页面变更时 iterate 跳过，final 阻塞', () => {
    const input = { changedFiles: ['data/master/officers.json'], scenarios: [] }

    expect(createTriggerPlan({ ...input, mode: 'iterate' })).toMatchObject({ outcome: 'skipped' })
    expect(createTriggerPlan({ ...input, mode: 'final' })).toMatchObject({ outcome: 'blocked' })
  })

  it('路由配置变更命中全部场景，生成文件和相似目录不会触发', () => {
    expect(isPageRelatedPath('miniprogram/app.json')).toBe(true)
    expect(isPageRelatedPath('miniprogram/generated/catalog.js')).toBe(false)
    expect(isPageRelatedPath('miniprogram/subpkg-detail/details-officer.js')).toBe(false)
    expect(
      createTriggerPlan({
        mode: 'final',
        changedFiles: ['miniprogram/app.json'],
        scenarios: [scenario('catalog', 1), scenario('detail', 1)],
      }).scenarios.map(({ name }) => name),
    ).toEqual(['catalog', 'detail'])
  })

  it('目录 watchPaths 要求边界，catalog-old 不会误命中 catalog', () => {
    const plan = createTriggerPlan({
      mode: 'final',
      changedFiles: ['miniprogram/pages/catalog-old/index.wxss'],
      scenarios: [scenario('catalog', 1, ['miniprogram/pages/catalog/'])],
    })

    expect(plan.outcome).toBe('blocked')
    expect(plan.scenarios).toEqual([])
  })

  it('分享底板或配置卡紙張素材變更會同時觸發戰鬥與冒險分享場景', () => {
    const watchPaths = [
      'miniprogram/runtime/fleet-share-renderer.ts',
      'miniprogram/runtime/fleet-share-layout.ts',
      'miniprogram/assets/ui/fleet-share-map.jpg',
      'data/master/ui-assets/fleet-share-map-source.png',
      'miniprogram/assets/ui/fleet-share-nautical-motifs.png',
      'data/master/ui-assets/fleet-share-nautical-motifs-source.png',
      'miniprogram/assets/ui/config-paper-texture.png',
      'data/master/ui-assets/config-paper-texture-source.png',
      'miniprogram/assets/ui/share-action-icon.png',
      'data/master/ui-assets/share-action-icon-source.png',
      'tools/ui-assets/config.ts',
      'tools/ui-assets/build-ui-assets.ts',
    ]
    const plan = createTriggerPlan({
      mode: 'final',
      changedFiles: ['data/master/ui-assets/fleet-share-map-source.png'],
      scenarios: [
        scenario('battle-share', 2, watchPaths, '/subpkg-fleet/pages/index/index'),
        scenario('adventure-share', 2, watchPaths, '/pages/adventure-fleet/index'),
      ],
    })

    expect(isPageRelatedPath('data/master/ui-assets/fleet-share-map-source.png')).toBe(true)
    expect(isPageRelatedPath('data/master/ui-assets/fleet-share-nautical-motifs-source.png')).toBe(
      true,
    )
    expect(isPageRelatedPath('miniprogram/assets/ui/fleet-share-nautical-motifs.png')).toBe(true)
    expect(isPageRelatedPath('miniprogram/assets/ui/config-paper-texture.png')).toBe(true)
    expect(isPageRelatedPath('data/master/ui-assets/config-paper-texture-source.png')).toBe(true)
    expect(isPageRelatedPath('miniprogram/assets/ui/share-action-icon.png')).toBe(true)
    expect(isPageRelatedPath('data/master/ui-assets/share-action-icon-source.png')).toBe(true)
    expect(plan.outcome).toBe('run')
    expect(plan.pageFiles).toEqual(['data/master/ui-assets/fleet-share-map-source.png'])
    expect(plan.scenarios.map(({ name }) => name)).toEqual(['adventure-share', 'battle-share'])
  })
})
