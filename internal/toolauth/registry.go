package toolauth

import (
	"errors"
	"fmt"
	"slices"
)

type Registry struct {
	order    []ToolID
	adapters map[ToolID]Adapter
}

func NewRegistry(adapters ...Adapter) (*Registry, error) {
	registry := &Registry{adapters: make(map[ToolID]Adapter, len(adapters))}
	errs := []error{}
	for _, adapter := range adapters {
		if adapter == nil {
			errs = append(errs, fmt.Errorf("%w: nil adapter", ErrInvalid))
			continue
		}
		descriptor := adapter.Descriptor()
		if err := validateDescriptor(descriptor); err != nil {
			errs = append(errs, err)
			continue
		}
		if _, exists := registry.adapters[descriptor.ID]; exists {
			errs = append(errs, fmt.Errorf("%w: duplicate tool %q", ErrInvalid, descriptor.ID))
			continue
		}
		registry.order = append(registry.order, descriptor.ID)
		registry.adapters[descriptor.ID] = adapter
	}
	if err := errors.Join(errs...); err != nil {
		return nil, err
	}
	return registry, nil
}

func (registry *Registry) Lookup(tool ToolID) (Adapter, bool) {
	if registry == nil {
		return nil, false
	}
	adapter, ok := registry.adapters[tool]
	return adapter, ok
}

func (registry *Registry) Catalog() []ToolDescriptor {
	if registry == nil {
		return nil
	}
	catalog := make([]ToolDescriptor, 0, len(registry.order))
	for _, tool := range registry.order {
		descriptor := registry.adapters[tool].Descriptor()
		descriptor.Methods = slices.Clone(descriptor.Methods)
		for index := range descriptor.Methods {
			// Clients parse fields as an array; a field-less method must not encode as null.
			if descriptor.Methods[index].Fields == nil {
				descriptor.Methods[index].Fields = []FieldSpec{}
			}
		}
		catalog = append(catalog, descriptor)
	}
	return catalog
}
