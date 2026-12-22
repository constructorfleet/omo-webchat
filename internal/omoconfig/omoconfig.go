// Package omoconfig holds the omo.jsonc rules shared by the user and project
// config editors: file names, the vendored schema, syntax checks and revisions.
package omoconfig

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/santhosh-tekuri/jsonschema/v6"
)

const (
	// DirName is the config directory under a home or project folder.
	DirName = ".omo"
	// FileName is preferred; omo reads LegacyFileName only when FileName is absent.
	FileName       = "omo.jsonc"
	LegacyFileName = "omo.json"
	// MaxBytes caps a saved config.
	MaxBytes = 1 << 20
)

var (
	ErrInvalid  = errors.New("omoconfig: content is not valid JSONC")
	ErrTooLarge = errors.New("omoconfig: content too large")
	// ErrConflict reports a file changed since the client read it.
	ErrConflict = errors.New("omoconfig: config changed since it was read")
	// ErrSymlink matches omo, which ignores a symlinked project .omo or config file.
	ErrSymlink = errors.New("omoconfig: config path is a symlink")
)

// Refresh with `make omo-schema`.
//
//go:embed omo.schema.json.gz
var schemaGzip []byte

var (
	schemaOnce  sync.Once
	schemaPlain []byte
	schemaErr   error

	validatorOnce sync.Once
	validator     *jsonschema.Schema
	validatorErr  error
)

// SchemaGzip returns the gzip-compressed omo.schema.json.
func SchemaGzip() []byte { return schemaGzip }

// Schema returns the decompressed omo.schema.json.
func Schema() ([]byte, error) {
	schemaOnce.Do(func() {
		reader, err := gzip.NewReader(bytes.NewReader(schemaGzip))
		if err != nil {
			schemaErr = err
			return
		}
		schemaPlain, schemaErr = io.ReadAll(reader)
	})
	return schemaPlain, schemaErr
}

// Config is one omo config file as the editor sees it.
type Config struct {
	// Path is the absolute file path omo reads, shown to the user.
	Path     string `json:"path"`
	Exists   bool   `json:"exists"`
	Content  string `json:"content"`
	Revision string `json:"revision"`
}

// Revision identifies content for optimistic saves; absent files have "".
func Revision(content []byte, exists bool) string {
	if !exists {
		return ""
	}
	sum := sha256.Sum256(content)
	return hex.EncodeToString(sum[:])
}

// ValidationError identifies the config field rejected by the bundled schema.
type ValidationError struct {
	Path string
}

func (e *ValidationError) Error() string {
	return fmt.Sprintf("omoconfig: schema validation failed at %s", e.Path)
}

func (e *ValidationError) Unwrap() error { return ErrInvalid }

func configValidator() (*jsonschema.Schema, error) {
	validatorOnce.Do(func() {
		schema, err := Schema()
		if err != nil {
			validatorErr = err
			return
		}
		document, err := jsonschema.UnmarshalJSON(bytes.NewReader(schema))
		if err != nil {
			validatorErr = err
			return
		}
		compiler := jsonschema.NewCompiler()
		if err := compiler.AddResource("omo.schema.json", document); err != nil {
			validatorErr = err
			return
		}
		validator, validatorErr = compiler.Compile("omo.schema.json")
	})
	return validator, validatorErr
}

// PickFileName mirrors omo: omo.jsonc unless only omo.json exists.
func PickFileName(exists func(name string) bool) string {
	if !exists(FileName) && exists(LegacyFileName) {
		return LegacyFileName
	}
	return FileName
}

// NormalizeJSONC removes comments and trailing commas for JSON consumers.
func NormalizeJSONC(content []byte) ([]byte, error) {
	if len(content) > MaxBytes {
		return nil, ErrTooLarge
	}
	if !utf8.Valid(content) {
		return nil, ErrInvalid
	}
	stripped, ok := stripJSONC(content)
	if !ok || !json.Valid(stripped) {
		return nil, ErrInvalid
	}
	return stripped, nil
}

func validateObject(content []byte) ([]byte, error) {
	stripped, err := NormalizeJSONC(content)
	if err != nil {
		return nil, err
	}
	var top any
	if err := json.Unmarshal(stripped, &top); err != nil {
		return nil, ErrInvalid
	}
	if _, isObject := top.(map[string]any); !isObject {
		return nil, ErrInvalid
	}
	return stripped, nil
}

// Validate rejects content omo would fail to parse as an object.
func Validate(content []byte) error {
	_, err := validateObject(content)
	return err
}

// ValidateSchema also checks the document against the bundled omo schema.
func ValidateSchema(content []byte) error {
	stripped, err := validateObject(content)
	if err != nil {
		return err
	}
	validator, err := configValidator()
	if err != nil {
		return fmt.Errorf("omoconfig: bundled schema unavailable: %w", err)
	}
	instance, err := jsonschema.UnmarshalJSON(bytes.NewReader(stripped))
	if err != nil {
		return ErrInvalid
	}
	if err := validator.Validate(instance); err != nil {
		var validationErr *jsonschema.ValidationError
		if !errors.As(err, &validationErr) {
			return fmt.Errorf("omoconfig: schema validation failed: %w", err)
		}
		path := strings.Join(validationInstanceLocation(validationErr), ".")
		if path == "" {
			path = "root"
		}
		return &ValidationError{Path: path}
	}
	return nil
}

func validationInstanceLocation(err *jsonschema.ValidationError) []string {
	location := err.InstanceLocation
	for _, cause := range err.Causes {
		if nested := validationInstanceLocation(cause); len(nested) > len(location) {
			location = nested
		}
	}
	return location
}

// stripJSONC blanks comments and drops trailing commas, keeping string bytes.
func stripJSONC(in []byte) ([]byte, bool) {
	out := make([]byte, 0, len(in))
	for i := 0; i < len(in); i++ {
		c := in[i]
		switch {
		case c == '"':
			end, ok := stringEnd(in, i)
			if !ok {
				return nil, false
			}
			out = append(out, in[i:end+1]...)
			i = end
		case c == '/' && i+1 < len(in) && in[i+1] == '/':
			for i < len(in) && in[i] != '\n' {
				i++
			}
			out = append(out, '\n')
		case c == '/' && i+1 < len(in) && in[i+1] == '*':
			end := bytes.Index(in[i+2:], []byte("*/"))
			if end < 0 {
				return nil, false
			}
			i += end + 3
			out = append(out, ' ')
		case c == '}' || c == ']':
			out = dropTrailingComma(out)
			out = append(out, c)
		default:
			out = append(out, c)
		}
	}
	return out, true
}

func stringEnd(in []byte, start int) (int, bool) {
	for i := start + 1; i < len(in); i++ {
		switch in[i] {
		case '\\':
			i++
		case '"':
			return i, true
		}
	}
	return 0, false
}

func dropTrailingComma(out []byte) []byte {
	i := len(out) - 1
	for i >= 0 && (out[i] == ' ' || out[i] == '\t' || out[i] == '\n' || out[i] == '\r') {
		i--
	}
	if i >= 0 && out[i] == ',' {
		return append(out[:i], out[i+1:]...)
	}
	return out
}
