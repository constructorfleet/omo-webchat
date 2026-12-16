package engines

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/session"
)

var ErrAgentDirectoryUnavailable = errors.New("engines: chat owner's agent directory is unavailable")

type AgentDirResolver struct {
	MultiUser    bool
	Fallback     string
	UserAgentDir func(string) (string, error)
}

func (r AgentDirResolver) AgentDirFor(chat cursorstore.Chat) (string, error) {
	if !r.MultiUser {
		return r.Fallback, nil
	}
	if r.UserAgentDir == nil {
		return "", ErrAgentDirectoryUnavailable
	}
	agentDir, err := r.UserAgentDir(ChatOwner(chat))
	if err != nil {
		return "", fmt.Errorf("%w: %w", ErrAgentDirectoryUnavailable, err)
	}
	if agentDir == "" {
		return "", ErrAgentDirectoryUnavailable
	}
	return filepath.Clean(agentDir), nil
}

// ChatOwner names the user whose engine runs chat: the takeover owner, else
// the creator. Rows that predate attribution belong to the local admin.
func ChatOwner(chat cursorstore.Chat) string {
	switch {
	case chat.EngineOwner != "":
		return chat.EngineOwner
	case chat.CreatedBy != "":
		return chat.CreatedBy
	default:
		return "local"
	}
}

// SessionEngines resolves each chat to its owner's engine for
// session.Config.EngineFor. The engine is held from resolution until the
// acquire releases it, so it cannot be stopped mid-open. The local admin owns
// no engine: its chats must be taken over first.
func (p *Pool) SessionEngines(chat func(chatID string) (cursorstore.Chat, error)) func(context.Context, string) (session.Engine, error) {
	return func(ctx context.Context, chatID string) (session.Engine, error) {
		stored, err := chat(chatID)
		if err != nil {
			return session.Engine{}, err
		}
		owner := ChatOwner(stored)
		if owner == "local" {
			return session.Engine{}, ErrOwnerRequired
		}
		engine, release, err := p.Acquire(ctx, owner)
		if err != nil {
			return session.Engine{}, err
		}
		return session.Engine{
			Client:     engine.Client,
			DialAttach: engine.DialAttach,
			Done:       engine.done,
			Release:    release,
		}, nil
	}
}

// SessionActors resolves each chat to its executing actor's engine for
// session.Config.EngineFor. Shared chats route to the controller actorFor
// reports: every admitted shared action runs on the authenticated actor's own
// engine through Pool.Acquire, never on the creator's or a takeover owner's
// engine, and EngineOwner is never consulted or rewritten. A shared chat
// without an established controller fails closed with ErrOwnerRequired.
// Every other chat keeps SessionEngines owner routing.
func (p *Pool) SessionActors(chat func(chatID string) (cursorstore.Chat, error), actorFor func(ctx context.Context, chatID string) (string, error)) func(context.Context, string) (session.Engine, error) {
	return func(ctx context.Context, chatID string) (session.Engine, error) {
		stored, err := chat(chatID)
		if err != nil {
			return session.Engine{}, err
		}
		owner := ChatOwner(stored)
		if stored.Mode == cursorstore.ChatModeShared {
			if boundActor, ok := session.SharedActorContextFrom(ctx); ok {
				owner = boundActor.ID
			} else {
				actor, err := actorFor(ctx, chatID)
				if err != nil {
					return session.Engine{}, err
				}
				owner = actor
			}
			if owner == "" || owner == "local" {
				return session.Engine{}, ErrOwnerRequired
			}
		} else if owner == "local" {
			return session.Engine{}, ErrOwnerRequired
		}
		engine, release, err := p.Acquire(ctx, owner)
		if err != nil {
			return session.Engine{}, err
		}
		return session.Engine{
			Client:     engine.Client,
			DialAttach: engine.DialAttach,
			Done:       engine.done,
			Release:    release,
		}, nil
	}
}

func provisionError(err error) error {
	switch {
	case errors.Is(err, accounts.ErrDisabled):
		return fmt.Errorf("%w: %w", ErrOwnerDisabled, err)
	case errors.Is(err, accounts.ErrCapacity):
		return fmt.Errorf("%w: %w", ErrCapacity, err)
	default:
		return fmt.Errorf("%w: %w", ErrProvisioning, err)
	}
}
