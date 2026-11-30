import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Home Status",
  description: "Fossibot F2400 і Aferiy P210",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="uk">
      <body>{children}</body>
    </html>
  );
}
