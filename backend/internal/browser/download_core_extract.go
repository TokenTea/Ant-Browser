package browser

import (
	"archive/tar"
	"archive/zip"
	"compress/bzip2"
	"compress/gzip"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/ulikunitz/xz"
)

type archiveEntryMeta struct {
	Name string
}

type archiveProgress struct {
	index int
	total int
}

type coreArchiveExtractLimits struct {
	MaxEntries           int
	MaxSingleFileBytes   uint64
	MaxUncompressedBytes uint64
}

var defaultCoreArchiveExtractLimits = coreArchiveExtractLimits{
	MaxEntries:           20000,
	MaxSingleFileBytes:   1024 * 1024 * 1024,     // 1 GiB
	MaxUncompressedBytes: 4 * 1024 * 1024 * 1024, // 4 GiB
}

func SupportedCoreArchivePattern() string {
	return "*.zip;*.tar;*.tar.gz;*.tgz;*.tar.xz;*.txz;*.tar.bz2;*.tbz2"
}

func SupportedCoreArchiveDescription() string {
	return "支持 ZIP、TAR、TAR.GZ、TAR.XZ、TAR.BZ2"
}

func coreArchiveTempPattern(rawURL string) string {
	lowerName := strings.ToLower(strings.TrimSpace(rawURL))
	if parsed, err := filepathFromURLPath(lowerName); err == nil && parsed != "" {
		lowerName = parsed
	}
	for _, suffix := range coreArchiveSuffixes() {
		if strings.HasSuffix(lowerName, suffix) {
			return "download_*" + suffix
		}
	}
	return "download_*"
}

func filepathFromURLPath(raw string) (string, error) {
	parts := strings.SplitN(raw, "?", 2)
	parts = strings.SplitN(parts[0], "#", 2)
	return filepath.Base(parts[0]), nil
}

func extractCoreArchiveAndStripRoot(archivePath, dest string, progressCb func(int, string)) error {
	return extractCoreArchiveWithLimits(archivePath, dest, defaultCoreArchiveExtractLimits, progressCb)
}

func extractCoreArchiveWithLimits(archivePath, dest string, limits coreArchiveExtractLimits, progressCb func(int, string)) error {
	if progressCb == nil {
		progressCb = func(int, string) {}
	}
	lower := strings.ToLower(archivePath)
	if strings.HasSuffix(lower, ".zip") {
		return extractZipArchiveAndStripRoot(archivePath, dest, limits, progressCb)
	}
	if isTarArchivePath(lower) {
		return extractTarArchiveAndStripRoot(archivePath, dest, limits, progressCb)
	}
	if err := extractZipArchiveAndStripRoot(archivePath, dest, limits, progressCb); err == nil {
		return nil
	}
	return extractTarArchiveAndStripRoot(archivePath, dest, limits, progressCb)
}

func ExtractCoreArchiveAndStripRootForImport(archivePath, dest string, progressCb func(int, string)) error {
	return extractCoreArchiveAndStripRoot(archivePath, dest, progressCb)
}

