package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/proxy"
	"fmt"
	"math"
	"net"
	"net/url"
	"strconv"
	"strings"
)

type browserKernelDriverLaunchInput struct {
	ProfileID     string
	RawArgs       []string
	ChromeVersion string
	HostPlatform  string
}

type browserKernelDriverRuntimeContext struct {
	EffectiveProxy        string
	ResolvedProxyConfig   string
	Proxies               []BrowserProxy
	FingerprintLaunchArgs []string
	ProfileLaunchArgs     []string
	ExtraLaunchArgs       []string
	HostDisplayScale      float64
}

type browserKernelDriver interface {
	EngineType() string
	DisplayName() string
	BuildFingerprintPlan(input browserKernelDriverLaunchInput) browserFingerprintLaunchPlan
	ExtraRuntimeArgs(ctx browserKernelDriverRuntimeContext) []string
}

func resolveBrowserKernelDriver(engineType string) browserKernelDriver {
	switch browser.NormalizeCoreEngineType(engineType) {
	case browser.CoreEngineAliasmodeChromium:
		return aliasmodeChromiumDriver{}
	case browser.CoreEngineVanillaChromium:
		return vanillaChromiumDriver{}
	default:
		return fingerprintChromiumDriver{}
	}
}

type fingerprintChromiumDriver struct{}

func (fingerprintChromiumDriver) EngineType() string {
	return browser.CoreEngineFingerprintChromium
}

func (fingerprintChromiumDriver) DisplayName() string {
	return browser.CoreEngineDisplayName(browser.CoreEngineFingerprintChromium)
}

func (fingerprintChromiumDriver) BuildFingerprintPlan(input browserKernelDriverLaunchInput) browserFingerprintLaunchPlan {
	input.RawArgs = filterDoubleDashFlagArgs(input.RawArgs)
	return buildBrowserFingerprintLaunchPlanForHost(input.ProfileID, input.RawArgs, input.ChromeVersion, input.HostPlatform)
}

func (fingerprintChromiumDriver) ExtraRuntimeArgs(browserKernelDriverRuntimeContext) []string {
	return nil
}

type aliasmodeChromiumDriver struct{}

func (aliasmodeChromiumDriver) EngineType() string {
	return browser.CoreEngineAliasmodeChromium
}

func (aliasmodeChromiumDriver) DisplayName() string {
	return browser.CoreEngineDisplayName(browser.CoreEngineAliasmodeChromium)
}

var aliasmodeIgnoredAdryfishArgLabels = map[string]string{
	"--fingerprint-brand":                      "浏览器品牌",
	"--fingerprint-brand-version":              "品牌版本",
	"--fingerprint-platform":                   "平台",
	"--fingerprint-platform-version":           "系统版本",
	"--fingerprint-hardware-concurrency":       "逻辑处理器数",
	"--fingerprinting-canvas-image-data-noise": "Canvas ImageData",
	"--fingerprinting-client-rects-noise":      "ClientRects",
	"--fingerprint-canvas-noise":               "Canvas ImageData",
	"--fingerprint-client-rects-noise":         "ClientRects",
}

