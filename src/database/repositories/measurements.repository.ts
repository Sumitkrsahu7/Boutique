import { getDbPool, sql } from "@/database/connection/pool";
import { withTransaction } from "@/database/connection/tx";

export interface MeasurementEntryInput {
  fieldKey: string;
  fieldLabelEn: string;
  fieldLabelHi?: string | null;
  numericValue: number;
  notes?: string | null;
}

export async function listCustomerMeasurements(customerProfileId: number) {
  const pool = await getDbPool();
  const profilesRes = await pool.request().input("CustomerProfileId", sql.BigInt, customerProfileId)
    .query<{
    MeasurementProfileId: number;
    GarmentType: string;
    ProfileLabel: string;
    Unit: string;
    CurrentVersion: number;
    Notes: string | null;
    MeasuredAtUtc: Date;
    UpdatedAtUtc: Date;
    DesignerVerifiedAtUtc: Date | null;
    CustomerConfirmedAtUtc: Date | null;
  }>(`
      SELECT
        mp.MeasurementProfileId, mp.GarmentType, mp.ProfileLabel, mp.Unit,
        mp.CurrentVersion, mp.Notes, mp.MeasuredAtUtc, mp.UpdatedAtUtc,
        mc.DesignerVerifiedAtUtc, mc.CustomerConfirmedAtUtc
      FROM dbo.MeasurementProfiles mp
      OUTER APPLY (
        SELECT TOP 1 DesignerVerifiedAtUtc, CustomerConfirmedAtUtc
        FROM dbo.MeasurementConfirmations c
        WHERE c.MeasurementProfileId = mp.MeasurementProfileId
          AND c.VersionNumber = mp.CurrentVersion
        ORDER BY c.MeasurementConfirmationId DESC
      ) mc
      WHERE mp.CustomerProfileId = @CustomerProfileId AND mp.IsArchived = 0
      ORDER BY mp.UpdatedAtUtc DESC
    `);

  return profilesRes.recordset;
}

export async function getMeasurementDetailScoped(params: {
  measurementProfileId: number;
  customerProfileId?: number;
}) {
  const pool = await getDbPool();
  const profRes = await pool
    .request()
    .input("Id", sql.BigInt, params.measurementProfileId)
    .input("CustId", sql.BigInt, params.customerProfileId ?? null).query<{
    MeasurementProfileId: number;
    CustomerProfileId: number;
    GarmentType: string;
    ProfileLabel: string;
    Unit: string;
    CurrentVersion: number;
    Notes: string | null;
    MeasuredAtUtc: Date;
  }>(`
      SELECT TOP 1
        MeasurementProfileId, CustomerProfileId, GarmentType, ProfileLabel, Unit, CurrentVersion, Notes, MeasuredAtUtc
      FROM dbo.MeasurementProfiles
      WHERE MeasurementProfileId = @Id
        AND IsArchived = 0
        AND (@CustId IS NULL OR CustomerProfileId = @CustId)
    `);

  const profile = profRes.recordset[0];
  if (!profile) return null;

  const entriesRes = await pool.request().input("Id", sql.BigInt, profile.MeasurementProfileId)
    .query<{
    MeasurementEntryId: number;
    FieldKey: string;
    FieldLabelEn: string;
    FieldLabelHi: string | null;
    NumericValue: number;
    Notes: string | null;
  }>(`
      SELECT MeasurementEntryId, FieldKey, FieldLabelEn, FieldLabelHi, NumericValue, Notes
      FROM dbo.MeasurementEntries
      WHERE MeasurementProfileId = @Id
      ORDER BY MeasurementEntryId ASC
    `);

  const historyRes = await pool.request().input("Id", sql.BigInt, profile.MeasurementProfileId)
    .query<{
    VersionNumber: number;
    SnapshotJson: string;
    ChangeReason: string | null;
    CreatedAtUtc: Date;
  }>(`
      SELECT VersionNumber, SnapshotJson, ChangeReason, CreatedAtUtc
      FROM dbo.MeasurementHistory
      WHERE MeasurementProfileId = @Id
      ORDER BY VersionNumber DESC
    `);

  const confirmRes = await pool
    .request()
    .input("Id", sql.BigInt, profile.MeasurementProfileId)
    .input("Ver", sql.Int, profile.CurrentVersion).query<{
    DesignerVerifiedAtUtc: Date | null;
    CustomerConfirmedAtUtc: Date | null;
    Remarks: string | null;
  }>(`
      SELECT TOP 1 DesignerVerifiedAtUtc, CustomerConfirmedAtUtc, Remarks
      FROM dbo.MeasurementConfirmations
      WHERE MeasurementProfileId = @Id AND VersionNumber = @Ver
      ORDER BY MeasurementConfirmationId DESC
    `);

  return {
    profile,
    entries: entriesRes.recordset,
    history: historyRes.recordset,
    confirmation: confirmRes.recordset[0] ?? null,
  };
}

