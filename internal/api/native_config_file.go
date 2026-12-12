package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"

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
	if kind != "mcp" && kind != "lsp" {
		return accounts.NativeConfig{}, nativeconfig.ErrInvalid
	}
	path := filepath.Join(location.base, ".omo", "agent", kind+".json")
	root, err := openNativeConfigRoot(location.base)
	if errors.Is(err, os.ErrNotExist) {
		return accounts.NativeConfig{Path: path}, nil
	}
	if err != nil {
		return accounts.NativeConfig{}, err
	}
	defer root.Close()
	name := kind + ".json"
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
	if kind != "mcp" && kind != "lsp" {
		return accounts.NativeConfig{}, nativeconfig.ErrInvalid
	}
	if err := nativeconfig.Validate(kind, location.project, []byte(content)); err != nil {
		return accounts.NativeConfig{}, err
	}
	path := filepath.Join(location.base, ".omo", "agent", kind+".json")
	root, err := openNativeConfigRoot(location.base)
	if errors.Is(err, os.ErrNotExist) {
		root, err = createNativeConfigRoot(location)
	}
	if err != nil {
		return accounts.NativeConfig{}, err
	}
	defer root.Close()
	if info, err := root.Lstat(kind + ".json"); err == nil && !info.Mode().IsRegular() {
		return accounts.NativeConfig{}, omoconfig.ErrSymlink
	} else if err != nil && !errors.Is(err, os.ErrNotExist) {
		return accounts.NativeConfig{}, err
	}
	if err := writeFileAtomicAt(atomicFileDestination{root: root, path: kind + ".json", mode: location.fileMode, inheritDefaultACL: location.projectACL}, []byte(content)); err != nil {
		return accounts.NativeConfig{}, err
	}
	return accounts.NativeConfig{Path: path, Exists: true, Content: content}, nil
}

func openNativeConfigRoot(base string) (*os.Root, error) {
	baseRoot, err := os.OpenRoot(base)
	if err != nil {
		return nil, err
	}
	defer baseRoot.Close()
	for _, name := range []string{".omo", filepath.Join(".omo", "agent")} {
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
	return baseRoot.OpenRoot(filepath.Join(".omo", "agent"))
}

func createNativeConfigRoot(location nativeConfigLocation) (*os.Root, error) {
	baseRoot, err := os.OpenRoot(location.base)
	if err != nil {
		return nil, err
	}
	defer baseRoot.Close()
	for _, name := range []string{".omo", filepath.Join(".omo", "agent")} {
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
	return baseRoot.OpenRoot(filepath.Join(".omo", "agent"))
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
