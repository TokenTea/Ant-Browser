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

test('R1: speedtest uses HeartPulse (no Wifi) and exit IP uses Radar across audited modules', () => {
  const chainsFile = 'modules/browser/pages/proxyPool/ProxyPoolChainsCard.tsx'
  const chainsAst = parseSource(chainsFile)
  const actionsCol = findColumnObject(chainsAst, 'actions')
  assert.ok(actionsCol, `${chainsFile} should define an actions column`)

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

  const speedtestFiles = [
    'modules/browser/components/BrowserProfilesPanel.tsx',
    'modules/browser/pages/proxyPool/ProxyPoolTableCard.tsx',
    'modules/browser/pages/proxyPool/ProxyPoolChainsCard.tsx',
    'modules/browser/components/ProxyPickerModal.tsx',
    'modules/browser/components/ProxyPickerModal.rows.tsx',
  ]
  for (const file of speedtestFiles) {
    const sourceFile = parseSource(file)
    const heartPulseTags = collectJsxElementsByTag(sourceFile, new Set(['HeartPulse']))
    const wifiTags = collectJsxElementsByTag(sourceFile, new Set(['Wifi']))
    assert.ok(heartPulseTags.length > 0, `${file} must render <HeartPulse> for speedtest`)
    assert.equal(wifiTags.length, 0, `${file} must NOT render <Wifi>`)
    assert.equal(/\bWifi\b/.test(sourceFile.getText()), false, `${file} must NOT import or reference Wifi`)
  }

  const ipHealthFiles = [
    'modules/browser/pages/proxyPool/ProxyPoolChainsCard.tsx',
    'modules/browser/pages/proxyPool/ProxyPoolHeader.tsx',
    'modules/browser/pages/proxyPool/ProxyPoolTableCard.tsx',
  ]
  for (const file of ipHealthFiles) {
    const sourceFile = parseSource(file)
    const radarTags = collectJsxElementsByTag(sourceFile, new Set(['Radar']))
    assert.ok(radarTags.length > 0, `${file} must render <Radar> for IP health check`)
  }
})