export async function createMeasurementProfile(params: {
  customerProfileId: number;
  changedByUserId: number;
  garmentType: string;
  profileLabel: string;
  unit: "INCH" | "CM";
  notes?: string | null;
  entries: MeasurementEntryInput[];
}) {
  return withTransaction(async (tx) => {
    const insProf = await new sql.Request(tx)
      .input("CustomerProfileId", sql.BigInt, params.customerProfileId)
      .input("GarmentType", sql.VarChar(30), params.garmentType)
      .input("ProfileLabel", sql.NVarChar(100), params.profileLabel)
      .input("Unit", sql.VarChar(10), params.unit)
      .input("Notes", sql.NVarChar(1000), params.notes ?? null).query<{
      MeasurementProfileId: number;
    }>(`
        INSERT INTO dbo.MeasurementProfiles (CustomerProfileId, GarmentType, ProfileLabel, Unit, CurrentVersion, Notes)
        OUTPUT INSERTED.MeasurementProfileId
        VALUES (@CustomerProfileId, @GarmentType, @ProfileLabel, @Unit, 1, @Notes)
      `);

    const profileId = insProf.recordset[0]!.MeasurementProfileId;

    for (const entry of params.entries) {
      await new sql.Request(tx)
        .input("ProfileId", sql.BigInt, profileId)
        .input("FieldKey", sql.VarChar(50), entry.fieldKey)
        .input("FieldLabelEn", sql.NVarChar(80), entry.fieldLabelEn)
        .input("FieldLabelHi", sql.NVarChar(80), entry.fieldLabelHi ?? null)
        .input("NumericValue", sql.Decimal(6, 2), entry.numericValue)
        .input("Notes", sql.NVarChar(300), entry.notes ?? null).query(`
          INSERT INTO dbo.MeasurementEntries (MeasurementProfileId, FieldKey, FieldLabelEn, FieldLabelHi, NumericValue, Notes)
          VALUES (@ProfileId, @FieldKey, @FieldLabelEn, @FieldLabelHi, @NumericValue, @Notes)
        `);
    }

    await new sql.Request(tx)
      .input("ProfileId", sql.BigInt, profileId)
      .input(
        "SnapshotJson",
        sql.NVarChar(sql.MAX),
        JSON.stringify({ unit: params.unit, entries: params.entries }),
      )
      .input("ChangeReason", sql.NVarChar(300), "Initial measurement profile")
      .input("UserId", sql.BigInt, params.changedByUserId).query(`
        INSERT INTO dbo.MeasurementHistory (MeasurementProfileId, VersionNumber, SnapshotJson, ChangeReason, ChangedByUserId)
        VALUES (@ProfileId, 1, @SnapshotJson, @ChangeReason, @UserId)
      `);

    return profileId;
  });
}

