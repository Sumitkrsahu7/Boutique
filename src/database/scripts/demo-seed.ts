import fs from "node:fs";
import path from "node:path";
import sql from "mssql";
import { z } from "zod";

export const DEMO_MARKER_PREFIX = "DEMO_PHASE3_";
export const DEMO_MANIFEST_PATH = path.resolve(
  process.cwd(),
  "storage",
  "demo",
  "demo-phase3-manifest.json",
);

const IdArraySchema = z.array(z.number().int().positive());

export const DemoManifestSchema = z.object({
  version: z.literal("3.0"),
  markerPrefix: z.literal(DEMO_MARKER_PREFIX),
  createdAtUtc: z.string(),
  database: z.string().min(1),
  server: z.string().min(1),
  entities: z.object({
    userIds: IdArraySchema,
    customerProfileIds: IdArraySchema,
    measurementProfileIds: IdArraySchema,
    designRequestIds: IdArraySchema,
    quotationIds: IdArraySchema,
    orderIds: IdArraySchema,
    paymentIds: IdArraySchema,
    refundIds: IdArraySchema,
    reconciliationIds: IdArraySchema,
    appointmentSlotIds: IdArraySchema,
    appointmentIds: IdArraySchema,
    pickupHandoverIds: IdArraySchema,
    couponIds: IdArraySchema,
    reviewIds: IdArraySchema,
  }),
});

export type DemoManifest = z.infer<typeof DemoManifestSchema>;

export interface DemoSafetyValidationInput {
  nodeEnv: string | undefined;
  enableDemoData: string | undefined;
  dbServer: string | undefined;
  dbName: string | undefined;
  migrationDbUser: string | undefined;
  migrationDbPassword: string | undefined;
  allowLocalBoutiqueDemo?: boolean;
  explicitTargetFlag?: string | null;
}

export interface DemoSafetyValidationResult {
  ok: true;
  server: string;
  database: string;
  user: string;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "."]);
const FORBIDDEN_PROD_DB_PATTERNS = [/^db\d+$/i, /prod/i, /production/i];

/**
 * Parses and strictly validates a persisted demo manifest file before cleanup.
 */
export function parseDemoManifest(rawJson: string): DemoManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error("DEMO_MANIFEST_CORRUPT: Manifest file is not valid JSON.");
  }
  const result = DemoManifestSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(
      `DEMO_MANIFEST_CORRUPT: Manifest schema validation failed (${result.error.issues[0]?.message ?? "invalid format"}).`,
    );
  }
  return result.data;
}

/**
 * Validates strict pre-execution safety invariants before opening any database
 * connection for demo seeding, verification, or cleanup.
 */
