package backend

import (
	"ant-chrome/backend/internal/browser"
	_ "embed"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"sync"
)

// 内置指纹能力表：随安装包分发，作为“哪个内核版本支持哪些参数”的唯一数据源。
// 修改规则时只改 JSON，不要在代码里再复制一份版本判断。
//
//go:embed fingerprint_capabilities.json
var fingerprintCapabilityData []byte

const (
	fingerprintSupportSupported             = "supported"
	fingerprintSupportSupportedMeasured     = "supported_measured"
	fingerprintSupportSupportedDocumented   = "supported_documented"
	fingerprintSupportSupportedPolicy       = "supported_policy"
	fingerprintSupportUnsupported           = "unsupported"
	fingerprintSupportUnsupportedMeasured   = "unsupported_measured"
	fingerprintSupportUnsupportedDocumented = "unsupported_documented"
	fingerprintSupportUnsupportedPolicy     = "unsupported_policy"
	fingerprintSupportConverted             = "converted"
	fingerprintSupportUnknown               = "unknown"
)

type BrowserFingerprintCapabilityTable struct {
	SchemaVersion     int                                   `json:"schemaVersion"`
	UpdatedAt         string                                `json:"updatedAt"`
	EngineType        string                                `json:"engineType,omitempty"`
	EngineLabel       string                                `json:"engineLabel,omitempty"`
	Notes             []string                              `json:"notes"`
	CurrentVersionKey string                                `json:"currentVersionKey"`
	CurrentMajor      int                                   `json:"currentMajor"`
	Versions          []BrowserFingerprintCapabilityVersion `json:"versions"`
	Groups            []BrowserFingerprintCapabilityGroup   `json:"groups"`
	Warnings          []string                              `json:"warnings"`
}

type BrowserFingerprintCapabilityVersion struct {
	Key      string `json:"key"`
	Label    string `json:"label"`
	MinMajor int    `json:"minMajor"`
	MaxMajor int    `json:"maxMajor"`
	Source   string `json:"source"`
	Note     string `json:"note"`
}

type BrowserFingerprintCapabilityGroup struct {
	Key   string                             `json:"key"`
	Label string                             `json:"label"`
	Items []BrowserFingerprintCapabilityItem `json:"items"`
}

type BrowserFingerprintCapabilityItem struct {
	Arg        string            `json:"arg"`
	Label      string            `json:"label"`
	Sample     string            `json:"sample"`
	RuntimeArg string            `json:"runtimeArg"`
	Support    map[string]string `json:"support"`
	Note       string            `json:"note"`
}

var (
	fingerprintCapabilityOnce sync.Once
	fingerprintCapabilityRaw  BrowserFingerprintCapabilityTable
	fingerprintCapabilityErr  error
)

// BrowserProfileFingerprintCapabilityTable 返回内置能力表，并标注当前实例内核命中的版本段或驱动类型。
func (a *App) BrowserProfileFingerprintCapabilityTable(profileId string, coreId string) BrowserFingerprintCapabilityTable {
	chromeVersion, core, found := a.fingerprintReportCoreInfo(profileId, coreId)
	major := parseChromeMajor(chromeVersion)
	engineType := browser.CoreEngineFingerprintChromium
	if found {
		engineType, _ = browser.DetectCoreEngineType(core)
	}

	if engineType == browser.CoreEngineAliasmodeChromium {
		return buildAliasmodeCapabilityTable(major, found)
	}
	if engineType == browser.CoreEngineVanillaChromium {
		return buildVanillaCapabilityTable(major, found)
	}

	table, err := loadFingerprintCapabilityTable()
	if err != nil {
		return BrowserFingerprintCapabilityTable{Warnings: []string{err.Error()}}
	}
	table.EngineType = browser.CoreEngineFingerprintChromium
	table.EngineLabel = browser.CoreEngineDisplayName(browser.CoreEngineFingerprintChromium)
	table.CurrentMajor = major
	if !found {
		table.Warnings = appendUniqueString(table.Warnings, "未找到可用内核，能力表不标注当前内核")
		return table
	}
	if major <= 0 {
		table.Warnings = appendUniqueString(table.Warnings, "未识别当前内核版本，按未知版本保守处理")
		return table
	}
	table.CurrentVersionKey = matchFingerprintCapabilityVersion(table.Versions, major)
	if table.CurrentVersionKey == "" {
		table.Warnings = appendUniqueString(table.Warnings, fmt.Sprintf("当前内核主版本 %d 未收录在能力表中，按未知处理", major))
	}
	return table
}

