export interface NavItem {
  name: string
  path: string
  icon: string
}

export interface NavSection {
  title: string
  items: NavItem[]
}

export const navigationConfig: NavSection[] = [
  {
    title: '工作区',
    items: [
      { name: '实例列表', path: '/browser/list', icon: 'Monitor' },
      { name: '代理池', path: '/browser/proxy-pool', icon: 'Globe' },
    ],
  },
  {
    title: '环境与资源',
    items: [
      { name: '内核管理', path: '/browser/cores', icon: 'Cpu' },
      { name: '扩展插件', path: '/browser/extensions', icon: 'Puzzle' },
      { name: '默认书签', path: '/browser/bookmarks', icon: 'Bookmark' },
      { name: '标签管理', path: '/browser/tags', icon: 'Tag' },
      { name: '备份与恢复', path: '/system/backup', icon: 'Archive' },
    ],
  },
  {
    title: '系统',
    items: [
      { name: '系统设置', path: '/settings', icon: 'Settings' },
      { name: '运行日志', path: '/browser/logs', icon: 'FileText' },
      { name: '通知中心', path: '/notifications', icon: 'Bell' },
    ],
  },
]
