package workspaceruntime

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"slices"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func (LocalBackend) Lifecycle(ctx context.Context, r Record, action privproto.RuntimeGitAction, state privproto.RuntimeGitState) (privproto.RuntimeGitState, error) {
	return Lifecycle(ctx, r, action, state)
}

// Lifecycle runs only in the local owner or the supervisor's dropped-UID
// worker. Neither the server nor the root supervisor reads private Git data.
func Lifecycle(ctx context.Context, r Record, action privproto.RuntimeGitAction, state privproto.RuntimeGitState) (result privproto.RuntimeGitState, retErr error) {
	if err := r.Validate(); err != nil {
		return state, err
	}
	if r.Profile.Mode != "isolated" {
		return state, ErrRetained
	}
	if action == privproto.RuntimeGitObserve {
		return observe(ctx, r, false)
	}
	if !identifier.MatchString(state.Operation) || state.Identity != r.Identity || !state.Namespace.Valid() || !state.Clean {
		return state, ErrInvalid
	}
	namespace, err := namespaceIdentity(r)
	if err != nil || namespace != state.Namespace {
		return state, errors.Join(ErrIdentityChanged, err)
	}
	unlock, err := lockGeneration(r, state.Operation)
	if err != nil {
		return state, err
	}
	defer func() { retErr = errors.Join(retErr, unlock()) }()
	switch action {
	case privproto.RuntimeGitRetire:
		return retire(ctx, r, state)
	case privproto.RuntimeGitRetired:
		return inspectRetired(r, state)
	case privproto.RuntimeGitExpire:
		prior, err := inspectRetired(r, state)
		if err != nil {
			return state, err
		}
		if prior.Phase == "expired" {
			return prior, nil
		}
		pending := prior
		if pending.Phase != "retired" && pending.Phase != "expiring" {
			return state, ErrRetained
		}
		if pending.Phase != "expiring" {
			pending.Phase = "expiring"
			if err := saveOperation(r, pending); err != nil {
				return state, err
			}
		}
		if err := removeRetained(r, prior); err != nil {
			return state, err
		}
		prior.Phase = "expired"
		prior.Evidence, prior.Scripts, prior.Artifacts, prior.Bytes = false, false, "", 0
		if err := saveOperation(r, prior); err != nil {
			return state, err
		}
		return prior, nil
	default:
		return state, ErrInvalid
	}
}

func namespaceIdentity(r Record) (privproto.RuntimeNamespaceIdentity, error) {
	source, err := directoryIdentity(r.Profile.WorkspaceRoot)
	if err != nil || source != r.Identity.Source {
		return privproto.RuntimeNamespaceIdentity{}, errors.Join(ErrIdentityChanged, err)
	}
	var result privproto.RuntimeNamespaceIdentity
	for _, item := range []struct {
		path     string
		identity *FileIdentity
	}{
		{filepath.Dir(r.Profile.TaskStateRoot), &result.Chat},
		{r.Profile.TaskStateRoot, &result.State},
		{filepath.Dir(r.Profile.ArtifactRoot), &result.Generations},
		{r.Profile.DurableSessionDir, &result.History},
	} {
		if err := checkPrivate(item.path); err != nil {
			return result, err
		}
		id, err := directoryIdentity(item.path)
		if err != nil {
			return result, err
		}
		*item.identity = id
	}
	return result, nil
}

// ValidateReuse requires a server-held receipt as well as the matching owner
// operation journal. A caller-created private directory is never adopted.
func ValidateReuse(r Record) error {
	if r.Reuse == nil || !identifier.MatchString(r.Reuse.Generation) || !identifier.MatchString(r.Reuse.Operation) {
		return ErrInvalid
	}
	namespace, err := namespaceIdentity(r)
	if err != nil || namespace != r.Reuse.Namespace {
		return errors.Join(ErrIdentityChanged, err)
	}
	previous := r
	previous.Profile.Generation = r.Reuse.Generation
	previous.Profile.ArtifactRoot = filepath.Join(filepath.Dir(r.Profile.ArtifactRoot), r.Reuse.Generation)
	prior, err := loadOperation(previous)
	if err != nil {
		return err
	}
	if prior.Operation != r.Reuse.Operation || prior.Namespace != namespace || prior.Identity.Source != r.Identity.Source ||
		(prior.Phase != "retired" && prior.Phase != "expired") {
		return ErrRetained
	}
	return nil
}

