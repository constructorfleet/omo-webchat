package omoconfig

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestValidate(t *testing.T) {
	valid := []string{
		`{}`,
		"// header\n{\n  \"categories\": { \"quick\": { \"model\": \"a/b\" }, },\n}\n",
		`{"url": "http://x//y", /* block */ "s": "a\"/*not a comment*/"}`,
		"{\"list\": [1, 2,\n],}",
	}
	for _, content := range valid {
		if err := Validate([]byte(content)); err != nil {
			t.Errorf("Validate(%q) = %v, want nil", content, err)
		}
	}
	invalid := []string{
		``,
		`[]`,
		`"text"`,
		`{"a": }`,
		`{"a": 1 /* open`,
		`{"a": "open}`,
		"{\"a\": \"\xff\"}",
	}
	for _, content := range invalid {
		if err := Validate([]byte(content)); !errors.Is(err, ErrInvalid) {
			t.Errorf("Validate(%q) = %v, want ErrInvalid", content, err)
		}
	}
	if err := Validate([]byte(`{"a":"` + strings.Repeat("x", MaxBytes) + `"}`)); !errors.Is(err, ErrTooLarge) {
		t.Errorf("oversized Validate = %v, want ErrTooLarge", err)
	}
}

func TestValidateSchema(t *testing.T) {
	for _, content := range []string{
		`{}`,
		`{"categories":{"quick":{"model":"a/b"}}}`,
	} {
		if err := ValidateSchema([]byte(content)); err != nil {
			t.Errorf("ValidateSchema(%q) = %v, want nil", content, err)
		}
	}

	err := ValidateSchema([]byte(`{"task":{"host_shard_prewarm":"not-a-mode"}}`))
	var validationErr *ValidationError
	if !errors.As(err, &validationErr) || validationErr.Path != "task.host_shard_prewarm" {
		t.Fatalf("invalid schema error = %#v, want field path task.host_shard_prewarm", err)
	}
}

func TestPickFileName(t *testing.T) {
	cases := []struct {
		present []string
		want    string
	}{
		{nil, FileName},
		{[]string{LegacyFileName}, LegacyFileName},
		{[]string{FileName, LegacyFileName}, FileName},
	}
	for _, c := range cases {
		got := PickFileName(func(name string) bool {
			for _, p := range c.present {
				if p == name {
					return true
				}
			}
			return false
		})
		if got != c.want {
			t.Errorf("PickFileName(%v) = %q, want %q", c.present, got, c.want)
		}
	}
}

func TestRevision(t *testing.T) {
	if Revision([]byte("{}"), false) != "" {
		t.Fatal("absent file must have an empty revision")
	}
	if Revision([]byte("{}"), true) == Revision([]byte("{ }"), true) {
		t.Fatal("different content must have different revisions")
	}
}

func TestSchemaDecodes(t *testing.T) {
	schema, err := Schema()
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Properties map[string]json.RawMessage `json:"properties"`
	}
	if err := json.Unmarshal(schema, &doc); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"categories", "agents"} {
		if _, ok := doc.Properties[key]; !ok {
			t.Errorf("schema lacks %q", key)
		}
	}
}