func (a *App) fingerprintReportCoreInfo(profileId string, coreId string) (string, BrowserCore, bool) {
	profileId = strings.TrimSpace(profileId)
	coreId = strings.TrimSpace(coreId)
	if a == nil || a.browserMgr == nil {
		return "", BrowserCore{}, false
	}
	if coreId == "" && profileId != "" {
		a.browserMgr.Mutex.Lock()
		if profile, ok := a.browserMgr.Profiles[profileId]; ok && profile != nil {
			coreId = strings.TrimSpace(profile.CoreId)
		}
		a.browserMgr.Mutex.Unlock()
	}
	core, found := a.resolveBrowserCoreForFingerprintReport(coreId)
	if !found {
		return "", BrowserCore{}, false
	}
	return a.browserMgr.GetChromeVersion(core.CorePath), core, true
}

func buildAliasmodeCapabilityTable(major int, found bool) BrowserFingerprintCapabilityTable {
	table := BrowserFingerprintCapabilityTable{
		SchemaVersion:     1,
		UpdatedAt:         "2026-12-16",
		EngineType:        browser.CoreEngineAliasmodeChromium,
		EngineLabel:       browser.CoreEngineDisplayName(browser.CoreEngineAliasmodeChromium),
		CurrentVersionKey: "aliasmode",
		CurrentMajor:      major,
		Notes: []string{
			"Aliasmode Chromium（主力推荐 · GPL-3.0）：围绕单一指纹种子自动推导硬件、WebGL/WebGPU、字体与语音隔离，不依赖 adryfish 细粒度覆盖参数。",
			"驱动仅映射稳定核心参数，实例在 --lang / --timezone 等上的配置会自动翻译；切换驱动无需迁移用户数据目录。",
		},
		Versions: []BrowserFingerprintCapabilityVersion{
			{Key: "aliasmode", Label: "Aliasmode", MinMajor: 0, MaxMajor: 0, Source: "实测 + 文档", Note: "以实测 160-aliasmode（含严格 Cloudflare Turnstile 与双跳代理验证）为基准"},
		},
		Groups: []BrowserFingerprintCapabilityGroup{
			{
				Key:   "aliasmode-core",
				Label: "驱动已映射核心能力",
				Items: []BrowserFingerprintCapabilityItem{
					{
						Arg:     "--fingerprint",
						Label:   "指纹种子",
						Sample:  "--fingerprint=424242",
						Support: map[string]string{"aliasmode": fingerprintSupportSupportedMeasured},
						Note:    "统一种子入口，驱动所有伪装与 WebGL/WebGPU 硬件档案",
					},
					{
						Arg:        "--lang",
						Label:      "地区语言与语音/字体隔离",
						Sample:     "--lang=en-US",
						RuntimeArg: "--fingerprint-locale=en-US",
						Support:    map[string]string{"aliasmode": fingerprintSupportConverted},
						Note:       "自动转换为 --fingerprint-locale，屏蔽宿主中文/日文 TTS 语音包与东亚 FOD 字体",
					},
					{
						Arg:        "--timezone",
						Label:      "时区",
						Sample:     "--timezone=America/New_York",
						RuntimeArg: "--fingerprint-timezone=America/New_York",
						Support:    map[string]string{"aliasmode": fingerprintSupportConverted},
						Note:       "自动转换为 --fingerprint-timezone；跟随系统时区时不传入",
					},
					{
						Arg:        "--disable-non-proxied-udp",
						Label:      "WebRTC 防泄漏",
						Sample:     "--disable-non-proxied-udp",
						RuntimeArg: "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
						Support:    map[string]string{"aliasmode": fingerprintSupportConverted},
						Note:       "转换为标准 --force-webrtc-ip-handling-policy=disable_non_proxied_udp；默认不注入 --fingerprint-webrtc-udp=block，由内核自动经 SOCKS5 代理转发 UDP 并在不支持时拦截",
					},
					{
						Arg:     "--fingerprint-webrtc-udp",
						Label:   "WebRTC UDP 策略",
						Sample:  "--fingerprint-webrtc-udp=block",
						Support: map[string]string{"aliasmode": fingerprintSupportSupportedMeasured},
						Note:    "仅接受 block / direct，或省略（推荐，自动经单 SOCKS5 代理转发 UDP）；旧值 proxy 运行时自动移除转为自动模式，allow 转为 direct",
					},
					{
						Arg:        "--disable-spoofing=gpu",
						Label:      "GPU 透传",
						Sample:     "--disable-spoofing=gpu",
						RuntimeArg: "--fingerprint-gpu-host",
						Support:    map[string]string{"aliasmode": fingerprintSupportConverted},
						Note:       "转换为 --fingerprint-gpu-host，直接透传宿主机真实显卡",
					},
					{
						Arg:     "--window-size",
						Label:   "窗口大小",
						Sample:  "--window-size=1280,720",
						Support: map[string]string{"aliasmode": fingerprintSupportSupportedPolicy},
						Note:    "标准 Chromium 窗口参数",
					},
					{
						Arg:     "--aliasmode-closed-loopback-ports",
						Label:   "本地代理端口屏蔽",
						Sample:  "--aliasmode-closed-loopback-ports=17890",
						Support: map[string]string{"aliasmode": fingerprintSupportSupportedMeasured},
						Note:    "非直连使用本机 Mihomo 监听端口时由驱动自动注入，防本地端口扫描",
					},
				},
			},
			{
				Key:   "aliasmode-ignored",
				Label: "由种子自洽推导（驱动忽略）",
				Items: []BrowserFingerprintCapabilityItem{
					{
						Arg:     "--fingerprint-platform / --fingerprint-brand / --fingerprint-hardware-concurrency",
						Label:   "adryfish 硬件与平台覆盖参数",
						Sample:  "--fingerprint-platform=windows",
						Support: map[string]string{"aliasmode": fingerprintSupportUnsupportedDocumented},
						Note:    "aliasmode 按宿主系统与指纹种子自动推导，不接收这些参数",
					},
					{
						Arg:     "--fingerprinting-canvas-image-data-noise / --fingerprinting-client-rects-noise",
						Label:   "adryfish 噪声开关",
						Sample:  "--fingerprinting-canvas-image-data-noise",
						Support: map[string]string{"aliasmode": fingerprintSupportUnsupportedDocumented},
						Note:    "不强行映射细粒度噪声开关；高级需求可在扩展参数自行填写",
					},
				},
			},
		},
	}
	if !found {
		table.CurrentVersionKey = ""
		table.Warnings = appendUniqueString(table.Warnings, "未找到可用内核，能力表按驱动预设展示")
	}
	return table
}

