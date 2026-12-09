import type { NextConfig } from "next";

// The app runs entirely in the browser, so it ships as static files.
// `next build` writes them to dist/, which is what the host serves.
const config: NextConfig = {
  output: "export",
  distDir: process.env.NODE_ENV === "production" ? "dist" : ".next",
  devIndicators: false,
};

export default config;