export function validateDemoSafetyGate(
  input: DemoSafetyValidationInput,
): DemoSafetyValidationResult {
  const nodeEnv = (input.nodeEnv ?? "development").trim().toLowerCase();
  if (nodeEnv === "production") {
    throw new Error("DEMO_SAFETY_BLOCK: Refusing demo data operation when NODE_ENV=production.");
  }
  if (input.enableDemoData !== "true") {
    throw new Error(
      "DEMO_SAFETY_BLOCK: ENABLE_DEMO_DATA=true must be explicitly set to run demo data scripts.",
    );
  }

  const server = (input.dbServer ?? "").trim();
  const database = (input.dbName ?? "").trim();
  const user = (input.migrationDbUser ?? "").trim();
  const password = input.migrationDbPassword ?? "";

  if (!server || !database) {
    throw new Error("DEMO_SAFETY_BLOCK: DB_SERVER and DB_NAME must be explicitly configured.");
  }

  if (!LOCAL_HOSTS.has(server.toLowerCase())) {
    throw new Error(
      `DEMO_SAFETY_BLOCK: Refusing demo operation on non-local host '${server}'. Demo scripts may run only against local SQL Server instances.`,
    );
  }

  if (FORBIDDEN_PROD_DB_PATTERNS.some((rx) => rx.test(database))) {
    throw new Error(
      `DEMO_SAFETY_BLOCK: Refusing demo operation against protected database '${database}'.`,
    );
  }

  if (database.toLowerCase() === "boutiquestudiodb") {
    const confirmedExplicitly =
      input.allowLocalBoutiqueDemo === true &&
      input.explicitTargetFlag?.toLowerCase() === "boutiquestudiodb";
    if (!confirmedExplicitly) {
      throw new Error(
        "DEMO_SAFETY_BLOCK: Refusing demo operation on 'BoutiqueStudioDB' without explicit local override (--target-db=BoutiqueStudioDB and ALLOW_LOCAL_BOUTIQUE_DEMO=true). Prefer BoutiqueStudioDB_Test or a local demo DB.",
      );
    }
  }

  if (!user || !password) {
    throw new Error(
      "DEMO_SAFETY_BLOCK: MIGRATION_DB_USER and MIGRATION_DB_PASSWORD are required for reversible demo setup and FK-safe cleanup (never use runtime boutique_app).",
    );
  }

  if (user.toLowerCase() === "boutique_app") {
    throw new Error(
      "DEMO_SAFETY_BLOCK: Runtime user 'boutique_app' lacks DELETE cleanup privileges. Configure MIGRATION_DB_USER instead.",
    );
  }

  return { ok: true, server, database, user };
}

/**
 * Canonical reverse foreign-key deletion sequence used by `db:seed:demo:cleanup`.
 */
export const DEMO_CLEANUP_STEPS: ReadonlyArray<{
  table: string;
  keyColumn: keyof DemoManifest["entities"] | "none";
}> = [
  { table: "dbo.PaymentReconciliations", keyColumn: "reconciliationIds" },
  { table: "dbo.Refunds", keyColumn: "refundIds" },
  { table: "dbo.PaymentTransactions", keyColumn: "paymentIds" },
  { table: "dbo.Payments", keyColumn: "paymentIds" },
  { table: "dbo.PickupHandovers", keyColumn: "pickupHandoverIds" },
  { table: "dbo.OrderStatusHistory", keyColumn: "orderIds" },
  { table: "dbo.OrderItems", keyColumn: "orderIds" },
  { table: "dbo.MaterialReservations", keyColumn: "orderIds" },
  { table: "dbo.CouponUsage", keyColumn: "couponIds" },
  { table: "dbo.Orders", keyColumn: "orderIds" },
  { table: "dbo.QuotationApprovals", keyColumn: "quotationIds" },
  { table: "dbo.QuotationItems", keyColumn: "quotationIds" },
  { table: "dbo.Quotations", keyColumn: "quotationIds" },
  { table: "dbo.DesignRequestHistory", keyColumn: "designRequestIds" },
  { table: "dbo.DesignAttachments", keyColumn: "designRequestIds" },
  { table: "dbo.DesignComments", keyColumn: "designRequestIds" },
  { table: "dbo.DesignRequests", keyColumn: "designRequestIds" },
  { table: "dbo.Appointments", keyColumn: "appointmentIds" },
  { table: "dbo.AvailabilitySlots", keyColumn: "appointmentSlotIds" },
  { table: "dbo.MeasurementConfirmations", keyColumn: "measurementProfileIds" },
  { table: "dbo.MeasurementHistory", keyColumn: "measurementProfileIds" },
  { table: "dbo.MeasurementEntries", keyColumn: "measurementProfileIds" },
  { table: "dbo.MeasurementProfiles", keyColumn: "measurementProfileIds" },
  { table: "dbo.ProductReviews", keyColumn: "reviewIds" },
  { table: "dbo.Coupons", keyColumn: "couponIds" },
  { table: "dbo.AuditLogs", keyColumn: "userIds" },
  { table: "dbo.Sessions", keyColumn: "userIds" },
  { table: "dbo.NotificationPreferences", keyColumn: "userIds" },
  { table: "dbo.CustomerProfiles", keyColumn: "customerProfileIds" },
  { table: "dbo.Users", keyColumn: "userIds" },
];

