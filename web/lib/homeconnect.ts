import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.join(process.cwd(), "data");
const appPath = path.join(root, "homeconnect-app.json");
const tokenPath = path.join(root, "homeconnect-token.json");
const api = "https://api.home-connect.com";

const phases: Record<string, string> = {
  Inactive: "очікує",
  Ready: "готова",
  DelayedStart: "відкладений старт",
  Run: "працює",
  Pause: "пауза",
  ActionRequired: "потрібна дія",
  Finished: "завершено",
  Error: "помилка",
  Aborting: "зупиняється",
};

const doors: Record<string, string> = {
  Open: "відчинені",
  Closed: "зачинені",
  Locked: "заблоковані",
};

type AppConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  state?: string;
};

type TokenFile = {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
};

type StatusRow = { key?: string; value?: string | number | boolean };
type ProgramBody = { data?: { key?: string; name?: string; options?: StatusRow[] } };
type Appliance = { haId?: string; name?: string; type?: string; vib?: string; connected?: boolean };

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

function appConfig() {
  const config = readJson<AppConfig>(appPath);
  if (!config?.clientId || !config.clientSecret || !config.redirectUri) return null;
  return config;
}

export function authorizeUrl() {
  const config = appConfig();
  if (!config) return null;
  const query = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: "IdentifyAppliance Monitor Dishwasher-Monitor",
    state: config.state ?? "hs-dish-1",
  });
  return `${api}/security/oauth/authorize?${query}`;
}

async function tokenRequest(body: Record<string, string>) {
  const config = appConfig();
  if (!config) throw new Error("Немає ключів Home Connect");
  const response = await fetch(`${api}/security/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      ...body,
    }),
  });
  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
    error_description?: string;
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  if (!response.ok || !payload.access_token) {
    throw new Error(payload.error_description || payload.error || "Home Connect відхилив вхід");
  }
  const previous = readJson<TokenFile>(tokenPath);
  writeFileSync(
    tokenPath,
    JSON.stringify(
      {
        accessToken: payload.access_token,
        refreshToken: payload.refresh_token ?? previous?.refreshToken,
        expiresAt: Date.now() + Number(payload.expires_in ?? 3600) * 1000,
      },
      null,
      2,
    ),
  );
}

export async function exchangeCode(code: string) {
  const config = appConfig();
  if (!config) throw new Error("Немає ключів Home Connect");
  await tokenRequest({
    grant_type: "authorization_code",
    code,
    redirect_uri: config.redirectUri,
  });
}

async function accessToken() {
  const saved = readJson<TokenFile>(tokenPath);
  if (!saved?.accessToken) return null;
  if (saved.expiresAt > Date.now() + 60_000) return saved.accessToken;
  if (!saved.refreshToken) return null;
  await tokenRequest({ grant_type: "refresh_token", refresh_token: saved.refreshToken });
  return readJson<TokenFile>(tokenPath)?.accessToken ?? null;
}

async function apiGet(token: string, pathname: string) {
  const response = await fetch(`${api}/api${pathname}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.bsh.sdk.v1+json" },
  });
  if (response.status === 404 || response.status === 409) return null;
  if (!response.ok) throw new Error(`Home Connect ${response.status}`);
  return response.json() as Promise<{
    data?: { homeappliances?: Appliance[]; status?: StatusRow[] };
  }>;
}

function tail(value: string | number | boolean | undefined) {
  if (typeof value !== "string") return null;
  return value.split(".").pop() ?? value;
}

function formatRemaining(seconds: number | null) {
  if (seconds == null || seconds <= 0) return null;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  if (hours <= 0) return `${minutes} хв`;
  return `${hours} год ${minutes} хв`;
}

export async function readDishwasherCloud() {
  const token = await accessToken();
  if (!token) return { authorized: false as const };
  const list = await apiGet(token, "/homeappliances");
  const appliances = list?.data?.homeappliances ?? [];
  const machine = appliances.find((item) => item.type === "Dishwasher" || item.vib === "SPV2XMX01E") ?? null;
  if (!machine?.haId) return { authorized: true as const, found: false as const };
  const [statusBody, programResponse] = await Promise.all([
    apiGet(token, `/homeappliances/${encodeURIComponent(machine.haId)}/status`),
    fetch(`${api}/api/homeappliances/${encodeURIComponent(machine.haId)}/programs/active`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.bsh.sdk.v1+json" },
    }),
  ]);
  const programBody = programResponse.ok ? ((await programResponse.json()) as ProgramBody) : null;
  const rows = statusBody?.data?.status ?? [];
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const operation = tail(byKey.get("BSH.Common.Status.OperationState")?.value);
  const door = tail(byKey.get("BSH.Common.Status.DoorState")?.value);
  const program = programBody?.data;
  const options = new Map((program?.options ?? []).map((row) => [row.key, row]));
  const remaining =
    options.get("BSH.Common.Option.RemainingProgramTime")?.value ??
    byKey.get("BSH.Common.Option.RemainingProgramTime")?.value;
  const progress =
    options.get("BSH.Common.Option.ProgramProgress")?.value ??
    byKey.get("BSH.Common.Option.ProgramProgress")?.value;
  const estimated = options.get("BSH.Common.Option.RemainingProgramTimeIsEstimated")?.value === true;
  const remainingLabel = formatRemaining(typeof remaining === "number" ? remaining : null);
  return {
    authorized: true as const,
    found: true as const,
    name: machine.name ?? "Посудомийка",
    model: machine.vib ?? "SPV2XMX01E",
    serial: machine.haId,
    connected: machine.connected === true,
    phase: (operation && phases[operation]) || operation,
    program: program?.name ?? tail(program?.key),
    remainingLabel: remainingLabel && estimated ? `≈ ${remainingLabel}` : remainingLabel,
    progress: typeof progress === "number" ? progress : null,
    door: (door && doors[door]) || null,
  };
}
