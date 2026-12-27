/**
 * Architecture Gate: Runtime Dependency Rules
 *
 * Enforce that pages and domain modules don't have forbidden dependencies:
 *  - Pages must not directly require generated data, data/master, archive, or tools
 *  - domain/ must not contain wx, Page, Component, or setData
 */

import { describe, it, expect } from 'vitest'
import * as fs from 'node:fs'
import { builtinModules } from 'node:module'
import * as path from 'node:path'
import ts from 'typescript'
import { DATA_GENERATION_OUTPUT_PATHS } from '../../tools/data-pipeline/generated-output-paths'
import { findRuntimeNetworkReferences } from '../../tools/quality/find-runtime-network-references'

const MINIPROGRAM = path.resolve(__dirname, '../../miniprogram')
const RUNTIME_SOURCE_EXTENSIONS = new Set(['.ts', '.js', '.json', '.wxml', '.wxss', '.wxs'])
const NODE_BUILTINS = new Set(builtinModules.map((name) => name.replace(/^node:/, '')))

// ── Helpers ──

const readTsFiles = (dir: string): string[] => {
  const results: string[] = []
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'generated') continue
      results.push(...readTsFiles(full))
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      results.push(full)
    }
  }
  return results
}

const readFileContent = (filePath: string): string => fs.readFileSync(filePath, 'utf8')

interface RuntimeSourceText {
  file: string
  source: string
}

