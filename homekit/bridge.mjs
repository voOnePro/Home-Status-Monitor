import { randomInt } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  Accessory,
  Bridge,
  Categories,
  Characteristic,
  HAPStorage,
  Service,
  uuid,
} from "@homebridge/hap-nodejs";

const root = path.dirname(fileURLToPath(import.meta.url));
const persist = path.join(root, "persist");
const pairingPath = path.join(root, "pairing.json");
const stationsUrl = process.env.HOMESTATUS_URL ?? "http://127.0.0.1:3000";

const stations = [
  { id: "fossibot", name: "Тільки на комп'ютер", model: "Fossibot F2400" },
  { id: "aferiy", name: "На квартиру", model: "Aferiy P210" },
];

function pin() {
  for (;;) {
    const digits = randomInt(0, 100_000_000).toString().padStart(8, "0");
    const same = /^(\d)\1{7}$/.test(digits);
    const steps = [...digits].map(Number);
    const rising = steps.every((value, index) => index === 0 || value === steps[index - 1] + 1);
    const falling = steps.every((value, index) => index === 0 || value === steps[index - 1] - 1);
    if (same || rising || falling) continue;
    return `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`;
  }
}

function pairing() {
  try {
    return JSON.parse(readFileSync(pairingPath, "utf8"));
  } catch {
    const created = {
      username: "1C:69:20:D9:8C:51",
      pincode: pin(),
      setupID: "HS01",
    };
    writeFileSync(pairingPath, JSON.stringify(created, null, 2));
    return created;
  }
}

mkdirSync(persist, { recursive: true });
HAPStorage.setCustomStoragePath(persist);
const identity = pairing();

const bridge = new Bridge("HomeStatus", uuid.generate("homestatus-bridge"));
const info = bridge.getService(Service.AccessoryInformation);
info.setCharacteristic(Characteristic.Manufacturer, "HomeStatus");
info.setCharacteristic(Characteristic.Model, "ESP32");
info.setCharacteristic(Characteristic.SerialNumber, identity.username);
info.setCharacteristic(Characteristic.FirmwareRevision, "1.0.0");

const handles = new Map();

for (const station of stations) {
  const accessory = new Accessory(station.name, uuid.generate(`homestatus-${station.id}`));
  accessory.category = Categories.OUTLET;
  const about = accessory.getService(Service.AccessoryInformation);
  about.setCharacteristic(Characteristic.Manufacturer, "HomeStatus");
  about.setCharacteristic(Characteristic.Model, station.model);
  about.setCharacteristic(Characteristic.SerialNumber, station.id);
  about.setCharacteristic(Characteristic.FirmwareRevision, "1.0.0");

  const outlet = accessory.addService(Service.Outlet, "Вихід AC", "ac");
  const battery = accessory.addService(Service.Battery, "Заряд", "battery");
  const link = accessory.addService(Service.ContactSensor, "Зв'язок", "link");
  const usb = accessory.addService(Service.Switch, "USB", "usb");
  const dc = accessory.addService(Service.Switch, "DC", "dc");
  const lamp = accessory.addService(Service.Lightbulb, "Ліхтар", "light");
  const state = {
    ac: false,
    usb: false,
    dc: false,
    light: false,
    soc: null,
    charge: "unknown",
    watts: 0,
    linked: false,
  };

  const bindSwitch = (service, key, command) => {
    service
      .getCharacteristic(Characteristic.On)
      .onGet(() => state[key] === true)
      .onSet(async (value) => {
        const next = Boolean(value);
        if (next === state[key]) return;
        const response = await fetch(`${stationsUrl}/api/commands`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ stationId: station.id, command, value: next }),
        });
        if (!response.ok) throw new Error(`Команду для ${station.name} відхилено`);
        state[key] = next;
      });
  };
  bindSwitch(outlet, "ac", "acOutput");
  bindSwitch(usb, "usb", "usbOutput");
  bindSwitch(dc, "dc", "dcOutput");
  bindSwitch(lamp, "light", "lightOutput");
  outlet.getCharacteristic(Characteristic.OutletInUse).onGet(() => state.watts > 5);

  link.getCharacteristic(Characteristic.ContactSensorState).onGet(() =>
    state.linked
      ? Characteristic.ContactSensorState.CONTACT_DETECTED
      : Characteristic.ContactSensorState.CONTACT_NOT_DETECTED,
  );
  link.getCharacteristic(Characteristic.StatusFault).onGet(() =>
    state.linked ? Characteristic.StatusFault.NO_FAULT : Characteristic.StatusFault.GENERAL_FAULT,
  );

  battery.getCharacteristic(Characteristic.BatteryLevel).onGet(() => state.soc ?? 0);
  battery.getCharacteristic(Characteristic.ChargingState).onGet(() =>
    state.charge === "charging" ? Characteristic.ChargingState.CHARGING : Characteristic.ChargingState.NOT_CHARGING,
  );
  battery.getCharacteristic(Characteristic.StatusLowBattery).onGet(() =>
    (state.soc ?? 100) < 20
      ? Characteristic.StatusLowBattery.BATTERY_LEVEL_LOW
      : Characteristic.StatusLowBattery.BATTERY_LEVEL_NORMAL,
  );

  bridge.addBridgedAccessory(accessory);
  handles.set(station.id, { state, outlet, battery, link, usb, dc, lamp });
}

