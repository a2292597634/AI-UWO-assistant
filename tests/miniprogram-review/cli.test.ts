import { execFileSync, spawnSync } from 'node:child_process'
import {
  symlinkSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  createProjectDependencies,
  getQualityGateCommand,
  executeQualityGate,
  runCli,
  type CliDependencies,
} from '../../tools/miniprogram-review/cli'
import type { ReviewReport } from '../../tools/miniprogram-review/report'
import { evidence } from './evidence-fixture'
import { writeReviewReport } from '../../tools/miniprogram-review/report'
import { runScenario as runRealScenario } from '../../tools/miniprogram-review/runner'
import { parseScenario } from '../../tools/miniprogram-review/scenario'
import type { ReviewAdapter } from '../../tools/miniprogram-review/adapter'

vi.mock('node:child_process', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:child_process')>()
  return { ...original, execFileSync: vi.fn(original.execFileSync) }
})

const temporaryDirectories: string[] = []

afterEach(() => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop()
    if (directory) rmSync(directory, { recursive: true, force: true })
  }
})

const createRunDirectory = (): string => {
  const directory = mkdtempSync(join(tmpdir(), 'uwo-review-cli-'))
  temporaryDirectories.push(directory)
  return directory
}

const dependencies = (overrides: Partial<CliDependencies> = {}): CliDependencies => ({
  cwd: 'E:/project',
  env: {},
  log: vi.fn(),
  resolveConfig: () => ({
    projectPath: 'E:/project',
    cliPath: 'D:/wechat/cli.bat',
    automationPort: 9420,
  }),
  diagnose: () => [{ code: 'READY', level: 'info', message: '配置完整' }],
  checkCliCapability: async () => ({ ok: true, message: 'CLI 调用与登录状态正常' }),
  restartDevTools: async () => undefined,
  connect: async () => ({ disconnect: async () => undefined }) as never,
  loadScenario: () => ({
    name: '目录搜寻',
    entry: '/pages/catalog/index',
    state: 'normal',
    devices: ['iphone-standard'],
    steps: [{ action: 'screenshot', name: 'catalog' }],
  }),
  runScenario: async () => ({
    scenario: '目录搜寻',
    pagePath: '/pages/catalog/index',
    state: 'normal',
    status: 'passed',
    steps: [],
    screenshots: ['C:/review/current-simulator/catalog.png'],
  }),
  readGitChangedFiles: () => [],
  runQualityGate: async () => true,
  writeReport: () => ({
    htmlPath: 'C:/review/report.html',
    jsonPath: 'C:/review/report.json',
    markdownPath: 'C:/review/report.md',
  }),
  createRunDirectory,
  readGitState: () => ({ commit: 'abc1234', dirty: false }),
  now: () => new Date('2026-09-15T12:00:00.000Z'),
  randomId: () => 'fixed',
  ...overrides,
})

