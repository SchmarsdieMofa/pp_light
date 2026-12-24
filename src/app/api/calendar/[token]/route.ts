import { readFeed } from "@/server/calendar/feed";
import { db } from "@/server/db/client";

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const data = token.endsWith(".ics") ? await readFeed(db(), token.slice(0, -4)) : null;
  const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer" };
  if (!data) return new Response(null, { status: 404, headers });
  return new Response(data, { headers: {
    ...headers, "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'inline; filename="pp-light.ics"',
  } });
}
