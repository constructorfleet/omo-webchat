import { expect } from "bun:test";
import { join } from "node:path";
import { ChatSocket, assertChatToolResult, configureEngine, createChat, createProject } from "../client.mjs";
import { projectPath } from "../fixture.mjs";
import { signIn } from "../oidc-client.mjs";
import { ContainerSuite, queueModelScript } from "../runtime.mjs";

// Runs rootless Podman, the Docker API socket and a recorded virtual display
// through a real engine, so the engine environment and subordinate IDs count.
export async function podmanAndDisplayRunAsTheChatOwner() {
  const suite = new ContainerSuite();
  suite.project = `row37-extras-${crypto.randomUUID().replaceAll("-", "").slice(0, 10)}`;
  suite.extraComposeFiles = [join(import.meta.dir, "../extras.override.yaml")];
  try {
    await suite.start();
    const owner = await signIn(suite, "row37-a", "Row37A");
    const project = await createProject(suite, owner.client, "Row37 Extras", projectPath("row37-extras"));
    const users = await signIn(suite, "row37-admin", "Row37Admin");
    const listed = await users.client.json("/api/admin/users");
    const account = listed.payload.find((user) => user.email === "row37-a@example.test")?.osAccount;
    expect(account).toBeTruthy();
    await configureEngine(suite, account);
    const chat = await createChat(owner.client, project.id, "extras");

    const script = {
      id: "scenario-11-extras",
      authorization: `Bearer row37-direct-provider-key-${account}`,
      command: [
        "set -e",
        "podman run --rm docker.io/library/alpine:3 sh -c 'echo row37-podman-$(id -u)'",
        "podman-socket >/dev/null",
        "printf 'row37-api-%s\\n' \"$(curl -s --unix-socket \"${DOCKER_HOST#unix://}\" http://d/_ping)\"",
        "with-display --size 640x480 --record \"$HOME/.tmp/row37.mp4\" -- sh -c 'xdpyinfo | grep -q 640x480; sleep 1'",
        "test -s \"$HOME/.tmp/row37.mp4\" && echo row37-display-recorded",
      ].join("\n"),
      expectedResult: "row37-display-recorded",
      completion: "row37-extras-complete",
      failureCompletion: "row37-extras-failed",
    };
    await queueModelScript(suite, script);
    const socket = new ChatSocket(owner.client);
    try {
      await socket.connect();
      expect(await socket.bind(project.id, chat.id)).toMatchObject({ type: "ready" });
      await socket.setModel();
      socket.sendPrompt(chat.id, "Run the extras probe scenario-11-extras");
      const { result } = await assertChatToolResult(suite, socket, script);
      // Root inside the user's namespace, not the engine's own UID.
      expect(result).toContain("row37-podman-0");
      expect(result).toContain("row37-api-OK");
    } finally {
      socket.close();
    }
  } finally {
    await suite.stop();
  }
}
