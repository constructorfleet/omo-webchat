package toolauth

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"sync"
	"time"
)

type flowEntry struct {
	id      FlowID
	userID  string
	tool    ToolID
	flow    Flow
	expires time.Time
}

type FlowStore struct {
	mu      sync.Mutex
	now     func() time.Time
	ttl     time.Duration
	entries map[FlowID]flowEntry
	active  map[string]FlowID
}

func NewFlowStore(now func() time.Time, ttl time.Duration) *FlowStore {
	if now == nil {
		now = time.Now
	}
	if ttl <= 0 {
		ttl = 15 * time.Minute
	}
	return &FlowStore{
		now: now, ttl: ttl,
		entries: make(map[FlowID]flowEntry),
		active:  make(map[string]FlowID),
	}
}

func (store *FlowStore) Busy(userID string, tool ToolID) bool {
	store.mu.Lock()
	defer store.mu.Unlock()
	store.expireLocked()
	store.releaseDoneLocked()
	_, exists := store.active[activeFlowKey(userID, tool)]
	return exists
}

func (store *FlowStore) Add(userID string, tool ToolID, flow Flow) (FlowID, time.Time, error) {
	store.mu.Lock()
	store.expireLocked()
	store.releaseDoneLocked()
	key := activeFlowKey(userID, tool)
	if _, exists := store.active[key]; exists {
		store.mu.Unlock()
		return "", time.Time{}, ErrFlowBusy
	}
	id, err := newFlowID()
	if err != nil {
		store.mu.Unlock()
		return "", time.Time{}, err
	}
	entry := flowEntry{id: id, userID: userID, tool: tool, flow: flow, expires: store.now().Add(store.ttl)}
	store.entries[id] = entry
	store.active[key] = id
	store.mu.Unlock()
	go func() {
		<-flow.Done()
		store.markDone(id)
	}()
	return id, entry.expires, nil
}

func (store *FlowStore) Get(userID string, tool ToolID, id FlowID) (Flow, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	entry, ok := store.entries[id]
	if !ok || entry.userID != userID || entry.tool != tool {
		return nil, ErrNotFound
	}
	if !store.now().Before(entry.expires) {
		_ = entry.flow.Cancel(context.Background())
		delete(store.entries, id)
		store.releaseActiveLocked(entry)
		return nil, ErrFlowExpired
	}
	store.expireLocked()
	return entry.flow, nil
}

func (store *FlowStore) Remove(userID string, tool ToolID, id FlowID) {
	store.mu.Lock()
	defer store.mu.Unlock()
	entry, ok := store.entries[id]
	if !ok || entry.userID != userID || entry.tool != tool {
		return
	}
	delete(store.entries, id)
	store.releaseActiveLocked(entry)
}

func (store *FlowStore) expireLocked() {
	now := store.now()
	for id, entry := range store.entries {
		if !now.Before(entry.expires) {
			_ = entry.flow.Cancel(context.Background())
			delete(store.entries, id)
			store.releaseActiveLocked(entry)
		}
	}
}

func (store *FlowStore) releaseDoneLocked() {
	for _, entry := range store.entries {
		select {
		case <-entry.flow.Done():
			store.releaseActiveLocked(entry)
		default:
		}
	}
}

func (store *FlowStore) markDone(id FlowID) {
	store.mu.Lock()
	defer store.mu.Unlock()
	entry, ok := store.entries[id]
	if ok {
		store.releaseActiveLocked(entry)
	}
}

func (store *FlowStore) releaseActiveLocked(entry flowEntry) {
	key := activeFlowKey(entry.userID, entry.tool)
	if store.active[key] == entry.id {
		delete(store.active, key)
	}
}

func activeFlowKey(userID string, tool ToolID) string {
	return userID + "\x00" + string(tool)
}

func newFlowID() (FlowID, error) {
	var raw [16]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", errors.Join(ErrExternal, err)
	}
	return FlowID(hex.EncodeToString(raw[:])), nil
}
