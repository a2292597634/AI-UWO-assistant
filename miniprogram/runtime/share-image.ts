function cancelled(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'errMsg' in error &&
    String(error.errMsg).includes('cancel')
  )
}

export async function shareImage(path: string, entrancePath: string) {
  if (!path) return
  try {
    await wx.showShareImageMenu({ path, needShowEntrance: true, entrancePath })
  } catch (error) {
    if (!cancelled(error)) wx.showToast({ title: '暂时无法分享，请先保存图片', icon: 'none' })
  }
}

export async function saveImage(filePath: string) {
  if (!filePath) return
  try {
    await wx.saveImageToPhotosAlbum({ filePath })
    wx.showToast({ title: '图片已保存到相册', icon: 'none' })
  } catch (error) {
    if (!cancelled(error)) wx.showToast({ title: '保存失败，请检查相册权限', icon: 'none' })
  }
}
