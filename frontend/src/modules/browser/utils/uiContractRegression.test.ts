import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const UTILS_DIR = path.dirname(fileURLToPath(import.meta.url))
const FRONTEND_SRC_DIR = path.resolve(UTILS_DIR, '../../..')

function readSrc(relativePath: string): string {
  return fs.readFileSync(path.join(FRONTEND_SRC_DIR, relativePath), 'utf8')
}

function parseSource(relativePath: string, content = readSrc(relativePath)): ts.SourceFile {
  const kind = relativePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  return ts.createSourceFile(relativePath, content, ts.ScriptTarget.Latest, true, kind)
}

function walkFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...walkFiles(fullPath))
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(fullPath)
    }
  }
  return out
}

function visitAst(node: ts.Node, visitor: (node: ts.Node) => void): void {
  visitor(node)
  ts.forEachChild(node, (child) => visitAst(child, visitor))
}

function getTagName(tagName: ts.JsxTagNameExpression): string {
  return tagName.getText()
}

function getJsxAttributes(element: ts.JsxOpeningLikeElement): ts.JsxAttribute[] {
  return element.attributes.properties.filter(ts.isJsxAttribute)
}

function getStringAttributeValue(element: ts.JsxOpeningLikeElement, name: string): string | null {
  for (const attr of getJsxAttributes(element)) {
    if (attr.name.getText() !== name || !attr.initializer) continue
    if (ts.isStringLiteral(attr.initializer)) return attr.initializer.text
    if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression && ts.isStringLiteral(attr.initializer.expression)) {
      return attr.initializer.expression.text
    }
  }
  return null
}

function hasAttribute(element: ts.JsxOpeningLikeElement, name: string): boolean {
  return getJsxAttributes(element).some((attr) => attr.name.getText() === name)
}

function getNumericAttributeValue(element: ts.JsxOpeningLikeElement, name: string): number | null {
  for (const attr of getJsxAttributes(element)) {
    if (attr.name.getText() !== name || !attr.initializer) continue
    if (ts.isStringLiteral(attr.initializer)) {
      const parsed = Number.parseFloat(attr.initializer.text)
      return Number.isFinite(parsed) ? parsed : null
    }
    if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression && ts.isNumericLiteral(attr.initializer.expression)) {
      const parsed = Number.parseFloat(attr.initializer.expression.text)
      return Number.isFinite(parsed) ? parsed : null
    }
  }
  return null
}

function hasAncestorTag(node: ts.Node, tagNames: Set<string>): boolean {
  let current: ts.Node | undefined = node.parent
  while (current) {
    if (ts.isJsxElement(current)) {
      const name = getTagName(current.openingElement.tagName)
      if (tagNames.has(name)) return true
    }
    current = current.parent
  }
  return false
}

function collectJsxElementsByTag(root: ts.Node, tagNames: Set<string>): ts.JsxOpeningLikeElement[] {
  const results: ts.JsxOpeningLikeElement[] = []
  visitAst(root, (node) => {
    if (ts.isJsxElement(node) && tagNames.has(getTagName(node.openingElement.tagName))) {
      results.push(node.openingElement)
    } else if (ts.isJsxSelfClosingElement(node) && tagNames.has(getTagName(node.tagName))) {
      results.push(node)
    }
  })
  return results
}

function hasVisibleTextChild(jsxElement: ts.JsxElement): boolean {
  for (const child of jsxElement.children) {
    if (ts.isJsxText(child) && child.getText().trim().length > 0) {
      return true
    }
    if (ts.isJsxExpression(child) && child.expression) {
      if (ts.isStringLiteral(child.expression) && child.expression.text.trim().length > 0) {
        return true
      }
      if (ts.isConditionalExpression(child.expression)) {
        const { whenTrue, whenFalse } = child.expression
        if ((ts.isStringLiteral(whenTrue) && whenTrue.text.trim().length > 0)
          || (ts.isStringLiteral(whenFalse) && whenFalse.text.trim().length > 0)) {
          return true
        }
      }
    }
  }
  return false
}

