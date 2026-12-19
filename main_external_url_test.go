package main

import "testing"

func TestParseExternalURLFromArgs(t *testing.T) {
	tests := []struct {
		name string
		args []string
		want string
	}{
		{
			name: "open-url separate arg",
			args: []string{"--open-url", "https://github.com/login/device?user_code=ABCD-1234"},
			want: "https://github.com/login/device?user_code=ABCD-1234",
		},
		{
			name: "open-url equals arg",
			args: []string{"--OPEN-URL=HTTP://127.0.0.1:8080/callback?code=xyz"},
			want: "http://127.0.0.1:8080/callback?code=xyz",
		},
		{
			name: "bare https url arg",
			args: []string{"https://accounts.google.com/o/oauth2/auth?client_id=123"},
			want: "https://accounts.google.com/o/oauth2/auth?client_id=123",
		},
		{
			name: "rejects non-http schemes",
			args: []string{"--open-url", "file:///C:/Windows/win.ini"},
			want: "",
		},
		{
			name: "rejects newline injection",
			args: []string{"--open-url", "https://example.com/\r\nfoo"},
			want: "",
		},
		{
			name: "rejects missing host",
			args: []string{"--open-url", "https:///path"},
			want: "",
		},
		{
			name: "ignores non-url flags",
			args: []string{"--minimized", "--foo=bar"},
			want: "",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := parseExternalURLFromArgs(tc.args)
			if got != tc.want {
				t.Fatalf("parseExternalURLFromArgs(%v) = %q, want %q", tc.args, got, tc.want)
			}
		})
	}
}
