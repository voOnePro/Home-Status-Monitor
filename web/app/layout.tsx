import type { Metadata } from "next";
import { loadSettings } from "@/lib/settings";
import "./globals.css";

export const metadata: Metadata = {
  title: "Home Status",
  description: "Fossibot F2400 і Aferiy P210",
};

// Тема сайту з налаштувань (світла / темна / як у системі) — тому сторінки рендеряться на кожен запит
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const theme = await loadSettings()
    .then((s) => s.ui.theme)
    .catch(() => "light" as const);
  return (
    <html lang="uk" data-theme={theme}>
      <body>{children}</body>
    </html>
  );
}
