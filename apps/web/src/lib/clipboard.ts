import { formatDiscordBoard, type BoardSnapshot } from "@awardsodds/shared";
import { formatSmartAge } from "./time.js";

let toastTimer: number | null = null;

export function showToast(message: string, durationMs: number = 2200): void {
  const root = document.getElementById("toastRoot");
  if (!root) return;

  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
    toastTimer = null;
  }

  root.innerHTML = `<div class="toast-banner" role="status">${message}</div>`;
  toastTimer = window.setTimeout(() => {
    root.innerHTML = "";
    toastTimer = null;
  }, durationMs);
}

async function writeTextWithFallback(text: string): Promise<void> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to hidden textarea copy
    }
  }

  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "true");
  ta.style.position = "fixed";
  ta.style.top = "-9999px";
  ta.style.left = "-9999px";
  document.body.appendChild(ta);
  ta.select();
  document.execCommand("copy");
  document.body.removeChild(ta);
}

export async function copyBoardToDiscord(
  board: BoardSnapshot,
  now: Date = new Date()
): Promise<string> {
  const ageText = formatSmartAge(board.generatedAt, now);
  const text = formatDiscordBoard(board, ageText);
  await writeTextWithFallback(text);
  showToast("copied — go flex in discord", 2200);
  return text;
}
