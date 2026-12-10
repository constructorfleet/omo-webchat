package privproto

import (
	"testing"
)

func TestGiteaAuthArgsValidateActionSpecificFields(t *testing.T) {
	valid := []GiteaAuthArgs{
		{
			Username: "omo-u-abcdefghij", Action: GiteaAuthLoginSSH,
			Host: "https://gitea.example.com/base", SSHKey: "/home/omo-u-abcdefghij/.ssh/id_ed25519",
		},
		{Username: "omo-u-abcdefghij", Action: GiteaAuthStatus},
		{
			Username: "omo-u-abcdefghij", Action: GiteaAuthLogout,
			Host: "https://gitea.example.com", User: "alice",
		},
	}
	for _, args := range valid {
		if err := args.Validate(); err != nil {
			t.Errorf("%s rejected: %v", args.Action, err)
		}
	}

	invalid := []GiteaAuthArgs{
		{Username: "omo-u-abcdefghij", Action: GiteaAuthLoginSSH, Host: "javascript:alert(1)", SSHKey: "/h/key"},
		{Username: "omo-u-abcdefghij", Action: GiteaAuthLoginSSH, Host: "https://user@gitea.example.com", SSHKey: "/h/key"},
		{Username: "omo-u-abcdefghij", Action: GiteaAuthStatus, Host: "https://gitea.example.com"},
		{Username: "omo-u-abcdefghij", Action: GiteaAuthLogout, Host: "https://gitea.example.com", User: ""},
		{Username: "omo-u-abcdefghij", Action: GiteaAuthLogout, Host: "https://gitea.example.com", User: "--sudo=bob"},
		{Username: "omo-u-abcdefghij", Action: "exec"},
	}
	for _, args := range invalid {
		if err := args.Validate(); err == nil {
			t.Errorf("invalid args unexpectedly accepted: %+v", args)
		}
	}
}
