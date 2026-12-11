package oidc

import "testing"

func TestFirstValidAvatar(t *testing.T) {
	for _, test := range []struct {
		name   string
		values []string
		want   string
	}{
		{name: "https picture", values: []string{"https://avatars.example/a.png"}, want: "https://avatars.example/a.png"},
		{name: "loopback http", values: []string{"http://127.0.0.1:8080/a.png"}, want: "http://127.0.0.1:8080/a.png"},
		{name: "localhost http", values: []string{"http://localhost/a.png"}, want: "http://localhost/a.png"},
		{name: "avatar alias after rejected picture", values: []string{"http://remote.example/a.png", "https://avatars.example/b.png"}, want: "https://avatars.example/b.png"},
		{name: "reject remote http", values: []string{"http://remote.example/a.png"}},
		{name: "reject credentials", values: []string{"https://user:pass@avatars.example/a.png"}},
		{name: "reject data URL", values: []string{"data:image/png;base64,AA"}},
	} {
		t.Run(test.name, func(t *testing.T) {
			if got := firstValidAvatar(test.values...); got != test.want {
				t.Errorf("firstValidAvatar(%q) = %q, want %q", test.values, got, test.want)
			}
		})
	}
}
