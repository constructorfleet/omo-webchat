import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { commandAvailable, isRecord, stringValues } from "./omo-webchat-project-hooks-utils.js";
import { requestProjectHttp } from "./omo-webchat-project-http.js";

export async function environmentPreflight(cwd, options, signal) {
  const issues = [];
  for (const name of stringValues(options.requiredEnv)) {
    if (typeof process.env[name] !== "string" || process.env[name].length === 0) {
      issues.push({ code: "required_environment_missing", name });
    }
  }
  for (const name of stringValues(options.requiredCommands)) {
    if (!await commandAvailable(cwd, name)) {
      issues.push({ code: "required_command_missing", name });
    }
  }

  let packageManifest;
  try {
    packageManifest = JSON.parse(await readFile(join(cwd, "package.json"), "utf8"));
  } catch (error) {
    if (!isRecord(error) || error.code !== "ENOENT") throw error;
  }
  if (isRecord(packageManifest)) {
    const dependencies = ["dependencies", "devDependencies", "optionalDependencies"]
      .flatMap((key) => isRecord(packageManifest[key]) ? Object.keys(packageManifest[key]) : []);
    if (dependencies.length > 0) {
      let nodeModulesFound = true;
      try {
        await access(join(cwd, "node_modules"));
      } catch (error) {
        if (!isRecord(error) || error.code !== "ENOENT") throw error;
        nodeModulesFound = false;
      }
      const packageManager = typeof packageManifest.packageManager === "string"
        ? packageManifest.packageManager
        : "";
      let yarnPnpFound = false;
      if (!nodeModulesFound && packageManager.startsWith("yarn@")) {
        try {
          await access(join(cwd, ".pnp.cjs"));
          yarnPnpFound = true;
        } catch (error) {
          if (!isRecord(error) || error.code !== "ENOENT") throw error;
        }
      }
      if (!nodeModulesFound && !yarnPnpFound) {
        issues.push({ code: "node_dependencies_missing", manifest: "package.json" });
      }
    }
  }

  for (const service of Array.isArray(options.requiredServices) ? options.requiredServices : []) {
    if (!isRecord(service) || typeof service.name !== "string" || typeof service.url !== "string") {
      issues.push({ code: "required_service_config_invalid" });
      continue;
    }
    let url;
    try {
      url = new URL(service.url);
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      issues.push({ code: "required_service_url_invalid", name: service.name });
      continue;
    }
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username !== "" || url.password !== "") {
      issues.push({ code: "required_service_url_invalid", name: service.name });
      continue;
    }
    const timeoutMs = Number.isInteger(service.timeoutMs)
      ? Math.max(1, Math.min(service.timeoutMs, 5000))
      : 1500;
    const response = await requestProjectHttp({ url, method: "GET", timeoutMs, signal });
    if (response.status === "cancelled") {
      issues.push({ code: "required_service_cancelled", name: service.name });
      break;
    }
    if (response.status !== "response" || response.statusCode < 200 || response.statusCode >= 300) {
      issues.push({
        code: "required_service_unavailable",
        name: service.name,
        ...(response.status === "response" ? { status: response.statusCode } : {}),
      });
    }
  }

  return {
    hookId: "environment-preflight",
    status: issues.length > 0 ? "blocked" : "ready",
    issues,
  };
}
