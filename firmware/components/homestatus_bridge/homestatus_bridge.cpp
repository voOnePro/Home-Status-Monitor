#include "homestatus_bridge.h"

#include "esphome/components/http_request/http_request.h"
#include "esphome/components/network/util.h"
#include "esphome/core/log.h"

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>

namespace esphome {
namespace homestatus {

static const char *const TAG = "homestatus";

void HomeStatusBridge::setup() {
  this->hist_.resize(this->stations_.size());
  for (auto &h : this->hist_) {
    memset(h.soc, 255, sizeof(h.soc));
    memset(h.grid, 2, sizeof(h.grid));
  }
  this->set_interval(this->interval_ms_, [this]() { this->publish_(); });
  this->set_interval(20000, [this]() { this->sample_(); });
  if (web_server_base::global_web_server_base != nullptr) {
    web_server_base::global_web_server_base->add_handler_without_auth(this);
    web_server_base::global_web_server_base->init();
  }
}

// Чи є мережа на вході станції: 0 — ні, 1 — так, 2 — невідомо
int HomeStatusBridge::grid_state_(const HomeStatusStation &s) const {
  if (s.connected == nullptr || !s.connected->state) return 2;
  const bool hz_known = s.ac_in_hz != nullptr && s.ac_in_hz->has_state() && !std::isnan(s.ac_in_hz->state);
  const bool w_known = s.ac_in_w != nullptr && s.ac_in_w->has_state() && !std::isnan(s.ac_in_w->state);
  if (hz_known && s.ac_in_hz->state > 40.0f) return 1;
  if (w_known && s.ac_in_w->state > 5.0f) return 1;
  if (hz_known || w_known) return 0;
  return 2;
}

void HomeStatusBridge::sample_() {
  if (this->clock_ == nullptr) return;
  const auto now = this->clock_->now();
  if (!now.is_valid()) return;
  const int64_t bucket = static_cast<int64_t>(now.timestamp) / HIST_STEP_S;
  if (this->hist_bucket_ < 0 || bucket - this->hist_bucket_ >= HIST_LEN) {
    for (auto &h : this->hist_) {
      memset(h.soc, 255, sizeof(h.soc));
      memset(h.grid, 2, sizeof(h.grid));
    }
  } else {
    for (int64_t b = this->hist_bucket_ + 1; b <= bucket; b++) {  // нові (пропущені) кошики — невідомо
      for (auto &h : this->hist_) {
        h.soc[b % HIST_LEN] = 255;
        h.grid[b % HIST_LEN] = 2;
      }
    }
  }
  if (bucket < this->hist_bucket_) return;  // годинник пішов назад
  this->hist_bucket_ = bucket;
  const int idx = static_cast<int>(bucket % HIST_LEN);
  for (size_t i = 0; i < this->stations_.size(); i++) {
    const auto &st = this->stations_[i];
    auto &h = this->hist_[i];
    if (st.soc != nullptr && st.soc->has_state() && !std::isnan(st.soc->state)) {
      h.soc[idx] = static_cast<uint8_t>(std::lround(std::fmin(100.0f, std::fmax(0.0f, st.soc->state))));
    }
    const int g = grid_state_(st);
    if (g == 0 || (g == 1 && h.grid[idx] == 2)) h.grid[idx] = g;  // хоч раз без мережі — кошик «без мережі»
  }
}

bool HomeStatusBridge::canHandle(AsyncWebServerRequest *request) const {
  if (request->method() != HTTP_GET) return false;
  char buf[AsyncWebServerRequest::URL_BUF_SIZE];
  const auto url = request->url_to(buf);
  return url.size() == 12 && memcmp(url.c_str(), "/status.json", 12) == 0;
}

void HomeStatusBridge::handleRequest(AsyncWebServerRequest *request) {
  const std::string body = this->build_status_();
  request->send(200, "application/json", body.c_str());
}

std::string HomeStatusBridge::build_status_() const {
  std::string out;
  out.reserve(4096);
  char buf[64];
  int64_t now_ts = 0;
  if (this->clock_ != nullptr && this->clock_->now().is_valid()) now_ts = this->clock_->now().timestamp;
  snprintf(buf, sizeof(buf), "{\"now\":%lld,\"step\":%d,\"end\":%lld,", (long long) now_ts, HIST_STEP_S,
           (long long) this->hist_bucket_);
  out += buf;
  {
    char diag[200];
    const bool waiting = this->ingest_retry_at_ != 0 && static_cast<int32_t>(millis() - this->ingest_retry_at_) < 0;
    snprintf(diag, sizeof(diag),
             "\"ingest\":{\"ok\":%u,\"fail\":%u,\"last\":%d,\"lastOkSec\":%d,\"retryInSec\":%d,\"uptimeSec\":%u,"
             "\"heap\":%u},",
             (unsigned) this->ingest_ok_, (unsigned) this->ingest_fail_, this->ingest_last_status_,
             this->ingest_last_ok_ms_ ? (int) ((millis() - this->ingest_last_ok_ms_) / 1000) : -1,
             waiting ? (int) ((this->ingest_retry_at_ - millis()) / 1000) : 0, (unsigned) (millis() / 1000),
             (unsigned) esp_get_free_heap_size());
    out += diag;
  }
  out += "\"stations\":[";
  for (size_t i = 0; i < this->stations_.size(); i++) {
    const auto &s = this->stations_[i];
    if (i) out += ',';
    out += "{\"id\":\"";
    out += json_escape_(s.station_id);
    out += "\",\"model\":\"";
    out += json_escape_(s.model);
    out += "\",\"link\":";
    append_bool_(out, s.connected != nullptr && s.connected->state);
    out += ",\"soc\":";
    append_number_(out, s.soc, 1);
    out += ",\"in\":";
    append_number_(out, s.input_w, 0);
    out += ",\"out\":";
    append_number_(out, s.output_w, 0);
    out += ",\"acInHz\":";
    append_number_(out, s.ac_in_hz, 1);
    out += ",\"acInW\":";
    append_number_(out, s.ac_in_w, 0);
    out += ",\"socS1\":";
    append_number_(out, s.soc_s1, 1);
    out += ",\"socS2\":";
    append_number_(out, s.soc_s2, 1);
    snprintf(buf, sizeof(buf), ",\"grid\":%d,\"socHist\":[", grid_state_(s));
    out += buf;
    // від найстаршого кошика до найновішого (end)
    std::string grid;
    grid.reserve(HIST_LEN);
    for (int k = 0; k < HIST_LEN; k++) {
      const int64_t b = this->hist_bucket_ - (HIST_LEN - 1) + k;
      const int idx = static_cast<int>(((b % HIST_LEN) + HIST_LEN) % HIST_LEN);
      const bool valid = this->hist_bucket_ >= 0 && i < this->hist_.size();
      const uint8_t soc = valid ? this->hist_[i].soc[idx] : 255;
      const uint8_t g = valid ? this->hist_[i].grid[idx] : 2;
      if (k) out += ',';
      if (soc == 255) {
        out += "-1";
      } else {
        snprintf(buf, sizeof(buf), "%u", soc);
        out += buf;
      }
      grid += g == 2 ? '-' : static_cast<char>('0' + g);
    }
    out += "],\"gridHist\":\"";
    out += grid;
    out += "\"}";
  }
  out += "]}";
  return out;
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

void HomeStatusBridge::append_switch_(std::string &out, switch_::Switch *sw) {
  if (sw == nullptr) {
    out += "null";
    return;
  }
  append_bool_(out, sw->state);
}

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
    append_switch_(body, s.ac);
    body += ",\"usbOutput\":";
    append_switch_(body, s.usb);
    body += ",\"dcOutput\":";
    append_switch_(body, s.dc);
    body += ",\"lightOutput\":";
    append_switch_(body, s.light);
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
    body += ",\"acInHz\":";
    append_number_(body, s.ac_in_hz, 1);
    body += ",\"acInW\":";
    append_number_(body, s.ac_in_w, 0);
    body += ",\"socS1\":";
    append_number_(body, s.soc_s1, 1);
    body += ",\"socS2\":";
    append_number_(body, s.soc_s2, 1);
    body += ",\"grid\":";
    body += static_cast<char>('0' + this->grid_state_(s));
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
  body += "]";
  // Останні 6 год власного журналу: сервер заповнить ними хвилини, коли POST не доходив
  if (this->hist_bucket_ >= 0) {
    constexpr int kTail = 72;
    char buf[48];
    snprintf(buf, sizeof(buf), ",\"hist\":{\"end\":%lld,\"step\":%d,\"stations\":{", (long long) this->hist_bucket_,
             HIST_STEP_S);
    body += buf;
    for (size_t i = 0; i < this->stations_.size() && i < this->hist_.size(); i++) {
      if (i) body += ',';
      body += "\"";
      body += json_escape_(this->stations_[i].station_id);
      body += "\":{\"soc\":[";
      std::string grid;
      for (int k = 0; k < kTail; k++) {
        const int64_t b = this->hist_bucket_ - (kTail - 1) + k;
        const int idx = static_cast<int>(((b % HIST_LEN) + HIST_LEN) % HIST_LEN);
        const uint8_t soc = this->hist_[i].soc[idx];
        const uint8_t g = this->hist_[i].grid[idx];
        if (k) body += ',';
        if (soc == 255) {
          body += "-1";
        } else {
          snprintf(buf, sizeof(buf), "%u", soc);
          body += buf;
        }
        grid += g == 2 ? '-' : static_cast<char>('0' + g);
      }
      body += "],\"grid\":\"";
      body += grid;
      body += "\"}";
    }
    body += "}}";
  }
  body += "}";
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
    if (command == "acOutput" || command == "usbOutput" || command == "dcOutput" || command == "lightOutput") {
      switch_::Switch *target = nullptr;
      const char *missing = "Прошивка не передає цей вимикач";
      if (command == "acOutput") {
        target = station->ac_supported ? station->ac : nullptr;
        missing = station->ac_reason.c_str();
      } else if (command == "usbOutput") {
        target = station->usb;
      } else if (command == "dcOutput") {
        target = station->dc;
      } else {
        target = station->light;
      }
      bool desired = false;
      if (target == nullptr) {
        result.status = "unsupported";
        result.reason = missing;
      } else if (!object_value_bool_(object, desired)) {
        result.status = "rejected";
        result.reason = "Очікувалось true або false";
      } else if (target->state == desired) {
        result.status = "unchanged";
        result.reason = "Уже в цьому стані, запис не надсилався";
      } else {
        if (desired) {
          target->turn_on();
        } else {
          target->turn_off();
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
  if (!network::is_connected()) return;  // без Wi-Fi не пробуємо й не йдемо в паузу — журнал пишеться далі
  if (this->ingest_retry_at_ != 0 && static_cast<int32_t>(millis() - this->ingest_retry_at_) < 0) return;
  this->ingest_retry_at_ = 0;
  const std::string payload = this->build_body_();
  this->results_.clear();
  std::vector<http_request::Header> headers;
  headers.push_back({"Content-Type", "application/json"});
  headers.push_back({"x-ingest-secret", this->secret_});
  auto container = this->http_->post(this->url_, payload, headers);
  if (container == nullptr) {
    ESP_LOGW(TAG, "Ingest POST failed to start, next try in 2 min");
    this->ingest_retry_at_ = millis() + 120000;
    this->ingest_fail_++;
    this->ingest_last_status_ = -1;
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
    this->ingest_fail_++;
    this->ingest_last_status_ = status;
    return;
  }
  this->ingest_ok_++;
  this->ingest_last_status_ = status;
  this->ingest_last_ok_ms_ = millis();
  this->apply_commands_(response);
}

}  // namespace homestatus
}  // namespace esphome
