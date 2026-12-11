package nativeconfig

import (
	"encoding/json"
	"testing"
)

func TestValidateNativeConfigs(t *testing.T) {
	for _, test := range []struct {
		name, kind string
		project    bool
		content    string
		valid      bool
	}{
		{"native MCP stdio", "mcp", false, `{"mcpServers":{"x":{"command":"node","args":[]}}}`, true},
		{"MCP rejects unknown server field", "mcp", false, `{"mcpServers":{"x":{"command":"node","invented":true}}}`, false},
		{"MCP rejects malformed server structure", "mcp", false, `{"mcpServers":{"x":null}}`, false},
		{"MCP rejects malformed environment", "mcp", false, `{"mcpServers":{"x":{"command":"node","env":"secret"}}}`, false},
		{"native LSP user server", "lsp", false, `{"lsp":{"custom":{"command":["srv"],"extensions":[".x"],"env":{"A":"b"}}}}`, true},
		{"project rejects command", "lsp", true, `{"lsp":{"typescript":{"command":["bad"]}}}`, false},
		{"project rejects env", "lsp", true, `{"lsp":{"typescript":{"env":{"A":"b"}}}}`, false},
		{"project allows metadata", "lsp", true, `{"lsp":{"typescript":{"extensions":[".ts"],"priority":1,"disabled":false,"initialization":{"x":true}}}}`, true},
		{"malformed trailing JSON", "mcp", false, `{"mcpServers":{}} garbage`, false},
		{"LSP rejects null server", "lsp", false, `{"lsp":{"x":null}}`, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			err := Validate(test.kind, test.project, []byte(test.content))
			if (err == nil) != test.valid {
				t.Fatalf("Validate() error = %v, valid=%v", err, test.valid)
			}
		})
	}
}

func TestMergeMCPUserOverridesAdminDefaults(t *testing.T) {
	global := []byte(`{"settings":{"toolPrefix":"global"},"mcpServers":{"shared":{"command":"global"},"default":{"command":"default"}}}`)
	user := []byte(`{"settings":{"toolPrefix":"user"},"mcpServers":{"shared":{"command":"user"}}}`)
	merged, err := MergeMCP(global, user)
	if err != nil {
		t.Fatal(err)
	}
	var result struct {
		Settings map[string]string            `json:"settings"`
		Servers  map[string]map[string]string `json:"mcpServers"`
	}
	if err := json.Unmarshal(merged, &result); err != nil {
		t.Fatal(err)
	}
	if result.Servers["shared"]["command"] != "user" || result.Servers["default"]["command"] != "default" || result.Settings["toolPrefix"] != "user" {
		t.Fatalf("unexpected precedence: %s", merged)
	}
}