func observe(ctx context.Context, r Record, lockHeld bool) (privproto.RuntimeGitState, error) {
	result := privproto.RuntimeGitState{}
	identity, err := Inspect(ctx, r)
	if err != nil || identity != r.Identity {
		return result, errors.Join(ErrIdentityChanged, err)
	}
	result.Identity = identity
	result.Namespace, err = namespaceIdentity(r)
	if err != nil {
		return result, err
	}
	result.Root, err = directoryIdentity(r.Profile.ArtifactRoot)
	if err != nil {
		return result, err
	}
	child, err := hasChildWork(ctx, r, lockHeld)
	if err != nil {
		return result, err
	}
	status, err := gitCommand(ctx, r.CWD(), "status", "--porcelain=v1", "--untracked-files=all")
	if err != nil {
		return result, err
	}
	head, err := gitCommand(ctx, r.CWD(), "rev-parse", "HEAD")
	if err != nil {
		return result, err
	}
	diff, err := gitCommand(ctx, r.CWD(), "diff", "--binary", "HEAD")
	if err != nil {
		return result, err
	}
	untracked, err := untrackedFingerprint(ctx, r.CWD())
	if err != nil {
		return result, err
	}
	worktrees, err := gitCommand(ctx, filepath.Join(r.Profile.ArtifactRoot, "repo.git"), "worktree", "list", "--porcelain")
	if err != nil {
		return result, err
	}
	result.Evidence, result.Scripts, result.Artifacts, result.Bytes, err = artifactSnapshot(r, false)
	if err != nil {
		return result, err
	}
	switch {
	case child:
		result.Reason = "registered child work requires separate review"
	case status != "":
		result.Reason = "worktree contains uncommitted or untracked work"
	case head != r.Identity.Baseline:
		result.Reason = "worktree contains commits beyond the baseline"
	default:
		result.Clean, result.Reason = true, "clean terminal generation at baseline"
	}
	raw, err := json.Marshal([]any{result, status, head, diff, untracked, worktrees, child})
	if err != nil {
		return result, err
	}
	result.Revision = revision(raw)
	return result, nil
}

func retire(ctx context.Context, r Record, expected privproto.RuntimeGitState) (privproto.RuntimeGitState, error) {
	// A pending or failed operation is not retried destructively. Reconciliation
	// can acknowledge a completed receipt, but cannot guess a partial Git result.
	if _, err := loadOperation(r); err == nil {
		return inspectRetired(r, expected)
	} else if !errors.Is(err, os.ErrNotExist) {
		return expected, err
	}
	repo, err := OpenDirectory(filepath.Join(r.Profile.ArtifactRoot, "repo.git"))
	if err != nil {
		return expected, err
	}
	defer repo.Close()
	lock, err := repo.OpenFile("webchat-worktrees.lock", os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return expected, fmt.Errorf("%w: Git mutation lock: %v", ErrRetained, err)
	}
	defer repo.Remove("webchat-worktrees.lock")
	_, writeErr := lock.Write([]byte(`{"version":1,"operation":"managed-worktree"}`))
	if err := errors.Join(writeErr, lock.Sync(), lock.Close()); err != nil {
		return expected, err
	}
	actual, err := observe(ctx, r, true)
	if err != nil {
		return expected, err
	}
	if actual.Revision != expected.Revision {
		return expected, ErrIdentityChanged
	}
	if !actual.Clean {
		return expected, ErrRetained
	}
	actual.Operation, actual.Phase = expected.Operation, "retiring"
	actual.RetiredAt, actual.RetainUntil = expected.RetiredAt, expected.RetainUntil
	if err := saveOperation(r, actual); err != nil {
		return expected, err
	}
	if _, err := gitCommand(ctx, r.CWD(), "worktree", "remove", r.CWD()); err != nil {
		return expected, err
	}
	root, err := OpenDirectory(r.Profile.ArtifactRoot)
	if err != nil {
		return expected, err
	}
	defer root.Close()
	for _, name := range []string{"repo.git", "worktrees", "tmp"} {
		if err := root.RemoveAll(name); err != nil {
			return expected, err
		}
	}
	if err := root.Remove("tasks"); err != nil && !errors.Is(err, os.ErrNotExist) {
		return expected, errors.Join(ErrRetained, err)
	}
	for _, item := range []struct {
		name string
		keep bool
	}{{"evidence", actual.Evidence}, {"scripts", actual.Scripts}} {
		if !item.keep {
			if err := root.Remove(item.name); err != nil {
				return expected, err
			}
		}
	}
	if !actual.Evidence && !actual.Scripts {
		if err := removeGenerationDirectory(r); err != nil {
			return expected, err
		}
		actual.Artifacts = ""
	} else {
		_, _, actual.Artifacts, actual.Bytes, err = artifactSnapshot(r, true)
		if err != nil {
			return expected, err
		}
	}
	actual.Phase = "retired"
	if err := saveOperation(r, actual); err != nil {
		return expected, err
	}
	return actual, nil
}

