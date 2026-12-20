package workspaceruntime

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/atomicfile"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

// Service serializes registry and common-directory mutations. One server owns
// this registry; the privileged backend separately serializes supervisor work.
type Service struct {
	mu      sync.Mutex
	dir     string
	backend Backend
	now     func() time.Time
}

// ServiceOption configures an optional Service dependency.
type ServiceOption func(*Service)

// WithClock supplies the time source used for durable lifecycle timestamps.
func WithClock(now func() time.Time) ServiceOption {
	return func(service *Service) {
		if now != nil {
			service.now = now
		}
	}
}

func New(registryDir string, backend Backend, options ...ServiceOption) *Service {
	service := &Service{dir: registryDir, backend: backend, now: time.Now}
	for _, option := range options {
		option(service)
	}
	return service
}
func (s *Service) RegistryDir() string { return s.dir }

// Lookup reads an atomic published registration, including failed/preparing
// records. It takes no mutation lock so backend admission can inspect it.
func (s *Service) Lookup(chatID string) (Record, error) {
	if !identifier.MatchString(chatID) {
		return Record{}, ErrInvalid
	}
	return s.lookup(registryID("isolated", "", chatID), chatID)
}

func (s *Service) lookup(registryID, chatID string) (Record, error) {
	raw, err := os.ReadFile(filepath.Join(s.dir, registryID+".json"))
	if err != nil {
		return Record{}, err
	}
	var record Record
	if err := json.Unmarshal(raw, &record); err != nil {
		return Record{}, fmt.Errorf("runtime registry: %w", err)
	}
	if err := record.Validate(); err != nil || record.Profile.ChatID != chatID {
		return Record{}, ErrIdentityChanged
	}
	return record, nil
}