function isIconOnlyButtonElement(opening: ts.JsxOpeningLikeElement): boolean {
  const tagName = getTagName(opening.tagName)
  if (tagName !== 'button' && tagName !== 'Button') return false
  if (tagName === 'Button') {
    const size = getStringAttributeValue(opening, 'size')
    if (size && size.startsWith('icon')) return true
  }
  if (!ts.isJsxElement(opening.parent)) return false
  if (hasVisibleTextChild(opening.parent)) return false
  const children = opening.parent.children
  const hasNonJsxExpression = children.some(
    (child) => ts.isJsxExpression(child) && child.expression && !child.expression.getText().includes('<'),
  )
  if (hasNonJsxExpression) return false
  return children.some(
    (child) =>
      ts.isJsxElement(child)
      || ts.isJsxSelfClosingElement(child)
      || (ts.isJsxExpression(child) && child.expression && /<(?:[A-Z][A-Za-z0-9]*|img|svg)\b/.test(child.expression.getText())),
  )
}

function findColumnObject(sourceFile: ts.SourceFile, columnKey: string): ts.ObjectLiteralExpression | null {
  let matched: ts.ObjectLiteralExpression | null = null
  visitAst(sourceFile, (node) => {
    if (matched || !ts.isObjectLiteralExpression(node)) return
    for (const prop of node.properties) {
      if (
        ts.isPropertyAssignment(prop)
        && prop.name.getText() === 'key'
        && ts.isStringLiteral(prop.initializer)
        && prop.initializer.text === columnKey
      ) {
        matched = node
        return
      }
    }
  })
  return matched
}

function getColumnNumericWidth(columnObj: ts.ObjectLiteralExpression): number | null {
  for (const prop of columnObj.properties) {
    if (!ts.isPropertyAssignment(prop) || prop.name.getText() !== 'width') continue
    if (ts.isNumericLiteral(prop.initializer)) {
      return Number.parseFloat(prop.initializer.text)
    }
    if (ts.isStringLiteral(prop.initializer)) {
      const parsed = Number.parseFloat(prop.initializer.text)
      return Number.isFinite(parsed) ? parsed : null
    }
  }
  return null
}

function findFunctionNodeByName(sourceFile: ts.SourceFile, name: string): ts.Node | null {
  let found: ts.Node | null = null
  visitAst(sourceFile, (node) => {
    if (found) return
    if (ts.isVariableDeclaration(node) && node.name.getText() === name && node.initializer) {
      found = node.initializer
    } else if (ts.isFunctionDeclaration(node) && node.name?.getText() === name) {
      found = node
    }
  })
  return found
}

// ─── R1: 图标语义与纯图标操作按钮 Tooltip + aria-label 契约 ────────────────────

test('R1: ProxyPoolChainsCard uses HeartPulse for speedtest and Radar for exit IP detection', () => {
  const file = 'modules/browser/pages/proxyPool/ProxyPoolChainsCard.tsx'
  const sourceFile = parseSource(file)
  const actionsCol = findColumnObject(sourceFile, 'actions')
  assert.ok(actionsCol, `${file} should define an actions column`)

  const buttons = collectJsxElementsByTag(actionsCol, new Set(['Button']))
  const speedtestBtn = buttons.find((b) => {
    const parentText = ts.isJsxElement(b.parent) ? b.parent.getText() : b.getText()
    return parentText.includes('onTestOne')
  })
  const exitIpBtn = buttons.find((b) => {
    const parentText = ts.isJsxElement(b.parent) ? b.parent.getText() : b.getText()
    return parentText.includes('onCheckOneIPHealth')
  })

  assert.ok(speedtestBtn, 'ProxyPoolChainsCard actions should include speedtest button (onTestOne)')
  assert.ok(exitIpBtn, 'ProxyPoolChainsCard actions should include exit IP button (onCheckOneIPHealth)')

  const speedtestIcons = collectJsxElementsByTag(speedtestBtn.parent, new Set(['HeartPulse', 'Wifi', 'Radar']))
    .map((el) => getTagName(el.tagName))
  const exitIpIcons = collectJsxElementsByTag(exitIpBtn.parent, new Set(['HeartPulse', 'Wifi', 'Radar']))
    .map((el) => getTagName(el.tagName))

  assert.ok(speedtestIcons.includes('HeartPulse'), 'speedtest button must use HeartPulse icon')
  assert.ok(!speedtestIcons.includes('Wifi'), 'speedtest button must NOT use Wifi icon')
  assert.ok(exitIpIcons.includes('Radar'), 'exit IP button must use Radar icon')
  assert.ok(!exitIpIcons.includes('HeartPulse'), 'exit IP button must NOT use HeartPulse icon')
})

