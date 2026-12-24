import { z } from "zod";
import { isPlausibleDate } from "@/lib/dates";

export const createProjectSchema = z.object({
  name: z.string().trim().min(1, "Name fehlt").max(100, "Höchstens 100 Zeichen"),
  key: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9]{1,9}$/, "2–10 Zeichen, nur Buchstaben/Ziffern, beginnt mit einem Buchstaben"),
  description: z.string().trim().max(2000, "Höchstens 2000 Zeichen").optional().default(""),
  /** Create the project inside this folder: its people get access at once. */
  folderId: z.uuid().optional(),
  templateId: z.uuid().optional(),
  templateStart: z.iso.date().refine(isPlausibleDate, "Bitte ein Jahr zwischen 1900 und 2999 wählen.").optional(),
});

export type CreateProjectInput = z.input<typeof createProjectSchema>;
