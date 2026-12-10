package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/toolauth/awssso"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth/credentialbroker"
)

func main() {
	if len(os.Args) != 2 || os.Args[1] != "aws-sso" {
		fmt.Fprintln(os.Stderr, "usage: omo-tool-auth-helper aws-sso")
		os.Exit(2)
	}
	home, err := os.UserHomeDir()
	if err != nil {
		fmt.Fprintln(os.Stderr, "tool authentication unavailable")
		os.Exit(1)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	credentials, err := credentialbroker.AWSSSO(
		ctx,
		filepath.Join(home, ".config", "omo-webchat", "tool-auth", "aws.sso.json"),
		awssso.NewClient(&http.Client{Timeout: 15 * time.Second}),
		time.Now,
	)
	if err != nil {
		fmt.Fprintln(os.Stderr, "AWS SSO credentials unavailable; sign in again")
		os.Exit(1)
	}
	if err := json.NewEncoder(os.Stdout).Encode(credentials); err != nil {
		fmt.Fprintln(os.Stderr, "AWS SSO credentials unavailable")
		os.Exit(1)
	}
}
