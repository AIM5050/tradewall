import { useState } from "react";
import { type MarketTapeSnapshot, type StrikeOiSnapshot } from "@/lib/snapshots";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Download, Info, Trash2 } from "lucide-react";

export function MarketTapeTable({
  snapshots,
  onClear,
}: {
  snapshots: MarketTapeSnapshot[];
  onClear?: () => void;
}) {
  const [selectedStrikeDetail, setSelectedStrikeDetail] = useState<{
    t: number;
    price: number;
    strikes: StrikeOiSnapshot[];
  } | null>(null);

  const exportCsv = () => {
    if (!snapshots.length) return;
    const headers = [
      "Time (IST)",
      "Price",
      "CVD Slope",
      "Net GEX (Cr)",
      "Δ-Call Wall",
      "Δ-Put Wall",
      "POC",
      "VAH",
      "VAL",
      "Max Pain",
      "Spot ±5 Call OI Δ",
      "Spot ±5 Put OI Δ",
      "Spot ±5 Net OI Δ",
    ];
    const rows = snapshots.map((s) => [
      new Date(s.t).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" }),
      s.price,
      s.cvdSlope,
      s.netGex,
      s.deltaCallWall,
      s.deltaPutWall,
      s.poc ?? "",
      s.vah ?? "",
      s.val ?? "",
      s.maxPain,
      s.totalCeChg5,
      s.totalPeChg5,
      s.netOiChg5,
    ]);

    const csvContent =
      "data:text/csv;charset=utf-8," +
      [headers.join(","), ...rows.map((e) => e.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `market-tape-${snapshots[0]?.instrument || "tape"}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  if (!snapshots.length) {
    return (
      <div className="py-8 text-center text-xs text-muted-foreground font-mono">
        No 5m snapshots captured yet. New rows appear at every 5m candle close.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-[11px] font-mono text-muted-foreground border-b border-border pb-1">
        <span>{snapshots.length} interval snapshots captured</span>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" className="h-6 px-2 text-[10px]" onClick={exportCsv}>
            <Download className="mr-1 h-3 w-3" /> Export CSV
          </Button>
          {onClear && (
            <Button size="sm" variant="ghost" className="h-6 px-2 text-[10px] text-bear" onClick={onClear}>
              <Trash2 className="mr-1 h-3 w-3" /> Clear
            </Button>
          )}
        </div>
      </div>

      <div className="max-h-[380px] overflow-auto rounded border border-border">
        <table className="w-full text-left font-mono text-[11px]">
          <thead className="sticky top-0 bg-muted text-[10px] uppercase text-muted-foreground">
            <tr>
              <th className="p-1.5">Time</th>
              <th className="p-1.5 text-right">Price</th>
              <th className="p-1.5 text-right">CVD</th>
              <th className="p-1.5 text-right">Spot ±5 Δ (C / P)</th>
              <th className="p-1.5 text-right">GEX (Cr)</th>
              <th className="p-1.5 text-right">Δ-Walls (C / P)</th>
              <th className="p-1.5 text-right">POC (VAL-VAH)</th>
              <th className="p-1.5 text-right">Pain</th>
              <th className="p-1.5 text-center">Strikes</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {snapshots.map((s) => {
              const timeStr = new Date(s.t).toLocaleTimeString("en-IN", {
                timeZone: "Asia/Kolkata",
                hour: "2-digit",
                minute: "2-digit",
              });
              const cvdPositive = s.cvdSlope > 0;
              const gexPositive = s.netGex >= 0;
              const oiBullish = s.netOiChg5 > 0;

              return (
                <tr key={s.id} className="hover:bg-muted/40 transition-colors">
                  <td className="p-1.5 whitespace-nowrap text-muted-foreground">{timeStr}</td>
                  <td className="p-1.5 text-right font-bold whitespace-nowrap">{s.price.toFixed(1)}</td>
                  <td className={`p-1.5 text-right font-bold whitespace-nowrap ${cvdPositive ? "text-bull" : "text-bear"}`}>
                    {cvdPositive ? "+" : ""}{s.cvdSlope}
                  </td>
                  <td className="p-1.5 text-right whitespace-nowrap">
                    <span className="text-bear">{s.totalCeChg5 > 0 ? `+${(s.totalCeChg5 / 1000).toFixed(1)}k` : `${(s.totalCeChg5 / 1000).toFixed(1)}k`}</span>
                    {" / "}
                    <span className="text-bull">{s.totalPeChg5 > 0 ? `+${(s.totalPeChg5 / 1000).toFixed(1)}k` : `${(s.totalPeChg5 / 1000).toFixed(1)}k`}</span>
                    <span className={`ml-1 text-[9px] px-1 rounded ${oiBullish ? "bg-bull/20 text-bull" : "bg-bear/20 text-bear"}`}>
                      {oiBullish ? "BULL" : "BEAR"}
                    </span>
                  </td>
                  <td className={`p-1.5 text-right whitespace-nowrap font-medium ${gexPositive ? "text-bull" : "text-bear"}`}>
                    {s.netGex.toFixed(1)}
                  </td>
                  <td className="p-1.5 text-right whitespace-nowrap text-muted-foreground">
                    <span className="text-bear">{s.deltaCallWall}</span> / <span className="text-bull">{s.deltaPutWall}</span>
                  </td>
                  <td className="p-1.5 text-right whitespace-nowrap">
                    <span className="font-bold text-primary">{s.poc ?? "—"}</span>
                    {s.val != null && s.vah != null && (
                      <span className="text-[10px] text-muted-foreground ml-1">
                        ({s.val}-{s.vah})
                      </span>
                    )}
                  </td>
                  <td className="p-1.5 text-right whitespace-nowrap font-medium">{s.maxPain}</td>
                  <td className="p-1.5 text-center">
                    <button
                      onClick={() => setSelectedStrikeDetail({ t: s.t, price: s.price, strikes: s.spotStrikes })}
                      className="rounded bg-accent/80 px-1 py-0.5 text-[9px] text-accent-foreground hover:bg-accent"
                      title="Inspect spot ±5 strikes breakdown"
                    >
                      <Info className="h-3 w-3 inline" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Spot +/- 5 Strikes Drilldown Dialog */}
      <Dialog open={!!selectedStrikeDetail} onOpenChange={() => setSelectedStrikeDetail(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="font-mono text-sm">
              Spot ±5 Strikes OI Breakdown · {selectedStrikeDetail && new Date(selectedStrikeDetail.t).toLocaleTimeString()} (Price: {selectedStrikeDetail?.price})
            </DialogTitle>
          </DialogHeader>
          {selectedStrikeDetail && (
            <div className="overflow-auto max-h-80 border rounded font-mono text-xs">
              <table className="w-full text-left">
                <thead className="bg-muted text-[10px] uppercase text-muted-foreground">
                  <tr>
                    <th className="p-2">Strike</th>
                    <th className="p-2 text-right">Call OI Δ</th>
                    <th className="p-2 text-right">Put OI Δ</th>
                    <th className="p-2 text-right">Call Total</th>
                    <th className="p-2 text-right">Put Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {selectedStrikeDetail.strikes.map((st) => (
                    <tr key={st.strike} className={Math.abs(st.strike - selectedStrikeDetail.price) <= 25 ? "bg-primary/10" : ""}>
                      <td className="p-2 font-bold">{st.strike}</td>
                      <td className={`p-2 text-right ${st.ceChg >= 0 ? "text-bear font-medium" : "text-muted-foreground"}`}>
                        {st.ceChg >= 0 ? `+${st.ceChg}` : st.ceChg}
                      </td>
                      <td className={`p-2 text-right ${st.peChg >= 0 ? "text-bull font-medium" : "text-muted-foreground"}`}>
                        {st.peChg >= 0 ? `+${st.peChg}` : st.peChg}
                      </td>
                      <td className="p-2 text-right text-muted-foreground">{st.ceOi}</td>
                      <td className="p-2 text-right text-muted-foreground">{st.peOi}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
