import { createFileRoute, ClientOnly } from "@tanstack/react-router";
import { Dashboard } from "@/components/desk/Dashboard";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "CRUDE/5 · MCX Crude & Nifty 5m Trading Desk" },
      { name: "description", content: "Live MCX Crude Oil and NSE Nifty 5-minute trade recommendations: GEX walls, FVG zones, CHoCH/BOS triggers and active trade commentary." },
      { property: "og:title", content: "CRUDE/5 · MCX Crude & Nifty 5m Trading Desk" },
      { property: "og:description", content: "3-tier MCX Crude strategy engine with Dhan API live feed and trade monitor." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: () => (
    <ClientOnly fallback={<div className="min-h-screen bg-background" />}>
      <Dashboard />
    </ClientOnly>
  ),
});
