package session

import (
	"log/slog"
	"path/filepath"
	"strings"
)

func (s *Session) captureSharedAssistant(raw map[string]any) {
	actor := s.sharedActor
	if actor.quarantined() {
		return
	}
	message, ok := raw["message"].(map[string]any)
	if !ok {
		return
	}
	role, ok := message["role"].(string)
	switch role {
	case "assistant":
	case "toolResult":
		role = "tool"
	default:
		return
	}
	var text strings.Builder
	switch content := message["content"].(type) {
	case string:
		text.WriteString(content)
	case []any:
		for _, item := range content {
			block, ok := item.(map[string]any)
			if !ok {
				continue
			}
			switch block["type"] {
			case "text":
				value, _ := block["text"].(string)
				text.WriteString(value)
			case "toolCall":
				if role != "assistant" {
					continue
				}
				name, _ := block["name"].(string)
				if name != "" {
					text.WriteString("[tool call: ")
					text.WriteString(name)
					text.WriteString("]\n")
				}
			}
		}
	default:
		return
	}
	value := text.String()
	if value == "" || len(value) > 1_000_000 {
		return
	}
	if err := s.QueueSharedMessage(SharedMessage{Actor: actor.ID, Role: role, Text: value}); err != nil {
		slog.Warn("capturing shared message", "chat_id", s.chatID, "actor_id", actor.ID, "error", err)
	}
}

func (s *Session) redactSharedPrivatePaths(value string) string {
	paths := []string{s.sessionFile}
	if profile := s.workspaceRuntime; profile != nil {
		paths = append(paths, profile.DurableSessionDir, profile.ArtifactRoot, profile.TaskStateRoot)
		agentDir := profile.DurableSessionDir
		for range 4 {
			agentDir = filepath.Dir(agentDir)
		}
		paths = append(paths, agentDir)
	}
	for _, path := range paths {
		if path != "" {
			value = strings.ReplaceAll(value, path, "[private path]")
		}
	}
	return value
}
