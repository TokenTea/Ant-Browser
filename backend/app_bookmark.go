package backend

import (
	"ant-chrome/backend/internal/browser"
	"ant-chrome/backend/internal/config"
	"ant-chrome/backend/internal/fingerprintcheck"
	"ant-chrome/backend/internal/logger"
	"strings"
)

type BrowserBookmark = config.BrowserBookmark

type BookmarkSyncResult struct {
	Total       int      `json:"total"`
	Synced      int      `json:"synced"`
	Skipped     int      `json:"skipped"`
	Failed      int      `json:"failed"`
	SkippedList []string `json:"skippedList"`
	FailedList  []string `json:"failedList"`
}

var defaultBookmarkList = []BrowserBookmark{
	{Name: "Google", URL: "https://www.google.com/"},
	{Name: "Gmail", URL: "https://mail.google.com/"},
	{Name: "Claude", URL: "https://claude.ai/"},
	{Name: "ChatGPT", URL: "https://chatgpt.com/"},
	{Name: "YouTube", URL: "https://www.youtube.com/"},
}

// BookmarkList 获取默认书签列表（优先 SQLite，降级 config.yaml）
func (a *App) BookmarkList() []BrowserBookmark {
	// 显式配置优先于数据库，避免用户修改 config.yaml 后仍被旧 SQLite 数据遮蔽。
	if len(a.config.Browser.DefaultBookmarks) > 0 {
		return normalizeBookmarkList(a.config.Browser.DefaultBookmarks)
	}
	if a.browserMgr.BookmarkDAO != nil {
		list, err := a.browserMgr.BookmarkDAO.List()
		if err == nil {
			return normalizeBookmarkList(list)
		}
	}
	return normalizeBookmarkList(defaultBookmarkList)
}

// BookmarkSave 保存默认书签列表（优先 SQLite，降级 config.yaml）
func (a *App) BookmarkSave(items []BrowserBookmark) error {
	log := logger.New("Bookmark")
	valid := make([]BrowserBookmark, 0, len(items))
	for _, item := range items {
		name := strings.TrimSpace(item.Name)
		url := strings.TrimSpace(item.URL)
		if name != "" && url != "" {
			valid = append(valid, BrowserBookmark{Name: name, URL: url, OpenOnStart: item.OpenOnStart})
		}
	}
	valid = normalizeBookmarkList(valid)

	if a.browserMgr.BookmarkDAO != nil {
		if err := a.browserMgr.BookmarkDAO.ReplaceAll(valid); err != nil {
			log.Error("书签保存到数据库失败", logger.F("error", err.Error()))
			return err
		}
		if deletionDAO, ok := a.browserMgr.BookmarkDAO.(browser.BookmarkDeletionDAO); ok {
			deletedURLs, err := deletionDAO.DeletedURLs()
			if err != nil {
				log.Error("读取书签删除标记失败", logger.F("error", err.Error()))
				return err
			}
			a.config.Browser.DeletedBookmarkURLs = deletedURLs
		}
		// 同步写入配置文件，使 SQLite 与显式配置保持一致；后续启动不会恢复旧列表。
		a.config.Browser.DefaultBookmarks = append([]BrowserBookmark{}, valid...)
		if err := a.config.Save(a.resolveAppPath("config.yaml")); err != nil {
			log.Error("书签配置同步失败", logger.F("error", err.Error()))
			return err
		}
		log.Info("书签已保存到数据库", logger.F("count", len(valid)))
		return nil
	}

	// 降级：写入 config.yaml
	previous := a.BookmarkList()
	a.config.Browser.DeletedBookmarkURLs = updateDeletedBookmarkURLs(a.config.Browser.DeletedBookmarkURLs, previous, valid)
	a.config.Browser.DefaultBookmarks = valid
	if err := a.config.Save(a.resolveAppPath("config.yaml")); err != nil {
		log.Error("书签保存失败", logger.F("error", err.Error()))
		return err
	}
	log.Info("书签已保存到 config.yaml", logger.F("count", len(valid)))
	return nil
}

func updateDeletedBookmarkURLs(existing []string, previous, current []BrowserBookmark) []string {
	return filterBookmarkDeletionsByActiveURLs(
		mergeBookmarkDeletionURLs(existing, bookmarkURLs(previous)),
		activeBookmarkURLSet(current),
	)
}

func bookmarkURLs(bookmarks []BrowserBookmark) []string {
	urls := make([]string, 0, len(bookmarks))
	for _, bookmark := range bookmarks {
		urls = append(urls, bookmark.URL)
	}
	return urls
}

// BookmarkReset 恢复默认书签
func (a *App) BookmarkReset() error {
	return a.BookmarkSave(append([]BrowserBookmark{}, defaultBookmarkList...))
}

func mergeBookmarksByURL(items []BrowserBookmark, required []BrowserBookmark) []BrowserBookmark {
	merged := make([]BrowserBookmark, 0, len(items)+len(required))
	seen := make(map[string]struct{}, len(items)+len(required))
	appendOne := func(item BrowserBookmark) {
		name := strings.TrimSpace(item.Name)
		url := strings.TrimSpace(item.URL)
		if name == "" || url == "" {
			return
		}
		key := bookmarkURLKey(url)
		if _, ok := seen[key]; ok {
			return
		}
		seen[key] = struct{}{}
		merged = append(merged, BrowserBookmark{Name: name, URL: url, OpenOnStart: item.OpenOnStart})
	}
	for _, item := range items {
		appendOne(item)
	}
	for _, item := range required {
		appendOne(item)
	}
	return merged
}

