//go:build linux

package main

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"syscall"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
	"golang.org/x/sys/unix"
)

// workerRequest is what the root supervisor sends the dropped worker on
// stdin; Path and Dst are already confined relative to the user's home, or
// to RootDir for project operations.
type workerRequest struct {
	Op               privproto.Op                          `json:"op"`
	HomesDir         string                                `json:"homesDir"`
	RootDir          string                                `json:"rootDir,omitempty"`
	Username         string                                `json:"username"`
	Path             string                                `json:"path,omitempty"`
	Dst              string                                `json:"dst,omitempty"`
	ContentBase64    string                                `json:"contentBase64,omitempty"`
	Mode             uint32                                `json:"mode,omitempty"`
	MaxBytes         int64                                 `json:"maxBytes,omitempty"`
	Recursive        bool                                  `json:"recursive,omitempty"`
	Limit            int                                   `json:"limit,omitempty"`
	ZipBase64        string                                `json:"zipBase64,omitempty"`
	SourceFD         bool                                  `json:"sourceFd,omitempty"`
	URL              string                                `json:"url,omitempty"`
	GitPath          string                                `json:"gitPath,omitempty"`
	Hooks            []string                              `json:"hooks,omitempty"`
	WorktreeID       string                                `json:"worktreeId,omitempty"`
	WorktreeAction   string                                `json:"worktreeAction,omitempty"`
	SessionID        string                                `json:"sessionId,omitempty"`
	SessionAction    string                                `json:"sessionAction,omitempty"`
	RetentionDays    int                                   `json:"retentionDays,omitempty"`
	VectorIndex      projecthooks.VectorIndexCleanupConfig `json:"vectorIndex,omitempty"`
	ContainerCleanup projecthooks.SessionCommandConfig     `json:"containerCleanup,omitempty"`
	CredentialRevoke projecthooks.SessionCommandConfig     `json:"credentialRevoke,omitempty"`
	DeletionAudit    *projecthooks.SessionDeletionAudit    `json:"deletionAudit,omitempty"`
	GTPath           string                                `json:"gtPath,omitempty"`
	Action           string                                `json:"action,omitempty"`
	Host             string                                `json:"host,omitempty"`
	User             string                                `json:"user,omitempty"`
}

type workerResponse struct {
	OK       bool            `json:"ok"`
	Result   json.RawMessage `json:"result,omitempty"`
	Error    string          `json:"error,omitempty"`
	Rejected bool            `json:"rejected,omitempty"`
}

// workerSourceFD is the inherited source descriptor (exec ExtraFiles[0]).
const workerSourceFD = 3

func runFileWorker(stdin io.Reader, stdout io.Writer) int {
	syscall.Umask(0)
	result, err := workerMain(context.Background(), stdin)
	resp := workerResponse{OK: err == nil}
	if err != nil {
		resp.Error = err.Error()
		resp.Rejected = errors.Is(err, privproto.ErrRejected) || errors.Is(err, unix.ELOOP) || errors.Is(err, unix.EXDEV) || errors.Is(err, unix.EEXIST)
	} else if resp.Result, err = json.Marshal(result); err != nil {
		resp = workerResponse{Error: err.Error()}
	}
	if err := json.NewEncoder(stdout).Encode(resp); err != nil {
		return 1
	}
	return 0
}

func workerMain(ctx context.Context, stdin io.Reader) (any, error) {
	var req workerRequest
	if err := json.NewDecoder(io.LimitReader(stdin, 2*privproto.MaxFrameBytes)).Decode(&req); err != nil {
		return nil, fmt.Errorf("decode worker request: %w", err)
	}
	if req.Op == privproto.OpCloneProjectAs || req.Op == privproto.OpRunProjectHooksAs {
		return runProjectGit(ctx, req)
	}
	homesFD, err := openTrustedDir(req.HomesDir)
	if err != nil {
		return nil, err
	}
	defer unix.Close(homesFD)
	homeFD, err := openBeneath(homesFD, req.Username, unix.O_PATH|unix.O_DIRECTORY)
	if err != nil {
		return nil, err
	}
	defer unix.Close(homeFD)
	return runWorkerOp(homeFD, req)
}