func (aliasmodeChromiumDriver) BuildFingerprintPlan(input browserKernelDriverLaunchInput) browserFingerprintLaunchPlan {
	profileID := strings.TrimSpace(input.ProfileID)
	args := normalizeNonEmptyStrings(input.RawArgs)
	hostPlatform := normalizeFingerprintPlatform(input.HostPlatform)

	plan := browserFingerprintLaunchPlan{
		launchArgs: make([]string, 0, len(args)+4),
		rows:       make([]BrowserFingerprintCapabilityRow, 0, len(args)+4),
		warnings:   make([]string, 0, 2),
	}

	if targetPlatform, _ := fingerprintPlatformFromArgs(args); targetPlatform != "" && hostPlatform != "" && targetPlatform != hostPlatform {
		plan.warnings = append(plan.warnings, fmt.Sprintf("aliasmode-chromium 不支持跨平台伪装（当前配置 %s，宿主 %s），将按宿主系统平台生成整机画像", targetPlatform, hostPlatform))
	}

	if !browserArgsHaveFingerprintSeed(args) {
		if profileID != "" {
			seedArg := fmt.Sprintf("--fingerprint=%d", browserFingerprintSeedForProfileID(profileID))
			plan.launchArgs = append(plan.launchArgs, seedArg)
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: "指纹种子",
				Status:     "injected",
				RuntimeArg: seedArg,
				Action:     "后端补齐",
				Note:       "配置未显式设置种子，aliasmode-chromium 按实例 ID 补齐稳定种子",
			})
		} else {
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: "指纹种子",
				Status:     "pending",
				Action:     "启动时补齐",
				Note:       "创建态没有实例 ID，保存后启动会生成稳定种子",
			})
		}
	} else {
		seedArg := browserArgWithKey(args, "--fingerprint")
		plan.launchArgs = append(plan.launchArgs, seedArg)
		plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
			Capability: "指纹种子",
			Status:     "kept",
			InputArg:   seedArg,
			RuntimeArg: seedArg,
			Action:     "保留",
			Note:       "aliasmode-chromium 由单一指纹种子推导硬件与渲染画像",
		})
	}

	emittedIndex := make(map[string]int, 8)
	upsertArg := func(flag string) {
		key := browserFingerprintArgKey(flag)
		if key == "" {
			plan.launchArgs = append(plan.launchArgs, flag)
			return
		}
		if idx, exists := emittedIndex[key]; exists {
			plan.launchArgs[idx] = flag
			return
		}
		emittedIndex[key] = len(plan.launchArgs)
		plan.launchArgs = append(plan.launchArgs, flag)
	}
	removeArgKey := func(key string) {
		idx, exists := emittedIndex[key]
		if !exists {
			return
		}
		plan.launchArgs = append(plan.launchArgs[:idx], plan.launchArgs[idx+1:]...)
		delete(emittedIndex, key)
		for k, pos := range emittedIndex {
			if pos > idx {
				emittedIndex[k] = pos - 1
			}
		}
	}

	explicitLocaleArg := browserArgWithKey(args, browserAliasmodeLocaleArg)
	explicitLocaleVal := browserArgValue([]string{explicitLocaleArg}, browserAliasmodeLocaleArg)
	langVal := browserArgValue(args, browserLangArg)
	acceptLangArg := browserArgWithKey(args, browserAcceptLangArg)
	acceptLangVal := browserArgValue(args, browserAcceptLangArg)

	if explicitLocaleVal != "" {
		upsertArg(explicitLocaleArg)
		plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
			Capability: "语言",
			Status:     "kept",
			InputArg:   explicitLocaleArg,
			RuntimeArg: explicitLocaleArg,
			Action:     "保留",
			Note:       "aliasmode-chromium 原生区域语言开关",
		})
	} else if langVal != "" {
		runtimeArg := browserAliasmodeLocaleArg + "=" + langVal
		upsertArg(runtimeArg)
		plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
			Capability: "语言",
			Status:     "converted",
			InputArg:   browserLangArg + "=" + langVal,
			RuntimeArg: runtimeArg,
			Action:     "转换",
			Note:       "aliasmode-chromium 忽略 --lang，统一通过 --fingerprint-locale 控制语言、TTS 语音及系统字体隔离",
		})
	} else if inferred := browserLangFromAcceptLanguage(acceptLangVal); inferred != "" {
		runtimeArg := browserAliasmodeLocaleArg + "=" + inferred
		upsertArg(runtimeArg)
		plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
			Capability: "语言",
			Status:     "converted",
			InputArg:   acceptLangArg,
			RuntimeArg: runtimeArg,
			Action:     "转换",
			Note:       "从 Accept-Language 推导主语言并转换为 --fingerprint-locale",
		})
	} else if explicitLocaleArg != "" {
		plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
			Capability: "语言",
			Status:     "disabled",
			InputArg:   explicitLocaleArg,
			Action:     "运行时移除",
			Note:       "空的 --fingerprint-locale 参数不向 aliasmode-chromium 传递",
		})
	}

	winningTzIdx := latestArgIndexOfAny(args, browserTimezoneArg, browserAliasmodeTimezoneArg)
	for index, arg := range args {
		key := browserFingerprintArgKey(arg)
		if key == "" {
			continue
		}

		switch key {
		case "--fingerprint":
			continue
		case browserAliasmodeLocaleArg:
			continue
		case browserLangArg:
			continue
		case browserAcceptLangArg:
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: "Accept-Language",
				Status:     "applied_to_prefs",
				InputArg:   arg,
				Action:     "写入偏好",
				Note:       "已同步写入浏览器 Preferences，aliasmode 由 --fingerprint-locale 控制语言列表",
			})
			continue
		case browserAliasmodeTimezoneArg:
			if index != winningTzIdx {
				plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
					Capability: "时区",
					Status:     "overridden",
					InputArg:   arg,
					Action:     "被后续配置覆盖",
					Note:       "存在后续时区配置，本项不进入运行参数",
				})
				continue
			}
			val := browserArgValue([]string{arg}, key)
			if val == "" || strings.EqualFold(val, "system") || strings.EqualFold(val, "local") {
				removeArgKey(browserAliasmodeTimezoneArg)
				plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
					Capability: "时区",
					Status:     "disabled",
					InputArg:   arg,
					Action:     "运行时移除",
					Note:       "跟随系统时区或空值不向 aliasmode-chromium 传递时区开关",
				})
				continue
			}
			upsertArg(arg)
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: "时区",
				Status:     "kept",
				InputArg:   arg,
				RuntimeArg: arg,
				Action:     "保留",
				Note:       "aliasmode-chromium 原生时区开关",
			})
			continue
		case browserTimezoneArg:
			if index != winningTzIdx {
				plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
					Capability: "时区",
					Status:     "overridden",
					InputArg:   arg,
					Action:     "被后续配置覆盖",
					Note:       "存在后续时区配置，本项不进入运行参数",
				})
				continue
			}
			val := browserArgValue([]string{arg}, key)
			if val == "" || strings.EqualFold(val, "system") || strings.EqualFold(val, "local") {
				removeArgKey(browserAliasmodeTimezoneArg)
				plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
					Capability: "时区",
					Status:     "disabled",
					InputArg:   arg,
					Action:     "运行时移除",
					Note:       "跟随系统时区不向 aliasmode-chromium 传递时区开关",
				})
				continue
			}
			runtimeArg := browserAliasmodeTimezoneArg + "=" + val
			upsertArg(runtimeArg)
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: "时区",
				Status:     "converted",
				InputArg:   arg,
				RuntimeArg: runtimeArg,
				Action:     "转换",
				Note:       "转换为 aliasmode-chromium 时区参数",
			})
			continue
		case "--fingerprint-webrtc-udp":
			val := strings.ToLower(strings.TrimSpace(browserArgValue([]string{arg}, key)))
			switch val {
			case "":
				removeArgKey("--fingerprint-webrtc-udp")
				plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
					Capability: "WebRTC UDP",
					Status:     "disabled",
					InputArg:   arg,
					Action:     "运行时移除",
					Note:       "省略 --fingerprint-webrtc-udp 即由内核自动经 SOCKS5 代理转发 UDP，不支持 UDP 时自动拦截",
				})
			case "proxy":
				removeArgKey("--fingerprint-webrtc-udp")
				plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
					Capability: "WebRTC UDP",
					Status:     "converted",
					InputArg:   arg,
					RuntimeArg: "",
					Action:     "运行时移除（兼容转换）",
					Note:       "Aliasmode 内核不识别 proxy；省略开关即自动经 SOCKS5 代理转发 UDP，不支持 UDP 时自动拦截不泄漏",
				})
			case "allow":
				// Allowing direct UDP conflicts with an earlier disable_non_proxied_udp policy; last flag wins.
				removeArgKey("--force-webrtc-ip-handling-policy")
				runtimeArg := "--fingerprint-webrtc-udp=direct"
				upsertArg(runtimeArg)
				plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
					Capability: "WebRTC UDP",
					Status:     "converted",
					InputArg:   arg,
					RuntimeArg: runtimeArg,
					Action:     "转换",
					Note:       "Aliasmode 内核不识别 allow，已转换为 direct（允许宿主机直连 UDP）并移除冲突的非代理 UDP 阻断策略",
				})
			case "direct":
				// Direct UDP conflicts with an earlier --force-webrtc-ip-handling-policy; last flag wins.
				removeArgKey("--force-webrtc-ip-handling-policy")
				runtimeArg := "--fingerprint-webrtc-udp=direct"
				upsertArg(runtimeArg)
				plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
					Capability: "WebRTC UDP",
					Status:     "kept",
					InputArg:   arg,
					RuntimeArg: runtimeArg,
					Action:     "保留",
					Note:       "aliasmode-chromium 原生 WebRTC UDP 直连开关（已移除冲突的非代理 UDP 阻断策略）",
				})
			case "block":
				runtimeArg := "--fingerprint-webrtc-udp=block"
				upsertArg(runtimeArg)
				plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
					Capability: "WebRTC UDP",
					Status:     "kept",
					InputArg:   arg,
					RuntimeArg: runtimeArg,
					Action:     "保留",
					Note:       "aliasmode-chromium 原生 WebRTC UDP 策略开关",
				})
			default:
				removeArgKey("--fingerprint-webrtc-udp")
				warning := fmt.Sprintf("aliasmode-chromium 不识别 --fingerprint-webrtc-udp=%s（仅支持 direct / block 或省略自动走代理），已在运行时移除", val)
				plan.warnings = append(plan.warnings, warning)
				plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
					Capability: "WebRTC UDP",
					Status:     "disabled",
					InputArg:   arg,
					Action:     "运行时移除（非法值）",
					Note:       warning,
				})
			}
			continue
		case "--disable-non-proxied-udp":
			if idx, exists := emittedIndex["--fingerprint-webrtc-udp"]; exists && strings.EqualFold(plan.launchArgs[idx], "--fingerprint-webrtc-udp=direct") {
				removeArgKey("--fingerprint-webrtc-udp")
			}
			runtimeArg := "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"
			upsertArg(runtimeArg)
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: "WebRTC",
				Status:     "converted",
				InputArg:   arg,
				RuntimeArg: runtimeArg,
				Action:     "转换",
				Note:       "保留标准 WebRTC IP 策略；不强行注入 --fingerprint-webrtc-udp=block，交由内核在 SOCKS5 支持 UDP 时自动转发、不支持时自动拦截",
			})
			continue
		case "--webrtc-ip-handling-policy":
			val := browserArgValue([]string{arg}, key)
			if val != "" {
				if idx, exists := emittedIndex["--fingerprint-webrtc-udp"]; exists {
					existingUDP := strings.ToLower(strings.TrimSpace(plan.launchArgs[idx]))
					if existingUDP == "--fingerprint-webrtc-udp=direct" || !strings.EqualFold(val, "disable_non_proxied_udp") {
						removeArgKey("--fingerprint-webrtc-udp")
					}
				}
				runtimeArg := "--force-webrtc-ip-handling-policy=" + val
				upsertArg(runtimeArg)
				plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
					Capability: "WebRTC 策略",
					Status:     "converted",
					InputArg:   arg,
					RuntimeArg: runtimeArg,
					Action:     "转换",
					Note:       "转换为 Chromium 标准 WebRTC 策略开关",
				})
				continue
			}
		case "--force-webrtc-ip-handling-policy":
			val := browserArgValue([]string{arg}, key)
			if val != "" {
				if idx, exists := emittedIndex["--fingerprint-webrtc-udp"]; exists {
					existingUDP := strings.ToLower(strings.TrimSpace(plan.launchArgs[idx]))
					if existingUDP == "--fingerprint-webrtc-udp=direct" || !strings.EqualFold(val, "disable_non_proxied_udp") {
						removeArgKey("--fingerprint-webrtc-udp")
					}
				}
			}
			upsertArg(arg)
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: "WebRTC 策略",
				Status:     "kept",
				InputArg:   arg,
				RuntimeArg: arg,
				Action:     "保留",
				Note:       "标准 Chromium WebRTC IP 处理策略",
			})
			continue
		case "--fingerprint-gpu-host":
			upsertArg("--fingerprint-gpu-host")
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: "GPU 透传",
				Status:     "kept",
				InputArg:   arg,
				RuntimeArg: "--fingerprint-gpu-host",
				Action:     "保留",
				Note:       "透传宿主机真实 GPU，保持 WebGL 与 WebGPU 一致",
			})
			continue
		case "--disable-gpu-fingerprint":
			upsertArg("--fingerprint-gpu-host")
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: "GPU 透传",
				Status:     "converted",
				InputArg:   arg,
				RuntimeArg: "--fingerprint-gpu-host",
				Action:     "转换",
				Note:       "转换为 aliasmode-chromium 真实 GPU 透传开关",
			})
			continue
		case "--disable-spoofing":
			values := splitCSV(browserArgValue([]string{arg}, key))
			if hasStringValue(values, "gpu") {
				upsertArg("--fingerprint-gpu-host")
				plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
					Capability: "GPU 透传",
					Status:     "converted",
					InputArg:   arg,
					RuntimeArg: "--fingerprint-gpu-host",
					Action:     "转换",
					Note:       "gpu 排除项转换为 --fingerprint-gpu-host（其余能力由种子自洽推导）",
				})
			} else {
				plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
					Capability: "排除伪装",
					Status:     "unsupported_by_driver",
					InputArg:   arg,
					Action:     "驱动忽略",
					Note:       "aliasmode-chromium 仅映射 gpu 透传，其余伪装项由种子整机自洽推导",
				})
			}
			continue
		case "--window-size":
			plan.launchArgs = append(plan.launchArgs, arg)
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: "窗口大小",
				Status:     "kept",
				InputArg:   arg,
				RuntimeArg: arg,
				Action:     "保留",
				Note:       "标准 Chromium 窗口参数",
			})
			continue
		case "--force-device-scale-factor":
			val := browserArgValue([]string{arg}, key)
			if val == "" {
				plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
					Capability: "显示缩放",
					Status:     "disabled",
					InputArg:   arg,
					Action:     "运行时移除",
					Note:       "空的 --force-device-scale-factor 参数不向 aliasmode-chromium 传递",
				})
				continue
			}
			plan.launchArgs = append(plan.launchArgs, arg)
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: "显示缩放",
				Status:     "kept",
				InputArg:   arg,
				RuntimeArg: arg,
				Action:     "保留",
				Note:       "显式指定显示缩放比，覆盖宿主自动高 DPI 同步",
			})
			continue
		}

		if label, ignored := aliasmodeIgnoredAdryfishArgLabels[key]; ignored {
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: label,
				Status:     "unsupported_by_driver",
				InputArg:   arg,
				Action:     "驱动忽略",
				Note:       "aliasmode-chromium 按指纹种子整机自洽推导，不接收该参数",
			})
			continue
		}
		if label, removed := fingerprintChrome144RemovedArgLabels[key]; removed {
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: label,
				Status:     "unsupported_by_driver",
				InputArg:   arg,
				Action:     "驱动忽略",
				Note:       "aliasmode-chromium 按指纹种子统一样式表生成 GPU 指纹",
			})
			continue
		}
		if label, noEffect := fingerprintNoEffectArgLabels[key]; noEffect {
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: label,
				Status:     "unsupported_by_driver",
				InputArg:   arg,
				Action:     "驱动忽略",
				Note:       "aliasmode-chromium 按指纹种子整机自洽推导，不接收该细粒度参数",
			})
			continue
		}

		plan.launchArgs = append(plan.launchArgs, arg)
		plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
			Capability: key,
			Status:     "kept_unknown",
			InputArg:   arg,
			RuntimeArg: arg,
			Action:     "保留",
			Note:       "未知或高级显式参数按原样透传给 aliasmode-chromium",
		})
	}

	return plan
}

