import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sql from "mssql";
import { buildSqlConfig } from "../connection/pool";

function loadLocalEnv(): void {
  const envLocalPath = path.resolve(process.cwd(), ".env.local");
  if (fs.existsSync(envLocalPath) && typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envLocalPath);
  }
}

export function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString("hex");
  return `scrypt$16384$8$1$${salt}$${derived}`;
}

async function seedSuperAdmin(): Promise<void> {
  loadLocalEnv();
  const email = process.env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_BOOTSTRAP_PASSWORD;
  const fullName = process.env.ADMIN_BOOTSTRAP_NAME?.trim() || "Boutique Super Admin";

  if (!email || !password || password.length < 12) {
    throw new Error(
      "Provide ADMIN_BOOTSTRAP_EMAIL and ADMIN_BOOTSTRAP_PASSWORD (min 12 chars) to bootstrap Super Admin.",
    );
  }

  const passwordHash = hashPasswordScrypt(password);
  const pool = await new sql.ConnectionPool(buildSqlConfig()).connect();

  try {
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const existing = await new sql.Request(tx)
        .input("Email", sql.NVarChar(254), email)
        .query<{ UserId: number; UserType: string }>(
          "SELECT UserId, UserType FROM dbo.Users WHERE Email = @Email",
        );

      let userId: number;
      if (existing.recordset[0]) {
        if (existing.recordset[0].UserType !== "STAFF") {
          throw new Error(
            "Refusing to bootstrap Super Admin: email already belongs to a non-STAFF account.",
          );
        }
        userId = existing.recordset[0].UserId;
        await new sql.Request(tx)
          .input("UserId", sql.BigInt, userId)
          .input("PasswordHash", sql.NVarChar(512), passwordHash)
          .query(
            "UPDATE dbo.Users SET PasswordHash = @PasswordHash, EmailVerified = 1, Status = 'ACTIVE', UpdatedAtUtc = SYSUTCDATETIME() WHERE UserId = @UserId AND UserType = 'STAFF'",
          );
        const spCheck = await new sql.Request(tx)
          .input("UserId", sql.BigInt, userId)
          .query<{ StaffProfileId: number }>(
            "SELECT StaffProfileId FROM dbo.StaffProfiles WHERE UserId = @UserId",
          );
        if (!spCheck.recordset[0]) {
          await new sql.Request(tx)
            .input("UserId", sql.BigInt, userId)
            .input("FullName", sql.NVarChar(150), fullName)
            .query(
              "INSERT INTO dbo.StaffProfiles (UserId, EmployeeCode, FullName, TitleEn, TitleHi, Department, MfaEnabled, IsActive) VALUES (@UserId, 'EMP-OWNER-001', @FullName, N'Founder & Super Admin', N'संस्थापक एवं सुपर एडमिन', 'MANAGEMENT', 0, 1)",
            );
        }
      } else {
        const inserted = await new sql.Request(tx)
          .input("Email", sql.NVarChar(254), email)
          .input("PasswordHash", sql.NVarChar(512), passwordHash)
          .query<{ UserId: number }>(
            "INSERT INTO dbo.Users (UserType, Email, EmailVerified, PasswordHash, PreferredLocale, Status) OUTPUT INSERTED.UserId VALUES ('STAFF', @Email, 1, @PasswordHash, 'en', 'ACTIVE')",
          );
        userId = inserted.recordset[0]!.UserId;

        await new sql.Request(tx)
          .input("UserId", sql.BigInt, userId)
          .input("FullName", sql.NVarChar(150), fullName)
          .query(
            "INSERT INTO dbo.StaffProfiles (UserId, EmployeeCode, FullName, TitleEn, TitleHi, Department, MfaEnabled, IsActive) VALUES (@UserId, 'EMP-OWNER-001', @FullName, N'Founder & Super Admin', N'संस्थापक एवं सुपर एडमिन', 'MANAGEMENT', 0, 1)",
          );
      }

      await new sql.Request(tx).input("UserId", sql.BigInt, userId).query(`
          INSERT INTO dbo.UserRoles (UserId, RoleId)
          SELECT @UserId, r.RoleId
          FROM dbo.Roles r
          WHERE r.Code = 'SUPER_ADMIN'
            AND NOT EXISTS (SELECT 1 FROM dbo.UserRoles ur WHERE ur.UserId = @UserId AND ur.RoleId = r.RoleId)
        `);

      await tx.commit();
      console.info(`Super Admin account ensured for ${email}`);
    } catch (err) {
      await tx.rollback();
      throw err;
    }
  } finally {
    await pool.close();
  }
}

if (process.argv[1]?.endsWith("seed-admin.ts")) {
  seedSuperAdmin().catch((err) => {
    console.error("Admin bootstrap failed:", err);
    process.exit(1);
  });
}