async function refresh() {
  const response = await fetch(`${stationsUrl}/api/stations`, { cache: "no-store" });
  if (!response.ok) return;
  const payload = await response.json();
  for (const sample of payload.stations ?? []) {
    const handle = handles.get(sample.stationId);
    if (!handle) continue;
    const ac = sample.acOutput === true;
    const usbOn = sample.usbOutput === true;
    const dcOn = sample.dcOutput === true;
    const lightOn = sample.lightOutput === true;
    const linked = sample.link === "connected";
    const soc = typeof sample.socPercent === "number" ? Math.max(0, Math.min(100, Math.round(sample.socPercent))) : null;
    const watts = typeof sample.outputWatts === "number" ? sample.outputWatts : 0;
    handle.state.ac = ac;
    handle.state.usb = usbOn;
    handle.state.dc = dcOn;
    handle.state.light = lightOn;
    handle.state.linked = linked;
    handle.state.soc = soc;
    handle.state.charge = sample.chargeState;
    handle.state.watts = watts;
    handle.outlet.updateCharacteristic(Characteristic.On, ac);
    handle.outlet.updateCharacteristic(Characteristic.OutletInUse, watts > 5);
    handle.usb.updateCharacteristic(Characteristic.On, usbOn);
    handle.dc.updateCharacteristic(Characteristic.On, dcOn);
    handle.lamp.updateCharacteristic(Characteristic.On, lightOn);
    handle.link.updateCharacteristic(
      Characteristic.ContactSensorState,
      linked
        ? Characteristic.ContactSensorState.CONTACT_DETECTED
        : Characteristic.ContactSensorState.CONTACT_NOT_DETECTED,
    );
    handle.link.updateCharacteristic(
      Characteristic.StatusFault,
      linked ? Characteristic.StatusFault.NO_FAULT : Characteristic.StatusFault.GENERAL_FAULT,
    );
    if (soc != null) handle.battery.updateCharacteristic(Characteristic.BatteryLevel, soc);
    handle.battery.updateCharacteristic(
      Characteristic.ChargingState,
      sample.chargeState === "charging" ? Characteristic.ChargingState.CHARGING : Characteristic.ChargingState.NOT_CHARGING,
    );
    handle.battery.updateCharacteristic(
      Characteristic.StatusLowBattery,
      (soc ?? 100) < 20
        ? Characteristic.StatusLowBattery.BATTERY_LEVEL_LOW
        : Characteristic.StatusLowBattery.BATTERY_LEVEL_NORMAL,
    );
  }
}

const climate = new Accessory("Cooper&Hunter", uuid.generate("homestatus-cooperhunter"));
climate.category = Categories.AIR_CONDITIONER;
const climateInfo = climate.getService(Service.AccessoryInformation);
climateInfo.setCharacteristic(Characteristic.Manufacturer, "Cooper&Hunter");
climateInfo.setCharacteristic(Characteristic.Model, "Gree");
climateInfo.setCharacteristic(Characteristic.SerialNumber, "c03937b0c4ad");
climateInfo.setCharacteristic(Characteristic.FirmwareRevision, "1.0.0");
const heater = climate.addService(Service.HeaterCooler, "Клімат", "climate");
heater.getCharacteristic(Characteristic.TemperatureDisplayUnits).updateValue(Characteristic.TemperatureDisplayUnits.CELSIUS);
const climateState = { power: false, mode: "cool", target: 19, room: 20, fan: 0 };