func (aliasmodeChromiumDriver) ExtraRuntimeArgs(ctx browserKernelDriverRuntimeContext) []string {
	extraArgs := make([]string, 0, 2)

	hasExplicitLoopbackPorts := hasLaunchArgFlag(ctx.FingerprintLaunchArgs, "--aliasmode-closed-loopback-ports") ||
		hasLaunchArgFlag(ctx.ProfileLaunchArgs, "--aliasmode-closed-loopback-ports") ||
		hasLaunchArgFlag(ctx.ExtraLaunchArgs, "--aliasmode-closed-loopback-ports")

	if !hasExplicitLoopbackPorts {
		ports := make([]string, 0, 4)
		seen := make(map[string]struct{}, 4)
		addPort := func(port string) {
			if port == "" {
				return
			}
			if _, exists := seen[port]; exists {
				return
			}
			seen[port] = struct{}{}
			ports = append(ports, port)
		}

		if port, ok := extractLoopbackProxyPort(ctx.EffectiveProxy); ok {
			addPort(port)
		}

		resolvedCfg := strings.TrimSpace(ctx.ResolvedProxyConfig)
		if proxy.IsChainProxyConfig(resolvedCfg) {
			if hops, err := proxy.ResolveChainHops(resolvedCfg, ctx.Proxies); err == nil {
				for _, hop := range hops {
					if port, ok := extractLoopbackProxyPortFromConfig(hop.ProxyConfig); ok {
						addPort(port)
					}
				}
			}
		} else if resolvedCfg != "" && !strings.EqualFold(resolvedCfg, "direct://") {
			if port, ok := extractLoopbackProxyPortFromConfig(resolvedCfg); ok {
				addPort(port)
			}
		}

		if len(ports) > 0 {
			extraArgs = append(extraArgs, "--aliasmode-closed-loopback-ports="+strings.Join(ports, ","))
		}
	}

	hasExplicitScaleFactor := hasLaunchArgFlag(ctx.FingerprintLaunchArgs, "--force-device-scale-factor") ||
		hasLaunchArgFlag(ctx.ProfileLaunchArgs, "--force-device-scale-factor") ||
		hasLaunchArgFlag(ctx.ExtraLaunchArgs, "--force-device-scale-factor")
	if !hasExplicitScaleFactor {
		if scaleStr := formatDisplayScaleFactor(ctx.HostDisplayScale); scaleStr != "" {
			extraArgs = append(extraArgs, "--force-device-scale-factor="+scaleStr)
		}
	}

	if len(extraArgs) == 0 {
		return nil
	}
	return extraArgs
}

