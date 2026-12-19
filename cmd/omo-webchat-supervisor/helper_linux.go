//go:build linux

package main

import (
	"context"
	"fmt"
	"os"
	"syscall"

	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
	"golang.org/x/sys/unix"
)

// The supervisor binary re-executes itself, already dropped to the target
// uid by exec.Cmd credentials, for these helper roles. It never writes a
// wrapper into user-owned directories.
const (
	roleFileWorker         = "__file-worker"
	roleEngineExec         = "__engine-exec"
	roleOmoEngineExec      = "__omo-engine-exec"
	roleApprovedEngineExec = "__approved-engine-exec"
)

const (
	engineNproc  = 512
	engineNofile = 8192
)

// runHelperRole runs a helper role selected by args[1].
func runHelperRole(args []string) (handled bool, code int) {
	if len(args) < 2 {
		return false, 0
	}
	switch args[1] {
	case roleFileWorker:
		return true, runFileWorker(os.Stdin, os.Stdout)
	case roleEngineExec:
		return true, runEngineExec(args[2:])
	case roleOmoEngineExec:
		return true, runOmoEngineExec(args[2:])
	case roleApprovedEngineExec:
		return true, runApprovedEngineExec(args[2:])
	}
	return false, 0
}

func runApprovedEngineExec(args []string) int {
	if len(args) < 2 {
		fmt.Fprintln(os.Stderr, "engine-exec: missing agent dir or argv")
		return 2
	}
	if err := clearStaleSessionClaims(args[0]); err != nil {
		fmt.Fprintf(os.Stderr, "engine-exec: %v\n", err)
		return 2
	}
	launch, err := omorpc.PrepareApprovedEngine(context.Background(), args[1:], os.Environ())
	if err != nil {
		fmt.Fprintln(os.Stderr, "engine-exec:", err)
		return 2
	}
	return runEngineExecWithEnv(launch.Argv, launch.Env)
}

// runOmoEngineExec clears the session claims a previous engine left for this
// agent dir (args[0]), then execs the omo engine argv (args[1:]).
func runOmoEngineExec(args []string) int {
	if len(args) < 2 {
		fmt.Fprintln(os.Stderr, "omo-engine-exec: missing agent dir or argv")
		return 2
	}
	if err := clearStaleSessionClaims(args[0]); err != nil {
		fmt.Fprintf(os.Stderr, "omo-engine-exec: %v\n", err)
		return 2
	}
	return runEngineExec(args[1:])
}

// runEngineExec applies the engine rlimits and execs omo in place, so the
// engine keeps the pid, session and credentials the supervisor gave it.
func runEngineExec(argv []string) int {
	return runEngineExecWithEnv(argv, os.Environ())
}

func runEngineExecWithEnv(argv, env []string) int {
	if len(argv) == 0 {
		fmt.Fprintln(os.Stderr, "engine-exec: missing argv")
		return 2
	}
	limits := map[int]uint64{unix.RLIMIT_NPROC: engineNproc, unix.RLIMIT_NOFILE: engineNofile}
	for resource, value := range limits {
		if err := unix.Setrlimit(resource, &unix.Rlimit{Cur: value, Max: value}); err != nil {
			fmt.Fprintf(os.Stderr, "engine-exec: setrlimit %d: %v\n", resource, err)
			return 2
		}
	}
	err := syscall.Exec(argv[0], argv, env)
	fmt.Fprintf(os.Stderr, "engine-exec: exec %s: %v\n", argv[0], err)
	return 127
}
