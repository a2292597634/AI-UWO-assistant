import type { RuntimeMapPlace } from './map-data'
import { getMapDisplayPoint } from './chart-anchors'
import { WorldChartDetail } from './chart-detail'
import { layoutMapLabels, type MapLabel } from './chart-labels'
import {
  fitMap,
  focusMap,
  getMapMarkers,
  getMapScaleBar,
  MAP_HEIGHT,
  MAP_WIDTH,
  mapToScreen,
  minScale,
  panMap,
  screenToMap,
  zoomMap,
  type MapMarker,
  type MapScaleBar,
  type Point,
  type ViewSize,
} from './viewport'

type Context = WechatMiniprogram.CanvasRenderingContext.CanvasRenderingContext2D
type IndexedPoint = Point & { id: string }
const CHART_PATH = '/subpkg-world-map/assets/world-chart.jpg'
const HIT_RADIUS = 22

export class WorldChart {
  private readonly context: Context
  private readonly image: WechatMiniprogram.Image
  private readonly detail: WorldChartDetail
  private imageLoaded = false
  private points: IndexedPoint[] = []
  private names = new Map<string, string>()
  private readonly labelWidths = new Map<string, number>()
  private selected: Point | undefined
  private markers: MapMarker[] = []
  private labels: MapLabel[] = []
  private camera
  private renderedCamera
  private frame: number | undefined
  private disposed = false
  private size: ViewSize

  constructor(
    private readonly canvas: WechatMiniprogram.Canvas,
    size: ViewSize,
    private readonly onScaleBar: (scaleBar: MapScaleBar) => void,
  ) {
    this.context = canvas.getContext('2d') as Context
    this.image = canvas.createImage()
    this.detail = new WorldChartDetail(canvas, () => this.draw())
    this.camera = fitMap(size)
    this.renderedCamera = this.camera
    this.size = size
    this.resizeCanvas()
  }

  private resizeCanvas(): void {
    const { canvas, size, context } = this
    const ratio = Math.min(wx.getWindowInfo().pixelRatio, 2)
    canvas.width = Math.round(size.width * ratio)
    canvas.height = Math.round(size.height * ratio)
    context.setTransform(canvas.width / size.width, 0, 0, canvas.height / size.height, 0, 0)
  }

  resize(size: ViewSize): void {
    if (size.width === this.size.width && size.height === this.size.height) return
    const point = screenToMap(this.center(), this.camera)
    const zoom = this.zoomLevel
    this.size = size
    this.camera = focusMap(fitMap(size), point, zoom, size)
    this.resizeCanvas()
    this.flush()
  }

  load(onLoad: () => void, onError: () => void): void {
    this.image.onload = () => {
      if (this.disposed) return
      this.imageLoaded = true
      this.flush()
      onLoad()
    }
    this.image.onerror = () => {
      if (!this.disposed) onError()
    }
    this.image.src = CHART_PATH
  }

  destroy(): void {
    this.disposed = true
    this.detail.destroy()
    if (this.frame !== undefined) this.canvas.cancelAnimationFrame(this.frame)
  }

  setPlaces(places: readonly RuntimeMapPlace[]): void {
    this.markers = []
    this.labels = []
    this.labelWidths.clear()
    this.names = new Map(
      places.map(({ id, name, location }) => [
        id,
        location?.kind === 'reference' && location.origin ? name + '（出發港）' : name,
      ]),
    )
    this.points = places.flatMap((place) =>
      place.positions.map((position) => ({ ...getMapDisplayPoint(place, position), id: place.id })),
    )
    this.flush()
  }

  setSelected(point?: Point): void {
    if (!point && !this.selected) return
    this.selected = point
    this.draw()
  }

  get zoomLevel(): number {
    return this.camera.scale / minScale(this.size)
  }

  pan(delta: Point): void {
    this.camera = panMap(this.camera, delta, this.size)
    this.draw()
  }

  zoom(factor: number, from = this.center(), to = from): void {
    this.camera = zoomMap(this.camera, factor, from, to, this.size)
    this.draw()
  }

  reset(): void {
    this.camera = fitMap(this.size)
    this.draw()
  }

