import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'
import { _electron as electron } from 'playwright-core'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const screenshotDir = join(root, 'docs', 'screenshots')
const keepTemp = process.argv.includes('--keep')

const MOCK_REPORT = `# OpenSpec 智能解读：访问控制全面升级

> **一句话看懂**：这次改动让敏感接口都必须先验证身份，普通用户几乎无感，但未登录请求会被直接拒绝。

## 一、这次改动到底在做什么

过去订单与资料接口可以直接访问，这次为它们加上统一的登录校验与角色检查，同时下掉匿名下载入口。

## 二、新旧行为对照表

| 功能 / 场景 | 原本怎样 | 现在怎样 | 影响范围 | 风险等级 |
| --- | --- | --- | --- | --- |
| 未登录访问订单 | 可以直接查看 | 跳转到登录页（MODIFIED） | 所有访客 | 中 |
| 匿名下载资料 | 允许匿名下载 | 直接拒绝并记录日志（REMOVED） | 外部访客 | 高 |
| 管理员访问后台 | 无需二次校验 | 需要管理员角色（MODIFIED） | 管理员 | 低 |

## 三、架构与流程解读

把校验逻辑收敛到统一网关，而不是散落在每个接口里：这样新增接口默认受保护，也不会出现遗漏。

\`\`\`mermaid
flowchart TD
  A["用户发起请求"] --> B{"是否已登录"}
  B -->|"是"| C["校验角色权限"]
  B -->|"否"| D["跳转到登录页"]
  C -->|"通过"| E["返回业务数据"]
  C -->|"拒绝"| F["返回无权限提示"]
\`\`\`

## 四、数据库变更清单

本次无此类变更。

## 五、字段 / 接口 / 配置变更清单

| 类型 | 名称 | 变更说明 |
| --- | --- | --- |
| 配置项 | AUTH_REQUIRED | 新增，默认开启 |
| 接口 | GET /orders | 需要登录态 |
| 接口 | GET /files/anonymous | 移除 |

## 六、用户故事与验收清单

- 作为普通用户，我希望登录后才能查看订单，以便保护个人隐私。
  - 验收结果：未登录打开订单页时会跳转到登录页。
- 作为管理员，我希望后台入口只对管理员开放，以便降低误操作风险。
  - 验收结果：普通账号访问后台会被拒绝。

## 七、风险与待确认决策点

1. 旧版客户端没有处理 401 响应，需要确认是否强制升级。
2. 匿名下载移除后是否有必须保留的白名单接口，需要产品拍板。
3. 登录日志保留时长尚未明确，建议与安全团队确认后再上线。
`

let delayMs = 40
let generationCallCount = 0
const requests = []
const SLOW_SPEC_MARKER = 'SLOW_SPEC_MARKER'
const SLOW_CHUNK_DELAY_MS = 500

function delay(ms) {
  return new Promise((resolveTimer) => setTimeout(resolveTimer, ms))
}

function splitForStreaming(text, size) {
  const parts = []
  for (let index = 0; index < text.length; index += size) {
    parts.push(text.slice(index, index + size))
  }
  return parts
}

const server = createServer((req, res) => {
  let raw = ''
  req.setEncoding('utf8')
  req.on('data', (chunk) => {
    raw += chunk
  })
  req.on('end', () => {
    let body = {}
    try {
      body = JSON.parse(raw)
    } catch {
      body = {}
    }
    requests.push({ url: req.url, headers: req.headers, body })
    res.on('error', () => undefined)

    if (!req.url?.endsWith('/chat/completions')) {
      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'not found' } }))
      return
    }

    if (body.stream !== true) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }))
      return
    }

    generationCallCount += 1
    const parts = splitForStreaming(MOCK_REPORT, 120)
    const userPrompt = typeof body.messages?.[1]?.content === 'string' ? body.messages[1].content : ''
    const chunkDelay = userPrompt.includes(SLOW_SPEC_MARKER) ? SLOW_CHUNK_DELAY_MS : delayMs
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive'
    })
    void (async () => {
      try {
        for (const part of parts) {
          if (res.destroyed || res.writableEnded) return
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\n\n`
          )
          await delay(chunkDelay)
        }
        if (!res.destroyed && !res.writableEnded) {
          res.write('data: [DONE]\n\n')
          res.end()
        }
      } catch {
        // 客户端取消后写入会失败，属于预期情况
      }
    })()
  })
})

await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
const mockBaseUrl = `http://127.0.0.1:${server.address().port}`

const tempRoot = mkdtempSync(join(tmpdir(), 'openspec-reader-e2e-'))
const userDataDir = join(tempRoot, 'user-data')
const specDir = join(tempRoot, 'changes', 'access-control')
const secondSpecDir = join(tempRoot, 'changes', 'notification')
const emptySpecDir = join(tempRoot, 'changes', 'empty-spec')
const dataDir = join(userDataDir, 'data')
const mdFilesDir = join(dataDir, 'interpretations', 'files')
const exportDir = join(tempRoot, 'exports')

function writeSpecFileIn(dir, relativePath, content) {
  const full = join(dir, relativePath)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, content, 'utf8')
}

function writeSpecFile(relativePath, content) {
  writeSpecFileIn(specDir, relativePath, content)
}

mkdirSync(emptySpecDir, { recursive: true })
writeSpecFile(
  'proposal.md',
  '# Proposal: 访问控制升级\n\n## Why\n\n订单与资料接口需要统一的登录校验。\n'
)
writeSpecFile(
  'specs/access-control/spec.md',
  '# Access Control 规范\n\n## ADDED Requirements\n\n### Requirement: 登录后访问\n\nWHEN user is anonymous THEN redirect to login.\n\n### Requirement: 角色校验\n\nWHEN user role is admin THEN allow dashboard.\n'
)
writeSpecFile(
  'design.md',
  '# Design\n\n在网关层统一做登录与角色校验，避免每个接口重复实现。\n'
)
writeSpecFile('tasks.md', '# Tasks\n\n- [x] 网关登录校验\n- [ ] 前端 401 处理\n')
writeSpecFileIn(
  secondSpecDir,
  'a.md',
  `# 通知中心说明\n\n${SLOW_SPEC_MARKER} 通知推送从轮询升级为事件驱动。\n`
)
writeSpecFileIn(
  secondSpecDir,
  'specs/notify/spec.md',
  '# Notify 规范\n\nWHEN event arrives THEN send push notification.\n'
)

function snapshotDir(dir) {
  const result = {}
  const walk = (current, prefix) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      const full = join(current, entry.name)
      if (entry.isDirectory()) walk(full, rel)
      else result[rel] = readFileSync(full, 'utf8')
    }
  }
  walk(dir, '')
  return result
}

const specSnapshotBefore = snapshotDir(specDir)
const secondSpecSnapshotBefore = snapshotDir(secondSpecDir)
const emptySpecSnapshotBefore = snapshotDir(emptySpecDir)

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

async function waitForFilePredicate(file, predicate, timeoutMs = 5000) {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    if (existsSync(file)) {
      try {
        if (predicate(readFileSync(file, 'utf8'))) return
      } catch {
        // 文件可能正在写入，重试
      }
    }
    await delay(50)
  }
  throw new Error(`等待文件状态超时：${file}`)
}

let electronApp = null
let page = null
let success = false

async function stubSaveDialog(filePath) {
  // 仅替换当前 Electron 进程内的 dialog.showSaveDialog，影响本次 E2E 后续导出调用；
  // 每次导出前都会重新调用本函数指定新的目标路径。
  const stubbed = await electronApp.evaluate(
    ({ dialog }, targetPath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: targetPath })
      return typeof dialog.showSaveDialog === 'function'
    },
    filePath
  )
  assert.equal(stubbed, true, '替换保存对话框失败')
}

