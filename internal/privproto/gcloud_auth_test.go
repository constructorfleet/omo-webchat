package privproto

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestGCloudAuthAcceptsOnlyClosedActions(t *testing.T) {
	for _, args := range []GCloudAuthArgs{
		{Username: "omo-u-abcdefghij", Action: GCloudAuthLogin, Method: GCloudLoginOAuth},
		{Username: "omo-u-abcdefghij", Action: GCloudAuthLogin, Method: GCloudLoginWorkforce},
		{
			Username: "omo-u-abcdefghij", Action: GCloudAuthResume,
			SessionID: strings.Repeat("a", 32), Code: "4/abc_-",
		},
		{Username: "omo-u-abcdefghij", Action: GCloudAuthCancel, SessionID: strings.Repeat("a", 32)},
		{Username: "omo-u-abcdefghij", Action: GCloudAuthRevoke, Account: "alice@example.com"},
	} {
		raw, err := json.Marshal(args)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := DecodeArgs[GCloudAuthArgs](raw); err != nil {
			t.Errorf("DecodeArgs(%+v) = %v", args, err)
		}
	}
}

func TestGCloudAuthRejectsCrossActionAndInjectionFields(t *testing.T) {
	for _, raw := range []string{
		`{"username":"omo-u-abcdefghij","action":"login","method":"oauth","argv":[]}`,
		`{"username":"omo-u-abcdefghij","action":"login","method":"oauth","code":""}`,
		`{"username":"omo-u-abcdefghij","action":"resume","sessionId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","code":"a b"}`,
		`{"username":"omo-u-abcdefghij","action":"resume","sessionId":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","code":"abc"}`,
		`{"username":"omo-u-abcdefghij","action":"cancel","sessionId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}`,
		`{"username":"omo-u-abcdefghij","action":"revoke","account":"--all"}`,
		`{"username":"omo-u-abcdefghij","action":"exec"}`,
	} {
		if _, err := DecodeArgs[GCloudAuthArgs]([]byte(raw)); !errors.Is(err, ErrRejected) {
			t.Errorf("DecodeArgs(%s) = %v, want rejected", raw, err)
		}
	}
}

func TestGCloudAuthIsAllowlistedWithoutGenericExecFields(t *testing.T) {
	frame := []byte(`{"id":"gcloud","op":"gcloud-auth-as","args":{"username":"omo-u-abcdefghij","action":"login","method":"workforce"}}`)
	request, err := ParseRequest(frame)
	if err != nil {
		t.Fatal(err)
	}
	if request.Op != OpGCloudAuthAs || !request.Op.Known() {
		t.Fatalf("parsed op = %q known=%v", request.Op, request.Op.Known())
	}
}
