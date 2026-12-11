package session

import (
	"reflect"
	"testing"
)

func TestDecodeModels_preserves_reasoning_capability_and_supported_levels(t *testing.T) {
	// Given
	data := []byte(`{"models":[
		{"provider":"openai","modelId":"gpt-5","reasoning":true,"thinkingLevelMap":{"low":"low","high":"high","xhigh":null}},
		{"provider":"anthropic","modelId":"claude-haiku","reasoning":false}
	]}`)

	// When
	models, err := decodeModels(data)

	// Then
	if err != nil {
		t.Fatalf("decode models: %v", err)
	}
	if len(models) != 2 {
		t.Fatalf("decoded %d models, want 2", len(models))
	}
	if models[0].Reasoning == nil || !*models[0].Reasoning {
		t.Fatalf("reasoning capability = %v, want true", models[0].Reasoning)
	}
	if !reflect.DeepEqual(models[0].ThinkingLevels, []string{"high", "low"}) {
		t.Fatalf("supported thinking levels = %v, want [high low]", models[0].ThinkingLevels)
	}
	if models[1].Reasoning == nil || *models[1].Reasoning {
		t.Fatalf("reasoning capability = %v, want false", models[1].Reasoning)
	}
	if len(models[1].ThinkingLevels) != 0 {
		t.Fatalf("non-reasoning model has levels %v, want none", models[1].ThinkingLevels)
	}
}
