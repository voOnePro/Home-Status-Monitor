#include "homestatus_bridge.h"

#include "esphome/components/http_request/http_request.h"
#include "esphome/core/log.h"

#include <cmath>
#include <cstdlib>

namespace esphome {
namespace homestatus {

static const char *const TAG = "homestatus";

void HomeStatusBridge::setup() {
  this->set_interval(this->interval_ms_, [this]() { this->publish_(); });
}

void HomeStatusBridge::dump_config() {
  ESP_LOGCONFIG(TAG, "HomeStatus bridge");
  ESP_LOGCONFIG(TAG, "  Ingest URL: %s", this->url_.c_str());
  ESP_LOGCONFIG(TAG, "  Stations: %u", static_cast<unsigned>(this->stations_.size()));
  for (const auto &station : this->stations_) {
    ESP_LOGCONFIG(TAG, "  - %s model=%s protocol=%s source=%s", station.station_id.c_str(), station.model.c_str(),
                  station.protocol.c_str(), station.source.c_str());
  }
}

std::string HomeStatusBridge::json_escape_(const std::string &value) {
  std::string out;
  out.reserve(value.size() + 2);
  for (unsigned char c : value) {
    if (c == '"' || c == '\\') {
      out.push_back('\\');
      out.push_back(static_cast<char>(c));
    } else if (c == '\n') {
      out += "\\n";
    } else {
      out.push_back(static_cast<char>(c));
    }
  }
  return out;
}

void HomeStatusBridge::append_number_(std::string &out, sensor::Sensor *sensor, int decimals) {
  if (sensor == nullptr || !sensor->has_state() || std::isnan(sensor->state)) {
    out += "null";
    return;
  }
  char buf[32];
  snprintf(buf, sizeof(buf), "%.*f", decimals, sensor->state);
  out += buf;
}

void HomeStatusBridge::append_bool_(std::string &out, bool value) { out += value ? "true" : "false"; }

std::string HomeStatusBridge::build_body_() const {
  std::string body = "{\"stations\":[";
  for (size_t i = 0; i < this->stations_.size(); i++) {
    const auto &s = this->stations_[i];
    if (i) {
      body += ',';
    }
    const bool link_known = s.connected != nullptr;
    const bool link_up = link_known && s.connected->state;
    const char *charge = "unknown";
    const bool full_known = s.time_to_full != nullptr && s.time_to_full->has_state() && !std::isnan(s.time_to_full->state);
    const bool empty_known = s.remaining != nullptr && s.remaining->has_state() && !std::isnan(s.remaining->state);
    if (full_known && s.time_to_full->state > 0.5f) {
      charge = "charging";
    } else if (empty_known && s.remaining->state > 0.5f) {
      charge = "discharging";
    } else if (full_known || empty_known) {
      charge = "idle";
    }

    body += "{\"stationId\":\"";
    body += json_escape_(s.station_id);
    body += "\",\"name\":\"";
    body += json_escape_(s.name);
    body += "\",\"model\":\"";
    body += json_escape_(s.model);
    body += "\",\"protocol\":\"";
    body += json_escape_(s.protocol);
    body += "\",\"source\":\"";
    body += json_escape_(s.source);
    body += "\",\"link\":\"";
    body += link_known ? (link_up ? "connected" : "disconnected") : "unknown";
    body += "\",\"socPercent\":";
    append_number_(body, s.soc, 1);
    body += ",\"inputWatts\":";
    append_number_(body, s.input_w, 0);
    body += ",\"outputWatts\":";
    append_number_(body, s.output_w, 0);
    body += ",\"libraryTotalWatts\":";
    append_number_(body, s.library_total_w, 0);
    body += ",\"voltage\":";
    append_number_(body, s.voltage, 1);
    body += ",\"current\":null,\"remainingMinutes\":";
    if (std::string(charge) == "charging") {
      append_number_(body, s.time_to_full, 0);
    } else {
      append_number_(body, s.remaining, 0);
    }
    body += ",\"temperatureC\":null,\"acOutput\":";
    if (s.ac == nullptr) {
      body += "null";
    } else {
      append_bool_(body, s.ac->state);
    }
    body += ",\"chargeState\":\"";
    body += charge;
    body += "\",\"chargeLimitPercent\":";
    if (s.charge_limit == nullptr || std::isnan(s.charge_limit->state)) {
      body += "null";
    } else {
      char buf[32];
      snprintf(buf, sizeof(buf), "%.0f", s.charge_limit->state);
      body += buf;
    }
    body += ",\"timestamp\":";
    if (this->clock_ != nullptr && this->clock_->now().is_valid()) {
      char stamp[32];
      this->clock_->now().strftime(stamp, sizeof(stamp), "%Y-%m-%dT%H:%M:%SZ");
      body += '"';
      body += stamp;
      body += '"';
    } else {
      body += "null";
    }
    body += ",\"capabilities\":{\"acOutput\":{\"supported\":";
    append_bool_(body, s.ac_supported);
    body += ",\"reason\":\"";
    body += json_escape_(s.ac_reason);
    body += "\"},\"chargeLimit\":{\"supported\":";
    append_bool_(body, s.limit_supported);
    body += ",\"reason\":\"";
    body += json_escape_(s.limit_reason);
    body += "\"},\"chargeSource\":{\"supported\":false,\"reason\":\"";
    body += json_escape_(s.source_reason);
    body += "\"}}}";
  }
  body += "],\"commandResults\":[";
  for (size_t i = 0; i < this->results_.size(); i++) {
    const auto &r = this->results_[i];
    if (i) {
      body += ',';
    }
    body += "{\"id\":\"";
    body += json_escape_(r.id);
    body += "\",\"stationId\":\"";
    body += json_escape_(r.station_id);
    body += "\",\"command\":\"";
    body += json_escape_(r.command);
    body += "\",\"status\":\"";
    body += json_escape_(r.status);
    body += "\",\"reason\":\"";
    body += json_escape_(r.reason);
    body += "\"}";
  }
  body += "]}";
  return body;
}

std::string HomeStatusBridge::object_string_(const std::string &object, const char *key) {
  const std::string pattern = std::string("\"") + key + "\":\"";
  const auto start = object.find(pattern);
  if (start == std::string::npos) {
    return "";
  }
  const auto value = start + pattern.size();
  const auto end = object.find('"', value);
  if (end == std::string::npos) {
    return "";
  }
  return object.substr(value, end - value);
}

bool HomeStatusBridge::object_value_bool_(const std::string &object, bool &out) {
  const auto pos = object.find("\"value\":");
  if (pos == std::string::npos) {
    return false;
  }
  const auto v = pos + 8;
  if (object.compare(v, 4, "true") == 0) {
    out = true;
    return true;
  }
  if (object.compare(v, 5, "false") == 0) {
    out = false;
    return true;
  }
  return false;
}

bool HomeStatusBridge::object_value_number_(const std::string &object, float &out) {
  const auto pos = object.find("\"value\":");
  if (pos == std::string::npos) {
    return false;
  }
  char *end = nullptr;
  const float value = std::strtof(object.c_str() + pos + 8, &end);
  if (end == object.c_str() + pos + 8) {
    return false;
  }
  out = value;
  return true;
}

void HomeStatusBridge::apply_commands_(const std::string &body) {
  size_t cursor = 0;
  while (cursor < body.size()) {
    const auto obj_start = body.find('{', cursor);
    if (obj_start == std::string::npos) {
      break;
    }
    const auto obj_end = body.find('}', obj_start);
    if (obj_end == std::string::npos) {
      break;
    }
    const std::string object = body.substr(obj_start, obj_end - obj_start + 1);
    cursor = obj_end + 1;
    const std::string command = object_string_(object, "command");
    if (command.empty()) {
      continue;
    }
    const std::string station_id = object_string_(object, "stationId");
    const std::string id = object_string_(object, "id");
    HomeStatusStation *station = nullptr;
    for (auto &candidate : this->stations_) {
      if (candidate.station_id == station_id) {
        station = &candidate;
        break;
      }
    }
    CommandResult result;
    result.id = id;
    result.station_id = station_id;
    result.command = command;
    if (station == nullptr) {
      result.status = "unsupported";
      result.reason = "Невідома станція";
      this->results_.push_back(result);
      continue;
    }
    if (command == "acOutput") {
      bool desired = false;
      if (!station->ac_supported || station->ac == nullptr) {
        result.status = "unsupported";
        result.reason = station->ac_reason;
      } else if (!object_value_bool_(object, desired)) {
        result.status = "rejected";
        result.reason = "Очікувалось true або false";
      } else if (station->ac->state == desired) {
        result.status = "unchanged";
        result.reason = "Вихід AC вже в цьому стані, запис не надсилався";
      } else {
        if (desired) {
          station->ac->turn_on();
        } else {
          station->ac->turn_off();
        }
        result.status = "sent";
        result.reason = "Команду передано в ESP-FBot";
      }
    } else if (command == "chargeLimit") {
      float percent = 0;
      if (!station->limit_supported || station->charge_limit == nullptr) {
        result.status = "unsupported";
        result.reason = station->limit_reason;
      } else if (!object_value_number_(object, percent) || percent < 60.f || percent > 100.f) {
        result.status = "rejected";
        result.reason = "Ліміт зарядки приймається лише в діапазоні 60–100";
      } else {
        auto call = station->charge_limit->make_call();
        call.set_value(percent);
        call.perform();
        result.status = "sent";
        result.reason = "Ліміт передано в ESP-FBot";
      }
    } else if (command == "chargeSource") {
      result.status = "unsupported";
      result.reason = station->source_reason;
    } else {
      result.status = "unsupported";
      result.reason = "Невідома команда";
    }
    this->results_.push_back(result);
    if (this->results_.size() > 20) {
      this->results_.erase(this->results_.begin());
    }
  }
}

void HomeStatusBridge::publish_() {
  if (this->http_ == nullptr || this->url_.empty()) {
    ESP_LOGW(TAG, "Ingest is not configured");
    return;
  }
  const std::string payload = this->build_body_();
  this->results_.clear();
  std::vector<http_request::Header> headers;
  headers.push_back({"Content-Type", "application/json"});
  headers.push_back({"x-ingest-secret", this->secret_});
  auto container = this->http_->post(this->url_, payload, headers);
  if (container == nullptr) {
    ESP_LOGW(TAG, "Ingest POST failed to start");
    return;
  }
  std::string response;
  uint8_t buf[256];
  const uint32_t started = millis();
  while (millis() - started < 8000 && response.size() < 8192) {
    App.feed_wdt();
    const int n = container->read(buf, sizeof(buf));
    if (n > 0) {
      response.append(reinterpret_cast<const char *>(buf), static_cast<size_t>(n));
      continue;
    }
    if (n < 0 || container->is_read_complete()) {
      break;
    }
    delay(1);
  }
  const int status = container->status_code;
  container->end();
  if (status < 200 || status >= 300) {
    ESP_LOGW(TAG, "Ingest HTTP %d", status);
    return;
  }
  this->apply_commands_(response);
}

}  // namespace homestatus
}  // namespace esphome
