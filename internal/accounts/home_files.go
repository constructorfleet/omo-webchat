package accounts

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/privhelper"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

// Home files: a signed-in user browses their own home. Every operation runs
// through the supervisor's dropped-uid worker as that user, so the server
// never reads a home itself, and the worker opens paths with openat2
// RESOLVE_BENEATH|NO_SYMLINKS, so neither ".." nor a symlink leaves the home.

var (
	ErrHomePathOutside  = errors.New("accounts: path is outside the home")
	ErrHomeRefused      = errors.New("accounts: symlinks in a home are not followed")
	ErrHomeWrongKind    = errors.New("accounts: entry is not of the requested kind")
	ErrHomeFileTooLarge = errors.New("accounts: file is too large")
	ErrHomeRoot         = errors.New("accounts: the home itself cannot be removed")
)

const (
	homeUsageReported = 20
	// The walk over-fetches so hiding sensitive files still fills the list.
	homeUsageFetched = 4 * homeUsageReported
	homeUsageTimeout = 2 * time.Minute
)

// sensitiveHomePaths are credential files and directories, relative to the
// home, hidden from listings and the largest-files view unless revealed.
var sensitiveHomePaths = []string{
	".ssh",
	".gnupg",
	".netrc",
	".git-credentials",
	".aws",
	".docker/config.json",
	".kube/config",
	".config/gcloud",
	".config/gh",
	".config/glab-cli",
	".config/omo-webchat/tool-auth",
	".omo/agent/auth.json",
}

// HomeRequest names one path in the caller's own home. Path is absolute
// beneath the home or relative to it; empty means the home itself.
type HomeRequest struct {
	UserID string
	Path   string
	Reveal bool
}

type HomeEntry struct {
	Name    string    `json:"name"`
	IsDir   bool      `json:"isDir"`
	Size    int64     `json:"size"`
	ModTime time.Time `json:"modTime"`
}

// HomeListing uses absolute paths; Parent is nil at the home itself.
type HomeListing struct {
	Home    string      `json:"home"`
	Path    string      `json:"path"`
	Parent  *string     `json:"parent"`
	Entries []HomeEntry `json:"entries"`
}

type HomeFile struct {
	Name    string
	ModTime time.Time
	Content []byte
}

type HomeLargeFile struct {
	Path string `json:"path"`
	Size int64  `json:"size"`
}

type HomeUsage struct {
	Home       string          `json:"home"`
	TotalBytes int64           `json:"totalBytes"`
	Files      int64           `json:"files"`
	Largest    []HomeLargeFile `json:"largest"`
	Truncated  bool            `json:"truncated"`
}

// homeTarget is a request resolved against the account: rel is the clean
// path relative to the home, "." for the home itself.
type homeTarget struct {
	account identity.Account
	rel     string
}

func (t homeTarget) abs() string { return filepath.Join(t.account.Home, t.rel) }

func (m *Manager) ListHome(ctx context.Context, req HomeRequest) (HomeListing, error) {
	target, entry, err := m.lookupHome(ctx, req)
	if err != nil {
		return HomeListing{}, err
	}
	if entry.Type != "dir" {
		return HomeListing{}, ErrHomeWrongKind
	}
	listing, err := m.supervisor.ListDirAs(ctx, privproto.ListDirAsArgs{Username: target.account.Username, Path: target.abs()})
	if err != nil {
		return HomeListing{}, homeSupervisorError(err)
	}
	entries := make([]HomeEntry, 0, len(listing.Entries))
	for _, item := range listing.Entries {
		if !req.Reveal && sensitiveHomePath(filepath.Join(target.rel, item.Name)) {
			continue
		}
		entries = append(entries, HomeEntry{Name: item.Name, IsDir: item.Type == "dir", Size: item.Size, ModTime: item.ModTime})
	}
	result := HomeListing{Home: target.account.Home, Path: target.abs(), Entries: entries}
	if target.rel != "." {
		parent := filepath.Dir(target.abs())
		result.Parent = &parent
	}
	return result, nil
}

// ReadHomeFile returns a regular file of at most maxBytes, which must not
// exceed privproto.MaxReadBytes.
func (m *Manager) ReadHomeFile(ctx context.Context, req HomeRequest, maxBytes int64) (HomeFile, error) {
	target, entry, err := m.lookupHome(ctx, req)
	if err != nil {
		return HomeFile{}, err
	}
	if entry.Type != "file" {
		return HomeFile{}, ErrHomeWrongKind
	}
	if entry.Size > maxBytes {
		return HomeFile{}, ErrHomeFileTooLarge
	}
	result, err := m.supervisor.ReadFileAs(ctx, privproto.ReadFileAsArgs{
		Username: target.account.Username, Path: target.abs(), MaxBytes: maxBytes,
	})
	if err != nil {
		return HomeFile{}, homeSupervisorError(err)
	}
	content, err := base64.StdEncoding.DecodeString(result.ContentBase64)
	if err != nil {
		return HomeFile{}, fmt.Errorf("decode home file: %w", err)
	}
	return HomeFile{Name: filepath.Base(target.rel), ModTime: entry.ModTime, Content: content}, nil
}

