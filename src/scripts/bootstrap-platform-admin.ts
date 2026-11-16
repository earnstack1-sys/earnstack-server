import { connectDatabase, disconnectDatabase } from "../config/database.js";
import { env } from "../config/env.js";
import { User, UserRole } from "../models/User.js";
import { PlatformAdministrator } from "../modules/admin/admin.models.js";

async function run(): Promise<void> {
  await connectDatabase();
  if (await PlatformAdministrator.exists({ role: "SUPER_ADMIN" })) {
    throw new Error("A Super Admin portal account already exists; bootstrap is restricted to the first account.");
  }
  const platformAdminsQuery = User.find().where("role").equals(UserRole.PLATFORM_ADMIN);
  if (env.ADMIN_BOOTSTRAP_EMAIL) platformAdminsQuery.where("email").equals(env.ADMIN_BOOTSTRAP_EMAIL.toLowerCase());
  const platformAdmins = await platformAdminsQuery.select("+password").limit(2);
  if (platformAdmins.length !== 1) {
    throw new Error(platformAdmins.length
      ? "Multiple PLATFORM_ADMIN users exist. Set ADMIN_BOOTSTRAP_EMAIL to the exact existing administrator account."
      : "No existing PLATFORM_ADMIN user matches this bootstrap. Check its role and ADMIN_BOOTSTRAP_EMAIL.");
  }
  const existingAdmin = platformAdmins[0];
  if (!existingAdmin.email || !existingAdmin.password || existingAdmin.status !== "active" || !existingAdmin.isVerified) {
    throw new Error("The matching PLATFORM_ADMIN account must have an email, password, verified email, and active status.");
  }
  const email = existingAdmin.email.toLowerCase();
  if (await PlatformAdministrator.exists({ email })) {
    throw new Error("A platform administrator portal account already uses this email.");
  }
  await PlatformAdministrator.create({
    sourceUserId: existingAdmin._id,
    name: env.ADMIN_BOOTSTRAP_NAME ?? existingAdmin.name,
    email,
    passwordHash: existingAdmin.password,
    role: "SUPER_ADMIN",
    permissions: [],
    status: "active",
  });
  console.info(`The existing PLATFORM_ADMIN account ${email} is now linked to the Super Admin portal. Its password was not changed.`);
}

try {
  await run();
} catch (error) {
  console.error("Platform administrator bootstrap failed:", error);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
