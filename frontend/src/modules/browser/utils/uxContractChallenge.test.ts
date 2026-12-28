import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { extractErrorMessage } from '../../../shared/utils/errors.ts'
import { getNotificationMessageView } from '../../../shared/notifications/message.ts'
import { useLayoutStore } from '../../../store/layoutStore.ts'
import {
  formatLatencyLabel,
  formatProfileProxySummary,
  getLatencyToneClass,
  isDirectProxyConfig,
  maskProxyUriOrConfig,
} from './proxyStatusDisplay.ts'

const UTILS_DIR = path.dirname(fileURLToPath(import.meta.url))
const FRONTEND_SRC_DIR = path.resolve(UTILS_DIR, '../../..')

function readSrc(relativePath: string): string {
  return fs.readFileSync(path.join(FRONTEND_SRC_DIR, relativePath), 'utf8')
}

function walkTsFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...walkTsFiles(fullPath))
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.test.ts')) {
      out.push(fullPath)
    }
  }
  return out
}

test('R1.11: extractErrorMessage, resolveUpdateError, and getNotificationMessageView preserve raw Wails string rejections', () => {
  const rawTimeout = 'dial tcp 10.0.0.1:443: i/o timeout'
  const rawS3 = 'operation error S3: ListObjectsV2, https response error StatusCode: 403, api error AccessDenied: Access Denied'

  assert.equal(extractErrorMessage(rawTimeout, '操作失败'), rawTimeout)
  assert.equal(extractErrorMessage({ error: rawS3 }, '加载失败'), rawS3)
  assert.equal(extractErrorMessage({ detail: { cause: 'connection refused' } }, '连接失败'), 'connection refused')

  const updateErrorsSrc = readSrc('modules/profile/updateErrors.ts')
  assert.ok(updateErrorsSrc.includes('extractErrorMessage(error, fallback)'), 'resolveUpdateError must delegate directly to extractErrorMessage')

  const longPayload = `备份上传失败: ${rawS3} ` + 'x'.repeat(180)
  const view = getNotificationMessageView(longPayload, 'backup')
  assert.ok(view.copyText?.includes('AccessDenied'), 'copyText must preserve raw AccessDenied')
  assert.ok(view.details?.includes('AccessDenied'), 'details must preserve raw AccessDenied')
})

test('R1.11: no module or shared catch handler swallows Wails string rejections via "instanceof Error ? ... : fallback"', () => {
  const roots = [
    path.join(FRONTEND_SRC_DIR, 'modules'),
    path.join(FRONTEND_SRC_DIR, 'shared'),
  ]
  const files = roots.flatMap(walkTsFiles)
  const violations: string[] = []

  // Pattern: `e instanceof Error ? e.message : '硬编码中文'` drops Wails Promise string rejections!
  const swallowPattern = /\b[A-Za-z_][A-Za-z0-9_]*\s+instanceof\s+Error\s*\?\s*[A-Za-z_][A-Za-z0-9_]*\.message\s*:/

  for (const filePath of files) {
    const rel = path.relative(FRONTEND_SRC_DIR, filePath).replace(/\\/g, '/')
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/)
    lines.forEach((line, index) => {
      if (swallowPattern.test(line)) {
        violations.push(`${rel}:${index + 1}: ${line.trim()}`)
      }
    })
  }

  assert.deepEqual(
    violations,
    [],
    `Found catch handlers that swallow Wails string rejections with instanceof Error ternary:\n${violations.join('\n')}`,
  )
})

