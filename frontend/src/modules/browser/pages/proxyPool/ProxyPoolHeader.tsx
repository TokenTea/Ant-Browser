import {
  ArrowDownToLine,
  ChevronDown,
  HeartPulse,
  HelpCircle,
  Plus,
  Radar,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  PageHeader,
} from '../../../../shared/components'

interface ProxyPoolHeaderProps {
  checkingAllIPHealth: boolean
  cleaningMissing: boolean
  isChainsTab?: boolean
  isSubscriptionsTab?: boolean
  missingCount: number
  onCheckAllIPHealth: () => void
  onCleanupMissing: () => void
  onCreateChain?: () => void
  onOpenImport: () => void
  onOpenSettings: () => void
  onOpenUsageGuide: () => void
  onTestAll: () => void
  testingAll: boolean
  testableCount: number
}

export function ProxyPoolHeader({
  checkingAllIPHealth,
  cleaningMissing,
  isChainsTab = false,
  isSubscriptionsTab = false,
  missingCount,
  onCheckAllIPHealth,
  onCleanupMissing,
  onCreateChain,
  onOpenImport,
  onOpenSettings,
  onOpenUsageGuide,
  onTestAll,
  testingAll,
  testableCount,
}: ProxyPoolHeaderProps) {
  return (
    <PageHeader
      title="代理池"
      actions={
        <>
          {!isSubscriptionsTab && (
            <Button
              variant="secondary"
              onClick={onTestAll}
              loading={testingAll}
              disabled={testableCount === 0}
            >
              {!testingAll && <HeartPulse className="h-4 w-4" />}
              全部测速
            </Button>
          )}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="secondary">
                <span>更多</span>
                <ChevronDown className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              {isChainsTab && (
                <DropdownMenuItem onSelect={onOpenImport}>
                  <ArrowDownToLine className="h-4 w-4 text-[#667085]" />
                  <span>导入代理</span>
                </DropdownMenuItem>
              )}
              {!isSubscriptionsTab && (
                <DropdownMenuItem
                  disabled={testableCount === 0 || checkingAllIPHealth}
                  onSelect={onCheckAllIPHealth}
                >
                  <Radar className="h-4 w-4 text-[#667085]" />
                  <span>{checkingAllIPHealth ? '检测 IP 健康中...' : '检测 IP 健康'}</span>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={onOpenSettings}>
                <SlidersHorizontal className="h-4 w-4 text-[#667085]" />
                <span>检测设置</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={missingCount === 0 || cleaningMissing}
                onSelect={onCleanupMissing}
              >
                <Trash2 className="h-4 w-4 text-[#667085]" />
                <span>清理异常{missingCount > 0 ? ` (${missingCount})` : ''}</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onOpenUsageGuide}>
                <HelpCircle className="h-4 w-4 text-[#667085]" />
                <span>使用说明</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {isChainsTab ? (
            <Button onClick={onCreateChain}>
              <Plus className="h-4 w-4" />
              新建代理链
            </Button>
          ) : (
            <Button onClick={onOpenImport}>
              <ArrowDownToLine className="h-4 w-4" />
              导入代理
            </Button>
          )}
        </>
      }
    />
  )
}
