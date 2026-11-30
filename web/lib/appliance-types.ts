export type AcMode = "auto" | "cool" | "dry" | "fan" | "heat";

export type AirConditioner = {
  id: "ac";
  name: "Cooper&Hunter";
  host: string | null;
  online: boolean;
  power: boolean | null;
  mode: AcMode | null;
  targetC: number | null;
  roomC: number | null;
  fan: number | null;
  updatedAt: string | null;
};

export type Dishwasher = {
  id: "dishwasher";
  name: "Посудомийка";
  model: string;
  host: string | null;
  mac: string | null;
  serial: string | null;
  firmware: string | null;
  online: boolean;
  authorized: boolean;
  phase: string | null;
  program: string | null;
  remainingLabel: string | null;
  progress: number | null;
  door: string | null;
  updatedAt: string | null;
};

export type Appliances = {
  ac: AirConditioner;
  dishwasher: Dishwasher;
};
