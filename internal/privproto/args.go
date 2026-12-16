package privproto

import (
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
)

// UpdateInstallationArgs is deliberately empty: only the configured installation may be updated.
type UpdateInstallationArgs struct{}

func (UpdateInstallationArgs) Validate() error { return nil }

// PingArgs is the empty argument object of OpPing and OpSubscribe.
type PingArgs struct{}

func (PingArgs) Validate() error { return nil }

// EnsureGroupArgs creates a managed group or confirms it exists with GID.
type EnsureGroupArgs struct {
	Name string `json:"name"`
	GID  int    `json:"gid"`
}

func (a EnsureGroupArgs) Validate() error {
	return errors.Join(validateGroupName(a.Name), validateID("gid", a.GID))
}

type DeleteGroupArgs struct {
	Name string `json:"name"`
}

func (a DeleteGroupArgs) Validate() error { return validateGroupName(a.Name) }

// EnsureUserArgs creates a managed account or confirms it exists.
type EnsureUserArgs struct {
	Username string `json:"username"`
	UID      int    `json:"uid"`
	GID      int    `json:"gid"`
	Home     string `json:"home"`
}

func (a EnsureUserArgs) Validate() error {
	return errors.Join(validateUsername(a.Username), validateID("uid", a.UID), validateID("gid", a.GID), validatePath("home", a.Home))
}

// UserArgs names one managed account (lock-user, unlock-user,
// kill-user-processes).
type UserArgs struct {
	Username string `json:"username"`
}

func (a UserArgs) Validate() error { return validateUsername(a.Username) }

// DeleteUserArgs removes a managed account and optionally its home.
type DeleteUserArgs struct {
	Username   string `json:"username"`
	RemoveHome bool   `json:"removeHome"`
}

func (a DeleteUserArgs) Validate() error { return validateUsername(a.Username) }

// ProviderID names a supported Omo provider whose key is supplied by
// user-level credentials.
type ProviderID string

const (
	ProviderAnthropic  ProviderID = "anthropic"
	ProviderOpenAI     ProviderID = "openai"
	ProviderGoogle     ProviderID = "google"
	ProviderOpenRouter ProviderID = "openrouter"
)

// KeyEnvironmentName returns the canonical Omo API-key variable for provider.
// Unsupported providers do not have a name and cannot choose one.
func (provider ProviderID) KeyEnvironmentName() (string, bool) {
	switch provider {
	case ProviderAnthropic:
		return "ANTHROPIC_API_KEY", true
	case ProviderOpenAI:
		return "OPENAI_API_KEY", true
	case ProviderGoogle:
		return "GEMINI_API_KEY", true
	case ProviderOpenRouter:
		return "OPENROUTER_API_KEY", true
	default:
		return "", false
	}
}

// ProviderKeyPlaceholder is a per-user, non-secret value Omo can use to route
// provider authentication to the webchat credential broker.
type ProviderKeyPlaceholder struct {
	Provider ProviderID `json:"provider"`
	Value    string     `json:"value"`
}

// SetGroupMembersArgs replaces a managed group's supplementary members.
type SetGroupMembersArgs struct {
	Group     string   `json:"group"`
	Usernames []string `json:"usernames"`
}

func (a SetGroupMembersArgs) Validate() error {
	errs := []error{validateGroupName(a.Group)}
	for i, name := range a.Usernames {
		errs = append(errs, validateUsername(name))
		if slices.Contains(a.Usernames[:i], name) {
			errs = append(errs, fmt.Errorf("duplicate member %q", name))
		}
	}
	return errors.Join(errs...)
}

// ApplyACLArgs sets the POSIX ACL of Path (and, when Recursive, of every
// non-symlink entry beneath it). Default also sets the same entries as the
// default ACL of directories.
type ApplyACLArgs struct {
	Path      string     `json:"path"`
	Entries   []ACLEntry `json:"entries"`
	Default   bool       `json:"default"`
	Recursive bool       `json:"recursive"`
}

func (a ApplyACLArgs) Validate() error {
	return errors.Join(validatePath("path", a.Path), validateACLEntries(a.Entries))
}

// ProbeACLArgs names a directory whose filesystem is probed for ACL support.
type ProbeACLArgs struct {
	Path string `json:"path"`
}

func (a ProbeACLArgs) Validate() error { return validatePath("path", a.Path) }

