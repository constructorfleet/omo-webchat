package api

import (
	"bytes"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
)

func deleteFile(t *testing.T, s *Server, path string) *httptest.ResponseRecorder {
	t.Helper()
	recorder := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodDelete, "/api/fs/delete?path="+path, nil)
	s.handleDeleteFile(recorder, req)
	return recorder
}

func TestHandleDeleteFileRemovesFileInsideRoot(t *testing.T) {
	s, root := newWriteTestServer(t)
	target := filepath.Join(root, "notes.txt")
	if err := os.WriteFile(target, []byte("gone"), 0o644); err != nil {
		t.Fatalf("creating target file: %v", err)
	}

	recorder := deleteFile(t, s, "notes.txt")

	if recorder.Code != http.StatusNoContent {
		t.Fatalf("status = %d, want %d: %s", recorder.Code, http.StatusNoContent, recorder.Body.String())
	}
	if _, err := os.Stat(target); !os.IsNotExist(err) {
		t.Fatalf("file still present after delete: %v", err)
	}
}

func TestHandleDeleteFileMapsMissingFileToNotFound(t *testing.T) {
	s, _ := newWriteTestServer(t)

	recorder := deleteFile(t, s, "missing.txt")

	if recorder.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want %d: %s", recorder.Code, http.StatusNotFound, recorder.Body.String())
	}
}

func TestHandleDeleteFileRefusesDirectories(t *testing.T) {
	s, root := newWriteTestServer(t)
	if err := os.Mkdir(filepath.Join(root, "folder"), 0o755); err != nil {
		t.Fatalf("creating directory: %v", err)
	}

	recorder := deleteFile(t, s, "folder")

	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d: %s", recorder.Code, http.StatusBadRequest, recorder.Body.String())
	}
	if info, err := os.Stat(filepath.Join(root, "folder")); err != nil || !info.IsDir() {
		t.Fatalf("directory removed or unreadable: %v", err)
	}
}

func TestHandleDeleteFileRejectsPathsOutsideRoot(t *testing.T) {
	s, root := newWriteTestServer(t)
	outside := filepath.Dir(root)
	escapee := filepath.Join(outside, "escape.txt")
	if err := os.WriteFile(escapee, []byte("kept"), 0o644); err != nil {
		t.Fatalf("creating outside file: %v", err)
	}

	recorder := deleteFile(t, s, "../escape.txt")

	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d: %s", recorder.Code, http.StatusBadRequest, recorder.Body.String())
	}
	if _, err := os.Stat(escapee); err != nil {
		t.Fatalf("outside file removed: %v", err)
	}
}

func TestHandleUploadWritesIntoRequestedDirectory(t *testing.T) {
	s, root := newWriteTestServer(t)
	if err := os.Mkdir(filepath.Join(root, "assets"), 0o755); err != nil {
		t.Fatalf("creating directory: %v", err)
	}
	s.cfg.MultiUser = false

	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	if err := writer.WriteField("path", "assets"); err != nil {
		t.Fatalf("writing path field: %v", err)
	}
	part, err := writer.CreateFormFile("files", "logo.svg")
	if err != nil {
		t.Fatalf("creating form file: %v", err)
	}
	if _, err := io.Copy(part, bytes.NewReader([]byte("<svg/>"))); err != nil {
		t.Fatalf("copying upload: %v", err)
	}
	if err := writer.Close(); err != nil {
		t.Fatalf("closing writer: %v", err)
	}

	recorder := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/workspaces/ws/chats/tm/upload", &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	req = req.WithContext(withProject(req.Context(), projectAccess{workspace: cursorstore.Workspace{ID: "ws", Path: root}}))
	s.handleUpload(recorder, req)

	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d: %s", recorder.Code, http.StatusOK, recorder.Body.String())
	}
	if _, err := os.Stat(filepath.Join(root, "assets", "logo.svg")); err != nil {
		t.Fatalf("uploaded file not in requested directory: %v", err)
	}
	if _, err := os.Stat(filepath.Join(root, "logo.svg")); !os.IsNotExist(err) {
		t.Fatalf("uploaded file also present at the workspace root")
	}
}
