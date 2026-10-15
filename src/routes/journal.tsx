import { createFileRoute, ClientOnly, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { journalStats } from "@/lib/engine";
import { useJournal } from "@/hooks/use-desk";
import { Panel, Stat } from "@/components/desk/Widgets";

export const Route = createFileRoute("/journal")({
  head: () => ({
    meta: [
      { title: "Trade Journal & Analytics · CRUDE/5" },
      { name: "description", content: "Win rate, profit factor, equity curve and post-trade autopsy for every MCX Crude 5m signal." },
      { property: "og:title", content: "Trade Journal & Analytics · CRUDE/5" },
      { property: "og:description", content: "Performance analytics for MCX Crude Oil 5m trade recommendations." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: () => (
    <ClientOnly fallback={<div className="min-h-screen bg-background" />}>
      <Journal />
    </ClientOnly>
  ),
});

function Journal() {
  const { trades, clear } = useJournal();
  const s = journalStats(trades);
  const open = trades.filter((t) => t.status === "OPEN");
  const eq = [{ v: 0 }, ...s.equity];
  const lo = Math.min(...eq.map((e) => e.v)), hi = Math.max(...eq.map((e) => e.v));
  const W = 1000, H = 200;
  const pts = eq.map((e, i) => `${(i / Math.max(1, eq.length - 1)) * W},${H - 10 - ((e.v - lo) / Math.max(1, hi - lo)) * (H - 20)}`).join(" ");
  const zeroY = H - 10 - ((0 - lo) / Math.max(1, hi - lo)) * (H - 20);

  return (
    <div className="min-h-screen bg-background p-4 text-foreground">
      <header className="mb-4 flex items-center gap-3">
        <Button asChild size="sm" variant="ghost"><Link to="/"><ArrowLeft className="h-4 w-4" />Desk</Link></Button>
        <h1 className="font-mono text-lg font-bold">Trade journal & analytics</h1>
        <Button size="sm" variant="outline" className="ml-auto" onClick={() => confirm("Clear all journal history?") && clear()}>Clear history</Button>
      </header>
      <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-6">
        <Stat k="Trades" v={String(s.total)} />
        <Stat k="Win rate" v={`${s.winRate.toFixed(1)}%`} tone={s.winRate >= 50 ? "bull" : "bear"} />
        <Stat k="Profit factor" v={Number.isFinite(s.profitFactor) ? s.profitFactor.toFixed(2) : "∞"} tone={s.profitFactor >= 1 ? "bull" : "bear"} />
        <Stat k="Total points" v={`${s.totalPoints >= 0 ? "+" : ""}${s.totalPoints.toFixed(1)}`} tone={s.totalPoints >= 0 ? "bull" : "bear"} />
        <Stat k="Avg R" v={s.avgRR.toFixed(2)} />
        <Stat k="W / L / BE" v={`${s.wins} / ${s.losses} / ${s.be}`} />
      </div>
      <Panel title="Equity curve (points)" className="mb-3">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-48 w-full" preserveAspectRatio="none">
          <line x1={0} x2={W} y1={zeroY} y2={zeroY} className="stroke-border" strokeDasharray="4 4" />
          <polyline points={pts} fill="none" strokeWidth={2} className={s.totalPoints >= 0 ? "stroke-bull" : "stroke-bear"} vectorEffect="non-scaling-stroke" />
        </svg>
      </Panel>
      {open.length > 0 && <p className="mb-2 font-mono text-xs text-warn">{open.length} trade(s) still open on the desk.</p>}
      <Panel title="History & autopsy">
        <div className="overflow-x-auto">
                   <table className="w-full font-mono text-xs">
            <thead className="text-left text-muted-foreground">
              <tr>
                {["Opened", "Grade", "Conf", "Setup", "Dir", "Entry", "SL", "T1", "T2", "Exit", "Pts", "R", "Hold", "Result", "Autopsy"].map((h) => (
                  <th key={h} className="px-2 py-1 font-normal">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...s.closed].reverse().map((t) => (
                <tr key={t.id} className="border-t border-border align-top">
                  <td className="px-2 py-1.5 whitespace-nowrap">
                    {new Date(t.openedAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                    {t.demo && <span className="ml-1 text-warn">demo</span>}
                  </td>
                  <td className="px-2 py-1.5">
                    <span className={cn("rounded px-1 py-0.5 text-[10px] font-bold", t.grade === "AAA" ? "bg-bull/20 text-bull" : "bg-primary/20 text-primary")}>
                      {t.grade ?? "A+"}
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-muted-foreground">{t.confidence ?? 65}%</td>
                  <td className="px-2 py-1.5">{t.setup}</td>
                  <td className={cn("px-2 py-1.5 font-bold", t.dir === "BUY" ? "text-bull" : "text-bear")}>{t.dir}</td>
                  <td className="px-2 py-1.5">{t.entry}</td>
                  <td className="px-2 py-1.5">{t.initialSl}</td>
                  <td className="px-2 py-1.5">{t.t1}</td>
                  <td className="px-2 py-1.5">{t.t2}</td>
                  <td className="px-2 py-1.5">{t.exit}</td>
                  <td className={cn("px-2 py-1.5 font-bold", (t.points ?? 0) >= 0 ? "text-bull" : "text-bear")}>
                    {(t.points ?? 0) >= 0 ? "+" : ""}{t.points}
                  </td>
                  <td className="px-2 py-1.5">{t.rr}</td>
                  <td className="px-2 py-1.5">{Math.round(((t.closedAt ?? 0) - t.openedAt) / 60000)}m</td>
                  <td className={cn("px-2 py-1.5 font-bold", t.outcome === "WIN" ? "text-bull" : t.outcome === "LOSS" ? "text-bear" : "text-warn")}>{t.outcome}</td>
                  <td className="max-w-md px-2 py-1.5 font-sans text-muted-foreground">{t.autopsy}</td>
                </tr>
              ))}
            </tbody>
          </table>

        </div>
      </Panel>
    </div>
  );
}
