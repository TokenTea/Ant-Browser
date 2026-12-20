import type { Dispatch, SetStateAction } from 'react'
import { Button, FormItem, Input, Modal, Select } from '../../../../shared/components'
import type { BrowserCoreValidateResult } from '../../types'
import type { CoreEditForm } from '../coreManagement.types'

interface CoreEditModalProps {
  open: boolean
  isEditing: boolean
  form: CoreEditForm
  saving: boolean
  pathValidating: boolean
  pathValidResult: BrowserCoreValidateResult | null
  setForm: Dispatch<SetStateAction<CoreEditForm>>
  onClose: () => void
  onSave: () => void
}

const CORE_ENGINE_OPTIONS = [
  { value: '', label: '自动识别（默认）' },
  { value: 'aliasmode-chromium', label: 'Aliasmode Chromium（主力推荐）' },
  { value: 'fingerprint-chromium', label: 'Fingerprint Chromium（传统兼容）' },
  { value: 'vanilla-chromium', label: 'Vanilla Chromium（原生 Chrome / Edge）' },
]

export function CoreEditModal({
  open,
  isEditing,
  form,
  saving,
  pathValidating,
  pathValidResult,
  setForm,
  onClose,
  onSave,
}: CoreEditModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEditing ? '编辑内核' : '新增内核'}
      width="500px"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>取消</Button>
          <Button onClick={onSave} loading={saving}>保存</Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormItem label="内核名称" required>
          <Input
            value={form.coreName}
            onChange={e => setForm(prev => ({ ...prev, coreName: e.target.value }))}
            placeholder="例如：Chrome 148"
          />
        </FormItem>
        <FormItem label="内核路径" required>
          <Input
            value={form.corePath}
            onChange={e => setForm(prev => ({ ...prev, corePath: e.target.value }))}
            placeholder="相对路径（如 chrome/fingerprint-chromium-148）或绝对路径"
          />
          {pathValidating && (
            <p className="text-xs text-[var(--color-text-muted)] mt-1">验证中...</p>
          )}
          {!pathValidating && pathValidResult && (
            <p className={`text-xs mt-1 ${pathValidResult.valid ? 'text-[var(--color-success)]' : 'text-[var(--color-error)]'}`}>
              {pathValidResult.message}
            </p>
          )}
        </FormItem>
        <FormItem label="驱动类型">
          <Select
            value={form.engineType}
            onValueChange={value => setForm(prev => ({ ...prev, engineType: value }))}
            options={CORE_ENGINE_OPTIONS}
          />
          <p className="text-xs text-[var(--color-text-muted)] mt-1">
            保持自动识别即可（按目录与内核特征匹配驱动）；需要显式指定时可选 Aliasmode 主力、Fingerprint 传统兼容或原生 Chrome / Edge。
          </p>
        </FormItem>
      </div>
    </Modal>
  )
}
