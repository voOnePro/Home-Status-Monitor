#pragma once

#include "esphome/components/binary_sensor/binary_sensor.h"
#include "esphome/components/number/number.h"
#include "esphome/components/sensor/sensor.h"
#include "esphome/components/switch/switch.h"
#include "esphome/components/time/real_time_clock.h"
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
  number::Number *charge_limit{nullptr};
  binary_sensor::BinarySensor *connected{nullptr};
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

class HomeStatusBridge : public Component {
 public:
  void setup() override;
  void dump_config() override;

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
};

}  // namespace homestatus
}  // namespace esphome
