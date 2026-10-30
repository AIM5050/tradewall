const GATEWAY_URL = "https://connector-gateway.lovable.dev/telegram";

function keys() {
  const lovable = process.env["LOVABLE_API_KEY"];
  const tg = process.env["TELEGRAM_API_KEY"];
  if (!lovable || !tg) throw new Error("Telegram is not connected");
  return { lovable, tg };
}

async function call(method: string, body: unknown) {
  const { lovable, tg } = keys();
  const r = await fetch(`${GATEWAY_URL}/${method}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${lovable}`, "X-Connection-Api-Key": tg, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const txt = await r.text();
  if (!r.ok) throw new Error(`Telegram ${method} failed [${r.status}]: ${txt.slice(0, 200)}`);
  const j = JSON.parse(txt);
  if (!j.ok) throw new Error(`Telegram ${method}: ${j.description ?? "error"}`);
  return j.result;
}

export async function sendTelegram(chatId: string, html: string) {
  return call("sendMessage", { chat_id: chatId, text: html, parse_mode: "HTML", disable_web_page_preview: true });
}

/** Chats that recently messaged the bot — used to auto-detect the admin's chat ID. */
export async function recentChats(): Promise<{ id: string; name: string }[]> {
  const res = (await call("getUpdates", { limit: 50 })) as Array<{ message?: { chat?: { id: number; title?: string; first_name?: string; username?: string } } }>;
  const seen = new Map<string, string>();
  for (const u of res) {
    const c = u.message?.chat;
    if (c) seen.set(String(c.id), c.title ?? c.first_name ?? c.username ?? String(c.id));
  }
  return [...seen].map(([id, name]) => ({ id, name }));
}
