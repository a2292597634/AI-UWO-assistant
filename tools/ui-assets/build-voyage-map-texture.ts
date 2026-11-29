import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import sharp from 'sharp'
import {
  DETAIL_TILE_COLUMNS,
  DETAIL_TILE_ROWS,
} from '../../miniprogram/subpkg-world-map/chart-tile-layout'
import { MAP_HEIGHT, MAP_WIDTH } from '../../miniprogram/subpkg-world-map/viewport'

const OVERVIEW_WIDTH = 1920
const OVERVIEW_QUALITY = 55
const DETAIL_WIDTH = 5640
const DETAIL_QUALITY = 39

async function buildVoyageMapTexture(input: string, output: string): Promise<void> {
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
    await source
      .clone()
      .resize(OVERVIEW_WIDTH, overviewHeight, resize)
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
        await sharp(data, { raw: info })
          .extract({
            left: col * tileWidth,
            top: row * tileHeight,
            width: tileWidth,
            height: tileHeight,
          })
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
  void buildVoyageMapTexture(input, output).catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
}
