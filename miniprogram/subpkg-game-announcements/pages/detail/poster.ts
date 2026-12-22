import type { announcements } from '../../reading'
import { getShareCode } from '../../../runtime/game-announcements-service'

export function posterLines(
  title: string,
  width: (value: string) => number,
  limit: number,
  max: number,
) {
  const lines: string[] = []
  let line = ''
  for (const char of title.trim().replace(/\s+/g, ' ')) {
    if (line && width(line + char) > limit) {
      if (lines.length === max - 1) {
        const chars = Array.from(line)
        while (chars.length && width(chars.join('') + '…') > limit) chars.pop()
        return [...lines, chars.join('') + '…']
      }
      lines.push(line)
      line = ''
    }
    line += char
  }
  return [...lines, line]
}

function loadImage(canvas: WechatMiniprogram.Canvas, src: string) {
  return new Promise<WechatMiniprogram.Image | null>((resolve) => {
    if (!src) return resolve(null)
    const image = canvas.createImage()
    const timer = setTimeout(() => resolve(null), 4000)
    image.onload = () => {
      clearTimeout(timer)
      resolve(image)
    }
    image.onerror = () => {
      clearTimeout(timer)
      resolve(null)
    }
    image.src = src
  })
}

async function renderPoster(
  canvas: WechatMiniprogram.Canvas,
  id: string,
  title: string,
  reader: ReturnType<typeof announcements>,
) {
  // 畫布和制碼皆可晚於切換資料區。延用發起時的讀取器，禁止在另一區繼續操作。
  const check = () => {
    if (!reader.isCurrent()) throw Error('公告請求已失效')
  }
  check()
  canvas.width = 750
  canvas.height = 990
  const ctx = canvas.getContext('2d')
  const [cover, code] = await Promise.all([
    loadImage(canvas, '/assets/ui/home-share-chat.jpg'),
    getShareCode({ target: 'announcement', id }, (error) => reader.invalidate(id, error)).then(
      (src) => {
        check()
        return loadImage(canvas, src)
      },
    ),
  ])
  check()
  ctx.fillStyle = '#F5EFE0'
  ctx.fillRect(0, 0, 750, 990)
  ctx.fillStyle = '#26332F'
  ctx.fillRect(0, 0, 750, 400)
  if (cover) ctx.drawImage(cover, 0, 30, 500, 267, 0, 0, 750, 400)
  ctx.fillStyle = '#76501A'
  ctx.font = '600 28px sans-serif'
  ctx.fillText('航海助手  /  游戏公告', 52, 477)
  ctx.fillStyle = '#26332F'
  ctx.font = 'bold 46px sans-serif'
  const lines = posterLines(title, (t) => ctx.measureText(t).width, 646, 4)
  lines.forEach((line, i) => ctx.fillText(line, 52, 558 + 63 * i, 646))
  ctx.fillStyle = '#B99552'
  ctx.fillRect(52, 791, 646, 2)
  ctx.fillStyle = '#26332F'
  ctx.font = '600 30px sans-serif'
  if (code) {
    ctx.drawImage(code, 546, 816, 152, 152)
    ctx.fillText('微信扫码查看完整公告', 52, 905)
  } else {
    ctx.fillText('微信小程序搜索「航海助手」', 52, 877)
    ctx.font = '26px sans-serif'
    ctx.fillText('在「游戏公告」中查看原文', 52, 925)
  }
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 350)
    canvas.requestAnimationFrame?.(() => {
      clearTimeout(timer)
      resolve()
    })
  })
  check()
  const file = await new Promise<string>((resolve, reject) => {
    wx.canvasToTempFilePath({
      canvas,
      fileType: 'png',
      destWidth: 750,
      destHeight: 990,
      success: (res) => resolve(res.tempFilePath),
      fail: reject,
    })
  })
  return { file, hasCode: Boolean(code) }
}

export async function createAnnouncementPoster(
  query: WechatMiniprogram.SelectorQuery,
  id: string,
  title: string,
  reader: ReturnType<typeof announcements>,
) {
  const task = new Promise<WechatMiniprogram.Canvas>((resolve, reject) => {
    query
      .select('#announcement-poster')
      .node()
      .exec((result) => {
        const canvas = result?.[0]?.node
        if (canvas) resolve(canvas)
        else reject(new Error('无法加载画布'))
      })
  }).then((canvas) => renderPoster(canvas, id, title, reader))
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      task,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('生成超时')), 14000)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