func inspectRetired(r Record, expected privproto.RuntimeGitState) (privproto.RuntimeGitState, error) {
	prior, err := loadOperation(r)
	if err != nil {
		return expected, err
	}
	if prior.Operation != expected.Operation || prior.Identity != r.Identity || prior.Namespace != expected.Namespace ||
		prior.Root != expected.Root || prior.Revision != expected.Revision ||
		!prior.RetiredAt.Equal(expected.RetiredAt) || !prior.RetainUntil.Equal(expected.RetainUntil) ||
		(prior.Phase != "retired" && prior.Phase != "expiring" && prior.Phase != "expired") {
		return expected, ErrRetained
	}
	if prior.Phase == "expired" || (!prior.Evidence && !prior.Scripts) {
		if _, err := os.Lstat(r.Profile.ArtifactRoot); !errors.Is(err, os.ErrNotExist) {
			return expected, errors.Join(ErrIdentityChanged, err)
		}
		return prior, nil
	}
	id, err := directoryIdentity(r.Profile.ArtifactRoot)
	if err != nil || id != prior.Root {
		return expected, errors.Join(ErrIdentityChanged, err)
	}
	evidence, scripts, digest, bytes, err := artifactSnapshot(r, true)
	if err != nil {
		return expected, err
	}
	if evidence != prior.Evidence || scripts != prior.Scripts || digest != prior.Artifacts || bytes != prior.Bytes {
		return expected, ErrIdentityChanged
	}
	if expected.Phase != "" && (expected.Artifacts != prior.Artifacts || expected.Evidence != prior.Evidence ||
		expected.Scripts != prior.Scripts || expected.Bytes != prior.Bytes) {
		return expected, ErrIdentityChanged
	}
	return prior, nil
}

