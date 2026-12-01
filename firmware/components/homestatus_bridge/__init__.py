import esphome.codegen as cg
import esphome.config_validation as cv
from esphome.components import binary_sensor, http_request, number, sensor, switch, time
from esphome.const import CONF_ID

DEPENDENCIES = ["http_request"]
AUTO_LOAD = ["http_request", "web_server_base"]

CONF_HTTP_ID = "http_id"
CONF_TIME_ID = "time_id"
CONF_INGEST_URL = "ingest_url"
CONF_INGEST_SECRET = "ingest_secret"
CONF_INTERVAL = "interval"
CONF_STATIONS = "stations"

homestatus_ns = cg.esphome_ns.namespace("homestatus")
HomeStatusBridge = homestatus_ns.class_("HomeStatusBridge", cg.Component)
HomeStatusStation = homestatus_ns.struct("HomeStatusStation")

STATION_SCHEMA = cv.Schema(
    {
        cv.Required("station_id"): cv.string,
        cv.Required("name"): cv.string,
        cv.Required("model"): cv.string,
        cv.Required("protocol"): cv.string,
        cv.Required("source"): cv.string,
        cv.Optional("soc"): cv.use_id(sensor.Sensor),
        cv.Optional("input_power"): cv.use_id(sensor.Sensor),
        cv.Optional("output_power"): cv.use_id(sensor.Sensor),
        cv.Optional("library_total_power"): cv.use_id(sensor.Sensor),
        cv.Optional("voltage"): cv.use_id(sensor.Sensor),
        cv.Optional("remaining"): cv.use_id(sensor.Sensor),
        cv.Optional("time_to_full"): cv.use_id(sensor.Sensor),
        cv.Optional("ac_switch"): cv.use_id(switch.Switch),
        cv.Optional("usb_switch"): cv.use_id(switch.Switch),
        cv.Optional("dc_switch"): cv.use_id(switch.Switch),
        cv.Optional("light_switch"): cv.use_id(switch.Switch),
        cv.Optional("charge_limit"): cv.use_id(number.Number),
        cv.Optional("connected"): cv.use_id(binary_sensor.BinarySensor),
        cv.Optional("ac_in_frequency"): cv.use_id(sensor.Sensor),
        cv.Optional("ac_input_power"): cv.use_id(sensor.Sensor),
        cv.Optional("soc_s1"): cv.use_id(sensor.Sensor),
        cv.Optional("soc_s2"): cv.use_id(sensor.Sensor),
        cv.Required("ac_supported"): cv.boolean,
        cv.Required("charge_limit_supported"): cv.boolean,
        cv.Required("ac_reason"): cv.string,
        cv.Required("charge_limit_reason"): cv.string,
        cv.Required("charge_source_reason"): cv.string,
    }
)

CONFIG_SCHEMA = cv.Schema(
    {
        cv.GenerateID(): cv.declare_id(HomeStatusBridge),
        cv.GenerateID(CONF_HTTP_ID): cv.use_id(http_request.HttpRequestComponent),
        cv.Optional(CONF_TIME_ID): cv.use_id(time.RealTimeClock),
        cv.Required(CONF_INGEST_URL): cv.string,
        cv.Required(CONF_INGEST_SECRET): cv.string,
        cv.Optional(CONF_INTERVAL, default="15s"): cv.positive_time_period_milliseconds,
        cv.Required(CONF_STATIONS): cv.ensure_list(STATION_SCHEMA),
    }
).extend(cv.COMPONENT_SCHEMA)


async def to_code(config):
    var = cg.new_Pvariable(config[CONF_ID])
    await cg.register_component(var, config)
    cg.add(var.set_http(await cg.get_variable(config[CONF_HTTP_ID])))
    cg.add(var.set_ingest_url(config[CONF_INGEST_URL]))
    cg.add(var.set_ingest_secret(config[CONF_INGEST_SECRET]))
    cg.add(var.set_interval_ms(config[CONF_INTERVAL]))
    if CONF_TIME_ID in config:
        cg.add(var.set_clock(await cg.get_variable(config[CONF_TIME_ID])))

    for raw in config[CONF_STATIONS]:
        station = cg.StructInitializer(
            HomeStatusStation,
            ("station_id", raw["station_id"]),
            ("name", raw["name"]),
            ("model", raw["model"]),
            ("protocol", raw["protocol"]),
            ("source", raw["source"]),
            ("soc", await cg.get_variable(raw["soc"]) if "soc" in raw else cg.nullptr),
            ("input_w", await cg.get_variable(raw["input_power"]) if "input_power" in raw else cg.nullptr),
            ("output_w", await cg.get_variable(raw["output_power"]) if "output_power" in raw else cg.nullptr),
            (
                "library_total_w",
                await cg.get_variable(raw["library_total_power"]) if "library_total_power" in raw else cg.nullptr,
            ),
            ("voltage", await cg.get_variable(raw["voltage"]) if "voltage" in raw else cg.nullptr),
            ("remaining", await cg.get_variable(raw["remaining"]) if "remaining" in raw else cg.nullptr),
            ("time_to_full", await cg.get_variable(raw["time_to_full"]) if "time_to_full" in raw else cg.nullptr),
            ("ac", await cg.get_variable(raw["ac_switch"]) if "ac_switch" in raw else cg.nullptr),
            ("usb", await cg.get_variable(raw["usb_switch"]) if "usb_switch" in raw else cg.nullptr),
            ("dc", await cg.get_variable(raw["dc_switch"]) if "dc_switch" in raw else cg.nullptr),
            ("light", await cg.get_variable(raw["light_switch"]) if "light_switch" in raw else cg.nullptr),
            ("charge_limit", await cg.get_variable(raw["charge_limit"]) if "charge_limit" in raw else cg.nullptr),
            ("connected", await cg.get_variable(raw["connected"]) if "connected" in raw else cg.nullptr),
            ("ac_in_hz", await cg.get_variable(raw["ac_in_frequency"]) if "ac_in_frequency" in raw else cg.nullptr),
            ("ac_in_w", await cg.get_variable(raw["ac_input_power"]) if "ac_input_power" in raw else cg.nullptr),
            ("soc_s1", await cg.get_variable(raw["soc_s1"]) if "soc_s1" in raw else cg.nullptr),
            ("soc_s2", await cg.get_variable(raw["soc_s2"]) if "soc_s2" in raw else cg.nullptr),
            ("ac_supported", raw["ac_supported"]),
            ("limit_supported", raw["charge_limit_supported"]),
            ("ac_reason", raw["ac_reason"]),
            ("limit_reason", raw["charge_limit_reason"]),
            ("source_reason", raw["charge_source_reason"]),
        )
        cg.add(var.add_station(station))