const AUTHORITY_BOUNDARY_PATTERNS = [
  { pattern: /(?:^|[\\/'"])data[\\/]master(?:[\\/'"]|$)/, desc: 'reference to data/master' },
  { pattern: /(?:^|[\\/'"])archive[\\/]/, desc: 'reference to archive/' },
]

const findAuthorityBoundaryViolations = (files: RuntimeSourceText[]): string[] =>
  files.flatMap(({ file, source }) =>
    AUTHORITY_BOUNDARY_PATTERNS.filter(({ pattern }) => pattern.test(source)).map(
      ({ desc }) => `${file}: ${desc}`,
    ),
  )

describe('Canonical source boundary scanner', () => {
  it.each([
    [
      'components/officer-card/index.ts',
      "import officers from '../../../data/master/officers.json'",
      'components/officer-card/index.ts: reference to data/master',
    ],
    [
      'presenters/catalog-presenter.ts',
      "const snapshot = require('../../archive/voyage/raw-data.json')",
      'presenters/catalog-presenter.ts: reference to archive/',
    ],
  ])('reports a forbidden reference from non-page runtime source %s', (file, source, expected) => {
    expect(findAuthorityBoundaryViolations([{ file, source }])).toContain(expected)
  })

  it('includes the root app.ts entry in the runtime boundary', () => {
    expect(isAuthorityBoundaryRuntimeSource(path.join(MINIPROGRAM, 'app.ts'))).toBe(true)
    expect(
      findAuthorityBoundaryViolations([
        { file: 'app.ts', source: "import data from '../data/master/officers.json'" },
      ]),
    ).toContain('app.ts: reference to data/master')
  })
})

const readRuntimeFiles = (dir: string): string[] => {
  const results: string[] = []
  const entries = fs.readdirSync(dir, { withFileTypes: true })

  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue
      results.push(...readRuntimeFiles(full))
    } else if (RUNTIME_SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
      results.push(full)
    }
  }

  return results
}

const readPageFiles = (): string[] => {
  const app = JSON.parse(readFileContent(path.join(MINIPROGRAM, 'app.json')))
  const files = new Set<string>()
  for (const { root, pages } of [
    { root: '', pages: app.pages },
    ...(app.subpackages ?? app.subPackages ?? []),
  ]) {
    const base = path.join(MINIPROGRAM, root)
    const dir = path.join(base, 'pages')
    if (fs.existsSync(dir)) for (const file of readRuntimeFiles(dir)) files.add(file)
    // 也包含未使用 pages/ 慣例的註冊路由，不把整個分包當頁面掃描。
    for (const page of pages) {
      const entry = path.join(base, page)
      for (const ext of RUNTIME_SOURCE_EXTENSIONS)
        if (fs.existsSync(entry + ext)) files.add(entry + ext)
    }
  }
  return [...files]
}

const generatedModules = new Set(
  DATA_GENERATION_OUTPUT_PATHS.filter((p) => p.startsWith('miniprogram/') && p.endsWith('.js')).map(
    (p) => p.slice('miniprogram/'.length, -3),
  ),
)

function isExistingBridge(file: string, node: ts.StringLiteralLike): boolean {
  const call = node.parent
  if (
    !ts.isCallExpression(call) ||
    !ts.isIdentifier(call.expression) ||
    call.expression.text !== 'require' ||
    call.arguments.length !== 1
  )
    return false
  let expression: ts.Expression = call
  while (ts.isAsExpression(expression.parent) || ts.isParenthesizedExpression(expression.parent)) {
    expression = expression.parent
  }
  const statement = expression.parent
  if (file === 'subpkg-detail/pages/detail/index.ts' && node.text === '../../detail-loaders') {
    return ts.isPropertyAccessExpression(statement) && statement.name.text === 'skills'
  }
  if (file !== 'subpkg-world-map/pages/index/index.ts' || node.text !== '../../generated/places')
    return false
  if (!ts.isReturnStatement(statement) || !ts.isBlock(statement.parent)) return false
  const fn = statement.parent.parent
  return ts.isFunctionDeclaration(fn) && fn.name?.text === 'getPlaces'
}

function pageDependencies(file: string, source: string): string[] {
  const forbidden = /(?:^|\/)generated(?:\/|$)|^(?:\.\.\/)*tools(?:\/|$)/
  if (!/\.(?:ts|js|wxs)$/.test(file)) {
    return /['"](?:\.\.[\\/].*generated|[^'"]*tools)[\\/]/.test(source) ? [file] : []
  }
  const violations: string[] = []
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const visit = (node: ts.Node): void => {
    // 同時覆蓋間接傳給 require 的路徑與模板前綴，避免把註釋當成引用。
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node)) {
      const specifier = node.text.replace(/\\/g, '/')
      const target = specifier.startsWith('.')
        ? path.posix.join(path.posix.dirname(file), specifier)
        : specifier.replace(/^\//, '')
      if (
        (forbidden.test(target) ||
          (specifier.startsWith('.') && /(?:^|\/)tools\//.test(specifier)) ||
          generatedModules.has(target.replace(/\.js$/, ''))) &&
        !(ts.isStringLiteralLike(node) && isExistingBridge(file, node))
      ) {
        violations.push(file + ' → ' + node.text)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return violations
}

const GENERATED_RUNTIME_OUTPUT_PATTERNS = [
  /^generated\//,
  /^data\//,
  /^subpkg-detail\/(?:details-\d+|detail-index|detail-loaders)\.js$/,
]

const NON_RUNTIME_SOURCE_PATTERNS = [
  /^typings\//,
  /^pages\/test\//,
  /(?:^|\/)__tests__(?:\/|$)/,
  /(?:^|\/)[^/]+\.(?:test|spec)\.[^.]+$/,
  /^project\.private\.config\.json$/,
]

const relativeRuntimePath = (file: string): string =>
  (path.isAbsolute(file) ? path.relative(MINIPROGRAM, file) : file).replace(/\\/g, '/')

const isAuthorityBoundaryRuntimeSource = (file: string): boolean => {
  const relative = relativeRuntimePath(file)

  if (!RUNTIME_SOURCE_EXTENSIONS.has(path.extname(relative))) return false
  if (relative.endsWith('.d.ts')) return false
  if (GENERATED_RUNTIME_OUTPUT_PATTERNS.some((pattern) => pattern.test(relative))) return false
  if (NON_RUNTIME_SOURCE_PATTERNS.some((pattern) => pattern.test(relative))) return false
  return true
}

const readAuthorityBoundarySources = (): RuntimeSourceText[] =>
  readRuntimeFiles(MINIPROGRAM)
    .filter(isAuthorityBoundaryRuntimeSource)
    .map((file) => ({
      file: relativeRuntimePath(file),
      source: readFileContent(file),
    }))

const moduleSpecifiers = (source: string): string[] => {
  const patterns = [
    /\b(?:import|export)\s+(?:[^'"\r\n]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]/g,
  ]

  return patterns.flatMap((pattern) => [...source.matchAll(pattern)].map((match) => match[1]))
}

const isNodeBuiltin = (specifier: string): boolean => {
  if (specifier.startsWith('node:')) return true
  return NODE_BUILTINS.has(specifier) || NODE_BUILTINS.has(specifier.split('/')[0])
}

const analyzeRuntimeSource = (source: string): string[] => {
  const reasons = new Set<string>()

  if (/https?:\/\//.test(source)) reasons.add('remote URL')
  if (/\bwx\s*\.\s*request\b/.test(source)) reasons.add('wx.request')
  if (/\bwx\s*\.\s*cloud\b/.test(source)) reasons.add('wx.cloud')

  for (const specifier of moduleSpecifiers(source)) {
    if (isNodeBuiltin(specifier)) reasons.add(`Node built-in ${specifier}`)
  }

  return [...reasons]
}

describe('Runtime source dependency scanner', () => {
  it.each([
    ["import data from 'node:fs'", 'Node built-in node:fs'],
    ["const data = require('path')", 'Node built-in path'],
    ["import('fs/promises')", 'Node built-in fs/promises'],
    ["const endpoint = 'https://example.com/data.json'", 'remote URL'],
    ['wx.request({})', 'wx.request'],
    ['wx.cloud.init()', 'wx.cloud'],
  ])('reports %s as %s', (source, expectedReason) => {
    expect(analyzeRuntimeSource(source)).toContain(expectedReason)
  })

  it('accepts local mini program imports and wx navigation', () => {
    const source = [
      "import { queryCatalog } from '../../domain/catalog-query'",
      "wx.navigateTo({ url: '/subpkg-detail/pages/detail/index?id=1' })",
    ].join('\n')

    expect(analyzeRuntimeSource(source)).toEqual([])
  })
})

// ── Tests ──

describe('Runtime source directories must not reference canonical or archived data', () => {
  it('covers every declared runtime source directory', () => {
    expect(findAuthorityBoundaryViolations(readAuthorityBoundarySources())).toEqual([])
  })
})

describe('Page files must not bypass runtime modules', () => {
  it('包含 app.json 的主包與每個分包頁面', () => {
    const app = JSON.parse(readFileContent(path.join(MINIPROGRAM, 'app.json')))
    const files = new Set(readPageFiles().map(relativeRuntimePath))
    for (const { root, pages } of [
      { root: '', pages: app.pages },
      ...(app.subpackages ?? app.subPackages ?? []),
    ]) {
      for (const page of pages) {
        const entry = path.posix.join(root, page)
        expect(files.has(entry + '.ts') || files.has(entry + '.js'), entry).toBe(true)
      }
    }
  })
  it('海圖僅放行既有延遲讀取，其他分包及其他生成物照常攔截', () => {
    const fleet = 'subpkg-fleet/pages/index/index.ts'
    const map = 'subpkg-world-map/pages/index/index.ts'
    const lazy = "function getPlaces() {return require('../../generated/places')}"
    expect(pageDependencies(map, lazy)).toEqual([])
    for (const [file, source] of [
      [fleet, lazy],
      [map, "import '../../generated/places'"],
      [map, "require('../../generated/places')"],
      [map, lazy.replace('places', 'trade-icons')],
      [fleet, "import '../../../../tools/workflow/task-branch'"],
      [fleet, "import('../../../generated/catalog.js')"],
      [fleet, "export { x } from '../../../generated/catalog'"],
      [fleet, "const p = '../../../generated/catalog'; require(p)"],
      [fleet, "type Item = import('../../../../tools/import/types').CanonicalSkill"],
      [fleet, "require('../../../generated/'+name)"],
    ]) {
      expect(pageDependencies(file, source), source).not.toEqual([])
    }
    expect(
      pageDependencies(
        fleet,
        "// import '../../../generated/catalog.js'\nimport '../../runtime/service'",
      ),
    ).toEqual([])
  })
  it.each([
    ['subpkg-trade/pages/index/index.ts', "require('../../trade-goods.js')"],
    ['subpkg-trade/pages/detail/index.ts', "import '../../trade-details-4'"],
    ['subpkg-detail/pages/detail/index.ts', "require('../../detail-loaders')"],
    ['subpkg-detail/pages/detail/index.ts', "require('../../detail-loaders').officers"],
    ['subpkg-maintenance/pages/work-orders/index.ts', "require('../../maintenance-officers')"],
  ])('檔案不在 generated 目錄仍受產物清單約束 %s %s', (file, source) => {
    expect(pageDependencies(file, source)).not.toEqual([])
  })
  it('保留詳情頁既有技能橋接及合法工具頁路由', () => {
    const file = 'subpkg-detail/pages/detail/index.ts'
    expect(
      pageDependencies(
        file,
        "const skillsData = (require('../../detail-loaders') as DetailSkillsBridge).skills",
      ),
    ).toEqual([])
    expect(pageDependencies(file, "wx.navigateTo({url:'/pages/tools/index'})")).toEqual([])
  })
  it('all page runtime sources stay behind the runtime data boundary', () => {
    const violations = readPageFiles().flatMap((file) =>
      pageDependencies(relativeRuntimePath(file), readFileContent(file)),
    )

    expect(violations).toEqual([])
  })
})

describe('Runtime files must remain offline and mini program compatible', () => {
  it('contains no network APIs, non-asset URLs, or Node built-ins', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../../data/assets/cloudbase-manifest.json'), 'utf8'),
    ) as { cdnOrigin: string; cloudPathPrefix: string }

    expect(
      findRuntimeNetworkReferences(MINIPROGRAM, {
        generatedCdnOrigin: manifest.cdnOrigin,
        generatedAssetPathPrefix: `/${manifest.cloudPathPrefix}/`,
        allowStaticAnnouncements: true,
        allowedCloudFunctionFiles: [
          'runtime/shared-cloud-client.ts',
          'runtime/fleet-config-service.ts',
          'runtime/officer-editor-service.ts',
          'runtime/officer-maintenance-service.ts',
          'runtime/main-data-store.ts',
          'runtime/coupon-redemption-service.ts',
          'runtime/officer-error-report-service.ts',
          'runtime/message-board-service.ts',
          'runtime/major-event-reminder-service.ts',
        ],
        allowedCloudUploadFiles: [
          'runtime/officer-error-report-service.ts',
          'runtime/shared-cloud-client.ts',
        ],
        allowedCloudInitFiles: ['app.ts', 'runtime/shared-cloud-client.ts'],
        allowedSharedCloudConstructorFile: 'runtime/shared-cloud-client.ts',
      }),
    ).toEqual([])
  }, 15_000)
})

describe('domain/ modules must be pure TypeScript', () => {
  const domainDir = path.join(MINIPROGRAM, 'domain')
  if (!fs.existsSync(domainDir)) return

  const domainFiles = readTsFiles(domainDir)

  const wxPatterns = [
    { pattern: /\bwx\./, desc: 'wx global' },
    { pattern: /\bPage\s*\(/, desc: 'Page() call' },
    { pattern: /\bComponent\s*\(/, desc: 'Component() call' },
    { pattern: /\bsetData\b/, desc: 'setData' },
    { pattern: /require\s*\(/, desc: 'require() call' },
  ]

  for (const file of domainFiles) {
    const rel = path.relative(MINIPROGRAM, file)
    const content = readFileContent(file)

    for (const { pattern, desc } of wxPatterns) {
      it(`${rel} does not use ${desc}`, () => {
        expect(content).not.toMatch(pattern)
      })
    }
  }
})

describe('Presenters must not call Page or Component', () => {
  const presentersDir = path.join(MINIPROGRAM, 'presenters')
  if (!fs.existsSync(presentersDir)) return

  const files = readTsFiles(presentersDir)
  for (const file of files) {
    const rel = path.relative(MINIPROGRAM, file)
    const content = readFileContent(file)

    it(`${rel} does not call Page()`, () => {
      expect(content).not.toMatch(/\bPage\s*\(/)
    })

    it(`${rel} does not call Component()`, () => {
      expect(content).not.toMatch(/\bComponent\s*\(/)
    })

    it(`${rel} does not use wx.`, () => {
      expect(content).not.toMatch(/\bwx\./)
    })
  }
})
