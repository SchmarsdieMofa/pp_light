import { describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/tasks/[id]/attachments/route";

vi.mock("@/server/auth/session", () => ({ getActor: vi.fn(async () => ({ id: "u", role: "member", email: "ada@example.com" })) }));

const upload = (headers: Record<string, string>) => {
  const request = new Request("http://localhost/api/tasks/x/attachments", { method: "POST", headers, body: "x" });
  const read = vi.spyOn(request, "formData");
  return { read, response: POST(request, { params: Promise.resolve({ id: "x" }) }) };
};

describe("upload size", () => {
  it("refuses uploads of unknown or excessive size before reading them", async () => {
    for (const [headers, status] of [[{}, 411], [{ "content-length": String(10 ** 12) }, 413]] as const) {
      const { read, response } = upload(headers);
      expect((await response).status).toBe(status);
      expect(read).not.toHaveBeenCalled();
    }
  });
});