func extractZipArchiveAndStripRoot(archivePath, dest string, limits coreArchiveExtractLimits, progressCb func(int, string)) error {
	reader, err := zip.OpenReader(archivePath)
	if err != nil {
		return err
	}
	defer reader.Close()

	if len(reader.File) == 0 {
		return fmt.Errorf("空的压缩包")
	}
	if limits.MaxEntries > 0 && len(reader.File) > limits.MaxEntries {
		return fmt.Errorf("压缩包条目数量超过限制: %d > %d", len(reader.File), limits.MaxEntries)
	}
	metas := make([]archiveEntryMeta, 0, len(reader.File))
	for _, file := range reader.File {
		metas = append(metas, archiveEntryMeta{Name: file.Name})
	}
	rootPrefix, hasCommonRoot := detectCommonArchiveRoot(metas)
	if err := os.MkdirAll(dest, 0o755); err != nil {
		return err
	}
	evalDestDir, err := filepath.EvalSymlinks(dest)
	if err != nil {
		return err
	}

	progress := archiveProgress{total: len(reader.File)}
	var totalBytes uint64
	for _, file := range reader.File {
		progress.report(progressCb)
		cleanName := strippedArchiveName(file.Name, rootPrefix, hasCommonRoot)
		if cleanName == "" {
			continue
		}
		if file.FileInfo().Mode()&os.ModeSymlink != 0 {
			return fmt.Errorf("压缩包不允许包含符号链接: %s", file.Name)
		}
		if file.FileInfo().IsDir() {
			if _, targetPath, err := ensureSafeArchiveDirPath(evalDestDir, dest, cleanName, file.Mode().Perm()); err != nil {
				return err
			} else if targetPath == "" {
				return fmt.Errorf("非法目录路径: %s", cleanName)
			}
			continue
		}
		if limits.MaxSingleFileBytes > 0 && file.UncompressedSize64 > limits.MaxSingleFileBytes {
			return fmt.Errorf("压缩包文件过大(%s): %d > %d", cleanName, file.UncompressedSize64, limits.MaxSingleFileBytes)
		}
		if limits.MaxUncompressedBytes > 0 && file.UncompressedSize64 > limits.MaxUncompressedBytes-totalBytes {
			return fmt.Errorf("解压后大小超过限制: %d > %d", totalBytes+file.UncompressedSize64, limits.MaxUncompressedBytes)
		}
		_, targetPath, err := ensureSafeArchiveParentDir(evalDestDir, dest, cleanName)
		if err != nil {
			return err
		}
		copyLimit := computeRemainingArchiveLimit(limits, totalBytes)
		written, err := extractZipEntry(file, targetPath, copyLimit)
		if err != nil {
			return err
		}
		if limits.MaxSingleFileBytes > 0 && uint64(written) > limits.MaxSingleFileBytes {
			return fmt.Errorf("解压后文件过大(%s): %d > %d", cleanName, written, limits.MaxSingleFileBytes)
		}
		totalBytes += uint64(written)
		if limits.MaxUncompressedBytes > 0 && totalBytes > limits.MaxUncompressedBytes {
			return fmt.Errorf("解压后大小超过限制: %d > %d", totalBytes, limits.MaxUncompressedBytes)
		}
	}
	progressCb(100, "解压完成！")
	return nil
}

func extractZipEntry(file *zip.File, targetPath string, copyLimit uint64) (int64, error) {
	rc, err := file.Open()
	if err != nil {
		return 0, fmt.Errorf("读取压缩包文件失败 %s: %w", file.Name, err)
	}
	defer rc.Close()

	return writeLimitedReaderToFile(targetPath, rc, file.Mode().Perm(), copyLimit)
}

type extractedTarSymlink struct {
	relPath  string
	linkname string
}