async function climateCommand(command, value) {
  const response = await fetch(`${stationsUrl}/api/appliances`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ device: "ac", command, value }),
  });
  if (!response.ok) throw new Error("Кондиціонер не прийняв команду");
}

heater
  .getCharacteristic(Characteristic.Active)
  .onGet(() => (climateState.power ? Characteristic.Active.ACTIVE : Characteristic.Active.INACTIVE))
  .onSet(async (value) => {
    const next = value === Characteristic.Active.ACTIVE;
    if (next === climateState.power) return;
    await climateCommand("power", next);
    climateState.power = next;
  });
heater
  .getCharacteristic(Characteristic.TargetHeaterCoolerState)
  .onGet(() => {
    if (climateState.mode === "heat") return Characteristic.TargetHeaterCoolerState.HEAT;
    if (climateState.mode === "cool") return Characteristic.TargetHeaterCoolerState.COOL;
    return Characteristic.TargetHeaterCoolerState.AUTO;
  })
  .onSet(async (value) => {
    const mode = value === Characteristic.TargetHeaterCoolerState.HEAT ? "heat" : value === Characteristic.TargetHeaterCoolerState.COOL ? "cool" : "auto";
    if (mode === climateState.mode) return;
    await climateCommand("mode", mode);
    climateState.mode = mode;
  });
heater.getCharacteristic(Characteristic.CurrentTemperature).onGet(() => climateState.room);
for (const threshold of [Characteristic.CoolingThresholdTemperature, Characteristic.HeatingThresholdTemperature]) {
  heater
    .getCharacteristic(threshold)
    .onGet(() => climateState.target)
    .onSet(async (value) => {
      const next = Math.max(16, Math.min(30, Math.round(Number(value))));
      if (next === climateState.target) return;
      await climateCommand("targetC", next);
      climateState.target = next;
    });
}
heater
  .getCharacteristic(Characteristic.RotationSpeed)
  .onGet(() => climateState.fan * 20)
  .onSet(async (value) => {
    const next = Math.max(0, Math.min(5, Math.round(Number(value) / 20)));
    if (next === climateState.fan) return;
    await climateCommand("fan", next);
    climateState.fan = next;
  });
heater.getCharacteristic(Characteristic.CurrentHeaterCoolerState).onGet(() => {
  if (!climateState.power) return Characteristic.CurrentHeaterCoolerState.INACTIVE;
  if (climateState.mode === "heat") return Characteristic.CurrentHeaterCoolerState.HEATING;
  if (climateState.mode === "cool") return Characteristic.CurrentHeaterCoolerState.COOLING;
  return Characteristic.CurrentHeaterCoolerState.IDLE;
});
bridge.addBridgedAccessory(climate);

const dishwasher = new Accessory("Посудомийка", uuid.generate("homestatus-dishwasher"));
dishwasher.category = Categories.SENSOR;
const dishInfo = dishwasher.getService(Service.AccessoryInformation);
dishInfo.setCharacteristic(Characteristic.Manufacturer, "Bosch");
dishInfo.setCharacteristic(Characteristic.Model, "SPV2XMX01E");
dishInfo.setCharacteristic(Characteristic.SerialNumber, "400100522129002774");
dishInfo.setCharacteristic(Characteristic.FirmwareRevision, "1.0.0");
const dishRun = dishwasher.addService(Service.OccupancySensor, "Посудомийка", "run");
dishRun.setPrimaryService(true);
const dishDoor = dishwasher.addService(Service.ContactSensor, "Дверцята", "door");
const dishState = { online: false, running: false, doorClosed: true, doorKnown: false };
dishRun.getCharacteristic(Characteristic.OccupancyDetected).onGet(() =>
  dishState.running
    ? Characteristic.OccupancyDetected.OCCUPANCY_DETECTED
    : Characteristic.OccupancyDetected.OCCUPANCY_NOT_DETECTED,
);
dishRun.getCharacteristic(Characteristic.StatusFault).onGet(() =>
  dishState.online ? Characteristic.StatusFault.NO_FAULT : Characteristic.StatusFault.GENERAL_FAULT,
);
dishDoor.getCharacteristic(Characteristic.ContactSensorState).onGet(() =>
  dishState.doorClosed ? Characteristic.ContactSensorState.CONTACT_DETECTED : Characteristic.ContactSensorState.CONTACT_NOT_DETECTED,
);
dishDoor.getCharacteristic(Characteristic.StatusFault).onGet(() =>
  dishState.doorKnown ? Characteristic.StatusFault.NO_FAULT : Characteristic.StatusFault.GENERAL_FAULT,
);
bridge.addBridgedAccessory(dishwasher);

