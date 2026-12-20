//go:build runtimeqa

package api

import (
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

func (q *primaryQA) diagnostics() {
	files := []string{}
	err := filepath.WalkDir(q.root, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		rel, err := filepath.Rel(q.root, path)
		if err != nil {
			return err
		}
		if entry.IsDir() {
			if strings.Contains(rel, "/runtime/") {
				return fs.SkipDir
			}
			return nil
		}
		files = append(files, rel)
		if strings.HasSuffix(path, ".log") || strings.HasSuffix(path, ".jsonl") {
			raw, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			qaPut(q.t, filepath.Join(q.evidence, "startup", rel), string(raw))
		}
		return nil
	})
	if err != nil {
		q.t.Errorf("capture startup: %v", err)
	}
	qaJSON(q.t, filepath.Join(q.evidence, "startup-files.json"), files)
}
