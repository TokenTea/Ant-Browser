import { projectConfig } from './projectBase.config'
import { PROJECT_GITHUB_URL } from './links'

export type ProfileIconKey =
  | 'book-open'
  | 'globe'
  | 'message-square'
  | 'github'
  | 'mail'
  | 'external-link'

export interface ProfileChannelConfig {
  name: string
  description: string
  detail: string
  href?: string
  icon?: ProfileIconKey
}

export interface AuthorProfileConfig {
  name: string
  initial: string
  title: string
  bio: string
  location: string
  joinDate: string
  email: string
  website: string
  github: string
  skills: string[]
  channels: ProfileChannelConfig[]
}

export interface ProjectProfileActionConfig {
  label: string
  href: string
  icon: ProfileIconKey
}

export interface ProjectProfileConfig {
  name: string
  introBadge: string
  introText: string
  techStack: string[]
  description: string
  actions: ProjectProfileActionConfig[]
}

export interface RemoteAuthorSourceConfig {
  authorURL: string
  timeoutMs: number
}

export interface ProfilePageLocalConfig {
  remoteAuthor: RemoteAuthorSourceConfig
  defaultAuthor: AuthorProfileConfig
  project: ProjectProfileConfig
}

export const profilePageConfig: ProfilePageLocalConfig = {
  remoteAuthor: {
    // 留空时直接使用本地默认资料；需要远程维护者页时再替换为真实地址。
    // https://raw.githubusercontent.com/<user>/<repo>/main/author.json
    authorURL: '',
    timeoutMs: 1000,
  },
  defaultAuthor: {
    name: 'Ant Browser',
    initial: 'A',
    title: '独立维护 · 宿主隔离多开指纹浏览器',
    bio: '由 TokenTea 独立维护，专注真实宿主环境隔离、长期稳定用户画像与无远程调试端口多开管理。',
    location: '',
    joinDate: '',
    email: '',
    website: PROJECT_GITHUB_URL,
    github: PROJECT_GITHUB_URL,
    skills: [],
    channels: [
      {
        name: '代码仓库',
        description: 'TokenTea 独立维护主仓',
        detail: 'github.com/TokenTea/Ant-Browser',
        href: PROJECT_GITHUB_URL,
        icon: 'github',
      },
      {
        name: '版本发布',
        description: '查看更新日志与安装包下载',
        detail: 'Releases',
        href: `${PROJECT_GITHUB_URL}/releases`,
        icon: 'globe',
      },
      {
        name: '问题反馈',
        description: '提交缺陷报告与功能建议',
        detail: 'GitHub Issues',
        href: `${PROJECT_GITHUB_URL}/issues`,
        icon: 'message-square',
      },
    ],
  },
  project: {
    name: projectConfig.name,
    introBadge: projectConfig.name,
    introText: '',
    techStack: [],
    description: '',
    actions: [],
  },
}

export default profilePageConfig
