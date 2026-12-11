package browser

// BuildLaunchArgs 将需要打开的起始 URL 追加到浏览器启动参数末尾。
func BuildLaunchArgs(args []string, startURLs []string) []string {
	if len(startURLs) == 0 {
		return args
	}
	return append(args, startURLs...)
}
