import { foreground } from '../runtime/foreground'
let opening: { id: string; visit: object; at: number } | undefined
export function fromList(id: string) {
  const next = opening
  opening = undefined
  const elapsed = next ? Date.now() - next.at : Infinity
  return next?.id === id && next.visit === foreground().id && elapsed >= 0 && elapsed < 10000
}
export function openArticle(id: string) {
  const intent = { id, visit: foreground().id, at: Date.now() }
  opening = intent
  wx.navigateTo({
    url: '/subpkg-game-announcements/pages/detail/index?id=' + id,
    fail: () => {
      if (opening === intent) opening = undefined
    },
  })
}
