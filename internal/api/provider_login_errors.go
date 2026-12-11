package api

import (
	"errors"
	"fmt"
	"strings"

	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
)

func providerRPCFailure(command string, err error, response *omorpc.Response, secret string) error {
	if err == nil && response != nil {
		err = response.Err()
	}
	if err == nil {
		err = errors.New("RPC returned no response")
	}
	detail := err.Error()
	if secret != "" {
		detail = strings.ReplaceAll(detail, secret, "[REDACTED]")
	}
	return fmt.Errorf("%w: command %s: %s", ErrProviderLogin, command, detail)
}
