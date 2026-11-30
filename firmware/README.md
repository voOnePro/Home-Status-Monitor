# Прошивка HomeStatus

Плата: типовий модуль ESP-WROOM-32, 54×29×13 мм, USB–UART CH340C, живлення 5 В з USB. У PlatformIO це `esp32dev`. На Windows ставте драйвер WCH `CH341SER.EXE`, дивіться COM у Диспетчері пристроїв і перед завантаженням закривайте монітор порту. Якщо бачите `Failed to connect`, тримайте BOOT. Кроки українською: `docs/hardware-setup.md`.

Станції Fossibot F2400 і Aferiy P210 читаються бібліотекою **ESP-FBot** (ESPHome-компонент [Ylianst/ESP-FBot](https://github.com/Ylianst/ESP-FBot), коміт `2b22754e7691` від 19 квітня 2026). Релізів немає, а ESPHome не вміє стягнути сирий хеш коміту, тому дерево цього коміту лежить у `components/fbot` разом із ліцензією Apache-2.0.

Окремої бібліотеки Arduino, пакета PlatformIO Registry чи компонента ESP-IDF для цих моделей немає. Власного розбору BLE-кадрів у цій прошивці немає: телеметрія і команди AC / ліміт зарядки йдуть лише через сутності ESP-FBot. Міст `homestatus_bridge` тільки збирає їх у JSON і шле на сайт.

## Збірка і прошивка

```bash
cd firmware
python3 -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
cp secrets.yaml.example secrets.yaml
# відредагуйте secrets.yaml
esphome run homestatus.yaml
```

`esphome run` збирає проєкт PlatformIO і виконує завантаження. Після першої конфігурації той самий крок вручну:

```bash
pio run -t upload -d .esphome/build/homestatus
```

Симулятор без Bluetooth, щоб перевірити ingest:

```bash
esphome run homestatus-sim.yaml
```

## Що налаштувати

`secrets.yaml` (не комітиться):

| Ключ | Зміст |
| --- | --- |
| `wifi_ssid`, `wifi_password` | Домашня мережа ESP32 |
| `ingest_url` | `https://<ваш-домен>/api/ingest` |
| `ingest_secret` | Той самий секрет, що `INGEST_SECRET` на сайті |
| `ota_password` | Пароль OTA і пароль точки `HomeStatus-Setup` |
| `fossibot_ble`, `aferiy_ble` | MAC станцій. У прикладі стоять плейсхолдери `AA:BB:CC:DD:EE:01` і `:02` |

Поки MAC плейсхолдер, ESP-FBot нікуди не підключиться. Журнал `hs-scan` пише оголошення з іменами FOSSIBOT, AFERIY, POWER, SYDPOWER і служби з `a002`, разом із UUID. Закрийте застосунок BrightEMS: станція тримає одного BLE-клієнта.

Один радіомодуль ESP32. У `sdkconfig` стоїть `CONFIG_BT_NIMBLE_MAX_CONNECTIONS=3`, конфіг просить два клієнти. Якщо друга станція не підключається, лишіть одну адресу на цій платі або поставте другу плату. Окремого мультиплексора, який сам говорив би протоколом, немає.

## Команди

Відповідь `POST /api/ingest` може містити `commands`. Міст передає їх у ESP-FBot:

- `acOutput` — `switch.ac`, лише якщо стан змінився
- `chargeLimit` — `number.threshold_charge`, лише 60–100
- `chargeSource` — не підтримано, на станцію не йде

Температура і живий струм у бібліотеці відсутні, у JSON вони `null`.
