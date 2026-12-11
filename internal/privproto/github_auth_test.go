package privproto

import (
	"errors"
	"testing"
)

func TestGitHubAuthAcceptsClosedOperations(t *testing.T) {
	for _, args := range []GitHubAuthArgs{
		{Username: "omo-u-abcdefghij", Action: GitHubAuthLogin},
		{Username: "omo-u-abcdefghij", Action: GitHubAuthPoll, SessionID: "0123456789abcdef0123456789abcdef"},
		{Username: "omo-u-abcdefghij", Action: GitHubAuthCancel, SessionID: "0123456789abcdef0123456789abcdef"},
		{Username: "omo-u-abcdefghij", Action: GitHubAuthStatus},
		{Username: "omo-u-abcdefghij", Action: GitHubAuthLogout},
	} {
		if err := args.Validate(); err != nil {
			t.Errorf("Validate(%+v) = %v", args, err)
		}
	}
}

func TestGitHubAuthRejectsGenericExecutionAndCrossActionFields(t *testing.T) {
	for _, raw := range []string{
		`{"username":"omo-u-abcdefghij","action":"login","argv":["auth","login"]}`,
		`{"username":"omo-u-abcdefghij","action":"poll","sessionId":"0123456789abcdef0123456789abcdef","token":"secret"}`,
		`{"username":"omo-u-abcdefghij","action":"cancel","sessionId":"bad"}`,
		`{"username":"omo-u-abcdefghij","action":"exec"}`,
	} {
		if _, err := DecodeArgs[GitHubAuthArgs]([]byte(raw)); !errors.Is(err, ErrRejected) {
			t.Errorf("DecodeArgs(%s) = %v, want rejected", raw, err)
		}
	}
}

func TestGitHubAuthIsAllowlisted(t *testing.T) {
	request, err := ParseRequest([]byte(
		`{"id":"github","op":"github-auth-as","args":{"username":"omo-u-abcdefghij","action":"status"}}`,
	))
	if err != nil {
		t.Fatal(err)
	}
	if request.Op != OpGitHubAuthAs || !request.Op.Known() {
		t.Fatalf("parsed op = %q known=%v", request.Op, request.Op.Known())
	}
}
