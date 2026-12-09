import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Cymatics Lab",
  description: "Play a steady tone or sweep between two frequencies and see how it shapes sand on a plate or ripples in a dish of liquid.",
};

export const viewport: Viewport = {
  themeColor: "#0f1411",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
