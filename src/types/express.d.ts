import type { Request } from "express";
import type { PlatformAdministrator } from "../modules/admin/admin.models.js";

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      rawBody?: Buffer;
      // Populated by the future API authentication middleware.
      auth?: {
        userId: string;
        role: string;
        businessId?: string;
        staffRole?: string;
        sessionId?: string;
      };
      developerApi?: {
        businessId: string;
        apiKeyId: string;
        integrationId: string;
        environment: "test" | "live";
        scopes: string[];
        activeModules: string[];
      };
      platformAdmin?: InstanceType<typeof PlatformAdministrator>;
      platformAdminSessionId?: string;
    }
  }
}

export {};
