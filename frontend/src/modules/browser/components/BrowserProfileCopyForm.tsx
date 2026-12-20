import clsx from 'clsx'
import { Checkbox, FormItem, Input } from '../../../shared/components'
import {
  BROWSER_PROFILE_AUTOMATION_TARGET_OPTIONS,
  isBrowserProfileCopyOptionsValid,
} from '../copyOptions'
import type { BrowserProfileAutomationTarget, BrowserProfileCopyOptions } from '../types'

interface BrowserProfileCopyFormProps {
  sourceName?: string
  copyName: string
  copyOptions: BrowserProfileCopyOptions
  onCopyNameChange: (value: string) => void
  onCopyOptionsChange: (value: BrowserProfileCopyOptions) => void
  autoFocusName?: boolean
}

export function BrowserProfileCopyForm({
  sourceName,
  copyName,
  copyOptions,
  onCopyNameChange,
  onCopyOptionsChange,
  autoFocusName = false,
}: BrowserProfileCopyFormProps) {
  const setMode = (mode: BrowserProfileCopyOptions['mode']) => {
    onCopyOptionsChange({
      ...copyOptions,
      mode,
      automationTargets: [...(copyOptions.automationTargets || [])],
    })
  }

  const toggleAutomationTarget = (target: BrowserProfileAutomationTarget) => {
    const currentTargets = copyOptions.automationTargets || []
    const nextTargets = currentTargets.includes(target)
      ? currentTargets.filter((item) => item !== target)
      : [...currentTargets, target]

    onCopyOptionsChange({
      ...copyOptions,
      automationTargets: nextTargets,
    })
  }

  const automationInvalid =
    copyOptions.mode === 'auto_fingerprint' && !isBrowserProfileCopyOptionsValid(copyOptions)
  const selectedAutomationCount = copyOptions.automationTargets.length

  return (
    <div className="space-y-4">
      <div className="space-y-4">
        {sourceName ? (
          <div className="rounded-[6px] border border-[var(--color-border-muted)] bg-[var(--color-bg-elevated)] px-3 py-2 text-sm text-[var(--color-text-secondary)]">
            源实例：{sourceName}
          </div>
        ) : null}

        <FormItem label="新实例名称" required>
          <Input
            value={copyName}
            onChange={(event) => onCopyNameChange(event.target.value)}
            placeholder="请输入新实例名称"
            autoFocus={autoFocusName}
          />
        </FormItem>
      </div>

      <div className="space-y-3">
        <div className="text-sm font-medium text-[var(--color-text-secondary)]">复制方式</div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label
            className={clsx(
              'flex min-w-0 cursor-pointer items-center gap-3 rounded-[6px] border px-3 py-3 transition-colors',
              copyOptions.mode === 'regular'
                ? 'border-[#2563EB] bg-[#EFF6FF] text-[var(--color-text-primary)]'
                : 'border-[var(--color-border-default)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-elevated)]',
            )}
          >
            <input
              type="radio"
              name="browser-profile-copy-mode"
              className="h-4 w-4 shrink-0 border-[var(--color-border-default)] accent-[#2563EB] focus-visible:ring-2 focus-visible:ring-[#2563EB]"
              checked={copyOptions.mode === 'regular'}
              onChange={() => setMode('regular')}
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-[var(--color-text-primary)]">直接复制</span>
              <span className="block text-xs text-[var(--color-text-muted)]">保持当前复制方式</span>
            </span>
          </label>

          <label
            className={clsx(
              'flex min-w-0 cursor-pointer items-center gap-3 rounded-[6px] border px-3 py-3 transition-colors',
              copyOptions.mode === 'auto_fingerprint'
                ? 'border-[#2563EB] bg-[#EFF6FF] text-[var(--color-text-primary)]'
                : 'border-[var(--color-border-default)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-elevated)]',
            )}
          >
            <input
              type="radio"
              name="browser-profile-copy-mode"
              className="h-4 w-4 shrink-0 border-[var(--color-border-default)] accent-[#2563EB] focus-visible:ring-2 focus-visible:ring-[#2563EB]"
              checked={copyOptions.mode === 'auto_fingerprint'}
              onChange={() => setMode('auto_fingerprint')}
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-[var(--color-text-primary)]">一键随机指纹（防关联）</span>
              <span className="block text-xs text-[var(--color-text-muted)]">按勾选维度重新随机化对应参数</span>
            </span>
          </label>
        </div>

        {copyOptions.mode === 'auto_fingerprint' ? (
          <div className="pt-2 border-t border-[var(--color-border-muted)]">
            <FormItem
              label={
                <span className="flex items-center justify-between gap-3">
                  <span>选择需重新随机化的指纹维度<span className="ml-0.5 text-[var(--color-error)]">*</span></span>
                  <span className="text-xs font-normal text-[var(--color-text-muted)]">已选 {selectedAutomationCount} 项</span>
                </span>
              }
              error={automationInvalid ? '请至少勾选一项' : undefined}
            >
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                {BROWSER_PROFILE_AUTOMATION_TARGET_OPTIONS.map((option) => {
                  const checked = copyOptions.automationTargets.includes(option.value)
                  return (
                    <div
                      key={option.value}
                      onClick={() => toggleAutomationTarget(option.value)}
                      className={clsx(
                        'flex min-w-0 cursor-pointer items-start gap-3 rounded-[6px] border px-3 py-3 transition-colors',
                        checked
                          ? 'border-[#2563EB] bg-[#EFF6FF]'
                          : 'border-[var(--color-border-default)] bg-[var(--color-bg-surface)] hover:bg-[var(--color-bg-elevated)]',
                      )}
                    >
                      <Checkbox
                        checked={checked}
                        onChange={() => toggleAutomationTarget(option.value)}
                        onClick={e => e.stopPropagation()}
                        aria-label={option.label}
                        className="mt-0.5"
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium leading-5 text-[var(--color-text-primary)]">
                          {option.label}
                        </span>
                        <span className="mt-0.5 block text-xs leading-4 text-[var(--color-text-muted)]">
                          {option.detail}
                        </span>
                      </span>
                    </div>
                  )
                })}
              </div>
            </FormItem>
          </div>
        ) : (
          <div className="rounded-[8px] border border-[var(--color-border-muted)] bg-[var(--color-bg-elevated)] p-3.5 text-[13px] text-[var(--color-text-secondary)] space-y-1">
            <p className="font-medium text-[var(--color-text-primary)]">直接复制保留范围</p>
            <p>将完整继承源实例的代理绑定、指纹参数、扩展插件、书签与基础配置（并自动分配新的存储目录）。</p>
          </div>
        )}
      </div>
    </div>
  )
}
