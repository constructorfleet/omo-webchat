package defaults

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"

	"github.com/DevNewbie1826/omo-webchat/internal/atomicfile"
	"github.com/DevNewbie1826/omo-webchat/internal/omoconfig"
)

const fileName = "default-omo-config.json"

var (
	ErrConflict = errors.New("default OmO config revision conflict")
	ErrInvalid  = errors.New("invalid default OmO config")
)

type Config struct {
	Exists   bool   `json:"exists"`
	Content  string `json:"content"`
	Revision string `json:"revision"`
}

type fileState struct {
	Content string `json:"content"`
}

type Store struct {
	dir string
	mu  sync.Mutex
}

func NewStore(dir string) (*Store, error) {
	if dir == "" {
		return nil, fmt.Errorf("default OmO config: empty state directory")
	}
	return &Store{dir: dir}, nil
}

func (s *Store) Dir() string { return s.dir }

func (s *Store) Get() (Config, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.getLocked()
}

func (s *Store) Set(content, expectedRevision string) (Config, error) {
	if err := omoconfig.ValidateSchema([]byte(content)); err != nil {
		return Config{}, fmt.Errorf("%w: %v", ErrInvalid, err)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	current, err := s.getLocked()
	if err != nil {
		return Config{}, err
	}
	if current.Revision != expectedRevision {
		return Config{}, ErrConflict
	}
	if err := atomicfile.WriteJSON(filepath.Join(s.dir, fileName), fileState{Content: content}, 0o600); err != nil {
		return Config{}, fmt.Errorf("persisting default OmO config: %w", err)
	}
	return Config{Exists: true, Content: content, Revision: revisionOf(content)}, nil
}

func (s *Store) Delete(expectedRevision string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	current, err := s.getLocked()
	if err != nil {
		return err
	}
	if !current.Exists || current.Revision != expectedRevision {
		return ErrConflict
	}
	if err := os.Remove(filepath.Join(s.dir, fileName)); err != nil {
		return fmt.Errorf("removing default OmO config: %w", err)
	}
	return nil
}

func (s *Store) getLocked() (Config, error) {
	raw, err := os.ReadFile(filepath.Join(s.dir, fileName))
	if errors.Is(err, os.ErrNotExist) {
		return Config{}, nil
	}
	if err != nil {
		return Config{}, fmt.Errorf("reading default OmO config: %w", err)
	}
	var state fileState
	if err := json.Unmarshal(raw, &state); err != nil {
		return Config{}, fmt.Errorf("decoding default OmO config: %w", err)
	}
	return Config{Exists: true, Content: state.Content, Revision: revisionOf(state.Content)}, nil
}

func revisionOf(content string) string {
	sum := sha256.Sum256([]byte(content))
	return hex.EncodeToString(sum[:])
}
