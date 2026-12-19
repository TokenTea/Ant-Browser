//go:build !windows

package backend

func platformDiscoverSystemBrowsers() []BrowserCoreSystemCandidate {
	return []BrowserCoreSystemCandidate{}
}