describe('小程序验收 CLI', () => {
  it('從乾淨 A 啟動 changed 時讀取 B 的差異並將驗收結果寫入 B', () => {
    const launcher = createRunDirectory()
    const project = createRunDirectory()
    for (const dir of [launcher, project]) {
      execFileSync('git', ['init', '-q'], { cwd: dir })
      execFileSync(
        'git',
        [
          '-c',
          'user.name=fixture',
          '-c',
          'user.email=fixture@localhost',
          'commit',
          '-q',
          '--allow-empty',
          '-m',
          'fixture',
        ],
        { cwd: dir },
      )
      mkdirSync(join(dir, 'tools/miniprogram-review/scenarios'), { recursive: true })
    }
    mkdirSync(join(project, 'miniprogram/pages/example'), { recursive: true })
    writeFileSync(join(project, 'miniprogram/pages/example/index.wxss'), '')
    const run = spawnSync(
      process.execPath,
      [
        resolve('node_modules/tsx/dist/cli.mjs'),
        resolve('tools/miniprogram-review/cli.ts'),
        'changed',
        '--mode',
        'iterate',
        '--project',
        project,
      ],
      { cwd: launcher, encoding: 'utf8' },
    )
    expect(run.status).toBe(1)
    const out = join(project, 'artifacts/miniprogram-review')
    const report = JSON.parse(readFileSync(join(out, readdirSync(out)[0]!, 'report.json'), 'utf8'))
    expect(report.coverage.unmatchedPageFiles).toEqual(['miniprogram/pages/example/index.wxss'])
    expect(report.git.dirty).toBe(true)
    expect(report.git.commit).toBe(
      execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
        cwd: project,
        encoding: 'utf8',
      }).trim(),
    )
  })

  it('從專案聯結入口執行時仍會處理 CLI 參數', () => {
    const alias = join(createRunDirectory(), 'project')
    symlinkSync(resolve('.'), alias, process.platform === 'win32' ? 'junction' : 'dir')
    const run = spawnSync(
      process.execPath,
      [
        join(alias, 'node_modules/tsx/dist/cli.mjs'),
        join(alias, 'tools/miniprogram-review/cli.ts'),
        'invalid-command',
      ],
      { cwd: alias, encoding: 'utf8' },
    )
    expect(run.status).toBe(2)
    expect(run.stdout).toContain('未知命令')
  })

  it('非 Git 模擬副本讀取場景失敗時保留原錯誤與 blocked 報告', async () => {
    const dir = createRunDirectory()
    const folder = join(dir, 'tools/miniprogram-review/scenarios')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'broken.json'), '{')
    const result = await runCli(['review', '--page', '/pages/catalog/index', '--project', dir])
    expect(result).toBe(1)
    const out = join(dir, 'artifacts/miniprogram-review')
    const report = JSON.parse(readFileSync(join(out, readdirSync(out)[0]!, 'report.json'), 'utf8'))
    expect(report.git.dirty).toBeNull()
    expect(report.status).toBe('blocked')
    expect(report.results[0].error).toContain('場景預讀失敗')
  })

  it('無 Git 身分的 changed final 產生帶原因及門禁層級的阻塞報告', async () => {
    const target = createRunDirectory()
    expect(await runCli(['changed', '--mode', 'final', '--project', target])).toBe(1)
    const out = join(target, 'artifacts/miniprogram-review')
    const report = JSON.parse(readFileSync(join(out, readdirSync(out)[0]!, 'report.json'), 'utf8'))
    expect(report.status).toBe('blocked')
    expect(report.checks.repository).toMatchObject({ required: true, status: 'not-run' })
    expect(report.results[0].error).toContain('Git 倉庫根目錄')
  })

  it('門禁、場景、歷史報告綁定指定工程；非倉庫的模擬副本沒有 Git 身分', async () => {
    const target = createRunDirectory()
    const folder = join(target, 'tools/miniprogram-review/scenarios')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'only-in-target.json'), '{}')
    const deps = createProjectDependencies(target)
    const dir = deps.createRunDirectory('target-run')
    mkdirSync(dir, { recursive: true })
    expect(deps.listScenarioPaths!()).toEqual([join(folder, 'only-in-target.json')])
    expect(deps.listPreviousReportDirs!()).toEqual([dir])
    expect(deps.readGitState()).toEqual({ commit: '未綁定 Git', dirty: null })
    expect(() => deps.readGitChangedFiles()).toThrow('Git 倉庫根目錄')
    vi.mocked(execFileSync).mockImplementationOnce(() => Buffer.from(''))
    expect(await deps.runQualityGate()).toBe(true)
    expect(vi.mocked(execFileSync).mock.lastCall?.[2]).toMatchObject({ cwd: target })
  })

  it.each([0, 1])('預設門禁的真子程序 exit %s，final 同 run 三格式保留正確結果', async (status) => {
    const outputDir = createRunDirectory()
    const writer = vi.fn(writeReviewReport)
    const code = await runCli(
      ['changed', '--mode', 'final'],
      dependencies({
        listScenarioPaths: () => ['catalog.json'],
        readGitChangedFiles: () => ['miniprogram/pages/catalog/index.wxss'],
        createRunDirectory: () => outputDir,
        writeReport: writer,
        runQualityGate: async () =>
          executeQualityGate(outputDir, {
            command: process.execPath,
            args: ['-e', 'process.exit(' + status + ')'],
          }),
      }),
    )
    const expected = status === 0 ? 'passed' : 'failed'
    const report = JSON.parse(readFileSync(join(outputDir, 'report.json'), 'utf8'))
    expect(code).toBe(status === 0 ? 0 : 1)
    expect(report.checks.page.status).toBe('passed')
    expect(report.checks.repository).toMatchObject({
      status: expected,
      required: true,
      command: 'npm run verify',
    })
    expect(report.status).toBe(expected)
    expect(writer).toHaveBeenCalledTimes(1)
    expect(writer.mock.calls[0][0]).toBe(outputDir)
    for (const filename of ['report.html', 'report.md']) {
      const content = readFileSync(join(outputDir, filename), 'utf8')
      expect(content).toContain('倉庫門禁')
      expect(content).toContain('npm run verify')
      expect(content).toMatch(status === 0 ? /通[過过]/ : /失[敗败]/)
      expect(content).not.toContain('阻塞')
    }
  })
  it.each(['missing', 'timeout'] as const)(
    '預設門禁真子程序 %s 保留原始異常與 blocked',
    async (failure) => {
      const outputDir = createRunDirectory()
      const gateCommand =
        failure === 'missing'
          ? { command: join(outputDir, 'missing-command.exe'), args: [] }
          : {
              command: process.execPath,
              args: [
                '-e',
                failure === 'timeout'
                  ? 'setInterval(() => {}, 1000)'
                  : 'process.kill(process.pid, "SIGTERM")',
              ],
            }
      let original: unknown
      const gate = async () => {
        try {
          return executeQualityGate(
            outputDir,
            gateCommand,
            failure === 'timeout' ? 1000 : undefined,
          )
        } catch (error) {
          original = error
          throw error
        }
      }
      await expect(gate()).rejects.toBeDefined()
      expect(original).toBeInstanceOf(Error)
      const writer = vi.fn(writeReviewReport)
      expect(
        await runCli(
          ['changed', '--mode', 'final'],
          dependencies({
            listScenarioPaths: () => ['catalog.json'],
            readGitChangedFiles: () => ['miniprogram/pages/catalog/index.wxss'],
            createRunDirectory: () => outputDir,
            writeReport: writer,
            runQualityGate: gate,
          }),
        ),
      ).toBe(1)
      const report = JSON.parse(readFileSync(join(outputDir, 'report.json'), 'utf8'))
      expect(report.checks.repository.status).toBe('blocked')
      expect(report.status).toBe('blocked')
      expect(report.checks.repository.evidence).toBe((original as Error).message)
      expect(writer).toHaveBeenCalledTimes(1)
      for (const filename of ['report.html', 'report.md']) {
        const content = readFileSync(join(outputDir, filename), 'utf8')
        expect(content).toContain('倉庫門禁')
        expect(content).toContain('阻塞')
      }
    },
  )
  it('預設門禁保留子程序回報的 signal 異常，不能當普通非零退出', async () => {
    const outputDir = createRunDirectory()
    const signalError = Object.assign(new Error('門禁子程序收到 SIGTERM'), {
      status: null,
      signal: 'SIGTERM',
    })
    vi.mocked(execFileSync).mockImplementationOnce(() => {
      throw signalError
    })
    expect(() => executeQualityGate(outputDir)).toThrow(signalError)
    vi.mocked(execFileSync).mockImplementationOnce(() => {
      throw signalError
    })
    const writer = vi.fn(writeReviewReport)
    expect(
      await runCli(
        ['changed', '--mode', 'final'],
        dependencies({
          listScenarioPaths: () => ['catalog.json'],
          readGitChangedFiles: () => ['miniprogram/pages/catalog/index.wxss'],
          createRunDirectory: () => outputDir,
          writeReport: writer,
          runQualityGate: async () => executeQualityGate(outputDir),
        }),
      ),
    ).toBe(1)
    const report = JSON.parse(readFileSync(join(outputDir, 'report.json'), 'utf8'))
    expect(report.checks.repository).toMatchObject({
      status: 'blocked',
      evidence: signalError.message,
    })
    expect(report.status).toBe('blocked')
    expect(writer).toHaveBeenCalledTimes(1)
    for (const filename of ['report.html', 'report.md']) {
      const content = readFileSync(join(outputDir, filename), 'utf8')
      expect(content).toContain('阻塞')
      expect(content).toContain(signalError.message)
    }
  })
  it('final 未匹配頁面的阻塞報告保留 final 範圍與必需未跑門禁', async () => {
    const writeReport = vi.fn(dependencies().writeReport)
    const deps = dependencies({
      writeReport,
      readGitChangedFiles: () => ['miniprogram/pages/missing/index.wxml'],
      listScenarioPaths: () => ['catalog.json'],
    })
    expect(await runCli(['changed', '--mode', 'final'], deps)).toBe(1)
    expect(writeReport.mock.calls[0][1].checks).toMatchObject({
      mode: 'final',
      repository: { required: true, status: 'not-run' },
    })
  })
  it.each([2, 3])('來源擷取第 %s 次失敗仍清理並留下本 run 阻塞報告', async (failAt) => {
    const disconnect = vi.fn(async () => undefined),
      restoreFixture = vi.fn(async () => undefined)
    const writeReport = vi.fn(dependencies().writeReport)
    let reads = 0
    const deps = dependencies({
      writeReport,
      connect: async () => ({ disconnect, restoreFixture }) as never,
      captureSource: () => {
        if (++reads === failAt) throw new Error('來源檔案讀取失敗')
        return evidence().source
      },
    })
    expect(await runCli(['run', '--scenario', 'catalog'], deps)).toBe(1)
    expect(disconnect).toHaveBeenCalledTimes(1)
    expect(restoreFixture).toHaveBeenCalledTimes(1)
    expect(writeReport).toHaveBeenCalledTimes(1)
    expect(writeReport.mock.calls[0][1].status).toBe('blocked')
    expect(writeReport.mock.calls[0][1].results[0].error).toContain('來源檔案讀取失敗')
  })
  it('同批 SDK 下一場景沿用本次成功啟動紀錄，來源變動拒絕通過', async () => {
    const connections: unknown[] = []
    const writeReport = vi.fn(dependencies().writeReport)
    let sourceReads = 0
    const deps = dependencies({
      listScenarioPaths: () => ['a.json', 'b.json'],
      writeReport,
      loadScenario: () => ({
        name: '技能',
        entry: '/pages/adventure-fleet/index',
        state: 'normal',
        devices: ['iphone-standard'],
        steps: [
          {
            action: 'waitUntil',
            condition: { kind: 'exists', selector: '.skill-sheet', exists: false },
          },
        ],
      }),
      captureSource: () => ({
        ...evidence().source,
        candidateSha256: ++sourceReads < 7 ? 'fixed' : 'changed',
      }),
      connect: async (config) => {
        if (!config.wsEndpoint)
          config.launchRecord = {
            projectRoot: config.projectPath,
            executionRoot: config.projectPath,
            endpoint: 'ws://127.0.0.1:9420',
          }
        connections.push(config.launchRecord)
        return {
          disconnect: async () => undefined,
          getReviewLaunchRecord: () => config.launchRecord,
        } as never
      },
    })
    expect(await runCli(['review', '--page', '/pages/adventure-fleet/index'], deps)).toBe(1)
    expect(connections).toHaveLength(2)
    expect(connections.every(Boolean)).toBe(true)
    expect(writeReport.mock.calls[0][1].results[1].error).toContain('來源')
  })
  it.each([false, 'throw'])('final 倉庫門禁 %s 必須写入同 run 最終報告', async (outcome) => {
    const writeReport = vi.fn(dependencies().writeReport)
    const deps = dependencies({
      readGitChangedFiles: () => ['miniprogram/pages/catalog/index.wxml'],
      listScenarioPaths: () => ['catalog.json'],
      writeReport,
      runQualityGate: async () => {
        if (outcome === 'throw') throw new Error('gate unavailable')
        return false
      },
    })
    expect(await runCli(['changed', '--mode', 'final'], deps)).toBe(1)
    const report = writeReport.mock.calls[writeReport.mock.calls.length - 1]?.[1]
    expect(report?.checks.page.status).toBe('passed')
    expect(report?.checks.repository.status).toBe(outcome === 'throw' ? 'blocked' : 'failed')
    expect(report?.status).toBe(outcome === 'throw' ? 'blocked' : 'failed')
  })
  it('iterate 未執行的倉庫門禁不冒充通過', async () => {
    const writeReport = vi.fn(dependencies().writeReport)
    const deps = dependencies({
      readGitChangedFiles: () => ['miniprogram/pages/catalog/index.wxml'],
      listScenarioPaths: () => ['catalog.json'],
      writeReport,
    })
    expect(await runCli(['changed', '--mode', 'iterate'], deps)).toBe(0)
    expect(
      writeReport.mock.calls[writeReport.mock.calls.length - 1]?.[1].checks.repository.status,
    ).toBe('not-run')
  })
  it.each([
    'pending',
    'protocol',
    'condition',
    'condition-text',
    'observation-text',
    'post-timeout-connection',
  ] as const)('正式 runner 的 waitUntil %s 保留恢復上限與原始分類', async (failure) => {
    vi.useFakeTimers()
    try {
      let connections = 0
      const connectionFailure =
        failure === 'pending' || failure === 'protocol' || failure === 'post-timeout-connection'
      const restartDevTools = vi.fn(async () => undefined)
      const writeReport = vi.fn(dependencies().writeReport)
      const deps = dependencies({
        loadScenario: () =>
          parseScenario({
            name: '等待恢復',
            entry: '/pages/catalog/index',
            state: 'normal',
            devices: ['iphone-standard'],
            steps: [
              {
                action: 'waitUntil',
                timeoutMs: 250,
                condition:
                  failure === 'condition-text' || failure === 'observation-text'
                    ? {
                        kind: 'text',
                        selector: '.error-message',
                        equals: failure === 'condition-text' ? 'Connection is closed' : '完成',
                      }
                    : { kind: 'exists', selector: '.loading', exists: false },
              },
            ],
          }),
        runScenario: runRealScenario,
        restartDevTools,
        writeReport,
        connect: async (): Promise<ReviewAdapter> => {
          connections++
          return {
            reLaunch: async () => undefined,
            navigate: async () => undefined,
            switchTab: async () => undefined,
            tap: async () => undefined,
            input: async () => undefined,
            clearInput: async () => undefined,
            scrollPage: async () => undefined,
            scrollElement: async () => undefined,
            waitFor: async () => undefined,
            isVisible: async () => true,
            readText: async () => (failure === 'observation-text' ? 'Connection is closed' : ''),
            queryElement: async () => {
              if (failure === 'pending') return new Promise<boolean>(() => undefined)
              if (failure === 'protocol') throw new Error('automator response timeout 原始協議錯誤')
              if (failure === 'condition-text') return false
              return true
            },
            currentPagePath: async () => {
              if (failure === 'post-timeout-connection')
                throw new Error('automator response timeout（最終頁面）')
              return '/pages/catalog/index'
            },
            screenshot: async () => undefined,
            disconnect: async () => undefined,
          }
        },
      })
      const pending = runCli(['run', '--scenario', 'wait'], deps)
      await vi.runAllTimersAsync()
      expect(await pending).toBe(1)
      expect(connections).toBe(connectionFailure ? 3 : 1)
      expect(restartDevTools).toHaveBeenCalledTimes(connectionFailure ? 2 : 0)
      const result = writeReport.mock.calls[writeReport.mock.calls.length - 1]?.[1].results[0]
      expect(result?.status).toBe(connectionFailure ? 'blocked' : 'failed')
      expect(result?.error).toContain(
        connectionFailure ? 'automator response timeout' : '條件等待超時',
      )
      if (failure === 'condition-text' || failure === 'observation-text') {
        expect(result?.error).toContain('Connection is closed')
      }
    } finally {
      vi.useRealTimers()
    }
  })

  it('巢狀 waitUntil 選擇器讓整批沿用真元件 SDK', async () => {
    const connections: Array<Record<string, unknown>> = []
    const deps = dependencies({
      listScenarioPaths: () => ['wait.json', 'scroll.json'],
      loadScenario: (path) =>
        ({
          name: path,
          entry: '/pages/adventure-fleet/index',
          state: 'normal',
          devices: [],
          steps:
            path === 'wait.json'
              ? [
                  {
                    action: 'waitUntil',
                    condition: {
                      kind: 'exists',
                      selector: '.skill-picker-sheet--sheet',
                      exists: false,
                    },
                  },
                ]
              : [],
        }) as ReturnType<CliDependencies['loadScenario']>,
      connect: async (config) => {
        connections.push({ ...config })
        return { disconnect: async () => undefined } as never
      },
    })
    expect(await runCli(['review', '--page', '/pages/adventure-fleet/index'], deps)).toBe(0)
    expect(connections).toHaveLength(2)
    expect(connections.every((config) => config.requiresComponentScope === true)).toBe(true)
    expect(connections[1]?.wsEndpoint).toBe('ws://127.0.0.1:9420')
  })

  it.each([
    { blocker: 'route', mode: 'final', required: true },
    { blocker: 'route', mode: 'iterate', required: false },
    { blocker: 'recovery', mode: 'final', required: true },
    { blocker: 'recovery', mode: 'iterate', required: false },
  ])(
    '$mode 前置 $blocker 阻塞保留倉庫門禁必需標記與原始錯誤',
    async ({ blocker, mode, required }) => {
      const outputDir = createRunDirectory()
      const connect = vi.fn()
      const runQualityGate = vi.fn(async () => true)
      const restartDevTools = vi.fn(async () => undefined)
      const originalError = '前置阻塞原始錯誤 <fixture>'
      const code = await runCli(
        ['changed', '--mode', mode],
        dependencies({
          listScenarioPaths: () => ['catalog.json'],
          readGitChangedFiles: () =>
            blocker === 'route'
              ? ['miniprogram/app.json']
              : ['miniprogram/pages/catalog/index.wxss'],
          readRegisteredPagePaths: () => {
            throw new Error(originalError)
          },
          checkCliCapability: async () => ({ ok: false, message: originalError }),
          createRunDirectory: () => outputDir,
          writeReport: writeReviewReport,
          connect,
          runQualityGate,
          restartDevTools,
        }),
      )

      expect(code).toBe(1)
      const report = JSON.parse(readFileSync(join(outputDir, 'report.json'), 'utf8'))
      expect(report.status).toBe('blocked')
      expect(report.results[0].error).toContain(originalError)
      expect(report.checks.repository).toMatchObject({
        status: 'not-run',
        command: 'npm run verify',
        required,
      })
      expect(connect).not.toHaveBeenCalled()
      expect(runQualityGate).not.toHaveBeenCalled()
      expect(restartDevTools).toHaveBeenCalledTimes(blocker === 'recovery' ? 2 : 0)
    },
  )

  it.each(['.config-bar__share--prominent', '.fleet-share-preview__image'])(
    '只有分享場景也整批使用真元件 SDK：%s',
    async (selector) => {
      const connections: Array<Record<string, unknown>> = []
      const deps = dependencies({
        listScenarioPaths: () => ['share.json', 'scroll.json'],
        loadScenario: (path) => ({
          name: path,
          entry: '/pages/adventure-fleet/index',
          state: 'normal',
          devices: [],
          steps: path.includes('share') ? [{ action: 'tap', selector }] : [],
        }),
        connect: async (config) => {
          connections.push({ ...config })
          return { disconnect: async () => undefined } as never
        },
      })
      expect(await runCli(['review', '--page', '/pages/adventure-fleet/index'], deps)).toBe(0)
      expect(connections.every((config) => config.requiresComponentScope === true)).toBe(true)
    },
  )

  it.each(['false', 'throw'] as const)(
    'final 門禁 %s 同一 run 三格式都記錄失敗',
    async (failure) => {
      const outputDir = createRunDirectory()
      const writeReport = vi.fn(writeReviewReport)
      const code = await runCli(
        ['changed', '--mode', 'final'],
        dependencies({
          listScenarioPaths: () => ['catalog.json'],
          readGitChangedFiles: () => ['miniprogram/pages/catalog/index.wxss'],
          createRunDirectory: () => outputDir,
          writeReport,
          runQualityGate: async () => {
            if (failure === 'throw') throw new Error('門禁原始錯誤 <verify>')
            return false
          },
        }),
      )
      expect(code).toBe(1)
      const report = JSON.parse(readFileSync(join(outputDir, 'report.json'), 'utf8'))
      expect(report.status).toBe(failure === 'throw' ? 'blocked' : 'failed')
      expect(report.checks.repository).toMatchObject({
        status: failure === 'throw' ? 'blocked' : 'failed',
        command: 'npm run verify',
      })
      expect(report.checks.page.status).toBe('passed')
      expect(
        report.checks.external.every((check: { status: string }) => check.status === 'not-run'),
      ).toBe(true)
      for (const filename of ['report.html', 'report.md']) {
        const content = readFileSync(join(outputDir, filename), 'utf8')
        expect(content).toContain('倉庫門禁')
        expect(content).toContain('npm run verify')
        expect(content).toMatch(failure === 'throw' ? /阻塞/ : /失[敗败]/)
        if (failure === 'throw') expect(content).toContain('門禁原始錯誤')
      }
      expect(new Set(writeReport.mock.calls.map(([directory]) => directory)).size).toBe(1)
    },
  )

  it('iterate 明示倉庫門禁未執行，不能藉頁面結果宣稱已跑門禁', async () => {
    const outputDir = createRunDirectory()
    const runQualityGate = vi.fn(async () => true)
    expect(
      await runCli(
        ['changed', '--mode', 'iterate'],
        dependencies({
          listScenarioPaths: () => ['catalog.json'],
          readGitChangedFiles: () => ['miniprogram/pages/catalog/index.wxss'],
          createRunDirectory: () => outputDir,
          writeReport: writeReviewReport,
          runQualityGate,
        }),
      ),
    ).toBe(0)
    const report = JSON.parse(readFileSync(join(outputDir, 'report.json'), 'utf8'))
    expect(report.checks.repository.status).toBe('not-run')
    expect(runQualityGate).not.toHaveBeenCalled()
    expect(readFileSync(join(outputDir, 'report.html'), 'utf8')).toContain('未執行')
    expect(readFileSync(join(outputDir, 'report.md'), 'utf8')).toContain('未執行')
  })

  it('場景預讀失敗保留 blocked 三格式報告與原始錯誤', async () => {
    const outputDir = createRunDirectory()
    const connect = vi.fn()
    expect(
      await runCli(
        ['review', '--page', '/pages/adventure-fleet/index'],
        dependencies({
          listScenarioPaths: () => ['bad.json'],
          loadScenario: () => {
            throw new Error('不支援的 action：waitUntil')
          },
          createRunDirectory: () => outputDir,
          writeReport: writeReviewReport,
          connect,
        }),
      ),
    ).toBe(1)
    const report = JSON.parse(readFileSync(join(outputDir, 'report.json'), 'utf8'))
    expect(report.status).toBe('blocked')
    expect(report.results[0].error).toContain('waitUntil')
    expect(connect).not.toHaveBeenCalled()
    for (const filename of ['report.html', 'report.md'])
      expect(readFileSync(join(outputDir, filename), 'utf8')).toContain('waitUntil')
  })
  it('混合技能場景整批沿用元件作用域通道，不切換 nativeCLI 與 SDK 窗口', async () => {
    const connections: Array<Record<string, unknown>> = []
    const deps = dependencies({
      listScenarioPaths: () => ['share.json', 'picker.json'],
      loadScenario: (path) => ({
        name: path,
        entry: '/pages/adventure-fleet/index',
        state: 'normal',
        devices: ['iphone-standard'],
        steps: path.includes('picker')
          ? [{ action: 'waitFor', selector: '.skill-picker-sheet--sheet' }]
          : [{ action: 'screenshot', name: 'share' }],
      }),
      connect: async (config) => {
        connections.push({ ...config })
        return { disconnect: async () => undefined } as never
      },
    })
    expect(await runCli(['review', '--page', '/pages/adventure-fleet/index'], deps)).toBe(0)
    expect(connections).toHaveLength(2)
    expect(connections.every((config) => config.requiresComponentScope === true)).toBe(true)
    expect(connections[1]?.wsEndpoint).toBe('ws://127.0.0.1:9420')
  })

  it.each([false, true])('中途恢復後下一場景重用新端點，explicitWS=%s', async (explicitWS) => {
    const connections: Array<Record<string, unknown>> = []
    const restartDevTools = vi.fn(async (config) => {
      config.automationPort = 9447
      if (config.wsEndpoint) config.wsEndpoint = 'ws://127.0.0.1:9447'
    })
    let runs = 0
    const deps = dependencies({
      resolveConfig: () => ({
        projectPath: 'E:/project',
        cliPath: 'D:/微信web开发者工具/cli.bat',
        automationPort: 9420,
        ...(explicitWS ? { wsEndpoint: 'ws://127.0.0.1:9420' } : {}),
      }),
      restartDevTools,
      listScenarioPaths: () => ['picker.json', 'detail.json'],
      loadScenario: () => ({
        name: '技能元件',
        entry: '/pages/adventure-fleet/index',
        state: 'normal',
        devices: ['iphone-standard'],
        steps: [{ action: 'waitFor', selector: '.skill-sheet' }],
      }),
      connect: async (config) => {
        connections.push({ ...config })
        return { disconnect: async () => undefined } as never
      },
      runScenario: async (_adapter, scenario) => ({
        scenario: scenario.name,
        pagePath: scenario.entry,
        state: scenario.state,
        status: runs++ === 0 ? 'failed' : 'passed',
        steps: [],
        screenshots: ['C:/review/current-simulator/skill.png'],
        ...(runs === 1 ? { error: 'Connection closed' } : {}),
      }),
    })
    expect(await runCli(['review', '--page', '/pages/adventure-fleet/index'], deps)).toBe(0)
    expect(connections).toHaveLength(3)
    expect(connections[2]?.wsEndpoint).toBe('ws://127.0.0.1:9447')
    expect(restartDevTools).toHaveBeenCalledTimes(1)
  })

  it('正式 CLI 在 fixture 還原失敗時仍 disconnect，報告保留原始恢復錯誤', async () => {
    const events: string[] = []
    const failure = new Error('fixture 恢復失敗：原始原因')
    const writeReport = vi.fn(dependencies().writeReport)
    const deps = dependencies({
      writeReport,
      connect: async () =>
        ({
          restoreFixture: async () => {
            events.push('restore')
            throw failure
          },
          disconnect: async () => {
            events.push('disconnect')
          },
        }) as never,
    })
    expect(await runCli(['run', '--scenario', 'catalog'], deps)).toBe(1)
    expect(events).toEqual(['restore', 'disconnect'])
    const report = writeReport.mock.calls[0]?.[1]
    expect(report?.results[0]?.error).toContain(failure.message)
  })
  it.each(['場景', '參數'])('單跑兌換離線驗收以 SDK 傳遞長腳本，來源 %s', async (source) => {
    const connections: Array<Record<string, unknown>> = []
    const deps = dependencies({
      loadScenario: () => ({
        name: '免費重試',
        entry: '/subpkg-coupon/pages/redemption/index',
        state: 'normal',
        devices: ['iphone-standard'],
        fixture: source === '場景' ? 'coupon-retry' : undefined,
        steps: [{ action: 'tap', selector: '.coupon-redemption__submit' }],
      }),
      connect: async (config) => {
        connections.push({ ...config })
        return {
          installFixture: vi.fn(),
          restoreFixture: vi.fn(),
          disconnect: vi.fn(),
        } as never
      },
    })
    const extra = source === '參數' ? ['--fixture', 'coupon-retry'] : []
    expect(await runCli(['run', '--scenario', 'coupon-retry', ...extra], deps)).toBe(0)
    expect(connections[0]?.requiresComponentScope).toBe(true)
  })

  it.each([9420, 9447])('多個技能場景重用實際端口 %i，不反覆重啟', async (actualPort) => {
    const connections: Array<Record<string, unknown>> = []
    const restartDevTools = vi.fn()
    const deps = dependencies({
      restartDevTools,
      readRegisteredPagePaths: () => ['/pages/adventure-fleet/index'],
      listScenarioPaths: () => ['picker.json', 'detail.json'],
      loadScenario: () => ({
        name: '技能元件',
        entry: '/pages/adventure-fleet/index',
        state: 'normal',
        devices: ['iphone-standard'],
        steps: [{ action: 'waitFor', selector: '.skill-sheet' }],
      }),
      connect: async (config) => {
        connections.push({ ...config })
        if (connections.length === 1) config.automationPort = actualPort
        if (connections.length > 1 && !config.wsEndpoint) throw new Error('自动化端口已被占用')
        return { disconnect: async () => undefined } as never
      },
    })
    expect(await runCli(['review', '--page', '/pages/adventure-fleet/index'], deps)).toBe(0)
    expect(connections).toHaveLength(2)
    expect(connections[1]).toMatchObject({
      requiresComponentScope: true,
      wsEndpoint: `ws://127.0.0.1:${actualPort}`,
    })
    expect(restartDevTools).not.toHaveBeenCalled()
  })
  it('技能彈窗場景選用能查詢元件內部的正式適配器，恢復時保留能力需求', async () => {
    const connections: Array<Record<string, unknown>> = []
    const recoveries: Array<Record<string, unknown>> = []
    let attempts = 0
    const deps = dependencies({
      loadScenario: () => ({
        name: '技能彈窗',
        entry: '/pages/adventure-fleet/index',
        state: 'normal',
        devices: ['iphone-standard'],
        steps: [{ action: 'waitFor', selector: '.skill-picker-sheet--sheet' }],
      }),
      connect: async (config) => {
        connections.push({ ...config })
        if (attempts++ === 0) throw new Error('Connection closed')
        return { disconnect: async () => undefined } as never
      },
      restartDevTools: async (config) => {
        recoveries.push({ ...config })
      },
    })
    expect(await runCli(['run', '--scenario', 'adventure-skill-picker-detail'], deps)).toBe(0)
    expect(connections).toHaveLength(2)
    expect(connections.every((config) => config.requiresComponentScope === true)).toBe(true)
    expect(recoveries[0]).toMatchObject({ requiresComponentScope: true })
    expect(connections[1]).toMatchObject({ wsEndpoint: 'ws://127.0.0.1:9420' })
  })
  it('斷言失敗也先恢復 fixture 再 disconnect，且不重啟', async () => {
    const events: string[] = []
    const restartDevTools = vi.fn()
    const deps = dependencies({
      restartDevTools,
      connect: async () =>
        ({
          installFixture: async () => {
            events.push('install')
          },
          restoreFixture: async () => {
            events.push('restore')
          },
          disconnect: async () => {
            events.push('disconnect')
          },
        }) as never,
      runScenario: async () => {
        events.push('run')
        throw new Error('文字斷言失敗')
      },
    })
    expect(
      await runCli(['run', '--scenario', 'catalog', '--fixture', 'coupon-success'], deps),
    ).toBe(1)
    expect(events).toEqual(['install', 'run', 'restore', 'disconnect'])
    expect(restartDevTools).not.toHaveBeenCalled()
  })
  it('恢復重跑前還原，每次新連接重新安裝 fixture', async () => {
    const events: string[] = []
    let runs = 0
    const deps = dependencies({
      restartDevTools: async () => {
        events.push('restart')
      },
      connect: async () =>
        ({
          installFixture: async () => {
            events.push('install')
          },
          restoreFixture: async () => {
            events.push('restore')
          },
          disconnect: async () => {
            events.push('disconnect')
          },
        }) as never,
      runScenario: async () => ({
        scenario: 'fixture',
        pagePath: '/pages/catalog/index',
        state: 'normal',
        status: runs++ === 0 ? 'failed' : 'passed',
        error: runs === 1 ? 'Connection closed' : undefined,
        steps: [],
        screenshots: ['C:/review/fixture.png'],
      }),
    })
    expect(
      await runCli(['run', '--scenario', 'catalog', '--fixture', 'coupon-success'], deps),
    ).toBe(0)
    expect(events).toEqual([
      'install',
      'restore',
      'disconnect',
      'restart',
      'install',
      'restore',
      'disconnect',
    ])
  })

  it('混合缺口保存於報告，且不连接環境或執行門禁', async () => {
    const writeReport = vi.fn((..._args: Parameters<CliDependencies['writeReport']>) => ({
      htmlPath: 'C:/review/report.html',
      jsonPath: 'C:/review/report.json',
      markdownPath: 'C:/review/report.md',
    }))
    const connect = vi.fn()
    const deps = dependencies({
      writeReport,
      connect,
      readGitChangedFiles: () => [
        'miniprogram/pages/catalog/index.wxml',
        'miniprogram/pages/missing/index.json',
      ],
      listScenarioPaths: () => ['catalog'],
    })
    expect(await runCli(['changed', '--mode', 'final'], deps)).toBe(1)
    expect(connect).not.toHaveBeenCalled()
    expect(writeReport.mock.calls[0]?.[1]?.coverage.unmatchedPageFiles).toEqual([
      'miniprogram/pages/missing/index.json',
    ])
  })
  it('fixture 安裝失敗時不得開目標頁，先還原再 disconnect', async () => {
    const events: string[] = []
    const runScenario = vi.fn()
    const deps = dependencies({
      runScenario,
      connect: async () =>
        ({
          installFixture: async () => {
            events.push('install')
            throw new Error('mock 不可用')
          },
          restoreFixture: async () => {
            events.push('restore')
          },
          disconnect: async () => {
            events.push('disconnect')
          },
        }) as never,
    })
    expect(
      await runCli(['run', '--scenario', 'catalog', '--fixture', 'coupon-success'], deps),
    ).toBe(1)
    expect(runScenario).not.toHaveBeenCalled()
    expect(events).toEqual(['install', 'restore', 'restore', 'disconnect'])
  })
  it('fixture 拒绝任意脚本名稱', async () => {
    const connect = vi.fn()
    expect(
      await runCli(
        ['run', '--scenario', 'catalog', '--fixture', 'evil.js'],
        dependencies({ connect }),
      ),
    ).toBe(2)
    expect(connect).not.toHaveBeenCalled()
  })

  it('Windows 质量门禁使用 npm.cmd，避免原生 Node 找不到 npm', () => {
    expect(getQualityGateCommand('win32')).toEqual({
      command: 'cmd.exe',
      args: ['/d', '/s', '/c', 'npm.cmd run verify'],
    })
    expect(getQualityGateCommand('linux')).toEqual({ command: 'npm', args: ['run', 'verify'] })
  })

  it('doctor 有错误诊断时返回 1', async () => {
    const log = vi.fn()
    const code = await runCli(
      ['doctor'],
      dependencies({
        log,
        diagnose: () => [{ code: 'CLI_MISSING', level: 'error', message: '找不到 CLI' }],
      }),
    )

    expect(code).toBe(1)
    expect(log).toHaveBeenCalledWith('找不到 CLI')
  })

  it('doctor 在服务端口关闭或未登录时返回 1', async () => {
    const log = vi.fn()
    const code = await runCli(
      ['doctor'],
      dependencies({
        log,
        checkCliCapability: async () => ({ ok: false, message: '开发者工具服务端口未开启' }),
      }),
    )

    expect(code).toBe(1)
    expect(log).toHaveBeenCalledWith('开发者工具服务端口未开启')
  })

  it('run 场景失败时写入报告并返回 1', async () => {
    const writeReport = vi.fn((..._args: Parameters<CliDependencies['writeReport']>) => ({
      htmlPath: 'C:/review/report.html',
      jsonPath: 'C:/review/report.json',
      markdownPath: 'C:/review/report.md',
    }))
    const code = await runCli(
      ['run', '--scenario', 'catalog-search'],
      dependencies({
        writeReport,
        runScenario: async () => ({
          scenario: '目录搜寻',
          pagePath: '/pages/catalog/index',
          state: 'normal',
          status: 'failed',
          steps: [],
          screenshots: [],
          error: '找不到元素',
        }),
      }),
    )

    expect(code).toBe(1)
    expect(writeReport).toHaveBeenCalledOnce()
  })

  it('未知命令返回 2', async () => {
    await expect(runCli(['unknown'], dependencies())).resolves.toBe(2)
  })

  it('非 Error 异常以 JSON 形式输出，避免 object Object 丢失诊断', async () => {
    const log = vi.fn()
    const code = await runCli(
      ['run', '--scenario', 'catalog-search'],
      dependencies({
        log,
        loadScenario: () => {
          throw { code: 'DEVTOOLS_PROTOCOL_TIMEOUT', method: 'App.getCurrentPage' }
        },
      }),
    )

    expect(code).toBe(1)
    expect(log).toHaveBeenCalledWith(
      '{"code":"DEVTOOLS_PROTOCOL_TIMEOUT","method":"App.getCurrentPage"}',
    )
  })

  it('报告列出成功截图、未覆盖状态并把截图放在 current-simulator 目录', async () => {
    const log = vi.fn()
    let capturedReport: ReviewReport | undefined
    const writeReport = vi.fn((_outputDir: string, report: ReviewReport) => {
      capturedReport = report
      return {
        htmlPath: 'C:/review/report.html',
        jsonPath: 'C:/review/report.json',
        markdownPath: 'C:/review/report.md',
      }
    })
    const runScenario = vi.fn(async (_adapter, _scenario, context: { outputDir: string }) => ({
      scenario: '目录搜寻',
      pagePath: '/pages/catalog/index',
      state: 'normal' as const,
      status: 'passed' as const,
      steps: [],
      screenshots: [`${context.outputDir}/catalog.png`],
    }))
    const code = await runCli(
      ['run', '--scenario', 'catalog-search'],
      dependencies({ log, writeReport, runScenario }),
    )

    expect(code).toBe(0)
    expect(capturedReport).toBeDefined()
    const report = capturedReport as ReviewReport
    expect(report.coverage).toMatchObject({
      covered: ['current-simulator/normal'],
      manual: ['iphone-standard'],
      manualStates: ['empty', 'error', 'loading', 'long-text'],
    })
    expect(runScenario.mock.calls[0]?.[2].outputDir).toContain('current-simulator')
    expect(log).toHaveBeenCalledWith(`HTML 报告：${resolve('C:/review/report.html')}`)
    expect(log).toHaveBeenCalledWith(expect.stringContaining('截图证据：'))
  })

  it('iterate 没有页面变更时不连接开发者工具', async () => {
    const connect = vi.fn()
    const log = vi.fn()
    const code = await runCli(
      ['changed', '--mode', 'iterate'],
      dependencies({
        log,
        connect,
        readGitChangedFiles: () => ['docs/miniprogram-review.md'],
      }),
    )

    expect(code).toBe(0)
    expect(connect).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith('未发现页面相关变更，已跳过自动验收')
  })

  it('changed 缺少或传入未知模式时返回参数错误码 2', async () => {
    const log = vi.fn()
    const missingModeCode = await runCli(['changed'], dependencies({ log }))
    const unknownModeCode = await runCli(['changed', '--mode', 'fast'], dependencies({ log }))

    expect(missingModeCode).toBe(2)
    expect(unknownModeCode).toBe(2)
    expect(log).toHaveBeenCalledWith('changed 必须提供 --mode iterate 或 --mode final')
  })

  it('final 没有可匹配场景时生成阻塞报告并返回非零', async () => {
    const writeReport = vi.fn((..._args: Parameters<CliDependencies['writeReport']>) => ({
      htmlPath: 'C:/review/report.html',
      jsonPath: 'C:/review/report.json',
      markdownPath: 'C:/review/report.md',
    }))
    const code = await runCli(
      ['changed', '--mode', 'final'],
      dependencies({
        listScenarioPaths: () => [],
        readGitChangedFiles: () => ['miniprogram/pages/new/index.wxml'],
        writeReport,
      }),
    )

    expect(code).not.toBe(0)
    expect(writeReport).toHaveBeenCalledOnce()
    expect(writeReport.mock.calls[0]?.[1].status).toBe('blocked')
  })

  it('final 场景通过后仍执行 npm run verify，质量门禁失败则返回非零', async () => {
    const runQualityGate = vi.fn(async () => false)
    const code = await runCli(
      ['changed', '--mode', 'final'],
      dependencies({
        listScenarioPaths: () => ['catalog-search.json'],
        readGitChangedFiles: () => ['miniprogram/pages/catalog/index.wxss'],
        runQualityGate,
      }),
    )

    expect(runQualityGate).toHaveBeenCalledOnce()
    expect(code).not.toBe(0)
  })

  it('changed 可以把修改摘要和补充说明写入迭代报告', async () => {
    let capturedReport: ReviewReport | undefined
    const code = await runCli(
      [
        'changed',
        '--mode',
        'final',
        '--summary',
        '为贸易品页面补齐真实图示',
        '--note',
        '已检查列表页和详情页的小屏布局',
        '--note',
        '保留数据页的现有查询流程',
      ],
      dependencies({
        listScenarioPaths: () => ['catalog-search.json'],
        readGitChangedFiles: () => ['miniprogram/pages/catalog/index.wxss'],
        writeReport: (_outputDir, report) => {
          capturedReport = report
          return {
            htmlPath: 'C:/review/report.html',
            jsonPath: 'C:/review/report.json',
            markdownPath: 'C:/review/report.md',
          }
        },
      }),
    )

    expect(code).toBe(0)
    expect(capturedReport?.iterations[0]).toMatchObject({
      summary: '为贸易品页面补齐真实图示',
      notes: ['已检查列表页和详情页的小屏布局', '保留数据页的现有查询流程'],
    })
  })

  it('changed 遇到环境阻塞时重启并重新检查后继续场景', async () => {
    let capabilityChecks = 0
    const restartDevTools = vi.fn(async () => undefined)
    let firstConnectionConfig: { wsEndpoint?: string } | undefined
    const code = await runCli(
      ['changed', '--mode', 'iterate'],
      dependencies({
        listScenarioPaths: () => ['catalog-search.json'],
        readGitChangedFiles: () => ['miniprogram/pages/catalog/index.wxss'],
        checkCliCapability: async () => {
          capabilityChecks += 1
          return capabilityChecks === 1
            ? { ok: false, message: '开发者工具服务端口不可访问' }
            : { ok: true, message: '重新连接成功' }
        },
        restartDevTools: restartDevTools as never,
        connect: async (config) => {
          firstConnectionConfig = config
          return { disconnect: async () => undefined } as never
        },
      }),
    )

    expect(code).toBe(0)
    expect(restartDevTools).toHaveBeenCalledOnce()
    expect(capabilityChecks).toBe(2)
    expect(firstConnectionConfig?.wsEndpoint).toBe('ws://127.0.0.1:9420')
  })

  it('changed 預檢恢復也保留整批元件能力及工具返回的實際端口', async () => {
    let capabilityChecks = 0
    const recoveries: Array<Record<string, unknown>> = []
    const connections: Array<Record<string, unknown>> = []
    const code = await runCli(
      ['changed', '--mode', 'iterate'],
      dependencies({
        listScenarioPaths: () => ['picker.json'],
        readGitChangedFiles: () => ['miniprogram/pages/adventure-fleet/index.wxml'],
        loadScenario: () => ({
          name: '技能彈窗',
          entry: '/pages/adventure-fleet/index',
          state: 'normal',
          devices: [],
          steps: [{ action: 'waitFor', selector: '.skill-picker-sheet--sheet' }],
        }),
        checkCliCapability: async () => ({
          ok: capabilityChecks++ > 0,
          message: '开发者工具服务端口不可访问',
        }),
        restartDevTools: async (config) => {
          recoveries.push({ ...config })
          config.automationPort = 9447
        },
        connect: async (config) => {
          connections.push({ ...config })
          return { disconnect: async () => undefined } as never
        },
      }),
    )
    expect(code).toBe(0)
    expect(recoveries[0]).toMatchObject({ requiresComponentScope: true })
    expect(connections[0]).toMatchObject({
      requiresComponentScope: true,
      automationPort: 9447,
      wsEndpoint: 'ws://127.0.0.1:9447',
    })
  })

  it('初次连接阻塞恢复后使用现有自动化端点重连', async () => {
    const restartDevTools = vi.fn(async () => undefined)
    let connectCalls = 0
    const connect = vi.fn(async (config) => {
      connectCalls += 1
      if (connectCalls === 1) throw new Error('Failed connecting to ws://127.0.0.1:9420')
      expect(config.wsEndpoint).toBe('ws://127.0.0.1:9420')
      return {
        currentPagePath: async () => '/pages/catalog/index',
        disconnect: async () => undefined,
      }
    })

    const code = await runCli(
      ['start'],
      dependencies({
        connect: connect as never,
        restartDevTools: restartDevTools as never,
      }),
    )

    expect(code).toBe(0)
    expect(connect).toHaveBeenCalledTimes(2)
    expect(restartDevTools).toHaveBeenCalledOnce()
  })

  it('run 连接阻塞时把每次恢复明细写入 blocked 报告', async () => {
    const restartDevTools = vi.fn(async () => undefined)
    let capturedReport: ReviewReport | undefined
    const code = await runCli(
      ['run', '--scenario', 'catalog-search'],
      dependencies({
        connect: async () => {
          throw new Error('Failed connecting to ws://127.0.0.1:9420')
        },
        checkCliCapability: async () => ({ ok: false, message: '自动化端点仍不可用' }),
        restartDevTools: restartDevTools as never,
        writeReport: (_outputDir, report) => {
          capturedReport = report
          return {
            htmlPath: 'C:/review/report.html',
            jsonPath: 'C:/review/report.json',
            markdownPath: 'C:/review/report.md',
          }
        },
      }),
    )

    expect(code).not.toBe(0)
    expect(restartDevTools).toHaveBeenCalledTimes(2)
    expect(capturedReport?.iterations[0]?.notes.join('\n')).toContain('第 1 次恢复开始')
    expect(capturedReport?.iterations[0]?.notes.join('\n')).toContain('第 2 次恢复后仍不可用')
  })

  it('环境阻塞恢复两次仍失败时写入 blocked 报告', async () => {
    const restartDevTools = vi.fn(async () => undefined)
    let capturedReport: ReviewReport | undefined
    const code = await runCli(
      ['changed', '--mode', 'final'],
      dependencies({
        listScenarioPaths: () => ['catalog-search.json'],
        readGitChangedFiles: () => ['miniprogram/pages/catalog/index.wxss'],
        checkCliCapability: async () => ({ ok: false, message: '开发者工具登录状态不可用' }),
        restartDevTools: restartDevTools as never,
        writeReport: (_outputDir, report) => {
          capturedReport = report
          return {
            htmlPath: 'C:/review/report.html',
            jsonPath: 'C:/review/report.json',
            markdownPath: 'C:/review/report.md',
          }
        },
      }),
    )

    expect(code).not.toBe(0)
    expect(restartDevTools).toHaveBeenCalledTimes(2)
    expect(capturedReport?.status).toBe('blocked')
    expect(capturedReport?.iterations[0]?.notes.join('\n')).toContain('第 1 次恢复')
    expect(capturedReport?.iterations[0]?.notes.join('\n')).toContain('第 2 次恢复')
  })

  it('场景执行期间发生连接阻塞时恢复后只重跑当前场景', async () => {
    const restartDevTools = vi.fn(async () => undefined)
    const runScenario = vi
      .fn()
      .mockResolvedValueOnce({
        scenario: '目录搜寻',
        pagePath: '/pages/catalog/index',
        state: 'normal' as const,
        status: 'failed' as const,
        steps: [],
        screenshots: [],
        error: '连接微信开发者工具自动化端点超时',
      })
      .mockResolvedValueOnce({
        scenario: '目录搜寻',
        pagePath: '/pages/catalog/index',
        state: 'normal' as const,
        status: 'passed' as const,
        steps: [],
        screenshots: ['C:/review/catalog-after-reconnect.png'],
      })

    const code = await runCli(
      ['changed', '--mode', 'iterate'],
      dependencies({
        listScenarioPaths: () => ['catalog-search.json'],
        readGitChangedFiles: () => ['miniprogram/pages/catalog/index.wxss'],
        runScenario,
        restartDevTools: restartDevTools as never,
      }),
    )

    expect(code).toBe(0)
    expect(restartDevTools).toHaveBeenCalledOnce()
    expect(runScenario).toHaveBeenCalledTimes(2)
  })

  it('页面断言失败时不触发开发者工具重启', async () => {
    const restartDevTools = vi.fn(async () => undefined)
    const code = await runCli(
      ['changed', '--mode', 'iterate'],
      dependencies({
        listScenarioPaths: () => ['catalog-search.json'],
        readGitChangedFiles: () => ['miniprogram/pages/catalog/index.wxss'],
        runScenario: async () => ({
          scenario: '目录搜寻',
          pagePath: '/pages/catalog/index',
          state: 'normal' as const,
          status: 'failed' as const,
          steps: [],
          screenshots: [],
          error: '找不到元素：.catalog-row',
        }),
        restartDevTools: restartDevTools as never,
      }),
    )

    expect(code).not.toBe(0)
    expect(restartDevTools).not.toHaveBeenCalled()
  })

  it('同一次验收的多个场景共享最多两次恢复预算', async () => {
    const restartDevTools = vi.fn(async () => undefined)
    const runScenario = vi.fn(async () => ({
      scenario: '目录搜寻',
      pagePath: '/pages/catalog/index',
      state: 'normal' as const,
      status: 'failed' as const,
      steps: [],
      screenshots: [],
      error: '连接微信开发者工具自动化端点超时',
    }))

    const code = await runCli(
      ['changed', '--mode', 'final'],
      dependencies({
        listScenarioPaths: () => ['one.json', 'two.json', 'three.json'],
        readGitChangedFiles: () => ['miniprogram/pages/catalog/index.wxss'],
        runScenario,
        restartDevTools: restartDevTools as never,
      }),
    )

    expect(code).not.toBe(0)
    expect(restartDevTools).toHaveBeenCalledTimes(2)
    expect(runScenario).toHaveBeenCalledTimes(3)
  })
})