func formatDisplayScaleFactor(scale float64) string {
	if scale <= 0 || math.IsNaN(scale) || math.IsInf(scale, 0) || math.Abs(scale-1.0) < 0.01 {
		return ""
	}
	rounded := math.Round(scale*100) / 100
	if math.Abs(rounded-1.0) < 0.01 {
		return ""
	}
	return strconv.FormatFloat(rounded, 'f', -1, 64)
}

func isLoopbackHost(host string) bool {
	trimmed := strings.ToLower(strings.Trim(strings.TrimSpace(host), "[]"))
	if trimmed == "" {
		return false
	}
	if trimmed == "localhost" || trimmed == "127.0.0.1" || trimmed == "::1" {
		return true
	}
	ip := net.ParseIP(trimmed)
	return ip != nil && ip.IsLoopback()
}

func validatePortNumberText(portText string) (string, bool) {
	trimmed := strings.TrimSpace(portText)
	if trimmed == "" {
		return "", false
	}
	portNum, err := strconv.Atoi(trimmed)
	if err != nil || portNum <= 0 || portNum > 65535 {
		return "", false
	}
	return strconv.Itoa(portNum), true
}

func extractLoopbackProxyPort(rawProxy string) (string, bool) {
	trimmed := strings.TrimSpace(rawProxy)
	if trimmed == "" || strings.EqualFold(trimmed, "direct://") {
		return "", false
	}
	parsed, err := url.Parse(trimmed)
	if err != nil {
		return "", false
	}
	if !isLoopbackHost(parsed.Hostname()) {
		return "", false
	}
	return validatePortNumberText(parsed.Port())
}

