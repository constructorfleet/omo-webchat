//go:build linux

package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"golang.org/x/sys/unix"
)

// setfacl operands: only kernel procfd aliases of descriptors the child
// inherited from fd 3 up. Directories use -P on "<alias>/." (not a symlink, so
// -P semantics hold); a non-directory alias is itself a magic link, which -P
// would silently skip, so -L dereferences that kernel alias and nothing else.
const (
	setfaclDirOperand  = "/proc/self/fd/3/."
	setfaclFileOperand = "/proc/self/fd/3"
)

// aclBatchSize bounds pinned descriptors per setfacl run; one fork per entry
// made recursive applies on cloned repositories exceed the request deadline.
const aclBatchSize = 128

func setfaclOperands(isDir bool, count int) []string {
	operands := make([]string, count)
	for i := range operands {
		operands[i] = "/proc/self/fd/" + strconv.Itoa(3+i)
		if isDir {
			operands[i] += "/."
		}
	}
	return operands
}

type aclRoot struct {
	dir   string
	homes bool
}

func (s *Server) aclRoots() []aclRoot {
	return []aclRoot{{dir: s.cfg.RootDir}, {dir: s.cfg.HomesDir, homes: true}, {dir: s.cfg.StateDir}}
}

// aclTarget confines path strictly beneath rootDir, homesDir or stateDir and
// refuses engine rpc directories.
func (s *Server) aclTarget(path string) (aclRoot, string, error) {
	if privproto.PrivatePath(path) {
		return aclRoot{}, "", reject("ACLs are never applied to private runtime or history")
	}
	for _, root := range s.aclRoots() {
		rel, ok := beneath(root.dir, path)
		if !ok {
			continue
		}
		if root.homes && isEngineRPCPath(rel) {
			return aclRoot{}, "", reject("ACLs are never applied to engine rpc directories")
		}
		return root, rel, nil
	}
	return aclRoot{}, "", reject("path %s is outside the ACL roots", path)
}

type aclPlan struct {
	access, defaults string
	withDefault      bool
}

func newACLPlan(a privproto.ApplyACLArgs) aclPlan {
	access := make([]string, 0, len(a.Entries))
	defaults := make([]string, 0, len(a.Entries))
	for _, entry := range a.Entries {
		qualifier := ""
		if entry.ID != nil {
			qualifier = strconv.Itoa(*entry.ID)
		}
		spec := fmt.Sprintf("%c:%s:%s", entry.Kind[0], qualifier, entry.Perms)
		access = append(access, spec)
		defaults = append(defaults, "d:"+spec)
	}
	return aclPlan{access: strings.Join(access, ","), defaults: strings.Join(defaults, ","), withDefault: a.Default}
}

// argv targets count descriptors, all directories or all non-directories.
func (p aclPlan) argv(isDir bool, count int) []string {
	var flags []string
	switch {
	case !isDir:
		flags = []string{"-L", "--set", p.access, "--"}
	case p.withDefault:
		flags = []string{"-P", "--set", p.access + "," + p.defaults, "--"}
	default:
		flags = []string{"-P", "-k", "--set", p.access, "--"}
	}
	return append(flags, setfaclOperands(isDir, count)...)
}

func (s *Server) applyACL(ctx context.Context, a privproto.ApplyACLArgs) (any, error) {
	s.runtimeMu.Lock()
	defer s.runtimeMu.Unlock()
	protected, err := s.protectedRuntimeInodes(ctx)
	if err != nil {
		return nil, err
	}
	root, rel, err := s.aclTarget(a.Path)
	if err != nil {
		return nil, err
	}
	rootFD, err := openTrustedDir(root.dir)
	if err != nil {
		return nil, err
	}
	defer unix.Close(rootFD)
	target, isDir, err := protected.openTarget(rootFD, rel)
	if err != nil {
		return nil, err
	}
	defer target.Close()
	if a.Default && !isDir {
		return nil, reject("default ACL requires a directory")
	}
	plan := newACLPlan(a)
	if err := s.setfacl(ctx, []*os.File{target}, plan.argv(isDir, 1)); err != nil {
		return nil, err
	}
	applied := 1
	if a.Recursive && isDir {
		walker := aclWalker{s: s, plan: plan, homes: root.homes, protected: protected}
		if err := walker.walk(ctx, int(target.Fd()), rel); err != nil {
			return nil, err
		}
		applied += walker.applied
	}
	return map[string]int{"applied": applied}, nil
}

