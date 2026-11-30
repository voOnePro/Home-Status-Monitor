// Налаштування системи: редагуються на сторінці /settings, Note 4C отримує їх разом з /api/eink.
export type Settings = {
  /** Зростає при кожному збереженні — Note 4C так бачить, що треба оновити свої */
  version: number;
  updatedAt: string;
  weather: { city: string; lat: number; lon: number };
  outage: { channel: string; queue: string; place: string };
  currencies: [string, string];
  device: {
    refreshMinutes: number;
    quietEnabled: boolean;
    quietFrom: number; // година початку тиші (0..23)
    quietTo: number; // година кінця тиші (0..23)
    startScreen: "dashboard" | "outage";
    /** Тема екрана графіка відключень на Note 4C */
    outageTheme: "light" | "dark";
  };
  /** names — як підписувати станції на сайті й на Note 4C */
  stations: { localUrl: string; names: Record<string, string> };
  /** Тема сайту: як у системі, світла або темна */
  ui: { theme: "auto" | "light" | "dark" };
};

export const QUEUES = ["1.1", "1.2", "2.1", "2.2", "3.1", "3.2", "4.1", "4.2", "5.1", "5.2", "6.1", "6.2"];
export const REFRESH_OPTIONS = [15, 30, 60, 120, 180];
export const CURRENCIES = ["USD", "EUR", "PLN", "GBP", "CHF", "CZK", "CAD", "JPY", "CNY", "TRY", "XAU"];

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  updatedAt: "",
  weather: { city: "Черкаси", lat: 49.4444, lon: 32.0598 },
  outage: { channel: "pat_cherkasyoblenergo", queue: "3.1", place: "Черкаси" },
  currencies: ["USD", "EUR"],
  device: {
    refreshMinutes: 30,
    quietEnabled: false,
    quietFrom: 0,
    quietTo: 6,
    startScreen: "dashboard",
    outageTheme: "light",
  },
  stations: { localUrl: "http://192.168.0.150/status.json", names: { fossibot: "ПК", aferiy: "Квартира" } },
  ui: { theme: "light" },
};

/** Стан Note 4C, який вона повідомляє при кожному запиті до /api/eink */
export type DeviceStatus = { at: string; version: number | null; battery: number | null; screen: string | null };

/** Станції системи й моделі (для підказок у налаштуваннях) */
export const STATION_MODELS: Record<string, string> = { fossibot: "Fossibot F2400", aferiy: "Aferiy P210" };