func buildVanillaCapabilityTable(major int, found bool) BrowserFingerprintCapabilityTable {
	table := BrowserFingerprintCapabilityTable{
		SchemaVersion:     1,
		UpdatedAt:         "2026-12-14",
		EngineType:        browser.CoreEngineVanillaChromium,
		EngineLabel:       browser.CoreEngineDisplayName(browser.CoreEngineVanillaChromium),
		CurrentVersionKey: "vanilla",
		CurrentMajor:      major,
		Notes: []string{
			"原生零参数模式（Vanilla Chromium）：启动时剥离全部指纹魔改参数，不产生任何定制补丁特征。",
			"仅通过独立用户数据目录、Mihomo 单进程代理及 Preferences 语言偏好实现账号与网络隔离，系统时区/GPU/硬件继承宿主机。",
		},
		Versions: []BrowserFingerprintCapabilityVersion{
			{Key: "vanilla", Label: "Vanilla 原生", MinMajor: 0, MaxMajor: 0, Source: "标准 Chromium", Note: "零指纹补丁"},
		},
		Groups: []BrowserFingerprintCapabilityGroup{
			{
				Key:   "vanilla-standard",
				Label: "标准 Chromium 保留参数",
				Items: []BrowserFingerprintCapabilityItem{
					{
						Arg:     "--lang",
						Label:   "浏览器主语言",
						Sample:  "--lang=en-US",
						Support: map[string]string{"vanilla": fingerprintSupportSupportedPolicy},
						Note:    "原生生效；Accept-Language 会写入 Preferences",
					},
					{
						Arg:     "--window-size",
						Label:   "窗口大小",
						Sample:  "--window-size=1280,720",
						Support: map[string]string{"vanilla": fingerprintSupportSupportedPolicy},
						Note:    "标准 Chromium 窗口参数",
					},
					{
						Arg:        "--force-webrtc-ip-handling-policy",
						Label:      "WebRTC IP 策略",
						Sample:     "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
						RuntimeArg: "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
						Support:    map[string]string{"vanilla": fingerprintSupportConverted},
						Note:       "原生 Chromium 标准参数；--disable-non-proxied-udp 与旧参数会自动转换",
					},
				},
			},
			{
				Key:   "vanilla-stripped",
				Label: "原生模式自动剥离",
				Items: []BrowserFingerprintCapabilityItem{
					{
						Arg:     "--timezone",
						Label:   "命令行时区",
						Sample:  "--timezone=America/New_York",
						Support: map[string]string{"vanilla": fingerprintSupportUnsupportedPolicy},
						Note:    "原生 Chromium 无命令行时区开关，将继承宿主机时区",
					},
					{
						Arg:     "--fingerprint* / --fingerprinting* / --disable-spoofing",
						Label:   "指纹伪装与噪声参数",
						Sample:  "--fingerprint=424242",
						Support: map[string]string{"vanilla": fingerprintSupportUnsupportedPolicy},
						Note:    "启动时全部剥离，避免被未知参数或多余命令行开关留痕",
					},
				},
			},
		},
	}
	if !found {
		table.CurrentVersionKey = ""
		table.Warnings = appendUniqueString(table.Warnings, "未找到可用内核，能力表按驱动预设展示")
	}
	return table
}

