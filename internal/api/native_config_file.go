package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/nativeconfig"
	"github.com/DevNewbie1826/omo-webchat/internal/omoconfig"
)

type nativeConfigRequest struct {
	Content string `json:"content"`
}

type nativeConfigLocation struct {
	base              string
	dirMode, fileMode os.FileMode
	projectACL        bool
	project           bool
}

func (s *Server) readNativeConfigAt(location nativeConfigLocation, kind string) (accounts.NativeConfig, error) {
	dir, name, err := nativeconfig.File(kind)
	if err != nil {
		return accounts.NativeConfig{}, err
	}
	path := filepath.Join(location.base, dir, name)
	root, err := openNativeConfigRoot(location.base, dir)
	if errors.Is(err, os.ErrNotExist) {
		return accounts.NativeConfig{Path: path}, nil
	}
	if err != nil {
		return accounts.NativeConfig{}, err
	}
	defer root.Close()
	info, err := root.Lstat(name)
	if errors.Is(err, os.ErrNotExist) {
		return accounts.NativeConfig{Path: path}, nil
	}
	if err != nil {
		return accounts.NativeConfig{}, err
	}
	if !info.Mode().IsRegular() {
		return accounts.NativeConfig{}, omoconfig.ErrSymlink
	}
	file, err := root.Open(name)
	if err != nil {
		return accounts.NativeConfig{}, err
	}
	defer file.Close()
	content, err := io.ReadAll(io.LimitReader(file, nativeconfig.MaxBytes+1))
	if err != nil {
		return accounts.NativeConfig{}, err
	}
	if len(content) > nativeconfig.MaxBytes {
		return accounts.NativeConfig{}, nativeconfig.ErrTooLarge
	}
	if err := nativeconfig.Validate(kind, location.project, content); err != nil {
		return accounts.NativeConfig{}, err
	}
	return accounts.NativeConfig{Path: path, Exists: true, Content: string(content)}, nil
}

func (s *Server) writeNativeConfigAt(location nativeConfigLocation, kind, content string) (accounts.NativeConfig, error) {
	dir, name, err := nativeconfig.File(kind)
	if err != nil {
		return accounts.NativeConfig{}, err
	}
	if err := nativeconfig.Validate(kind, location.project, []byte(content)); err != nil {
		return accounts.NativeConfig{}, err
	}
	path := filepath.Join(location.base, dir, name)
	root, err := openNativeConfigRoot(location.base, dir)
	if errors.Is(err, os.ErrNotExist) {
		root, err = createNativeConfigRoot(location, dir)
	}
	if err != nil {
		return accounts.NativeConfig{}, err
	}
	defer root.Close()
	if info, err := root.Lstat(name); err == nil && !info.Mode().IsRegular() {
		return accounts.NativeConfig{}, omoconfig.ErrSymlink
	} else if err != nil && !errors.Is(err, os.ErrNotExist) {
		return accounts.NativeConfig{}, err
	}
	if err := writeFileAtomicAt(atomicFileDestination{root: root, path: name, mode: location.fileMode, inheritDefaultACL: location.projectACL}, []byte(content)); err != nil {
		return accounts.NativeConfig{}, err
	}
	return accounts.NativeConfig{Path: path, Exists: true, Content: content}, nil
}

func openNativeConfigRoot(base, dir string) (*os.Root, error) {
	baseRoot, err := os.OpenRoot(base)
	if err != nil {
		return nil, err
	}
	defer baseRoot.Close()
	for _, name := range nativeConfigDirs(dir) {
		info, err := baseRoot.Lstat(name)
		if err != nil {
			return nil, err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return nil, omoconfig.ErrSymlink
		}
		if !info.IsDir() {
			return nil, os.ErrInvalid
		}
	}
	return baseRoot.OpenRoot(dir)
}

func createNativeConfigRoot(location nativeConfigLocation, dir string) (*os.Root, error) {
	baseRoot, err := os.OpenRoot(location.base)
	if err != nil {
		return nil, err
	}
	defer baseRoot.Close()
	for _, name := range nativeConfigDirs(dir) {
		if err := baseRoot.Mkdir(name, location.dirMode); err != nil && !errors.Is(err, os.ErrExist) {
			return nil, err
		}
		info, err := baseRoot.Lstat(name)
		if err != nil {
			return nil, err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return nil, omoconfig.ErrSymlink
		}
		if !info.IsDir() {
			return nil, os.ErrInvalid
		}
	}
	return baseRoot.OpenRoot(dir)
}

// nativeConfigDirs is dir and each parent below the root, outermost first, so
// every level is checked for a symlink before the config root is opened.
func nativeConfigDirs(dir string) []string {
	var dirs []string
	current := ""
	for _, part := range strings.Split(filepath.ToSlash(dir), "/") {
		current = filepath.Join(current, part)
		dirs = append(dirs, current)
	}
	return dirs
}

func decodeNativeConfigRequest(w http.ResponseWriter, r *http.Request) (nativeConfigRequest, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, 6*nativeconfig.MaxBytes+4096)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var request nativeConfigRequest
	if err := decoder.Decode(&request); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeError(w, http.StatusRequestEntityTooLarge, "config_too_large")
		} else {
			writeError(w, http.StatusBadRequest, "invalid_request")
		}
		return request, false
	}
	var trailing json.RawMessage
	if err := decoder.Decode(&trailing); err != io.EOF {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeError(w, http.StatusRequestEntityTooLarge, "config_too_large")
		} else {
			writeError(w, http.StatusBadRequest, "invalid_request")
		}
		return request, false
	}
	return request, true
}

func writeNativeConfigError(w http.ResponseWriter, err error) {
	if errors.Is(err, nativeconfig.ErrTooLarge) {
		writeError(w, http.StatusRequestEntityTooLarge, "config_too_large")
		return
	}
	if errors.Is(err, nativeconfig.ErrInvalid) {
		writeError(w, http.StatusBadRequest, "invalid_config")
		return
	}
	writeOmoConfigError(w, err)
}