test('R1.5 & R2.5: direct:// display, ProxyPickerModal sort order, and __none__ vs __dynamic__ filter separation', () => {
  assert.equal(isDirectProxyConfig('__direct__', ''), true)
  assert.equal(isDirectProxyConfig('', 'DIRECT://'), true)
  assert.equal(formatLatencyLabel(0, true, true), '不适用')
  assert.equal(getLatencyToneClass(0, true, true), 'text-[var(--color-text-muted)]')

  const maskedVless = maskProxyUriOrConfig('vless://11111111-2222-3333-4444-555555555555@1.2.3.4:443?security=tls#node')
  assert.equal(maskedVless.includes('11111111-2222'), false)
  assert.ok(maskedVless.includes('1.2.3.4:443'))

  const dynamicSummary = formatProfileProxySummary({
    proxyMode: 'dynamic',
    proxyId: '',
    proxyConfig: '',
    proxyGroupName: 'US-Pool',
    proxyBindName: '',
  })
  assert.equal(dynamicSummary, '动态代理 · US-Pool')

  const pickerSrc = readSrc('modules/browser/components/ProxyPickerModal.tsx')
  const sortFnIdx = pickerSrc.indexOf('const getSortTuple')
  const directCheckIdx = pickerSrc.indexOf('if (isDirectProxyConfig(proxy.proxyId, proxy.proxyConfig))', sortFnIdx)
  const okCheckIdx = pickerSrc.indexOf('if (result?.ok && result.latencyMs >= 0)', sortFnIdx)
  assert.ok(sortFnIdx >= 0 && directCheckIdx > sortFnIdx && okCheckIdx > directCheckIdx, 'getSortTuple must check direct before latency ok')
  assert.ok(pickerSrc.includes('const unavailable = !isDirect && !!speedResult && !speedResult.ok'), 'ProxyPickerModal must never mark direct unavailable')

  // Tradeoff A Option B: ProxyPickerModal removes inline edit/delete and routes 管理代理池 → with onClose() before requestNavigation()
  assert.equal(
    fs.existsSync(path.join(FRONTEND_SRC_DIR, 'modules/browser/components/ProxyPickerModal.edit.tsx')),
    false,
    'ProxyPickerModal.edit.tsx must be removed under Tradeoff A Option B',
  )
  assert.equal(
    fs.existsSync(path.join(FRONTEND_SRC_DIR, 'modules/browser/pages/proxyPool/ProxyPoolPreviewModal.tsx')),
    false,
    'ProxyPoolPreviewModal.tsx must be merged into unified 2-step ProxyPoolImportModal',
  )
  assert.equal(pickerSrc.includes('ProxyPickerEditModal'), false, 'ProxyPickerModal must not reference removed ProxyPickerEditModal')
  assert.equal(pickerSrc.includes('ProxyChainModal'), false, 'ProxyPickerModal must not nest ProxyChainModal')
  const manageIdx = pickerSrc.indexOf('const handleManageProxyPool =')
  const closeIdx = pickerSrc.indexOf('onClose()', manageIdx)
  const navIdx = pickerSrc.indexOf("requestNavigation(() => navigate('/browser/proxy-pool'))", manageIdx)
  assert.ok(
    manageIdx >= 0 && closeIdx > manageIdx && navIdx > closeIdx && pickerSrc.includes('管理代理池 →'),
    'ProxyPickerModal 管理代理池 → must call onClose() before requestNavigation(() => navigate("/browser/proxy-pool"))',
  )
  const pickerRowsSrc = readSrc('modules/browser/components/ProxyPickerModal.rows.tsx')
  assert.equal(/\bonEdit\b|\bonDelete\b/.test(pickerRowsSrc), false, 'ProxyPickerModal.rows.tsx must not render inline edit/delete actions')

  const proxyImportSrc = readSrc('modules/browser/components/ProxyImportModal.tsx')
  assert.ok(proxyImportSrc.includes('ProxyPoolImportModal') && proxyImportSrc.includes("step={step}"), 'ProxyImportModal must use unified 2-step ProxyPoolImportModal')
  const poolImportSrc = readSrc('modules/browser/pages/proxyPool/ProxyPoolImportModal.tsx')
  assert.ok(poolImportSrc.includes("step?: 'input' | 'preview'") && poolImportSrc.includes("step === 'preview'"), 'ProxyPoolImportModal must support unified input/preview steps')
  const poolPageSrc = readSrc('modules/browser/pages/ProxyPoolPage.tsx')
  assert.ok(poolPageSrc.includes("step={previewModalOpen ? 'preview' : 'input'}"), 'ProxyPoolPage must drive unified 2-step ProxyPoolImportModal')

  const viewStateSrc = readSrc('modules/browser/pages/browserList/useBrowserListViewState.ts')
  assert.ok(viewStateSrc.includes("filters.proxyId === '__dynamic__'"))
  assert.ok(viewStateSrc.includes("if (profile.proxyMode === 'dynamic') return false"))
})

