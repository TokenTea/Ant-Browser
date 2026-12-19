//go:build windows
// +build windows

package main

import "testing"

func TestIsWindowsMicaBuild(t *testing.T) {
	tests := []struct {
		name  string
		major uint32
		minor uint32
		build uint32
		want  bool
	}{
		{name: "win10_22h2", major: 10, minor: 0, build: 19045, want: false},
		{name: "win11_21h2", major: 10, minor: 0, build: 22000, want: false},
		{name: "win11_pre_22h2", major: 10, minor: 0, build: 22620, want: false},
		{name: "win11_22h2", major: 10, minor: 0, build: 22621, want: true},
		{name: "win11_24h2", major: 10, minor: 0, build: 26100, want: true},
		{name: "future_minor", major: 10, minor: 1, build: 0, want: true},
		{name: "future_major", major: 11, minor: 0, build: 0, want: true},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := isWindowsMicaBuild(tc.major, tc.minor, tc.build); got != tc.want {
				t.Fatalf("isWindowsMicaBuild(%d, %d, %d) = %v, want %v", tc.major, tc.minor, tc.build, got, tc.want)
			}
		})
	}
}
