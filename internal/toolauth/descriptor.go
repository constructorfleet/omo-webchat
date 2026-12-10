package toolauth

import (
	"errors"
	"fmt"
	"path"
	"regexp"
	"slices"
)

var (
	toolIDPattern  = regexp.MustCompile(`^[a-z][a-z0-9-]{1,31}$`)
	fieldIDPattern = regexp.MustCompile(`^[a-z][a-zA-Z0-9]{0,31}$`)
)

const (
	defaultFieldMaxBytes = 4 << 10
	maxFieldBytes        = 64 << 10
)

func validateDescriptor(descriptor ToolDescriptor) error {
	errs := []error{}
	if !toolIDPattern.MatchString(string(descriptor.ID)) {
		errs = append(errs, fmt.Errorf("%w: invalid tool id %q", ErrInvalid, descriptor.ID))
	}
	// Binary names a path inside the Linux image, so it is checked as a slash
	// path whatever OS the server is built for.
	if descriptor.Binary != "" && !path.IsAbs(descriptor.Binary) {
		errs = append(errs, fmt.Errorf("%w: tool binary must be absolute", ErrInvalid))
	}
	if len(descriptor.Methods) == 0 {
		errs = append(errs, fmt.Errorf("%w: tool %s has no methods", ErrInvalid, descriptor.ID))
	}
	methods := map[MethodID]struct{}{}
	for _, method := range descriptor.Methods {
		if !toolIDPattern.MatchString(string(method.ID)) {
			errs = append(errs, fmt.Errorf("%w: invalid method id %q", ErrInvalid, method.ID))
		}
		if _, exists := methods[method.ID]; exists {
			errs = append(errs, fmt.Errorf("%w: duplicate method %q", ErrInvalid, method.ID))
		}
		methods[method.ID] = struct{}{}
		if method.Interaction != InteractionOneShot && method.Interaction != InteractionInteractive {
			errs = append(errs, fmt.Errorf("%w: invalid interaction %q", ErrInvalid, method.Interaction))
		}
		fields := map[string]struct{}{}
		for _, field := range method.Fields {
			errs = append(errs, validateFieldSpec(field, fields)...)
		}
	}
	return errors.Join(errs...)
}

func validateFieldSpec(field FieldSpec, seen map[string]struct{}) []error {
	errs := []error{}
	if !fieldIDPattern.MatchString(field.Name) {
		errs = append(errs, fmt.Errorf("%w: invalid field name %q", ErrInvalid, field.Name))
	}
	if _, exists := seen[field.Name]; exists {
		errs = append(errs, fmt.Errorf("%w: duplicate field %q", ErrInvalid, field.Name))
	}
	seen[field.Name] = struct{}{}
	if !slices.Contains([]FieldKind{
		FieldText, FieldURL, FieldSecret, FieldSecretMultiline, FieldSelect, FieldSSHKey,
	}, field.Kind) {
		errs = append(errs, fmt.Errorf("%w: invalid field kind %q", ErrInvalid, field.Kind))
	}
	maxBytes := field.MaxBytes
	if maxBytes == 0 {
		maxBytes = defaultFieldMaxBytes
	}
	if maxBytes < 1 || maxBytes > maxFieldBytes {
		errs = append(errs, fmt.Errorf("%w: invalid field size for %s", ErrInvalid, field.Name))
	}
	if field.Pattern != "" {
		if field.Kind == FieldSecret || field.Kind == FieldSecretMultiline {
			errs = append(errs, fmt.Errorf("%w: secret field %s cannot publish a pattern", ErrInvalid, field.Name))
		} else if _, err := regexp.Compile(field.Pattern); err != nil {
			errs = append(errs, fmt.Errorf("%w: invalid pattern for %s", ErrInvalid, field.Name))
		}
	}
	if field.Default != "" && (field.Kind == FieldSecret || field.Kind == FieldSecretMultiline) {
		errs = append(errs, fmt.Errorf("%w: secret field %s cannot have a default", ErrInvalid, field.Name))
	}
	if field.Kind == FieldSelect && len(field.Options) == 0 {
		errs = append(errs, fmt.Errorf("%w: select field %s has no options", ErrInvalid, field.Name))
	}
	return errs
}
