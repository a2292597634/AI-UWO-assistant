import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import sharp, { type Sharp } from 'sharp'
import {
  DETAIL_TILE_COLUMNS,
  DETAIL_TILE_ROWS,
} from '../../miniprogram/subpkg-world-map/chart-tile-layout'
import { MAP_HEIGHT, MAP_WIDTH } from '../../miniprogram/subpkg-world-map/viewport'

const OVERVIEW_WIDTH = 1920
const OVERVIEW_QUALITY = 55
const DETAIL_WIDTH = 5640
const DETAIL_QUALITY = 39

// 依 2026 年 12 月實機截圖配準至 Voyage 格網。只補東支，保留原幹流及海岸。
function drawBlueNile(image: Sharp, width: number, height: number, col = 0, row = 0) {
  const x = (col * MAP_WIDTH) / DETAIL_TILE_COLUMNS
  const y = (row * MAP_HEIGHT) / DETAIL_TILE_ROWS
  const overview = width === OVERVIEW_WIDTH
  const spanX = overview ? MAP_WIDTH : MAP_WIDTH / DETAIL_TILE_COLUMNS
  const spanY = overview ? MAP_HEIGHT : MAP_HEIGHT / DETAIL_TILE_ROWS
  if (5623 < x || 5623 >= x + spanX || 2465 < y || 2465 >= y + spanY) return image

  const layer =
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"
    viewBox="${x} ${y} ${spanX} ${spanY}" preserveAspectRatio="none">
    <defs><path id="branch" d="M5623 2465 C5636 2471 5635 2483 5640 2496
      C5655 2527 5688 2544 5715 2559 C5726 2565 5727 2578 5734 2586
      C5739 2594 5737 2602 5737 2621 C5737 2639 5739 2650 5724 2664
      C5718 2670 5715 2683 5717 2695" />
      <path id="harbour" d="M5717 2686 C5705 2687 5705 2707 5717 2713
      C5728 2719 5742 2701 5735 2691 Q5728 2684 5717 2686Z"/></defs>
    <g fill="none" stroke-linecap="round">
      <g stroke="#c6a67b" stroke-opacity=".72"><use href="#branch" stroke-width="16"/>
        <use href="#harbour" stroke-width="4"/></g>
      <g stroke="#414e50"><use href="#branch" stroke-width="11"/>
        <use href="#harbour" fill="#414e50"/><path d="M5623 2460 L5623 2466 L5629 2470" stroke-width="10"/></g>
    </g></svg>`)
  return image.composite([{ input: layer }])
}

async function buildVoyageMapTexture(input: string, output: string, nile: boolean): Promise<void> {
  const source = sharp(input)
  const { width, height, format } = await source.metadata()
  if (format !== 'jpeg' || width !== MAP_WIDTH || height !== MAP_HEIGHT) {
    throw new Error(`原圖必須為 ${MAP_WIDTH} × ${MAP_HEIGHT} 的 JPEG，請核對尺寸和格式`)
  }

  const destination = resolve(output)
  if (existsSync(destination)) throw new Error(`輸出目錄已存在：${destination}`)
  const parent = dirname(destination)
  await mkdir(parent, { recursive: true })
  const staging = await mkdtemp(join(parent, '.voyage-map-'))

  try {
    // 整幅縮放後再裁圖，讓相鄰格位共用同一座標變換。
    const overviewHeight = Math.round((height * OVERVIEW_WIDTH) / width)
    const tileWidth = DETAIL_WIDTH / DETAIL_TILE_COLUMNS
    const tileHeight = Math.round((height * DETAIL_WIDTH) / width / DETAIL_TILE_ROWS)
    const resize = { fit: 'fill', fastShrinkOnLoad: false } as const
    const overview = source.clone().resize(OVERVIEW_WIDTH, overviewHeight, resize)
    await (nile ? drawBlueNile(overview, OVERVIEW_WIDTH, overviewHeight) : overview)
      .jpeg({ quality: OVERVIEW_QUALITY, mozjpeg: true, chromaSubsampling: '4:2:0' })
      .toFile(join(staging, 'world-chart.jpg'))

    const { data, info } = await source
      .resize(DETAIL_WIDTH, tileHeight * DETAIL_TILE_ROWS, resize)
      .raw()
      .toBuffer({ resolveWithObject: true })
    const tiles = join(staging, 'chart-detail')
    await mkdir(tiles)
    for (let row = 0; row < DETAIL_TILE_ROWS; row++) {
      for (let col = 0; col < DETAIL_TILE_COLUMNS; col++) {
        const tile = sharp(data, { raw: info }).extract({
          left: col * tileWidth,
          top: row * tileHeight,
          width: tileWidth,
          height: tileHeight,
        })
        await (nile ? drawBlueNile(tile, tileWidth, tileHeight, col, row) : tile)
          .jpeg({ quality: DETAIL_QUALITY, mozjpeg: true, chromaSubsampling: '4:2:0' })
          .toFile(join(tiles, `${row}-${col}.jpg`))
      }
    }
    await rename(staging, destination)
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

if (process.argv[1]?.endsWith('build-voyage-map-texture.ts')) {
  const [, , input, output] = process.argv
  if (!input || !output) throw new Error('請指定 Voyage 原圖 JPEG 及尚未建立的輸出目錄')
  void buildVoyageMapTexture(input, output, process.argv.includes('--nile-2026')).catch(
    (error: unknown) => {
      console.error(error)
      process.exitCode = 1
    },
  )
}
