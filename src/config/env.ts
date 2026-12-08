import "dotenv/config";

import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  REDIS_URL: z.string().min(1, "REDIS_URL is required"),
  ACCESS_TOKEN_SECRET: z.string().min(32, "ACCESS_TOKEN_SECRET must be at least 32 chars"),
  REFRESH_TOKEN_SECRET: z.string().min(32, "REFRESH_TOKEN_SECRET must be at least 32 chars"),
  ACCESS_TOKEN_EXPIRES_IN: z.string().default("15m"),
  REFRESH_TOKEN_EXPIRES_IN: z.string().default("1d"),
  ALLOWED_ORIGINS: z.string().default("http://localhost:3000"),
  APP_URL: z.url().default("http://localhost:5173"),
  // Set by Railway on GitHub deploys; /health reports it so a deploy check knows which release answered.
  RAILWAY_GIT_COMMIT_SHA: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  TASK_REMINDER_LEAD_DAYS: z.coerce.number().int().min(1).max(30).default(3),
  // Days a meter-triggered PM task is given before it counts as overdue.
  METER_TASK_DUE_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  // Days before expiry that warranty reminders start.
  ASSET_WARRANTY_LEAD_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  SEED_DEMO_PASSWORD: z.string().default("Demo@Mainstay1"),
  SUPABASE_URL: z.url().optional(),
  SUPABASE_SERVICE_KEY: z.string().optional(),
  SUPABASE_BUCKET: z.string().optional(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error("❌ Invalid environment variables:");

  parsed.error.issues.forEach((issue) => {
    console.error(`${issue.path.join(".")}: ${issue.message}`);
  });

  process.exit(1);
}

export const env = parsed.data;