func extractTarArchiveAndStripRoot(archivePath, dest string, limits coreArchiveExtractLimits, progressCb func(int, string)) error {
	if err := os.MkdirAll(dest, 0o755); err != nil {
		return err
	}
	evalDestDir, err := filepath.EvalSymlinks(dest)
	if err != nil {
		return err
	}

	file, err := os.Open(archivePath)
	if err != nil {
		return err
	}
	defer file.Close()
	stream, closeStream, err := tarStreamReader(archivePath, file)
	if err != nil {
		return err
	}
	defer closeStream()

	reader := tar.NewReader(stream)
	entryCount := 0
	var totalBytes uint64
	topLevels := make(map[string]struct{})
	var symlinks []extractedTarSymlink
	for {
		header, err := reader.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		entryCount++
		if limits.MaxEntries > 0 && entryCount > limits.MaxEntries {
			return fmt.Errorf("压缩包条目数量超过限制: %d > %d", entryCount, limits.MaxEntries)
		}
		if entryCount == 1 || entryCount%50 == 0 {
			progressCb(0, fmt.Sprintf("正在解压文件 %d...", entryCount))
		}
		cleanName := strippedArchiveName(header.Name, "", false)
		if cleanName == "" {
			continue
		}
		if top := topLevelArchiveName(cleanName); top != "" {
			topLevels[top] = struct{}{}
		}
		switch header.Typeflag {
		case tar.TypeDir:
			if _, _, err := ensureSafeArchiveDirPath(evalDestDir, dest, cleanName, header.FileInfo().Mode().Perm()); err != nil {
				return err
			}
		case tar.TypeSymlink:
			evalParent, targetPath, err := ensureSafeArchiveParentDir(evalDestDir, dest, cleanName)
			if err != nil {
				return fmt.Errorf("符号链接父目录校验失败 %s: %w", cleanName, err)
			}
			if err := validateArchiveSymlinkTarget(evalDestDir, evalParent, header.Linkname); err != nil {
				return fmt.Errorf("符号链接路径越界 %s: %w", cleanName, err)
			}
			_ = os.Remove(targetPath)
			if err := os.Symlink(header.Linkname, targetPath); err != nil {
				return fmt.Errorf("创建符号链接失败 %s: %w", cleanName, err)
			}
			symlinks = append(symlinks, extractedTarSymlink{relPath: cleanName, linkname: header.Linkname})
		case tar.TypeLink:
			evalParent, targetPath, err := ensureSafeArchiveParentDir(evalDestDir, dest, cleanName)
			if err != nil {
				return fmt.Errorf("硬链接父目录校验失败 %s: %w", cleanName, err)
			}
			if !isWithinEvalRoot(evalDestDir, evalParent) {
				return fmt.Errorf("硬链接父目录越界 %s", cleanName)
			}
			linkClean := normalizeArchiveEntryName(header.Linkname)
			linkTarget, err := safeArchiveTargetPath(dest, linkClean)
			if err != nil {
				return fmt.Errorf("非法硬链接目标 %s: %w", cleanName, err)
			}
			if err := ensureSafeArchiveExistingTarget(evalDestDir, linkTarget); err != nil {
				return fmt.Errorf("非法硬链接目标 %s: %w", cleanName, err)
			}
			_ = os.Remove(targetPath)
			if err := os.Link(linkTarget, targetPath); err != nil {
				return fmt.Errorf("创建硬链接失败 %s: %w", cleanName, err)
			}
		case tar.TypeReg, tar.TypeRegA:
			if header.Size < 0 {
				return fmt.Errorf("非法文件大小: %s", cleanName)
			}
			entrySize := uint64(header.Size)
			if limits.MaxSingleFileBytes > 0 && entrySize > limits.MaxSingleFileBytes {
				return fmt.Errorf("压缩包文件过大(%s): %d > %d", cleanName, entrySize, limits.MaxSingleFileBytes)
			}
			if limits.MaxUncompressedBytes > 0 && entrySize > limits.MaxUncompressedBytes-totalBytes {
				return fmt.Errorf("解压后大小超过限制: %d > %d", totalBytes+entrySize, limits.MaxUncompressedBytes)
			}
			_, targetPath, err := ensureSafeArchiveParentDir(evalDestDir, dest, cleanName)
			if err != nil {
				return err
			}
			if info, statErr := os.Lstat(targetPath); statErr == nil && info.Mode()&os.ModeSymlink != 0 {
				return fmt.Errorf("不允许通过符号链接写入文件: %s", cleanName)
			}
			copyLimit := computeRemainingArchiveLimit(limits, totalBytes)
			written, err := writeLimitedReaderToFile(targetPath, reader, header.FileInfo().Mode().Perm(), copyLimit)
			if err != nil {
				return err
			}
			if limits.MaxSingleFileBytes > 0 && uint64(written) > limits.MaxSingleFileBytes {
				return fmt.Errorf("解压后文件过大(%s): %d > %d", cleanName, written, limits.MaxSingleFileBytes)
			}
			totalBytes += uint64(written)
			if limits.MaxUncompressedBytes > 0 && totalBytes > limits.MaxUncompressedBytes {
				return fmt.Errorf("解压后大小超过限制: %d > %d", totalBytes, limits.MaxUncompressedBytes)
			}
		}
	}
	if entryCount == 0 {
		return fmt.Errorf("空的压缩包")
	}
	stripped := len(topLevels) == 1
	if err := stripSingleExtractedRoot(dest, topLevels); err != nil {
		return err
	}
	if stripped && len(symlinks) > 0 {
		var rootPrefix string
		for name := range topLevels {
			rootPrefix = name + "/"
		}
		for _, sym := range symlinks {
			postRel := strings.TrimPrefix(sym.relPath, rootPrefix)
			evalParent, postPath, err := ensureSafeArchiveParentDir(evalDestDir, dest, postRel)
			if err != nil {
				return err
			}
			if err := validateArchiveSymlinkTarget(evalDestDir, evalParent, sym.linkname); err != nil {
				_ = os.Remove(postPath)
				return fmt.Errorf("剥离顶层目录后符号链接越界 %s: %w", postRel, err)
			}
		}
	}
	progressCb(100, "解压完成！")
	return nil
}