async function waitForToastIncludes(text, timeoutMs = 20_000) {
  await page.waitForFunction(
    (target) =>
      Array.from(document.querySelectorAll('[role="status"]')).some((node) =>
        node.textContent?.includes(target)
      ),
    text,
    { timeout: timeoutMs }
  )
}

async function clearToasts() {
  const closers = await page.$$('button[aria-label="关闭提示"]')
  for (const closer of closers) {
    await closer.click().catch(() => undefined)
  }
  await page.waitForFunction(
    () => document.querySelectorAll('button[aria-label="关闭提示"]').length === 0
  )
}

async function specIdByTitle(title) {
  return page.$$eval(
    '[data-testid="spec-item"]',
    (items, target) => {
      const found = items.find((item) => item.textContent?.includes(target))
      return found?.getAttribute('data-spec-id') ?? null
    },
    title
  )
}

async function selectSpecByTitle(title) {
  await page.locator('[data-testid="spec-item"]', { hasText: title }).click()
  await page.waitForFunction(
    (target) =>
      Array.from(document.querySelectorAll('[data-testid="spec-item"]')).some(
        (item) => item.getAttribute('aria-current') === 'true' && item.textContent?.includes(target)
      ),
    title
  )
}

async function waitFileListed(relativePath) {
  await page.waitForFunction(
    (path) =>
      Boolean(document.querySelector(`[data-testid="file-item"][data-relative-path="${path}"]`)),
    relativePath
  )
}

async function waitHistoryCount(count) {
  await page.waitForFunction(
    (expected) => document.querySelectorAll('[data-testid="history-item"]').length === expected,
    count
  )
}

function assertPdfFile(filePath, minBytes) {
  assert.ok(existsSync(filePath), `应生成 PDF 文件：${filePath}`)
  const buffer = readFileSync(filePath)
  assert.equal(buffer.subarray(0, 5).toString(), '%PDF-')
  assert.ok(
    buffer.toString('latin1').trimEnd().endsWith('%%EOF'),
    `PDF 应以 %%EOF 结尾：${filePath}`
  )
  assert.ok(buffer.length > minBytes, `PDF 大小应大于 ${minBytes} 字节，实际 ${buffer.length}`)
}

const watchdog = setTimeout(() => {
  console.error('E2E global timeout: test did not finish within 120 seconds')
  process.exit(3)
}, 120_000)

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection in E2E:', reason)
})

