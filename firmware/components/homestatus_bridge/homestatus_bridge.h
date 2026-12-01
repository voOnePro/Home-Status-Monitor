#pragma once

#include "esphome/components/binary_sensor/binary_sensor.h"
#include "esphome/components/number/number.h"
#include "esphome/components/sensor/sensor.h"
#include "esphome/components/switch/switch.h"
#include "esphome/components/time/real_time_clock.h"
#include "esphome/components/web_server_base/web_server_base.h"
#include "esphome/core/component.h"

#include <string>
#include <vector>

namespace esphome {
namespace http_request {
class HttpRequestComponent;
}

namespace homestatus {

// One station slot. Sensors and controls are ESPHome entities already filled
// by ESP-FBot (or by the simulator templates). This bridge does not decode
// BLE frames.
struct HomeStatusStation {
  std::string station_id;
  std::string name;
  std::string model;
  std::string protocol;
  std::string source;
  sensor::Sensor *soc{nullptr};
  sensor::Sensor *input_w{nullptr};
  sensor::Sensor *output_w{nullptr};
  sensor::Sensor *library_total_w{nullptr};
  sensor::Sensor *voltage{nullptr};
  sensor::Sensor *remaining{nullptr};
  sensor::Sensor *time_to_full{nullptr};
  switch_::Switch *ac{nullptr};
  switch_::Switch *usb{nullptr};
  switch_::Switch *dc{nullptr};
  switch_::Switch *light{nullptr};
  number::Number *charge_limit{nullptr};
  binary_sensor::BinarySensor *connected{nullptr};
  sensor::Sensor *ac_in_hz{nullptr};  // частота на вході AC: ~50 Гц = мережа є
  sensor::Sensor *ac_in_w{nullptr};   // потужність із мережі
  sensor::Sensor *soc_s1{nullptr};    // додаткова батарея, слот 1
  sensor::Sensor *soc_s2{nullptr};    // додаткова батарея, слот 2
  bool ac_supported{false};
  bool limit_supported{false};
  std::string ac_reason;
  std::string limit_reason;
  std::string source_reason;
};

struct CommandResult {
  std::string id;
  std::string station_id;
  std::string command;
  std::string status;
  std::string reason;
};

class HomeStatusBridge : public Component, public AsyncWebHandler {
 public:
  void setup() override;
  void dump_config() override;
  float get_setup_priority() const override { return setup_priority::AFTER_WIFI; }

  // GET /status.json — поточний стан і журнал за добу (для екрана Zectrix Note 4C)
  bool canHandle(AsyncWebServerRequest *request) const override;
  void handleRequest(AsyncWebServerRequest *request) override;

  void set_http(http_request::HttpRequestComponent *http) { this->http_ = http; }
  void set_clock(time::RealTimeClock *clock) { this->clock_ = clock; }
  void set_ingest_url(const std::string &url) { this->url_ = url; }
  void set_ingest_secret(const std::string &secret) { this->secret_ = secret; }
  void set_interval_ms(uint32_t interval_ms) { this->interval_ms_ = interval_ms; }
  void add_station(const HomeStatusStation &station) { this->stations_.push_back(station); }

 protected:
  void publish_();
  void apply_commands_(const std::string &body);
  std::string build_body_() const;
  static std::string json_escape_(const std::string &value);
  static void append_number_(std::string &out, sensor::Sensor *sensor, int decimals);
  static void append_bool_(std::string &out, bool value);
  static void append_switch_(std::string &out, switch_::Switch *sw);
  static std::string object_string_(const std::string &object, const char *key);
  static bool object_value_bool_(const std::string &object, bool &out);
  static bool object_value_number_(const std::string &object, float &out);

  http_request::HttpRequestComponent *http_{nullptr};
  time::RealTimeClock *clock_{nullptr};
  std::string url_;
  std::string secret_;
  uint32_t interval_ms_{15000};
  std::vector<HomeStatusStation> stations_;
  std::vector<CommandResult> results_;
  uint32_t ingest_retry_at_{0};  // після невдалого POST чекаємо, щоб не блокувати цикл щоразу
  // Діагностика відправки на сервер (видно в /status.json)
  uint32_t ingest_ok_{0}, ingest_fail_{0};
  int ingest_last_status_{0};  // HTTP-код останньої спроби; -1 — не вдалося з'єднатися
  uint32_t ingest_last_ok_ms_{0};

  // Журнал: 288 кошиків по 5 хв = 24 год. soc 0..100 або 255 (невідомо);
  // grid: 0 — мережі не було (хоч раз у кошику), 1 — була, 2 — невідомо.
  static constexpr int HIST_LEN = 288;
  static constexpr int HIST_STEP_S = 300;
  struct History {
    uint8_t soc[HIST_LEN];
    uint8_t grid[HIST_LEN];
  };
  std::vector<History> hist_;
  int64_t hist_bucket_{-1};  // номер (epoch / 300) найновішого кошика
  void sample_();
  int grid_state_(const HomeStatusStation &s) const;
  std::string build_status_() const;
};

}  // namespace homestatus
}  // namespace esphome
