import { z } from "zod";

// Shared by server and client code: keep database imports out of this file.

export const STATUSES = ["new", "contacted", "closed"] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<Status, string> = {
  new: "New",
  contacted: "Contacted",
  closed: "Closed",
};
export const isStatus = (v: unknown): v is Status => STATUSES.includes(v as Status);

export type Entry = {
  id: number;
  fullName: string;
  emailAddress: string;
  contactNumber: string;
  message: string | null;
  personalID: string;
  status: Status;
  createdAt: string;
};

const required = (label: string, max: number) =>
  z
    .union([z.string(), z.number()], { error: `${label} is required` })
    .transform((v) => String(v).trim())
    .pipe(
      z.string().min(1, `${label} is required`).max(max, `${label} must be ${max} characters or fewer`),
    );

export const entrySchema = z.object({
  fullName: required("fullName", 200),
  emailAddress: required("emailAddress", 254).pipe(z.email("emailAddress must be a valid email address")),
  contactNumber: required("contactNumber", 40).pipe(
    z
      .string()
      .regex(/^\+?[\d\s().-]+$/, "contactNumber may only contain digits, spaces and + ( ) . -")
      .refine((v) => v.replace(/\D/g, "").length >= 5, "contactNumber is too short"),
  ),
  message: z
    .string("message must be text")
    .trim()
    .max(5000, "message must be 5000 characters or fewer")
    .nullish()
    .transform((v) => v || null),
  personalID: required("personalID", 100),
});
export type EntryInput = z.infer<typeof entrySchema>;

/** Every field is optional here, and the status can be changed too. */
export const entryUpdateSchema = entrySchema
  .extend({ status: z.enum(STATUSES, `status must be one of: ${STATUSES.join(", ")}`) })
  .partial();
export type EntryUpdate = z.infer<typeof entryUpdateSchema>;

/** First error message per field. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) out[String(issue.path[0] ?? "body")] ??= issue.message;
  return out;
}