export async function updateMeasurementProfile(params: {
  measurementProfileId: number;
  customerProfileId?: number;
  changedByUserId: number;
  garmentType: string;
  profileLabel: string;
  unit: "INCH" | "CM";
  notes?: string | null;
  changeReason?: string;
  entries: MeasurementEntryInput[];
}) {
  return withTransaction(async (tx) => {
    const existing = await new sql.Request(tx)
      .input("Id", sql.BigInt, params.measurementProfileId)
      .input("CustId", sql.BigInt, params.customerProfileId ?? null).query<{
      CurrentVersion: number;
    }>(`
        SELECT CurrentVersion FROM dbo.MeasurementProfiles WITH (UPDLOCK, HOLDLOCK)
        WHERE MeasurementProfileId = @Id AND IsArchived = 0 AND (@CustId IS NULL OR CustomerProfileId = @CustId)
      `);

    const row = existing.recordset[0];
    if (!row) return null;

    const nextVersion = row.CurrentVersion + 1;

    await new sql.Request(tx)
      .input("Id", sql.BigInt, params.measurementProfileId)
      .input("GarmentType", sql.VarChar(30), params.garmentType)
      .input("ProfileLabel", sql.NVarChar(100), params.profileLabel)
      .input("Unit", sql.VarChar(10), params.unit)
      .input("NextVer", sql.Int, nextVersion)
      .input("Notes", sql.NVarChar(1000), params.notes ?? null).query(`
        UPDATE dbo.MeasurementProfiles
        SET GarmentType = @GarmentType,
            ProfileLabel = @ProfileLabel,
            Unit = @Unit,
            CurrentVersion = @NextVer,
            Notes = @Notes,
            MeasuredAtUtc = SYSUTCDATETIME(),
            UpdatedAtUtc = SYSUTCDATETIME()
        WHERE MeasurementProfileId = @Id
      `);

    await new sql.Request(tx)
      .input("Id", sql.BigInt, params.measurementProfileId)
      .query("DELETE FROM dbo.MeasurementEntries WHERE MeasurementProfileId = @Id");

    for (const entry of params.entries) {
      await new sql.Request(tx)
        .input("ProfileId", sql.BigInt, params.measurementProfileId)
        .input("FieldKey", sql.VarChar(50), entry.fieldKey)
        .input("FieldLabelEn", sql.NVarChar(80), entry.fieldLabelEn)
        .input("FieldLabelHi", sql.NVarChar(80), entry.fieldLabelHi ?? null)
        .input("NumericValue", sql.Decimal(6, 2), entry.numericValue)
        .input("Notes", sql.NVarChar(300), entry.notes ?? null).query(`
          INSERT INTO dbo.MeasurementEntries (MeasurementProfileId, FieldKey, FieldLabelEn, FieldLabelHi, NumericValue, Notes)
          VALUES (@ProfileId, @FieldKey, @FieldLabelEn, @FieldLabelHi, @NumericValue, @Notes)
        `);
    }

    await new sql.Request(tx)
      .input("ProfileId", sql.BigInt, params.measurementProfileId)
      .input("VersionNumber", sql.Int, nextVersion)
      .input(
        "SnapshotJson",
        sql.NVarChar(sql.MAX),
        JSON.stringify({ unit: params.unit, entries: params.entries }),
      )
      .input("ChangeReason", sql.NVarChar(300), params.changeReason ?? "Updated measurements")
      .input("UserId", sql.BigInt, params.changedByUserId).query(`
        INSERT INTO dbo.MeasurementHistory (MeasurementProfileId, VersionNumber, SnapshotJson, ChangeReason, ChangedByUserId)
        VALUES (@ProfileId, @VersionNumber, @SnapshotJson, @ChangeReason, @UserId)
      `);

    return { measurementProfileId: params.measurementProfileId, currentVersion: nextVersion };
  });
}

export async function confirmMeasurementByCustomer(params: {
  measurementProfileId: number;
  customerProfileId: number;
  userId: number;
}) {
  return withTransaction(async (tx) => {
    const prof = await new sql.Request(tx)
      .input("Id", sql.BigInt, params.measurementProfileId)
      .input("CustId", sql.BigInt, params.customerProfileId)
      .query<{ CurrentVersion: number }>(
        "SELECT CurrentVersion FROM dbo.MeasurementProfiles WITH (UPDLOCK, HOLDLOCK) WHERE MeasurementProfileId = @Id AND CustomerProfileId = @CustId AND IsArchived = 0",
      );
    const p = prof.recordset[0];
    if (!p) return null;

    const existing = await new sql.Request(tx)
      .input("Id", sql.BigInt, params.measurementProfileId)
      .input("Ver", sql.Int, p.CurrentVersion)
      .query<{ MeasurementConfirmationId: number }>(
        "SELECT TOP 1 MeasurementConfirmationId FROM dbo.MeasurementConfirmations WITH (UPDLOCK, HOLDLOCK) WHERE MeasurementProfileId = @Id AND VersionNumber = @Ver",
      );

    if (existing.recordset[0]) {
      await new sql.Request(tx)
        .input("Cid", sql.BigInt, existing.recordset[0].MeasurementConfirmationId)
        .input("Uid", sql.BigInt, params.userId)
        .query(
          "UPDATE dbo.MeasurementConfirmations SET CustomerConfirmedByUserId = @Uid, CustomerConfirmedAtUtc = SYSUTCDATETIME() WHERE MeasurementConfirmationId = @Cid",
        );
    } else {
      await new sql.Request(tx)
        .input("Id", sql.BigInt, params.measurementProfileId)
        .input("Ver", sql.Int, p.CurrentVersion)
        .input("Uid", sql.BigInt, params.userId)
        .query(
          "INSERT INTO dbo.MeasurementConfirmations (MeasurementProfileId, VersionNumber, CustomerConfirmedByUserId, CustomerConfirmedAtUtc) VALUES (@Id, @Ver, @Uid, SYSUTCDATETIME())",
        );
    }
    return { confirmedVersion: p.CurrentVersion };
  }, "SERIALIZABLE");
}
