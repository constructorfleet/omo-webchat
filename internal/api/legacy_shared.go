package api

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/DevNewbie1826/omo-webchat/internal/session"
)

func (s *Server) seedSharedLegacyConversation(agentDir, chatID, owner string, source diskSession) error {
	actor, err := s.sharedActor(owner)
	if err != nil {
		return err
	}
	messages, err := readLegacySharedConversation(agentDir, source, actor.ID)
	if err != nil {
		return err
	}
	controller, err := s.sharedExecution.Admit(chatID, actor, true)
	if err != nil {
		return err
	}
	if controller.Actor != actor {
		return session.ErrSharedNotController
	}
	_, revision, _, exists := s.sharedExecution.Projection(chatID)
	if exists && revision > 0 {
		return nil
	}
	if len(messages) == 0 {
		return nil
	}
	_, err = s.sharedExecution.Publish(chatID, actor, controller.Epoch, messages)
	return err
}

func readLegacySharedConversation(agentDir string, source diskSession, actor string) ([]session.SharedMessage, error) {
	if source.Path == "" || source.ID == "" || actor == "" {
		return nil, errors.New("legacy shared conversation identity is incomplete")
	}
	sessionDir := sessionDirNameForCwd(source.CWD)
	fileName := filepath.Base(source.Path)
	if filepath.Clean(source.Path) != filepath.Join(agentDir, "sessions", sessionDir, fileName) {
		return nil, errors.New("legacy conversation path is outside the caller's session catalog")
	}
	root, err := os.OpenRoot(agentDir)
	if err != nil {
		return nil, fmt.Errorf("open legacy session root: %w", err)
	}
	defer root.Close()
	sessionsInfo, err := root.Lstat("sessions")
	if err != nil {
		return nil, fmt.Errorf("inspect legacy sessions directory: %w", err)
	}
	if !sessionsInfo.IsDir() || sessionsInfo.Mode()&os.ModeSymlink != 0 {
		return nil, errors.New("legacy sessions path is not a real directory")
	}
	sessionsRoot, err := root.OpenRoot("sessions")
	if err != nil {
		return nil, fmt.Errorf("open legacy sessions directory: %w", err)
	}
	defer sessionsRoot.Close()
	openedSessions, err := sessionsRoot.Stat(".")
	if err != nil || !os.SameFile(sessionsInfo, openedSessions) {
		return nil, errors.Join(err, errors.New("legacy sessions directory changed while opening"))
	}
	dirInfo, err := sessionsRoot.Lstat(sessionDir)
	if err != nil {
		return nil, fmt.Errorf("inspect legacy session directory: %w", err)
	}
	if !dirInfo.IsDir() || dirInfo.Mode()&os.ModeSymlink != 0 {
		return nil, errors.New("legacy session directory is not a real directory")
	}
	conversationRoot, err := sessionsRoot.OpenRoot(sessionDir)
	if err != nil {
		return nil, fmt.Errorf("open legacy session directory: %w", err)
	}
	defer conversationRoot.Close()
	openedDir, err := conversationRoot.Stat(".")
	if err != nil || !os.SameFile(dirInfo, openedDir) {
		return nil, errors.Join(err, errors.New("legacy session directory changed while opening"))
	}
	info, err := conversationRoot.Lstat(fileName)
	if err != nil {
		return nil, fmt.Errorf("inspect legacy conversation: %w", err)
	}
	if !info.Mode().IsRegular() || info.Mode()&os.ModeSymlink != 0 {
		return nil, errors.New("legacy conversation is not a regular file")
	}
	file, err := conversationRoot.Open(fileName)
	if err != nil {
		return nil, fmt.Errorf("open legacy conversation: %w", err)
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil || !os.SameFile(info, opened) {
		return nil, errors.Join(err, errors.New("legacy conversation changed while opening"))
	}
	if parsed, ok := parseSessionFileFrom(file, source.Path); !ok || parsed.ID != source.ID {
		return nil, errors.New("legacy conversation identity changed")
	}
	if _, err := file.Seek(0, 0); err != nil {
		return nil, err
	}
	reader := bufio.NewReader(file)
	messages := make([]session.SharedMessage, 0)
	totalBytes := 0
	for {
		line, tooLong, lineErr := readJSONLLine(reader)
		if tooLong {
			return nil, errors.New("legacy conversation contains an oversized record")
		}
		if len(line) > 0 {
			var record struct {
				Type    string          `json:"type"`
				Message json.RawMessage `json:"message"`
			}
			if err := json.Unmarshal(line, &record); err == nil && record.Type == "message" {
				var message struct {
					Role    string          `json:"role"`
					Content json.RawMessage `json:"content"`
				}
				if json.Unmarshal(record.Message, &message) == nil && (message.Role == "user" || message.Role == "assistant") {
					text, err := legacyMessageText(message.Content)
					if err != nil {
						return nil, err
					}
					if strings.TrimSpace(text) != "" {
						totalBytes += len(text)
						if len(messages) == 1000 || totalBytes > 15_000_000 {
							return nil, session.ErrSharedCheckpointTooLarge
						}
						messages = append(messages, session.SharedMessage{Actor: actor, Role: message.Role, Text: text})
					}
				}
			}
		}
		if lineErr != nil {
			return messages, nil
		}
	}
}

func legacyMessageText(raw json.RawMessage) (string, error) {
	var text string
	if json.Unmarshal(raw, &text) == nil {
		return text, nil
	}
	var parts []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	if err := json.Unmarshal(raw, &parts); err != nil {
		return "", errors.New("legacy conversation contains unsupported message content")
	}
	var output strings.Builder
	for _, part := range parts {
		if part.Type == "text" {
			output.WriteString(part.Text)
		}
	}
	return output.String(), nil
}
