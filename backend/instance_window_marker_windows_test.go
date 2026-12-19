//go:build windows
// +build windows

package backend

import (
	"testing"

	"golang.org/x/sys/windows"
)

func TestProfileWindowMarkerTaskbarList3GUID(t *testing.T) {
	expected := windows.GUID{
		Data1: 0xEA1AFB91,
		Data2: 0x9E28,
		Data3: 0x4B86,
		Data4: [8]byte{0x90, 0xE9, 0x9E, 0x9F, 0x8A, 0x5E, 0xEF, 0xAF},
	}
	if iidTaskbarList3WindowMarker != expected {
		t.Fatalf("ITaskbarList3 IID = %#v, want %#v", iidTaskbarList3WindowMarker, expected)
	}
}

func TestProfileWindowMarkerTaskbarOverlayRejectsInvalidWindow(t *testing.T) {
	state := profileWindowMarkerWindowState{processID: 1}
	if applyProfileWindowMarkerTaskbarOverlay(0, "A", &state) {
		t.Fatal("zero window handle must be rejected")
	}
	if state.taskbarOverlayIcon != 0 || state.taskbarOverlayIconApplied {
		t.Fatalf("invalid-window overlay state changed: %#v", state)
	}
}

func TestProfileWindowMarkerRestoreIconPrefersCapturedOriginal(t *testing.T) {
	state := &profileWindowMarkerWindowState{
		originalBigIcon:           101,
		originalBigIconCaptured:   true,
		originalSmallIcon:         202,
		originalSmallIconCaptured: true,
	}
	if restored := profileWindowMarkerRestoreIcon(state, iconBig); restored != 101 {
		t.Fatalf("big icon restore = %d, want 101", restored)
	}
	if restored := profileWindowMarkerRestoreIcon(state, iconSmall); restored != 202 {
		t.Fatalf("small icon restore = %d, want 202", restored)
	}

	state.originalBigIconCaptured = false
	state.originalSmallIconCaptured = false
	if restored := profileWindowMarkerRestoreIcon(state, iconBig); restored != 0 {
		t.Fatalf("un-captured big icon restore = %d, want 0", restored)
	}
	if restored := profileWindowMarkerRestoreIcon(state, iconSmall); restored != 0 {
		t.Fatalf("un-captured small icon restore = %d, want 0", restored)
	}
	if restored := profileWindowMarkerRestoreIcon(nil, iconBig); restored != 0 {
		t.Fatalf("nil state restore = %d, want 0", restored)
	}
}

func TestCaptureProfileWindowMarkerOriginalIconsIgnoresInvalidWindow(t *testing.T) {
	state := profileWindowMarkerWindowState{}
	captureProfileWindowMarkerOriginalIcons(0, &state)
	if state.originalBigIconCaptured || state.originalSmallIconCaptured {
		t.Fatalf("invalid window must not capture icons: %#v", state)
	}
}

func TestMergeProfileWindowMarkerWindowsIncludesUserDataWindow(t *testing.T) {
	merged := mergeProfileWindowMarkerWindows(
		[]profileWindowMarkerWindow{{hwnd: 101, processID: 11, visible: false}},
		[]profileWindowMarkerWindow{{hwnd: 202, processID: 22, visible: true, titled: true}},
	)
	if len(merged) != 2 {
		t.Fatalf("merged windows = %d, want 2", len(merged))
	}
	if merged[0].hwnd != 202 {
		t.Fatalf("primary window = %d, want user-data window 202", merged[0].hwnd)
	}
}

func TestCollectProfileMarkerProcessCandidatesDeduplicatesPIDs(t *testing.T) {
	processes := []browserUserDataProcess{
		{PID: 101},
		{PID: 102},
		{PID: 103},
		{PID: 101},
		{PID: 0},
	}
	candidates := collectProfileMarkerProcessCandidates(processes)
	if len(candidates) != 3 || candidates[0] != 101 || candidates[1] != 102 || candidates[2] != 103 {
		t.Fatalf("candidate pids = %v, want [101 102 103]", candidates)
	}
}

func TestProfileWindowMarkerOverlayIconDrawsCrispBadge(t *testing.T) {
	pixels := make([]uint32, profileWindowMarkerOverlayIconWidth*profileWindowMarkerOverlayIconHeight)
	drawProfileWindowMarkerOverlayBadge(pixels, `A`)

	badgeColor := profileWindowMarkerColor(`A`)
	badgePixels := 0
	for pixelY := 0; pixelY < profileWindowMarkerOverlayIconHeight; pixelY++ {
		for pixelX := 0; pixelX < profileWindowMarkerOverlayIconWidth; pixelX++ {
			if pixels[pixelY*profileWindowMarkerOverlayIconWidth+pixelX] == badgeColor {
				badgePixels++
			}
		}
	}
	if badgePixels < 20 {
		t.Fatalf(`instance marker overlay badge is too small or missing: pixels=%d`, badgePixels)
	}

	if pixels[0] != 0 || pixels[profileWindowMarkerOverlayIconWidth-1] != 0 {
		t.Fatal(`overlay icon corners must remain transparent`)
	}

	geometry := profileWindowMarkerBadgeGeometryFor(profileWindowMarkerOverlayIconWidth, profileWindowMarkerOverlayIconHeight)
	glyphPixels := 0
	innerRadiusSquared := geometry.innerRadius * geometry.innerRadius
	for pixelY := 0; pixelY < profileWindowMarkerOverlayIconHeight; pixelY++ {
		for pixelX := 0; pixelX < profileWindowMarkerOverlayIconWidth; pixelX++ {
			deltaX := pixelX - geometry.centerX
			deltaY := pixelY - geometry.centerY
			if deltaX*deltaX+deltaY*deltaY > innerRadiusSquared {
				continue
			}
			if isProfileWindowMarkerGlyphInkPixel(pixels[pixelY*profileWindowMarkerOverlayIconWidth+pixelX]) {
				glyphPixels++
			}
		}
	}
	if glyphPixels == 0 {
		t.Fatal(`instance marker overlay glyph was not drawn`)
	}
}