func extractLoopbackProxyPortFromConfig(rawConfig string) (string, bool) {
	trimmed := strings.TrimSpace(rawConfig)
	if trimmed == "" || strings.EqualFold(trimmed, "direct://") {
		return "", false
	}
	if endpoint, err := proxy.ProxyEndpoint(trimmed); err == nil && endpoint != "" {
		if host, portText, splitErr := net.SplitHostPort(endpoint); splitErr == nil {
			if isLoopbackHost(host) {
				return validatePortNumberText(portText)
			}
			return "", false
		}
	}
	return extractLoopbackProxyPort(trimmed)
}

type vanillaChromiumDriver struct{}

func (vanillaChromiumDriver) EngineType() string {
	return browser.CoreEngineVanillaChromium
}

func (vanillaChromiumDriver) DisplayName() string {
	return browser.CoreEngineDisplayName(browser.CoreEngineVanillaChromium)
}

func (vanillaChromiumDriver) BuildFingerprintPlan(input browserKernelDriverLaunchInput) browserFingerprintLaunchPlan {
	args := normalizeNonEmptyStrings(input.RawArgs)
	plan := browserFingerprintLaunchPlan{
		launchArgs: make([]string, 0, len(args)),
		rows:       make([]BrowserFingerprintCapabilityRow, 0, len(args)),
		warnings: []string{
			"原生零参数模式（vanilla-chromium）：启动时剥离全部指纹伪装参数，仅保留标准 Chromium 参数，依赖独立用户目录、Mihomo 代理与宿主环境清理实现隔离",
		},
	}

	webrtcArgIndex := -1
	upsertWebRTC := func(arg string) {
		if webrtcArgIndex >= 0 {
			plan.launchArgs[webrtcArgIndex] = arg
			return
		}
		webrtcArgIndex = len(plan.launchArgs)
		plan.launchArgs = append(plan.launchArgs, arg)
	}

	langVal := browserArgValue(args, browserLangArg)
	acceptLangVal := browserArgValue(args, browserAcceptLangArg)
	if langVal == "" {
		if localeVal := browserArgValue(args, browserAliasmodeLocaleArg); localeVal != "" {
			langArg := browserLangArg + "=" + localeVal
			plan.launchArgs = append(plan.launchArgs, langArg)
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: "语言",
				Status:     "inferred",
				InputArg:   browserAliasmodeLocaleArg + "=" + localeVal,
				RuntimeArg: langArg,
				Action:     "转换",
				Note:       "原生 Chromium 使用标准 --lang 参数",
			})
		} else if inferred := browserLangFromAcceptLanguage(acceptLangVal); inferred != "" {
			langArg := browserLangArg + "=" + inferred
			plan.launchArgs = append(plan.launchArgs, langArg)
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: "语言",
				Status:     "inferred",
				InputArg:   browserAcceptLangArg + "=" + acceptLangVal,
				RuntimeArg: langArg,
				Action:     "后端补齐",
				Note:       "原生 Chromium 使用标准 --lang，Accept-Language 同步写入 Preferences",
			})
		}
	}

	for _, arg := range args {
		key := browserFingerprintArgKey(arg)
		if key == "" {
			continue
		}

		switch key {
		case browserLangArg:
			plan.launchArgs = append(plan.launchArgs, arg)
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: "语言",
				Status:     "kept",
				InputArg:   arg,
				RuntimeArg: arg,
				Action:     "保留",
				Note:       "标准 Chromium 语言参数",
			})
		case browserAcceptLangArg:
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: "Accept-Language",
				Status:     "applied_to_prefs",
				InputArg:   arg,
				Action:     "写入偏好",
				Note:       "原生 Chromium 不识别 --accept-lang，已通过 Preferences 写入语言列表",
			})
		case "--window-size":
			plan.launchArgs = append(plan.launchArgs, arg)
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: "窗口大小",
				Status:     "kept",
				InputArg:   arg,
				RuntimeArg: arg,
				Action:     "保留",
				Note:       "标准 Chromium 窗口参数",
			})
		case "--force-webrtc-ip-handling-policy":
			upsertWebRTC(arg)
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: "WebRTC 策略",
				Status:     "kept",
				InputArg:   arg,
				RuntimeArg: arg,
				Action:     "保留",
				Note:       "标准 Chromium WebRTC IP 处理策略",
			})
		case "--webrtc-ip-handling-policy":
			val := browserArgValue([]string{arg}, key)
			if val != "" {
				runtimeArg := "--force-webrtc-ip-handling-policy=" + val
				upsertWebRTC(runtimeArg)
				plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
					Capability: "WebRTC 策略",
					Status:     "converted",
					InputArg:   arg,
					RuntimeArg: runtimeArg,
					Action:     "转换",
					Note:       "转换为标准 Chromium --force-webrtc-ip-handling-policy 参数",
				})
				continue
			}
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: "WebRTC 策略",
				Status:     "removed",
				InputArg:   arg,
				Action:     "原生模式剥离",
				Note:       "参数值为空，原生模式不传递",
			})
		case "--disable-non-proxied-udp":
			runtimeArg := "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"
			upsertWebRTC(runtimeArg)
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: "WebRTC",
				Status:     "converted",
				InputArg:   arg,
				RuntimeArg: runtimeArg,
				Action:     "转换",
				Note:       "原生 Chromium 通过标准策略禁用非代理 UDP",
			})
		case browserTimezoneArg, browserAliasmodeTimezoneArg:
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: "时区",
				Status:     "unsupported_by_driver",
				InputArg:   arg,
				Action:     "原生模式剥离",
				Note:       "原生 Chromium 无命令行时区开关，将继承宿主机系统时区",
			})
		default:
			if isVanillaStrippedFingerprintFlag(key) {
				label := vanillaFingerprintFlagLabel(key)
				plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
					Capability: label,
					Status:     "removed",
					InputArg:   arg,
					Action:     "原生模式剥离",
					Note:       "原生零参数模式不传递魔改指纹参数",
				})
				continue
			}
			plan.launchArgs = append(plan.launchArgs, arg)
			plan.rows = append(plan.rows, BrowserFingerprintCapabilityRow{
				Capability: key,
				Status:     "kept_unknown",
				InputArg:   arg,
				RuntimeArg: arg,
				Action:     "保留",
				Note:       "标准或未知非指纹参数按原样保留",
			})
		}
	}

	return plan
}