func runWorkerOp(homeFD int, req workerRequest) (any, error) {
	switch req.Op {
	case privproto.OpWriteFileAs:
		content, err := base64.StdEncoding.DecodeString(req.ContentBase64)
		if err != nil {
			return nil, err
		}
		return map[string]bool{"written": true}, writeFileBeneath(homeFD, req.Path, content, req.Mode)
	case privproto.OpReadFileAs:
		content, err := readFileBeneath(homeFD, req.Path, req.MaxBytes)
		return privproto.ReadFileResult{ContentBase64: base64.StdEncoding.EncodeToString(content)}, err
	case privproto.OpListDirAs:
		entries, err := listDirBeneath(homeFD, req.Path)
		return privproto.ListDirResult{Entries: entries}, err
	case privproto.OpMkdirAs:
		return map[string]bool{"created": true}, mkdirBeneath(homeFD, req.Path, req.Mode)
	case privproto.OpRemoveAs:
		return map[string]bool{"removed": true}, removeBeneath(homeFD, req.Path, req.Recursive)
	case privproto.OpHomeUsageAs:
		return homeUsageBeneath(homeFD, req.Path, req.Limit)
	case privproto.OpCopyFileAs:
		source := os.NewFile(workerSourceFD, "source")
		defer source.Close()
		return map[string]bool{"copied": true}, copyIntoBeneath(homeFD, req.Dst, source, req.Mode)
	case privproto.OpExtractZipAs:
		reader, err := workerZipReader(req)
		if err != nil {
			return nil, err
		}
		return map[string]bool{"extracted": true}, extractZipBeneath(homeFD, req.Dst, reader)
	case privproto.OpCloneAs:
		return nil, execClone(homeFD, req)
	case privproto.OpGiteaAuthAs:
		return runGiteaAuth(homeFD, req)
	default:
		return nil, fmt.Errorf("%w: worker op %q", privproto.ErrRejected, req.Op)
	}
}

func workerZipReader(req workerRequest) (*zip.Reader, error) {
	if !req.SourceFD {
		data, err := base64.StdEncoding.DecodeString(req.ZipBase64)
		if err != nil {
			return nil, err
		}
		return zip.NewReader(bytes.NewReader(data), int64(len(data)))
	}
	source := os.NewFile(workerSourceFD, "source")
	info, err := source.Stat()
	if err != nil {
		return nil, err
	}
	return zip.NewReader(source, info.Size())
}

// execClone replaces the worker with git, its cwd pinned (fchdir) to the
// destination's parent opened without symlinks; see cloneCommand for the
// fixed git invocation.
func execClone(homeFD int, req workerRequest) error {
	parentFD, base, err := openParent(homeFD, req.Dst)
	if err != nil {
		return err
	}
	if err := requireAbsent(parentFD, base); err != nil {
		return err
	}
	if err := unix.Fchdir(parentFD); err != nil {
		return fmt.Errorf("enter clone parent: %w", err)
	}
	argv, env := cloneCommand(req.GitPath, req.HomesDir+"/"+req.Username, req.URL, base, true)
	return fmt.Errorf("exec git: %w", syscall.Exec(req.GitPath, argv, env))
}

