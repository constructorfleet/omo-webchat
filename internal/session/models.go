package session

import (
	"context"
	"encoding/json"
	"sort"

	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
)

type Model struct {
	Provider       string
	ModelID        string
	Name           string
	Reasoning      *bool
	ThinkingLevels []string
}

func (s *Session) Models(ctx context.Context) ([]Model, error) {
	s.lifecycleMu.Lock()
	route, err := s.routeLocked()
	s.lifecycleMu.Unlock()
	if err != nil {
		return nil, err
	}
	resp, err := s.client.Call(ctx, omorpc.GetAvailableModels{SessionID: route})
	if err != nil {
		return nil, s.classifyRouteError(err)
	}
	return decodeModels(resp.Data)
}

func decodeModels(data []byte) ([]Model, error) {
	var wire struct {
		Models []struct {
			Provider         string             `json:"provider"`
			ModelID          string             `json:"modelId"`
			ID               string             `json:"id"`
			Name             string             `json:"name"`
			Reasoning        *bool              `json:"reasoning"`
			ThinkingLevelMap map[string]*string `json:"thinkingLevelMap"`
		} `json:"models"`
	}
	if err := json.Unmarshal(data, &wire); err != nil {
		return nil, err
	}

	out := make([]Model, len(wire.Models))
	for i, item := range wire.Models {
		if item.ModelID == "" {
			item.ModelID = item.ID
		}
		levels := make([]string, 0, len(item.ThinkingLevelMap))
		for level, mapped := range item.ThinkingLevelMap {
			if mapped != nil {
				levels = append(levels, level)
			}
		}
		sort.Strings(levels)
		out[i] = Model{
			Provider:  item.Provider,
			ModelID:   item.ModelID,
			Name:      item.Name,
			Reasoning: item.Reasoning,
		}
		if len(levels) > 0 {
			out[i].ThinkingLevels = levels
		}
	}
	return out, nil
}
