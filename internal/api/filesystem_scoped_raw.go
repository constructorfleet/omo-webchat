package api

import (
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"syscall"
)

// Fixed table: mime.TypeByExtension reads host files and varies by OS.
var inlineMediaTypes = map[string]string{
	".png":  "image/png",
	".jpg":  "image/jpeg",
	".jpeg": "image/jpeg",
	".gif":  "image/gif",
	".webp": "image/webp",
	".avif": "image/avif",
	".bmp":  "image/bmp",
	".ico":  "image/x-icon",
	".svg":  "image/svg+xml",
	".mp4":  "video/mp4",
	".m4v":  "video/mp4",
	".webm": "video/webm",
	".mov":  "video/quicktime",
	".ogv":  "video/ogg",
	".ogg":  "audio/ogg",
	".oga":  "audio/ogg",
	".mp3":  "audio/mpeg",
	".wav":  "audio/wav",
	".m4a":  "audio/mp4",
	".flac": "audio/flac",
}

// Blocks script in SVG and any other body opened as a top-level document.
const rawFileCSP = "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'"

// Streams a project file with Range support; only allowlisted media renders inline.
func (f fileSurface) raw(w http.ResponseWriter, r *http.Request) {
	target, err := f.open(r, r.URL.Query().Get("path"))
	if err != nil {
		f.s.writeScopedPathError(w, err)
		return
	}
	defer target.root.Close()
	info, err := target.root.Lstat(target.relative)
	if err != nil {
		f.s.writeFsError(w, err)
		return
	}
	if !info.Mode().IsRegular() {
		writeError(w, http.StatusBadRequest, "path is not a regular file")
		return
	}
	// O_NONBLOCK keeps a FIFO swapped in after Lstat from hanging the open.
	file, err := target.root.OpenFile(target.relative, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		f.s.writeFsError(w, err)
		return
	}
	defer file.Close()
	if info, err = file.Stat(); err != nil || !info.Mode().IsRegular() {
		writeError(w, http.StatusBadRequest, "path is not a regular file")
		return
	}
	name := filepath.Base(target.relative)
	setRawFileHeaders(w, name)
	http.ServeContent(w, r, name, info.ModTime(), file)
}

// setRawFileHeaders renders only allowlisted media inline, sandboxed.
func setRawFileHeaders(w http.ResponseWriter, name string) {
	contentType, inline := inlineMediaTypes[strings.ToLower(filepath.Ext(name))]
	disposition := "attachment"
	if inline {
		disposition = "inline"
	} else {
		contentType = "application/octet-stream"
	}
	header := w.Header()
	header.Set("Content-Type", contentType)
	header.Set("Content-Disposition", mime.FormatMediaType(disposition, map[string]string{"filename": name}))
	header.Set("X-Content-Type-Options", "nosniff")
	header.Set("Content-Security-Policy", rawFileCSP)
	header.Set("Cache-Control", "private, no-cache")
}
