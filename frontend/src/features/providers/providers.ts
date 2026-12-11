import { apiJson, apiVoid } from "../../lib/api";
import { isRecord, optBoolean, optString, reqString } from "../../lib/chatWsParseFields";

export interface UserProvider {
  readonly id: string;
  readonly name: string;
  readonly displayNameKey?: "providers.anthropic" | "providers.anthropicSubscription";
  readonly configured: boolean;
  readonly source?: string;
  readonly sharedAvailable: boolean;
  readonly usingSharedKey: boolean;
  readonly supportsOAuth: boolean;
  readonly supportsApiKey: boolean;
}

export interface ProviderLoginStart {
  readonly url: string;
  readonly apiKeyEndpoint: string;
  /** The provider redirects to a loopback address on the server; the user pastes that address back. */
  readonly localCallback: boolean;
}

function parseUserProvider(value: unknown): UserProvider | null {
  if (!isRecord(value)) return null;
  const id = reqString(value, "id");
  const name = optString(value, "name");
  const rawStatus = value["status"];
  if (id === null || id.trim() === "" || name === null) return null;

  let configured = false;
  let source: string | undefined;
  if (rawStatus !== undefined && rawStatus !== null) {
    if (!isRecord(rawStatus)) return null;
    const statusConfigured = optBoolean(rawStatus, "configured");
    const statusSource = optString(rawStatus, "source");
    if (statusConfigured === null || statusSource === null) return null;
    configured = statusConfigured ?? false;
    source = statusSource;
  }

  const sharedAvailable = optBoolean(value, "sharedAvailable");
  const usingSharedKey = optBoolean(value, "usingSharedKey");
  const authType = optString(value, "authType");
  if (sharedAvailable === null || usingSharedKey === null || authType === null) return null;
  // Anthropic's stable provider IDs are the authority when an engine omits or
  // misreports method rows: API access never has an OAuth login, while the
  // subscription provider accepts both OAuth and an API key.
  const supportsOAuth = id === "anthropic"
    ? false
    : id === "anthropic-subscription" || authType === undefined || authType === "oauth";
  const supportsApiKey = id === "anthropic"
    || id === "anthropic-subscription"
    || authType === undefined
    || authType === "api_key";

  return {
    id,
    name: name ?? id,
    ...(id === "anthropic"
      ? { displayNameKey: "providers.anthropic" as const }
      : id === "anthropic-subscription"
        ? { displayNameKey: "providers.anthropicSubscription" as const }
        : {}),
    configured,
    ...(source === undefined ? {} : { source }),
    sharedAvailable: sharedAvailable ?? false,
    usingSharedKey: usingSharedKey ?? false,
    supportsOAuth,
    supportsApiKey,
  };
}

// omo lists a provider once per auth method; join those rows by id.
function mergeAuthMethods(providers: readonly UserProvider[]): readonly UserProvider[] {
  const byId = new Map<string, UserProvider>();
  for (const provider of providers) {
    const prior = byId.get(provider.id);
    if (prior === undefined) {
      byId.set(provider.id, provider);
      continue;
    }
    const configuredRow = prior.configured ? prior : provider;
    byId.set(provider.id, {
      ...prior,
      configured: prior.configured || provider.configured,
      ...(configuredRow.source === undefined ? {} : { source: configuredRow.source }),
      sharedAvailable: prior.sharedAvailable || provider.sharedAvailable,
      usingSharedKey: prior.usingSharedKey || provider.usingSharedKey,
      supportsOAuth: prior.supportsOAuth || provider.supportsOAuth,
      supportsApiKey: prior.supportsApiKey || provider.supportsApiKey,
    });
  }
  return [...byId.values()];
}

export async function listUserProviders(signal?: AbortSignal): Promise<readonly UserProvider[]> {
  const response = await apiJson<unknown>(
    "/api/me/providers",
    signal === undefined ? {} : { signal },
  );
  if (!isRecord(response) || !Array.isArray(response["providers"])) {
    throw new TypeError("Invalid provider list response");
  }
  const providers = response["providers"].map(parseUserProvider);
  if (providers.some((provider) => provider === null)) {
    throw new TypeError("Invalid provider list response");
  }
  return mergeAuthMethods(providers.filter((provider): provider is UserProvider => provider !== null));
}

export async function startUserProviderLogin(provider: string): Promise<ProviderLoginStart> {
  const response = await apiJson<unknown>(
    `/api/me/providers/${encodeURIComponent(provider)}/login`,
    { method: "POST" },
  );
  if (!isRecord(response)) throw new TypeError("Invalid provider login response");
  const url = reqString(response, "url");
  const apiKeyEndpoint = reqString(response, "apiKeyEndpoint");
  const localCallback = optBoolean(response, "localCallback");
  if (url === null || apiKeyEndpoint === null || localCallback === null) {
    throw new TypeError("Invalid provider login response");
  }
  return { url, apiKeyEndpoint, localCallback: localCallback ?? false };
}

export async function saveUserProviderKey(
  provider: string,
  key: string,
  region?: string,
): Promise<void> {
  await apiVoid(`/api/me/providers/${encodeURIComponent(provider)}/api-key`, {
    method: "POST",
    body: { key, ...(region === undefined || region === "" ? {} : { region }) },
  });
}

export async function disconnectUserProvider(provider: string): Promise<void> {
  await apiVoid(`/api/me/providers/${encodeURIComponent(provider)}`, { method: "DELETE" });
}

export async function cancelUserProviderLogin(): Promise<void> {
  await apiVoid("/api/me/provider-login/cancel", { method: "POST" });
}