func TestProfileWindowMarkerSmallBadgeUsesReadableSingleGlyph(t *testing.T) {
	size := profileWindowMarkerOverlayIconWidth
	pixels := make([]uint32, size*size)
	drawProfileWindowMarkerDecoratedBadge(pixels, size, size, `10`)

	geometry := profileWindowMarkerBadgeGeometryFor(size, size)
	innerRadiusSquared := geometry.innerRadius * geometry.innerRadius
	allowanceSquared := (geometry.shadowRadius + 1) * (geometry.shadowRadius + 1)
	glyphPixels := 0
	for pixelY := 0; pixelY < size; pixelY++ {
		for pixelX := 0; pixelX < size; pixelX++ {
			if !isProfileWindowMarkerGlyphInkPixel(pixels[pixelY*size+pixelX]) {
				continue
			}
			deltaX := pixelX - geometry.centerX
			deltaY := pixelY - geometry.centerY
			distanceSquared := deltaX*deltaX + deltaY*deltaY
			if distanceSquared > allowanceSquared {
				t.Fatalf(`small badge ink escaped its circle at size %d: (%d, %d)`, size, pixelX, pixelY)
			}
			if distanceSquared <= innerRadiusSquared {
				glyphPixels++
			}
		}
	}
	if glyphPixels == 0 {
		t.Fatalf(`small badge has no readable glyph at size %d`, size)
	}
}

func TestProfileWindowMarkerDecoratedBadgeStaysInTopRight(t *testing.T) {
	width := profileWindowMarkerOverlayIconWidth
	height := profileWindowMarkerOverlayIconHeight
	pixels := make([]uint32, width*height)
	drawProfileWindowMarkerDecoratedBadge(pixels, width, height, `A`)

	badgeColor := profileWindowMarkerColor(`A`)
	badgePixels := 0
	for pixelY := 0; pixelY < 15; pixelY++ {
		for pixelX := 18; pixelX < width; pixelX++ {
			if pixels[pixelY*width+pixelX] == badgeColor {
				badgePixels++
			}
		}
	}
	if badgePixels == 0 {
		t.Fatal(`decorated instance icon lost its top-right badge`)
	}

	for pixelY := 26; pixelY < height; pixelY++ {
		for pixelX := 18; pixelX < width; pixelX++ {
			if pixels[pixelY*width+pixelX] == badgeColor {
				t.Fatalf(`badge color leaked below the top-right corner at (%d, %d)`, pixelX, pixelY)
			}
		}
	}
}

func TestProfileWindowMarkerBadgeRendersClearPixelGlyph(t *testing.T) {
	width := profileWindowMarkerOverlayIconWidth
	height := profileWindowMarkerOverlayIconHeight
	pixels := make([]uint32, width*height)
	drawProfileWindowMarkerDecoratedBadge(pixels, width, height, `7`)

	geometry := profileWindowMarkerBadgeGeometryFor(width, height)
	glyphPixels := 0
	innerRadiusSquared := geometry.innerRadius * geometry.innerRadius
	for pixelY := 0; pixelY < height; pixelY++ {
		for pixelX := 0; pixelX < width; pixelX++ {
			deltaX := pixelX - geometry.centerX
			deltaY := pixelY - geometry.centerY
			if deltaX*deltaX+deltaY*deltaY > innerRadiusSquared {
				continue
			}
			if isProfileWindowMarkerGlyphInkPixel(pixels[pixelY*width+pixelX]) {
				glyphPixels++
			}
		}
	}
	if glyphPixels < 20 {
		t.Fatalf(`badge pixel glyph is too small or missing: glyphPixels=%d`, glyphPixels)
	}
}

func isProfileWindowMarkerGlyphInkPixel(pixel uint32) bool {
	alpha, red, green, blue := splitProfileWindowMarkerARGB(pixel)
	return alpha >= 200 && red <= 96 && green <= 96 && blue <= 96
}

func splitProfileWindowMarkerARGB(pixel uint32) (uint8, uint8, uint8, uint8) {
	return uint8(pixel >> 24), uint8(pixel >> 16), uint8(pixel >> 8), uint8(pixel)
}