test('R1: Plan A restrained Tooltip and aria-label contract across audited modules', () => {
  const ariaFiles = [
    'shared/components/Modal.tsx',
    'shared/components/Alert.tsx',
    'shared/components/Toast.tsx',
    'modules/browser/components/KeywordsModal.tsx',
    'modules/browser/components/TagInput.tsx',
    'modules/browser/pages/proxyPool/ProxyPoolChainsCard.tsx',
    'modules/browser/pages/proxyPool/ProxyPoolTableCard.tsx',
    'modules/browser/components/BrowserProfilesPanel.tsx',
    'shared/layout/Sidebar.tsx',
  ]

  const tooltipRequiredFiles = [
    'modules/browser/pages/proxyPool/ProxyPoolChainsCard.tsx',
    'modules/browser/pages/proxyPool/ProxyPoolTableCard.tsx',
    'modules/browser/components/BrowserProfilesPanel.tsx',
  ]

  const noTooltipFiles = [
    'shared/components/Modal.tsx',
    'shared/components/Alert.tsx',
    'shared/components/Toast.tsx',
    'modules/browser/components/KeywordsModal.tsx',
    'modules/browser/components/TagInput.tsx',
  ]

  const violations: string[] = []
  const tooltipTagNames = new Set(['Tooltip'])

  for (const file of ariaFiles) {
    const sourceFile = parseSource(file)
    const buttons = collectJsxElementsByTag(sourceFile, new Set(['button', 'Button']))
    const iconButtons = buttons.filter(isIconOnlyButtonElement)

    assert.ok(iconButtons.length > 0, `${file} should contain at least one audited icon-only button`)

    for (const btn of iconButtons) {
      const line = sourceFile.getLineAndCharacterOfPosition(btn.getStart(sourceFile)).line + 1
      if (!hasAttribute(btn, 'aria-label')) {
        violations.push(`${file}:${line} missing aria-label`)
      }
      if (tooltipRequiredFiles.includes(file) && !hasAncestorTag(btn, tooltipTagNames)) {
        violations.push(`${file}:${line} missing <Tooltip>`)
      }
    }
  }

  for (const file of noTooltipFiles) {
    const sourceFile = parseSource(file)
    const tooltips = collectJsxElementsByTag(sourceFile, tooltipTagNames)
    if (tooltips.length > 0) {
      violations.push(`${file} must not wrap self-evident controls in <Tooltip>`)
    }
  }

  // Sidebar: collapsed-only nav <Link> items, quick launch button, and footer triggers use <Tooltip>,
  // while logo / collapse / expand buttons do NOT use <Tooltip>.
  const sidebarFile = 'shared/layout/Sidebar.tsx'
  const sidebarAst = parseSource(sidebarFile)
  const sidebarLinks = collectJsxElementsByTag(sidebarAst, new Set(['Link']))
  for (const link of sidebarLinks) {
    const line = sidebarAst.getLineAndCharacterOfPosition(link.getStart(sidebarAst)).line + 1
    const hasTooltip = hasAncestorTag(link, tooltipTagNames)
    const hasAriaLabel = hasAttribute(link, 'aria-label')
    if (!hasTooltip || !hasAriaLabel) {
      violations.push(`${sidebarFile}:${line} <Link> (Tooltip=${hasTooltip}, aria-label=${hasAriaLabel})`)
    }
  }
  const sidebarButtons = collectJsxElementsByTag(sidebarAst, new Set(['button']))
  const quickLaunchBtn = sidebarButtons.find((btn) => getStringAttributeValue(btn, 'aria-label') === '快速启动')
  assert.ok(quickLaunchBtn && hasAncestorTag(quickLaunchBtn, tooltipTagNames), 'Sidebar quick launch must keep collapsed-only <Tooltip>')
  const updateBtn = sidebarButtons.find((btn) => getStringAttributeValue(btn, 'aria-label') === '检查更新')
  assert.ok(updateBtn && hasAncestorTag(updateBtn, tooltipTagNames), 'Sidebar update button must keep collapsed-only <Tooltip>')
  for (const label of ['应用图标，展开侧边栏', '收起侧边栏', '展开侧边栏']) {
    const btn = sidebarButtons.find((b) => getStringAttributeValue(b, 'aria-label') === label)
    assert.ok(btn, `Sidebar should define button with aria-label="${label}"`)
    if (hasAncestorTag(btn, tooltipTagNames)) {
      violations.push(`${sidebarFile} button "${label}" must not use <Tooltip>`)
    }
  }

  // App.tsx TooltipProvider enforces delayDuration >= 500 and disableHoverableContent
  const appAst = parseSource('App.tsx')
  const providers = collectJsxElementsByTag(appAst, new Set(['TooltipProvider']))
  assert.equal(providers.length, 1, 'App.tsx must render one <TooltipProvider>')
  const delayDuration = getNumericAttributeValue(providers[0], 'delayDuration')
  assert.ok(delayDuration !== null && delayDuration >= 500, `App.tsx TooltipProvider delayDuration (${delayDuration}) must be >= 500`)
  assert.ok(hasAttribute(providers[0], 'disableHoverableContent'), 'App.tsx TooltipProvider must set disableHoverableContent')

  assert.deepEqual(
    violations,
    [],
    `Plan A Tooltip / aria-label contract violations:\n${violations.join('\n')}`,
  )
})

