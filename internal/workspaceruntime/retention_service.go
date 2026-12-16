package workspaceruntime

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func (s *Service) Reconcile(ctx context.Context) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.reconcileLocked(ctx)
}

func (s *Service) reconcileLocked(ctx context.Context) error {
	ids := make(map[string]struct{})
	entries, err := os.ReadDir(s.dir)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if !entry.IsDir() && filepath.Ext(entry.Name()) == ".json" {
			ids[strings.TrimSuffix(entry.Name(), ".json")] = struct{}{}
		}
	}
	retainedIDs, err := s.retentionIDs()
	if err != nil {
		return err
	}
	for _, id := range retainedIDs {
		ids[id] = struct{}{}
	}
	ordered := make([]string, 0, len(ids))
	for id := range ids {
		ordered = append(ordered, id)
	}
	sort.Strings(ordered)
	var errs []error
	for _, id := range ordered {
		if err := s.reconcileChatLocked(ctx, id); err != nil {
			errs = append(errs, fmt.Errorf("reconcile runtime %s: %w", id, err))
		}
	}
	return errors.Join(errs...)
}

func (s *Service) reconcileChatLocked(ctx context.Context, id string) error {
	manifests, err := s.retentionEntries(id)
	if err != nil {
		return err
	}
	active, hasActive, err := s.readActive(id)
	if err != nil {
		return err
	}
	for _, manifest := range manifests {
		switch manifest.State.Phase {
		case "retiring":
			state, err := s.backend.Lifecycle(ctx, manifest.Record, privproto.RuntimeGitRetired, manifest.State)
			if err != nil {
				return errors.Join(ErrRetained, err)
			}
			if state.Phase != "retired" && state.Phase != "expired" {
				return ErrRetained
			}
			manifest.State = state
			if err := s.saveRetention(manifest); err != nil {
				return err
			}
		case "expiring":
			state, err := s.backend.Lifecycle(ctx, manifest.Record, privproto.RuntimeGitExpire, manifest.State)
			if err != nil {
				return errors.Join(ErrRetained, err)
			}
			manifest.State = state
			if err := s.saveRetention(manifest); err != nil {
				return err
			}
		case "retired", "expired":
		default:
			return ErrIdentityChanged
		}
		if hasActive && sameGeneration(active, manifest.Record) {
			state, err := s.backend.Lifecycle(ctx, manifest.Record, privproto.RuntimeGitRetired, manifest.State)
			if err != nil {
				return errors.Join(ErrRetained, err)
			}
			manifest.State = state
			if err := s.saveRetention(manifest); err != nil {
				return err
			}
			if err := s.removeActive(id, manifest.Record); err != nil {
				return err
			}
			hasActive = false
		}
	}
	return nil
}

func (s *Service) retentionIDs() ([]string, error) {
	entries, err := os.ReadDir(filepath.Join(s.dir, "retained"))
	if errors.Is(err, os.ErrNotExist) {
		return []string{}, nil
	}
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() && identifier.MatchString(entry.Name()) {
			ids = append(ids, entry.Name())
		}
	}
	return ids, nil
}

func (s *Service) readActive(id string) (Record, bool, error) {
	raw, err := os.ReadFile(filepath.Join(s.dir, id+".json"))
	if errors.Is(err, os.ErrNotExist) {
		return Record{}, false, nil
	}
	if err != nil {
		return Record{}, false, err
	}
	var record Record
	if err := json.Unmarshal(raw, &record); err != nil {
		return Record{}, false, fmt.Errorf("decode runtime registry %s: %w", id, err)
	}
	if err := record.Validate(); err != nil || filepath.Base(id+".json") != registryIDFor(record)+".json" {
		return Record{}, false, errors.Join(ErrIdentityChanged, err)
	}
	return record, true, nil
}

func sameGeneration(left, right Record) bool {
	return left.Profile.Generation == right.Profile.Generation && left.Profile == right.Profile && left.Identity == right.Identity
}

func (s *Service) removeActive(id string, expected Record) error {
	path := filepath.Join(s.dir, id+".json")
	active, ok, err := s.readActive(id)
	if err != nil {
		return err
	}
	if !ok {
		return nil
	}
	if !sameGeneration(active, expected) {
		return ErrIdentityChanged
	}
	return os.Remove(path)
}

func (s *Service) Sweep(ctx context.Context) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	var errs []error
	if err := s.reconcileLocked(ctx); err != nil {
		errs = append(errs, err)
	}
	now := s.now().UTC()
	ids, err := s.retentionIDs()
	if err != nil {
		return errors.Join(append(errs, err)...)
	}
	for _, id := range ids {
		manifests, err := s.retentionEntries(id)
		if err != nil {
			errs = append(errs, err)
			continue
		}
		for _, manifest := range manifests {
			if manifest.State.Phase != "retired" || now.Before(manifest.State.RetainUntil) {
				continue
			}
			manifest.State.Phase = "expiring"
			if err := s.saveRetention(manifest); err != nil {
				errs = append(errs, err)
				continue
			}
			state, err := s.backend.Lifecycle(ctx, manifest.Record, privproto.RuntimeGitExpire, manifest.State)
			if err != nil {
				errs = append(errs, fmt.Errorf("expire retained artifacts %s: %w", manifest.Record.Profile.Generation, err))
				continue
			}
			manifest.State = state
			if err := s.saveRetention(manifest); err != nil {
				errs = append(errs, err)
			}
		}
	}
	return errors.Join(errs...)
}

func (s *Service) MarkOutcome(ctx context.Context, chatID, ownerKey, outcome, expectedRevision string, chatHasActiveWork func(string) bool) error {
	if !identifier.MatchString(chatID) || !identifier.MatchString(ownerKey) || expectedRevision == "" ||
		(outcome != "failed" && outcome != "abandoned") || chatHasActiveWork == nil {
		return ErrInvalid
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	id := registryID("isolated", ownerKey, chatID)
	record, err := s.lookup(id, chatID)
	if err != nil {
		return err
	}
	if record.Status != Ready || record.Profile.Mode != "isolated" || record.Outcome != "" || chatHasActiveWork(chatID) {
		return ErrRetained
	}
	raw, err := os.ReadFile(filepath.Join(s.dir, id+".json"))
	if err != nil {
		return err
	}
	state, err := s.backend.Lifecycle(ctx, record, privproto.RuntimeGitObserve, privproto.RuntimeGitState{})
	if err != nil {
		return err
	}
	if !state.Clean || retentionRevision(raw, state) != expectedRevision {
		return ErrIdentityChanged
	}
	now := s.now().UTC()
	record.Outcome, record.OutcomeAt, record.UpdatedAt = outcome, now, now
	return s.save(record)
}

func reviewEligibility(record Record, state privproto.RuntimeGitState, active bool, now time.Time) (bool, time.Time) {
	if record.Outcome == "" || record.OutcomeAt.IsZero() {
		return false, time.Time{}
	}
	reviewAfter := record.OutcomeAt.Add(cleanReviewRetention)
	return !active && state.Clean && !now.Before(reviewAfter), reviewAfter
}
