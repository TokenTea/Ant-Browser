package backend

import (
	"ant-chrome/backend/internal/apppath"
)

// appRootAbs 返回应用根目录的绝对路径，优先使用 App 注入的 appRoot。
func (a *App) appRootAbs() string {
	return apppath.InstallRoot(a.appRoot)
}

// appStateRootAbs 返回应用可写状态目录的绝对路径。
func (a *App) appStateRootAbs() string {
	return apppath.StateRoot(a.appRoot)
}

// EnsureRuntimeLayout 为运行时准备已安装应用的用户可写目录。
func EnsureRuntimeLayout(appRoot string) error {
	return apppath.EnsureWritableLayout(appRoot)
}

// ResolveRuntimePath 将相对路径解析到安装目录或用户状态目录。
func ResolveRuntimePath(appRoot, p string) string {
	return apppath.Resolve(appRoot, p)
}

// RuntimeStateRoot 返回当前运行时使用的状态目录。
func RuntimeStateRoot(appRoot string) string {
	return apppath.StateRoot(appRoot)
}

// RuntimeUsesDetachedState 表示当前是否启用了“安装目录只读、状态目录独立”的模式。
func RuntimeUsesDetachedState(appRoot string) bool {
	return apppath.IsDetached(appRoot)
}