export function buildEmptyManifest(server: string, database: string): DemoManifest {
  return {
    version: "3.0",
    markerPrefix: DEMO_MARKER_PREFIX,
    createdAtUtc: new Date().toISOString(),
    database,
    server,
    entities: {
      userIds: [],
      customerProfileIds: [],
      measurementProfileIds: [],
      designRequestIds: [],
      quotationIds: [],
      orderIds: [],
      paymentIds: [],
      refundIds: [],
      reconciliationIds: [],
      appointmentSlotIds: [],
      appointmentIds: [],
      pickupHandoverIds: [],
      couponIds: [],
      reviewIds: [],
    },
  };
}

function writeManifestAtomically(manifestPath: string, manifest: DemoManifest): void {
  const dir = path.dirname(manifestPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${manifestPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(manifest, null, 2), "utf8");
  fs.renameSync(tmpPath, manifestPath);
}

function loadLocalEnv(): void {
  const envLocalPath = path.resolve(process.cwd(), ".env.local");
  if (fs.existsSync(envLocalPath) && typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envLocalPath);
  }
}

async function openMigrationPool(
  validated: DemoSafetyValidationResult,
): Promise<sql.ConnectionPool> {
  const pool = new sql.ConnectionPool({
    server: validated.server,
    port: Number(process.env.DB_PORT ?? "1433"),
    database: validated.database,
    user: validated.user,
    password: process.env.MIGRATION_DB_PASSWORD ?? "",
    requestTimeout: 30000,
    options: {
      encrypt: (process.env.DB_ENCRYPT ?? "true") === "true",
      trustServerCertificate: (process.env.DB_TRUST_SERVER_CERT ?? "true") === "true",
      enableArithAbort: true,
    },
  });
  return pool.connect();
}

async function deleteByIds(
  tx: sql.Transaction,
  table: string,
  columnName: string,
  ids: number[],
): Promise<number> {
  if (ids.length === 0) return 0;
  let totalDeleted = 0;
  for (const id of ids) {
    const res = await new sql.Request(tx)
      .input("TargetId", sql.BigInt, id)
      .query(`DELETE FROM ${table} WHERE ${columnName} = @TargetId`);
    totalDeleted += res.rowsAffected[0] ?? 0;
  }
  return totalDeleted;
}

