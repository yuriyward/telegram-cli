import { z } from "zod";

export const messageId = z.coerce.number().int().positive().max(2_147_483_646);
export const messageBody = z
  .string()
  .max(4096)
  .refine((value) => value.trim().length > 0, "Message must contain text");
