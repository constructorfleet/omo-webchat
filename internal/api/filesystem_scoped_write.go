package api

import (
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
)

func (f fileSurface) write(w http.ResponseWriter, r *http.Request) {
	target, err := f.open(r, r.URL.Query().Get("path"))
	if err != nil {
		f.s.writeScopedPathError(w, err)
		return
	}
	defer target.root.Close()
	r.Body = http.MaxBytesReader(w, r.Body, 6*maxWriteBytes+4096)
	var request struct {
		Content string `json:"content"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			writeError(w, http.StatusRequestEntityTooLarge, "content too large to save")
			return
		}
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if len(request.Content) > maxWriteBytes {
		writeError(w, http.StatusRequestEntityTooLarge, "content too large to save")
		return
	}
	parent, err := target.root.OpenRoot(filepath.Dir(target.relative))
	if err != nil {
		f.s.writeFsError(w, err)
		return
	}
	defer parent.Close()
	leaf := filepath.Base(target.relative)
	mode := f.s.newFileMode()
	if info, err := parent.Stat(leaf); err == nil {
		mode = info.Mode().Perm()
	} else if !errors.Is(err, os.ErrNotExist) {
		f.s.writeFsError(w, err)
		return
	}
	if err := writeFileAtomicAt(atomicFileDestination{
		root: parent, path: leaf, mode: mode, inheritDefaultACL: f.s.cfg != nil && f.s.cfg.MultiUser,
	}, []byte(request.Content)); err != nil {
		f.s.writeFsError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (f fileSurface) mkdir(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Path string `json:"path"`
		Name string `json:"name"`
	}
	if err := decodeJSON(r, &request); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	parent, err := f.open(r, request.Path)
	if err != nil {
		f.s.writeScopedPathError(w, err)
		return
	}
	defer parent.root.Close()
	leaf, err := newLeafName(request.Name)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	relative := filepath.Join(parent.relative, leaf)
	if !parent.private && privateFilesystemPath(filepath.Join(parent.base, relative)) {
		f.s.writeFsError(w, fs.ErrPermission)
		return
	}
	mode := f.s.newDirectoryMode()
	if err := parent.root.Mkdir(relative, mode); err != nil {
		switch {
		case errors.Is(err, os.ErrExist):
			writeError(w, http.StatusConflict, "directory already exists")
		case errors.Is(err, os.ErrNotExist):
			writeError(w, http.StatusNotFound, "parent directory not found")
		default:
			f.s.writeFsError(w, err)
		}
		return
	}
	path := filepath.Join(parent.base, relative)
	if chatFrom(r.Context()).ID != "" {
		path = relative
	}
	writeJSON(w, http.StatusCreated, map[string]string{"path": path})
}

// remove deletes a file, a symlink itself, or a whole directory; the
// surface root itself is never removable.
func (f fileSurface) remove(w http.ResponseWriter, r *http.Request) {
	target, err := f.open(r, r.URL.Query().Get("path"))
	if err != nil {
		f.s.writeScopedPathError(w, err)
		return
	}
	defer target.root.Close()
	if target.relative == "." {
		writeError(w, http.StatusBadRequest, "the root cannot be deleted")
		return
	}
	if _, err := target.root.Lstat(target.relative); err != nil {
		f.s.writeFsError(w, err)
		return
	}
	if err := target.root.RemoveAll(target.relative); err != nil {
		f.s.writeFsError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func saveUploadScoped(scope scopedFS, header *multipart.FileHeader, mode os.FileMode) error {
	root := scope.root
	source, err := header.Open()
	if err != nil {
		return err
	}
	defer source.Close()
	name := filepath.Base(filepath.Clean(header.Filename))
	if name == "" || name == "." || name == ".." {
		return errors.New("invalid filename")
	}
	if !scope.private && privateFilesystemPath(filepath.Join(root.Name(), name)) {
		return fs.ErrPermission
	}
	target, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode)
	if errors.Is(err, os.ErrExist) {
		target, err = root.OpenFile(name, os.O_WRONLY|os.O_TRUNC, mode)
	}
	if err != nil {
		if target != nil {
			return errors.Join(err, target.Close())
		}
		return err
	}
	return copyAndCloseUpload(target, source)
}

func copyAndCloseUpload(target io.WriteCloser, source io.Reader) error {
	_, copyErr := io.Copy(target, source)
	return errors.Join(copyErr, target.Close())
}
