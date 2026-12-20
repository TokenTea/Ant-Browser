import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from '../../../../shared/components'
import { extractErrorMessage } from '../../../../shared/utils/errors'
import type { BrowserProxy } from '../../types'
import { isSelectableProxyDisplay, type ProxyDisplayInfo } from './helpers'

interface UseProxySelectionOptions {
  proxies: BrowserProxy[]
  filteredList: ProxyDisplayInfo[]
  saveProxies: (list: BrowserProxy[]) => Promise<void>
}

export function useProxySelection({ proxies, filteredList, saveProxies }: UseProxySelectionOptions) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [batchDeleteConfirmOpen, setBatchDeleteConfirmOpen] = useState(false)

  const selectableFilteredList = useMemo(
    () => filteredList.filter(isSelectableProxyDisplay),
    [filteredList],
  )
  const selectableIdSet = useMemo(
    () => new Set(selectableFilteredList.map(p => p.proxyId)),
    [selectableFilteredList],
  )

  // R1.7: 筛选条件或代理列表变化时自动裁剪 selectedIds，防止隐藏或失效节点残留导致误删或全选态错乱
  useEffect(() => {
    setSelectedIds(prev => {
      if (prev.size === 0) return prev
      let changed = false
      const next = new Set<string>()
      prev.forEach(id => {
        if (selectableIdSet.has(id)) {
          next.add(id)
        } else {
          changed = true
        }
      })
      return changed ? next : prev
    })
  }, [selectableIdSet])

  const visibleSelectedIds = useMemo(
    () => selectableFilteredList.filter(p => selectedIds.has(p.proxyId)).map(p => p.proxyId),
    [selectableFilteredList, selectedIds],
  )

  const allFilteredSelected = selectableFilteredList.length > 0 && visibleSelectedIds.length === selectableFilteredList.length
  const someFilteredSelected = visibleSelectedIds.length > 0
  const selectedCount = visibleSelectedIds.length

  const handleToggleAll = useCallback(() => {
    if (allFilteredSelected) {
      setSelectedIds(prev => {
        const next = new Set(prev)
        selectableFilteredList.forEach(p => next.delete(p.proxyId))
        return next
      })
    } else {
      setSelectedIds(prev => {
        const next = new Set(prev)
        selectableFilteredList.forEach(p => next.add(p.proxyId))
        return next
      })
    }
  }, [allFilteredSelected, selectableFilteredList])

  const handleToggleOne = useCallback((proxyId: string) => {
    if (!selectableIdSet.has(proxyId)) return
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(proxyId)) {
        next.delete(proxyId)
      } else {
        next.add(proxyId)
      }
      return next
    })
  }, [selectableIdSet])

  const handleBatchDeleteConfirm = async () => {
    const deleteIdSet = new Set(visibleSelectedIds)
    const count = deleteIdSet.size
    if (count === 0) return
    try {
      const newProxies = proxies.filter(p => !deleteIdSet.has(p.proxyId))
      await saveProxies(newProxies)
      toast.success(`已删除 ${count} 个代理`)
      setSelectedIds(new Set())
    } catch (error: unknown) {
      toast.error(`批量删除 ${count} 个节点失败：${extractErrorMessage(error, '未知错误')}`, undefined, { title: '批量删除失败' })
    }
  }

  const removeSelectedId = useCallback((proxyId: string) => {
    setSelectedIds(prev => {
      if (!prev.has(proxyId)) return prev
      const next = new Set(prev)
      next.delete(proxyId)
      return next
    })
  }, [])

  return {
    selectedIds,
    visibleSelectedIds,
    selectedCount,
    allFilteredSelected,
    someFilteredSelected,
    batchDeleteConfirmOpen,
    setBatchDeleteConfirmOpen,
    handleToggleAll,
    handleToggleOne,
    handleBatchDeleteConfirm,
    removeSelectedId,
  }
}