// runProjectGit pins the worker's cwd to the project folder without symlinks.
func runProjectGit(ctx context.Context, req workerRequest) (any, error) {
	rootFD, err := openTrustedDir(req.RootDir)
	if err != nil {
		return nil, err
	}
	defer unix.Close(rootFD)
	var dstFD int
	if req.Op == privproto.OpRunProjectHooksAs {
		dstFD, err = openBeneath(rootFD, req.Dst, unix.O_PATH|unix.O_DIRECTORY)
	} else {
		dstFD, err = openProjectCloneTarget(rootFD, req.Dst)
	}
	if err != nil {
		return nil, err
	}
	defer unix.Close(dstFD)
	if err := unix.Fchdir(dstFD); err != nil {
		return nil, fmt.Errorf("enter project folder: %w", err)
	}
	if req.Op == privproto.OpRunProjectHooksAs {
		syscall.Umask(0o022)
		// The supervisor bounds and kills the entire worker process group.
		if req.SessionAction != "" {
			switch privproto.ProjectSessionAction(req.SessionAction) {
			case privproto.ProjectArtifactPurge:
				return projecthooks.Result{}, projecthooks.PurgeSessionArtifacts(ctx, ".", req.SessionID, req.RetentionDays)
			case privproto.ProjectMemoryPrune:
				if req.RetentionDays != 0 {
					return nil, fmt.Errorf("%w: memory-prune does not accept retention days", privproto.ErrRejected)
				}
				return projecthooks.Result{}, projecthooks.PruneSessionMemory(ctx, ".", req.SessionID)
			case privproto.ProjectLeaseCleanup:
				if req.RetentionDays != 0 {
					return nil, fmt.Errorf("%w: lease-cleanup does not accept retention days", privproto.ErrRejected)
				}
				return projecthooks.Result{}, projecthooks.CleanupSessionLeases(ctx, ".", req.SessionID)
			case privproto.ProjectVectorIndexCleanup:
				if req.RetentionDays != 0 {
					return nil, fmt.Errorf("%w: vector-index-cleanup does not accept retention days", privproto.ErrRejected)
				}
				return projecthooks.Result{}, projecthooks.CleanupVectorIndex(ctx, ".", req.SessionID, req.VectorIndex)
			case privproto.ProjectOrphanReaper:
				if req.RetentionDays != 0 {
					return nil, fmt.Errorf("%w: orphan-reaper does not accept retention days", privproto.ErrRejected)
				}
				return projecthooks.Result{}, projecthooks.CleanupSessionContainers(ctx, ".", req.SessionID, req.ContainerCleanup)
			case privproto.ProjectCredentialRevoke:
				if req.RetentionDays != 0 {
					return nil, fmt.Errorf("%w: credential-revoke does not accept retention days", privproto.ErrRejected)
				}
				return projecthooks.Result{}, projecthooks.RevokeSessionCredentials(ctx, ".", req.SessionID, req.CredentialRevoke)
			case privproto.ProjectReferenceIntegrity:
				return projecthooks.Result{}, projecthooks.CheckSessionArtifactReferences(ctx, ".", req.SessionID)
			case privproto.ProjectPreDeleteArchive:
				if req.RetentionDays < 0 || req.RetentionDays > projecthooks.MaxArtifactRetentionDays {
					return nil, fmt.Errorf("%w: archive retention days out of range", privproto.ErrRejected)
				}
				return projecthooks.Result{}, projecthooks.ArchiveSessionData(ctx, ".", req.SessionID, req.RetentionDays)
			case privproto.ProjectDeletionAudit:
				if req.DeletionAudit == nil || req.DeletionAudit.SessionID != req.SessionID {
					return nil, fmt.Errorf("%w: invalid session deletion audit", privproto.ErrRejected)
				}
				return projecthooks.Result{}, projecthooks.RecordSessionDeletionAudit(ctx, ".", *req.DeletionAudit)
			default:
				return nil, fmt.Errorf("%w: project session action %q", privproto.ErrRejected, req.SessionAction)
			}
		}
		switch privproto.ProjectWorktreeAction(req.WorktreeAction) {
		case privproto.ProjectWorktreeCreate:
			worktree, err := projecthooks.CreateWorktree(ctx, req.GitPath, ".", req.WorktreeID, true)
			return projecthooks.Result{WorktreePath: worktree.Path, WorktreeCreated: worktree.Created}, err
		case privproto.ProjectWorktreeRemove:
			return projecthooks.Result{}, projecthooks.RemoveWorktree(ctx, req.GitPath, ".", req.WorktreeID, true)
		case privproto.ProjectWorktreeVerify:
			worktree, err := projecthooks.VerifyWorktree(ctx, req.GitPath, ".", req.WorktreeID, true)
			return projecthooks.Result{WorktreePath: worktree.Path}, err
		case "":
		default:
			return nil, fmt.Errorf("%w: worktree action %q", privproto.ErrRejected, req.WorktreeAction)
		}
		return projecthooks.Run(ctx, req.GitPath, ".", true, req.Hooks)
	}
	argv, env := cloneCommand(req.GitPath, req.HomesDir+"/"+req.Username, req.URL, ".", false)
	return nil, fmt.Errorf("exec git: %w", syscall.Exec(req.GitPath, argv, env))
}

// openProjectCloneTarget pins rel beneath rootFD and requires an empty directory.
func openProjectCloneTarget(rootFD int, rel string) (int, error) {
	dstFD, err := openBeneath(rootFD, rel, unix.O_PATH|unix.O_DIRECTORY)
	if err != nil {
		return -1, err
	}
	names, err := readDirNames(dstFD)
	if err == nil && len(names) > 0 {
		err = fmt.Errorf("%w: project folder %q is not empty", privproto.ErrRejected, rel)
	}
	if err != nil {
		unix.Close(dstFD)
		return -1, err
	}
	return dstFD, nil
}
