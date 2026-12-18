import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MAP_HEIGHT, MAP_WIDTH } from '../../miniprogram/subpkg-world-map/viewport'

describe('Voyage 原始海圖切片', () => {
  const directory = mkdtempSync(join(tmpdir(), 'uwo-voyage-chart-'))
  const source = join(directory, 'source.jpg')
  const output = join(directory, 'chart')
  const overview = join(output, 'world-chart.jpg')
  const detailDirectory = join(output, 'chart-detail')
  const tileColumns = 6
  const tileRows = 4
  const expectedTileNames = Array.from(
    { length: tileRows * tileColumns },
    (_, index) => `${Math.floor(index / tileColumns)}-${index % tileColumns}.jpg`,
  )

  function swatch(row: number, col: number) {
    return [46 + 28 * col, 50 + 48 * row, 132]
  }

  function tile(row: number, col: number) {
    return join(detailDirectory, `${row}-${col}.jpg`)
  }

  function build(input: string, destination: string) {
    return spawnSync(
      process.execPath,
      [
        'node_modules/tsx/dist/cli.mjs',
        'tools/ui-assets/build-voyage-map-texture.ts',
        input,
        destination,
        '--nile-2026',
      ],
      { cwd: process.cwd(), encoding: 'utf8' },
    )
  }

  async function pixel(file: string, x: number, y: number) {
    const color = await sharp(file)
      .extract({ left: x, top: y, width: 1, height: 1 })
      .raw()
      .toBuffer()
    return [...color]
  }

  function expectColorNear(color: number[], expected: number[]) {
    expect(color).toHaveLength(3)
    for (const [index, channel] of color.entries()) {
      expect(Math.abs(channel - expected[index])).toBeLessThan(18)
    }
  }

  let buildResult: ReturnType<typeof build>

  beforeAll(async () => {
    const cellWidth = MAP_WIDTH / tileColumns
    const cellHeight = MAP_HEIGHT / tileRows
    const colors = expectedTileNames.map((_, index) => {
      const row = Math.floor(index / tileColumns)
      const col = index % tileColumns
      return `<rect x="${col * cellWidth}" y="${row * cellHeight}" width="${cellWidth}" height="${cellHeight}" fill="rgb(${swatch(row, col).join(',')})"/>`
    })
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${MAP_WIDTH}" height="${MAP_HEIGHT}">
      ${colors.join('')}
      <path d="M4700 3200H5300 M4900 2700V3100" stroke="#ededed" stroke-width="24"/>
    </svg>`
    await sharp(Buffer.from(svg)).jpeg({ quality: 95 }).toFile(source)
    buildResult = build(source, output)
  }, 30_000)

  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  it('輸出採用原圖投影範圍的 JPEG 總覽與 24 張等大瓦片', async () => {
    expect(buildResult.status).toBe(0)
    const { width, height, format } = await sharp(overview).metadata()
    expect(format).toBe('jpeg')
    expect(Math.abs(height - (width / MAP_WIDTH) * MAP_HEIGHT)).toBeLessThanOrEqual(1)
    expect(readdirSync(detailDirectory).sort()).toEqual(expectedTileNames)
    const first = await sharp(tile(0, 0)).metadata()
    expect(first.width * tileColumns).toBeGreaterThan(width)
    expect(
      Math.abs(first.height * tileRows - ((first.width * tileColumns) / MAP_WIDTH) * MAP_HEIGHT),
    ).toBeLessThanOrEqual(2)
    for (let row = 0; row < tileRows; row++) {
      for (let col = 0; col < tileColumns; col++) {
        const file = tile(row, col)
        expect(await sharp(file).metadata()).toMatchObject({
          width: first.width,
          height: first.height,
          format: 'jpeg',
        })
        expectColorNear(await pixel(file, first.width >> 1, first.height >> 1), swatch(row, col))
      }
    }
    const overviewCellX = Math.floor((width * 5.5) / tileColumns)
    const overviewCellY = Math.floor((height * 3.5) / tileRows)
    expectColorNear(await pixel(overview, overviewCellX, overviewCellY), swatch(3, 5))
  })

  it('原圖水平方向與垂直方向的線條跨越瓦片接縫', async () => {
    expect(buildResult.status).toBe(0)
    const { width, height } = await sharp(tile(2, 2)).metadata()
    const horizontalY = Math.round((3200 * height * tileRows) / MAP_HEIGHT) - 2 * height
    expectColorNear(await pixel(tile(2, 2), width - 1, horizontalY), [237, 237, 237])
    expectColorNear(await pixel(tile(2, 3), 0, horizontalY), [237, 237, 237])
    const verticalX = Math.round((4900 * width * tileColumns) / MAP_WIDTH) - 2 * width
    expectColorNear(await pixel(tile(1, 2), verticalX, height - 1), [237, 237, 237])
    expectColorNear(await pixel(tile(2, 2), verticalX, 0), [237, 237, 237])
  })

  it('青尼羅河從分岔延伸至森納爾，總覽與細圖共用同一條河道', async () => {
    for (const [file, columns, rows, col, row] of [
      [overview, 1, 1, 0, 0],
      [tile(1, 3), 6, 4, 3, 1],
    ] as const) {
      const { width, height } = await sharp(file).metadata()
      const sample = (x: number, y: number) =>
        pixel(
          file,
          Math.floor(width * ((x * columns) / MAP_WIDTH - col)),
          Math.floor(height * ((y * rows) / MAP_HEIGHT - row)),
        )
      for (const [x, y] of [
        [5627, 2469],
        [5668, 2529],
        [5719, 2561],
        [5737, 2621],
        [5719, 2690],
      ]) {
        const [red, green, blue] = await sample(x, y)
        // 總覽河寬約兩個像素，JPEG 會與岸邊共用色度，改用亮度判定水面。
        const luminance = red * 0.299 + green * 0.587 + blue * 0.114
        expect(luminance, file + ' ' + x + ',' + y).toBeLessThan(99)
      }
      expectColorNear(await sample(5675, 2621), swatch(1, 3))
    }
  })

  it('拒絕座標範圍不同的來源，保護既有輸出目錄', async () => {
    const invalidSource = join(directory, 'invalid.jpg')
    await sharp({ create: { width: 50, height: 50, channels: 3, background: '#9ca28c' } })
      .jpeg()
      .toFile(invalidSource)
    const invalid = build(invalidSource, join(directory, 'invalid-output'))
    expect(invalid.status).toBe(1)
    expect(invalid.stderr).toContain('尺寸')
    const existing = build(source, output)
    expect(existing.status).toBe(1)
    expect(existing.stderr).toContain('已存在')
  })
})