func normalizeBookmarkList(items []BrowserBookmark) []BrowserBookmark {
	// 默认列表不再包含指纹检测入口，但允许用户显式保存该入口。
	return mergeBookmarksByURL(items, nil)
}

// BookmarkSyncToProfiles 将当前默认书签增量同步到已有未运行实例。
func (a *App) BookmarkSyncToProfiles() BookmarkSyncResult {
	result := BookmarkSyncResult{}
	log := logger.New("Bookmark")
	bookmarks := a.BookmarkList()
	if len(bookmarks) == 0 || a.browserMgr == nil {
		return result
	}

	a.browserMgr.InitData()
	type bookmarkSyncTarget struct {
		profile *BrowserProfile
		live    bool
	}
	targets := make([]bookmarkSyncTarget, 0, len(a.browserMgr.Profiles))
	a.browserMgr.Mutex.Lock()
	for _, profile := range a.browserMgr.Profiles {
		if profile == nil {
			continue
		}
		snapshot := *profile
		snapshot.FingerprintArgs = append([]string{}, profile.FingerprintArgs...)
		snapshot.LaunchArgs = append([]string{}, profile.LaunchArgs...)
		snapshot.LastLaunchArgs = append([]string{}, profile.LastLaunchArgs...)
		targets = append(targets, bookmarkSyncTarget{
			profile: &snapshot,
			live:    isBrowserProfileLive(profile, a.browserMgr.BrowserProcesses[profile.ProfileId]),
		})
	}
	a.browserMgr.Mutex.Unlock()

	result.Total = len(targets)
	for _, target := range targets {
		profile := target.profile
		if target.live {
			result.Skipped++
			result.SkippedList = append(result.SkippedList, profile.ProfileName)
			continue
		}

		userDataDir := a.browserMgr.ResolveUserDataDir(profile)
		runtimeBookmarks, fingerprintBookmarkURL, err := a.runtimeBookmarksForProfile(profile.ProfileId, bookmarks)
		if err != nil {
			result.Failed++
			name := profile.ProfileName
			if name == "" {
				name = profile.ProfileId
			}
			result.FailedList = append(result.FailedList, name)
			log.Error("生成实例默认书签失败", logger.F("profile_id", profile.ProfileId), logger.F("error", err.Error()))
			continue
		}
		if fingerprintBookmarkURL != "" {
			if _, err := browser.ReplaceBookmarkMatching(userDataDir, fingerprintBookmarkURL, fingerprintcheck.DefaultCheckBookmarkName, fingerprintcheck.IsLegacyCheckBookmarkURL, fingerprintcheck.IsLegacyCheckBookmarkName); err != nil {
				result.Failed++
				name := profile.ProfileName
				if name == "" {
					name = profile.ProfileId
				}
				result.FailedList = append(result.FailedList, name)
				log.Error("更新旧指纹检测书签失败", logger.F("profile_id", profile.ProfileId), logger.F("error", err.Error()))
				continue
			}
		}
		if err := browser.EnsureDefaultBookmarks(userDataDir, runtimeBookmarks); err != nil {
			result.Failed++
			name := profile.ProfileName
			if name == "" {
				name = profile.ProfileId
			}
			result.FailedList = append(result.FailedList, name)
			log.Error("同步默认书签到实例失败", logger.F("profile_id", profile.ProfileId), logger.F("error", err.Error()))
			continue
		}
		result.Synced++
	}
	return result
}

func bookmarkURLKey(rawURL string) string {
	return browser.NormalizeBookmarkURL(rawURL)
}

func mergeBookmarkDeletionURLs(urlLists ...[]string) []string {
	seen := make(map[string]struct{})
	merged := make([]string, 0)
	for _, urls := range urlLists {
		for _, rawURL := range urls {
			bookmarkURL := bookmarkURLKey(rawURL)
			if bookmarkURL == "" {
				continue
			}
			if _, ok := seen[bookmarkURL]; ok {
				continue
			}
			seen[bookmarkURL] = struct{}{}
			merged = append(merged, bookmarkURL)
		}
	}
	return merged
}

func activeBookmarkURLSet(bookmarks []config.BrowserBookmark) map[string]struct{} {
	active := make(map[string]struct{}, len(bookmarks))
	for _, bookmark := range bookmarks {
		if bookmarkURL := bookmarkURLKey(bookmark.URL); bookmarkURL != "" {
			active[bookmarkURL] = struct{}{}
		}
	}
	return active
}

func filterBookmarkDeletionsByActiveURLs(deletedURLs []string, activeURLs map[string]struct{}) []string {
	filtered := make([]string, 0, len(deletedURLs))
	for _, bookmarkURL := range mergeBookmarkDeletionURLs(deletedURLs) {
		if _, active := activeURLs[bookmarkURL]; active {
			continue
		}
		filtered = append(filtered, bookmarkURL)
	}
	return filtered
}

func filterBookmarksByDeletedURLs(bookmarks []config.BrowserBookmark, deletedURLs []string) []config.BrowserBookmark {
	deleted := make(map[string]struct{}, len(deletedURLs))
	for _, bookmarkURL := range mergeBookmarkDeletionURLs(deletedURLs) {
		deleted[bookmarkURL] = struct{}{}
	}
	filtered := make([]config.BrowserBookmark, 0, len(bookmarks))
	for _, bookmark := range bookmarks {
		bookmarkURL := bookmarkURLKey(bookmark.URL)
		if _, deleted := deleted[bookmarkURL]; deleted {
			continue
		}
		filtered = append(filtered, bookmark)
	}
	return filtered
}