// ─── R2: 代理池与多跳代理链固定列宽及出口 IP 防撑宽契约 ───────────────────────

test('R2: ProxyPoolChainsCard and ProxyPoolTableCard enforce fixed tableLayout, column widths, and renderIPHealth overflow guards', () => {
  const cases = [
    {
      file: 'modules/browser/pages/proxyPool/ProxyPoolChainsCard.tsx',
      minTableWidth: 980,
      minActionsWidth: 172,
    },
    {
      file: 'modules/browser/pages/proxyPool/ProxyPoolTableCard.tsx',
      minTableWidth: 1060,
      minActionsWidth: 136,
    },
  ]

  for (const c of cases) {
    const sourceFile = parseSource(c.file)
    const tables = collectJsxElementsByTag(sourceFile, new Set(['Table']))
    assert.equal(tables.length, 1, `${c.file} should render one <Table>`)

    const tableEl = tables[0]
    assert.equal(
      getStringAttributeValue(tableEl, 'tableLayout'),
      'fixed',
      `${c.file} <Table> must set tableLayout="fixed"`,
    )

    const tableMinWidth = getNumericAttributeValue(tableEl, 'tableMinWidth')
    assert.ok(
      tableMinWidth !== null && tableMinWidth >= c.minTableWidth,
      `${c.file} <Table> tableMinWidth (${tableMinWidth}) must be >= ${c.minTableWidth}`,
    )

    const actionsCol = findColumnObject(sourceFile, 'actions')
    assert.ok(actionsCol, `${c.file} must define actions column`)
    const actionsWidth = getColumnNumericWidth(actionsCol)
    assert.ok(
      actionsWidth !== null && actionsWidth >= c.minActionsWidth,
      `${c.file} actions column width (${actionsWidth}) must be >= ${c.minActionsWidth}`,
    )

    const renderIPHealth = findFunctionNodeByName(sourceFile, 'renderIPHealth')
    assert.ok(renderIPHealth, `${c.file} must define renderIPHealth`)
    const bodyText = renderIPHealth.getText(sourceFile)
    assert.ok(bodyText.includes('min-w-0'), `${c.file} renderIPHealth must use min-w-0`)
    assert.ok(bodyText.includes('truncate'), `${c.file} renderIPHealth must use truncate`)
    assert.ok(bodyText.includes('shrink-0'), `${c.file} renderIPHealth must use shrink-0 on non-shrinking action`)
  }
})