// SpawnEngineArgs starts an omo engine as Username.
type SpawnEngineArgs struct {
	Username                string                   `json:"username"`
	AgentDir                string                   `json:"agentDir"`
	Env                     map[string]string        `json:"env"`
	ProviderKeyPlaceholders []ProviderKeyPlaceholder `json:"providerKeyPlaceholders,omitempty"`
}

func (a SpawnEngineArgs) Validate() error {
	errs := []error{validateUsername(a.Username), validatePath("agentDir", a.AgentDir)}
	for key, value := range a.Env {
		errs = append(errs, ValidateEngineEnvKey(key), validateEnvValue(key, value))
	}
	for i, placeholder := range a.ProviderKeyPlaceholders {
		errs = append(errs, placeholder.Validate())
		for _, earlier := range a.ProviderKeyPlaceholders[:i] {
			if earlier.Provider == placeholder.Provider {
				errs = append(errs, fmt.Errorf("duplicate provider key placeholder %q", placeholder.Provider))
				break
			}
		}
	}
	return errors.Join(errs...)
}

// EngineArgs names a running engine (connect-engine, restart-engine).
type EngineArgs struct {
	EngineID                string                   `json:"engineId"`
	ProviderKeyPlaceholders []ProviderKeyPlaceholder `json:"providerKeyPlaceholders,omitempty"`
}

func (a EngineArgs) Validate() error {
	errs := []error{validateEngineID(a.EngineID)}
	for i, placeholder := range a.ProviderKeyPlaceholders {
		errs = append(errs, placeholder.Validate())
		for _, earlier := range a.ProviderKeyPlaceholders[:i] {
			if earlier.Provider == placeholder.Provider {
				errs = append(errs, fmt.Errorf("duplicate provider key placeholder %q", placeholder.Provider))
				break
			}
		}
	}
	return errors.Join(errs...)
}

// StopEngineArgs stops an engine; Graceful sends TERM before the deadline KILL.
type StopEngineArgs struct {
	EngineID string `json:"engineId"`
	Graceful bool   `json:"graceful"`
}

func (a StopEngineArgs) Validate() error { return validateEngineID(a.EngineID) }

// CopyFileAsArgs copies a root-readable regular file into Username's home.
// Zero Mode means 0o640; execute bits require a ~/.local/bin/<name> Dst.
type CopyFileAsArgs struct {
	Username string `json:"username"`
	Src      string `json:"src"`
	Dst      string `json:"dst"`
	Mode     uint32 `json:"mode,omitempty"`
}

func (a CopyFileAsArgs) Validate() error {
	var execErr error
	if a.Mode&0o111 != 0 && !InUserBinDir(a.Dst) {
		execErr = errors.New("execute bits require a .local/bin destination")
	}
	return errors.Join(validateUsername(a.Username), validatePath("src", a.Src), validatePath("dst", a.Dst),
		validateMode(a.Mode), execErr)
}

// WriteFileAsArgs atomically replaces Path inside Username's home.
type WriteFileAsArgs struct {
	Username      string `json:"username"`
	Path          string `json:"path"`
	ContentBase64 string `json:"contentBase64"`
	Mode          uint32 `json:"mode"`
}

func (a WriteFileAsArgs) Validate() error {
	return errors.Join(validateUsername(a.Username), validatePath("path", a.Path), validateMode(a.Mode), validateBase64(a.ContentBase64))
}

// ReadFileAsArgs reads a regular file inside Username's home.
type ReadFileAsArgs struct {
	Username string `json:"username"`
	Path     string `json:"path"`
	MaxBytes int64  `json:"maxBytes"`
}

// DefaultReadMaxBytes applies when MaxBytes is zero.
const DefaultReadMaxBytes = 1 << 20

// MaxReadBytes caps MaxBytes so a result stays below MaxFrameBytes.
const MaxReadBytes = 16 << 20

func (a ReadFileAsArgs) Validate() error {
	var sizeErr error
	if a.MaxBytes < 0 || a.MaxBytes > MaxReadBytes {
		sizeErr = fmt.Errorf("maxBytes must be within [0, %d]", MaxReadBytes)
	}
	return errors.Join(validateUsername(a.Username), validatePath("path", a.Path), sizeErr)
}

// ListDirAsArgs lists one directory inside Username's home.
type ListDirAsArgs struct {
	Username string `json:"username"`
	Path     string `json:"path"`
}

func (a ListDirAsArgs) Validate() error {
	return errors.Join(validateUsername(a.Username), validatePath("path", a.Path))
}

