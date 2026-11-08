export type Capability = { supported: boolean; reason: string };

export type ChargeState = "charging" | "discharging" | "idle" | "unknown";

export type StationSample = {
  stationId: string;
  name: string;
  model: string;
  protocol: string;
  source: string;
  link: string;
  socPercent: number | null;
  inputWatts: number | null;
  outputWatts: number | null;
  libraryTotalWatts: number | null;
  voltage: number | null;
  current: number | null;
  remainingMinutes: number | null;
  temperatureC: number | null;
  acOutput: boolean | null;
  chargeState: ChargeState;
  chargeLimitPercent: number | null;
  timestamp: string;
  capabilities: {
    acOutput: Capability;
    chargeLimit: Capability;
    chargeSource: Capability;
  };
};

export type HistoryPoint = {
  stationId: string;
  t: string;
  soc: number | null;
  inputWatts: number | null;
  outputWatts: number | null;
};

export type PendingCommand = {
  id: string;
  stationId: string;
  command: "acOutput" | "chargeLimit" | "chargeSource";
  value: boolean | number | string;
  createdAt: string;
};

export type CommandResult = {
  id: string;
  stationId: string;
  command: string;
  status: string;
  reason: string;
};

export type Database = {
  stations: Record<string, StationSample>;
  history: HistoryPoint[];
  pending: PendingCommand[];
  results: CommandResult[];
  demoOverlay: Record<string, { acOutput?: boolean; chargeLimitPercent?: number }>;
};

export const STATION_IDS = ["fossibot", "aferiy"] as const;