test('R2: Table uses OverlayScrollArea even when maxHeight is none', () => {
  const file = 'shared/components/Table.tsx'
  const sourceFile = parseSource(file)
  const text = sourceFile.getText()

  const overlayScrollAreas = collectJsxElementsByTag(sourceFile, new Set(['OverlayScrollArea']))
  assert.ok(overlayScrollAreas.length >= 1, `${file} must render OverlayScrollArea`)
  assert.equal(
    text.includes('overflow-x-auto overflow-y-hidden'),
    false,
    `${file} should not bypass OverlayScrollArea with raw overflow-x-auto when maxHeight === 'none'`,
  )
})

// ─── R3 & R4: 关键交互回归与仓库设计/代码规范不变量 ────────────────────────────

test('R3: BookmarkSettingsPage does not use item.url in React key', () => {
  const file = 'modules/browser/pages/BookmarkSettingsPage.tsx'
  const sourceFile = parseSource(file)
  const keyExprs: string[] = []

  visitAst(sourceFile, (node) => {
    if (ts.isJsxAttribute(node) && node.name.getText() === 'key' && node.initializer) {
      keyExprs.push(node.initializer.getText(sourceFile))
    }
  })

  assert.ok(keyExprs.length > 0, `${file} should have keyed list items`)
  for (const expr of keyExprs) {
    assert.equal(
      expr.includes('item.url'),
      false,
      `${file} React key "${expr}" must not depend on mutable item.url`,
    )
  }
})

test('R4: BrowserProfilesPanel retains all 5 table action buttons', () => {
  const file = 'modules/browser/components/BrowserProfilesPanel.tsx'
  const sourceFile = parseSource(file)
  const actionsCol = findColumnObject(sourceFile, 'actions')
  assert.ok(actionsCol, `${file} must define actions column`)

  const actionsText = actionsCol.getText(sourceFile)
  assert.ok(actionsText.includes('onStart') && actionsText.includes('onStop'), 'must retain start/stop action')
  assert.ok(actionsText.includes('/browser/edit/'), 'must retain edit/config action')
  assert.ok(actionsText.includes('onOpenCopy'), 'must retain copy action')
  assert.ok(actionsText.includes('ProfileMoreActions'), 'must retain more actions dropdown')
  assert.ok(actionsText.includes('onDelete'), 'must retain delete action')
})

test('R4: Sidebar retains w-[200px] and w-[60px] widths', () => {
  const content = readSrc('shared/layout/Sidebar.tsx')
  assert.ok(content.includes('w-[200px]'), 'Sidebar must retain w-[200px] expanded width')
  assert.ok(content.includes('w-[60px]'), 'Sidebar must retain w-[60px] collapsed width')
})

test('R3: TagManagementPage and BrowserLogsPage use OverlayScrollArea', () => {
  for (const file of [
    'modules/browser/pages/TagManagementPage.tsx',
    'modules/browser/pages/BrowserLogsPage.tsx',
  ]) {
    const sourceFile = parseSource(file)
    const areas = collectJsxElementsByTag(sourceFile, new Set(['OverlayScrollArea']))
    assert.ok(areas.length >= 1, `${file} must use <OverlayScrollArea>`)
  }
})

test('R3: Card, Badge, and NotificationsPage do not use rounded-[10px] or rounded-[5px]', () => {
  const files = [
    'shared/components/Card.tsx',
    'shared/components/Badge.tsx',
    'modules/notifications/NotificationsPage.tsx',
  ]
  for (const file of files) {
    const content = readSrc(file)
    assert.equal(content.includes('rounded-[10px]'), false, `${file} must not use rounded-[10px]`)
    assert.equal(content.includes('rounded-[5px]'), false, `${file} must not use rounded-[5px]`)
  }
})

