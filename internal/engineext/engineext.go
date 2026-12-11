// Package engineext ships the engine extension the webchat loads into every
// omo engine it starts. The extension answers the process list, peek and
// terminate requests internal/session sends over extension_request.
package engineext

import (
	"bytes"
	_ "embed"
	"fmt"
	"os"
	"path/filepath"

	"github.com/DevNewbie1826/omo-webchat/internal/atomicfile"
)

// FileName is the extension's file name, also used by the container image,
// which installs the same file root-owned for the multi-user supervisor.
const FileName = "omo-webchat-processes.js"

//go:embed omo-webchat-processes.js
var source []byte

// Install writes the extension into dir and returns its path. An identical
// file already there is left untouched, so a running engine keeps reading the
// bytes it loaded.
func Install(dir string) (string, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", fmt.Errorf("engineext: create %s: %w", dir, err)
	}
	path := filepath.Join(dir, FileName)
	if current, err := os.ReadFile(path); err == nil && bytes.Equal(current, source) {
		return path, nil
	}
	if err := atomicfile.WriteBytes(path, source, 0o600); err != nil {
		return "", fmt.Errorf("engineext: install %s: %w", path, err)
	}
	return path, nil
}