export async function runDemoCli(argv: string[]): Promise<void> {
  const cmd = argv[0] ?? "verify";
  const dryRun = argv.includes("--dry-run");
  const targetArg = argv.find((a) => a.startsWith("--target-db="))?.split("=")[1] ?? null;

  loadLocalEnv();
  const validated = validateDemoSafetyGate({
    nodeEnv: process.env.NODE_ENV,
    enableDemoData: process.env.ENABLE_DEMO_DATA,
    dbServer: process.env.MIGRATION_DB_SERVER ?? process.env.DB_SERVER,
    dbName: process.env.DB_NAME,
    migrationDbUser: process.env.MIGRATION_DB_USER,
    migrationDbPassword: process.env.MIGRATION_DB_PASSWORD,
    allowLocalBoutiqueDemo: process.env.ALLOW_LOCAL_BOUTIQUE_DEMO === "true",
    explicitTargetFlag: targetArg,
  });

  if (dryRun) {
    console.info(
      `[DRY-RUN] Mode '${cmd}' passed safety gates for local DB '${validated.database}' on '${validated.server}'. Manifest: ${DEMO_MANIFEST_PATH}`,
    );
    return;
  }

  const pool = await openMigrationPool(validated);
  try {
    if (cmd === "up") {
      if (fs.existsSync(DEMO_MANIFEST_PATH)) {
        throw new Error(
          `Demo manifest already exists at ${DEMO_MANIFEST_PATH}. Run db:seed:demo:cleanup before seeding again.`,
        );
      }

      const preCheck = await pool
        .request()
        .query<{ Cnt: number }>(
          "SELECT COUNT(*) AS Cnt FROM dbo.Users WHERE Email = N'demo.phase3.patron@example.invalid'",
        );
      if ((preCheck.recordset[0]?.Cnt ?? 0) > 0) {
        throw new Error(
          "DEMO_DUPLICATE_BLOCK: Residual demo user already exists in database without a manifest.",
        );
      }

      const manifest = buildEmptyManifest(validated.server, validated.database);
      const tx = new sql.Transaction(pool);
      await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
      try {
        const userIns = await new sql.Request(tx)
          .input("Email", sql.NVarChar(254), "demo.phase3.patron@example.invalid")
          .input("Mobile", sql.VarChar(20), "+919999000301").query<{ UserId: number }>(`
            INSERT INTO dbo.Users
              (UserType, Email, EmailVerified, MobileE164, MobileVerified, PreferredLocale, Status, ConsentAcceptedAtUtc)
            OUTPUT INSERTED.UserId
            VALUES
              ('CUSTOMER', @Email, 1, @Mobile, 1, 'en', 'ACTIVE', SYSUTCDATETIME())
          `);
        const userId = userIns.recordset[0]!.UserId;
        manifest.entities.userIds.push(userId);

        await new sql.Request(tx)
          .input("UserId", sql.BigInt, userId)
          .query("INSERT INTO dbo.NotificationPreferences (UserId) VALUES (@UserId)");

        const profIns = await new sql.Request(tx)
          .input("UserId", sql.BigInt, userId)
          .input("FullName", sql.NVarChar(150), "DEMO_PHASE3_ Ananya Sharma (Demo Patron)").query<{
          CustomerProfileId: number;
        }>(`
            INSERT INTO dbo.CustomerProfiles (UserId, FullName, PreferredCommunication, Notes)
            OUTPUT INSERTED.CustomerProfileId
            VALUES (@UserId, @FullName, 'WHATSAPP', N'DEMO_PHASE3_ isolated verification profile')
          `);
        const custId = profIns.recordset[0]!.CustomerProfileId;
        manifest.entities.customerProfileIds.push(custId);

        const measIns = await new sql.Request(tx)
          .input("CustId", sql.BigInt, custId)
          .input("Label", sql.NVarChar(80), "DEMO_PHASE3_ Bridal Blouse & Lehenga").query<{
          MeasurementProfileId: number;
        }>(`
            INSERT INTO dbo.MeasurementProfiles
              (CustomerProfileId, GarmentType, ProfileLabel, Unit, CurrentVersion)
            OUTPUT INSERTED.MeasurementProfileId
            VALUES (@CustId, 'LEHENGA', @Label, 'INCH', 1)
          `);
        const measId = measIns.recordset[0]!.MeasurementProfileId;
        manifest.entities.measurementProfileIds.push(measId);

        await new sql.Request(tx)
          .input("MpId", sql.BigInt, measId)
          .input("UserId", sql.BigInt, userId).query(`
            INSERT INTO dbo.MeasurementEntries (MeasurementProfileId, FieldKey, FieldLabelEn, NumericValue)
            VALUES
              (@MpId, 'bust', N'Bust', 34.50),
              (@MpId, 'waist', N'Waist', 27.50);
            INSERT INTO dbo.MeasurementHistory (MeasurementProfileId, VersionNumber, SnapshotJson, ChangeReason, ChangedByUserId)
            VALUES (@MpId, 1, N'{"bust":34.5,"waist":27.5}', N'DEMO_PHASE3_ initial measurement', @UserId);
            INSERT INTO dbo.MeasurementConfirmations (MeasurementProfileId, VersionNumber, CustomerConfirmedByUserId, CustomerConfirmedAtUtc, Remarks)
            VALUES (@MpId, 1, @UserId, SYSUTCDATETIME(), N'DEMO_PHASE3_ patron confirmed');
          `);

        const drIns = await new sql.Request(tx)
          .input("CustId", sql.BigInt, custId)
          .input("MpId", sql.BigInt, measId)
          .input("Code", sql.VarChar(30), "DEMO-P3-DR-001").query<{ DesignRequestId: number }>(`
            INSERT INTO dbo.DesignRequests
              (RequestCode, CustomerProfileId, MeasurementProfileId, GarmentCategory, Status, BudgetMin, BudgetMax, SpecialInstructions)
            OUTPUT INSERTED.DesignRequestId
            VALUES
              (@Code, @CustId, @MpId, N'Bridal Lehenga', 'QUOTED', 65000.00, 95000.00, N'DEMO_PHASE3_ crimson zardozi showcase')
          `);
        const drId = drIns.recordset[0]!.DesignRequestId;
        manifest.entities.designRequestIds.push(drId);

        const staffRes = await new sql.Request(tx).query<{ StaffProfileId: number }>(
          "SELECT TOP 1 StaffProfileId FROM dbo.StaffProfiles WHERE IsActive = 1 ORDER BY StaffProfileId ASC",
        );
        const preparedByStaffId = staffRes.recordset[0]?.StaffProfileId ?? null;
        if (preparedByStaffId) {
          const qtIns = await new sql.Request(tx)
            .input("DrId", sql.BigInt, drId)
            .input("CustId", sql.BigInt, custId)
            .input("StaffId", sql.BigInt, preparedByStaffId)
            .input("Code", sql.VarChar(30), "DEMO-P3-QT-001").query<{ QuotationId: number }>(`
              INSERT INTO dbo.Quotations
                (DesignRequestId, CustomerProfileId, PreparedByStaffId, QuotationCode, VersionNumber, Status, SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount, AdvancePercentage, RequiredAdvanceAmount, EstimatedDeliveryDays, ValidUntilUtc, TermsSnapshot)
              OUTPUT INSERTED.QuotationId
              VALUES
                (@DrId, @CustId, @StaffId, @Code, 1, 'SENT', 75000.00, 0.00, 3750.00, 78750.00, 15.00, 11812.50, 28, DATEADD(DAY, 14, SYSUTCDATETIME()), N'DEMO_PHASE3_ standard couture terms')
            `);
          const qtId = qtIns.recordset[0]!.QuotationId;
          manifest.entities.quotationIds.push(qtId);

          await new sql.Request(tx).input("QtId", sql.BigInt, qtId).query(`
              INSERT INTO dbo.QuotationItems (QuotationId, ItemType, TitleEn, Quantity, Unit, UnitPrice, TaxRatePercent, TaxAmount, LineTotal)
              VALUES (@QtId, 'STITCHING', N'DEMO_PHASE3_ Zardozi Lehenga Ensemble', 1, 'SET', 75000.00, 5.00, 3750.00, 78750.00)
            `);
        }

        const couponIns = await new sql.Request(tx).input(
          "Code",
          sql.VarChar(40),
          "DEMO_P3_WELCOME10",
        ).query<{ CouponId: number }>(`
            INSERT INTO dbo.Coupons (Code, DiscountType, DiscountValue, MaxTotalUses, UsedCount, StartsAtUtc, ExpiresAtUtc, IsActive)
            OUTPUT INSERTED.CouponId
            VALUES (@Code, 'PERCENT', 10.00, 50, 0, SYSUTCDATETIME(), DATEADD(DAY, 30, SYSUTCDATETIME()), 1)
          `);
        manifest.entities.couponIds.push(couponIns.recordset[0]!.CouponId);

        const futureDate = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);
        const slotIns = await new sql.Request(tx).input("SlotDate", sql.Date, futureDate).query<{
          AvailabilitySlotId: number;
        }>(`
            INSERT INTO dbo.AvailabilitySlots (SlotDate, StartTime, EndTime, ConsultationMode, MaxCapacity, BookedCount, IsBlocked)
            OUTPUT INSERTED.AvailabilitySlotId
            VALUES (@SlotDate, '14:00:00', '14:45:00', 'IN_STORE', 2, 1, 0)
          `);
        const slotId = slotIns.recordset[0]!.AvailabilitySlotId;
        manifest.entities.appointmentSlotIds.push(slotId);

        const aptIns = await new sql.Request(tx)
          .input("Code", sql.VarChar(30), "DEMO-P3-APT-001")
          .input("CustId", sql.BigInt, custId)
          .input("SlotId", sql.BigInt, slotId)
          .input("SlotDate", sql.Date, futureDate).query<{ AppointmentId: number }>(`
            INSERT INTO dbo.Appointments (AppointmentCode, CustomerProfileId, AvailabilitySlotId, ConsultationMode, AppointmentDate, StartTime, EndTime, Status, CustomerNotes)
            OUTPUT INSERTED.AppointmentId
            VALUES (@Code, @CustId, @SlotId, 'IN_STORE', @SlotDate, '14:00:00', '14:45:00', 'CONFIRMED', N'DEMO_PHASE3_ fitting appointment')
          `);
        manifest.entities.appointmentIds.push(aptIns.recordset[0]!.AppointmentId);

        await tx.commit();
        writeManifestAtomically(DEMO_MANIFEST_PATH, manifest);
        console.info(
          `[SEEDED] Demo dataset created cleanly and manifest written to ${DEMO_MANIFEST_PATH}`,
        );
      } catch (err) {
        await tx.rollback();
        throw err;
      }
    } else if (cmd === "verify") {
      if (!fs.existsSync(DEMO_MANIFEST_PATH)) {
        const res = await pool
          .request()
          .query<{ Cnt: number }>(
            "SELECT COUNT(*) AS Cnt FROM dbo.Users WHERE Email = N'demo.phase3.patron@example.invalid'",
          );
        console.info(
          `[VERIFY] No demo manifest present. Residual demo user rows: ${res.recordset[0]?.Cnt ?? 0}`,
        );
        return;
      }
      const manifest = parseDemoManifest(fs.readFileSync(DEMO_MANIFEST_PATH, "utf8"));
      const uRes = await pool
        .request()
        .query<{ Cnt: number }>(
          "SELECT COUNT(*) AS Cnt FROM dbo.Users WHERE Email = N'demo.phase3.patron@example.invalid'",
        );
      console.info(
        `[VERIFY] Manifest DB=${manifest.database}, seededUsers=${manifest.entities.userIds.length}, liveDemoUsers=${uRes.recordset[0]?.Cnt ?? 0}`,
      );
    } else if (cmd === "cleanup") {
      if (!fs.existsSync(DEMO_MANIFEST_PATH)) {
        throw new Error(
          `Demo manifest not found at ${DEMO_MANIFEST_PATH}. Refusing unverified cleanup.`,
        );
      }
      const manifest = parseDemoManifest(fs.readFileSync(DEMO_MANIFEST_PATH, "utf8"));
      if (manifest.database.toLowerCase() !== validated.database.toLowerCase()) {
        throw new Error(
          `DEMO_SAFETY_BLOCK: Manifest database '${manifest.database}' does not match target '${validated.database}'.`,
        );
      }

      const tx = new sql.Transaction(pool);
      await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
      try {
        const e = manifest.entities;
        await deleteByIds(
          tx,
          "dbo.PaymentReconciliations",
          "ReconciliationId",
          e.reconciliationIds,
        );
        await deleteByIds(tx, "dbo.Refunds", "RefundId", e.refundIds);
        await deleteByIds(tx, "dbo.PaymentTransactions", "PaymentId", e.paymentIds);
        await deleteByIds(tx, "dbo.Payments", "PaymentId", e.paymentIds);
        await deleteByIds(tx, "dbo.PickupHandovers", "PickupHandoverId", e.pickupHandoverIds);
        await deleteByIds(tx, "dbo.OrderStatusHistory", "OrderId", e.orderIds);
        await deleteByIds(tx, "dbo.OrderItems", "OrderId", e.orderIds);
        await deleteByIds(tx, "dbo.MaterialReservations", "OrderId", e.orderIds);
        await deleteByIds(tx, "dbo.CouponUsage", "CouponId", e.couponIds);
        await deleteByIds(tx, "dbo.Orders", "OrderId", e.orderIds);
        await deleteByIds(tx, "dbo.QuotationApprovals", "QuotationId", e.quotationIds);
        await deleteByIds(tx, "dbo.QuotationItems", "QuotationId", e.quotationIds);
        await deleteByIds(tx, "dbo.Quotations", "QuotationId", e.quotationIds);
        await deleteByIds(tx, "dbo.DesignRequestHistory", "DesignRequestId", e.designRequestIds);
        await deleteByIds(tx, "dbo.DesignAttachments", "DesignRequestId", e.designRequestIds);
        await deleteByIds(tx, "dbo.DesignComments", "DesignRequestId", e.designRequestIds);
        await deleteByIds(tx, "dbo.DesignRequests", "DesignRequestId", e.designRequestIds);
        await deleteByIds(tx, "dbo.Appointments", "AppointmentId", e.appointmentIds);
        await deleteByIds(tx, "dbo.AvailabilitySlots", "AvailabilitySlotId", e.appointmentSlotIds);
        await deleteByIds(
          tx,
          "dbo.MeasurementConfirmations",
          "MeasurementProfileId",
          e.measurementProfileIds,
        );
        await deleteByIds(
          tx,
          "dbo.MeasurementHistory",
          "MeasurementProfileId",
          e.measurementProfileIds,
        );
        await deleteByIds(
          tx,
          "dbo.MeasurementEntries",
          "MeasurementProfileId",
          e.measurementProfileIds,
        );
        await deleteByIds(
          tx,
          "dbo.MeasurementProfiles",
          "MeasurementProfileId",
          e.measurementProfileIds,
        );
        await deleteByIds(tx, "dbo.ProductReviews", "ReviewId", e.reviewIds);
        await deleteByIds(tx, "dbo.Coupons", "CouponId", e.couponIds);

        const extExists = await new sql.Request(tx).query<{ ObjId: number | null }>(
          "SELECT OBJECT_ID(N'dbo.UserExternalLogins', N'U') AS ObjId",
        );
        if (extExists.recordset[0]?.ObjId) {
          await deleteByIds(tx, "dbo.UserExternalLogins", "UserId", e.userIds);
        }

        await deleteByIds(tx, "dbo.AuditLogs", "ActorUserId", e.userIds);
        await deleteByIds(tx, "dbo.Sessions", "UserId", e.userIds);
        await deleteByIds(tx, "dbo.NotificationPreferences", "UserId", e.userIds);
        await deleteByIds(tx, "dbo.CustomerProfiles", "CustomerProfileId", e.customerProfileIds);
        await deleteByIds(tx, "dbo.Users", "UserId", e.userIds);

        await tx.commit();
        fs.unlinkSync(DEMO_MANIFEST_PATH);
        console.info("[CLEANUP] All tracked Phase 3 demo records removed and manifest cleared.");
      } catch (err) {
        await tx.rollback();
        throw err;
      }
    } else {
      throw new Error(`Unsupported command '${cmd}'. Use: up | verify | cleanup [--dry-run]`);
    }
  } finally {
    await pool.close();
  }
}

const isEntrypoint =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(process.cwd(), "src", "database", "scripts", "demo-seed.ts");

if (isEntrypoint) {
  runDemoCli(process.argv.slice(2)).catch((err) => {
    console.error("[DEMO_CLI_ERROR]", (err as Error).message);
    process.exit(1);
  });
}
