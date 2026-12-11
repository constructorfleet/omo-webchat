package wsbridge

import (
	"context"

	"github.com/DevNewbie1826/omo-webchat/internal/session"
	"github.com/DevNewbie1826/omo-webchat/internal/wscontract"
)

func (c *connection) queryModels(ctx context.Context, s *session.Session) error {
	binding, ok := c.beginQuery(s)
	if !ok {
		return nil
	}
	models, err := s.Models(ctx)
	if err != nil {
		c.publishQueryError(binding, err, "get_available_models")
		return err
	}
	out := make([]wscontract.ModelInfo, len(models))
	for i, model := range models {
		out[i] = wscontract.ModelInfo{
			Provider:       model.Provider,
			ModelID:        model.ModelID,
			Reasoning:      model.Reasoning,
			ThinkingLevels: model.ThinkingLevels,
		}
		if model.Name != "" {
			out[i].Name = &model.Name
		}
	}
	_ = c.writeIfCurrent(binding, wscontract.ModelsFrame{
		Type:      "models",
		SessionID: binding.chatID,
		Models:    out,
	})
	return nil
}
