//go:build runtimeqa

package api

import (
	"bufio"
	"encoding/json"
	"fmt"
	"net"
	"path/filepath"
	"strconv"
	"time"
)

func (q *primaryQA) rpc() (func(map[string]any) map[string]any, func()) {
	q.t.Helper()
	conn, err := net.DialTimeout("unix", filepath.Join(q.agent, "rpc", "rpc.sock"), 10*time.Second)
	if err != nil {
		q.t.Fatal(err)
	}
	reader := bufio.NewReader(conn)
	seq := 0
	call := func(command map[string]any) map[string]any {
		q.t.Helper()
		seq++
		id := "primary-" + strconv.Itoa(seq)
		command["id"] = id
		if err := conn.SetDeadline(time.Now().Add(120 * time.Second)); err != nil {
			q.t.Fatal(err)
		}
		if err := json.NewEncoder(conn).Encode(command); err != nil {
			q.t.Fatal(err)
		}
		q.wire = append(q.wire, map[string]any{"surface": "rpc", "direction": "sent", "command": command})
		for {
			raw, err := reader.ReadBytes('\n')
			if err != nil {
				q.t.Fatal(err)
			}
			var reply map[string]any
			if err := json.Unmarshal(raw, &reply); err != nil {
				q.t.Fatal(err)
			}
			q.wire = append(q.wire, map[string]any{"surface": "rpc", "direction": "received", "reply": reply})
			if reply["id"] != id {
				continue
			}
			if reply["success"] != true {
				q.t.Fatalf("RPC %v: %s", command["type"], raw)
			}
			data, ok := reply["data"].(map[string]any)
			if !ok {
				q.t.Fatalf("RPC data: %s", raw)
			}
			return data
		}
	}
	return call, func() {
		if err := conn.Close(); err != nil {
			q.t.Error(fmt.Errorf("close RPC: %w", err))
		}
	}
}
