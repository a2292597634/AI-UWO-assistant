import { randomFillSync } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it } from 'vitest'
import { buildUiAssets, checkUiAssets } from '../../tools/ui-assets/build-ui-assets'
import { UI_ASSET_GROUP_BUDGETS, UI_ASSET_TOTAL_BUDGET } from '../../tools/ui-assets/config'

interface TransparentBounds {
  left: number
  top: number
  width: number
  height: number
}

type ReportFileWithTransparency = Awaited<ReturnType<typeof buildUiAssets>>['files'][number] & {
  sourceTransparentBounds?: TransparentBounds
  outputTransparentBounds?: TransparentBounds
}

type ReportFileWithOptionalSourceBounds = Omit<
  ReportFileWithTransparency,
  'sourceTransparentBounds'
> & {
  sourceTransparentBounds?: TransparentBounds
}

const temporaryDirectories: string[] = []

const makeTemporaryDirectory = (): string => {
  const directory = mkdtempSync(join(tmpdir(), 'uwo-ui-assets-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    try {
      rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
    } catch {
      // Windows can retain a short-lived libvips handle after a deliberate build failure.
    }
  }
})

const writePng = async (
  path: string,
  width = 60,
  height = 60,
  rectangle?: { left: number; top: number; width: number; height: number },
) => {
  const image = sharp({
    create: {
      width,
      height,
      channels: 4,
      background: rectangle === undefined ? '#b08a3eff' : '#00000000',
    },
  })
  await (rectangle === undefined
    ? image.png().toFile(path)
    : image
        .composite([
          {
            input: await sharp({
              create: {
                width: rectangle.width,
                height: rectangle.height,
                channels: 4,
                background: '#b08a3eff',
              },
            })
              .png()
              .toBuffer(),
            left: rectangle.left,
            top: rectangle.top,
          },
        ])
        .png()
        .toFile(path))
}

