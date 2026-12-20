import { z } from "zod";
import { parseEnv } from "@flowforge/shared";

const webEnvSchema = z.object({
  VITE_API_BASE_URL: z.string().url().default("http://localhost:3001/api/v1"),
});

export type WebEnv = z.infer<typeof webEnvSchema>;

export function getWebEnv(): WebEnv {
  return parseEnv(
    webEnvSchema,
    {
      VITE_API_BASE_URL: import.meta.env.VITE_API_BASE_URL || undefined,
    },
    "Web environment",
  );
}
