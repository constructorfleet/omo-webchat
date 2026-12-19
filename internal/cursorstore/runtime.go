package cursorstore

import "errors"

var ErrRuntimeBindingChanged = errors.New("runtime CWD binding changed")

// BindRuntimeCWD changes only execution placement, preserving logical workspace,
// creator, title and native durable identity even during concurrent metadata edits.
func (s *Store) BindRuntimeCWD(id, previous, cwd string) error {
	return s.updateChatFields(id, func(chat *Chat) error {
		if chat.CWD != previous && chat.CWD != cwd {
			return ErrRuntimeBindingChanged
		}
		chat.CWD = cwd
		return nil
	})
}
