package toolauth

import (
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"slices"
	"strings"
)

func validateFields(descriptor MethodDescriptor, values map[string]string) (Fields, error) {
	specs := make(map[string]FieldSpec, len(descriptor.Fields))
	for _, field := range descriptor.Fields {
		specs[field.Name] = field
	}
	for name := range values {
		if _, ok := specs[name]; !ok {
			return nil, fmt.Errorf("%w: unknown field %q", ErrInvalid, name)
		}
	}
	fields := make(Fields, len(specs))
	errs := []error{}
	for name, spec := range specs {
		raw, present := values[name]
		if !present || raw == "" {
			raw = spec.Default
		}
		if spec.Required && raw == "" {
			errs = append(errs, fmt.Errorf("%w: field %s is required", ErrInvalid, name))
			continue
		}
		if raw == "" {
			continue
		}
		maxBytes := spec.MaxBytes
		if maxBytes == 0 {
			maxBytes = defaultFieldMaxBytes
		}
		if len(raw) > maxBytes {
			errs = append(errs, fmt.Errorf("%w: field %s is too large", ErrInvalid, name))
			continue
		}
		if err := validateFieldValue(spec, raw); err != nil {
			errs = append(errs, err)
			continue
		}
		secret := spec.Kind == FieldSecret || spec.Kind == FieldSecretMultiline
		fields[name] = NewValue(raw, secret)
	}
	if err := errors.Join(errs...); err != nil {
		return nil, err
	}
	return fields, nil
}

func validateFieldValue(spec FieldSpec, raw string) error {
	switch spec.Kind {
	case FieldURL:
		parsed, err := url.Parse(raw)
		if err != nil || parsed.Scheme != "https" || parsed.Hostname() == "" ||
			parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
			return fmt.Errorf("%w: field %s must be an https URL", ErrInvalid, spec.Name)
		}
	case FieldSecret:
		if strings.ContainsFunc(raw, func(character rune) bool {
			return character < '!' || character > '~'
		}) {
			return fmt.Errorf("%w: field %s has invalid characters", ErrInvalid, spec.Name)
		}
	case FieldSelect:
		if !slices.Contains(spec.Options, raw) {
			return fmt.Errorf("%w: field %s has an invalid option", ErrInvalid, spec.Name)
		}
	}
	if spec.Pattern != "" {
		pattern := regexp.MustCompile(spec.Pattern)
		if !pattern.MatchString(raw) {
			return fmt.Errorf("%w: field %s has an invalid value", ErrInvalid, spec.Name)
		}
	}
	return nil
}

func normalizeState(tool ToolID, state State) State {
	state.Tool = tool
	if state.Identities == nil {
		state.Identities = []Identity{}
	}
	return state
}