test('R1.2 & R1.3: extension default-install traps and BrowserLogsPage polling/filter invariants', () => {
  const profileExtSrc = readSrc('modules/browser/components/ProfileExtensionModal.tsx')
  assert.ok(profileExtSrc.includes('item.enabled && item.defaultInstall'))
  assert.ok(profileExtSrc.includes('setSelectedIds(defaultEnabledIds)'))
  assert.ok(profileExtSrc.includes('默认安装'))

  const extMgmtModalsSrc = readSrc('modules/browser/pages/ExtensionManagementModals.tsx')
  assert.ok(extMgmtModalsSrc.includes('Boolean(extension.enabled && extension.defaultInstall)'))
  assert.ok(extMgmtModalsSrc.includes('if (!current?.configured && sameStringSet(baseIds, nextIds)) return null'))

  const logsSrc = readSrc('modules/browser/pages/BrowserLogsPage.tsx')
  assert.ok(logsSrc.includes("useState('ALL')"))
  assert.ok(logsSrc.includes("setLevelFilter('ALL')"))
  assert.ok(logsSrc.includes('if (!autoScroll) return'))
  assert.ok(logsSrc.includes('nowTick - presetOffsetMs'))
})

test('R2.4 / R4.1 / R4.2: global zero-Wifi, >=12px font size, tableMinWidth <= 940, and Radix Tabs/Form/Toast A11y across all frontend/src', () => {
  const allFiles = walkTsFiles(FRONTEND_SRC_DIR)
  const wifiHits: string[] = []
  const smallTextHits: string[] = []
  const oversizedTables: string[] = []
  const danglingTabs: string[] = []

  for (const filePath of allFiles) {
    const rel = path.relative(FRONTEND_SRC_DIR, filePath).replace(/\\/g, '/')
    const content = fs.readFileSync(filePath, 'utf8')
    const lines = content.split(/\r?\n/)

    lines.forEach((line, idx) => {
      if (/\bWifi\b/.test(line)) {
        wifiHits.push(`${rel}:${idx + 1}`)
      }
      if (/text-\[(10|11)px\]/.test(line)) {
        smallTextHits.push(`${rel}:${idx + 1}: ${line.trim()}`)
      }
      const minWMatch = line.match(/tableMinWidth=\{(\d+)\}/)
      if (minWMatch && Number(minWMatch[1]) > 940) {
        oversizedTables.push(`${rel}:${idx + 1} (${minWMatch[1]})`)
      }
    })

    if (/<Tabs[\s>]/.test(content)) {
      const sf = ts.createSourceFile(rel, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
      let triggers = 0
      let contents = 0
      const visit = (node: ts.Node) => {
        if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
          const name = node.tagName.getText(sf)
          if (name === 'TabsTrigger') triggers += 1
          if (name === 'TabsContent') contents += 1
        }
        ts.forEachChild(node, visit)
      }
      visit(sf)
      if (triggers > 0 && contents < triggers) {
        danglingTabs.push(`${rel}: triggers=${triggers}, contents=${contents}`)
      }
    }
  }

  assert.deepEqual(wifiHits, [], `Found Wifi usages: ${wifiHits.join(', ')}`)
  assert.deepEqual(smallTextHits, [], `Found <12px font size classes: ${smallTextHits.join('\n')}`)
  assert.deepEqual(oversizedTables, [], `Found tableMinWidth > 940: ${oversizedTables.join(', ')}`)
  assert.deepEqual(danglingTabs, [], `Found Tabs missing TabsContent: ${danglingTabs.join(', ')}`)

  const formSrc = readSrc('shared/components/Form.tsx')
  assert.ok(formSrc.includes('useId()'))
  assert.ok(formSrc.includes('isDirectFormControl'))

  const toastSrc = readSrc('shared/components/Toast.tsx')
  assert.ok(toastSrc.includes('onMouseEnter'))
  assert.ok(toastSrc.includes('onMouseLeave'))
  assert.ok(toastSrc.includes('remainingMsRef'))
})

test('Polish: ProxyPoolTableCard, BackupHistoryTable, and CoreManagementPage enforce tableMinWidth <= 920', () => {
  const files = [
    'modules/browser/pages/proxyPool/ProxyPoolTableCard.tsx',
    'modules/backup/components/BackupHistoryTable.tsx',
    'modules/browser/pages/CoreManagementPage.tsx',
  ]

  for (const file of files) {
    const src = readSrc(file)
    const matches = [...src.matchAll(/tableMinWidth=\{(\d+)\}/g)]
    assert.ok(matches.length > 0, `${file} must declare numeric tableMinWidth`)
    for (const match of matches) {
      const value = Number(match[1])
      assert.ok(value > 0 && value <= 920, `${file} tableMinWidth (${value}) must be <= 920`)
    }
  }
})

