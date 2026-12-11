import {
  announcementTableColumnMinWidth,
  type ArticleNode,
} from '../../../runtime/game-announcements-service'

type ElementNode = Extract<ArticleNode, { name: string }>
type ArticleBlock =
  | { kind: 'image'; src: string; alt: string }
  | { kind: 'table'; nodes: ArticleNode[]; minWidth: number }
  | { kind: 'content'; nodes: ArticleNode[] }

function isTable(node: ArticleNode): node is ElementNode & { name: 'table' } {
  return 'name' in node && node.name === 'table'
}

function separateTables(nodes: ArticleNode[]): ArticleNode[] {
  return nodes.flatMap((node) => {
    if ('type' in node || !node.children?.length || isTable(node)) return [node]
    const children = separateTables(node.children)
    if (!children.some(isTable)) return [node]

    const parts: ArticleNode[] = []
    let section: ArticleNode[] = []
    for (const child of children) {
      if (isTable(child)) {
        if (section.length) parts.push({ ...node, children: section })
        parts.push(child)
        section = []
      } else {
        section.push(child)
      }
    }
    if (section.length) parts.push({ ...node, children: section })
    return parts
  })
}

function tableColumnCount(table: ElementNode): number {
  const rows = (table.children ?? []).flatMap((node) => {
    if ('type' in node) return []
    if (node.name === 'tr') return [node]
    return ['thead', 'tbody', 'tfoot'].includes(node.name) ? (node.children ?? []) : []
  })
  const tableRows = rows.filter((row): row is ElementNode => 'name' in row && row.name === 'tr')
  let columnCount = 0
  const occupiedUntil: number[] = []
  tableRows.forEach((row, rowIndex) => {
    let column = 0
    for (const cell of row.children ?? []) {
      if ('type' in cell || (cell.name !== 'td' && cell.name !== 'th')) continue
      while ((occupiedUntil[column] ?? 0) > rowIndex) column++
      const colspan = Number(cell.attrs?.colspan ?? 1)
      const rowspan = Number(cell.attrs?.rowspan ?? 1)
      const end = column + colspan
      while (column < end) {
        occupiedUntil[column] = rowIndex + rowspan
        column++
      }
    }
    columnCount = Math.max(columnCount, column)
  })
  return columnCount
}

function standaloneImage(nodes: ArticleNode[]): ArticleBlock | null {
  const visible = nodes.filter((node) => !('type' in node) || Boolean(node.text.trim()))
  const node = visible[0]
  if (visible.length !== 1 || !node || 'type' in node) return null
  if (node.name === 'img' && node.attrs?.src) {
    return { kind: 'image', src: node.attrs.src, alt: node.attrs.alt || '公告配圖' }
  }
  if (['p', 'span', 'div'].includes(node.name) && node.children?.length) {
    return standaloneImage(node.children)
  }
  return null
}

export function buildAnnouncementBlocks(nodes: ArticleNode[]) {
  const blocks: ArticleBlock[] = []
  for (const node of separateTables(nodes)) {
    if (isTable(node)) {
      blocks.push({
        kind: 'table',
        nodes: [node],
        minWidth: tableColumnCount(node) * announcementTableColumnMinWidth,
      })
      continue
    }
    const image = standaloneImage([node])
    if (image) {
      blocks.push(image)
      continue
    }
    const previous = blocks[blocks.length - 1]
    if (previous?.kind === 'content') previous.nodes.push(node)
    else blocks.push({ kind: 'content', nodes: [node] })
  }
  return blocks.map((block, key) => ({ ...block, key }))
}