try {
  mkdirSync(screenshotDir, { recursive: true })
  mkdirSync(userDataDir, { recursive: true })
  mkdirSync(exportDir, { recursive: true })

  electronApp = await electron.launch({
    executablePath: electronPath,
    // 在受限沙箱/CI 环境中 Chromium 嵌套沙箱无法初始化，测试进程显式关闭 Chromium 沙箱；
    // 应用自身的 webPreferences（contextIsolation / sandbox / nodeIntegration: false）保持不变。
    args: [root, '--no-sandbox', '--disable-gpu'],
    env: {
      ...process.env,
      OPENSPEC_READER_USER_DATA: userDataDir
    },
    timeout: 30_000
  })

  const consoleErrors = []
  const collectPageErrors = (targetPage) => {
    targetPage.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text())
    })
    targetPage.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`))
  }
  // 覆盖主窗口与后续创建的窗口（如导出 PDF 使用的隐藏窗口）
  electronApp.on('window', (newPage) => {
    collectPageErrors(newPage)
  })

  page = await electronApp.firstWindow()
  page.setDefaultTimeout(12_000)
  console.log('0. Electron 窗口已就绪')
  collectPageErrors(page)

  await page.waitForSelector('text=OpenSpec智能解读', { timeout: 15_000 })
  assert.equal(await page.$('[data-testid="export-pdf-button"]'), null)

  console.log('1. 添加 Spec 并验证文件列表')
  await page.click('[data-testid="add-spec"]')
  await page.fill('[data-testid="spec-title-input"]', '访问控制改造')
  await page.fill('[data-testid="spec-directory-input"]', specDir)
  await page.screenshot({ path: join(screenshotDir, 'spec-form.png') })
  await page.click('[data-testid="spec-save-button"]')
  await page.waitForSelector('[data-testid="spec-item"]')
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="file-item"]').length === 4
  )
  const filePaths = await page.$$eval('[data-testid="file-item"]', (items) =>
    items.map((item) => item.getAttribute('data-relative-path'))
  )
  assert.deepEqual(filePaths, [
    'design.md',
    'proposal.md',
    'specs/access-control/spec.md',
    'tasks.md'
  ])
  await page.waitForSelector('[data-testid="reader-content"]')
  assert.equal(
    (await page.textContent('[data-testid="reader-file-path"]'))?.trim(),
    'design.md',
    '添加 Spec 后应自动打开排序第一个的 Spec 文件'
  )
  assert.match((await page.textContent('[data-testid="reader-content"]')) ?? '', /Design/)

  console.log('2. 预览嵌套目录的 Markdown 原文')
  await page.click('[data-testid="file-item"][data-relative-path="specs/access-control/spec.md"]')
  await page.waitForSelector('[data-testid="reader-content"]')
  const fileText = await page.textContent('[data-testid="reader-content"]')
  assert.match(fileText ?? '', /Access Control 规范/)
  const readerFilePath = await page.textContent('[data-testid="reader-file-path"]')
  assert.equal(readerFilePath?.trim(), 'specs/access-control/spec.md')

  console.log('2.1 导出当前 Spec 文档为 PDF')
  const exportedSpecPdf = join(exportDir, 'access-control-spec.pdf')
  await stubSaveDialog(exportedSpecPdf)
  await page.click('[data-testid="export-pdf-button"]')
  await waitForToastIncludes(exportedSpecPdf)
  assertPdfFile(exportedSpecPdf, 500)
  await page.waitForFunction(() => {
    const button = document.querySelector('[data-testid="export-pdf-button"]')
    return button instanceof HTMLButtonElement && !button.disabled
  })

  console.log('3. 添加模型配置并测试连接')
  await page.click('[data-testid="open-model-config"]')
  await page.waitForSelector('[data-testid="new-model"]')
  await page.click('[data-testid="new-model"]')
  await page.fill('[data-testid="model-name-input"]', 'Mock 主力')
  await page.selectOption('[data-testid="model-provider-select"]', 'custom')
  assert.equal(await page.inputValue('[data-testid="model-baseurl-input"]'), '')
  await page.fill('[data-testid="model-baseurl-input"]', `${mockBaseUrl}/v1`)
  await page.fill('[data-testid="model-apikey-input"]', 'sk-e2e-key')
  await page.fill('[data-testid="model-id-input"]', 'mock-model')
  await page.click('[data-testid="test-connection"]')
  await page.waitForFunction(
    () => document.querySelector('[data-testid="test-result"]')?.textContent?.includes('连接成功'),
    undefined,
    { timeout: 10_000 }
  )
  await page.screenshot({ path: join(screenshotDir, 'model-config.png') })
  await page.click('[data-testid="save-model"]')
  await page.waitForFunction(() => !document.querySelector('[data-testid="save-model"]'))
  await waitForFilePredicate(join(dataDir, 'models.json'), (raw) => JSON.parse(raw).length === 1)

  const modelsAfterFirst = readJson(join(dataDir, 'models.json'))
  const firstModel = modelsAfterFirst[0]
  assert.equal(firstModel.name, 'Mock 主力')
  assert.equal(firstModel.provider, 'custom')
  assert.ok(firstModel.apiKeyEncrypted && !firstModel.apiKeyEncrypted.includes('sk-e2e-key'))
  assert.equal(readJson(join(dataDir, 'settings.json')).selectedModelId, firstModel.id)
  const selectOptions = await page.$$eval('[data-testid="model-select"] option', (options) =>
    options.map((option) => option.textContent?.trim())
  )
  assert.deepEqual(selectOptions, ['Mock 主力 · mock-model'])

  console.log('4. 添加第二个配置并验证模型选择记忆与回退')
  await page.click('[data-testid="open-model-config"]')
  await page.waitForSelector('[data-testid="new-model"]')
  await page.click('[data-testid="new-model"]')
  await page.fill('[data-testid="model-name-input"]', '备用模型')
  await page.selectOption('[data-testid="model-provider-select"]', 'custom')
  await page.fill('[data-testid="model-baseurl-input"]', `${mockBaseUrl}/v1`)
  await page.fill('[data-testid="model-apikey-input"]', 'sk-e2e-key-2')
  await page.fill('[data-testid="model-id-input"]', 'mock-model-2')
  await page.click('[data-testid="save-model"]')
  await page.waitForFunction(() => !document.querySelector('[data-testid="save-model"]'))
  await waitForFilePredicate(join(dataDir, 'models.json'), (raw) => JSON.parse(raw).length === 2)

  const modelsAfterSecond = readJson(join(dataDir, 'models.json'))
  const secondModel = modelsAfterSecond.find((model) => model.id !== firstModel.id)
  assert.ok(secondModel)

  await page.selectOption('[data-testid="model-select"]', secondModel.id)
  await waitForFilePredicate(
    join(dataDir, 'settings.json'),
    (raw) => JSON.parse(raw).selectedModelId === secondModel.id
  )
  await page.selectOption('[data-testid="model-select"]', firstModel.id)
  await waitForFilePredicate(
    join(dataDir, 'settings.json'),
    (raw) => JSON.parse(raw).selectedModelId === firstModel.id
  )

  console.log('4.1 提示词配置：只读查看内置提示词')
  await page.click('[data-testid="open-prompt-config"]')
  const promptDialog = page.locator('[role="dialog"][aria-label="提示词配置"]')
  await page.waitForSelector('[data-testid="prompt-item"][data-prompt-id="builtin"]')
  assert.equal(
    await promptDialog.locator('[data-testid="prompt-item"][data-prompt-id="builtin"] [data-testid="delete-prompt"]').count(),
    0,
    '内置提示词不应有删除按钮'
  )
  assert.equal(
    await promptDialog.locator('[data-testid="prompt-item"][data-prompt-id="builtin"] [data-testid="edit-prompt"]').count(),
    0,
    '内置提示词不应有编辑按钮'
  )
  const builtInPromptText = (await page.textContent('[data-testid="prompt-builtin-content"]')) ?? ''
  assert.match(builtInPromptText, /全局整合/)
  assert.match(builtInPromptText, /不编造/)
  assert.equal(await page.isDisabled('[data-testid="prompt-use-current"]'), true)
  assert.equal((await page.textContent('[data-testid="prompt-use-current"]'))?.trim(), '当前使用中')
  await promptDialog.locator('button[aria-label="关闭"]').click()
  await page.waitForFunction(() => !document.querySelector('[role="dialog"][aria-label="提示词配置"]'))

  console.log('4.2 新增自定义提示词并设为当前，校验未保存保护')
  await clearToasts()
  await page.click('[data-testid="open-prompt-config"]')
  await page.waitForSelector('[data-testid="prompt-item"][data-prompt-id="builtin"]')
  await page.click('[data-testid="new-prompt"]')
  await page.fill('[data-testid="prompt-title-input"]', '我的解读提示词')
  await page.fill('[data-testid="prompt-content-input"]', 'CUSTOM_SYSTEM_PROMPT_FOR_E2E')
  await page.click('[data-testid="save-prompt"]')
  await waitForFilePredicate(join(dataDir, 'prompts.json'), (raw) => {
    const prompts = JSON.parse(raw)
    return Array.isArray(prompts) && prompts.length === 1
  })
  const customPrompt = readJson(join(dataDir, 'prompts.json'))[0]
  assert.equal(customPrompt.title, '我的解读提示词')
  assert.equal(customPrompt.content, 'CUSTOM_SYSTEM_PROMPT_FOR_E2E')
  assert.equal(readJson(join(dataDir, 'settings.json')).selectedPromptId, null)
  await page.waitForSelector('[data-testid="prompt-saved-tip"]')
  assert.equal((await page.textContent('[data-testid="prompt-use-current"]'))?.trim(), '设为当前使用')

  await page.fill('[data-testid="prompt-content-input"]', 'CUSTOM_SYSTEM_PROMPT_FOR_E2E_EDITED')
  await page.click('[data-testid="prompt-item"][data-prompt-id="builtin"]')
  await page.waitForSelector('[role="dialog"][aria-label="放弃未保存的修改"]')
  await page
    .locator('[role="dialog"][aria-label="放弃未保存的修改"]')
    .getByRole('button', { name: '放弃修改', exact: true })
    .click()
  await page.waitForSelector('[data-testid="prompt-builtin-content"]')
  assert.equal(readJson(join(dataDir, 'prompts.json'))[0].content, 'CUSTOM_SYSTEM_PROMPT_FOR_E2E')

  await page.click(`[data-testid="prompt-item"][data-prompt-id="${customPrompt.id}"]`)
  await page.click('[data-testid="prompt-use-current"]')
  await waitForFilePredicate(
    join(dataDir, 'settings.json'),
    (raw) => JSON.parse(raw).selectedPromptId === customPrompt.id
  )
  await page.waitForFunction(
    (id) =>
      document
        .querySelector(`[data-testid="prompt-item"][data-prompt-id="${id}"]`)
        ?.textContent?.includes('当前'),
    customPrompt.id
  )
  await page.screenshot({ path: join(screenshotDir, 'prompt-config.png') })
  await promptDialog.locator('button[aria-label="关闭"]').click()
  await page.waitForFunction(() => !document.querySelector('[role="dialog"][aria-label="提示词配置"]'))
  await clearToasts()

  console.log('5. 流式生成智能解读（含表格与 Mermaid）')
  delayMs = 80
  await page.click('[data-testid="generate-button"]')
  await page.waitForSelector('[data-testid="stop-button"]', { timeout: 5000 })
  assert.equal(await page.isDisabled('[data-testid="generate-button"]'), true)
  await page.waitForSelector('[data-testid="live-item"]')
  assert.equal(await page.$('[data-testid="export-pdf-button"]'), null)
  await page.waitForFunction(
    () => (document.querySelector('[data-testid="live-content"]')?.textContent ?? '').trim().length > 0,
    undefined,
    { timeout: 8000 }
  )
  await page.waitForSelector('[data-testid="history-item"]', { timeout: 20_000 })
  await page.waitForFunction(() => !document.querySelector('[data-testid="stop-button"]'))
  await page.waitForFunction(() => !document.querySelector('[data-testid="live-item"]'))
  assert.equal(await page.isDisabled('[data-testid="generate-button"]'), false)

  const readerModelName = await page.textContent('[data-testid="reader-model-name"]')
  assert.equal(readerModelName?.trim(), 'Mock 主力')
  const readerCreatedAt = await page.textContent('[data-testid="reader-created-at"]')
  assert.match(readerCreatedAt?.trim() ?? '', /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  await page.waitForSelector('[data-testid="reader-content"] table tbody tr')
  const tableRowCount = await page.$$eval('[data-testid="reader-content"] table tbody tr', (rows) => rows.length)
  assert.ok(tableRowCount >= 2, '应渲染出新旧行为对照表')
  await page.waitForSelector('[data-testid="mermaid-diagram"] svg', { timeout: 10_000 })
  const mermaidText = await page.textContent('[data-testid="mermaid-diagram"]')
  assert.match(mermaidText ?? '', /用户发起请求/)
  assert.equal(await page.$('[data-testid="mermaid-error"]'), null)

  const indexAfterFirst = readJson(join(dataDir, 'interpretations', 'index.json'))
  assert.equal(indexAfterFirst.length, 1)
  const firstRecordId = indexAfterFirst[0].id
  assert.equal(indexAfterFirst[0].modelName, 'Mock 主力')
  assert.equal(indexAfterFirst[0].fileCount, 4)
  const firstMdPath = join(mdFilesDir, `${firstRecordId}.md`)
  assert.ok(existsSync(firstMdPath))
  const firstMdContent = readFileSync(firstMdPath, 'utf8')
  assert.match(firstMdContent, /```mermaid/)
  assert.match(firstMdContent, /新旧行为对照表/)

  const generationRequests = requests.filter((item) => item.body.stream === true)
  assert.equal(generationRequests.length, 1)
  assert.equal(generationRequests[0].headers.authorization, 'Bearer sk-e2e-key')
  assert.equal(generationRequests[0].body.model, 'mock-model')
  const userPrompt = generationRequests[0].body.messages[1].content
  for (const path of ['design.md', 'proposal.md', 'specs/access-control/spec.md', 'tasks.md']) {
    assert.ok(userPrompt.includes(`===== FILE: ${path} =====`), `上下文应包含 ${path}`)
  }
  assert.equal(generationRequests[0].body.messages[0].content, 'CUSTOM_SYSTEM_PROMPT_FOR_E2E')

  const toastClosers = await page.$$('button[aria-label="关闭提示"]')
  for (const closer of toastClosers) {
    await closer.click().catch(() => undefined)
  }
  await page.waitForFunction(
    () => document.querySelectorAll('button[aria-label="关闭提示"]').length === 0
  )
  await page.$eval('[data-testid="mermaid-diagram"]', (element) => {
    element.scrollIntoView({ block: 'center' })
  })
  await page.screenshot({ path: join(screenshotDir, 'main.png') })

  console.log('5.1 导出当前智能解读为 PDF')
  const exportedInterpretationPdf = join(exportDir, 'access-control-interpretation.pdf')
  await stubSaveDialog(exportedInterpretationPdf)
  await page.click('[data-testid="export-pdf-button"]')
  await waitForToastIncludes(exportedInterpretationPdf, 25_000)
  assertPdfFile(exportedInterpretationPdf, 1000)
  await page.waitForFunction(() => {
    const button = document.querySelector('[data-testid="export-pdf-button"]')
    return button instanceof HTMLButtonElement && !button.disabled
  })

  console.log('5.2 编辑并删除当前自定义提示词，自动回退内置提示词')
  await clearToasts()
  await page.click('[data-testid="open-prompt-config"]')
  await page.waitForSelector('[data-testid="prompt-title-input"]')
  assert.equal(await page.inputValue('[data-testid="prompt-title-input"]'), '我的解读提示词')
  await page.fill('[data-testid="prompt-content-input"]', 'CUSTOM_SYSTEM_PROMPT_FOR_E2E_V2')
  await page.click('[data-testid="save-prompt"]')
  await waitForFilePredicate(
    join(dataDir, 'prompts.json'),
    (raw) => JSON.parse(raw)[0]?.content === 'CUSTOM_SYSTEM_PROMPT_FOR_E2E_V2'
  )
  assert.equal(readJson(join(dataDir, 'settings.json')).selectedPromptId, customPrompt.id)
  const customPromptItem = page.locator(
    `[data-testid="prompt-item"][data-prompt-id="${customPrompt.id}"]`
  )
  await customPromptItem.hover()
  await customPromptItem.locator('[data-testid="delete-prompt"]').click()
  await page.waitForFunction(() =>
    document
      .querySelector('[role="dialog"][aria-label="删除提示词"]')
      ?.textContent?.includes('自动回退')
  )
  await page
    .locator('[role="dialog"][aria-label="删除提示词"]')
    .getByRole('button', { name: '删除', exact: true })
    .click()
  await waitForFilePredicate(join(dataDir, 'prompts.json'), (raw) => JSON.parse(raw).length === 0)
  assert.equal(readJson(join(dataDir, 'settings.json')).selectedPromptId, null)
  await page.waitForSelector('[data-testid="prompt-builtin-content"]')
  await page.waitForFunction(() => {
    const button = document.querySelector('[data-testid="prompt-use-current"]')
    return (
      button instanceof HTMLButtonElement &&
      button.disabled &&
      button.textContent?.trim() === '当前使用中'
    )
  })
  await promptDialog.locator('button[aria-label="关闭"]').click()
  await page.waitForFunction(() => !document.querySelector('[role="dialog"][aria-label="提示词配置"]'))

  await page.click('[data-testid="open-prompt-config"]')
  await page.waitForSelector('[data-testid="prompt-builtin-content"]')
  assert.equal(await page.isDisabled('[data-testid="prompt-use-current"]'), true)
  assert.equal(await page.$$eval('[data-testid="prompt-item"]', (items) => items.length), 1)
  await promptDialog.locator('button[aria-label="关闭"]').click()
  await page.waitForFunction(() => !document.querySelector('[role="dialog"][aria-label="提示词配置"]'))
  await clearToasts()

  console.log('6. 停止生成：不产生记录且按钮恢复')
  delayMs = 450
  await page.click('[data-testid="generate-button"]')
  await page.waitForSelector('[data-testid="stop-button"]', { timeout: 5000 })
  await page.waitForFunction(
    () => (document.querySelector('[data-testid="live-content"]')?.textContent ?? '').trim().length > 0,
    undefined,
    { timeout: 8000 }
  )
  await page.click('[data-testid="stop-button"]')
  await page.waitForFunction(() => !document.querySelector('[data-testid="stop-button"]'), undefined, {
    timeout: 10_000
  })
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('[role="status"]')).some((node) =>
      node.textContent?.includes('已停止生成')
    )
  )
  assert.equal(await page.$$eval('[data-testid="history-item"]', (items) => items.length), 1)
  assert.equal(await page.isDisabled('[data-testid="generate-button"]'), false)
  assert.equal(readJson(join(dataDir, 'interpretations', 'index.json')).length, 1)
  assert.deepEqual(
    readdirSync(mdFilesDir).filter((name) => name.endsWith('.md')),
    [`${firstRecordId}.md`]
  )

  console.log('7. 再次生成一份新解读，不覆盖旧记录')
  delayMs = 10
  await page.click('[data-testid="generate-button"]')
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="history-item"]').length === 2,
    undefined,
    { timeout: 20_000 }
  )
  await page.waitForFunction(() => !document.querySelector('[data-testid="stop-button"]'))
  const indexAfterSecond = readJson(join(dataDir, 'interpretations', 'index.json'))
  assert.equal(indexAfterSecond.length, 2)
  assert.equal(new Set(indexAfterSecond.map((record) => record.id)).size, 2)
  const secondRecordId = indexAfterSecond.find((record) => record.id !== firstRecordId).id
  assert.ok(existsSync(join(mdFilesDir, `${secondRecordId}.md`)))
  assert.equal(readFileSync(firstMdPath, 'utf8'), firstMdContent)
  const historyIds = await page.$$eval('[data-testid="history-item"]', (items) =>
    items.map((item) => item.getAttribute('data-record-id'))
  )
  assert.equal(historyIds[0], secondRecordId)
  const streamRequestsAfterFallback = requests.filter((item) => item.body.stream === true)
  const fallbackRequest = streamRequestsAfterFallback[streamRequestsAfterFallback.length - 1]
  assert.ok(
    typeof fallbackRequest.body.messages?.[0]?.content === 'string' &&
      fallbackRequest.body.messages[0].content.includes('软件架构师'),
    '删除当前自定义提示词后应回退使用内置系统提示词'
  )
  assert.notEqual(
    fallbackRequest.body.messages?.[0]?.content,
    'CUSTOM_SYSTEM_PROMPT_FOR_E2E_V2'
  )

  console.log('8. 删除解读记录并校验本地文件同步清除')
  const targetItem = page.locator(
    `[data-testid="history-item"][data-record-id="${secondRecordId}"]`
  )
  await targetItem.hover()
  await targetItem.locator('[data-testid="delete-record-button"]').click()
  await page.waitForFunction(() =>
    document.querySelector('[role="dialog"]')?.textContent?.includes('删除解读记录')
  )
  await page.screenshot({ path: join(screenshotDir, 'delete-confirm.png') })
  await page.locator('[role="dialog"]').getByRole('button', { name: '删除', exact: true }).click()
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="history-item"]').length === 1
  )
  assert.equal(existsSync(join(mdFilesDir, `${secondRecordId}.md`)), false)
  assert.deepEqual(
    readJson(join(dataDir, 'interpretations', 'index.json')).map((record) => record.id),
    [firstRecordId]
  )
  await page.waitForSelector('text=欢迎使用 OpenSpec智能解读')
  assert.equal(await page.$('[data-testid="export-pdf-button"]'), null)

  console.log('9. 多 Spec：自动打开、并发生成与独立停止、未读标记')
  const specTitleA = '访问控制改造'
  const specTitleB = '通知中心改造'
  const specTitleEmpty = '空 Spec 目录'

  console.log('9.1 无解读且无文件：保持欢迎空状态')
  await page.click('[data-testid="add-spec"]')
  await page.fill('[data-testid="spec-title-input"]', specTitleEmpty)
  await page.fill('[data-testid="spec-directory-input"]', emptySpecDir)
  await page.click('[data-testid="spec-save-button"]')
  await page.waitForFunction(
    (title) =>
      Array.from(document.querySelectorAll('[data-testid="spec-item"]')).some(
        (item) =>
          item.getAttribute('aria-current') === 'true' && item.textContent?.includes(title)
      ),
    specTitleEmpty
  )
  await page.waitForSelector('text=没有找到 Markdown 文件')
  await page.waitForSelector('text=还没有解读记录')
  assert.equal(await page.$('[data-testid="reader-content"]'), null)
  assert.equal(
    await page.$('[data-testid="reader-split-button"]'),
    null,
    '欢迎空状态不应显示拆分按钮'
  )
  assert.equal(await page.$('[data-testid="live-item"]'), null)
  assert.equal(await page.$('[data-testid="stop-button"]'), null)

  console.log('9.2 有文件无解读自动打开第一个文件；切回有解读 Spec 自动打开最新解读')
  await page.click('[data-testid="add-spec"]')
  await page.fill('[data-testid="spec-title-input"]', specTitleB)
  await page.fill('[data-testid="spec-directory-input"]', secondSpecDir)
  await page.click('[data-testid="spec-save-button"]')
  await page.waitForFunction(
    (title) =>
      Array.from(document.querySelectorAll('[data-testid="spec-item"]')).some(
        (item) =>
          item.getAttribute('aria-current') === 'true' && item.textContent?.includes(title)
      ),
    specTitleB
  )
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="file-item"]').length === 2
  )
  await page.waitForSelector('[data-testid="reader-content"]')
  assert.equal((await page.textContent('[data-testid="reader-file-path"]'))?.trim(), 'a.md')
  assert.match((await page.textContent('[data-testid="reader-content"]')) ?? '', /通知中心说明/)
  assert.equal(await page.$$eval('[data-testid="history-item"]', (items) => items.length), 0)
  await selectSpecByTitle(specTitleA)
  await page.waitForFunction(
    () =>
      document.querySelectorAll('[data-testid="history-item"]').length === 1 &&
      document.querySelectorAll('[data-testid="file-item"]').length === 4 &&
      !document.querySelector('[data-testid="reader-content"]') &&
      !document.querySelector('[data-testid="reader-model-name"]'),
    undefined,
    { timeout: 8_000 }
  )
  await page.waitForSelector('text=欢迎使用 OpenSpec智能解读')
  assert.equal(
    await page.$('[data-testid="reader-content"]'),
    null,
    '再次进入 A 应恢复其空工作区而不是重新自动打开'
  )
  await page.click('[data-testid="history-item"]')
  await page.waitForSelector('[data-testid="reader-model-name"]')
  await page.waitForSelector('[data-testid="reader-content"]')
  assert.equal(await page.$('[data-testid="reader-file-path"]'), null)
  assert.equal((await page.textContent('[data-testid="reader-model-name"]'))?.trim(), 'Mock 主力')
  assert.match(
    (await page.textContent('[data-testid="reader-created-at"]'))?.trim() ?? '',
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/
  )
  assert.match((await page.textContent('[data-testid="reader-content"]')) ?? '', /OpenSpec 智能解读/)
  assert.ok(await page.$('[data-testid="export-pdf-button"]'), '自动打开解读后应可导出 PDF')

  console.log('9.3 并发生成、切回生成中 Spec 看实时内容、独立停止')
  await clearToasts()
  await selectSpecByTitle(specTitleB)
  await page.waitForFunction(
    () => document.querySelector('[data-testid="reader-file-path"]')?.textContent?.trim() === 'a.md'
  )
  await page.waitForSelector('text=还没有解读记录')
  assert.equal(await page.isDisabled('[data-testid="generate-button"]'), false)
  assert.equal(await page.$('[data-testid="stop-button"]'), null)
  await page.click('[data-testid="generate-button"]')
  await page.waitForSelector('[data-testid="stop-button"]', { timeout: 5000 })
  assert.equal(await page.isDisabled('[data-testid="generate-button"]'), true)
  assert.equal(await page.$$eval('[data-testid="history-item"]', (items) => items.length), 0)

  await selectSpecByTitle(specTitleA)
  await page.waitForSelector('[data-testid="reader-model-name"]')
  await page.waitForFunction(() => !document.querySelector('[data-testid="stop-button"]'))
  assert.equal(await page.isDisabled('[data-testid="generate-button"]'), false)
  assert.equal(await page.$('[data-testid="live-item"]'), null)

  delayMs = 60
  await page.click('[data-testid="generate-button"]')
  await page.waitForSelector('[data-testid="stop-button"]', { timeout: 5000 })
  assert.equal(await page.isDisabled('[data-testid="generate-button"]'), true)
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="history-item"]').length === 2,
    undefined,
    { timeout: 15_000 }
  )
  await page.waitForFunction(() => !document.querySelector('[data-testid="stop-button"]'))
  await page.waitForSelector('[data-testid="reader-model-name"]')
  assert.equal(await page.isDisabled('[data-testid="generate-button"]'), false)
  assert.equal(readJson(join(dataDir, 'interpretations', 'index.json')).length, 2)

  await selectSpecByTitle(specTitleB)
  await page.waitForSelector('[data-testid="live-content"]')
  await page.waitForSelector('[data-testid="stop-button"]')
  await page.waitForSelector('[data-testid="live-item"]')
  await page.waitForFunction(
    () => (document.querySelector('[data-testid="live-content"]')?.textContent ?? '').trim().length > 0
  )
  assert.match((await page.locator('main').textContent()) ?? '', /正在生成智能解读/)
  assert.ok(await page.$('[data-testid="live-item"]'))

  await page.click('[data-testid="stop-button"]')
  await page.waitForFunction(() => !document.querySelector('[data-testid="stop-button"]'), undefined, {
    timeout: 10_000
  })
  await page.waitForFunction(
    () =>
      Array.from(document.querySelectorAll('[role="status"]')).some((node) =>
        node.textContent?.includes('已停止生成')
      ),
    undefined,
    { timeout: 5000 }
  )
  await page.waitForSelector('text=欢迎使用 OpenSpec智能解读')
  await page.waitForFunction(() => !document.querySelector('[data-testid="live-item"]'))
  const secondSpecId = await specIdByTitle(specTitleB)
  assert.ok(secondSpecId)
  const indexAfterStop = readJson(join(dataDir, 'interpretations', 'index.json'))
  assert.equal(indexAfterStop.length, 2)
  assert.equal(indexAfterStop.filter((record) => record.specId === secondSpecId).length, 0)
  assert.equal(readdirSync(mdFilesDir).filter((name) => name.endsWith('.md')).length, 2)

  console.log('9.4 后台完成仅标未读；选中后清除未读并自动打开最新解读')
  await selectSpecByTitle(specTitleA)
  await page.waitForSelector('[data-testid="reader-model-name"]')
  await selectSpecByTitle(specTitleB)
  await page.waitForFunction(
    () =>
      document.querySelectorAll('[data-testid="file-item"]').length === 2 &&
      document.querySelectorAll('[data-testid="history-item"]').length === 0 &&
      !document.querySelector('[data-testid="reader-content"]') &&
      !document.querySelector('[data-testid="reader-file-path"]') &&
      !document.querySelector('[data-testid="reader-model-name"]'),
    undefined,
    { timeout: 8_000 }
  )
  await page.waitForSelector('text=欢迎使用 OpenSpec智能解读')
  assert.equal(
    await page.$('[data-testid="reader-content"]'),
    null,
    'B 停止生成后再次进入应恢复为空工作区'
  )
  await page.waitForSelector('text=还没有解读记录')
  await clearToasts()
  await page.click('[data-testid="generate-button"]')
  await page.waitForSelector('[data-testid="stop-button"]', { timeout: 5000 })
  await selectSpecByTitle(specTitleA)
  await page.waitForSelector('[data-testid="reader-model-name"]')
  await page.waitForFunction(
    (specId) =>
      Boolean(
        document.querySelector(
          `[data-testid="spec-item"][data-spec-id="${specId}"] [data-testid="spec-unread-dot"]`
        )
      ),
    secondSpecId,
    { timeout: 15_000 }
  )
  assert.equal(await page.$('[data-testid="reader-file-path"]'), null)
  assert.equal((await page.textContent('[data-testid="reader-model-name"]'))?.trim(), 'Mock 主力')
  await waitHistoryCount(2)
  assert.equal(await page.$$eval('[data-testid="history-item"]', (items) => items.length), 2)
  const backgroundToasts = await page.$$eval('[role="status"]', (nodes) =>
    nodes.map((node) => node.textContent ?? '')
  )
  assert.equal(
    backgroundToasts.some((text) => text.includes('智能解读已生成')),
    false,
    '后台 Spec 生成成功不应弹出成功 Toast'
  )
  const indexAfterBackground = readJson(join(dataDir, 'interpretations', 'index.json'))
  assert.equal(indexAfterBackground.length, 3)
  const secondRecord = indexAfterBackground.find((record) => record.specId === secondSpecId)
  assert.ok(secondRecord, '后台生成应保存解读记录')
  assert.equal(readdirSync(mdFilesDir).filter((name) => name.endsWith('.md')).length, 3)

  await selectSpecByTitle(specTitleB)
  await page.waitForFunction(
    (specId) =>
      !document.querySelector(
        `[data-testid="spec-item"][data-spec-id="${specId}"] [data-testid="spec-unread-dot"]`
      ),
    secondSpecId
  )
  await page.waitForSelector('[data-testid="reader-model-name"]')
  await page.waitForSelector('[data-testid="reader-content"]')
  assert.equal((await page.textContent('[data-testid="reader-model-name"]'))?.trim(), 'Mock 主力')
  assert.match(
    (await page.textContent('[data-testid="reader-created-at"]'))?.trim() ?? '',
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/
  )
  assert.match((await page.textContent('[data-testid="reader-content"]')) ?? '', /OpenSpec 智能解读/)
  await waitHistoryCount(1)
  assert.equal(await page.$$eval('[data-testid="history-item"]', (items) => items.length), 1)
  const onlyHistoryId = await page.getAttribute('[data-testid="history-item"]', 'data-record-id')
  assert.equal(onlyHistoryId, secondRecord.id)
  assert.ok(await page.$('[data-testid="export-pdf-button"]'))
  assert.equal(await page.$('[data-testid="stop-button"]'), null)
  assert.equal(await page.isDisabled('[data-testid="generate-button"]'), false)

  console.log('9.5 阅读区选中栏位与按 Spec 独立工作区')

  const leftPaneSelector = '[data-testid="reader-pane-left"]'
  const rightPaneSelector = '[data-testid="reader-pane-right"]'
  const paneSelected = (selector) => page.getAttribute(selector, 'data-selected')
  const selectedHistoryIds = () =>
    page.$$eval('[data-testid="history-item"]', (items) =>
      items
        .filter((item) => item.className.includes('bg-indigo-50'))
        .map((item) => item.getAttribute('data-record-id'))
    )
  const fileHighlighted = (relativePath) =>
    page.$eval(
      `[data-testid="file-item"][data-relative-path="${relativePath}"]`,
      (element) => element.className.includes('bg-indigo-50')
    )
  const waitPaneFile = (selector, relativePath) =>
    page.waitForFunction(
      ({ pane, path }) =>
        document.querySelector(`${pane} [data-testid="reader-file-path"]`)?.textContent?.trim() ===
        path,
      { pane: selector, path: relativePath }
    )
  const waitPaneRecord = (selector) =>
    page.waitForFunction(
      (pane) =>
        Boolean(
          document.querySelector(
            `${pane} [data-testid="reader-model-name"]`
          ) &&
            document.querySelector(`${pane} [data-testid="reader-content"]`) &&
            !document.querySelector(`${pane} [data-testid="live-content"]`)
        ),
      selector
    )
  const waitPaneScrollable = (selector) =>
    page.waitForFunction(
      (target) => {
        const element = document.querySelector(target)
        return element instanceof HTMLElement && element.scrollHeight > element.clientHeight + 200
      },
      selector
    )

  // A. 拆分默认选中右栏
  await waitHistoryCount(1)
  await waitFileListed('specs/notify/spec.md')
  await page.click('[data-testid="reader-split-button"]')
  await page.waitForSelector(rightPaneSelector)
  await page.waitForSelector('[data-testid="reader-right-empty"]')
  assert.equal(await paneSelected(leftPaneSelector), 'false')
  assert.equal(await paneSelected(rightPaneSelector), 'true')
  assert.match(
    (await page.textContent('[data-testid="reader-right-empty"]')) ?? '',
    /当前已选中此栏/
  )
  assert.equal(await page.$('[data-testid="reader-split-button"]'), null)
  assert.ok(await page.$('[data-testid="reader-close-left"]'))
  assert.ok(await page.$('[data-testid="reader-close-right"]'))
  const [paneLeftBox, paneRightBox] = await Promise.all([
    page.locator(leftPaneSelector).boundingBox(),
    page.locator(rightPaneSelector).boundingBox()
  ])
  assert.ok(paneLeftBox && paneRightBox)
  assert.ok(Math.abs(paneLeftBox.width - paneRightBox.width) <= 1.5)
  const splitScreenshotPath = join(screenshotDir, 'split-selection.png')
  await page.screenshot({ path: splitScreenshotPath })

  // B. 点击左栏选中：边框状态与中栏高亮跟随
  const bRecordId = await page.getAttribute('[data-testid="history-item"]', 'data-record-id')
  assert.ok(bRecordId)
  await page.click(`${leftPaneSelector} [data-testid="reader-created-at"]`)
  assert.equal(await paneSelected(leftPaneSelector), 'true')
  assert.equal(await paneSelected(rightPaneSelector), 'false')
  assert.match(
    (await page.textContent('[data-testid="reader-right-empty"]')) ?? '',
    /点击此栏选中后/
  )
  assert.deepEqual(await selectedHistoryIds(), [bRecordId])

  // C. 选中左栏打开文件/记录只更新左栏
  await page.click('[data-testid="file-item"][data-relative-path="specs/notify/spec.md"]')
  await waitPaneFile(leftPaneSelector, 'specs/notify/spec.md')
  assert.ok(await page.$(`${rightPaneSelector} [data-testid="reader-right-empty"]`))
  assert.equal(await fileHighlighted('specs/notify/spec.md'), true)
  assert.deepEqual(await selectedHistoryIds(), [])

  await page.click(`[data-testid="history-item"][data-record-id="${bRecordId}"]`)
  await waitPaneRecord(leftPaneSelector)
  assert.ok(await page.$(`${rightPaneSelector} [data-testid="reader-right-empty"]`))
  assert.deepEqual(await selectedHistoryIds(), [bRecordId])
  const leftScrollSelector = `${leftPaneSelector} [data-testid="reader-scroll"]`
  const rightScrollSelector = `${rightPaneSelector} [data-testid="reader-scroll"]`
  await page.waitForFunction(
    (selector) => {
      const element = document.querySelector(selector)
      return element instanceof HTMLElement && element.scrollHeight > element.clientHeight + 200
    },
    leftScrollSelector
  )
  await page.$eval(leftScrollSelector, (element) => {
    element.scrollTop = 120
  })
  const leftScrollTop = await page.$eval(leftScrollSelector, (element) => element.scrollTop)
  assert.ok(leftScrollTop > 0)

  // D. 点击右栏选中并独立打开/滚动
  await page.click('[data-testid="reader-right-empty"]')
  assert.equal(await paneSelected(leftPaneSelector), 'false')
  assert.equal(await paneSelected(rightPaneSelector), 'true')
  assert.deepEqual(await selectedHistoryIds(), [])

  await page.click('[data-testid="file-item"][data-relative-path="a.md"]')
  await waitPaneFile(rightPaneSelector, 'a.md')
  assert.equal(await fileHighlighted('a.md'), true)
  await page.waitForFunction(
    (selector) => {
      const element = document.querySelector(selector)
      return element instanceof HTMLElement && element.scrollTop === 0
    },
    rightScrollSelector
  )
  assert.equal(
    await page.$eval(leftScrollSelector, (element) => element.scrollTop),
    leftScrollTop,
    '右栏打开文件不应影响左侧滚动'
  )
  await waitPaneRecord(leftPaneSelector)

  await page.click(`[data-testid="history-item"][data-record-id="${bRecordId}"]`)
  await waitPaneRecord(rightPaneSelector)
  await waitPaneScrollable(rightScrollSelector)
  await page.$eval(rightScrollSelector, (element) => {
    element.scrollTop = 180
  })
  const rightScrollTop = await page.$eval(rightScrollSelector, (element) => element.scrollTop)
  assert.ok(rightScrollTop > 0)
  assert.equal(
    await page.$eval(leftScrollSelector, (element) => element.scrollTop),
    leftScrollTop,
    '右栏滚动不应影响左栏'
  )
  await page.click('[data-testid="file-item"][data-relative-path="a.md"]')
  await waitPaneFile(rightPaneSelector, 'a.md')
  await page.waitForFunction(
    (selector) => {
      const element = document.querySelector(selector)
      return element instanceof HTMLElement && element.scrollTop === 0
    },
    rightScrollSelector
  )
  assert.equal(await page.$eval(leftScrollSelector, (element) => element.scrollTop), leftScrollTop)

  // E. 关闭任意一栏回到单栏并清除选中；再次拆分重新选中右栏
  await page.click('[data-testid="reader-close-right"]')
  await page.waitForFunction(() => !document.querySelector('[data-testid="reader-pane-right"]'))
  await waitPaneRecord(leftPaneSelector)
  const leftPaneFullBox = await page.locator(leftPaneSelector).boundingBox()
  assert.ok(
    leftPaneFullBox && leftPaneFullBox.width > paneLeftBox.width + 100,
    '关闭右栏后左栏应占满'
  )
  assert.equal(await page.$('[data-testid="reader-close-right"]'), null)
  assert.equal(await paneSelected(leftPaneSelector), 'false')
  assert.equal(await page.$('[data-testid="reader-close-left"]'), null)
  assert.ok(await page.$('[data-testid="reader-split-button"]'))
  assert.deepEqual(await selectedHistoryIds(), [bRecordId])

  await page.click('[data-testid="reader-split-button"]')
  await page.waitForSelector('[data-testid="reader-right-empty"]')
  assert.equal(await paneSelected(rightPaneSelector), 'true')
  await page.click('[data-testid="file-item"][data-relative-path="a.md"]')
  await waitPaneFile(rightPaneSelector, 'a.md')
  await page.click(`${leftPaneSelector} [data-testid="reader-created-at"]`)
  await page.click('[data-testid="reader-close-left"]')
  await page.waitForFunction(() => !document.querySelector('[data-testid="reader-pane-right"]'))
  await waitPaneFile(leftPaneSelector, 'a.md')
  assert.equal(await fileHighlighted('a.md'), true)
  assert.equal(await paneSelected(leftPaneSelector), 'false')
  assert.equal(await page.$('[data-testid="reader-close-left"]'), null)
  assert.equal(await page.$('[data-testid="reader-close-right"]'), null)
  assert.ok(await page.$('[data-testid="reader-split-button"]'))

  // 为 B 建立拆分状态：左 a.md、右 notify 规范、选中左栏
  await page.click('[data-testid="reader-split-button"]')
  await page.waitForSelector('[data-testid="reader-right-empty"]')
  await page.click('[data-testid="file-item"][data-relative-path="specs/notify/spec.md"]')
  await waitPaneFile(rightPaneSelector, 'specs/notify/spec.md')
  await page.click(`${leftPaneSelector} [data-testid="reader-file-path"]`)
  assert.equal(await paneSelected(leftPaneSelector), 'true')
  assert.equal(await fileHighlighted('a.md'), true)

  // F. 切换 Spec 恢复各自工作区（拆分、内容、选中栏）
  await selectSpecByTitle(specTitleA)
  await page.waitForFunction(() => !document.querySelector('[data-testid="reader-pane-right"]'))
  await waitPaneRecord(leftPaneSelector)
  assert.equal(await paneSelected(leftPaneSelector), 'false')
  await waitFileListed('design.md')
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="history-item"]').length === 2
  )
  const aHistoryIds = await page.$$eval('[data-testid="history-item"]', (items) =>
    items.map((item) => item.getAttribute('data-record-id'))
  )
  assert.deepEqual(await selectedHistoryIds(), [aHistoryIds[0]])

  await page.click('[data-testid="reader-split-button"]')
  await page.waitForSelector('[data-testid="reader-right-empty"]')
  await page.click('[data-testid="file-item"][data-relative-path="design.md"]')
  await waitPaneFile(rightPaneSelector, 'design.md')
  await page.click(`${leftPaneSelector} [data-testid="reader-created-at"]`)
  assert.equal(await paneSelected(leftPaneSelector), 'true')
  await page.click(`[data-testid="history-item"][data-record-id="${aHistoryIds[0]}"]`)
  await waitPaneRecord(leftPaneSelector)
  assert.equal(await fileHighlighted('design.md'), false)
  assert.deepEqual(await selectedHistoryIds(), [aHistoryIds[0]])
  await waitPaneScrollable(leftScrollSelector)
  await page.$eval(leftScrollSelector, (element) => {
    element.scrollTop = 150
  })
  assert.ok((await page.$eval(leftScrollSelector, (element) => element.scrollTop)) > 0)

  await selectSpecByTitle(specTitleB)
  await waitPaneFile(leftPaneSelector, 'a.md')
  await waitPaneFile(rightPaneSelector, 'specs/notify/spec.md')
  await waitFileListed('a.md')
  assert.equal(await paneSelected(leftPaneSelector), 'true')
  assert.equal(await paneSelected(rightPaneSelector), 'false')
  assert.equal(await fileHighlighted('a.md'), true)
  await page.click(`${rightPaneSelector} [data-testid="reader-file-path"]`)
  assert.equal(await paneSelected(rightPaneSelector), 'true')
  assert.equal(await fileHighlighted('specs/notify/spec.md'), true)

  await selectSpecByTitle(specTitleA)
  await waitPaneFile(rightPaneSelector, 'design.md')
  await waitPaneRecord(leftPaneSelector)
  assert.equal(await paneSelected(leftPaneSelector), 'true')
  await waitFileListed('specs/access-control/spec.md')
  assert.equal(await fileHighlighted('specs/access-control/spec.md'), false)
  await page.waitForFunction(
    (selector) => {
      const element = document.querySelector(selector)
      return element instanceof HTMLElement && element.scrollTop === 0
    },
    leftScrollSelector
  )

  await selectSpecByTitle(specTitleB)
  await waitPaneFile(leftPaneSelector, 'a.md')
  await waitPaneFile(rightPaneSelector, 'specs/notify/spec.md')
  await waitFileListed('specs/notify/spec.md')
  assert.equal(await paneSelected(rightPaneSelector), 'true')
  assert.equal(await fileHighlighted('specs/notify/spec.md'), true)

  // G. 删除选中栏正在查看的记录：栏位清空但保持选中
  await selectSpecByTitle(specTitleA)
  await waitPaneRecord(leftPaneSelector)
  assert.equal(await paneSelected(leftPaneSelector), 'true')
  await waitHistoryCount(2)
  assert.deepEqual(await selectedHistoryIds(), [aHistoryIds[0]])
  const recordToDelete = page.locator(
    `[data-testid="history-item"][data-record-id="${aHistoryIds[0]}"]`
  )
  await recordToDelete.hover()
  await recordToDelete.locator('[data-testid="delete-record-button"]').click()
  await page.waitForFunction(() =>
    document.querySelector('[role="dialog"]')?.textContent?.includes('删除解读记录')
  )
  await page.locator('[role="dialog"]').getByRole('button', { name: '删除', exact: true }).click()
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="history-item"]').length === 1
  )
  await page.waitForSelector(`${leftPaneSelector} [data-testid="reader-left-empty"]`)
  assert.equal(await paneSelected(leftPaneSelector), 'true')
  assert.equal(await paneSelected(rightPaneSelector), 'false')
  await waitPaneFile(rightPaneSelector, 'design.md')
  assert.deepEqual(await selectedHistoryIds(), [])
  assert.ok(await page.$('[data-testid="reader-close-left"]'))

  await page.click('[data-testid="history-item"]')
  await waitPaneRecord(leftPaneSelector)
  assert.deepEqual(await selectedHistoryIds(), [aHistoryIds[1]], '应只显示剩余的解读记录')

  // H. 编辑保存重置该 Spec 工作区并重新自动打开
  await selectSpecByTitle(specTitleB)
  await waitPaneFile(leftPaneSelector, 'a.md')
  const specBItem = page.locator('[data-testid="spec-item"]', { hasText: specTitleB })
  await specBItem.hover()
  await specBItem.locator('[data-testid="edit-spec"]').click()
  await page.waitForSelector('[data-testid="spec-save-button"]')
  await page.click('[data-testid="spec-save-button"]')
  await page.waitForSelector('text=已保存 Spec 修改')
  await page.waitForFunction(() => !document.querySelector('[data-testid="reader-pane-right"]'))
  await waitPaneRecord(leftPaneSelector)
  assert.ok(await page.$('[data-testid="reader-split-button"]'))
  await waitHistoryCount(1)
  assert.deepEqual(await selectedHistoryIds(), [bRecordId])

  // I. 删除当前 Spec 落到下一个 Spec，其他 Spec 工作区不受影响
  await selectSpecByTitle(specTitleA)
  await waitPaneFile(rightPaneSelector, 'design.md')
  await waitPaneRecord(leftPaneSelector)
  const specAItem = page.locator('[data-testid="spec-item"]', { hasText: specTitleA })
  await specAItem.hover()
  await specAItem.locator('[data-testid="delete-spec"]').click()
  await page.waitForFunction(() =>
    document.querySelector('[role="dialog"]')?.textContent?.includes('删除 Spec')
  )
  await page.locator('[role="dialog"]').getByRole('button', { name: '删除', exact: true }).click()
  await page.waitForSelector('text=欢迎使用 OpenSpec智能解读')
  assert.equal(await page.$('[data-testid="reader-pane-right"]'), null)
  assert.equal(await page.$('[data-testid="reader-left-empty"]'), null)
  assert.equal(await page.$('[data-testid="reader-content"]'), null)

  await selectSpecByTitle(specTitleB)
  await waitPaneRecord(leftPaneSelector)
  assert.equal(await page.$('[data-testid="reader-pane-right"]'), null)
  await waitHistoryCount(1)
  assert.deepEqual(await selectedHistoryIds(), [bRecordId])

  console.log('10. 校验原始 Spec 目录未被修改、控制台无报错')
  assert.deepEqual(snapshotDir(specDir), specSnapshotBefore)
  assert.deepEqual(snapshotDir(secondSpecDir), secondSpecSnapshotBefore)
  assert.deepEqual(snapshotDir(emptySpecDir), emptySpecSnapshotBefore)
  assert.deepEqual(consoleErrors, [])

  console.log('E2E smoke test passed.')
  success = true
} catch (error) {
  if (electronApp) {
    try {
      const pages = electronApp.windows()
      if (pages[0]) {
        await pages[0].screenshot({ path: join(tmpdir(), 'openspec-reader-e2e-failure.png') })
      }
    } catch {
      // ignore
    }
  }
  console.error('E2E smoke test failed:', error)
  process.exitCode = 1
} finally {
  clearTimeout(watchdog)
  if (electronApp) {
    try {
      await Promise.race([
        electronApp.close(),
        delay(5000).then(() => {
          electronApp?.process().kill('SIGKILL')
        })
      ])
    } catch {
      // ignore
    }
  }
  await new Promise((resolveClose) => server.close(resolveClose))
  if (success && !keepTemp) {
    rmSync(tempRoot, { recursive: true, force: true })
  } else {
    console.error(`E2E temp directory kept at: ${tempRoot}`)
  }
}
