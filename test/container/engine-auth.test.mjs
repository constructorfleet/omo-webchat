import { afterAll, beforeAll, expect, test } from "bun:test";
import { person, startFixture } from "./fixture.mjs";
import { promotedEditorUsesChatOwnerEngine } from "./scenarios/access.mjs";

let fixture;

beforeAll(async () => {
  fixture = await startFixture();
}, 900000);

afterAll(async () => {
  await fixture?.suite.stop();
}, 900000);

test("multi-user image authenticates its owner engine and completes chat", async () => {
  const owner = person(fixture, "A");
  const editor = person(fixture, "B");
  const membership = await owner.client.request(`/api/workspaces/${fixture.pa.id}/members`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ userId: editor.userId, role: "follower" }),
  });
  expect(membership.status).toBe(201);
  await promotedEditorUsesChatOwnerEngine(fixture);
}, 900000);