// openACLTarget pins the inode with O_PATH beneath dirFD; a symlink anywhere
// in rel, the final component included, fails resolution with ELOOP.
func openACLTarget(dirFD int, rel string) (*os.File, bool, error) {
	fd, err := openBeneath(dirFD, rel, unix.O_PATH)
	if err != nil {
		if errors.Is(err, unix.ELOOP) || errors.Is(err, unix.EXDEV) {
			return nil, false, reject("ACL target %q crosses a symlink", rel)
		}
		return nil, false, err
	}
	var stat unix.Stat_t
	if err := unix.Fstat(fd, &stat); err != nil {
		unix.Close(fd)
		return nil, false, fmt.Errorf("stat ACL target: %w", err)
	}
	if stat.Mode&unix.S_IFMT == unix.S_IFLNK {
		unix.Close(fd)
		return nil, false, reject("ACL target %q is a symlink", rel)
	}
	return fileFromFD(fd, rel), stat.Mode&unix.S_IFMT == unix.S_IFDIR, nil
}

func (s *Server) setfacl(ctx context.Context, targets []*os.File, args []string) error {
	_, err := s.run.Run(ctx, command{Path: s.tools.setfacl, Args: args, Files: targets})
	return err
}

type aclWalker struct {
	s         *Server
	plan      aclPlan
	homes     bool
	protected runtimeInodes
	applied   int
}

// walk applies the plan to every entry beneath dirFD, re-pinning each child
// beneath its already-pinned parent. Symlinks and names that vanish or turn
// into symlinks mid-walk are skipped, never followed.
func (w *aclWalker) walk(ctx context.Context, dirFD int, rel string) error {
	names, err := readDirNames(dirFD)
	if err != nil {
		return err
	}
	for start := 0; start < len(names); start += aclBatchSize {
		if err := w.walkBatch(ctx, dirFD, rel, names[start:min(start+aclBatchSize, len(names))]); err != nil {
			return err
		}
	}
	return nil
}

func (w *aclWalker) walkBatch(ctx context.Context, dirFD int, rel string, names []string) error {
	var dirs, files []*os.File
	var dirRels []string
	defer func() {
		for _, f := range append(dirs, files...) {
			f.Close()
		}
	}()
	for _, name := range names {
		if err := ctx.Err(); err != nil {
			return err
		}
		childRel := rel + "/" + name
		if privproto.PrivatePath(childRel) || w.homes && isEngineRPCPath(childRel) {
			continue
		}
		child, isDir, err := openACLTarget(dirFD, name)
		if errors.Is(err, privproto.ErrRejected) || errors.Is(err, unix.ENOENT) {
			continue
		}
		if err != nil {
			return err
		}
		private, err := w.protected.contains(child)
		if err != nil || private {
			child.Close()
			if err != nil {
				return err
			}
			continue
		}
		if isDir {
			dirs = append(dirs, child)
			dirRels = append(dirRels, childRel)
		} else {
			files = append(files, child)
		}
	}
	for _, group := range []struct {
		targets []*os.File
		isDir   bool
	}{{files, false}, {dirs, true}} {
		if len(group.targets) == 0 {
			continue
		}
		if err := w.s.setfacl(ctx, group.targets, w.plan.argv(group.isDir, len(group.targets))); err != nil {
			return err
		}
		w.applied += len(group.targets)
	}
	for _, file := range files {
		file.Close()
	}
	files = nil
	for i, dir := range dirs {
		if err := w.walk(ctx, int(dir.Fd()), dirRels[i]); err != nil {
			return err
		}
	}
	return nil
}