async function refreshHome() {
  const response = await fetch(`${stationsUrl}/api/appliances`, { cache: "no-store" });
  if (!response.ok) return;
  const payload = await response.json();
  const ac = payload.ac ?? {};
  climateState.power = ac.power === true;
  if (typeof ac.mode === "string") climateState.mode = ac.mode;
  if (typeof ac.targetC === "number") climateState.target = ac.targetC;
  if (typeof ac.roomC === "number") climateState.room = ac.roomC;
  if (typeof ac.fan === "number") climateState.fan = ac.fan;
  const active = climateState.power ? Characteristic.Active.ACTIVE : Characteristic.Active.INACTIVE;
  const current = !climateState.power
    ? Characteristic.CurrentHeaterCoolerState.INACTIVE
    : climateState.mode === "heat"
      ? Characteristic.CurrentHeaterCoolerState.HEATING
      : climateState.mode === "cool"
        ? Characteristic.CurrentHeaterCoolerState.COOLING
        : Characteristic.CurrentHeaterCoolerState.IDLE;
  const target =
    climateState.mode === "heat"
      ? Characteristic.TargetHeaterCoolerState.HEAT
      : climateState.mode === "cool"
        ? Characteristic.TargetHeaterCoolerState.COOL
        : Characteristic.TargetHeaterCoolerState.AUTO;
  heater.updateCharacteristic(Characteristic.Active, active);
  heater.updateCharacteristic(Characteristic.CurrentHeaterCoolerState, current);
  heater.updateCharacteristic(Characteristic.TargetHeaterCoolerState, target);
  heater.updateCharacteristic(Characteristic.CurrentTemperature, climateState.room);
  heater.updateCharacteristic(Characteristic.CoolingThresholdTemperature, climateState.target);
  heater.updateCharacteristic(Characteristic.HeatingThresholdTemperature, climateState.target);
  heater.updateCharacteristic(Characteristic.RotationSpeed, climateState.fan * 20);
  dishState.online = payload.dishwasher?.online === true;
  dishState.running = ["працює", "пауза", "відкладений старт", "зупиняється"].includes(payload.dishwasher?.phase);
  if (payload.dishwasher?.door === "відчинені") {
    dishState.doorClosed = false;
    dishState.doorKnown = true;
  }
  if (payload.dishwasher?.door === "зачинені" || payload.dishwasher?.door === "заблоковані") {
    dishState.doorClosed = true;
    dishState.doorKnown = true;
  }
  if (payload.dishwasher?.model) dishInfo.setCharacteristic(Characteristic.Model, payload.dishwasher.model);
  dishRun.updateCharacteristic(
    Characteristic.OccupancyDetected,
    dishState.running
      ? Characteristic.OccupancyDetected.OCCUPANCY_DETECTED
      : Characteristic.OccupancyDetected.OCCUPANCY_NOT_DETECTED,
  );
  dishRun.updateCharacteristic(
    Characteristic.StatusFault,
    dishState.online ? Characteristic.StatusFault.NO_FAULT : Characteristic.StatusFault.GENERAL_FAULT,
  );
  dishDoor.updateCharacteristic(
    Characteristic.ContactSensorState,
    dishState.doorClosed ? Characteristic.ContactSensorState.CONTACT_DETECTED : Characteristic.ContactSensorState.CONTACT_NOT_DETECTED,
  );
  dishDoor.updateCharacteristic(
    Characteristic.StatusFault,
    dishState.doorKnown ? Characteristic.StatusFault.NO_FAULT : Characteristic.StatusFault.GENERAL_FAULT,
  );
}

await bridge.publish({
  username: identity.username,
  pincode: identity.pincode,
  setupID: identity.setupID,
  category: Categories.BRIDGE,
  port: 51826,
});

await refresh().catch(() => undefined);
await refreshHome().catch(() => undefined);
setInterval(() => {
  refresh().catch((error) => console.error("Не вдалося оновити станції:", error.message));
  refreshHome().catch((error) => console.error("Не вдалося оновити дім:", error.message));
}, 5000);

console.log(`HomeKit міст HomeStatus слухає порт 51826`);
console.log(`Код для додатка Дім: ${identity.pincode}`);
