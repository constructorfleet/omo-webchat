package toolauth

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

type Service struct {
	registry *Registry
	flows    *FlowStore
	mu       sync.Mutex
	users    map[string]*sync.Mutex
}

func NewService(registry *Registry, now func() time.Time) (*Service, error) {
	if registry == nil {
		return nil, fmt.Errorf("%w: registry is required", ErrInvalid)
	}
	return &Service{
		registry: registry,
		flows:    NewFlowStore(now, 15*time.Minute),
		users:    make(map[string]*sync.Mutex),
	}, nil
}

func (service *Service) Catalog(ctx context.Context, subject Subject) ([]CatalogEntry, error) {
	unlock := service.lockUser(subject.UserID)
	defer unlock()
	descriptors := service.registry.Catalog()
	entries := make([]CatalogEntry, 0, len(descriptors))
	for _, descriptor := range descriptors {
		adapter, _ := service.registry.Lookup(descriptor.ID)
		state, err := adapter.Status(ctx, subject)
		if err != nil {
			return nil, err
		}
		entries = append(entries, CatalogEntry{Descriptor: descriptor, State: normalizeState(descriptor.ID, state)})
	}
	return entries, nil
}

func (service *Service) Status(ctx context.Context, subject Subject, tool ToolID) (State, error) {
	unlock := service.lockUser(subject.UserID)
	defer unlock()
	adapter, err := service.adapter(tool)
	if err != nil {
		return State{}, err
	}
	state, err := adapter.Status(ctx, subject)
	return normalizeState(tool, state), err
}

func (service *Service) Submit(
	ctx context.Context,
	subject Subject,
	tool ToolID,
	method MethodID,
	values map[string]string,
) (State, error) {
	adapter, methodDescriptor, err := service.method(tool, method, InteractionOneShot)
	if err != nil {
		return State{}, err
	}
	oneShot, ok := adapter.(OneShot)
	if !ok {
		return State{}, ErrUnsupported
	}
	fields, err := validateFields(methodDescriptor, values)
	if err != nil {
		return State{}, err
	}
	unlock := service.lockUser(subject.UserID)
	defer unlock()
	state, err := oneShot.Submit(ctx, subject, method, fields)
	return normalizeState(tool, state), err
}

func (service *Service) Remove(
	ctx context.Context,
	subject Subject,
	tool ToolID,
	identityKey string,
) (State, error) {
	adapter, err := service.adapter(tool)
	if err != nil {
		return State{}, err
	}
	if identityKey == "" {
		return State{}, ErrInvalid
	}
	unlock := service.lockUser(subject.UserID)
	defer unlock()
	state, err := adapter.Remove(ctx, subject, identityKey)
	return normalizeState(tool, state), err
}

func (service *Service) Begin(
	ctx context.Context,
	subject Subject,
	tool ToolID,
	method MethodID,
	values map[string]string,
) (FlowID, Step, error) {
	adapter, descriptor, err := service.method(tool, method, InteractionInteractive)
	if err != nil {
		return "", Step{}, err
	}
	interactive, ok := adapter.(Interactive)
	if !ok {
		return "", Step{}, ErrUnsupported
	}
	fields, err := validateFields(descriptor, values)
	if err != nil {
		return "", Step{}, err
	}
	unlock := service.lockUser(subject.UserID)
	defer unlock()
	if service.flows.Busy(subject.UserID, tool) {
		return "", Step{}, ErrFlowBusy
	}
	flow, err := interactive.Begin(ctx, subject, method, fields)
	if err != nil {
		return "", Step{}, err
	}
	id, expiresAt, err := service.flows.Add(subject.UserID, tool, flow)
	if err != nil {
		_ = flow.Cancel(ctx)
		return "", Step{}, err
	}
	step := flow.Step()
	if step.ExpiresAt.IsZero() || step.ExpiresAt.After(expiresAt) {
		step.ExpiresAt = expiresAt
	}
	return id, step, nil
}

func (service *Service) FlowStep(subject Subject, tool ToolID, id FlowID) (Step, error) {
	flow, err := service.flows.Get(subject.UserID, tool, id)
	if err != nil {
		return Step{}, err
	}
	return flow.Step(), nil
}

func (service *Service) FlowResume(
	ctx context.Context,
	subject Subject,
	tool ToolID,
	id FlowID,
	values map[string]string,
) (Step, error) {
	flow, err := service.flows.Get(subject.UserID, tool, id)
	if err != nil {
		return Step{}, err
	}
	step := flow.Step()
	if step.Kind != StepPrompt {
		return Step{}, ErrInvalid
	}
	fields, err := validateFields(MethodDescriptor{Fields: step.Fields}, values)
	if err != nil {
		return Step{}, err
	}
	unlock := service.lockUser(subject.UserID)
	defer unlock()
	if err := flow.Resume(ctx, fields); err != nil {
		return Step{}, err
	}
	return flow.Step(), nil
}

func (service *Service) FlowCancel(ctx context.Context, subject Subject, tool ToolID, id FlowID) error {
	unlock := service.lockUser(subject.UserID)
	defer unlock()
	flow, err := service.flows.Get(subject.UserID, tool, id)
	if err != nil {
		return err
	}
	if err := flow.Cancel(ctx); err != nil {
		return err
	}
	service.flows.Remove(subject.UserID, tool, id)
	return nil
}

func (service *Service) adapter(tool ToolID) (Adapter, error) {
	adapter, ok := service.registry.Lookup(tool)
	if !ok {
		return nil, ErrUnsupported
	}
	return adapter, nil
}

func (service *Service) method(
	tool ToolID,
	method MethodID,
	interaction Interaction,
) (Adapter, MethodDescriptor, error) {
	adapter, err := service.adapter(tool)
	if err != nil {
		return nil, MethodDescriptor{}, err
	}
	descriptor := adapter.Descriptor()
	index := slices.IndexFunc(descriptor.Methods, func(candidate MethodDescriptor) bool {
		return candidate.ID == method
	})
	if index < 0 || descriptor.Methods[index].Interaction != interaction {
		return nil, MethodDescriptor{}, ErrUnsupported
	}
	return adapter, descriptor.Methods[index], nil
}

func (service *Service) lockUser(userID string) func() {
	service.mu.Lock()
	lock := service.users[userID]
	if lock == nil {
		lock = &sync.Mutex{}
		service.users[userID] = lock
	}
	service.mu.Unlock()
	lock.Lock()
	return lock.Unlock
}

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