test('R4: zero "as any" and zero ts-ignore directives across frontend/src', () => {
  const tsIgnoreDirective = '@' + 'ts-ignore'
  const violations: string[] = []
  const files = walkFiles(FRONTEND_SRC_DIR)

  for (const fullPath of files) {
    const relPath = path.relative(FRONTEND_SRC_DIR, fullPath).replace(/\\/g, '/')
    const content = fs.readFileSync(fullPath, 'utf8')
    if (content.includes(tsIgnoreDirective)) {
      violations.push(`${relPath}: contains ${tsIgnoreDirective}`)
    }
    const sourceFile = parseSource(relPath, content)
    visitAst(sourceFile, (node) => {
      if (ts.isAsExpression(node) && node.type.kind === ts.SyntaxKind.AnyKeyword) {
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
        violations.push(`${relPath}:${line}: contains "as any"`)
      }
    })
  }

  assert.deepEqual(
    violations,
    [],
    `Found forbidden type suppressions in frontend/src:\n${violations.join('\n')}`,
  )
})

test('R4: audited and modified UI modules contain zero empty catch blocks or empty .catch callbacks', () => {
  const auditedFiles = [
    'modules/browser/pages/CoreManagementPage.tsx',
    'modules/browser/pages/BrowserDetailPage.tsx',
    'modules/browser/pages/BookmarkSettingsPage.tsx',
    'modules/browser/pages/TagManagementPage.tsx',
    'modules/browser/pages/BrowserLogsPage.tsx',
    'modules/profile/ProfilePage.tsx',
    'modules/settings/SettingsPage.tsx',
    'modules/browser/pages/proxyPool/ProxySourceAbnormalModal.tsx',
    'modules/browser/components/BrowserListWidgets.tsx',
    'modules/browser/pages/BrowserEditPage.tsx',
    'modules/backup/channels/s3/S3ConfigPage.tsx',
    'modules/backup/channels/openlist/OpenListConfigModal.tsx',
    'shared/layout/Sidebar.tsx',
  ]

  const emptyCatches: string[] = []

  for (const file of auditedFiles) {
    const sourceFile = parseSource(file)
    visitAst(sourceFile, (node) => {
      if (ts.isCatchClause(node) && node.block.statements.length === 0) {
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
        emptyCatches.push(`${file}:${line}: empty catch {}`)
      }
      if (
        ts.isCallExpression(node)
        && ts.isPropertyAccessExpression(node.expression)
        && node.expression.name.text === 'catch'
      ) {
        const arg = node.arguments[0]
        if (
          !arg
          || ((ts.isArrowFunction(arg) || ts.isFunctionExpression(arg))
            && ts.isBlock(arg.body)
            && arg.body.statements.length === 0)
        ) {
          const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
          emptyCatches.push(`${file}:${line}: empty .catch(() => {})`)
        }
      }
    })
  }

  assert.deepEqual(
    emptyCatches,
    [],
    `Found forbidden empty catch handlers:\n${emptyCatches.join('\n')}`,
  )
})

test('R5: external links use openExternalURL or BrowserOpenURL instead of window.open or target="_blank"', () => {
  const violations: string[] = []
  const files = walkFiles(FRONTEND_SRC_DIR)

  for (const fullPath of files) {
    const relPath = path.relative(FRONTEND_SRC_DIR, fullPath).replace(/\\/g, '/')
    if (relPath === 'main.tsx' || relPath.startsWith('wailsjs/') || /\.test\.tsx?$/.test(relPath)) {
      continue
    }

    const sourceFile = parseSource(relPath)
    visitAst(sourceFile, (node) => {
      if (
        ts.isCallExpression(node)
        && ts.isPropertyAccessExpression(node.expression)
        && ts.isIdentifier(node.expression.expression)
        && node.expression.expression.text === 'window'
        && node.expression.name.text === 'open'
      ) {
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
        violations.push(`${relPath}:${line}: window.open()`)
      }

      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        if (getTagName(node.tagName) === 'a' && getStringAttributeValue(node, 'target') === '_blank') {
          const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
          violations.push(`${relPath}:${line}: <a target="_blank">`)
        }
      }
    })
  }

  assert.deepEqual(
    violations,
    [],
    `External links must use openExternalURL or BrowserOpenURL:\n${violations.join('\n')}`,
  )
})
