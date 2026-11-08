# Сайт HomeStatus

Панель українською для Fossibot F2400 і Aferiy P210. Без заліза працює демонстрація.

## Локально

```bash
cd web
npm install
cp .env.example .env.local
npm run dev
```

Відкрийте http://localhost:3000.

`npm run build` збирає продакшен-версію, `npm start` її запускає.

## Змінні

| Змінна | Навіщо |
| --- | --- |
| `INGEST_SECRET` | Спільний секрет. ESP32 шле його в заголовку `x-ingest-secret`. У production без цієї змінної ingest відповідає 401 |
| `DEMO` | `1` показує демонстрацію, доки немає свіжих даних від плати. `0` вимикає демонстрацію |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Необов'язково. Безкоштовний Redis REST, якщо треба пам'ять між запусками на Vercel |
| `DATA_FILE` | Необов'язково. Шлях до локального JSON. Типово `web/data/homestatus.json` |

Локально файл створюється сам. На Vercel файлова система не тримає дані між викликами. Без Upstash стан живе в пам'яті одного екземпляра, а демонстрація все одно малює панель. Платний акаунт не потрібен.

## Vercel

Каталог проєкту: `web`. Змінні з таблиці задайте в налаштуваннях проєкту. Після деплою адреса для плати:

```text
https://<ваш-домен>/api/ingest
```

Тіло — JSON `{"stations":[...],"commandResults":[...]}`. Відповідь — `{"ok":true,"commands":[...]}`. Команди: `acOutput` (true/false), `chargeLimit` (60–100), `chargeSource` (плата відповість, що команда не підтримана).

Секрет у репозиторій не кладіть. У прикладі стоїть `dev-ingest-secret-change-me`.