  locate(point: Point, zoom: number): void {
    this.camera = focusMap(this.camera, point, zoom, this.size)
    this.draw()
  }

  hit(point: Point): { ids: string[]; coordinate: Point } | undefined {
    const label = this.labels.find(
      ({ left, right, top, bottom }) =>
        point.x >= left && point.x <= right && point.y >= top && point.y <= bottom,
    )
    let nearest = label?.marker
    let closest = HIT_RADIUS
    if (!nearest) {
      for (const marker of this.markers) {
        const distance = Math.hypot(point.x - marker.x, point.y - marker.y)
        if (distance <= closest) {
          closest = distance
          nearest = marker
        }
      }
    }
    if (nearest) return { ids: nearest.ids, coordinate: screenToMap(nearest, this.renderedCamera) }
  }

  private center(): Point {
    return { x: this.size.width / 2, y: this.size.height / 2 }
  }

  flush(): void {
    if (!this.imageLoaded || this.disposed) return
    if (this.frame !== undefined) this.canvas.cancelAnimationFrame(this.frame)
    this.frame = undefined
    this.render()
  }

  private draw(): void {
    if (!this.imageLoaded || this.frame !== undefined) return
    this.frame = this.canvas.requestAnimationFrame(() => {
      this.frame = undefined
      this.render()
    })
  }

  private render(): void {
    const { context, camera, size } = this
    this.renderedCamera = camera
    context.fillStyle = '#172a30'
    context.fillRect(0, 0, size.width, size.height)
    context.drawImage(
      this.image,
      camera.x,
      camera.y,
      MAP_WIDTH * camera.scale,
      MAP_HEIGHT * camera.scale,
    )
    this.detail.render(context, camera, size)
    this.markers = getMapMarkers(this.points, camera, size)
    this.labels = this.zoomLevel >= 8 ? this.drawLabels() : []
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.font = '600 11px sans-serif'
    for (const marker of this.markers) {
      const clustered = marker.ids.length > 1
      this.circle(marker, clustered ? 13 : 5, clustered ? '#26332f' : '#b99552', '#f5efe0')
      if (!clustered) continue
      context.fillStyle = '#f5efe0'
      context.fillText(String(marker.ids.length), marker.x, marker.y)
    }
    if (this.selected) {
      const point = mapToScreen(this.selected, camera)
      this.circle(point, 10, '#f5efe0', '#26332f')
      this.circle(point, 4, '#76501a', '#76501a')
    }
    this.onScaleBar(getMapScaleBar(camera, size))
  }

  private drawLabels(): MapLabel[] {
    const { context } = this
    context.textAlign = 'left'
    context.textBaseline = 'middle'
    context.font = '600 12px sans-serif'
    context.lineJoin = 'round'
    const labels = layoutMapLabels(this.markers, this.names, this.size, (name) => {
      const cached = this.labelWidths.get(name)
      if (cached !== undefined) return cached
      const width = context.measureText(name).width
      this.labelWidths.set(name, width)
      return width
    })
    for (const { marker, name, left, right, top, bottom } of labels) {
      const y = (top + bottom) / 2
      // 挪到其他行的名稱用短引線連回圓點。
      if (Math.abs(y - marker.y) > 8) {
        context.beginPath()
        context.moveTo(marker.x, marker.y)
        context.lineTo(
          Math.max(left, Math.min(right, marker.x)),
          Math.max(top, Math.min(bottom, marker.y)),
        )
        context.lineWidth = 3
        context.strokeStyle = '#26332f'
        context.stroke()
        context.lineWidth = 1
        context.strokeStyle = '#f5efe0'
        context.stroke()
      }
      context.lineWidth = 3
      context.strokeStyle = '#26332f'
      context.fillStyle = '#f5efe0'
      context.strokeText(name, left, y)
      context.fillText(name, left, y)
    }
    return labels
  }

  private circle(point: Point, radius: number, fill: string, stroke: string): void {
    const { context } = this
    context.beginPath()
    context.arc(point.x, point.y, radius, 0, Math.PI * 2)
    context.fillStyle = fill
    context.fill()
    context.lineWidth = 1.5
    context.strokeStyle = stroke
    context.stroke()
  }
}
