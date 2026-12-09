import "dotenv/config";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { allowedOrigins } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { fixedWindowStorage, limitFromEnv } from "@/lib/rate-limit";

export const auth = betterAuth({
  appName: "Frontera Verde Operations",
  baseURL: process.env.BETTER_AUTH_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  trustedOrigins: allowedOrigins(),
  rateLimit: {
    window: 60,
    max: 600,
    customStorage: fixedWindowStorage,
    customRules: {
      // Per client IP per minute. Offices share one public IP, so this is
      // sized for a morning rush rather than for a single person.
      "/sign-in/email": { window: 60, max: limitFromEnv("AUTH_SIGNIN_LIMIT_PER_MINUTE", 30) },
      "/change-password": { window: 60, max: 10 },
    },
  },
  database: prismaAdapter(prisma, {
    provider: "postgresql",
  }),
  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
    minPasswordLength: 12,
  },
  databaseHooks: {
    session: {
      create: {
        // Deactivated accounts cannot start a session.
        before: async (session) => {
          const user = await prisma.user.findUnique({
            where: { id: session.userId },
            select: { active: true },
          });
          if (!user?.active) return false;
        },
      },
    },
  },
  advanced: {
    // The reverse proxy must set X-Real-IP (or a single-address
    // X-Forwarded-For) to the client address. Without it every request shares
    // one rate-limit bucket. See docs/DEPLOYMENT.md.
    ipAddress: { ipAddressHeaders: ["x-real-ip", "x-forwarded-for"] },
    database: {
      generateId: "uuid",
    },
  },
});
