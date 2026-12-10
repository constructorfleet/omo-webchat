package toolauth

import "errors"

var (
	ErrInvalid     = errors.New("toolauth: invalid request")
	ErrUnsupported = errors.New("toolauth: unsupported adapter or method")
	ErrNotFound    = errors.New("toolauth: identity or flow not found")
	ErrExternal    = errors.New("toolauth: external authentication failed")
	ErrFlowExpired = errors.New("toolauth: authentication flow expired")
	ErrFlowBusy    = errors.New("toolauth: authentication flow already active")
)