test('BrowserEditPage dirty-navigation discard confirm executes pending navigation without premature onClose cancellation', () => {
  const store = useLayoutStore
  store.setState({ dirtyNavigationActive: false, pendingNavigationAction: null })

  const visited: string[] = []

  // Clean state: navigation executes immediately
  store.getState().requestNavigation(() => visited.push('/browser/proxy-pool'))
  assert.deepEqual(visited, ['/browser/proxy-pool'])
  assert.equal(store.getState().pendingNavigationAction, null)

  // Dirty state: navigation is queued rather than executed immediately
  store.getState().setDirtyNavigationActive(true)
  store.getState().requestNavigation(() => visited.push('/browser/cores'))
  assert.deepEqual(visited, ['/browser/proxy-pool'])
  assert.notEqual(store.getState().pendingNavigationAction, null)

  // Cancel preserves dirty guard and drops pending action
  store.getState().cancelPendingNavigation()
  assert.equal(store.getState().pendingNavigationAction, null)
  assert.equal(store.getState().dirtyNavigationActive, true)

  // Confirming when nothing is pending must return false and must NOT disarm dirtyNavigationActive
  assert.equal(store.getState().confirmPendingNavigation(), false)
  assert.equal(store.getState().dirtyNavigationActive, true)

  // Re-requesting a different route (or overwriting queued route) and confirming executes the latest route exactly once and clears guard
  store.getState().requestNavigation(() => visited.push('/browser/logs'))
  store.getState().requestNavigation(() => visited.push('/settings'))
  assert.equal(store.getState().confirmPendingNavigation(), true)
  assert.deepEqual(visited, ['/browser/proxy-pool', '/settings'])
  assert.equal(store.getState().dirtyNavigationActive, false)
  assert.equal(store.getState().pendingNavigationAction, null)

  // Idempotent second confirm (e.g. rapid double-click) does not replay navigation
  assert.equal(store.getState().confirmPendingNavigation(), false)
  assert.deepEqual(visited, ['/browser/proxy-pool', '/settings'])

  // Clearing dirtyNavigationActive drops any stale pendingNavigationAction
  store.getState().setDirtyNavigationActive(true)
  store.getState().requestNavigation(() => visited.push('/profile'))
  store.getState().setDirtyNavigationActive(false)
  assert.equal(store.getState().pendingNavigationAction, null)
  assert.equal(store.getState().confirmPendingNavigation(), false)
  assert.deepEqual(visited, ['/browser/proxy-pool', '/settings'])

  // AST contract: BrowserEditPage leave-confirm ConfirmModal must set preventAutoClose so onClose
  // cannot clear layoutStore.pendingNavigationAction before onConfirm runs confirmPendingNavigation()
  const editSrc = readSrc('modules/browser/pages/BrowserEditPage.tsx')
  const editSf = ts.createSourceFile('BrowserEditPage.tsx', editSrc, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let foundLeaveConfirmModal = false
  let hasPreventAutoClose = false
  let onCloseCancelsPending = false
  let onConfirmRunsPending = false
  let openUsesPendingAction = false

  const visit = (node: ts.Node) => {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      if (node.tagName.getText(editSf) === 'ConfirmModal') {
        const attrs = new Map<string, ts.JsxAttribute>()
        for (const prop of node.attributes.properties) {
          if (ts.isJsxAttribute(prop)) {
            attrs.set(prop.name.getText(editSf), prop)
          }
        }
        const titleAttr = attrs.get('title')
        const titleText = titleAttr?.initializer?.getText(editSf) ?? ''
        if (titleText.includes('放弃未保存的更改')) {
          foundLeaveConfirmModal = true
          const preventAttr = attrs.get('preventAutoClose')
          if (preventAttr) {
            const initText = preventAttr.initializer?.getText(editSf) ?? ''
            hasPreventAutoClose = !preventAttr.initializer || initText === '{true}'
          }
          openUsesPendingAction = (attrs.get('open')?.getText(editSf) ?? '').includes('pendingNavigationAction !== null')
          onCloseCancelsPending = (attrs.get('onClose')?.getText(editSf) ?? '').includes('cancelPendingNavigation')
          onConfirmRunsPending = (attrs.get('onConfirm')?.getText(editSf) ?? '').includes('confirmPendingNavigation')
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(editSf)

  assert.equal(foundLeaveConfirmModal, true, 'BrowserEditPage must render leave-confirm ConfirmModal')
  assert.equal(hasPreventAutoClose, true, 'Leave-confirm ConfirmModal must set preventAutoClose to avoid clearing pendingNavigationAction before onConfirm')
  assert.equal(openUsesPendingAction, true, 'Leave-confirm ConfirmModal must be driven by single atomic pendingNavigationAction slot')
  assert.equal(onCloseCancelsPending, true, 'Leave-confirm ConfirmModal onClose must call cancelPendingNavigation')
  assert.equal(onConfirmRunsPending, true, 'Leave-confirm ConfirmModal onConfirm must call confirmPendingNavigation')

  // handleBack routes dirty back-navigation through requestNavigation (immune to double-click double-navigation)
  const handleBackIdx = editSrc.indexOf('const handleBack =')
  const handleBackSnippet = editSrc.slice(handleBackIdx, handleBackIdx + 260)
  assert.ok(handleBackIdx >= 0 && handleBackSnippet.includes('requestNavigation(() => navigate(returnPath))'), 'handleBack must route dirty back-navigation through requestNavigation')

  // saveProfileCore (when present) must sync savedInitialState alongside initialSnapshot so discard after save-and-check stays clean
  const saveCoreIdx = editSrc.indexOf('const saveProfileCore =')
  if (saveCoreIdx >= 0) {
    const saveCoreEndIdx = editSrc.indexOf('const handleSave =', saveCoreIdx)
    const saveCoreBody = editSrc.slice(saveCoreIdx, saveCoreEndIdx)
    assert.ok(saveCoreBody.includes('setSavedInitialState('), 'saveProfileCore must update savedInitialState after saving')
  }

  // All global navigation entry points must guard dirty edits via requestNavigation
  for (const navFile of [
    'shared/layout/Sidebar.tsx',
    'modules/browser/components/QuickLaunchModal.tsx',
    'shared/components/Toast.tsx',
  ]) {
    const src = readSrc(navFile)
    assert.ok(src.includes('requestNavigation('), `${navFile} must route navigation through useLayoutStore.requestNavigation`)
  }

  // Verify ConfirmModal honors preventAutoClose before calling onClose()
  const modalSrc = readSrc('shared/components/Modal.tsx')
  const handleConfirmIdx = modalSrc.indexOf('const handleConfirm =')
  const preventIdx = modalSrc.indexOf('if (preventAutoClose)', handleConfirmIdx)
  const autoCloseIdx = modalSrc.indexOf('onClose()', handleConfirmIdx)
  assert.ok(handleConfirmIdx >= 0 && preventIdx > handleConfirmIdx && autoCloseIdx > preventIdx, 'ConfirmModal must short-circuit on preventAutoClose before calling onClose()')
})

test('29-item UX Batch: App Ctrl+K / quick-launch dialog guard, BatchSwitchCore running lock, and zero-nested-ConfirmModal flows', () => {
  // 1. App.tsx Ctrl+K & app:open-quick-launch must block penetration when any [role="dialog"] or non-quick_launch global modal is open
  const appSrc = readSrc('App.tsx')
  const ctrlKStart = appSrc.indexOf('if (key === "k")')
  const ctrlKEnd = appSrc.indexOf('if (isEditableKeyboardTarget', ctrlKStart)
  const ctrlKBlock = appSrc.slice(ctrlKStart, ctrlKEnd)
  assert.ok(
    ctrlKStart >= 0
      && ctrlKBlock.includes('activeGlobalModal')
      && ctrlKBlock.includes('quick_launch')
      && ctrlKBlock.includes('[role="dialog"]'),
    'App.tsx Ctrl+K handler must guard against open [role="dialog"] and non-quick_launch global modals',
  )
  const openQuickLaunchStart = appSrc.indexOf('const onOpenQuickLaunch =')
  const openQuickLaunchEnd = appSrc.indexOf('window.addEventListener("keydown"', openQuickLaunchStart)
  const openQuickLaunchBlock = appSrc.slice(openQuickLaunchStart, openQuickLaunchEnd)
  assert.ok(
    openQuickLaunchStart >= 0
      && openQuickLaunchBlock.includes('activeGlobalModal')
      && openQuickLaunchBlock.includes('quick_launch')
      && openQuickLaunchBlock.includes('[role="dialog"]'),
    'App.tsx app:open-quick-launch handler must guard against open [role="dialog"] and non-quick_launch global modals',
  )

  // 2. BatchSwitchCoreModal disables confirm when runningNames.length > 0
  const batchSwitchSrc = readSrc('modules/browser/components/BatchSwitchCoreModal.tsx')
  const batchSf = ts.createSourceFile('BatchSwitchCoreModal.tsx', batchSwitchSrc, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let foundSwitchConfirmBtn = false
  const visitBatch = (node: ts.Node) => {
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(batchSf) === 'Button') {
      if (node.getText(batchSf).includes('切换内核')) {
        foundSwitchConfirmBtn = true
        const disabledAttr = node.openingElement.attributes.properties.find(
          (p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText(batchSf) === 'disabled',
        )
        const expr = disabledAttr?.initializer?.getText(batchSf) ?? ''
        assert.ok(
          expr.includes('runningNames.length > 0') && expr.includes('cores.length === 0'),
          `BatchSwitchCoreModal confirm button disabled prop must block runningNames.length > 0 (got: ${expr})`,
        )
      }
    }
    ts.forEachChild(node, visitBatch)
  }
  visitBatch(batchSf)
  assert.equal(foundSwitchConfirmBtn, true, 'BatchSwitchCoreModal must render 切换内核 confirm Button')

  // 3. Tradeoff B & Item #12: BrowserListDialogs Trash modal, GroupManagementModal, and UpdateCheckModal avoid nested ConfirmModals
  const dialogsSrc = readSrc('modules/browser/pages/browserList/BrowserListDialogs.tsx')
  assert.equal(/<ConfirmModal\b/.test(dialogsSrc), false, 'BrowserListDialogs Trash modal must use in-modal confirmation views instead of nested <ConfirmModal>')
  assert.ok(dialogsSrc.includes('activeTrashConfirm'), 'BrowserListDialogs must manage Trash confirmation via activeTrashConfirm view state')
  assert.ok(dialogsSrc.includes('返回回收站列表'), 'BrowserListDialogs Trash confirmation view must provide a back-to-list action in subheader')

  for (const noNestFile of [
    'modules/browser/components/GroupManagementModal.tsx',
    'modules/profile/UpdateCheckModal.tsx',
  ]) {
    const src = readSrc(noNestFile)
    assert.equal(/<ConfirmModal\b/.test(src), false, `${noNestFile} must not nest <ConfirmModal>`)
  }

  // 4. Item #4 & #6 & BackupChannelConfigModal: removed embedded core CRUD, restrained hover on channel cards without cursor-pointer, draft-preserving OpenList round-trip
  const globalSettingsSrc = readSrc('modules/browser/components/GlobalBrowserSettingsModal.tsx')
  assert.equal(globalSettingsSrc.includes('BrowserCoreEditorModal'), false, 'GlobalBrowserSettingsModal must not embed core CRUD modal')
  assert.ok(globalSettingsSrc.includes('onOpenCoreManagement') && globalSettingsSrc.includes('管理内核 →'), 'GlobalBrowserSettingsModal must jump to CoreManagementPage via onOpenCoreManagement')
  const listPageSrc = readSrc('modules/browser/pages/BrowserListPage.tsx')
  assert.equal(listPageSrc.includes('BrowserCoreEditorModal'), false, 'BrowserListPage must not import or render BrowserCoreEditorModal')

  const channelModalSrc = readSrc('modules/backup/components/BackupChannelConfigModal.tsx')
  assert.ok(channelModalSrc.includes('status?.summary') && channelModalSrc.includes('!configured'), 'BackupChannelConfigModal must show configured summary and disable 测试 when !configured')
  const channelCardClassMatch = channelModalSrc.match(/className="([^"]*rounded-lg border[^"]*)"/)
  assert.ok(channelCardClassMatch, 'BackupChannelConfigModal must render channel card container with rounded-lg border')
  const channelCardClass = channelCardClassMatch[1]
  assert.ok(channelCardClass.includes('hover:border-[var(--color-border-strong)]'), 'BackupChannelConfigModal channel cards must apply restrained hover:border-[var(--color-border-strong)]')
  assert.ok(channelCardClass.includes('hover:bg-[var(--color-bg-row-hover)]'), 'BackupChannelConfigModal channel cards must apply restrained hover:bg-[var(--color-bg-row-hover)]')
  assert.ok(channelCardClass.includes('duration-150') && channelCardClass.includes('ease-[cubic-bezier(0.2,0,0,1)]'), 'BackupChannelConfigModal channel cards must use 150ms cubic-bezier(0.2,0,0,1) transition')
  assert.equal(channelCardClass.includes('cursor-pointer'), false, 'BackupChannelConfigModal non-row-clickable channel card div must NOT use cursor-pointer')
  assert.ok(channelModalSrc.includes('group-hover:bg-[var(--color-bg-surface)]') && channelModalSrc.includes('group-hover:text-[var(--color-text-primary)]'), 'BackupChannelConfigModal channel icon tile must respond to group-hover')

  const backupPageSrc = readSrc('modules/backup/BackupPage.tsx')
  assert.ok(backupPageSrc.includes('preservedScheduledDraft') && backupPageSrc.includes('selectLocalBackupDirectory'), 'BackupPage must support direct local directory config and draft-preserving OpenList round-trip')
})

test('R2: BackupTypeModal & ScheduledBackupModal gate hover feedback on interactive unselected states', () => {
  const backupTypeSrc = readSrc('modules/backup/components/BackupTypeModal.tsx')
  assert.ok(
    backupTypeSrc.includes('? \'border-[#2563EB] bg-[#EFF6FF]\'') && backupTypeSrc.includes(': selectable'),
    'BackupTypeModal must gate hover styling strictly on !selected && selectable so unavailable rows remain static',
  )
  assert.ok(
    backupTypeSrc.includes('hover:border-[var(--color-border-strong)]') && backupTypeSrc.includes('hover:bg-[var(--color-bg-row-hover)]'),
    'BackupTypeModal selectable unselected rows must apply restrained hover feedback',
  )

  const scheduledSrc = readSrc('modules/backup/components/ScheduledBackupModal.tsx')
  assert.ok(
    scheduledSrc.includes('!(saving || localConfiguring)'),
    'ScheduledBackupModal must gate hover styling strictly on !(saving || localConfiguring) && !selected',
  )
  assert.ok(
    scheduledSrc.includes('hover:border-[var(--color-border-strong)]') && scheduledSrc.includes('hover:bg-[var(--color-bg-row-hover)]'),
    'ScheduledBackupModal target rows must apply restrained hover feedback when interactive and unselected',
  )
})

test('R2: BackupPage & BackupHistoryTable eliminate local-tab flicker and busy-list race', () => {
  const backupPageSrc = readSrc('modules/backup/BackupPage.tsx')
  assert.ok(backupPageSrc.includes('configuredLocalDirectory={localBackupDirectory}'), 'BackupPage must pass configuredLocalDirectory to BackupHistoryTable')
  assert.ok(backupPageSrc.includes('localSettingsLoading={connectionsLoading}'), 'BackupPage must pass localSettingsLoading to BackupHistoryTable')

  const historySrc = readSrc('modules/backup/components/BackupHistoryTable.tsx')
  assert.ok(historySrc.includes('localSettingsReady'), 'BackupHistoryTable must track localSettingsReady state')
  assert.ok(historySrc.includes('localSettingsError'), 'BackupHistoryTable must track localSettingsError state')
  assert.ok(historySrc.includes('busyListCountRef'), 'BackupHistoryTable must decouple busy=list cleanup via busyListCountRef')
  assert.ok(historySrc.includes('loadLocalHistory(effectiveLocalDirectory'), 'handleFilterChange(local) must pass effectiveLocalDirectory rather than stale localDirectory')
  assert.ok(historySrc.includes('if (!localSettingsReady || localSettingsError)'), 'handleFilterChange(local) must retry local settings fetch when unready or errored')

  // Extract pure state helpers from BackupHistoryTable.tsx and test all state transitions at runtime
  const sf = ts.createSourceFile('BackupHistoryTable.tsx', historySrc, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const targetNames = new Set(['resolveEffectiveLocalDirectory', 'isBackupTableLoading', 'resolveBackupTableEmptyText'])
  const extractedSnippets: string[] = []
  ts.forEachChild(sf, (node) => {
    if (ts.isFunctionDeclaration(node) && node.name && targetNames.has(node.name.text)) {
      extractedSnippets.push(node.getText(sf))
    }
  })
  assert.equal(extractedSnippets.length, 3, 'BackupHistoryTable.tsx must export the 3 pure state helpers')

  const transpiled = ts.transpileModule(extractedSnippets.join('\n\n'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const helperModule = { exports: {} as Record<string, (...args: unknown[]) => unknown> }
  const runHelpers = new Function('exports', transpiled)
  runHelpers(helperModule.exports)

  const resolveEffectiveLocalDirectory = helperModule.exports.resolveEffectiveLocalDirectory as (local: string, configured?: string) => string
  const isBackupTableLoading = helperModule.exports.isBackupTableLoading as (params: {
    filter: 'local' | 'openlist' | 's3'
    busy: 'none' | 'list' | 'restore-merge' | 'download'
    filteredCount: number
    isLocalSettingsPending: boolean
  }) => boolean
  const resolveBackupTableEmptyText = helperModule.exports.resolveBackupTableEmptyText as (params: {
    filter: 'local' | 'openlist' | 's3'
    isLocalSettingsPending: boolean
    localSettingsError: boolean
    error: string
    effectiveLocalDirectory: string
    hasOpenListConnection: boolean
    hasS3Connection: boolean
  }) => string

  assert.equal(resolveEffectiveLocalDirectory('', ' D:\\Backups '), 'D:\\Backups')
  assert.equal(resolveEffectiveLocalDirectory(' C:\\Local ', 'D:\\Backups'), 'C:\\Local')
  assert.equal(resolveEffectiveLocalDirectory('', ''), '')

  // Pending local settings keeps Table in loading skeleton state even when busy === 'none'
  assert.equal(isBackupTableLoading({ filter: 'local', busy: 'none', filteredCount: 0, isLocalSettingsPending: true }), true)
  assert.equal(isBackupTableLoading({ filter: 'local', busy: 'list', filteredCount: 0, isLocalSettingsPending: false }), true)
  assert.equal(isBackupTableLoading({ filter: 'local', busy: 'list', filteredCount: 2, isLocalSettingsPending: false }), false)
  assert.equal(isBackupTableLoading({ filter: 'openlist', busy: 'none', filteredCount: 0, isLocalSettingsPending: true }), false)

  // emptyText never flashes "请先配置本地备份目录" while pending, errored, or when effectiveLocalDirectory is configured
  assert.equal(
    resolveBackupTableEmptyText({
      filter: 'local',
      isLocalSettingsPending: true,
      localSettingsError: false,
      error: '',
      effectiveLocalDirectory: '',
      hasOpenListConnection: false,
      hasS3Connection: false,
    }),
    '正在读取本地备份...',
  )
  assert.equal(
    resolveBackupTableEmptyText({
      filter: 'local',
      isLocalSettingsPending: false,
      localSettingsError: true,
      error: '',
      effectiveLocalDirectory: '',
      hasOpenListConnection: false,
      hasS3Connection: false,
    }),
    '本地备份读取失败',
  )
  assert.equal(
    resolveBackupTableEmptyText({
      filter: 'local',
      isLocalSettingsPending: false,
      localSettingsError: false,
      error: '目录扫描失败',
      effectiveLocalDirectory: 'D:\\Backups',
      hasOpenListConnection: false,
      hasS3Connection: false,
    }),
    '本地备份读取失败',
  )
  assert.equal(
    resolveBackupTableEmptyText({
      filter: 'local',
      isLocalSettingsPending: false,
      localSettingsError: false,
      error: '',
      effectiveLocalDirectory: 'D:\\Backups',
      hasOpenListConnection: false,
      hasS3Connection: false,
    }),
    '暂无本地备份',
  )
  assert.equal(
    resolveBackupTableEmptyText({
      filter: 'local',
      isLocalSettingsPending: false,
      localSettingsError: false,
      error: '',
      effectiveLocalDirectory: '',
      hasOpenListConnection: false,
      hasS3Connection: false,
    }),
    '请先配置本地备份目录',
  )
})
