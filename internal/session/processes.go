package session

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
)

// The process contract of the engine extension internal/engineext ships:
// three extension_request names answered on the chat's routing session and
// one extension event pushed on every change.
const (
	ProcessEventName        = "omo-webchat.processes"
	processRequestList      = "omo-webchat.processes.list"
	processRequestPeek      = "omo-webchat.processes.peek"
	processRequestTerminate = "omo-webchat.processes.terminate"
	processSnapshotVersion  = 1
)

// The engine runs as the chat owner's account, so its answers are bounded
// and shape-checked like any other untrusted input before they reach a client.
const (
	maxProcessOwners     = 64
	maxProcessesPerOwner = 64
	maxProcessDepth      = 16
	maxProcessIDBytes    = 256
	maxProcessTextBytes  = 4096
	maxProcessPeekBytes  = 16 * 1024
)

var (
	// ErrProcessControlUnavailable reports an engine that answered without the
	// process extension: started before the webchat installed it, or with
	// extensions disabled. A restart of the engine loads it.
	ErrProcessControlUnavailable = errors.New("process control unavailable in this engine")
	// ErrProcessNotFound reports an owner outside the chat's tree or a process
	// that is not running.
	ErrProcessNotFound = errors.New("process not found")
)

// ProcessSnapshot is one chat's process tree: the chat's own session first,
// then each task child under its parent.
type ProcessSnapshot struct {
	At     int64          `json:"at"`
	Owners []ProcessOwner `json:"owners"`
}

// ProcessOwner is one engine session in the tree and the processes it owns.
type ProcessOwner struct {
	SessionID       string    `json:"sessionId"`
	ParentSessionID string    `json:"parentSessionId,omitempty"`
	TaskID          string    `json:"taskId,omitempty"`
	Depth           int       `json:"depth"`
	Processes       []Process `json:"processes"`
}

// Process is one background shell, interactive terminal or monitor.
type Process struct {
	ID          string `json:"id"`
	Kind        string `json:"kind"`
	Status      string `json:"status"`
	Command     string `json:"command,omitempty"`
	Description string `json:"description,omitempty"`
	StartedAtMs *int64 `json:"startedAtMs,omitempty"`
	EndedAtMs   *int64 `json:"endedAtMs,omitempty"`
	ExitCode    *int   `json:"exitCode,omitempty"`
	Paused      bool   `json:"paused,omitempty"`
	Persistent  bool   `json:"persistent,omitempty"`
}

// ProcessOutput is the rendered screen of one running process.
type ProcessOutput struct {
	ID      string `json:"id"`
	Running bool   `json:"running"`
	Output  string `json:"output"`
}

// ProcessTermination reports each process a terminate request reached.
type ProcessTermination struct {
	SessionID string                     `json:"sessionId"`
	Results   []ProcessTerminationResult `json:"results"`
}

// ProcessTerminationResult is one kill_bash outcome.
type ProcessTerminationResult struct {
	ID    string `json:"id"`
	OK    bool   `json:"ok"`
	Error string `json:"error,omitempty"`
}

var (
	processKinds    = map[string]bool{"shell": true, "terminal": true, "monitor": true}
	processStatuses = map[string]bool{"running": true, "terminating": true, "exited": true, "terminated": true}
)

// Processes lists the chat's process tree.
func (s *Session) Processes(ctx context.Context) (ProcessSnapshot, error) {
	raw, err := s.processRequest(ctx, processRequestList, nil)
	if err != nil {
		return ProcessSnapshot{}, err
	}
	return decodeProcessSnapshot(raw)
}

// PeekProcess reads the rendered screen of one running process in the tree.
func (s *Session) PeekProcess(ctx context.Context, ownerSessionID, processID string) (ProcessOutput, error) {
	if !validProcessID(ownerSessionID) || !validProcessID(processID) {
		return ProcessOutput{}, ErrProcessNotFound
	}
	raw, err := s.processRequest(ctx, processRequestPeek, map[string]string{"sessionId": ownerSessionID, "id": processID})
	if err != nil {
		return ProcessOutput{}, err
	}
	var out ProcessOutput
	if err := json.Unmarshal(raw, &out); err != nil || out.ID != processID {
		return ProcessOutput{}, fmt.Errorf("session: malformed process output: %w", errOrMismatch(err))
	}
	out.Output = boundedTail(out.Output, maxProcessPeekBytes)
	return out, nil
}

// TerminateProcesses stops one process of an owner in the tree, or every
// running one when processID is empty.
func (s *Session) TerminateProcesses(ctx context.Context, ownerSessionID, processID string) (ProcessTermination, error) {
	if !validProcessID(ownerSessionID) || (processID != "" && !validProcessID(processID)) {
		return ProcessTermination{}, ErrProcessNotFound
	}
	data := map[string]string{"sessionId": ownerSessionID}
	if processID != "" {
		data["id"] = processID
	}
	raw, err := s.processRequest(ctx, processRequestTerminate, data)
	if err != nil {
		return ProcessTermination{}, err
	}
	var out ProcessTermination
	if err := json.Unmarshal(raw, &out); err != nil || out.SessionID != ownerSessionID {
		return ProcessTermination{}, fmt.Errorf("session: malformed termination result: %w", errOrMismatch(err))
	}
	if len(out.Results) > maxProcessesPerOwner {
		out.Results = out.Results[:maxProcessesPerOwner]
	}
	for i := range out.Results {
		out.Results[i].Error = boundedText(out.Results[i].Error)
	}
	if processID != "" && len(out.Results) == 1 && out.Results[0].Error == "not_running" {
		return out, ErrProcessNotFound
	}
	return out, nil
}

