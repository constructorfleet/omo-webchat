//go:build linux

package main

import (
	"context"

	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func (s *Server) updateInstallation(ctx context.Context, _ privproto.UpdateInstallationArgs) (any, error) {
	if err := omorpc.UpdateInstallation(ctx, s.cfg.OmoBinary); err != nil {
		return nil, err
	}
	return struct{}{}, nil
}

func (s *Server) installationVersion(_ context.Context, _ privproto.UpdateInstallationArgs) (any, error) {
	version, err := omorpc.InstalledVersion(s.cfg.OmoBinary)
	if err != nil {
		return nil, err
	}
	return struct {
		Version string `json:"version"`
	}{version}, nil
}
