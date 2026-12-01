import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data");
const appPath = path.join(root, "homeconnect-app.json");
const tokenPath = path.join(root, "homeconnect-token.json");
const api = "https://api.home-connect.com";

const phases = {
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

const doors = {
  Open: "відчинені",
  Closed: "зачинені",
  Locked: "заблоковані",
};

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function appConfig() {
  const config = readJson(appPath);
  if (!config?.clientId || !config?.clientSecret || !config?.redirectUri) return null;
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

async function tokenRequest(body) {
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
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error_description || payload.error || "Home Connect відхилив вхід");
  writeFileSync(
    tokenPath,
    JSON.stringify(
      {
        accessToken: payload.access_token,
        refreshToken: payload.refresh_token,
        expiresAt: Date.now() + Number(payload.expires_in ?? 3600) * 1000,
      },
      null,
      2,
    ),
  );
}

export async function exchangeCode(code) {
  const config = appConfig();
  await tokenRequest({
    grant_type: "authorization_code",
    code,
    redirect_uri: config.redirectUri,
  });
}

async function accessToken() {
  const saved = readJson(tokenPath);
  if (!saved?.accessToken) return null;
  if (saved.expiresAt > Date.now() + 60_000) return saved.accessToken;
  if (!saved.refreshToken) return null;
  await tokenRequest({ grant_type: "refresh_token", refresh_token: saved.refreshToken });
  return readJson(tokenPath)?.accessToken ?? null;
}

async function apiGet(token, pathname) {
  const response = await fetch(`${api}/api${pathname}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.bsh.sdk.v1+json" },
  });
  if (response.status === 404 || response.status === 409) return null;
  if (!response.ok) throw new Error(`Home Connect ${response.status}`);
  return response.json();
}

function tail(value) {
  if (typeof value !== "string") return null;
  const piece = value.split(".").pop() ?? value;
  return piece;
}

function formatRemaining(seconds) {
  if (typeof seconds !== "number" || seconds <= 0) return null;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  if (hours <= 0) return `${minutes} хв`;
  return `${hours} год ${minutes} хв`;
}

export async function readDishwasherCloud() {
  const token = await accessToken();
  if (!token) return { authorized: false };
  const list = await apiGet(token, "/homeappliances");
  const appliances = list?.data?.homeappliances ?? [];
  const machine =
    appliances.find((item) => item.type === "Dishwasher" || item.vib === "SPV2XMX01E") ?? null;
  if (!machine) return { authorized: true, found: false };
  const [statusBody, programBody] = await Promise.all([
    apiGet(token, `/homeappliances/${encodeURIComponent(machine.haId)}/status`),
    apiGet(token, `/homeappliances/${encodeURIComponent(machine.haId)}/programs/active`),
  ]);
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
    authorized: true,
    found: true,
    name: machine.name ?? "Посудомийка",
    model: machine.vib ?? "SPV2XMX01E",
    serial: machine.haId ?? null,
    connected: machine.connected === true,
    phase: phases[operation] ?? (operation ? operation : null),
    program: program?.name ?? tail(program?.key),
    remainingLabel: remainingLabel && estimated ? `≈ ${remainingLabel}` : remainingLabel,
    progress: typeof progress === "number" ? progress : null,
    door: doors[door] ?? null,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const command = process.argv[2];
  if (command === "url") {
    console.log(authorizeUrl());
  } else if (command === "exchange") {
    await exchangeCode(process.argv[3]);
    console.log("token-saved");
  } else if (command === "read") {
    console.log(JSON.stringify(await readDishwasherCloud()));
  }
}
