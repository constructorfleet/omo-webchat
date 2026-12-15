package toolauth

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestRegistryValidatesDescriptorsAndPreservesOrder(t *testing.T) {
	first := &testAdapter{descriptor: testDescriptor("github")}
	second := &testAdapter{descriptor: testDescriptor("gitea")}
	registry, err := NewRegistry(first, second)
	if err != nil {
		t.Fatal(err)
	}
	catalog := registry.Catalog()
	if len(catalog) != 2 || catalog[0].ID != "github" || catalog[1].ID != "gitea" {
		t.Fatalf("catalog = %+v", catalog)
	}
	if _, err := NewRegistry(first, first); !errors.Is(err, ErrInvalid) {
		t.Fatalf("duplicate adapter error = %v, want invalid", err)
	}
	invalid := &testAdapter{descriptor: ToolDescriptor{
		ID: "Bad ID",
		Methods: []MethodDescriptor{{
			ID: "token", Interaction: InteractionOneShot,
			Fields: []FieldSpec{{Name: "secret", Kind: FieldSecret, Default: "leak"}},
		}},
	}}
	if _, err := NewRegistry(invalid); !errors.Is(err, ErrInvalid) {
		t.Fatalf("invalid descriptor error = %v, want invalid", err)
	}
}

func TestRegistryCatalogEncodesFieldlessMethodsAsEmptyArray(t *testing.T) {
	descriptor := testDescriptor("github")
	descriptor.Methods = append(descriptor.Methods, MethodDescriptor{
		ID: "device", Interaction: InteractionInteractive,
	})
	registry, err := NewRegistry(&testAdapter{descriptor: descriptor})
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(registry.Catalog())
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), `"fields":null`) {
		t.Fatalf("catalog encodes null fields: %s", encoded)
	}
	if !strings.Contains(string(encoded), `"id":"device","interaction":"interactive","fields":[]`) {
		t.Fatalf("field-less method not encoded with empty fields: %s", encoded)
	}
}

type testAdapter struct {
	descriptor ToolDescriptor
	state      State
}

func (adapter *testAdapter) Descriptor() ToolDescriptor {
	return adapter.descriptor
}

func (adapter *testAdapter) Status(_ context.Context, _ Subject) (State, error) {
	return adapter.state, nil
}

func (adapter *testAdapter) Remove(_ context.Context, _ Subject, key string) (State, error) {
	for index, identity := range adapter.state.Identities {
		if identity.Key == key {
			adapter.state.Identities = append(adapter.state.Identities[:index], adapter.state.Identities[index+1:]...)
			return adapter.state, nil
		}
	}
	return State{}, ErrNotFound
}

func testDescriptor(tool ToolID) ToolDescriptor {
	return ToolDescriptor{
		ID: tool, Available: true,
		Methods: []MethodDescriptor{{
			ID: "token", Interaction: InteractionOneShot,
			Fields: []FieldSpec{{Name: "token", Kind: FieldSecret, Required: true}},
		}},
	}
}