// MkdirAsArgs creates one directory inside Username's home.
type MkdirAsArgs struct {
	Username string `json:"username"`
	Path     string `json:"path"`
	Mode     uint32 `json:"mode"`
}

func (a MkdirAsArgs) Validate() error {
	return errors.Join(validateUsername(a.Username), validatePath("path", a.Path), validateMode(a.Mode))
}

// RemoveAsArgs removes an entry inside Username's home without following
// symlinks.
type RemoveAsArgs struct {
	Username  string `json:"username"`
	Path      string `json:"path"`
	Recursive bool   `json:"recursive"`
}

func (a RemoveAsArgs) Validate() error {
	return errors.Join(validateUsername(a.Username), validatePath("path", a.Path))
}

// HomeUsageAsArgs walks Path inside Username's home without following
// symlinks and reports its size and its Limit largest regular files.
type HomeUsageAsArgs struct {
	Username string `json:"username"`
	Path     string `json:"path"`
	Limit    int    `json:"limit"`
}

// MaxHomeUsageLimit caps how many largest files one walk reports.
const MaxHomeUsageLimit = 200

func (a HomeUsageAsArgs) Validate() error {
	var limitErr error
	if a.Limit < 1 || a.Limit > MaxHomeUsageLimit {
		limitErr = fmt.Errorf("limit must be within [1, %d]", MaxHomeUsageLimit)
	}
	return errors.Join(validateUsername(a.Username), validatePath("path", a.Path), limitErr)
}

// ExtractZipAsArgs extracts a validated zip into Dst inside Username's home.
// Exactly one of ZipBase64 and SrcPath (beneath <stateDir>/uploads) is set.
type ExtractZipAsArgs struct {
	Username  string `json:"username"`
	ZipBase64 string `json:"zipBase64,omitempty"`
	SrcPath   string `json:"srcPath,omitempty"`
	Dst       string `json:"dst"`
}

func (a ExtractZipAsArgs) Validate() error {
	errs := []error{validateUsername(a.Username), validatePath("dst", a.Dst)}
	switch {
	case (a.ZipBase64 == "") == (a.SrcPath == ""):
		errs = append(errs, errors.New("exactly one of zipBase64 and srcPath is required"))
	case a.SrcPath != "":
		errs = append(errs, validatePath("srcPath", a.SrcPath))
	default:
		errs = append(errs, validateBase64(a.ZipBase64))
	}
	return errors.Join(errs...)
}

// CloneAsArgs shallow-clones an https or ssh repository into Username's home;
// an ssh clone authenticates with that user's own keys.
type CloneAsArgs struct {
	Username string `json:"username"`
	URL      string `json:"url"`
	Dst      string `json:"dst"`
}

func (a CloneAsArgs) Validate() error {
	return errors.Join(validateUsername(a.Username), ValidateCloneURL(a.URL), validatePath("dst", a.Dst))
}

// CloneProjectAsArgs clones full history as Username into Dst, an existing
// empty folder beneath the supervisor's rootDir.
type CloneProjectAsArgs struct {
	Username string `json:"username"`
	URL      string `json:"url"`
	Dst      string `json:"dst"`
}

func (a CloneProjectAsArgs) Validate() error {
	return errors.Join(validateUsername(a.Username), ValidateCloneURL(a.URL), validatePath("dst", a.Dst))
}

type RunProjectHooksAsArgs struct {
	Username string   `json:"username"`
	Path     string   `json:"path"`
	Hooks    []string `json:"hooks"`
}

type ProjectHooksResult = projecthooks.Result

func (a RunProjectHooksAsArgs) Validate() error {
	if !projecthooks.ValidSelection(a.Hooks) {
		return errors.New("invalid project hook selection")
	}
	return errors.Join(validateUsername(a.Username), validatePath("path", a.Path))
}

type GiteaAuthAction string

const (
	GiteaAuthLoginSSH GiteaAuthAction = "login-ssh"
	GiteaAuthStatus   GiteaAuthAction = "status"
	GiteaAuthLogout   GiteaAuthAction = "logout"
)

// GiteaAuthArgs runs one fixed gt authentication operation as Username.
type GiteaAuthArgs struct {
	Username string          `json:"username"`
	Action   GiteaAuthAction `json:"action"`
	Host     string          `json:"host,omitempty"`
	User     string          `json:"user,omitempty"`
	SSHKey   string          `json:"sshKey,omitempty"`
}