func tarStreamReader(archivePath string, file *os.File) (io.Reader, func(), error) {
	lower := strings.ToLower(archivePath)
	switch {
	case strings.HasSuffix(lower, ".tar.gz") || strings.HasSuffix(lower, ".tgz"):
		reader, err := gzip.NewReader(file)
		if err != nil {
			return nil, func() {}, err
		}
		return reader, func() { _ = reader.Close() }, nil
	case strings.HasSuffix(lower, ".tar.xz") || strings.HasSuffix(lower, ".txz"):
		reader, err := xz.NewReader(file)
		return reader, func() {}, err
	case strings.HasSuffix(lower, ".tar.bz2") || strings.HasSuffix(lower, ".tbz2"):
		return bzip2.NewReader(file), func() {}, nil
	case strings.HasSuffix(lower, ".tar"):
		return file, func() {}, nil
	default:
		return file, func() {}, nil
	}
}

func isTarArchivePath(path string) bool {
	for _, suffix := range coreArchiveSuffixes() {
		if suffix == ".zip" {
			continue
		}
		if strings.HasSuffix(path, suffix) {
			return true
		}
	}
	return false
}

func coreArchiveSuffixes() []string {
	return []string{".tar.gz", ".tar.xz", ".tar.bz2", ".tgz", ".txz", ".tbz2", ".zip", ".tar"}
}

func detectCommonArchiveRoot(entries []archiveEntryMeta) (string, bool) {
	var rootPrefix string
	for _, entry := range entries {
		cleanName := normalizeArchiveEntryName(entry.Name)
		parts := strings.SplitN(cleanName, "/", 2)
		if len(parts) == 0 || parts[0] == "" {
			continue
		}
		if rootPrefix == "" {
			rootPrefix = parts[0] + "/"
			continue
		}
		if !strings.HasPrefix(cleanName, rootPrefix) && cleanName != strings.TrimSuffix(rootPrefix, "/") {
			return "", false
		}
	}
	return rootPrefix, rootPrefix != ""
}

func strippedArchiveName(name string, rootPrefix string, hasCommonRoot bool) string {
	cleanName := normalizeArchiveEntryName(name)
	if hasCommonRoot {
		if cleanName == rootPrefix || cleanName == strings.TrimSuffix(rootPrefix, "/") {
			return ""
		}
		cleanName = strings.TrimPrefix(cleanName, rootPrefix)
	}
	if cleanName == "" || cleanName == "." || cleanName == "/" {
		return ""
	}
	return cleanName
}

func topLevelArchiveName(name string) string {
	cleanName := normalizeArchiveEntryName(name)
	if cleanName == "" || cleanName == "." {
		return ""
	}
	parts := strings.SplitN(cleanName, "/", 2)
	if len(parts) == 0 {
		return ""
	}
	return parts[0]
}

func stripSingleExtractedRoot(dest string, topLevels map[string]struct{}) error {
	if len(topLevels) != 1 {
		return nil
	}
	var rootName string
	for name := range topLevels {
		rootName = name
	}
	rootPath, err := safeArchiveTargetPath(dest, rootName)
	if err != nil {
		return err
	}
	info, err := os.Stat(rootPath)
	if err != nil || !info.IsDir() {
		return nil
	}
	entries, err := os.ReadDir(rootPath)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		source := filepath.Join(rootPath, entry.Name())
		target := filepath.Join(dest, entry.Name())
		if _, err := os.Stat(target); err == nil {
			return fmt.Errorf("剥离顶层目录失败，目标已存在: %s", target)
		} else if err != nil && !os.IsNotExist(err) {
			return err
		}
		if err := os.Rename(source, target); err != nil {
			return err
		}
	}
	return os.Remove(rootPath)
}