func artifactSnapshot(r Record, retired bool) (bool, bool, string, int64, error) {
	root, err := OpenDirectory(r.Profile.ArtifactRoot)
	if err != nil {
		return false, false, "", 0, err
	}
	defer root.Close()
	entries, err := fs.ReadDir(root.FS(), ".")
	if err != nil {
		return false, false, "", 0, err
	}
	allowed := []string{"evidence", "scripts"}
	if !retired {
		allowed = append(allowed, "repo.git", "worktrees", "tmp", "tasks")
	}
	for _, entry := range entries {
		if !slices.Contains(allowed, entry.Name()) {
			return false, false, "", 0, ErrRetained
		}
	}
	hash := sha256.New()
	var bytes int64
	present := [2]bool{}
	for i, name := range []string{"evidence", "scripts"} {
		info, err := root.Lstat(name)
		if errors.Is(err, os.ErrNotExist) && retired {
			continue
		}
		if err != nil {
			return false, false, "", 0, err
		}
		if !info.IsDir() || info.Mode().Perm() != 0o700 {
			return false, false, "", 0, ErrIdentityChanged
		}
		err = fs.WalkDir(root.FS(), name, func(path string, entry fs.DirEntry, walkErr error) error {
			if walkErr != nil {
				return walkErr
			}
			info, err := entry.Info()
			if err != nil {
				return err
			}
			if entry.Type()&os.ModeSymlink != 0 || (!entry.IsDir() && !info.Mode().IsRegular()) {
				return ErrRetained
			}
			if err := checkOwner(info); err != nil {
				return err
			}
			identity, err := fileIdentity(info)
			if err != nil {
				return err
			}
			if path != name {
				present[i] = true
				if _, err := fmt.Fprintf(hash, "%s\x00%d:%d:%d\x00", path, identity.Device, identity.Inode, info.Mode()); err != nil {
					return err
				}
			}
			if !entry.IsDir() {
				if info.Size() < 0 || info.Size() > math.MaxInt64-bytes {
					return ErrIdentityChanged
				}
				bytes += info.Size()
				file, err := root.Open(path)
				if err != nil {
					return err
				}
				_, copyErr := io.Copy(hash, file)
				if err := errors.Join(copyErr, file.Close()); err != nil {
					return err
				}
			}
			return nil
		})
		if err != nil {
			return false, false, "", 0, err
		}
	}
	if !present[0] && !present[1] {
		return false, false, "", bytes, nil
	}
	return present[0], present[1], hex.EncodeToString(hash.Sum(nil)), bytes, nil
}

func removeRetained(r Record, state privproto.RuntimeGitState) error {
	if !state.Evidence && !state.Scripts {
		return nil
	}
	root, err := OpenDirectory(r.Profile.ArtifactRoot)
	if err != nil {
		return err
	}
	defer root.Close()
	for _, item := range []struct {
		name    string
		present bool
	}{{"evidence", state.Evidence}, {"scripts", state.Scripts}} {
		if item.present {
			if err := root.RemoveAll(item.name); err != nil {
				return err
			}
		}
	}
	return removeGenerationDirectory(r)
}

func removeGenerationDirectory(r Record) error {
	parent, err := OpenDirectory(filepath.Dir(r.Profile.ArtifactRoot))
	if err != nil {
		return err
	}
	defer parent.Close()
	return parent.Remove(r.Profile.Generation) // refuses unexpected remaining work
}

func operationName(r Record) string {
	return ".runtime-" + r.Profile.Generation + ".json"
}

func loadOperation(r Record) (privproto.RuntimeGitState, error) {
	var state privproto.RuntimeGitState
	root, err := OpenDirectory(r.Profile.TaskStateRoot)
	if err != nil {
		return state, err
	}
	defer root.Close()
	info, err := root.Lstat(operationName(r))
	if err != nil {
		return state, err
	}
	if !info.Mode().IsRegular() || info.Mode().Perm() != 0o600 {
		return state, ErrIdentityChanged
	}
	if err := checkOwner(info); err != nil {
		return state, err
	}
	raw, err := root.ReadFile(operationName(r))
	if err != nil {
		return state, err
	}
	err = json.Unmarshal(raw, &state)
	return state, err
}

func saveOperation(r Record, state privproto.RuntimeGitState) error {
	root, err := OpenDirectory(r.Profile.TaskStateRoot)
	if err != nil {
		return err
	}
	defer root.Close()
	name := ".runtime-write-" + rand.Text()
	file, err := root.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer root.Remove(name)
	writeErr := json.NewEncoder(file).Encode(state)
	if err := errors.Join(writeErr, file.Sync(), file.Close()); err != nil {
		return err
	}
	if err := root.Rename(name, operationName(r)); err != nil {
		return err
	}
	dir, err := root.Open(".")
	if err != nil {
		return err
	}
	return errors.Join(dir.Sync(), dir.Close())
}
