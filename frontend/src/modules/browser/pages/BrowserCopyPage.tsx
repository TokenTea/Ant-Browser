import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Button, Card, FormItem, PageHeader, Select, toast } from '../../../shared/components'
import { BrowserProfileCopyForm } from '../components/BrowserProfileCopyForm'
import { createBrowserProfileCopyOptions, isBrowserProfileCopyOptionsValid } from '../copyOptions'
import { buildBrowserProfileCopyName } from '../copyName'
import type { BrowserProfile, BrowserProfileCopyOptions } from '../types'
import { copyBrowserProfile, fetchBrowserProfiles } from '../api'

export function BrowserCopyPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [profiles, setProfiles] = useState<BrowserProfile[]>([])
  const [sourceId, setSourceId] = useState(id || '')
  const [targetName, setTargetName] = useState('')
  const [copyOptions, setCopyOptions] = useState<BrowserProfileCopyOptions>(() => createBrowserProfileCopyOptions())
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const loadProfiles = async () => {
      const list = await fetchBrowserProfiles()
      setProfiles(list)
      if (!sourceId && list.length > 0) {
        setSourceId(list[0].profileId)
      }
    }
    loadProfiles()
  }, [])

  const sourceProfile = profiles.find(item => item.profileId === sourceId)

  useEffect(() => {
    if (!sourceProfile) {
      return
    }
    setTargetName(buildBrowserProfileCopyName(sourceProfile.profileName))
  }, [sourceProfile?.profileId, sourceProfile?.profileName])

  const handleCopy = async () => {
    if (!sourceProfile || !targetName.trim()) {
      toast.error('请填写目标名称')
      return
    }
    if (!isBrowserProfileCopyOptionsValid(copyOptions)) {
      toast.error('请至少勾选一个自动化指纹项')
      return
    }
    setSaving(true)
    try {
      await copyBrowserProfile(sourceProfile.profileId, targetName.trim(), copyOptions)
      toast.success('配置已复制')
      navigate('/browser/list')
    } catch (error: any) {
      toast.error(error?.message || '复制失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="w-full max-w-[1080px] space-y-5 animate-fade-in">
      <PageHeader
        title="复制实例"
        actions={(
          <>
            <Button variant="secondary" onClick={() => navigate('/browser/list')}>返回列表</Button>
            <Button onClick={handleCopy} loading={saving} disabled={!targetName.trim() || !isBrowserProfileCopyOptionsValid(copyOptions)}>创建副本</Button>
          </>
        )}
      />

      <Card title="复制设置">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <FormItem label="源实例">
            <Select
              value={sourceId}
              onChange={e => setSourceId(e.target.value)}
              options={profiles.map(item => ({ value: item.profileId, label: item.profileName }))}
            />
          </FormItem>
        </div>
        <div className="mt-4">
          <BrowserProfileCopyForm
            copyName={targetName}
            copyOptions={copyOptions}
            onCopyNameChange={setTargetName}
            onCopyOptionsChange={setCopyOptions}
          />
        </div>
      </Card>
    </div>
  )
}