func normalizeArchiveEntryName(name string) string {
	cleanName := strings.ReplaceAll(strings.TrimSpace(name), "\\", "/")
	cleanName = strings.TrimPrefix(cleanName, "/")
	return filepath.ToSlash(filepath.Clean(cleanName))
}

func safeArchiveTargetPath(dest, cleanName string) (string, error) {
	if cleanName == "" || cleanName == "." || strings.HasPrefix(cleanName, "../") || cleanName == ".." ||
		filepath.IsAbs(cleanName) || filepath.VolumeName(filepath.FromSlash(cleanName)) != "" ||
		strings.IndexByte(cleanName, 0) >= 0 {
		return "", fmt.Errorf("非法文件路径: %s", cleanName)
	}
	targetPath := filepath.Join(dest, filepath.FromSlash(cleanName))
	destClean := filepath.Clean(dest)
	targetClean := filepath.Clean(targetPath)
	if targetClean != destClean && !strings.HasPrefix(targetClean, destClean+string(os.PathSeparator)) {
		return "", fmt.Errorf("非法文件路径: %s", cleanName)
	}
	return targetPath, nil
}

func ensureSafeArchiveParentDir(evalDestDir, dest, cleanName string) (string, string, error) {
	targetPath, err := safeArchiveTargetPath(dest, cleanName)
	if err != nil {
		return "", "", err
	}
	relParent := path.Dir(cleanName)
	if relParent == "." || relParent == "" {
		return evalDestDir, targetPath, nil
	}
	evalParent, err := ensureSafeArchiveDirRel(evalDestDir, dest, relParent, 0o755)
	if err != nil {
		return "", "", err
	}
	return evalParent, targetPath, nil
}

func ensureSafeArchiveDirPath(evalDestDir, dest, cleanName string, mode os.FileMode) (string, string, error) {
	targetPath, err := safeArchiveTargetPath(dest, cleanName)
	if err != nil {
		return "", "", err
	}
	if mode == 0 {
		mode = 0o755
	}
	evalDir, err := ensureSafeArchiveDirRel(evalDestDir, dest, cleanName, mode)
	if err != nil {
		return "", "", err
	}
	return evalDir, targetPath, nil
}

func ensureSafeArchiveDirRel(evalDestDir, dest, relDir string, finalMode os.FileMode) (string, error) {
	parts := strings.Split(relDir, "/")
	cur := dest
	for i, part := range parts {
		if part == "" || part == "." {
			continue
		}
		cur = filepath.Join(cur, part)
		info, err := os.Lstat(cur)
		if os.IsNotExist(err) {
			perm := os.FileMode(0o755)
			if i == len(parts)-1 && finalMode != 0 {
				perm = finalMode
			}
			if mkErr := os.Mkdir(cur, perm); mkErr != nil {
				return "", mkErr
			}
			continue
		}
		if err != nil {
			return "", err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return "", fmt.Errorf("压缩包路径不允许穿越符号链接: %s", relDir)
		}
		if !info.IsDir() {
			return "", fmt.Errorf("压缩包父路径不是目录: %s", relDir)
		}
		evalCur, evalErr := filepath.EvalSymlinks(cur)
		if evalErr != nil || !isWithinEvalRoot(evalDestDir, evalCur) {
			return "", fmt.Errorf("压缩包目录越界: %s", relDir)
		}
	}
	evalFinal, err := filepath.EvalSymlinks(cur)
	if err != nil {
		return "", err
	}
	if !isWithinEvalRoot(evalDestDir, evalFinal) {
		return "", fmt.Errorf("压缩包目录越界: %s", relDir)
	}
	return evalFinal, nil
}

func ensureSafeArchiveExistingTarget(evalDestDir, targetPath string) error {
	info, err := os.Lstat(targetPath)
	if err != nil {
		return err
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return fmt.Errorf("不允许引用符号链接目标")
	}
	evalTarget, err := filepath.EvalSymlinks(targetPath)
	if err != nil {
		return err
	}
	if !isWithinEvalRoot(evalDestDir, evalTarget) || filepath.Clean(evalTarget) == filepath.Clean(evalDestDir) {
		return fmt.Errorf("目标路径越界")
	}
	return nil
}

