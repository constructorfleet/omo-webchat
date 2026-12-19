//go:build runtimeqa && linux

package api

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"os"
	"os/exec"
	"testing"
	"time"
)

type runtimeUIDFakeModel struct {
	url    string
	client *http.Client
	cancel context.CancelFunc
	done   chan error
}

type runtimeUIDModelRequest struct {
	ScriptID   string   `json:"scriptId"`
	ToolResult []string `json:"toolResults"`
}

func startRuntimeUIDFakeModel(t *testing.T, script string) *runtimeUIDFakeModel {
	t.Helper()
	ctx, cancel := context.WithCancel(t.Context())
	cmd := exec.CommandContext(ctx, "node", script, "0", "127.0.0.1")
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		cancel()
		t.Fatal(err)
	}
	cmd.Stderr = os.Stderr
	if err := cmd.Start(); err != nil {
		cancel()
		t.Fatal(err)
	}
	model := &runtimeUIDFakeModel{
		client: &http.Client{Timeout: 30 * time.Second},
		cancel: cancel,
		done:   make(chan error, 1),
	}
	go func() {
		defer close(model.done)
		model.done <- cmd.Wait()
	}()
	ready := make(chan struct {
		url string
		err error
	}, 1)
	go func() {
		line, err := bufio.NewReader(stdout).ReadString('\n')
		if err != nil {
			ready <- struct {
				url string
				err error
			}{err: err}
			return
		}
		var response struct {
			Listening string `json:"listening"`
		}
		err = json.Unmarshal([]byte(line), &response)
		ready <- struct {
			url string
			err error
		}{url: response.Listening, err: err}
	}()
	t.Cleanup(func() {
		cancel()
		select {
		case <-model.done:
		case <-time.After(5 * time.Second):
			if cmd.Process != nil {
				_ = cmd.Process.Kill()
			}
			<-model.done
		}
	})
	select {
	case result := <-ready:
		if result.err != nil || result.url == "" {
			t.Fatalf("fake model did not publish its endpoint: %v", result.err)
		}
		model.url = result.url
		return model
	case err := <-model.done:
		t.Fatalf("fake model exited before readiness: %v", err)
	case <-time.After(30 * time.Second):
		t.Fatal("fake model readiness deadline")
	}
	return nil
}

func (model *runtimeUIDFakeModel) queue(t *testing.T, id, command, expected, completion string) {
	t.Helper()
	body, err := json.Marshal(map[string]any{
		"id": id, "summary": "Run the two-user guest privacy probe", "command": command,
		"marker": id + "-result", "expectedResult": expected, "completion": completion,
		"failureCompletion": id + "-failed",
	})
	if err != nil {
		t.Fatal(err)
	}
	request, err := http.NewRequestWithContext(t.Context(), http.MethodPost, model.url+"/__script", bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := model.client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusAccepted {
		t.Fatalf("queue fake-model script %s = %d", id, response.StatusCode)
	}
}

func (model *runtimeUIDFakeModel) requests(t *testing.T) []runtimeUIDModelRequest {
	t.Helper()
	request, err := http.NewRequestWithContext(t.Context(), http.MethodGet, model.url+"/__requests", nil)
	if err != nil {
		t.Fatal(err)
	}
	response, err := model.client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("fake-model requests = %d", response.StatusCode)
	}
	var requests []runtimeUIDModelRequest
	if err := json.NewDecoder(response.Body).Decode(&requests); err != nil {
		t.Fatal(err)
	}
	return requests
}
