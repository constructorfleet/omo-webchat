package api

import (
	"context"
	"io/fs"
	"net/http"
	"sync"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
)

// recordingHomeFiles records who each call ran for and answers with err.
type recordingHomeFiles struct {
	mu    sync.Mutex
	users []string
	err   error
}

func (h *recordingHomeFiles) record(userID string) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.users = append(h.users, userID)
	return h.err
}

func (h *recordingHomeFiles) ListHome(_ context.Context, req accounts.HomeRequest) (accounts.HomeListing, error) {
	return accounts.HomeListing{Home: "/home/omo/" + req.UserID, Path: "/home/omo/" + req.UserID, Entries: []accounts.HomeEntry{}}, h.record(req.UserID)
}

func (h *recordingHomeFiles) ReadHomeFile(_ context.Context, req accounts.HomeRequest, _ int64) (accounts.HomeFile, error) {
	return accounts.HomeFile{Name: "note.txt", Content: []byte("note")}, h.record(req.UserID)
}

func (h *recordingHomeFiles) RemoveHomeEntry(_ context.Context, req accounts.HomeRequest) error {
	return h.record(req.UserID)
}

func (h *recordingHomeFiles) HomeUsage(_ context.Context, userID string, _ bool) (accounts.HomeUsage, error) {
	return accounts.HomeUsage{Largest: []accounts.HomeLargeFile{}}, h.record(userID)
}

func newHomeFilesFixture(t *testing.T, multiUser bool) (authzFixture, *recordingHomeFiles) {
	t.Helper()
	fixture := newAuthzFixture(t)
	homes := &recordingHomeFiles{}
	fixture.server.homeFiles = homes
	fixture.server.cfg.MultiUser = multiUser
	return fixture, homes
}

var homeFileEndpoints = []struct{ method, path string }{
	{http.MethodGet, "/api/me/home/fs/list?path=/home/omo/omo-u-other"},
	{http.MethodGet, "/api/me/home/fs/read?path=note.txt"},
	{http.MethodGet, "/api/me/home/fs/raw?path=note.txt"},
	{http.MethodGet, "/api/me/home/fs/download?path=note.txt"},
	{http.MethodGet, "/api/me/home/fs/usage?reveal=1"},
	{http.MethodDelete, "/api/me/home/fs/entry?path=note.txt"},
}

func TestHomeFiles_UnavailableOutsideMultiUser(t *testing.T) {
	fixture, homes := newHomeFilesFixture(t, false)
	for _, endpoint := range homeFileEndpoints {
		if response := projectFSRequest(t, fixture, "admin", endpoint.method, endpoint.path, ""); response.Code != http.StatusNotFound {
			t.Errorf("%s %s = %d, want 404", endpoint.method, endpoint.path, response.Code)
		}
	}
	if len(homes.users) != 0 {
		t.Fatalf("controller ran outside multi-user mode for %v", homes.users)
	}
}

// Every route resolves the home from the session; neither admin rights nor a
// userId parameter can point it at another user.
func TestHomeFiles_RunOnlyForTheSessionUser(t *testing.T) {
	fixture, homes := newHomeFilesFixture(t, true)
	for _, userID := range matrixUsers {
		for _, endpoint := range homeFileEndpoints {
			homes.users = nil
			response := projectFSRequest(t, fixture, userID, endpoint.method, endpoint.path+"&userId=owner", "")
			if response.Code >= http.StatusBadRequest {
				t.Fatalf("%s %s as %s = %d %s", endpoint.method, endpoint.path, userID, response.Code, response.Body.String())
			}
			if len(homes.users) != 1 || homes.users[0] != userID {
				t.Fatalf("%s %s as %s ran for %v", endpoint.method, endpoint.path, userID, homes.users)
			}
		}
	}
}

func TestHomeFiles_MapsConfinementErrors(t *testing.T) {
	fixture, homes := newHomeFilesFixture(t, true)
	const read = "/api/me/home/fs/read?path=x"
	for _, test := range []struct {
		err      error
		method   string
		endpoint string
		status   int
	}{
		{err: accounts.ErrHomePathOutside, method: http.MethodGet, endpoint: read, status: http.StatusForbidden},
		{err: accounts.ErrHomeRefused, method: http.MethodGet, endpoint: read, status: http.StatusForbidden},
		{err: fs.ErrNotExist, method: http.MethodGet, endpoint: read, status: http.StatusNotFound},
		{err: accounts.ErrLocalUser, method: http.MethodGet, endpoint: read, status: http.StatusNotFound},
		{err: accounts.ErrHomeFileTooLarge, method: http.MethodGet, endpoint: read, status: http.StatusRequestEntityTooLarge},
		{err: accounts.ErrHomeRoot, method: http.MethodDelete, endpoint: "/api/me/home/fs/entry?path=.", status: http.StatusBadRequest},
	} {
		homes.err = test.err
		if response := projectFSRequest(t, fixture, "owner", test.method, test.endpoint, ""); response.Code != test.status {
			t.Errorf("%v: status %d, want %d", test.err, response.Code, test.status)
		}
	}
}