const createFixtureSources = async (sourceRoot: string) => {
  writeFileSync(
    join(sourceRoot, 'message-board-default-avatar.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><circle cx="48" cy="48" r="40" fill="#625947"/></svg>',
  )
  const original = join(sourceRoot, 'original')
  mkdirSync(original, { recursive: true })
  await Promise.all([
    ...[2, 3, 4, 5, 6].flatMap((grade) => [
      writePng(join(original, `uwo_bg_grade_${grade}.png`)),
      writePng(
        join(original, `uwo_icon_grade_${grade}.png`),
        60,
        60,
        grade === 5
          ? { left: 2, top: 0, width: 20, height: 23 }
          : { left: 1, top: 1, width: 20, height: 23 },
      ),
    ]),
    ...[1, 2, 3].map((kind) => writePng(join(original, `uwo_icon_class_${kind}.png`))),
    writePng(join(original, 'gender_f.png')),
    writePng(join(original, 'gender_m.png')),
    writePng(join(sourceRoot, 'home-share-source.png'), 600, 600),
    writePng(join(original, 'mini-program-home-code.png'), 320, 320),
    ...['down', 'up'].map((direction) =>
      writePng(join(original, `uwo_disclosure_chevron_${direction}.png`), 60, 60, {
        left: 12,
        top: 20,
        width: 36,
        height: 20,
      }),
    ),
    sharp({ create: { width: 1500, height: 640, channels: 3, background: '#193d44' } })
      .png()
      .toFile(join(sourceRoot, 'home-harbor-source.png')),
    sharp({ create: { width: 1024, height: 1536, channels: 3, background: '#d8c8a8' } })
      .png()
      .toFile(join(sourceRoot, 'fleet-share-map-source.png')),
    writePng(join(sourceRoot, 'fleet-share-nautical-motifs-source.png'), 1536, 1024, {
      left: 160,
      top: 120,
      width: 320,
      height: 320,
    }),
    sharp({ create: { width: 320, height: 320, channels: 4, background: '#b08a3eff' } })
      .png()
      .toFile(join(sourceRoot, 'feature-officer-catalog-source.png')),
    sharp({ create: { width: 320, height: 320, channels: 4, background: '#b08a3eff' } })
      .png()
      .toFile(join(sourceRoot, 'feature-battle-fleet-source.png')),
    sharp({ create: { width: 320, height: 320, channels: 4, background: '#b08a3eff' } })
      .png()
      .toFile(join(sourceRoot, 'feature-adventure-fleet-source.png')),
    sharp({ create: { width: 320, height: 320, channels: 4, background: '#b08a3eff' } })
      .png()
      .toFile(join(sourceRoot, 'feature-data-maintenance-source.png')),
    sharp({ create: { width: 320, height: 320, channels: 4, background: '#b08a3eff' } })
      .png()
      .toFile(join(sourceRoot, 'feature-trade-goods-source.png')),
    sharp({ create: { width: 320, height: 320, channels: 4, background: '#b08a3eff' } })
      .png()
      .toFile(join(sourceRoot, 'feature-coupon-source.png')),
    sharp({ create: { width: 320, height: 320, channels: 4, background: '#b08a3eff' } })
      .png()
      .toFile(join(sourceRoot, 'feature-major-events-source.png')),
    sharp({ create: { width: 320, height: 320, channels: 4, background: '#b08a3eff' } })
      .png()
      .toFile(join(sourceRoot, 'feature-game-announcements-source.png')),
    sharp({ create: { width: 320, height: 320, channels: 4, background: '#b08a3eff' } })
      .png()
      .toFile(join(sourceRoot, 'feature-world-map-source.png')),
    sharp({ create: { width: 750, height: 320, channels: 3, background: '#e8dfce' } })
      .png()
      .toFile(join(sourceRoot, 'config-paper-texture-source.png')),
    writePng(join(sourceRoot, 'share-action-icon-source.png'), 256, 256, {
      left: 32,
      top: 32,
      width: 192,
      height: 192,
    }),
  ])
}

describe('buildUiAssets', () => {
  it('trims rarity badges, observes hard budgets, and emits deterministic image bytes', async () => {
    const sourceRoot = makeTemporaryDirectory()
    const firstOutput = makeTemporaryDirectory()
    const secondOutput = makeTemporaryDirectory()
    await createFixtureSources(sourceRoot)

    const first = await buildUiAssets({ sourceRoot, outputRoot: firstOutput })
    const second = await buildUiAssets({ sourceRoot, outputRoot: secondOutput })
    const files = first.files as ReportFileWithTransparency[]
    const grade = files.find((file) => file.id === 'rarity-filter-grade-5')
    const banner = files.find((file) => file.id === 'home-harbor')
    const fleetShareMap = files.find((file) => file.id === 'fleet-share-map')
    const fleetShareMotifs = files.find((file) => file.id === 'fleet-share-nautical-motifs')
    const featureIds = [
      'feature-officer-catalog',
      'feature-trade-goods',
      'feature-battle-fleet',
      'feature-adventure-fleet',
      'feature-data-maintenance',
      'feature-coupon',
      'feature-major-events',
      'feature-game-announcements',
      'feature-world-map',
    ]

    expect(grade?.trimBounds).toEqual({ left: 2, top: 0, width: 20, height: 23 })
    expect(grade?.sourceTransparentBounds).toEqual(grade?.trimBounds)
    expect(files.every((file) => file.sourceTransparentBounds !== undefined)).toBe(true)
    expect(
      files
        .filter((file) => file.mimeType === 'image/png')
        .every((file) => file.outputTransparentBounds !== undefined),
    ).toBe(true)
    expect(banner?.outputTransparentBounds).toBeUndefined()
    expect(files.find((f) => f.id === 'home-share-chat')).toMatchObject({
      width: 500,
      height: 400,
      output: 'home-share-chat.jpg',
    })
    expect(files.find((f) => f.id === 'home-share-timeline')).toMatchObject({
      width: 240,
      height: 240,
      output: 'home-share-timeline.jpg',
    })
    expect(fleetShareMap).toMatchObject({
      output: 'fleet-share-map.jpg',
      mimeType: 'image/jpeg',
      width: 750,
      height: 1125,
    })
    expect(fleetShareMap?.byteSize).toBeLessThanOrEqual(80 * 1024)
    expect(fleetShareMotifs).toMatchObject({
      output: 'fleet-share-nautical-motifs.png',
      mimeType: 'image/png',
      width: 768,
      height: 512,
    })
    expect(fleetShareMotifs?.outputTransparentBounds).toBeDefined()
    expect(fleetShareMotifs?.byteSize).toBeLessThanOrEqual(80 * 1024)
    expect([grade?.width, grade?.height]).toEqual([29, 29])
    expect(featureIds.every((id) => files.some((file) => file.id === id))).toBe(true)
    expect(
      files
        .filter((file) => featureIds.includes(file.id))
        .every((file) => file.width === 96 && file.height === 96 && file.byteSize <= 12 * 1024),
    ).toBe(true)
    expect(first).toEqual(second)
    for (const [group, byteSize] of Object.entries(first.groupBytes)) {
      expect(byteSize).toBeLessThanOrEqual(
        UI_ASSET_GROUP_BUDGETS[group as keyof typeof UI_ASSET_GROUP_BUDGETS],
      )
    }
    expect(first.totalBytes).toBeLessThanOrEqual(UI_ASSET_TOTAL_BUDGET)
    expect(readFileSync(join(firstOutput, 'home-harbor.jpg')).byteLength).toBeLessThanOrEqual(
      150 * 1024,
    )
    expect(readFileSync(join(firstOutput, 'fleet-share-map.jpg')).byteLength).toBeLessThanOrEqual(
      80 * 1024,
    )
    expect(
      readFileSync(join(firstOutput, 'fleet-share-nautical-motifs.png')).byteLength,
    ).toBeLessThanOrEqual(80 * 1024)
  })

  it('keeps production feature icons within the same visible size range', () => {
    const report = JSON.parse(
      readFileSync(resolve(__dirname, '../../data/audit/ui-asset-build-report.json'), 'utf8'),
    ) as { files: ReportFileWithTransparency[] }
    const files = report.files
    const featureIds = [
      'feature-officer-catalog',
      'feature-trade-goods',
      'feature-battle-fleet',
      'feature-adventure-fleet',
      'feature-data-maintenance',
      'feature-coupon',
      'feature-major-events',
      'feature-game-announcements',
      'feature-world-map',
    ]
    const featureFiles = report.files.filter((file) => featureIds.includes(file.id))
    const configPaperTexture = files.find((file) => file.id === 'config-paper-texture')
    const shareActionIcon = files.find((file) => file.id === 'share-action-icon')

    expect(configPaperTexture).toMatchObject({
      output: 'config-paper-texture.png',
      mimeType: 'image/png',
      width: 750,
      height: 320,
    })
    expect(configPaperTexture?.byteSize).toBeLessThanOrEqual(48 * 1024)

    expect(shareActionIcon).toMatchObject({
      output: 'share-action-icon.png',
      mimeType: 'image/png',
      width: 128,
      height: 128,
    })
    expect(shareActionIcon?.byteSize).toBeLessThanOrEqual(12 * 1024)

    expect(featureFiles).toHaveLength(featureIds.length)
    expect(
      featureFiles.every((file) => {
        const bounds = file.outputTransparentBounds
        return (
          file.width === 96 &&
          file.height === 96 &&
          file.byteSize <= 4 * 1024 &&
          bounds !== undefined &&
          bounds.width >= 84 &&
          bounds.width <= 88 &&
          bounds.height >= 84 &&
          bounds.height <= 88
        )
      }),
    ).toBe(true)
  })

  it('keeps shared disclosure chevrons compact for the main package budget', () => {
    const report = JSON.parse(
      readFileSync(resolve(__dirname, '../../data/audit/ui-asset-build-report.json'), 'utf8'),
    ) as {
      groupBytes: Record<string, number>
      files: ReportFileWithTransparency[]
    }
    const chevrons = report.files.filter((file) => file.id.startsWith('disclosure-chevron-'))

    expect(chevrons).toHaveLength(2)
    expect(chevrons.every((file) => file.byteSize <= 8 * 1024)).toBe(true)
    expect(report.groupBytes['original-ui']).toBeLessThanOrEqual(60 * 1024)
  })

  it('rejects a fully transparent PNG source before it can enter the report', async () => {
    const sourceRoot = makeTemporaryDirectory()
    const outputRoot = makeTemporaryDirectory()
    await createFixtureSources(sourceRoot)
    await sharp({ create: { width: 60, height: 60, channels: 4, background: '#00000000' } })
      .png()
      .toFile(join(sourceRoot, 'original', 'gender_f.png'))

    await expect(buildUiAssets({ sourceRoot, outputRoot })).rejects.toThrow(
      'UI_ASSET_TRANSPARENT_SOURCE',
    )
  })

  it('rejects a source whose generated output cannot meet its hard byte budget', async () => {
    const sourceRoot = makeTemporaryDirectory()
    const outputRoot = makeTemporaryDirectory()
    await createFixtureSources(sourceRoot)
    const pixels = Buffer.alloc(200 * 200 * 3)
    randomFillSync(pixels)
    await sharp(pixels, { raw: { width: 200, height: 200, channels: 3 } })
      .png()
      .toFile(join(sourceRoot, 'original', 'gender_f.png'))

    await expect(buildUiAssets({ sourceRoot, outputRoot })).rejects.toThrow(
      'UI_ASSET_BUDGET_EXCEEDED',
    )
  })

  it('re-encodes copied source PNGs instead of carrying non-image padding into the runtime package', async () => {
    const sourceRoot = makeTemporaryDirectory()
    const outputRoot = makeTemporaryDirectory()
    await createFixtureSources(sourceRoot)
    const genderPath = join(sourceRoot, 'original', 'gender_f.png')
    writeFileSync(genderPath, Buffer.concat([readFileSync(genderPath), Buffer.alloc(100 * 1024)]))

    await expect(buildUiAssets({ sourceRoot, outputRoot })).resolves.toMatchObject({
      groupBytes: { 'original-ui': expect.any(Number) },
    })
    expect(readFileSync(join(outputRoot, 'gender-f.png')).byteLength).toBeLessThan(1024)
  })

  it('accepts equivalent decoded pixels when a PNG is re-encoded differently', async () => {
    const sourceRoot = makeTemporaryDirectory()
    const outputRoot = makeTemporaryDirectory()
    const reportPath = join(makeTemporaryDirectory(), 'ui-asset-build-report.json')
    await createFixtureSources(sourceRoot)
    const report = await buildUiAssets({ sourceRoot, outputRoot })
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`)

    const outputPath = join(outputRoot, 'gender-f.png')
    const { data, info } = await sharp(readFileSync(outputPath))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    const reencoded = await sharp(data, {
      raw: { width: info.width, height: info.height, channels: info.channels },
    })
      .png({ compressionLevel: 0 })
      .toBuffer()
    expect(reencoded.equals(readFileSync(outputPath))).toBe(false)
    writeFileSync(outputPath, reencoded)

    await expect(checkUiAssets({ sourceRoot, outputRoot, reportPath })).resolves.toBeUndefined()

    data[0] ^= 1
    const changedPixels = await sharp(data, {
      raw: { width: info.width, height: info.height, channels: info.channels },
    })
      .png({ compressionLevel: 0 })
      .toBuffer()
    writeFileSync(outputPath, changedPixels)
    await expect(checkUiAssets({ sourceRoot, outputRoot, reportPath })).rejects.toThrow(
      'UI_ASSET_OUTPUT_DRIFT: gender-f.png',
    )
  })

  it('rejects a runtime output directory that contains a stale asset outside the recipe set', async () => {
    const sourceRoot = makeTemporaryDirectory()
    const outputRoot = makeTemporaryDirectory()
    const reportPath = join(makeTemporaryDirectory(), 'ui-asset-build-report.json')
    await createFixtureSources(sourceRoot)
    const report = await buildUiAssets({ sourceRoot, outputRoot })
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`)
    writeFileSync(join(outputRoot, 'stale-runtime-asset.png'), Buffer.from('not a recipe output'))

    await expect(checkUiAssets({ sourceRoot, outputRoot, reportPath })).rejects.toThrow(
      'UI_ASSET_OUTPUT_SET_DRIFT',
    )
  })

  it('rejects a report that omits source transparency metadata', async () => {
    const sourceRoot = makeTemporaryDirectory()
    const outputRoot = makeTemporaryDirectory()
    const reportPath = join(makeTemporaryDirectory(), 'ui-asset-build-report.json')
    await createFixtureSources(sourceRoot)
    const report = await buildUiAssets({ sourceRoot, outputRoot })
    const staleReport = structuredClone(report) as Omit<typeof report, 'files'> & {
      files: ReportFileWithOptionalSourceBounds[]
    }
    delete staleReport.files[0]?.sourceTransparentBounds
    writeFileSync(reportPath, `${JSON.stringify(staleReport, null, 2)}\n`)

    await expect(checkUiAssets({ sourceRoot, outputRoot, reportPath })).rejects.toThrow(
      'UI_ASSET_REPORT_DRIFT',
    )
  })
})