func matchFingerprintCapabilityVersion(versions []BrowserFingerprintCapabilityVersion, major int) string {
	if major <= 0 {
		return ""
	}
	for _, version := range versions {
		if major < version.MinMajor {
			continue
		}
		if version.MaxMajor != 0 && major > version.MaxMajor {
			continue
		}
		return version.Key
	}
	return ""
}

func loadFingerprintCapabilityTable() (BrowserFingerprintCapabilityTable, error) {
	fingerprintCapabilityOnce.Do(func() {
		var table BrowserFingerprintCapabilityTable
		if err := json.Unmarshal(fingerprintCapabilityData, &table); err != nil {
			fingerprintCapabilityErr = fmt.Errorf("解析内置指纹能力表失败: %w", err)
			return
		}
		if err := validateFingerprintCapabilityTable(table); err != nil {
			fingerprintCapabilityErr = err
			return
		}
		fingerprintCapabilityRaw = table
	})
	if fingerprintCapabilityErr != nil {
		return BrowserFingerprintCapabilityTable{}, fingerprintCapabilityErr
	}
	return cloneFingerprintCapabilityTable(fingerprintCapabilityRaw), nil
}

func validateFingerprintCapabilityTable(table BrowserFingerprintCapabilityTable) error {
	if table.SchemaVersion != 1 {
		return fmt.Errorf("指纹能力表版本不受支持: %d", table.SchemaVersion)
	}
	if len(table.Versions) == 0 {
		return fmt.Errorf("指纹能力表缺少内核版本段")
	}
	versionKeys := make(map[string]struct{}, len(table.Versions))
	for _, version := range table.Versions {
		key := strings.TrimSpace(version.Key)
		if key == "" {
			return fmt.Errorf("指纹能力表存在空的版本标识")
		}
		if _, exists := versionKeys[key]; exists {
			return fmt.Errorf("指纹能力表版本标识重复: %s", key)
		}
		if version.MaxMajor != 0 && version.MaxMajor < version.MinMajor {
			return fmt.Errorf("指纹能力表版本区间非法: %s", key)
		}
		versionKeys[key] = struct{}{}
	}

	ranges := append([]BrowserFingerprintCapabilityVersion{}, table.Versions...)
	sort.Slice(ranges, func(i, j int) bool { return ranges[i].MinMajor < ranges[j].MinMajor })
	if ranges[0].MinMajor != 0 {
		return fmt.Errorf("指纹能力表版本区间必须从 0 开始")
	}
	for index := 0; index < len(ranges); index++ {
		if index == len(ranges)-1 {
			if ranges[index].MaxMajor != 0 {
				return fmt.Errorf("指纹能力表版本区间缺少无上限收尾段")
			}
			break
		}
		if ranges[index].MaxMajor == 0 {
			return fmt.Errorf("指纹能力表版本区间存在无限上限但不在末尾: %s", ranges[index].Key)
		}
		if ranges[index].MaxMajor+1 != ranges[index+1].MinMajor {
			return fmt.Errorf("指纹能力表版本区间不连续或重叠: %s -> %s", ranges[index].Key, ranges[index+1].Key)
		}
	}

	seenArgs := make(map[string]struct{})
	for _, group := range table.Groups {
		if strings.TrimSpace(group.Key) == "" {
			return fmt.Errorf("指纹能力表存在空的分组标识")
		}
		for _, item := range group.Items {
			arg := strings.TrimSpace(item.Arg)
			if arg == "" {
				return fmt.Errorf("指纹能力表分组 %s 存在空参数", group.Key)
			}
			if _, exists := seenArgs[arg]; exists {
				return fmt.Errorf("指纹能力表参数重复: %s", arg)
			}
			seenArgs[arg] = struct{}{}
			for key := range versionKeys {
				status, exists := item.Support[key]
				if !exists {
					return fmt.Errorf("参数 %s 缺少版本 %s 的支持状态", arg, key)
				}
				switch status {
				case fingerprintSupportSupported, fingerprintSupportSupportedMeasured, fingerprintSupportSupportedDocumented, fingerprintSupportSupportedPolicy, fingerprintSupportUnsupported, fingerprintSupportUnsupportedMeasured, fingerprintSupportUnsupportedDocumented, fingerprintSupportUnsupportedPolicy, fingerprintSupportConverted, fingerprintSupportUnknown:
				default:
					return fmt.Errorf("参数 %s 的版本 %s 状态非法: %s", arg, key, status)
				}
				if status == fingerprintSupportConverted && strings.TrimSpace(item.RuntimeArg) == "" {
					return fmt.Errorf("参数 %s 在版本 %s 声明为转换，但缺少运行参数", arg, key)
				}
			}
		}
	}
	return nil
}

func cloneFingerprintCapabilityTable(src BrowserFingerprintCapabilityTable) BrowserFingerprintCapabilityTable {
	dst := src
	dst.Notes = append([]string{}, src.Notes...)
	dst.Warnings = append([]string{}, src.Warnings...)
	dst.Versions = append([]BrowserFingerprintCapabilityVersion{}, src.Versions...)
	groups := make([]BrowserFingerprintCapabilityGroup, 0, len(src.Groups))
	for _, group := range src.Groups {
		copied := group
		copied.Items = make([]BrowserFingerprintCapabilityItem, 0, len(group.Items))
		for _, item := range group.Items {
			copiedItem := item
			copiedItem.Support = make(map[string]string, len(item.Support))
			for key, status := range item.Support {
				copiedItem.Support[key] = status
			}
			copied.Items = append(copied.Items, copiedItem)
		}
		groups = append(groups, copied)
	}
	dst.Groups = groups
	return dst
}