func (s *Session) processRequest(ctx context.Context, name string, data any) (json.RawMessage, error) {
	s.lifecycleMu.Lock()
	route, err := s.routeLocked()
	s.lifecycleMu.Unlock()
	if err != nil {
		return nil, err
	}
	var payload json.RawMessage
	if data != nil {
		if payload, err = json.Marshal(data); err != nil {
			return nil, err
		}
	}
	resp, err := s.client.Call(ctx, omorpc.ExtensionRequest{SessionID: route, Name: name, Data: payload})
	if err != nil {
		var stable *omorpc.StableError
		if resp != nil && !resp.Success && !errors.As(err, &stable) {
			return nil, processRequestError(resp.Error)
		}
		return nil, s.classifyRouteError(err)
	}
	return resp.Data, nil
}

func processRequestError(wire string) error {
	switch {
	case strings.Contains(wire, "owner_not_found"), strings.Contains(wire, "process_not_found"):
		return ErrProcessNotFound
	default:
		return fmt.Errorf("%w: %s", ErrProcessControlUnavailable, boundedText(wire))
	}
}

func errOrMismatch(err error) error {
	if err != nil {
		return err
	}
	return errors.New("identity mismatch")
}

func decodeProcessSnapshot(raw []byte) (ProcessSnapshot, error) {
	var wire struct {
		V      int               `json:"v"`
		At     int64             `json:"at"`
		Owners []json.RawMessage `json:"owners"`
	}
	if err := json.Unmarshal(raw, &wire); err != nil {
		return ProcessSnapshot{}, fmt.Errorf("session: malformed process snapshot: %w", err)
	}
	if wire.V != processSnapshotVersion {
		return ProcessSnapshot{}, fmt.Errorf("%w: snapshot version %d", ErrProcessControlUnavailable, wire.V)
	}
	out := ProcessSnapshot{At: wire.At, Owners: []ProcessOwner{}}
	for _, rawOwner := range wire.Owners {
		if len(out.Owners) == maxProcessOwners {
			break
		}
		var owner struct {
			SessionID       string            `json:"sessionId"`
			ParentSessionID string            `json:"parentSessionId"`
			TaskID          string            `json:"taskId"`
			Depth           int               `json:"depth"`
			Processes       []json.RawMessage `json:"processes"`
		}
		if json.Unmarshal(rawOwner, &owner) != nil || !validProcessID(owner.SessionID) {
			continue
		}
		if owner.ParentSessionID != "" && !validProcessID(owner.ParentSessionID) {
			owner.ParentSessionID = ""
		}
		if owner.TaskID != "" && !validProcessID(owner.TaskID) {
			owner.TaskID = ""
		}
		normalized := ProcessOwner{
			SessionID:       owner.SessionID,
			ParentSessionID: owner.ParentSessionID,
			TaskID:          owner.TaskID,
			Depth:           min(max(owner.Depth, 0), maxProcessDepth),
			Processes:       []Process{},
		}
		for _, rawProcess := range owner.Processes {
			if len(normalized.Processes) == maxProcessesPerOwner {
				break
			}
			var process Process
			if json.Unmarshal(rawProcess, &process) != nil || !validProcessID(process.ID) ||
				!processKinds[process.Kind] || !processStatuses[process.Status] {
				continue
			}
			process.Command = boundedText(process.Command)
			process.Description = boundedText(process.Description)
			normalized.Processes = append(normalized.Processes, process)
		}
		out.Owners = append(out.Owners, normalized)
	}
	return out, nil
}

func normalizeProcessEvent(raw []byte) (json.RawMessage, bool) {
	snapshot, err := decodeProcessSnapshot(raw)
	if err != nil {
		return nil, false
	}
	encoded, err := json.Marshal(snapshot)
	return encoded, err == nil
}

func validProcessID(value string) bool {
	if value == "" || len(value) > maxProcessIDBytes || !utf8.ValidString(value) {
		return false
	}
	for _, r := range value {
		if r < 0x20 || r == 0x7f {
			return false
		}
	}
	return true
}

func boundedText(value string) string {
	if len(value) <= maxProcessTextBytes {
		return strings.ToValidUTF8(value, "")
	}
	cut := maxProcessTextBytes
	for cut > 0 && !utf8.RuneStart(value[cut]) {
		cut--
	}
	return strings.ToValidUTF8(value[:cut], "")
}

func boundedTail(value string, limit int) string {
	if len(value) <= limit {
		return strings.ToValidUTF8(value, "")
	}
	cut := len(value) - limit
	for cut < len(value) && !utf8.RuneStart(value[cut]) {
		cut++
	}
	return strings.ToValidUTF8(value[cut:], "")
}
