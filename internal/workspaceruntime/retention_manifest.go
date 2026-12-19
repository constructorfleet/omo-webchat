package workspaceruntime

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/atomicfile"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

const (
	retentionManifestVersion = 1
	evidenceScriptRetention  = 7 * 24 * time.Hour
	cleanReviewRetention     = 30 * 24 * time.Hour
)

type retentionManifest struct {
	Version int                       `json:"version"`
	Record  Record                    `json:"record"`
	State   privproto.RuntimeGitState `json:"state"`
}

func (s *Service) retentionDirectory(registryID string) string {
	return filepath.Join(s.dir, "retained", registryID)
}

func (s *Service) retentionPath(registryID, generation string) string {
	return filepath.Join(s.retentionDirectory(registryID), generation+".json")
}

func (s *Service) saveRetention(manifest retentionManifest) error {
	if err := manifest.validate(); err != nil {
		return err
	}
	id := registryID(manifest.Record.Profile.Mode, manifest.Record.OwnerKey, manifest.Record.Profile.ChatID)
	if err := os.MkdirAll(s.retentionDirectory(id), 0o700); err != nil {
		return fmt.Errorf("create retained runtime registry: %w", err)
	}
	return atomicfile.WriteJSON(s.retentionPath(id, manifest.Record.Profile.Generation), manifest, 0o600)
}

func (m retentionManifest) validate() error {
	if m.Version != retentionManifestVersion || m.Record.Validate() != nil ||
		!identifier.MatchString(m.State.Operation) || m.State.Identity != m.Record.Identity ||
		!m.State.Namespace.Valid() || m.State.Bytes < 0 {
		return ErrIdentityChanged
	}
	switch m.State.Phase {
	case "retiring":
		if m.State.RetiredAt.IsZero() || !m.State.RetainUntil.Equal(m.State.RetiredAt.Add(evidenceScriptRetention)) {
			return ErrIdentityChanged
		}
	case "retired", "expiring":
		if m.State.RetiredAt.IsZero() || !m.State.RetainUntil.Equal(m.State.RetiredAt.Add(evidenceScriptRetention)) {
			return ErrIdentityChanged
		}
	case "expired":
		if m.State.RetiredAt.IsZero() || !m.State.RetainUntil.Equal(m.State.RetiredAt.Add(evidenceScriptRetention)) ||
			m.State.Evidence || m.State.Scripts || m.State.Bytes != 0 || m.State.Artifacts != "" {
			return ErrIdentityChanged
		}
	default:
		return ErrIdentityChanged
	}
	return nil
}

func (s *Service) retentionEntries(registryID string) ([]retentionManifest, error) {
	dir := s.retentionDirectory(registryID)
	entries, err := os.ReadDir(dir)
	if errors.Is(err, os.ErrNotExist) {
		return []retentionManifest{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read retained runtime registry: %w", err)
	}
	manifests := make([]retentionManifest, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() || filepath.Ext(entry.Name()) != ".json" {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(dir, entry.Name()))
		if err != nil {
			return nil, fmt.Errorf("read retained runtime record %s: %w", entry.Name(), err)
		}
		var manifest retentionManifest
		if err := json.Unmarshal(raw, &manifest); err != nil {
			return nil, fmt.Errorf("decode retained runtime record %s: %w", entry.Name(), err)
		}
		if err := manifest.validate(); err != nil {
			return nil, fmt.Errorf("validate retained runtime record %s: %w", entry.Name(), err)
		}
		if filepath.Base(entry.Name()) != manifest.Record.Profile.Generation+".json" || registryID != registryIDFor(manifest.Record) {
			return nil, fmt.Errorf("%w: retained runtime record %s identity mismatch", ErrIdentityChanged, entry.Name())
		}
		manifests = append(manifests, manifest)
	}
	return manifests, nil
}

func (s *Service) latestRetired(registryID string) (retentionManifest, bool, error) {
	manifests, err := s.retentionEntries(registryID)
	if err != nil {
		return retentionManifest{}, false, err
	}
	sort.Slice(manifests, func(i, j int) bool {
		if manifests[i].State.RetiredAt.Equal(manifests[j].State.RetiredAt) {
			return manifests[i].Record.Profile.Generation > manifests[j].Record.Profile.Generation
		}
		return manifests[i].State.RetiredAt.After(manifests[j].State.RetiredAt)
	})
	for _, manifest := range manifests {
		if manifest.State.Phase == "retired" || manifest.State.Phase == "expired" {
			return manifest, true, nil
		}
	}
	return retentionManifest{}, false, nil
}

func retentionRevision(raw []byte, state privproto.RuntimeGitState) string {
	snapshot, err := json.Marshal(struct {
		Registry string                    `json:"registry"`
		State    privproto.RuntimeGitState `json:"state"`
	}{Registry: string(raw), State: state})
	if err != nil {
		return revision(raw)
	}
	return revision(snapshot)
}

func registryIDFor(record Record) string {
	return registryID(record.Profile.Mode, record.OwnerKey, record.Profile.ChatID)
}
