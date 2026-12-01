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
  usbOutput: boolean | null;
  dcOutput: boolean | null;
  lightOutput: boolean | null;
  chargeState: ChargeState;
  chargeLimitPercent: number | null;
  acInHz: number | null;
  /** Мережа на вході AC: 0 — немає, 1 — є, 2 — невідомо */
  grid: 0 | 1 | 2;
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
  command: "acOutput" | "usbOutput" | "dcOutput" | "lightOutput" | "chargeLimit" | "chargeSource";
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

/** Журнал за 48 год кошиками по 5 хв (індекс i -> кошик end - (LEN-1) + i) */
export type Buckets = {
  step: number;
  end: number;
  stations: Record<string, { soc: (number | null)[]; grid: string; inW: (number | null)[]; outW: (number | null)[] }>;
};

export type Database = {
  stations: Record<string, StationSample>;
  history: HistoryPoint[];
  buckets?: Buckets;
  pending: PendingCommand[];
  results: CommandResult[];
  demoOverlay: Record<
    string,
    {
      acOutput?: boolean;
      usbOutput?: boolean;
      dcOutput?: boolean;
      lightOutput?: boolean;
      chargeLimitPercent?: number;
    }
  >;
};

export const STATION_IDS = ["fossibot", "aferiy"] as const;