test('R4: import uses ArrowDownToLine and export uses ArrowUpFromLine across modules', () => {
  const iconContracts: Array<{ file: string; required: string[] }> = [
    { file: 'modules/backup/BackupPage.tsx', required: ['ArrowDownToLine', 'ArrowUpFromLine'] },
    { file: 'modules/browser/components/BrowserListLayout.tsx', required: ['ArrowDownToLine'] },
    { file: 'modules/browser/components/BrowserListWidgets.tsx', required: ['ArrowUpFromLine'] },
    { file: 'modules/browser/components/BrowserProfilesPanel.tsx', required: ['ArrowUpFromLine'] },
    { file: 'modules/browser/pages/ExtensionManagementCards.tsx', required: ['ArrowDownToLine'] },
    { file: 'modules/browser/pages/CoreManagementPage.tsx', required: ['ArrowDownToLine'] },
    { file: 'modules/browser/pages/proxyPool/ProxyPoolHeader.tsx', required: ['ArrowDownToLine'] },
  ]

  for (const item of iconContracts) {
    const sourceFile = parseSource(item.file)
    for (const iconName of item.required) {
      const tags = collectJsxElementsByTag(sourceFile, new Set([iconName]))
      assert.ok(tags.length > 0, `${item.file} must render <${iconName}>`)
    }
  }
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

  // Sidebar: collapsed-only nav <Link> items, quick launch button, unified footer toggle, and footer triggers use <Tooltip>.
  const sidebarFile = 'shared/layout/Sidebar.tsx'
  const sidebarAst = parseSource(sidebarFile)
  const sidebarText = sidebarAst.getText()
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
  const toggleBtn = sidebarButtons.find((btn) => {
    const attr = btn.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === 'aria-label')
    const expr = attr && ts.isJsxAttribute(attr) ? attr.initializer?.getText(sidebarAst) || '' : ''
    return expr.includes('展开侧边栏') && expr.includes('收起侧边栏')
  })
  assert.ok(toggleBtn && hasAncestorTag(toggleBtn, tooltipTagNames), 'Sidebar must render one unified footer toggle wrapped in <Tooltip>')
  assert.ok(collectJsxElementsByTag(sidebarAst, new Set(['PanelLeftClose'])).length >= 1, 'Sidebar must render PanelLeftClose')
  assert.ok(collectJsxElementsByTag(sidebarAst, new Set(['PanelLeftOpen'])).length >= 1, 'Sidebar must render PanelLeftOpen')
  assert.equal(/\bChevron(?:Left|Right)\b/.test(sidebarText), false, 'Sidebar must NOT use ChevronLeft/ChevronRight for collapse/expand')
  assert.equal(sidebarText.includes('应用图标，展开侧边栏'), false, 'Sidebar logo must NOT act as hidden expand button')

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

// ─── R2: 1200x720 桌面视口表格宽度、固定列宽及出口 IP 防撑宽契约 ────────────────

test('R2: ProxyPoolChainsCard, ProxyPoolTableCard, and BackupHistoryTable fit 1200x720 (tableMinWidth <= 940) without 240px ipHealth lock', () => {
  const proxyPoolCases = [
    {
      file: 'modules/browser/pages/proxyPool/ProxyPoolChainsCard.tsx',
      minActionsWidth: 172,
    },
    {
      file: 'modules/browser/pages/proxyPool/ProxyPoolTableCard.tsx',
      minActionsWidth: 116,
    },
  ]

  for (const c of proxyPoolCases) {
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
      tableMinWidth !== null && tableMinWidth > 0 && tableMinWidth <= 940,
      `${c.file} <Table> tableMinWidth (${tableMinWidth}) must be <= 940 for 1200x720 zero overflow`,
    )

    const ipHealthCol = findColumnObject(sourceFile, 'ipHealth')
    assert.ok(ipHealthCol, `${c.file} must define ipHealth column`)
    assert.equal(
      ipHealthCol.getText(sourceFile).includes('240px'),
      false,
      `${c.file} ipHealth column must NOT lock width to 240px`,
    )
    assert.equal(
      getColumnNumericWidth(ipHealthCol),
      null,
      `${c.file} ipHealth column must remain fluid without a fixed width`,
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

  const backupFile = 'modules/backup/components/BackupHistoryTable.tsx'
  const backupAst = parseSource(backupFile)
  const backupTables = collectJsxElementsByTag(backupAst, new Set(['Table']))
  assert.equal(backupTables.length, 1, `${backupFile} should render one <Table>`)
  const backupMinWidth = getNumericAttributeValue(backupTables[0], 'tableMinWidth')
  assert.ok(
    backupMinWidth !== null && backupMinWidth > 0 && backupMinWidth <= 940,
    `${backupFile} <Table> tableMinWidth (${backupMinWidth}) must be <= 940 for 1200x720 zero overflow`,
  )
})

test('R2: BrowserProfilesPanel card grid uses lg:grid-cols-2 instead of xl:grid-cols-2', () => {
  const file = 'modules/browser/components/BrowserProfilesPanel.tsx'
  const content = readSrc(file)
  assert.ok(content.includes('lg:grid-cols-2'), `${file} card grid must use lg:grid-cols-2`)
  assert.equal(content.includes('xl:grid-cols-2'), false, `${file} card grid must NOT regress to xl:grid-cols-2`)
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

test('R4: Sidebar retains w-[200px] and w-[60px] widths with zero-bounce collapse geometry', () => {
  const content = readSrc('shared/layout/Sidebar.tsx')
  assert.ok(content.includes('w-[200px]'), 'Sidebar must retain w-[200px] expanded width')
  assert.ok(content.includes('w-[60px]'), 'Sidebar must retain w-[60px] collapsed width')
  assert.ok(content.includes('overflow-hidden'), 'Sidebar must clip fading labels during width transition')
  assert.ok(content.includes('ease-[cubic-bezier(0.2,0,0,1)]'), 'Sidebar must use DESIGN.md transition easing')
  assert.equal(/\b(?:mx-auto w-10|w-10 mx-auto)\b/.test(content), false, 'Sidebar must NOT bounce icons horizontally with mx-auto w-10')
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

test('R4: base.css defines --color-border-strong #98A2B3 and --color-status-stopped-*, Badge supports stopped, Tooltip >= 12px', () => {
  const baseCss = readSrc('shared/theme/themes/base.css')
  assert.match(baseCss, /--color-border-strong:\s*#98A2B3\s*;/i, 'base.css must define --color-border-strong: #98A2B3')
  assert.match(baseCss, /--color-status-stopped-bg:\s*#[0-9A-Fa-f]+\s*;/, 'base.css must define --color-status-stopped-bg')
  assert.match(baseCss, /--color-status-stopped-text:\s*#[0-9A-Fa-f]+\s*;/, 'base.css must define --color-status-stopped-text')
  assert.match(baseCss, /--color-status-stopped-border:\s*#[0-9A-Fa-f]+\s*;/, 'base.css must define --color-status-stopped-border')

  const badgeSrc = readSrc('shared/components/Badge.tsx')
  assert.match(badgeSrc, /'stopped'/, 'Badge.tsx must support stopped variant')
  assert.ok(badgeSrc.includes('--color-status-stopped-bg'), 'Badge.tsx must use --color-status-stopped-bg')
  assert.ok(badgeSrc.includes('--color-status-stopped-text'), 'Badge.tsx must use --color-status-stopped-text')
  assert.ok(badgeSrc.includes('--color-status-stopped-border'), 'Badge.tsx must use --color-status-stopped-border')

  for (const file of [
    'modules/browser/pages/ExtensionManagementCards.tsx',
    'modules/browser/pages/TagManagementPage.tsx',
  ]) {
    const src = readSrc(file)
    assert.match(src, /'stopped'/, `${file} must use stopped Badge variant for disabled/stopped state`)
  }

  const tooltipSrc = readSrc('shared/components/Tooltip.tsx')
  assert.equal(tooltipSrc.includes('text-[11px]'), false, 'Tooltip.tsx must NOT use text-[11px]')
  assert.ok(tooltipSrc.includes('text-[12px]'), 'Tooltip.tsx must use >= 12px font size')
})

test('R4: all Radix <Tabs> usages include <TabsContent> in audited files', () => {
  const tabsFiles = [
    'modules/backup/components/BackupHistoryTable.tsx',
    'modules/browser/pages/proxyPool/ProxyPoolImportModal.tsx',
    'modules/browser/pages/proxyPool/ProxyPoolUsageGuideModal.tsx',
    'modules/browser/pages/BrowserDetailPage.tsx',
    'modules/notifications/NotificationsPage.tsx',
    'modules/browser/pages/BrowserLogsPage.tsx',
  ]

  for (const file of tabsFiles) {
    const sourceFile = parseSource(file)
    const tabsNodes: ts.JsxElement[] = []
    visitAst(sourceFile, (node) => {
      if (ts.isJsxElement(node) && getTagName(node.openingElement.tagName) === 'Tabs') {
        tabsNodes.push(node)
      }
    })
    assert.ok(tabsNodes.length > 0, `${file} must render at least one <Tabs>`)

    for (const tabsNode of tabsNodes) {
      const line = sourceFile.getLineAndCharacterOfPosition(tabsNode.getStart(sourceFile)).line + 1
      const triggers = collectJsxElementsByTag(tabsNode, new Set(['TabsTrigger']))
      const contents = collectJsxElementsByTag(tabsNode, new Set(['TabsContent']))
      assert.ok(triggers.length > 0, `${file}:${line} <Tabs> must contain <TabsTrigger>`)
      assert.ok(contents.length > 0, `${file}:${line} <Tabs> must contain <TabsContent>`)
    }
  }
})

test('R0: zero-CDP invariant across frontend/src', () => {
  const forbiddenCdpTerms = ['remote-debugging-pipe', 'playwright', 'puppeteer']
  const violations: string[] = []
  const files = walkFiles(FRONTEND_SRC_DIR)

  for (const fullPath of files) {
    const relPath = path.relative(FRONTEND_SRC_DIR, fullPath).replace(/\\/g, '/')
    if (/\.test\.tsx?$/.test(relPath)) continue
    const content = fs.readFileSync(fullPath, 'utf8')
    const lower = content.toLowerCase()

    for (const term of forbiddenCdpTerms) {
      if (lower.includes(term)) {
        violations.push(`${relPath}: contains forbidden CDP/automation term "${term}"`)
      }
    }

    if (lower.includes('remote-debugging-port')) {
      const lines = content.split(/\r?\n/)
      lines.forEach((line, idx) => {
        if (!line.toLowerCase().includes('remote-debugging-port')) return
        const isDisableNotice =
          relPath === 'modules/browser/pages/BrowserEditPage.tsx'
          && line.includes('已默认禁用并自动剥离')
        if (!isDisableNotice) {
          violations.push(`${relPath}:${idx + 1}: unexpected remote-debugging-port reference`)
        }
      })
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Zero-CDP invariant violations:\n${violations.join('\n')}`,
  )
})

// ─── Polish Wave: 视觉层级、列宽重平衡、弹窗草稿、状态反馈与语义化 Token ────────────

function getJsxAttributeNode(element: ts.JsxOpeningLikeElement, name: string): ts.JsxAttribute | null {
  return getJsxAttributes(element).find((attr) => attr.name.getText() === name) ?? null
}

function getButtonVariant(buttonEl: ts.JsxOpeningLikeElement): string {
  return getStringAttributeValue(buttonEl, 'variant') ?? 'primary'
}

function getPageHeaderActionsButtons(sourceFile: ts.SourceFile): ts.JsxOpeningLikeElement[] {
  const headers = collectJsxElementsByTag(sourceFile, new Set(['PageHeader']))
  assert.equal(headers.length, 1, `${sourceFile.fileName} should render one <PageHeader>`)
  const actionsAttr = getJsxAttributeNode(headers[0], 'actions')
  assert.ok(actionsAttr?.initializer, `${sourceFile.fileName} <PageHeader> must define actions`)
  return collectJsxElementsByTag(actionsAttr.initializer, new Set(['Button']))
}

test('Polish: ProxyPoolTableCard column widths <= 920 and renderIPHealth inline 详情 + location-first order', () => {
  const file = 'modules/browser/pages/proxyPool/ProxyPoolTableCard.tsx'
  const sourceFile = parseSource(file)

  const tables = collectJsxElementsByTag(sourceFile, new Set(['Table']))
  assert.equal(tables.length, 1)
  const tableMinWidth = getNumericAttributeValue(tables[0], 'tableMinWidth')
  assert.ok(tableMinWidth !== null && tableMinWidth <= 920, `${file} tableMinWidth (${tableMinWidth}) must be <= 920`)

  assert.equal(findColumnObject(sourceFile, 'server'), null, `${file} must merge server column into proxyName subline`)
  const proxyNameCol = findColumnObject(sourceFile, 'proxyName')
  assert.ok(proxyNameCol && proxyNameCol.getText(sourceFile).includes('record.server'), `${file} proxyName must render record.server`)

  const expectedWidths: Record<string, number> = {
    actions: 116,
    groupName: 96,
    occupancy: 88,
  }
  for (const [colKey, expectedWidth] of Object.entries(expectedWidths)) {
    const col = findColumnObject(sourceFile, colKey)
    assert.ok(col, `${file} must define ${colKey} column`)
    assert.equal(
      getColumnNumericWidth(col),
      expectedWidth,
      `${file} column ${colKey} width must be ${expectedWidth}`,
    )
  }

  for (const ipFile of [file, 'modules/browser/pages/proxyPool/ProxyPoolChainsCard.tsx']) {
    const ipAst = parseSource(ipFile)
    const renderIPHealth = findFunctionNodeByName(ipAst, 'renderIPHealth')
    assert.ok(renderIPHealth, `${ipFile} must define renderIPHealth`)
    const fnText = renderIPHealth.getText(ipAst)

    assert.match(fnText, /\[result\.country,\s*result\.region,\s*result\.city\]/)
    const summaryMatch = fnText.match(/const summaryText\s*=\s*([^\n]+)/)
    assert.ok(summaryMatch, `${ipFile} renderIPHealth must compute summaryText`)
    const summaryExpr = summaryMatch[1]
    const locIdx = summaryExpr.indexOf('shortLocation')
    const fraudIdx = summaryExpr.indexOf('fraudScore')
    assert.ok(locIdx >= 0 && fraudIdx > locIdx, `${ipFile} summaryText must place shortLocation before fraudScore`)
    assert.ok(fnText.includes('fullSummaryText') && fnText.includes('<Tooltip'), `${ipFile} renderIPHealth must wrap full location in <Tooltip>`)

    // Inline 详情 button sits on the same flex row as result.ip
    const jsxEls = collectJsxElementsByTag(renderIPHealth, new Set(['div']))
    const ipRowDiv = jsxEls.find((el) => {
      if (!ts.isJsxElement(el.parent)) return false
      const rowText = el.parent.getText(ipAst)
      const className = getStringAttributeValue(el, 'className') ?? ''
      return className.includes('flex') && rowText.includes('result.ip') && rowText.includes('详情') && !rowText.includes('summaryText')
    })
    assert.ok(ipRowDiv, `${ipFile} renderIPHealth must render 详情 inline on the IP address row`)
  }
})

test('Polish: Single Primary CTA far-right ordering and table widths across Backup, Notifications, ProxyPool, and CoreManagement', () => {
  // 1. BackupPage: 导入 / 渠道 / 定时 (secondary) -> 备份 (primary, far right)
  const backupPageAst = parseSource('modules/backup/BackupPage.tsx')
  const backupButtons = getPageHeaderActionsButtons(backupPageAst)
  const backupLabels = backupButtons.map((btn) => (ts.isJsxElement(btn.parent) ? btn.parent.getText(backupPageAst) : ''))
  assert.equal(backupButtons.length, 4, 'BackupPage PageHeader should have 4 action buttons')
  assert.ok(backupLabels[0].includes('导入') && getButtonVariant(backupButtons[0]) === 'secondary')
  assert.ok(backupLabels[1].includes('渠道') && getButtonVariant(backupButtons[1]) === 'secondary')
  assert.ok(backupLabels[2].includes('定时') && getButtonVariant(backupButtons[2]) === 'secondary')
  assert.ok(backupLabels[3].includes('备份') && getButtonVariant(backupButtons[3]) === 'primary')

  // 2. NotificationsPage: 清空通知 (secondary) before 全部标为已读 (primary, far right)
  const notifAst = parseSource('modules/notifications/NotificationsPage.tsx')
  const notifButtons = getPageHeaderActionsButtons(notifAst)
  assert.equal(notifButtons.length, 2, 'NotificationsPage PageHeader should have 2 action buttons')
  const notifTexts = notifButtons.map((btn) => (ts.isJsxElement(btn.parent) ? btn.parent.getText(notifAst) : ''))
  assert.ok(notifTexts[0].includes('清空通知') && getButtonVariant(notifButtons[0]) === 'secondary')
  assert.ok(notifTexts[1].includes('全部标为已读') && getButtonVariant(notifButtons[1]) === 'primary')

  // 3. BackupHistoryTable: slimmed 5-col table (removes redundant source/location/profileNames), row 下载 uses variant="secondary", packageType=104, actions=152
  const backupTableAst = parseSource('modules/backup/components/BackupHistoryTable.tsx')
  assert.equal(findColumnObject(backupTableAst, 'source'), null, 'BackupHistoryTable must remove redundant source column')
  assert.equal(findColumnObject(backupTableAst, 'location'), null, 'BackupHistoryTable must remove cramped location column')
  const backupColWidths: Record<string, number> = { packageType: 104, actions: 152 }
  for (const [key, width] of Object.entries(backupColWidths)) {
    const col = findColumnObject(backupTableAst, key)
    assert.ok(col, `BackupHistoryTable must define ${key} column`)
    assert.equal(getColumnNumericWidth(col), width, `BackupHistoryTable ${key} width must be ${width}`)
  }
  const backupActionsCol = findColumnObject(backupTableAst, 'actions')!
  const backupRowButtons = collectJsxElementsByTag(backupActionsCol, new Set(['Button']))
  const downloadBtn = backupRowButtons.find((btn) => ts.isJsxElement(btn.parent) && btn.parent.getText(backupTableAst).includes('下载'))
  assert.ok(downloadBtn, 'BackupHistoryTable actions must include 下载 button')
  assert.equal(getButtonVariant(downloadBtn), 'secondary', 'BackupHistoryTable row 下载 button must use variant="secondary"')
  assert.ok(
    backupRowButtons.every((btn) => getButtonVariant(btn) !== 'primary'),
    'BackupHistoryTable row actions must not use primary variant',
  )

  // 4. ProxyPoolChainsCard + ProxyPoolHeader: single primary CTA on chains tab, <ArrowDownToLine> preserved
  const chainsAst = parseSource('modules/browser/pages/proxyPool/ProxyPoolChainsCard.tsx')
  const cards = collectJsxElementsByTag(chainsAst, new Set(['Card']))
  assert.equal(cards.length, 1)
  assert.equal(getJsxAttributeNode(cards[0], 'actions'), null, 'ProxyPoolChainsCard <Card> must not render competing card-level actions')
  const chainsPrimaryButtons = collectJsxElementsByTag(chainsAst, new Set(['Button'])).filter((btn) => {
    const btnText = ts.isJsxElement(btn.parent) ? btn.parent.getText(chainsAst) : btn.getText(chainsAst)
    return getButtonVariant(btn) === 'primary' || btnText.includes('新建代理链')
  })
  assert.equal(chainsPrimaryButtons.length, 0, 'ProxyPoolChainsCard must not render a competing primary 新建代理链 button')

  const headerAst = parseSource('modules/browser/pages/proxyPool/ProxyPoolHeader.tsx')
  const headerButtons = getPageHeaderActionsButtons(headerAst)
  const headerPrimaries = headerButtons.filter((btn) => getButtonVariant(btn) === 'primary')
  assert.equal(headerPrimaries.length, 2, 'ProxyPoolHeader should define exactly the two mutually exclusive conditional primary CTAs (isChainsTab ? 新建代理链 : 导入代理)')
  const headerText = headerAst.getText()
  assert.ok(headerText.includes('isChainsTab') && headerText.includes('新建代理链') && headerText.includes('导入代理'))
  assert.ok(collectJsxElementsByTag(headerAst, new Set(['ArrowDownToLine'])).length > 0, 'ProxyPoolHeader must preserve <ArrowDownToLine>')

  // 5. CoreManagementPage: 下载内核 primary CTA rightmost, slimmed 6-col table (isDefault & corePath merged into coreName), effectiveEngineType=166, chromeVersion=132, actions=144
  const coreAst = parseSource('modules/browser/pages/CoreManagementPage.tsx')
  const coreButtons = getPageHeaderActionsButtons(coreAst)
  const corePrimaryBtns = coreButtons.filter((btn) => getButtonVariant(btn) === 'primary')
  assert.equal(corePrimaryBtns.length, 1, 'CoreManagementPage header must have a single primary CTA')
  const lastCoreBtn = coreButtons[coreButtons.length - 1]
  assert.equal(lastCoreBtn, corePrimaryBtns[0], 'CoreManagementPage primary CTA must be rightmost')
  assert.ok(
    ts.isJsxElement(lastCoreBtn.parent) && lastCoreBtn.parent.getText(coreAst).includes('下载内核'),
    'CoreManagementPage rightmost primary CTA must be 下载内核',
  )
  assert.equal(findColumnObject(coreAst, 'isDefault'), null, 'CoreManagementPage must merge isDefault into coreName')
  assert.equal(findColumnObject(coreAst, 'corePath'), null, 'CoreManagementPage must merge corePath into coreName')
  const coreNameCol = findColumnObject(coreAst, 'coreName')
  assert.ok(coreNameCol && coreNameCol.getText(coreAst).includes('record.isDefault') && coreNameCol.getText(coreAst).includes('record.corePath'))
  const engineCol = findColumnObject(coreAst, 'effectiveEngineType')
  assert.ok(engineCol, 'CoreManagementPage must define effectiveEngineType column')
  assert.equal(getColumnNumericWidth(engineCol), 166, 'CoreManagementPage effectiveEngineType width must be 166')
  const chromeVerCol = findColumnObject(coreAst, 'chromeVersion')
  assert.ok(chromeVerCol, 'CoreManagementPage must define chromeVersion column')
  assert.equal(getColumnNumericWidth(chromeVerCol), 132, 'CoreManagementPage chromeVersion width must be 132')
  const coreSettingsSrc = readSrc('modules/browser/pages/coreManagement/CoreSettingsCard.tsx')
  assert.ok(coreSettingsSrc.includes('md:grid-cols-2'), 'CoreSettingsCard must use compact md:grid-cols-2 summary row')
  assert.equal(coreSettingsSrc.includes('xl:grid-cols-2'), false, 'CoreSettingsCard must NOT use tall xl:grid-cols-2 stacked layout')
})

test('Polish: ProxyPoolCheckSettingsModal sets closable={!saving} and avoids Number(...) || snap-back', () => {
  const file = 'modules/browser/pages/proxyPool/ProxyPoolCheckSettingsModal.tsx'
  const sourceFile = parseSource(file)
  const text = sourceFile.getText()

  const modals = collectJsxElementsByTag(sourceFile, new Set(['Modal']))
  assert.equal(modals.length, 1, `${file} must render one <Modal>`)
  const closableAttr = getJsxAttributeNode(modals[0], 'closable')
  assert.ok(closableAttr, `${file} <Modal> must specify closable`)
  assert.equal(closableAttr.initializer?.getText(sourceFile).replace(/\s+/g, ''), '{!saving}', `${file} <Modal> must set closable={!saving}`)

  assert.equal(
    /Number\s*\(\s*e\.target\.value\s*\)\s*\|\|/.test(text),
    false,
    `${file} must NOT snap back numeric inputs with Number(e.target.value) ||`,
  )
})

test('Polish: BrowserProfilesPanel & useBrowserListViewState consistency badge, transitional status, AppWindow icon, and lastStartAt sort column', () => {
  const panelFile = 'modules/browser/components/BrowserProfilesPanel.tsx'
  const panelAst = parseSource(panelFile)
  const panelText = panelAst.getText()

  // 1. ConsistencyBadge only renders on warn/error and never renders green 通过
  const consistencyBadgeFn = findFunctionNodeByName(panelAst, 'ConsistencyBadge')
  assert.ok(consistencyBadgeFn, `${panelFile} must define ConsistencyBadge`)
  const badgeText = consistencyBadgeFn.getText(panelAst)
  assert.equal(badgeText.includes('通过'), false, 'ConsistencyBadge must NOT render green 通过 badge')
  assert.ok(badgeText.includes("'warn'") && badgeText.includes("'error'"), 'ConsistencyBadge must gate rendering on warn/error')

  // 2. resolveProfileStatus returns info/warning for starting/stopping
  const viewStateFile = 'modules/browser/pages/browserList/useBrowserListViewState.ts'
  const viewStateAst = parseSource(viewStateFile)
  const resolveFn = findFunctionNodeByName(viewStateAst, 'resolveProfileStatus')
  assert.ok(resolveFn, `${viewStateFile} must define resolveProfileStatus`)
  const resolveText = resolveFn.getText(viewStateAst)
  assert.match(resolveText, /if\s*\(\s*starting\s*\)\s*\{[^}]*variant:\s*'info'/)
  assert.match(resolveText, /if\s*\(\s*stopping\s*\)\s*\{[^}]*variant:\s*'warning'/)

  const statusIndicatorFn = findFunctionNodeByName(panelAst, 'ProfileStatusIndicator')
  assert.ok(statusIndicatorFn, `${panelFile} must define ProfileStatusIndicator`)
  const indicatorText = statusIndicatorFn.getText(panelAst)
  assert.ok(indicatorText.includes("'info'") && indicatorText.includes("'warning'") && indicatorText.includes('Loader2'))

  // 3. AppWindow used instead of ExternalLink for 切到前台 and not duplicated in ProfileMoreActions
  assert.equal(/\bExternalLink\b/.test(panelText), false, `${panelFile} must NOT import or use ExternalLink`)
  assert.ok(collectJsxElementsByTag(panelAst, new Set(['AppWindow'])).length >= 2, `${panelFile} must render <AppWindow> for 切到前台 in table and card views`)

  const moreActionsFn = findFunctionNodeByName(panelAst, 'ProfileMoreActions')
  assert.ok(moreActionsFn, `${panelFile} must define ProfileMoreActions`)
  assert.equal(moreActionsFn.getText(panelAst).includes('切到前台'), false, 'ProfileMoreActions must NOT duplicate 切到前台')

  // 4. last_start_desc / lastStartAt column alignment (最近启动 + 未启动)
  const updatedAtCol = findColumnObject(panelAst, 'updatedAt')
  assert.ok(updatedAtCol, `${panelFile} must define updatedAt column`)
  const updatedAtText = updatedAtCol.getText(panelAst)
  assert.ok(updatedAtText.includes('last_start_desc'), 'updatedAt column must check sortBy === last_start_desc')
  assert.ok(updatedAtText.includes('最近启动'), 'updatedAt column title must switch to 最近启动')
  assert.ok(updatedAtText.includes('lastStartAt') && updatedAtText.includes('未启动'), 'updatedAt column must render lastStartAt with 未启动 fallback')
})

test('Polish: zero raw text-red-500/text-red-600/text-green-600 in audited files and zero outdated Chrome 142/chrome-120 placeholders', () => {
  const auditedColorFiles = [
    'modules/browser/components/BrowserProfilesPanel.tsx',
    'modules/browser/pages/browserList/BrowserListDialogs.tsx',
    'modules/browser/components/BrowserListLayout.tsx',
    'modules/browser/pages/coreManagement/CoreEditModal.tsx',
    'modules/browser/pages/proxyPool/ProxySourceAlignPage.tsx',
  ]

  const colorViolations: string[] = []
  for (const file of auditedColorFiles) {
    const lines = readSrc(file).split(/\r?\n/)
    lines.forEach((line, idx) => {
      if (/\btext-(?:red-500|red-600|green-600)\b/.test(line)) {
        colorViolations.push(`${file}:${idx + 1}: ${line.trim()}`)
      }
    })
  }
  assert.deepEqual(
    colorViolations,
    [],
    `Found raw Tailwind status color classes:\n${colorViolations.join('\n')}`,
  )

  const layoutSrc = readSrc('modules/browser/components/BrowserListLayout.tsx')
  assert.equal(layoutSrc.includes('Chrome 142'), false, 'BrowserListLayout.tsx must NOT contain outdated Chrome 142 placeholder')
  assert.equal(layoutSrc.includes('chrome-120'), false, 'BrowserListLayout.tsx must NOT contain outdated chrome-120 placeholder')
})

test('Polish (Adversarial): non-tautological overflow math, conditional CTA mutual exclusion, modal save-guard, and runtime prop wiring', () => {
  // 1. ProxyPoolTableCard: 116px actions cell (88px inner) requires h-7 w-7 on all 3 buttons + gap-0.5; occupancy badge avoids "个"
  const poolTableAst = parseSource('modules/browser/pages/proxyPool/ProxyPoolTableCard.tsx')
  const poolActionsCol = findColumnObject(poolTableAst, 'actions')!
  const poolActionButtons = collectJsxElementsByTag(poolActionsCol, new Set(['Button']))
  assert.equal(poolActionButtons.length, 3, 'ProxyPoolTableCard actions column must render 3 icon buttons')
  for (const btn of poolActionButtons) {
    const cls = getStringAttributeValue(btn, 'className') ?? ''
    assert.ok(cls.includes('h-7') && cls.includes('w-7'), 'ProxyPoolTableCard action buttons must use h-7 w-7 (28px) to fit 88px inner width')
  }
  assert.ok(poolActionsCol.getText(poolTableAst).includes('gap-0.5'), 'ProxyPoolTableCard actions container must use gap-0.5 (2px)')
  const occupancyCol = findColumnObject(poolTableAst, 'occupancy')!
  assert.equal(occupancyCol.getText(poolTableAst).includes('已绑 ${count} 个'), false, 'ProxyPoolTableCard occupancy must use concise 已绑 ${count}')

  // 2. ProxyPoolHeader primary CTAs must live in mutually exclusive branches of isChainsTab ? ... : ..., and ProxyPoolPage must wire isChainsTab + onCreateChain
  const headerAst = parseSource('modules/browser/pages/proxyPool/ProxyPoolHeader.tsx')
  const headerEl = collectJsxElementsByTag(headerAst, new Set(['PageHeader']))[0]
  const actionsInitializer = getJsxAttributeNode(headerEl, 'actions')!.initializer!
  let foundExclusiveTernary = false
  visitAst(actionsInitializer, (node) => {
    if (ts.isConditionalExpression(node) && node.condition.getText(headerAst).includes('isChainsTab')) {
      const truePrimaries = collectJsxElementsByTag(node.whenTrue, new Set(['Button'])).filter((b) => getButtonVariant(b) === 'primary')
      const falsePrimaries = collectJsxElementsByTag(node.whenFalse, new Set(['Button'])).filter((b) => getButtonVariant(b) === 'primary')
      if (truePrimaries.length === 1 && falsePrimaries.length === 1) {
        foundExclusiveTernary = true
      }
    }
  })
  assert.ok(foundExclusiveTernary, 'ProxyPoolHeader must render 新建代理链 and 导入代理 as mutually exclusive conditional branches on isChainsTab')

  const poolPageAst = parseSource('modules/browser/pages/ProxyPoolPage.tsx')
  const poolPageHeader = collectJsxElementsByTag(poolPageAst, new Set(['ProxyPoolHeader']))[0]
  assert.ok(poolPageHeader, 'ProxyPoolPage must render <ProxyPoolHeader>')
  assert.ok(hasAttribute(poolPageHeader, 'isChainsTab'), 'ProxyPoolPage must pass isChainsTab to <ProxyPoolHeader>')
  assert.ok(hasAttribute(poolPageHeader, 'onCreateChain'), 'ProxyPoolPage must pass onCreateChain to <ProxyPoolHeader>')

  // 3. BackupHistoryTable compact modifiedAt + compact row action buttons fit 152px (124px inner)
  const backupAst = parseSource('modules/backup/components/BackupHistoryTable.tsx')
  const modifiedAtCol = findColumnObject(backupAst, 'modifiedAt')!
  assert.ok(modifiedAtCol.getText(backupAst).includes('formatCompactBackupDateTime'), 'BackupHistoryTable modifiedAt must use compact formatter')
  const backupActionsCol = findColumnObject(backupAst, 'actions')!
  for (const btn of collectJsxElementsByTag(backupActionsCol, new Set(['Button']))) {
    const cls = getStringAttributeValue(btn, 'className') ?? ''
    assert.ok(cls.includes('px-1.5'), 'BackupHistoryTable row buttons must use compact px-1.5 to fit 152px actions column')
  }

  // 4. CoreManagementPage actions column width=144 and 编辑 button uses compact px-2
  const coreAst = parseSource('modules/browser/pages/CoreManagementPage.tsx')
  const coreActionsCol = findColumnObject(coreAst, 'actions')!
  assert.equal(getColumnNumericWidth(coreActionsCol), 144, 'CoreManagementPage actions column width must be 144')
  const coreEditBtn = collectJsxElementsByTag(coreActionsCol, new Set(['Button'])).find(
    (b) => ts.isJsxElement(b.parent) && b.parent.getText(coreAst).includes('编辑'),
  )
  assert.ok(coreEditBtn && (getStringAttributeValue(coreEditBtn, 'className') ?? '').includes('px-2'), 'CoreManagementPage 编辑 button must use px-2')

  // 5. ProxyPoolCheckSettingsModal guards onClose, disables all 4 numeric inputs during saving, validates all 4 fields in handleSaveClick, and never uses || snap-back on any variable
  const modalAst = parseSource('modules/browser/pages/proxyPool/ProxyPoolCheckSettingsModal.tsx')
  const modalText = modalAst.getText()
  assert.equal(
    /Number\s*\([^)]+\)\s*\|\|/.test(modalText),
    false,
    'ProxyPoolCheckSettingsModal must NOT snap back any numeric input with Number(...) ||',
  )
  const modalEl = collectJsxElementsByTag(modalAst, new Set(['Modal']))[0]
  const onCloseAttr = getJsxAttributeNode(modalEl, 'onClose')
  assert.ok(onCloseAttr?.initializer?.getText(modalAst).includes('!saving'), 'ProxyPoolCheckSettingsModal Modal onClose must guard with !saving')
  const handleSaveClickFn = findFunctionNodeByName(modalAst, 'handleSaveClick')!
  const saveClickText = handleSaveClickFn.getText(modalAst)
  for (const field of ['bridgeStartTimeoutMs', 'speedIntervalMinutes', 'failureRetryMinutes', 'speedConcurrency']) {
    assert.ok(saveClickText.includes(field), `handleSaveClick must validate ${field} before calling onSave()`)
  }
  const numericInputs = collectJsxElementsByTag(modalEl.parent, new Set(['Input'])).filter(
    (el) => getStringAttributeValue(el, 'type') === 'number',
  )
  assert.equal(numericInputs.length, 4, 'ProxyPoolCheckSettingsModal should render 4 type="number" settings inputs')
  for (const inputEl of numericInputs) {
    const disabledAttr = getJsxAttributeNode(inputEl, 'disabled')
    assert.ok(disabledAttr?.initializer?.getText(modalAst).includes('saving'), 'Each numeric <Input> must pass disabled={saving}')
  }

  // 6. BrowserListPage wires sortBy={filters.sortBy} to BrowserProfilesPanel, and BrowserProfileCard aligns to last_start_desc
  const listPageAst = parseSource('modules/browser/pages/BrowserListPage.tsx')
  const panelEl = collectJsxElementsByTag(listPageAst, new Set(['BrowserProfilesPanel']))[0]
  assert.ok(panelEl, 'BrowserListPage must render <BrowserProfilesPanel>')
  const sortByAttr = getJsxAttributeNode(panelEl, 'sortBy')
  assert.ok(sortByAttr?.initializer?.getText(listPageAst).includes('filters.sortBy'), 'BrowserListPage must pass sortBy={filters.sortBy} to <BrowserProfilesPanel>')

  const panelAst = parseSource('modules/browser/components/BrowserProfilesPanel.tsx')
  const cardFn = findFunctionNodeByName(panelAst, 'BrowserProfileCard')!
  const cardText = cardFn.getText(panelAst)
  assert.ok(
    cardText.includes('last_start_desc') && cardText.includes('最近启动时间') && cardText.includes('未启动'),
    'BrowserProfileCard must also align to last_start_desc with 最近启动时间 and 未启动 fallback',
  )
})

test('Live UX #1-#4: Toast anchored bottom-right without top-right overlap and Vanilla hides invalid fingerprint controls', () => {
  const toastSrc = readSrc('shared/components/Toast.tsx')
  assert.ok(toastSrc.includes('bottom-3 right-3'), 'ToastContainer must anchor to bottom-right')
  assert.equal(toastSrc.includes('right-3 top-3'), false, 'ToastContainer must NOT cover top-right header CTAs')
  assert.equal(toastSrc.includes('visual.iconBackground'), false, 'ToastItem must NOT render oversized pastel icon background box')

  const fpSrc = readSrc('modules/browser/components/FingerprintPanel.tsx')
  assert.ok(fpSrc.includes('!isVanilla && ('), 'FingerprintPanel must gate invalid sections under Vanilla mode')
  assert.ok(fpSrc.includes('!isAliasmode && !isVanilla'), 'FingerprintPanel must hide brand/platform/CPU fields under Vanilla mode')
  assert.ok(fpSrc.includes('Vanilla 原生模式仅保留语言设置；时区继承宿主机'), 'FingerprintPanel must display accurate Vanilla subtitle')

  const actionsSrc = readSrc('modules/browser/pages/browserList/useBrowserProfileActions.ts')
  assert.ok(actionsSrc.includes('stripDuplicateActionPrefix'), 'useBrowserProfileActions must deduplicate repeated failure prefixes')
  assert.ok(actionsSrc.includes("path: '/browser/cores'") && actionsSrc.includes('前往内核管理'), 'useBrowserProfileActions must link to /browser/cores when missing core')
})

test('Live UX Plan A: PageHeader top-left back button unified across all 4 sub-pages', () => {
  const pageHeaderAst = parseSource('shared/components/PageHeader.tsx')
  assert.ok(pageHeaderAst.getText().includes('onBack'), 'PageHeader must define onBack prop')
  assert.ok(collectJsxElementsByTag(pageHeaderAst, new Set(['ArrowLeft'])).length === 1, 'PageHeader must render <ArrowLeft>')
  assert.ok(collectJsxElementsByTag(pageHeaderAst, new Set(['Tooltip'])).length === 1, 'PageHeader back button must wrap in <Tooltip>')
  assert.ok(collectJsxElementsByTag(pageHeaderAst, new Set(['Button'])).length === 1, 'PageHeader back button must render <Button>')

  const subPages = [
    'modules/browser/pages/BrowserDetailPage.tsx',
    'modules/browser/pages/BrowserEditPage.tsx',
    'modules/backup/channels/s3/S3ConfigPage.tsx',
    'modules/browser/pages/proxyPool/ProxySourceAlignPage.tsx',
  ]
  for (const file of subPages) {
    const ast = parseSource(file)
    const headers = collectJsxElementsByTag(ast, new Set(['PageHeader']))
    assert.equal(headers.length, 1, `${file} must render one <PageHeader>`)
    assert.ok(hasAttribute(headers[0], 'onBack'), `${file} <PageHeader> must pass onBack`)
    const actionsAttr = getJsxAttributeNode(headers[0], 'actions')
    const actionsText = actionsAttr?.initializer?.getText(ast) ?? ''
    assert.equal(/返回列表|返回详情|返回备份/.test(actionsText), false, `${file} must NOT place back button inside PageHeader actions`)
  }
})

test('Live UX Plan 1: DropdownMenu prevents wrapping and CoreManagement header dropdowns use distinct icons and honest labels', () => {
  const dropdownSrc = readSrc('shared/components/DropdownMenu.tsx')
  assert.ok(dropdownSrc.includes('whitespace-nowrap'), 'DropdownMenuItem must include whitespace-nowrap')
  assert.ok(dropdownSrc.includes('[&>svg]:shrink-0'), 'DropdownMenuItem must prevent icon compression')

  const coreAst = parseSource('modules/browser/pages/CoreManagementPage.tsx')
  const coreText = coreAst.getText()
  assert.equal(coreText.includes('可执行文件'), false, 'CoreManagementPage must NOT show misleading 可执行文件 label')
  assert.ok(coreText.includes('内核压缩包'), 'CoreManagementPage must label archive import as 内核压缩包')
  assert.ok(coreText.includes('本地解压目录'), 'CoreManagementPage must label directory import as 本地解压目录')
  assert.ok(coreText.includes('本地浏览器'), 'CoreManagementPage must label system browser import as 本地浏览器')

  for (const icon of ['FileArchive', 'FolderOpen', 'Monitor', 'FolderSearch', 'Plus']) {
    assert.ok(collectJsxElementsByTag(coreAst, new Set([icon])).length >= 1, `CoreManagementPage must render <${icon}> in header dropdowns`)
  }
  const menuItems = collectJsxElementsByTag(coreAst, new Set(['DropdownMenuItem']))
  for (const item of menuItems) {
    const parentText = ts.isJsxElement(item.parent) ? item.parent.getText(coreAst) : ''
    assert.equal(parentText.includes('<ArrowDownToLine'), false, 'CoreManagementPage DropdownMenuItem must NOT repeat ArrowDownToLine')
  }
})

// ─── 29-Item UI/UX Upgrade Batch: Primitives, A11y, Clarity & Rejections ────────

test('29-item Batch (Item #1): Button loading uses aria-busy + opacity-0 (no visibility:hidden/invisible) and zero {!loading && <Icon />} patches', () => {
  const buttonFile = 'shared/components/Button.tsx'
  const buttonAst = parseSource(buttonFile)
  const buttonText = buttonAst.getText()

  const nativeButtons = collectJsxElementsByTag(buttonAst, new Set(['button']))
  assert.equal(nativeButtons.length, 1, 'Button.tsx must render one native <button>')
  assert.ok(hasAttribute(nativeButtons[0], 'aria-busy'), 'Button.tsx <button> must set aria-busy')
  assert.ok(buttonText.includes('opacity-0'), 'Button.tsx must hide loading content with opacity-0 to preserve width & a11y tree')
  assert.equal(/visibility\s*:\s*['"]?hidden\b/.test(buttonText), false, 'Button.tsx must NOT use visibility: hidden')
  assert.equal(/\binvisible\b/.test(buttonText), false, 'Button.tsx must NOT use Tailwind invisible class')

  const modulesDir = path.join(FRONTEND_SRC_DIR, 'modules')
  const moduleFiles = walkFiles(modulesDir).filter((p) => p.endsWith('.tsx') && !p.endsWith('.test.tsx'))
  const doubleIconPatches: string[] = []

  for (const fullPath of moduleFiles) {
    const relPath = path.relative(FRONTEND_SRC_DIR, fullPath).replace(/\\/g, '/')
    const sourceFile = parseSource(relPath, fs.readFileSync(fullPath, 'utf8'))
    const buttons = collectJsxElementsByTag(sourceFile, new Set(['Button']))
    for (const btn of buttons) {
      if (!ts.isJsxElement(btn.parent)) continue
      for (const child of btn.parent.children) {
        if (!ts.isJsxExpression(child) || !child.expression || !ts.isBinaryExpression(child.expression)) continue
        if (child.expression.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken) continue
        const leftText = child.expression.left.getText(sourceFile)
        const rightText = child.expression.right.getText(sourceFile)
        if (/!\s*(?:loading|isLoading)\b/.test(leftText) && /<[A-Z][A-Za-z0-9]*/.test(rightText)) {
          const line = sourceFile.getLineAndCharacterOfPosition(child.getStart(sourceFile)).line + 1
          doubleIconPatches.push(`${relPath}:${line}: ${child.getText(sourceFile)}`)
        }
      }
    }
  }

  assert.deepEqual(
    doubleIconPatches,
    [],
    `Callers must pass Button icon prop instead of {!loading && <Icon />}:\n${doubleIconPatches.join('\n')}`,
  )
})

test('29-item Batch (Item #2): Table preserves <thead> during loading (empty skeleton and non-empty refresh)', () => {
  const tableFile = 'shared/components/Table.tsx'
  const tableAst = parseSource(tableFile)
  const tableText = tableAst.getText()

  const tables = collectJsxElementsByTag(tableAst, new Set(['table']))
  assert.equal(tables.length, 1, 'Table.tsx must render one <table>')
  assert.ok(hasAttribute(tables[0], 'aria-busy'), 'Table.tsx <table> must set aria-busy')

  const theads = collectJsxElementsByTag(tableAst, new Set(['thead']))
  assert.equal(theads.length, 1, 'Table.tsx must unconditionally render <thead> inside <table>')
  assert.equal(hasAncestorTag(theads[0], new Set(['table'])), true, '<thead> must reside inside <table>')

  // Verify <thead> is a direct JSX child of <table> (not conditional on !loading)
  const tableParent = theads[0].parent?.parent
  assert.ok(tableParent && ts.isJsxElement(tableParent) && getTagName(tableParent.openingElement.tagName) === 'table', '<thead> must remain unconditionally mounted under <table>')

  assert.ok(tableText.includes('loading && data.length === 0'), 'Table.tsx must handle empty skeleton state')
  assert.ok(tableText.includes('loading && data.length > 0'), 'Table.tsx must handle non-empty refresh state without collapsing rows')
  assert.ok(collectJsxElementsByTag(tableAst, new Set(['Skeleton'])).length >= 1, 'Table.tsx must render <Skeleton> rows when loading && data.length === 0')
})

test('29-item Batch (Items #13 & #25): Modal ConfirmModalProps requires title & confirmText and modules avoid vague 确认/确定 XX labels', () => {
  const modalFile = 'shared/components/Modal.tsx'
  const modalAst = parseSource(modalFile)
  let foundConfirmProps = false

  visitAst(modalAst, (node) => {
    if (!ts.isInterfaceDeclaration(node) || node.name.text !== 'ConfirmModalProps') return
    foundConfirmProps = true
    const props = new Map<string, ts.PropertySignature>()
    for (const member of node.members) {
      if (ts.isPropertySignature(member) && ts.isIdentifier(member.name)) {
        props.set(member.name.text, member)
      }
    }
    const titleProp = props.get('title')
    const confirmTextProp = props.get('confirmText')
    assert.ok(titleProp && !titleProp.questionToken, 'ConfirmModalProps.title must be required')
    assert.ok(confirmTextProp && !confirmTextProp.questionToken, 'ConfirmModalProps.confirmText must be required')
  })
  assert.equal(foundConfirmProps, true, 'Modal.tsx must export ConfirmModalProps')

  const confirmFn = findFunctionNodeByName(modalAst, 'ConfirmModal')
  assert.ok(confirmFn, 'Modal.tsx must define ConfirmModal')
  const confirmFnText = confirmFn.getText(modalAst)
  assert.equal(/\btitle\s*=\s*['"]确认/.test(confirmFnText), false, 'ConfirmModal must not default title to 确认...')
  assert.equal(/\bconfirmText\s*=\s*['"]确定/.test(confirmFnText), false, 'ConfirmModal must not default confirmText to 确定')

  const vagueConfirmLabelRe = /^(?:确认|确定)(?:删除|复制|清空|移动|应用|切换|创建|重新生成|恢复|导入|还原|重置)?$/
  const moduleFiles = walkFiles(path.join(FRONTEND_SRC_DIR, 'modules')).filter((p) => p.endsWith('.tsx') && !p.endsWith('.test.tsx'))
  const violations: string[] = []

  for (const fullPath of moduleFiles) {
    const relPath = path.relative(FRONTEND_SRC_DIR, fullPath).replace(/\\/g, '/')
    const sourceFile = parseSource(relPath, fs.readFileSync(fullPath, 'utf8'))

    for (const cm of collectJsxElementsByTag(sourceFile, new Set(['ConfirmModal']))) {
      const confirmText = getStringAttributeValue(cm, 'confirmText')?.trim()
      if (confirmText && vagueConfirmLabelRe.test(confirmText)) {
        const line = sourceFile.getLineAndCharacterOfPosition(cm.getStart(sourceFile)).line + 1
        violations.push(`${relPath}:${line}: ConfirmModal confirmText="${confirmText}"`)
      }
    }

    for (const btn of collectJsxElementsByTag(sourceFile, new Set(['Button']))) {
      if (!ts.isJsxElement(btn.parent)) continue
      for (const child of btn.parent.children) {
        if (!ts.isJsxText(child)) continue
        const txt = child.getText().trim()
        if (txt && vagueConfirmLabelRe.test(txt)) {
          const line = sourceFile.getLineAndCharacterOfPosition(btn.getStart(sourceFile)).line + 1
          violations.push(`${relPath}:${line}: Button label="${txt}"`)
        }
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Action labels must be explicit verbs instead of generic 确认/确定 XX:\n${violations.join('\n')}`,
  )

  const coreSrc = readSrc('modules/browser/pages/CoreManagementPage.tsx')
  assert.equal(coreSrc.includes('title="确认删除"'), false, 'CoreManagementPage must use explicit 删除内核 title')
  const poolSrc = readSrc('modules/browser/pages/ProxyPoolPage.tsx')
  assert.equal(poolSrc.includes('title="确认删除"'), false, 'ProxyPoolPage must use explicit 删除代理 title')
})

test('29-item Batch (Item #19): zero <Link><Button> or <Link><button> dual-focus nesting across frontend/src/modules/', () => {
  const moduleFiles = walkFiles(path.join(FRONTEND_SRC_DIR, 'modules')).filter((p) => p.endsWith('.tsx') && !p.endsWith('.test.tsx'))
  const violations: string[] = []
  const linkTags = new Set(['Link', 'NavLink'])

  for (const fullPath of moduleFiles) {
    const relPath = path.relative(FRONTEND_SRC_DIR, fullPath).replace(/\\/g, '/')
    const sourceFile = parseSource(relPath, fs.readFileSync(fullPath, 'utf8'))
    const buttons = collectJsxElementsByTag(sourceFile, new Set(['Button', 'button']))
    for (const btn of buttons) {
      if (hasAncestorTag(btn, linkTags)) {
        const line = sourceFile.getLineAndCharacterOfPosition(btn.getStart(sourceFile)).line + 1
        violations.push(`${relPath}:${line}: <${getTagName(btn.tagName)}> nested inside <Link>`)
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Found forbidden <Link><Button> dual-focus nesting:\n${violations.join('\n')}`,
  )
})

test('29-item Batch (Reject #2, Reject #3 & #8/#10/#20/#23/#28): anti-footgun hints, stopped badges, single PageHeader, and status hygiene', () => {
  // Reject #2 & Item #26: OpenListConfigModal keeps /dav and global Token hints without redundant unconfigured password hint
  const openListSrc = readSrc('modules/backup/channels/openlist/OpenListConfigModal.tsx')
  assert.ok(openListSrc.includes('/dav'), 'OpenListConfigModal must retain WebDAV /dav anti-footgun hint (Reject #2)')
  assert.ok(
    openListSrc.includes('OpenList 服务端全局 Token') && openListSrc.includes('/api/auth/login'),
    'OpenListConfigModal must retain global Token vs /api/auth/login anti-footgun hint (Reject #2)',
  )
  assert.ok(
    openListSrc.includes("settings.passwordConfigured ? '留空沿用已保存密码' : undefined"),
    'OpenListConfigModal must omit redundant hint when password is not yet configured (Item #26)',
  )

  // Reject #3 & Item #15: ExtensionManagementCards retains 已启用/已停用 dot badges and <ArrowDownToLine>
  const extCardsAst = parseSource('modules/browser/pages/ExtensionManagementCards.tsx')
  const extCardsText = extCardsAst.getText()
  assert.ok(extCardsText.includes("'stopped'") && extCardsText.includes('已启用') && extCardsText.includes('已停用'), 'ExtensionManagementCards must retain 已启用/已停用 stopped dot badge (Reject #3)')
  assert.ok(collectJsxElementsByTag(extCardsAst, new Set(['ArrowDownToLine'])).length >= 1, 'ExtensionManagementCards must retain <ArrowDownToLine>')

  // Item #10.2: SettingsPage & BrowserDetailPage mount one permanent <PageHeader> and provide error retry
  for (const pageFile of ['modules/settings/SettingsPage.tsx', 'modules/browser/pages/BrowserDetailPage.tsx']) {
    const ast = parseSource(pageFile)
    const headers = collectJsxElementsByTag(ast, new Set(['PageHeader']))
    assert.equal(headers.length, 1, `${pageFile} must render a single permanent <PageHeader>`)
    assert.ok(ast.getText().includes('重试'), `${pageFile} must provide a retry action on load error`)
  }

  // Item #8: BackupScopeModal running instances drop green success badge; BrowserLogsPage INFO/DEBUG drop blue info badge
  const backupScopeSrc = readSrc('modules/backup/components/BackupScopeModal.tsx')
  assert.equal(/runningProfiles\.map[\s\S]{0,240}variant="success"/.test(backupScopeSrc), false, 'BackupScopeModal running instance chips must not use green success badge inside amber warning box')
  const logsSrc = readSrc('modules/browser/pages/BrowserLogsPage.tsx')
  assert.equal(/entry\.level\s*===\s*'INFO'|variant="info"/.test(logsSrc), false, 'BrowserLogsPage INFO/DEBUG levels must not use blue info badge')

  // Item #20, #23, #28: TagManagementPage no fullscreen Loading & no input inside button; ProxyChainModal closable={!saving}; BrowserDetailPage AppWindow; NotificationsPage no fake hover
  const tagSrc = readSrc('modules/browser/pages/TagManagementPage.tsx')
  assert.equal(/<Loading\b[^>]*fullscreen/.test(tagSrc), false, 'TagManagementPage must not render fullscreen blocking <Loading>')
  const tagAst = parseSource('modules/browser/pages/TagManagementPage.tsx', tagSrc)
  for (const inputEl of collectJsxElementsByTag(tagAst, new Set(['input']))) {
    assert.equal(hasAncestorTag(inputEl, new Set(['button', 'Button'])), false, 'TagManagementPage must not nest <input> inside <button>')
  }

  const chainModalAst = parseSource('modules/browser/pages/proxyPool/ProxyChainModal.tsx')
  const chainModal = collectJsxElementsByTag(chainModalAst, new Set(['Modal']))[0]
  const closableAttr = getJsxAttributeNode(chainModal, 'closable')
  assert.equal(closableAttr?.initializer?.getText(chainModalAst).replace(/\s+/g, ''), '{!saving}', 'ProxyChainModal must set closable={!saving}')

  const detailAst = parseSource('modules/browser/pages/BrowserDetailPage.tsx')
  assert.ok(collectJsxElementsByTag(detailAst, new Set(['AppWindow'])).length >= 1, 'BrowserDetailPage must use <AppWindow> for foreground action')

  const notifAst = parseSource('modules/notifications/NotificationsPage.tsx')
  const articles = collectJsxElementsByTag(notifAst, new Set(['article']))
  assert.ok(articles.length >= 1, 'NotificationsPage must render <article> notification items')
  for (const article of articles) {
    const cls = article.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === 'className')?.getText(notifAst) ?? ''
    assert.equal(cls.includes('hover:bg-[var(--color-bg-primary)]'), false, 'NotificationsPage non-clickable <article> must not use fake hover background')
  }
})

test('R1 (M1): ProxyPickerModal, ProxyPickerModal.rows, ProxyImportModal, and ProxyPoolImportModal DESIGN.md & interaction contracts', () => {
  // 1. ProxyPickerModal shell, pinned subheader, rail, 3-state UX, cancellation guard, and importMounted lifecycle
  const pickerFile = 'modules/browser/components/ProxyPickerModal.tsx'
  const pickerAst = parseSource(pickerFile)
  const pickerSrc = pickerAst.getText()

  const pickerModals = collectJsxElementsByTag(pickerAst, new Set(['Modal']))
  assert.equal(pickerModals.length, 1, `${pickerFile} must render one <Modal>`)
  assert.equal(getStringAttributeValue(pickerModals[0], 'size'), 'lg', `${pickerFile} <Modal> must use size="lg"`)
  assert.equal(getStringAttributeValue(pickerModals[0], 'height'), 'min(600px, 84vh)', `${pickerFile} <Modal> must lock height`)
  const subheaderAttr = getJsxAttributeNode(pickerModals[0], 'subheader')
  assert.ok(subheaderAttr?.initializer, `${pickerFile} <Modal> must pin toolbar in subheader prop`)
  const subheaderText = subheaderAttr.initializer.getText(pickerAst)
  assert.ok(subheaderText.includes('仅看未占用') && subheaderText.includes('导入代理') && subheaderText.includes('全部测速'), `${pickerFile} subheader must contain filter, import, and batch speedtest controls`)

  assert.ok(pickerSrc.includes('w-[176px]') && pickerSrc.includes('bg-[var(--color-bg-shell)]'), `${pickerFile} group rail must use w-[176px] and --color-bg-shell`)
  assert.ok(pickerSrc.includes('loadSeqRef') && pickerSrc.includes('openRef'), `${pickerFile} loadData must guard against stale async responses across open/close`)
  assert.ok(pickerSrc.includes('importMounted') && pickerSrc.includes('setImportMounted(false)'), `${pickerFile} must preserve draft across mid-session import close and reset on modal close/import completion`)
  assert.ok(pickerSrc.includes('length: 6') && collectJsxElementsByTag(pickerAst, new Set(['Skeleton'])).length >= 3, `${pickerFile} loading state must render 6 structured <Skeleton> rows`)
  assert.equal(pickerSrc.includes('加载中...'), false, `${pickerFile} must not render bare 加载中... text`)
  assert.ok(pickerSrc.includes('重试') && pickerSrc.includes('清空筛选') && pickerSrc.includes('导入代理'), `${pickerFile} must render error retry and differentiated empty CTAs`)

  // 2. ProxyPickerModal.rows high-SNR surface, inset selection ring, enabled speedtest on unavailable, and latency Tooltip
  const rowsFile = 'modules/browser/components/ProxyPickerModal.rows.tsx'
  const rowsAst = parseSource(rowsFile)
  const rowsSrc = rowsAst.getText()

  const groupItemFn = findFunctionNodeByName(rowsAst, 'GroupItem')
  assert.ok(groupItemFn, `${rowsFile} must define GroupItem`)
  const groupItemText = groupItemFn.getText(rowsAst)
  assert.ok(groupItemText.includes('bg-[#FFFFFF]') && groupItemText.includes('border-[var(--color-border-muted)]'), 'GroupItem active state must use elevated #FFFFFF surface with muted border')
  assert.equal(groupItemText.includes('bg-[#EFF6FF]') || groupItemText.includes('text-[#1D4ED8]'), false, 'GroupItem must not use heavy blue slab highlight')

  const proxyRowFn = findFunctionNodeByName(rowsAst, 'ProxyRow')
  assert.ok(proxyRowFn, `${rowsFile} must define ProxyRow`)
  const proxyRowText = proxyRowFn.getText(rowsAst)
  assert.ok(proxyRowText.includes('ring-1 ring-inset ring-[#2563EB]/25'), 'ProxyRow selected state must use full-perimeter inset ring')
  assert.equal(/\bborder-l-/.test(rowsSrc), false, `${rowsFile} must not use left border indicator bars`)
  assert.equal(rowsSrc.includes('<Badge'), false, `${rowsFile} must not render stacked <Badge> walls`)
  assert.equal(/已绑[\s\S]{0,80}stopPropagation/.test(proxyRowText), false, 'ProxyRow occupancy wrapper must not swallow row selection clicks via stopPropagation')

  const speedtestButtons = collectJsxElementsByTag(proxyRowFn, new Set(['button'])).filter((btn) => {
    const parentText = ts.isJsxElement(btn.parent) ? btn.parent.getText(rowsAst) : ''
    return parentText.includes('HeartPulse')
  })
  assert.equal(speedtestButtons.length, 1, 'ProxyRow must render one <HeartPulse> speedtest button')
  assert.ok(hasAncestorTag(speedtestButtons[0], new Set(['Tooltip'])), 'ProxyRow speedtest button must wrap in <Tooltip>')
  assert.ok(hasAttribute(speedtestButtons[0], 'aria-label'), 'ProxyRow speedtest button must set aria-label')
  const disabledExpr = getJsxAttributeNode(speedtestButtons[0], 'disabled')?.initializer?.getText(rowsAst) ?? ''
  assert.equal(disabledExpr.includes('unavailable'), false, 'ProxyRow speedtest button must remain enabled when unavailable === true')
  const speedtestStopWrapper = collectJsxElementsByTag(proxyRowFn, new Set(['span'])).find((el) => {
    const onClickExpr = getJsxAttributeNode(el, 'onClick')?.initializer?.getText(rowsAst) ?? ''
    const spanText = ts.isJsxElement(el.parent) ? el.parent.getText(rowsAst) : ''
    return onClickExpr.includes('stopPropagation') && spanText.includes('HeartPulse')
  })
  assert.ok(speedtestStopWrapper, 'ProxyRow speedtest Tooltip+button must be wrapped in a stopPropagation container so disabled clicks do not bubble to row selection')

  const speedBadgeFn = findFunctionNodeByName(rowsAst, 'SpeedBadge')
  assert.ok(speedBadgeFn, `${rowsFile} must define SpeedBadge`)
  const speedBadgeText = speedBadgeFn.getText(rowsAst)
  assert.ok(speedBadgeText.includes('min-w-[88px]') && speedBadgeText.includes('whitespace-nowrap'), 'SpeedBadge must enforce fixed-width non-wrapping latency column')
  assert.ok(collectJsxElementsByTag(speedBadgeFn, new Set(['Tooltip'])).length >= 1, 'SpeedBadge must move engine/error details into <Tooltip>')

  // 3. ProxyPoolImportModal step indicator, pinned Tabs header, and fixed preview table math for 720px lg modal
  const poolImportFile = 'modules/browser/pages/proxyPool/ProxyPoolImportModal.tsx'
  const poolImportAst = parseSource(poolImportFile)
  const poolImportSrc = poolImportAst.getText()
  assert.ok(poolImportSrc.includes('1/2 配置来源') && poolImportSrc.includes('2/2 确认导入节点'), `${poolImportFile} must show 1/2 & 2/2 step indicators`)

  const previewTables = collectJsxElementsByTag(poolImportAst, new Set(['Table']))
  assert.equal(previewTables.length, 1, `${poolImportFile} must render one preview <Table>`)
  assert.equal(getStringAttributeValue(previewTables[0], 'tableLayout'), 'fixed', `${poolImportFile} preview <Table> must use tableLayout="fixed"`)
  assert.equal(getNumericAttributeValue(previewTables[0], 'tableMinWidth'), 640, `${poolImportFile} preview <Table> must use tableMinWidth={640}`)

  const fixedPreviewColKeys = ['type', 'port', 'actions']
  let fixedWidthSum = 0
  for (const key of fixedPreviewColKeys) {
    const col = findColumnObject(poolImportAst, key)
    assert.ok(col, `${poolImportFile} must define ${key} preview column`)
    const w = getColumnNumericWidth(col)
    assert.ok(w !== null && w > 0, `${poolImportFile} ${key} column must define numeric width`)
    fixedWidthSum += w
  }
  assert.ok(fixedWidthSum <= 300, `${poolImportFile} fixed preview columns sum (${fixedWidthSum}px) must stay <= 300px so fluid proxyName & server never overflow 680px inner modal width`)
  const typeCol = findColumnObject(poolImportAst, 'type')!
  assert.ok((getColumnNumericWidth(typeCol) ?? 0) >= 104, `${poolImportFile} type column width must be >= 104px for protocols like hysteria2/shadowsocks`)
  assert.ok(typeCol.getText(poolImportAst).includes('max-w-full') && typeCol.getText(poolImportAst).includes('truncate'), `${poolImportFile} type protocol pill must apply max-w-full truncate`)
  for (const fluidKey of ['proxyName', 'server']) {
    const col = findColumnObject(poolImportAst, fluidKey)
    assert.ok(col, `${poolImportFile} must define ${fluidKey} preview column`)
    assert.equal(getColumnNumericWidth(col), null, `${poolImportFile} ${fluidKey} column must stay fluid without fixed width`)
  }

  // 4. ProxyImportModal avoids nested setState inside setPreviewList updater
  const proxyImportSrc = readSrc('modules/browser/components/ProxyImportModal.tsx')
  assert.equal(/setPreviewList\s*\(\s*prev\s*=>\s*\{[\s\S]*setRemovedPreviewProxyNames/.test(proxyImportSrc), false, 'ProxyImportModal handleRemovePreviewProxy must not nest setRemovedPreviewProxyNames inside setPreviewList updater')
})
