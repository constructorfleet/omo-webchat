import { resolve } from "node:path";

const sessionId = "qa-chat";
const bindingId = "qa-binding";
const durableSessionId = "qa-durable";
const stamp = "2026-12-10T10:00:00Z";
const todo = [
  {
    name: "Implementation",
    tasks: [
      { content: "Map the existing activity surfaces", status: "completed" },
      { content: "Build the Run sidebar", status: "completed" },
      { content: "Verify desktop and mobile layouts", status: "in_progress" },
    ],
  },
  {
    name: "Release",
    tasks: [
      { content: "Document verification evidence", status: "pending" },
    ],
  },
];
const tasks = [
  {
    task_id: "task-running",
    name: "Polish responsive sidebar",
    status: "running",
    category: "visual-engineering",
    created_at: stamp,
    updated_at: stamp,
    live_progress: {
      currentTool: "browser",
      lastAssistantLine: "Checking the tablet layout",
      turns: 4,
      toolCalls: 7,
    },
  },
  {
    task_id: "task-done",
    name: "Port activity regression tests",
    status: "completed",
    category: "deep-low",
    created_at: stamp,
    updated_at: stamp,
  },
];
const dagRun = {
  run_id: "run-sidebar-qa",
  run_key: "issue-23",
  name: "Issue #23 Run sidebar",
  status: "running",
  created_at: stamp,
  updated_at: stamp,
  counts: {
    total: 4,
    pending: 1,
    blocked: 0,
    scheduled: 0,
    running: 1,
    completed: 2,
    failed: 0,
    cancelled: 0,
    skipped: 0,
  },
  nodes: [
    {
      id: "survey",
      label: "Survey",
      prompt: "Map the current activity UI",
      depends_on: [],
      state: "completed",
      task_id: "task-survey",
      started_at: stamp,
      completed_at: stamp,
    },
    {
      id: "sidebar",
      label: "Sidebar",
      prompt: "Build the Run sidebar",
      depends_on: ["survey"],
      state: "completed",
      task_id: "task-sidebar",
      started_at: stamp,
      completed_at: stamp,
    },
    {
      id: "qa",
      label: "Visual QA",
      prompt: "Verify responsive behavior",
      depends_on: ["sidebar"],
      state: "running",
      task_id: "task-running",
      started_at: stamp,
    },
    {
      id: "report",
      label: "Report",
      prompt: "Write the final evidence report",
      depends_on: ["qa"],
      state: "pending",
    },
  ],
  edges: [
    { from: "survey", to: "sidebar" },
    { from: "sidebar", to: "qa" },
    { from: "qa", to: "report" },
  ],
  waves: [
    { index: 0, node_ids: ["survey"] },
    { index: 1, node_ids: ["sidebar"] },
    { index: 2, node_ids: ["qa"] },
    { index: 3, node_ids: ["report"] },
  ],
};
const chat = {
  id: sessionId,
  name: "Issue #23 visual QA",
  provider: "omo",
};
const model = {
  provider: "anthropic",
  modelId: "claude-opus-5-5",
  name: "Claude Opus 5.5",
};
const dist = resolve(import.meta.dirname, "../../frontend/dist");
let layout = { kind: "leaf", id: "qa-pane", sessionId };
const sockets = new Set();

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request, instance) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === "/api/v2/ws" && instance.upgrade(request)) return;
    if (path === "/api/auth/check") return new Response(null, { status: 204 });
    if (path === "/api/providers") {
      return Response.json([
        { id: "omo", label: "OmO", binary: "fixture", available: true },
      ]);
    }
    if (path === "/api/workspaces") {
      return Response.json([
        {
          id: "qa-workspace",
          name: "Run sidebar QA",
          path: "/qa/run-sidebar",
          chats: [chat],
        },
      ]);
    }
    if (path === "/api/sessions/live") return Response.json({ sessions: [sessionId] });
    if (path === "/api/workspaces/qa-workspace/sessions") {
      return Response.json({
        items: [{ ...chat, source: "stored", recencyMs: Date.now() }],
        nextCursor: "",
      });
    }
    if (path.endsWith("/goal")) {
      return Response.json({
        goal: {
          status: "active",
          objective: "Replace the hidden activity shelf with a discoverable Run sidebar.",
        },
      });
    }
    if (path.endsWith("/activity")) {
      return Response.json({
        history: {
          task: {
            parent_session_id: durableSessionId,
            truncated_tasks: false,
            tasks,
          },
          dag: {
            parent_session_id: durableSessionId,
            truncated_runs: false,
            runs: [dagRun],
          },
        },
        task_digest: {
          tasks: tasks.map((task) => ({
            task_id: task.task_id,
            status: task.status,
          })),
          truncated: false,
        },
        dag_digest: {
          runs: [{
            run_id: dagRun.run_id,
            status: dagRun.status,
            running_task_ids: ["task-running"],
          }],
          truncated: false,
        },
      });
    }
    if (path.endsWith("/tasks")) {
      return Response.json({
        parent_session_id: durableSessionId,
        truncated_tasks: false,
        tasks,
      });
    }
    if (path.endsWith("/dag-runs")) {
      return Response.json({
        runs: [{
          run_id: dagRun.run_id,
          run_key: dagRun.run_key,
          name: dagRun.name,
          status: dagRun.status,
          total: dagRun.counts.total,
          updated_at: dagRun.updated_at,
          content_token: "run-sidebar-qa",
        }],
        next_cursor: null,
      });
    }
    if (path.endsWith(`/dag-runs/${dagRun.run_id}`)) {
      return Response.json({
        complete: true,
        content_token: "run-sidebar-qa",
        run: dagRun,
      });
    }
    if (path === "/api/layout") {
      if (request.method === "PUT") layout = await request.json();
      return Response.json({ layout });
    }
    if (path.startsWith("/api/")) {
      return new Response(`Unexpected fixture request: ${path}`, { status: 404 });
    }
    const file = Bun.file(resolve(dist, path === "/" ? "index.html" : path.slice(1)));
    return await file.exists()
      ? new Response(file)
      : new Response("Not found", { status: 404 });
  },
  websocket: {
    open(socket) {
      sockets.add(socket);
      socket.send(JSON.stringify({ type: "hello", version: 2, serverVersion: "qa" }));
    },
    close(socket) {
      sockets.delete(socket);
    },
    message(socket, raw) {
      const frame = JSON.parse(String(raw));
      const send = (body) => socket.send(JSON.stringify({ sessionId, ...body }));
      if (frame.type === "chat.create") {
        send({
          type: "ready",
          resumed: true,
          piSessionId: durableSessionId,
          bindingId,
        });
        send({
          type: "state",
          isStreaming: false,
          isCompacting: false,
          model,
          thinkingLevel: "medium",
        });
        send({ type: "models", models: [model] });
        send({ type: "commands", commands: [] });
        send({
          type: "entries",
          entries: [
            {
              id: "entry-user",
              parentId: null,
              type: "message",
              message: {
                role: "user",
                content: "Make workflow progress easier to understand.",
              },
            },
            {
              id: "entry-assistant",
              parentId: "entry-user",
              type: "message",
              message: {
                role: "assistant",
                content: "I moved todos, agents, and DAG progress into the Run sidebar.",
              },
            },
          ],
          leafId: "entry-assistant",
          final: true,
        });
        send({
          type: "chat.todo",
          durableSessionId,
          bindingId,
          requestGeneration: 1,
          status: "ready",
          source: {
            kind: "custom",
            leafId: "entry-assistant",
            entryId: "todo-state",
            entryIndex: 2,
          },
          phases: todo,
        });
        send({
          type: "extensionEvent",
          name: "omo.task.updated",
          data: {
            parent_session_id: durableSessionId,
            truncated_tasks: false,
            tasks,
            agent_running_count: 1,
            agent_total_count: 2,
          },
        });
        send({
          type: "extensionEvent",
          name: "omo.dag.updated",
          data: {
            parent_session_id: durableSessionId,
            truncated_runs: false,
            runs: [dagRun],
            run_running_count: 1,
            run_total_count: 1,
          },
        });
      } else if (frame.type === "chat.stats") {
        send({
          type: "stats",
          cost: 0,
          contextUsage: {
            tokens: 1200,
            contextWindow: 200000,
            percent: 0.6,
          },
        });
      } else if (frame.type === "chat.models") {
        send({ type: "models", models: [model] });
      }
    },
  },
});

const stop = async () => {
  for (const socket of sockets) socket.close();
  await server.stop(true);
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
console.log(`RUN_SIDEBAR_QA_READY ${server.url}`);
await new Promise(() => undefined);
