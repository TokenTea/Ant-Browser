import { useCallback, useState } from 'react'
import { toast } from '../../../../shared/components'
import { extractErrorMessage } from '../../../../shared/utils/errors'
import type { BrowserProxy } from '../../types'

interface UseProxyDeleteFlowOptions {
  proxies: BrowserProxy[]
  saveProxies: (list: BrowserProxy[]) => Promise<void>
  removeSelectedId: (proxyId: string) => void
}

export function useProxyDeleteFlow({ proxies, saveProxies, removeSelectedId }: UseProxyDeleteFlowOptions) {
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const handleDeleteClick = useCallback((proxyId: string) => {
    setDeletingId(proxyId)
    setDeleteConfirmOpen(true)
  }, [])

  const handleCloseDeleteConfirm = useCallback(() => {
    setDeleteConfirmOpen(false)
    setDeletingId(null)
  }, [])

  const handleDeleteConfirm = async () => {
    if (!deletingId) return
    const target = proxies.find(p => p.proxyId === deletingId)
    const label = target?.proxyName || deletingId
    try {
      const newProxies = proxies.filter(p => p.proxyId !== deletingId)
      await saveProxies(newProxies)
      removeSelectedId(deletingId)
      toast.success('代理已删除')
    } catch (error: unknown) {
      toast.error(`节点「${label}」删除失败：${extractErrorMessage(error, '未知错误')}`, undefined, { title: '删除代理失败' })
    }
    setDeletingId(null)
  }

  return {
    deletingId,
    deleteConfirmOpen,
    setDeleteConfirmOpen,
    handleDeleteClick,
    handleCloseDeleteConfirm,
    handleDeleteConfirm,
  }
}