func (a GiteaAuthArgs) Validate() error {
	errs := []error{validateUsername(a.Username)}
	switch a.Action {
	case GiteaAuthLoginSSH:
		errs = append(errs, ValidateGiteaHost(a.Host), validatePath("sshKey", a.SSHKey))
		if a.User != "" {
			errs = append(errs, errors.New("login-ssh does not accept user"))
		}
	case GiteaAuthStatus:
		if a.Host != "" || a.User != "" || a.SSHKey != "" {
			errs = append(errs, errors.New("status accepts only username and action"))
		}
	case GiteaAuthLogout:
		errs = append(errs, ValidateGiteaHost(a.Host), ValidateGiteaUser(a.User))
		if a.SSHKey != "" {
			errs = append(errs, errors.New("logout does not accept sshKey"))
		}
	default:
		errs = append(errs, errors.New("invalid Gitea authentication action"))
	}
	return errors.Join(errs...)
}

// SpawnEngineResult answers spawn-engine and restart-engine.
type SpawnEngineResult struct {
	EngineID string `json:"engineId"`
	PID      int    `json:"pid"`
}

// ConnectEngineResult answers connect-engine; the connected engine socket
// travels with this response line as one SCM_RIGHTS descriptor.
type ConnectEngineResult struct {
	FDAttached bool `json:"fdAttached"`
}

// MaxTerminalSize bounds a terminal's columns and rows.
const MaxTerminalSize = 1000

// OpenTerminalArgs starts a login shell on a new pseudo-terminal in Dir.
// Username names the managed account the shell runs as; Root instead asks
// for a root shell, which the supervisor grants only when its config allows.
type OpenTerminalArgs struct {
	Username string `json:"username,omitempty"`
	Root     bool   `json:"root,omitempty"`
	Dir      string `json:"dir"`
	Cols     uint16 `json:"cols"`
	Rows     uint16 `json:"rows"`
}

func (a OpenTerminalArgs) Validate() error {
	var errs []error
	switch {
	case a.Root && a.Username != "":
		errs = append(errs, errors.New("root and username are exclusive"))
	case !a.Root:
		errs = append(errs, validateUsername(a.Username))
	}
	errs = append(errs, validatePath("dir", a.Dir))
	if a.Cols < 1 || a.Cols > MaxTerminalSize || a.Rows < 1 || a.Rows > MaxTerminalSize {
		errs = append(errs, errors.New("terminal size out of range"))
	}
	return errors.Join(errs...)
}

// OpenTerminalResult answers open-terminal; the pseudo-terminal's master
// travels with this response line as one SCM_RIGHTS descriptor. Closing it
// hangs up the shell.
type OpenTerminalResult struct {
	PID        int  `json:"pid"`
	FDAttached bool `json:"fdAttached"`
}

// KillUserProcessesResult reports how many processes were signalled.
type KillUserProcessesResult struct {
	Killed int `json:"killed"`
}

// ReadFileResult answers read-file-as.
type ReadFileResult struct {
	ContentBase64 string `json:"contentBase64"`
}

// DirEntry is one list-dir-as entry; Type is dir, file, or symlink.
type DirEntry struct {
	Name    string    `json:"name"`
	Type    string    `json:"type"`
	Size    int64     `json:"size"`
	ModTime time.Time `json:"modTime"`
}

// UsageFile is one regular file in a home-usage-as answer; Path is relative
// to the walked directory.
type UsageFile struct {
	Path string `json:"path"`
	Size int64  `json:"size"`
}

// HomeUsageResult answers home-usage-as. Truncated is set when the walk hit
// its entry or depth budget, so TotalBytes is a lower bound.
type HomeUsageResult struct {
	TotalBytes int64       `json:"totalBytes"`
	Files      int64       `json:"files"`
	Largest    []UsageFile `json:"largest"`
	Truncated  bool        `json:"truncated"`
}

// ListDirResult answers list-dir-as.
type ListDirResult struct {
	Entries []DirEntry `json:"entries"`
}

// ProbeACLResult answers probe-acl.
type ProbeACLResult struct {
	Supported bool   `json:"supported"`
	Detail    string `json:"detail,omitempty"`
}

type GiteaAuthAccount struct {
	Host      string `json:"host"`
	User      string `json:"user"`
	Active    bool   `json:"active"`
	Method    string `json:"method"`
	Available bool   `json:"credentialAvailable"`
}

type GiteaAuthResult struct {
	Accounts []GiteaAuthAccount `json:"accounts"`
}
