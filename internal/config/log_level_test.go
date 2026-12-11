package config

import (
	"context"
	"log/slog"
	"strings"
	"testing"
)

func TestLoadLogLevelFlagAndEnvironment(t *testing.T) {
	clearConfigEnv(t)
	t.Setenv("TH_LOG_LEVEL", "")
	root := t.TempDir()

	t.Run("default is info", func(t *testing.T) {
		cfg, err := Load(context.Background(), []string{"--password", "x", "--root", root})
		if err != nil {
			t.Fatalf("Load() error = %v", err)
		}
		if cfg.LogLevel != slog.LevelInfo {
			t.Fatalf("Config.LogLevel = %v, want %v", cfg.LogLevel, slog.LevelInfo)
		}
	})

	t.Run("environment fallback", func(t *testing.T) {
		t.Setenv("TH_LOG_LEVEL", "debug")
		cfg, err := Load(context.Background(), []string{"--password", "x", "--root", root})
		if err != nil {
			t.Fatalf("Load() error = %v", err)
		}
		if cfg.LogLevel != slog.LevelDebug {
			t.Fatalf("Config.LogLevel = %v, want %v", cfg.LogLevel, slog.LevelDebug)
		}
	})

	t.Run("flag wins over environment", func(t *testing.T) {
		t.Setenv("TH_LOG_LEVEL", "debug")
		cfg, err := Load(context.Background(), []string{"--password", "x", "--root", root, "--log-level", "warn"})
		if err != nil {
			t.Fatalf("Load() error = %v", err)
		}
		if cfg.LogLevel != slog.LevelWarn {
			t.Fatalf("Config.LogLevel = %v, want %v", cfg.LogLevel, slog.LevelWarn)
		}
	})

	t.Run("invalid level is rejected", func(t *testing.T) {
		_, err := Load(context.Background(), []string{"--password", "x", "--root", root, "--log-level", "verbose"})
		if err == nil || !strings.Contains(err.Error(), "log-level") {
			t.Fatalf("Load() error = %v, want invalid log-level error", err)
		}
	})
}