func (vanillaChromiumDriver) ExtraRuntimeArgs(browserKernelDriverRuntimeContext) []string {
	return nil
}

func isVanillaStrippedFingerprintFlag(key string) bool {
	return strings.HasPrefix(key, "--fingerprint") ||
		strings.HasPrefix(key, "--fingerprinting") ||
		strings.HasPrefix(key, "--aliasmode") ||
		key == "--disable-spoofing" ||
		key == "--disable-gpu-fingerprint"
}

func vanillaFingerprintFlagLabel(key string) string {
	if label, ok := fingerprintStableArgLabels[key]; ok {
		return label
	}
	if label, ok := fingerprintNoEffectArgLabels[key]; ok {
		return label
	}
	if label, ok := fingerprintChrome144RemovedArgLabels[key]; ok {
		return label
	}
	if converted, ok := fingerprintChrome144ConvertedArgLabels[key]; ok {
		return converted.label
	}
	if key == "--disable-gpu-fingerprint" || key == "--fingerprint-gpu-host" {
		return "GPU 伪装开关"
	}
	if key == "--fingerprint-locale" {
		return "语言"
	}
	if key == "--fingerprint-webrtc-udp" {
		return "WebRTC UDP"
	}
	return key
}

func latestArgIndexOfAny(args []string, keys ...string) int {
	for i := len(args) - 1; i >= 0; i-- {
		key := browserFingerprintArgKey(args[i])
		for _, want := range keys {
			if key == want {
				return i
			}
		}
	}
	return -1
}

func latestNonEmptyArgIndexOfAny(args []string, keys ...string) int {
	for i := len(args) - 1; i >= 0; i-- {
		key := browserFingerprintArgKey(args[i])
		for _, want := range keys {
			if key == want && browserArgValue([]string{args[i]}, key) != "" {
				return i
			}
		}
	}
	return -1
}

func filterDoubleDashFlagArgs(args []string) []string {
	if len(args) == 0 {
		return nil
	}
	out := make([]string, 0, len(args))
	for _, raw := range args {
		trimmed := strings.TrimSpace(raw)
		if strings.HasPrefix(trimmed, "--") {
			out = append(out, trimmed)
		}
	}
	return out
}