func validateArchiveSymlinkTarget(evalDestDir, evalParent, linkTarget string) error {
	trimmed := strings.TrimSpace(linkTarget)
	if trimmed == "" || strings.IndexByte(trimmed, 0) >= 0 {
		return fmt.Errorf("符号链接目标为空或包含非法字符")
	}
	slashed := strings.ReplaceAll(trimmed, "\\", "/")
	if strings.HasPrefix(slashed, "/") || filepath.IsAbs(trimmed) || filepath.VolumeName(trimmed) != "" {
		return fmt.Errorf("不允许绝对路径符号链接: %s", linkTarget)
	}
	if !isWithinEvalRoot(evalDestDir, evalParent) {
		return fmt.Errorf("符号链接父目录越界: %s", linkTarget)
	}
	lexicalTarget := filepath.Clean(filepath.Join(evalParent, filepath.FromSlash(slashed)))
	if !isWithinEvalRoot(evalDestDir, lexicalTarget) {
		return fmt.Errorf("符号链接目标越界: %s", linkTarget)
	}
	resolvedTarget, err := evalPathWithMissingTail(lexicalTarget)
	if err != nil || !isWithinEvalRoot(evalDestDir, resolvedTarget) {
		return fmt.Errorf("符号链接链解析越界: %s", linkTarget)
	}
	return nil
}

func evalPathWithMissingTail(target string) (string, error) {
	cur := filepath.Clean(target)
	var missing []string
	for {
		resolved, err := filepath.EvalSymlinks(cur)
		if err == nil {
			out := resolved
			for i := len(missing) - 1; i >= 0; i-- {
				out = filepath.Join(out, missing[i])
			}
			return filepath.Clean(out), nil
		}
		if !os.IsNotExist(err) {
			return "", err
		}
		parent := filepath.Dir(cur)
		if parent == cur {
			return filepath.Clean(target), nil
		}
		missing = append(missing, filepath.Base(cur))
		cur = parent
	}
}

func isWithinEvalRoot(evalRoot, candidate string) bool {
	rel, err := filepath.Rel(filepath.Clean(evalRoot), filepath.Clean(candidate))
	if err != nil {
		return false
	}
	if rel == ".." || filepath.IsAbs(rel) {
		return false
	}
	return !strings.HasPrefix(rel, ".."+string(os.PathSeparator))
}

func computeRemainingArchiveLimit(limits coreArchiveExtractLimits, totalBytes uint64) uint64 {
	var copyLimit uint64
	if limits.MaxSingleFileBytes > 0 {
		copyLimit = limits.MaxSingleFileBytes
	}
	if limits.MaxUncompressedBytes > 0 {
		remaining := limits.MaxUncompressedBytes - totalBytes
		if copyLimit == 0 || remaining < copyLimit {
			copyLimit = remaining
		}
	}
	return copyLimit
}

func writeLimitedReaderToFile(targetPath string, reader io.Reader, mode os.FileMode, copyLimit uint64) (int64, error) {
	outFile, err := os.OpenFile(targetPath, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, mode)
	if err != nil {
		return 0, fmt.Errorf("打开解压文件写入失败 %s: %w", targetPath, err)
	}
	limited := reader
	if copyLimit > 0 {
		limited = io.LimitReader(reader, int64(copyLimit)+1)
	}
	written, copyErr := io.Copy(outFile, limited)
	closeErr := outFile.Close()
	if copyErr != nil {
		return written, fmt.Errorf("写入文件流失败 %s: %w", targetPath, copyErr)
	}
	if closeErr != nil {
		return written, closeErr
	}
	if copyLimit > 0 && uint64(written) > copyLimit {
		return written, fmt.Errorf("解压文件大小超过限制: %d > %d", written, copyLimit)
	}
	return written, nil
}

func (p *archiveProgress) report(progressCb func(int, string)) {
	p.index++
	if p.total <= 0 {
		progressCb(0, "正在解压...")
		return
	}
	percent := int((float64(p.index-1) / float64(p.total)) * 100)
	if p.index == 1 || p.index%50 == 0 {
		progressCb(percent, fmt.Sprintf("正在解压文件 %d / %d...", p.index, p.total))
	}
}