func (s *Service) Ensure(ctx context.Context, req Request) (Record, error) {
	switch req.Mode {
	case "", "isolated":
		req.Mode = "isolated"
	case "shared":
	default:
		return Record{}, ErrInvalid
	}
	if err := req.validate(); err != nil {
		return Record{}, err
	}
	if !platformSupported() {
		return Record{}, ErrUnsupported
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	registryID := registryID(req.Mode, req.OwnerKey, req.ChatID)
	if err := s.reconcileChatLocked(ctx, registryID); err != nil {
		return Record{}, err
	}
	record, err := s.lookup(registryID, req.ChatID)
	if err == nil {
		if record.Owner != req.Owner || record.OwnerKey != req.OwnerKey || record.AgentDir != req.AgentDir || record.Profile.WorkspaceID != req.WorkspaceID || record.Profile.WorkspaceRoot != req.WorkspaceRoot {
			return Record{}, ErrIdentityChanged
		}
		if record.Status != Ready {
			return Record{}, fmt.Errorf("%w: %s", ErrRetained, record.Failure)
		}
		actual, err := s.backend.Inspect(ctx, record)
		if err != nil {
			return Record{}, err
		}
		if actual != record.Identity {
			return Record{}, ErrIdentityChanged
		}
		return record, nil
	}
	if !errors.Is(err, os.ErrNotExist) {
		return Record{}, err
	}
	source, err := directoryIdentity(req.WorkspaceRoot)
	if err != nil {
		return Record{}, err
	}
	generation := rand.Text()
	chatRoot := filepath.Join(req.WorkspaceRoot, ".omo", "webchat-runtime", "v1", req.OwnerKey, req.ChatID)
	now := s.now().UTC()
	var reuse *privproto.RuntimeReuse
	retired, hasRetired, err := s.latestRetired(registryID)
	if err != nil {
		return Record{}, err
	}
	if hasRetired {
		prior := retired.Record
		if prior.Owner != req.Owner || prior.OwnerKey != req.OwnerKey || prior.AgentDir != req.AgentDir ||
			prior.Profile.WorkspaceID != req.WorkspaceID || prior.Profile.WorkspaceRoot != req.WorkspaceRoot ||
			retired.State.Identity.Source != source {
			return Record{}, ErrIdentityChanged
		}
		reuse = &privproto.RuntimeReuse{
			Generation: prior.Profile.Generation,
			Operation:  retired.State.Operation,
			Namespace:  retired.State.Namespace,
		}
	}
	record = Record{Owner: req.Owner, OwnerKey: req.OwnerKey, AgentDir: req.AgentDir, Backend: "git-worktree-v1", Status: Preparing, Identity: Identity{Source: source}, CreatedAt: now, UpdatedAt: now, Reuse: reuse, Profile: Profile{
		Version: 1, WorkspaceID: req.WorkspaceID, WorkspaceRoot: req.WorkspaceRoot, ChatID: req.ChatID, Generation: generation, Mode: req.Mode,
		ArtifactRoot: filepath.Join(chatRoot, "generations", generation), TaskStateRoot: filepath.Join(chatRoot, "state"), DurableSessionDir: filepath.Join(req.AgentDir, "sessions", "webchat-private", req.OwnerKey, req.ChatID),
	}}
	if err := os.MkdirAll(s.dir, 0o700); err != nil {
		return Record{}, err
	}
	if err := s.save(record); err != nil {
		return Record{}, err
	}
	identity, err := s.backend.Create(ctx, record)
	if err != nil {
		record.Status, record.Failure, record.UpdatedAt = Failed, err.Error(), s.now().UTC()
		return Record{}, errors.Join(err, s.save(record))
	}
	record.Identity, record.Status, record.UpdatedAt, record.Reuse = identity, Ready, s.now().UTC(), nil
	if err := s.save(record); err != nil {
		return Record{}, err
	}
	return record, nil
}

func (s *Service) save(record Record) error {
	return atomicfile.WriteJSON(filepath.Join(s.dir, registryID(record.Profile.Mode, record.OwnerKey, record.Profile.ChatID)+".json"), record, 0o600)
}

// Retained inventories registered work through the backend that owns its files.
func (s *Service) Retained(ctx context.Context, owner string, chatHasActiveWork func(string) bool) ([]RetainedWork, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	entries, err := os.ReadDir(s.dir)
	if errors.Is(err, os.ErrNotExist) {
		return []RetainedWork{}, nil
	}
	if err != nil {
		return nil, err
	}
	retained := make([]RetainedWork, 0)
	activeGenerations := make(map[string]struct{})
	now := s.now().UTC()
	for _, entry := range entries {
		if entry.IsDir() || filepath.Ext(entry.Name()) != ".json" {
			continue
		}
		id := strings.TrimSuffix(entry.Name(), ".json")
		reconcileErr := s.reconcileChatLocked(ctx, id)
		raw, err := os.ReadFile(filepath.Join(s.dir, entry.Name()))
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		var record Record
		if err := json.Unmarshal(raw, &record); err != nil {
			return nil, fmt.Errorf("runtime registry %s: %w", entry.Name(), err)
		}
		if err := record.Validate(); err != nil || filepath.Base(entry.Name()) != registryID(record.Profile.Mode, record.OwnerKey, record.Profile.ChatID)+".json" {
			return nil, fmt.Errorf("%w: malformed registry entry %s", ErrIdentityChanged, entry.Name())
		}
		if record.Owner != owner {
			continue
		}
		item := RetainedWork{Record: record, Revision: revision(raw)}
		item.Active = chatHasActiveWork == nil || chatHasActiveWork(record.Profile.ChatID)
		activeGenerations[registryIDFor(record)+"\x00"+record.Profile.Generation] = struct{}{}
		manifests, manifestErr := s.retentionEntries(id)
		if manifestErr != nil {
			item.Reason = "runtime lifecycle manifest could not be verified"
			retained = append(retained, item)
			continue
		}
		pending, hasGenerationManifest := false, false
		for _, manifest := range manifests {
			if manifest.Record.Profile.Generation == record.Profile.Generation {
				hasGenerationManifest = true
				if manifest.State.Phase != "retired" && manifest.State.Phase != "expired" {
					pending = true
				}
			}
		}
		if pending || (reconcileErr != nil && hasGenerationManifest) {
			item.Reason = "runtime lifecycle operation requires reconciliation"
			retained = append(retained, item)
			continue
		}
		switch {
		case record.Status != Ready:
			item.Reason = "runtime generation is not ready"
		case record.Profile.Mode == "shared":
			item.Reason = "shared workspace state is not disposable through isolated cleanup"
		default:
			state, inspectErr := s.backend.Lifecycle(ctx, record, privproto.RuntimeGitObserve, privproto.RuntimeGitState{})
			if inspectErr != nil {
				item.Reason = "runtime identity or filesystem inspection failed"
			} else {
				item.Revision = retentionRevision(raw, state)
				item.Bytes = state.Bytes
				item.CleanupSafe = state.Clean
				item.ReviewEligible, item.ReviewAfter = reviewEligibility(record, state, item.Active, now)
				switch {
				case !state.Clean:
					item.Reason = state.Reason
				case chatHasActiveWork == nil:
					item.Reason = "session liveness could not be verified"
				case item.Active:
					item.Reason = "active session requires explicit discard"
				default:
					item.Eligible = true
					item.Reason = "clean terminal generation at baseline"
				}
			}
		}
		retained = append(retained, item)
	}
	ids, err := s.retentionIDs()
	if err != nil {
		return nil, err
	}
	for _, id := range ids {
		manifests, err := s.retentionEntries(id)
		if err != nil {
			return nil, err
		}
		for _, manifest := range manifests {
			record, state := manifest.Record, manifest.State
			if record.Owner != owner {
				continue
			}
			if _, active := activeGenerations[id+"\x00"+record.Profile.Generation]; active {
				continue
			}
			if state.Phase == "expired" || (!state.Evidence && !state.Scripts && state.Phase == "retired") {
				continue
			}
			raw, err := json.Marshal(manifest)
			if err != nil {
				return nil, err
			}
			item := RetainedWork{
				Record: record, Revision: revision(raw), Retired: true,
				RetainUntil: state.RetainUntil, Bytes: state.Bytes,
				Reason: "retained evidence and scripts require expiry verification",
			}
			switch state.Phase {
			case "retired":
				verified, verifyErr := s.backend.Lifecycle(ctx, record, privproto.RuntimeGitRetired, state)
				if verifyErr != nil {
					item.Reason = "retained artifacts changed or could not be verified"
				} else {
					item.Bytes = verified.Bytes
					if now.Before(verified.RetainUntil) {
						item.Reason = "evidence and scripts are retained until expiry"
					} else {
						item.Reason = "retained evidence and scripts are awaiting expiry"
					}
				}
			case "retiring":
				item.Reason = "generation retirement requires reconciliation"
			case "expiring":
				item.Reason = "artifact expiry requires reconciliation"
			default:
				item.Reason = "retained generation has an unknown lifecycle state"
			}
			retained = append(retained, item)
		}
	}
	return retained, nil
}

// Cleanup removes only a clean generation whose confirmation revision still
// matches the preview. Callers must stop/quiesce the session before invoking.
func (s *Service) Cleanup(ctx context.Context, chatID, ownerKey, expectedRevision string) error {
	if !identifier.MatchString(chatID) || !identifier.MatchString(ownerKey) || expectedRevision == "" {
		return ErrInvalid
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	id := registryID("isolated", ownerKey, chatID)
	if err := s.reconcileChatLocked(ctx, id); err != nil {
		return err
	}
	record, err := s.lookup(id, chatID)
	if err != nil {
		return err
	}
	raw, err := os.ReadFile(filepath.Join(s.dir, id+".json"))
	if err != nil {
		return err
	}
	if record.Status != Ready {
		return ErrRetained
	}
	state, err := s.backend.Lifecycle(ctx, record, privproto.RuntimeGitObserve, privproto.RuntimeGitState{})
	if err != nil {
		return errors.Join(ErrIdentityChanged, err)
	}
	if retentionRevision(raw, state) != expectedRevision {
		return ErrIdentityChanged
	}
	if !state.Clean {
		return ErrRetained
	}
	state.Operation = rand.Text()
	state.RetiredAt = s.now().UTC()
	state.RetainUntil = state.RetiredAt.Add(evidenceScriptRetention)
	manifest := retentionManifest{Version: retentionManifestVersion, Record: record, State: state}
	manifest.State.Phase = "retiring"
	if err := s.saveRetention(manifest); err != nil {
		return err
	}
	requestState := state
	requestState.Phase = ""
	retired, err := s.backend.Lifecycle(ctx, record, privproto.RuntimeGitRetire, requestState)
	if err != nil {
		return err
	}
	manifest.State = retired
	if err := s.saveRetention(manifest); err != nil {
		return err
	}
	return s.removeActive(id, record)
}

func revision(raw []byte) string {
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])
}

func registryID(mode, ownerKey, chatID string) string {
	if mode != "shared" {
		return chatID
	}
	digest := sha256.Sum256([]byte(ownerKey + "\x00" + chatID))
	return "shared-" + hex.EncodeToString(digest[:])
}
