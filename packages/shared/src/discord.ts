import { formatPctSummary } from "./odds.js";
import type { BoardSnapshot } from "./schemas.js";

function formatSignedPctChange(chg: number): string {
  const fixed = Math.abs(chg) < 0.05 ? "0.0" : chg.toFixed(1);
  if (chg >= 0 && !fixed.startsWith("+") && !fixed.startsWith("-")) {
    return `+${fixed}%`;
  }
  return `${fixed}%`;
}

/**
 * Section 3.7: Exact Plain-Text Discord Board Copy Format
 *
 * 🏆 THE BOARD ({SHOW_SHORT_NAME}) — {ageText}
 * movers: 🚀 {Name} {+X.X%} · 🚀 {Name} {+X.X%} · 🚀 {Name} {+X.X%}  |  📉 {Name} {-X.X%} · 📉 {Name} {-X.X%}
 *
 * {Category Name} — {Leader Name} {pct} {source} ({+X.X%})
 * ...
 *
 * widest outliers:
 * {Name} {odds} @ {book} vs poly {poly} ({off}% off)
 * ...
 */
export function formatDiscordBoard(board: BoardSnapshot, ageText: string): string {
  const showHeader = board.showShortName.toUpperCase();
  const headerLine = `🏆 THE BOARD (${showHeader}) — ${ageText}`;

  const gainers = board.movers
    .filter((m) => m.chg > 0)
    .sort((a, b) => b.chg - a.chg)
    .slice(0, 3)
    .map((m) => `🚀 ${m.name} +${m.chg.toFixed(1)}%`);

  const fallers = board.movers
    .filter((m) => m.chg < 0)
    .sort((a, b) => a.chg - b.chg)
    .slice(0, 2)
    .map((m) => `📉 ${m.name} ${m.chg.toFixed(1)}%`);

  let moversBody = "flat 24h";
  if (gainers.length > 0 && fallers.length > 0) {
    moversBody = `${gainers.join(" · ")}  |  ${fallers.join(" · ")}`;
  } else if (gainers.length > 0) {
    moversBody = gainers.join(" · ");
  } else if (fallers.length > 0) {
    moversBody = fallers.join(" · ");
  }
  const moversLine = `movers: ${moversBody}`;

  const categoryLines = board.categories
    .filter((cat) => cat.contenders.length > 0)
    .map((cat) => {
      const leader = cat.contenders[0]!;
      const sourceLabel =
        leader.poly !== null ? "poly" : leader.kalshi !== null ? "kalshi" : "market";
      return `${cat.name} — ${leader.name} ${formatPctSummary(leader.pct)} ${sourceLabel} (${formatSignedPctChange(leader.chg)})`;
    });

  const outlierLines = board.outliers.slice(0, 3).map((o) => {
    return `${o.name} ${o.odds} @ ${o.book} vs poly ${formatPctSummary(o.poly)} (${o.off.toFixed(1)}% off)`;
  });

  const sections: string[] = [headerLine, moversLine];
  if (categoryLines.length > 0) {
    sections.push("", ...categoryLines);
  }
  if (outlierLines.length > 0) {
    sections.push("", "widest outliers:", ...outlierLines);
  }

  return sections.join("\n");
}