// RemoveHomeEntry removes a file, a symlink itself, or a whole directory.
func (m *Manager) RemoveHomeEntry(ctx context.Context, req HomeRequest) error {
	target, _, err := m.lookupHome(ctx, req)
	if err != nil && !errors.Is(err, ErrHomeRefused) {
		return err
	}
	if target.rel == "." {
		return ErrHomeRoot
	}
	if err := m.supervisor.RemoveAs(ctx, privproto.RemoveAsArgs{
		Username: target.account.Username, Path: target.abs(), Recursive: true,
	}); err != nil {
		return homeSupervisorError(err)
	}
	return nil
}

// HomeUsage totals the whole home; the largest-files list hides sensitive
// files unless reveal is set, but the total always counts them.
func (m *Manager) HomeUsage(ctx context.Context, userID string, reveal bool) (HomeUsage, error) {
	account, err := m.homeAccount(userID)
	if err != nil {
		return HomeUsage{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, homeUsageTimeout)
	defer cancel()
	result, err := m.supervisor.HomeUsageAs(ctx, privproto.HomeUsageAsArgs{
		Username: account.Username, Path: account.Home, Limit: homeUsageFetched,
	})
	if err != nil {
		return HomeUsage{}, homeSupervisorError(err)
	}
	largest := make([]HomeLargeFile, 0, homeUsageReported)
	for _, file := range result.Largest {
		if len(largest) == homeUsageReported {
			break
		}
		if !reveal && sensitiveHomePath(file.Path) {
			continue
		}
		largest = append(largest, HomeLargeFile{Path: filepath.Join(account.Home, file.Path), Size: file.Size})
	}
	return HomeUsage{
		Home: account.Home, TotalBytes: result.TotalBytes, Files: result.Files,
		Largest: largest, Truncated: result.Truncated,
	}, nil
}

func (m *Manager) homeAccount(userID string) (identity.Account, error) {
	if userID == "local" {
		return identity.Account{}, ErrLocalUser
	}
	account, ok := m.identities.Account(userID)
	if !ok || !account.Provisioned || account.Deleted {
		return identity.Account{}, fmt.Errorf("%w: user %q has no provisioned account", ErrProvisioning, userID)
	}
	return account, nil
}

// lookupHome resolves req and stats its entry through the parent listing.
// The worker reports a missing directory only as a failure, so a parent
// that cannot be listed counts as missing.
func (m *Manager) lookupHome(ctx context.Context, req HomeRequest) (homeTarget, privproto.DirEntry, error) {
	account, err := m.homeAccount(req.UserID)
	if err != nil {
		return homeTarget{}, privproto.DirEntry{}, err
	}
	rel, err := homeRelative(account.Home, req.Path)
	if err != nil {
		return homeTarget{}, privproto.DirEntry{}, err
	}
	target := homeTarget{account: account, rel: rel}
	if rel == "." {
		return target, privproto.DirEntry{Name: ".", Type: "dir"}, nil
	}
	listing, err := m.supervisor.ListDirAs(ctx, privproto.ListDirAsArgs{Username: account.Username, Path: filepath.Dir(target.abs())})
	if errors.Is(err, privhelper.ErrFailed) {
		return homeTarget{}, privproto.DirEntry{}, fmt.Errorf("%w: %w", fs.ErrNotExist, err)
	}
	if err != nil {
		return homeTarget{}, privproto.DirEntry{}, homeSupervisorError(err)
	}
	index := slices.IndexFunc(listing.Entries, func(entry privproto.DirEntry) bool { return entry.Name == filepath.Base(rel) })
	if index < 0 {
		return homeTarget{}, privproto.DirEntry{}, fs.ErrNotExist
	}
	entry := listing.Entries[index]
	if entry.Type == "symlink" {
		return target, entry, ErrHomeRefused
	}
	return target, entry, nil
}

// homeRelative is the lexical half of the confinement; the worker's openat2
// is the half that holds against symlinks and concurrent renames.
func homeRelative(home, path string) (string, error) {
	candidate := path
	if !filepath.IsAbs(candidate) {
		candidate = filepath.Join(home, candidate)
	}
	rel, err := filepath.Rel(home, filepath.Clean(candidate))
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", ErrHomePathOutside
	}
	return rel, nil
}

func sensitiveHomePath(rel string) bool {
	rel = filepath.ToSlash(rel)
	return slices.ContainsFunc(sensitiveHomePaths, func(sensitive string) bool {
		return rel == sensitive || strings.HasPrefix(rel, sensitive+"/")
	})
}

// homeSupervisorError maps a worker refusal (a symlink, or a path that left
// the home) to ErrHomeRefused; any other failure stays a server error.
func homeSupervisorError(err error) error {
	if errors.Is(err, privhelper.ErrRejected) {
		return fmt.Errorf("%w: %w", ErrHomeRefused, err)
	}
	return fmt.Errorf("home file operation: %w", err)
}
