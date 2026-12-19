//go:build !windows
// +build !windows

package main

func supportsWindowsMica() bool {
	return false
}
