import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

function workflow(name) {
  return Bun.YAML.parse(readFileSync(path.join(root, ".github/workflows", name), "utf8"));
}

test("container image inputs pin compatible OmO and Bun runtimes", () => {
  const dockerfile = readFileSync(path.join(root, "Dockerfile"), "utf8");
  const compose = Bun.YAML.parse(readFileSync(path.join(root, "docker-compose.example.yml"), "utf8"));
  const release = workflow("release-please.yaml");
  const packages = workflow("package-ci.yaml");
  const build = release.jobs.image.steps.find((step) => step.uses === "docker/build-push-action@v6");
  const imageCheck = packages.jobs.build.steps.find((step) => step.name === "Check the multi-platform image builds");

  expect(dockerfile).toContain("ARG OMO_VERSION=5.1.135");
  expect(dockerfile).toContain("ARG BUN_VERSION=1.4.2");
  expect(dockerfile).toContain('"bun@${BUN_VERSION}"');
  expect(dockerfile).toContain('"omo-ai@${OMO_VERSION}"');
  expect(dockerfile).toContain("ENV TH_MANAGED_BY_IMAGE=1");
  expect(build.with["build-args"]).toContain("OMO_VERSION=5.1.135");
  expect(build.with["build-args"]).toContain("BUN_VERSION=1.4.2");
  expect(imageCheck.env.OMO_VERSION).toBe("5.1.135");
  expect(imageCheck.env.BUN_VERSION).toBe("1.4.2");
  expect(compose.services["omo-webchat"].build.args.OMO_VERSION).toBe("${OMO_VERSION:-5.1.135}");
  expect(compose.services["omo-webchat"].build.args.BUN_VERSION).toBe("${BUN_VERSION:-1.4.2}");
});
