-- ============================================================================
-- 005_security_integrity_remediation.sql
-- Security, Financial Integrity, Reservation Expiration, MFA & Least-Privilege
-- DB Remediation Migration.
-- ============================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

-- 1. StaffProfiles MFA hardening columns (AUD-007, AUD-022)
IF COL_LENGTH(N'dbo.StaffProfiles', N'PendingMfaSecretEncrypted') IS NULL
BEGIN
    ALTER TABLE dbo.StaffProfiles ADD PendingMfaSecretEncrypted NVARCHAR(512) NULL;
END
GO

IF COL_LENGTH(N'dbo.StaffProfiles', N'LastUsedTotpStep') IS NULL
BEGIN
    ALTER TABLE dbo.StaffProfiles ADD LastUsedTotpStep BIGINT NULL;
END
GO

-- 2. Unique MeasurementConfirmation per (MeasurementProfileId, VersionNumber) (AUD-035)
IF NOT EXISTS (
    SELECT 1 FROM sys.key_constraints
    WHERE name = N'UQ_MeasurementConfirmations_ProfileVersion'
      AND parent_object_id = OBJECT_ID(N'dbo.MeasurementConfirmations')
)
BEGIN
    ;WITH Dedup AS (
        SELECT MeasurementConfirmationId,
               ROW_NUMBER() OVER (
                   PARTITION BY MeasurementProfileId, VersionNumber
                   ORDER BY COALESCE(DesignerVerifiedAtUtc, CustomerConfirmedAtUtc) DESC, MeasurementConfirmationId DESC
               ) AS rn
        FROM dbo.MeasurementConfirmations
    )
    DELETE FROM Dedup WHERE rn > 1;

    ALTER TABLE dbo.MeasurementConfirmations
        ADD CONSTRAINT UQ_MeasurementConfirmations_ProfileVersion UNIQUE (MeasurementProfileId, VersionNumber);
END
GO

-- 3. Financial & coupon integrity CHECK constraints (AUD-004, AUD-030, AUD-035)
IF OBJECT_ID(N'dbo.CK_Ord_PaidMax', N'C') IS NULL
   AND NOT EXISTS (SELECT 1 FROM dbo.Orders WHERE PaidAmount > TotalAmount)
BEGIN
    ALTER TABLE dbo.Orders ADD CONSTRAINT CK_Ord_PaidMax CHECK (PaidAmount <= TotalAmount);
END
GO

IF OBJECT_ID(N'dbo.CK_Pay_PaidMax', N'C') IS NULL
   AND NOT EXISTS (SELECT 1 FROM dbo.Payments WHERE PaidAmount > ExpectedAmount)
BEGIN
    ALTER TABLE dbo.Payments ADD CONSTRAINT CK_Pay_PaidMax CHECK (PaidAmount <= ExpectedAmount);
END
GO

IF OBJECT_ID(N'dbo.CK_Coupons_PercentMax', N'C') IS NULL
   AND NOT EXISTS (SELECT 1 FROM dbo.Coupons WHERE DiscountType = 'PERCENT' AND DiscountValue > 100)
BEGIN
    ALTER TABLE dbo.Coupons ADD CONSTRAINT CK_Coupons_PercentMax CHECK (DiscountType <> 'PERCENT' OR DiscountValue <= 100);
END
GO

IF OBJECT_ID(N'dbo.CK_OI_NonNeg', N'C') IS NULL
   AND NOT EXISTS (SELECT 1 FROM dbo.OrderItems WHERE UnitPrice < 0 OR TaxRatePercent < 0 OR TaxAmount < 0 OR LineTotal < 0)
BEGIN
    ALTER TABLE dbo.OrderItems ADD CONSTRAINT CK_OI_NonNeg CHECK (UnitPrice >= 0 AND TaxRatePercent >= 0 AND TaxAmount >= 0 AND LineTotal >= 0);
END
GO

IF OBJECT_ID(N'dbo.CK_Quo_Bounds', N'C') IS NULL
   AND NOT EXISTS (SELECT 1 FROM dbo.Quotations WHERE DiscountAmount > SubtotalAmount OR RequiredAdvanceAmount > TotalAmount)
BEGIN
    ALTER TABLE dbo.Quotations ADD CONSTRAINT CK_Quo_Bounds CHECK (DiscountAmount <= SubtotalAmount AND RequiredAdvanceAmount <= TotalAmount);
END
GO

-- 4. Scope Payments.IdempotencyKey uniqueness per OrderId instead of globally (AUD-012)
DECLARE @PayUqName SYSNAME;
SELECT TOP 1 @PayUqName = kc.name
FROM sys.key_constraints kc
INNER JOIN sys.index_columns ic ON ic.object_id = kc.parent_object_id AND ic.index_id = kc.unique_index_id
INNER JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
WHERE kc.parent_object_id = OBJECT_ID(N'dbo.Payments')
  AND kc.type = 'UQ'
  AND c.name = N'IdempotencyKey';

IF @PayUqName IS NOT NULL
BEGIN
    DECLARE @dropUqSql NVARCHAR(400) = N'ALTER TABLE dbo.Payments DROP CONSTRAINT ' + QUOTENAME(@PayUqName) + N';';
    EXEC sp_executesql @dropUqSql;
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'UX_Payments_OrderIdempotency'
      AND object_id = OBJECT_ID(N'dbo.Payments')
)
BEGIN
    CREATE UNIQUE NONCLUSTERED INDEX UX_Payments_OrderIdempotency
        ON dbo.Payments (OrderId, IdempotencyKey);
END
GO

-- Covering index for stale reservation sweeps (AUD-002)
IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_MaterialReservations_Expiry'
      AND object_id = OBJECT_ID(N'dbo.MaterialReservations')
)
BEGIN
    CREATE NONCLUSTERED INDEX IX_MaterialReservations_Expiry
        ON dbo.MaterialReservations (Status, ExpiresAtUtc)
        INCLUDE (OrderId, InventoryVariantId, ReservedQuantity);
END
GO

-- 5. Harden sp_ReserveInventoryForOrder against duplicate active reservations (AUD-002, AUD-031)
CREATE OR ALTER PROCEDURE dbo.sp_ReserveInventoryForOrder
    @OrderId            BIGINT,
    @OrderItemId        BIGINT = NULL,
    @InventoryVariantId BIGINT,
    @Quantity           DECIMAL(12, 3),
    @PerformedByUserId  BIGINT,
    @ExpiresAtUtc       DATETIME2(3) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @Quantity <= 0
    BEGIN
        THROW 50004, N'INVALID_RESERVATION_QUANTITY', 1;
    END

    DECLARE @StartedLocalTx BIT = 0;
    IF @@TRANCOUNT = 0
    BEGIN
        SET TRANSACTION ISOLATION LEVEL SERIALIZABLE;
        BEGIN TRANSACTION;
        SET @StartedLocalTx = 1;
    END

    BEGIN TRY
        IF EXISTS (
            SELECT 1
            FROM dbo.MaterialReservations WITH (UPDLOCK, HOLDLOCK)
            WHERE OrderId = @OrderId
              AND InventoryVariantId = @InventoryVariantId
              AND ((@OrderItemId IS NULL AND OrderItemId IS NULL) OR OrderItemId = @OrderItemId)
              AND Status = 'RESERVED'
        )
        BEGIN
            IF @StartedLocalTx = 1 COMMIT TRANSACTION;
            RETURN;
        END

        DECLARE @Available DECIMAL(12, 3);

        SELECT @Available = iv.AvailableQuantity
        FROM dbo.InventoryVariants iv WITH (UPDLOCK, HOLDLOCK)
        WHERE iv.InventoryVariantId = @InventoryVariantId;

        IF @Available IS NULL
        BEGIN
            THROW 50003, N'INVENTORY_VARIANT_NOT_FOUND', 1;
        END

        IF @Available < @Quantity
        BEGIN
            THROW 50001, N'INSUFFICIENT_STOCK', 1;
        END

        UPDATE dbo.InventoryVariants
        SET ReservedQuantity = ReservedQuantity + @Quantity
        WHERE InventoryVariantId = @InventoryVariantId;

        INSERT INTO dbo.MaterialReservations
            (InventoryVariantId, OrderId, OrderItemId, ReservedQuantity, Status, ExpiresAtUtc)
        VALUES
            (@InventoryVariantId, @OrderId, @OrderItemId, @Quantity, 'RESERVED', @ExpiresAtUtc);

        INSERT INTO dbo.StockMovements
            (InventoryVariantId, MovementType, QuantityDelta, ReferenceType, ReferenceId, PerformedByUserId, Notes)
        VALUES
            (@InventoryVariantId, 'RESERVE', -@Quantity, 'ORDER', @OrderId, @PerformedByUserId, N'Atomic reservation for order');

        IF @StartedLocalTx = 1 COMMIT TRANSACTION;
    END TRY
    BEGIN CATCH
        IF @StartedLocalTx = 1 AND @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH
END;
GO

-- 6. New atomic procedure: sp_ExpireStaleReservations (AUD-002)
CREATE OR ALTER PROCEDURE dbo.sp_ExpireStaleReservations
    @BatchSize INT = 50
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @StartedLocalTx BIT = 0;
    IF @@TRANCOUNT = 0
    BEGIN
        SET TRANSACTION ISOLATION LEVEL SERIALIZABLE;
        BEGIN TRANSACTION;
        SET @StartedLocalTx = 1;
    END

    BEGIN TRY
        DECLARE @NowUtc DATETIME2(3) = SYSUTCDATETIME();
        DECLARE @Expired TABLE (
            MaterialReservationId BIGINT,
            InventoryVariantId    BIGINT,
            OrderId               BIGINT,
            ReservedQuantity      DECIMAL(12, 3),
            CustomerUserId        BIGINT
        );

        -- Lock expired reservations for unpaid orders with no captured payments
        INSERT INTO @Expired (MaterialReservationId, InventoryVariantId, OrderId, ReservedQuantity, CustomerUserId)
        SELECT TOP (@BatchSize)
            mr.MaterialReservationId,
            mr.InventoryVariantId,
            mr.OrderId,
            mr.ReservedQuantity,
            cp.UserId
        FROM dbo.MaterialReservations mr WITH (UPDLOCK, HOLDLOCK)
        INNER JOIN dbo.Orders o WITH (UPDLOCK, HOLDLOCK) ON o.OrderId = mr.OrderId
        INNER JOIN dbo.CustomerProfiles cp ON cp.CustomerProfileId = o.CustomerProfileId
        WHERE mr.Status = 'RESERVED'
          AND mr.ExpiresAtUtc IS NOT NULL
          AND mr.ExpiresAtUtc < @NowUtc
          AND o.Status = 'AWAITING_ADVANCE'
          AND o.PaidAmount = 0
          AND NOT EXISTS (
              SELECT 1 FROM dbo.Payments p
              WHERE p.OrderId = o.OrderId AND p.Status IN ('CAPTURED', 'PARTIALLY_REFUNDED')
          )
        ORDER BY mr.ExpiresAtUtc ASC;

        IF EXISTS (SELECT 1 FROM @Expired)
        BEGIN
            ;WITH Agg AS (
                SELECT InventoryVariantId, SUM(ReservedQuantity) AS TotalQty
                FROM @Expired
                GROUP BY InventoryVariantId
            )
            UPDATE iv
            SET iv.ReservedQuantity = CASE
                WHEN iv.ReservedQuantity >= a.TotalQty THEN iv.ReservedQuantity - a.TotalQty
                ELSE 0
            END
            FROM dbo.InventoryVariants iv
            INNER JOIN Agg a ON a.InventoryVariantId = iv.InventoryVariantId;

            UPDATE mr
            SET mr.Status = 'EXPIRED',
                mr.UpdatedAtUtc = @NowUtc
            FROM dbo.MaterialReservations mr
            INNER JOIN @Expired e ON e.MaterialReservationId = mr.MaterialReservationId;

            INSERT INTO dbo.StockMovements
                (InventoryVariantId, MovementType, QuantityDelta, ReferenceType, ReferenceId, PerformedByUserId, Notes)
            SELECT
                e.InventoryVariantId,
                'RELEASE',
                e.ReservedQuantity,
                'ORDER',
                e.OrderId,
                e.CustomerUserId,
                N'Expired unpaid reservation automatically released'
            FROM @Expired e;

            DECLARE @ExpiredOrders TABLE (
                OrderId        BIGINT,
                CustomerUserId BIGINT,
                CouponId       INT NULL
            );

            INSERT INTO @ExpiredOrders (OrderId, CustomerUserId, CouponId)
            SELECT DISTINCT e.OrderId, e.CustomerUserId, o.CouponId
            FROM @Expired e
            INNER JOIN dbo.Orders o ON o.OrderId = e.OrderId
            WHERE NOT EXISTS (
                SELECT 1 FROM dbo.MaterialReservations mr2
                WHERE mr2.OrderId = e.OrderId AND mr2.Status = 'RESERVED'
            );

            UPDATE o
            SET o.Status = 'CANCELLED',
                o.CancelledByRole = 'BOUTIQUE',
                o.CancellationReason = N'Unpaid reservation expired after 30 minutes',
                o.UpdatedAtUtc = @NowUtc
            FROM dbo.Orders o
            INNER JOIN @ExpiredOrders eo ON eo.OrderId = o.OrderId
            WHERE o.Status = 'AWAITING_ADVANCE' AND o.PaidAmount = 0;

            INSERT INTO dbo.OrderStatusHistory (OrderId, FromStatus, ToStatus, ChangedByUserId, Remarks)
            SELECT
                eo.OrderId,
                'AWAITING_ADVANCE',
                'CANCELLED',
                eo.CustomerUserId,
                N'Order auto-cancelled upon reservation expiry'
            FROM @ExpiredOrders eo;

            ;WITH CouponRel AS (
                SELECT CouponId, COUNT(*) AS Cnt
                FROM @ExpiredOrders
                WHERE CouponId IS NOT NULL
                GROUP BY CouponId
            )
            UPDATE c
            SET c.UsedCount = CASE WHEN c.UsedCount >= cr.Cnt THEN c.UsedCount - cr.Cnt ELSE 0 END
            FROM dbo.Coupons c
            INNER JOIN CouponRel cr ON cr.CouponId = c.CouponId;
        END

        IF @StartedLocalTx = 1 COMMIT TRANSACTION;
    END TRY
    BEGIN CATCH
        IF @StartedLocalTx = 1 AND @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH
END;
GO

-- 7. Harden sp_BookAppointmentSlot against past slots & duplicate pooled bookings (AUD-032)
CREATE OR ALTER PROCEDURE dbo.sp_BookAppointmentSlot
    @AppointmentCode    VARCHAR(30),
    @CustomerProfileId  BIGINT,
    @AvailabilitySlotId BIGINT,
    @ServiceId          INT = NULL,
    @ConsultationMode   VARCHAR(15),
    @CustomerNotes      NVARCHAR(1000) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @StartedLocalTx BIT = 0;
    IF @@TRANCOUNT = 0
    BEGIN
        SET TRANSACTION ISOLATION LEVEL SERIALIZABLE;
        BEGIN TRANSACTION;
        SET @StartedLocalTx = 1;
    END

    BEGIN TRY
        DECLARE @SlotDate DATE,
                @StartTime TIME(0),
                @EndTime TIME(0),
                @SlotMode VARCHAR(15),
                @StaffId BIGINT,
                @MaxCap INT,
                @Booked INT,
                @IsBlocked BIT,
                @NowIst DATETIME2(0) = CAST(SWITCHOFFSET(TODATETIMEOFFSET(SYSUTCDATETIME(), '+00:00'), '+05:30') AS DATETIME2(0));

        DECLARE @TodayIst DATE = CAST(@NowIst AS DATE);
        DECLARE @TimeIst TIME(0) = CAST(@NowIst AS TIME(0));

        SELECT
            @SlotDate = s.SlotDate,
            @StartTime = s.StartTime,
            @EndTime = s.EndTime,
            @SlotMode = s.ConsultationMode,
            @StaffId = s.StaffProfileId,
            @MaxCap = s.MaxCapacity,
            @Booked = s.BookedCount,
            @IsBlocked = s.IsBlocked
        FROM dbo.AvailabilitySlots s WITH (UPDLOCK, HOLDLOCK)
        WHERE s.AvailabilitySlotId = @AvailabilitySlotId;

        IF @SlotDate IS NULL
           OR @IsBlocked = 1
           OR @SlotMode <> @ConsultationMode
           OR @Booked >= @MaxCap
           OR @SlotDate < @TodayIst
           OR (@SlotDate = @TodayIst AND @StartTime <= @TimeIst)
           OR EXISTS (SELECT 1 FROM dbo.Holidays h WHERE h.HolidayDate = @SlotDate AND h.IsFullDayClosed = 1)
           OR EXISTS (
               SELECT 1 FROM dbo.Appointments a WITH (UPDLOCK, HOLDLOCK)
               WHERE a.AvailabilitySlotId = @AvailabilitySlotId
                 AND a.CustomerProfileId = @CustomerProfileId
                 AND a.Status IN ('PENDING', 'CONFIRMED', 'RESCHEDULED')
           )
        BEGIN
            THROW 50002, N'SLOT_UNAVAILABLE', 1;
        END

        UPDATE dbo.AvailabilitySlots
        SET BookedCount = BookedCount + 1
        WHERE AvailabilitySlotId = @AvailabilitySlotId;

        INSERT INTO dbo.Appointments (
            AppointmentCode,
            CustomerProfileId,
            AvailabilitySlotId,
            AssignedStaffId,
            ServiceId,
            ConsultationMode,
            AppointmentDate,
            StartTime,
            EndTime,
            Status,
            CustomerNotes
        )
        VALUES (
            @AppointmentCode,
            @CustomerProfileId,
            @AvailabilitySlotId,
            @StaffId,
            @ServiceId,
            @ConsultationMode,
            @SlotDate,
            @StartTime,
            @EndTime,
            'PENDING',
            @CustomerNotes
        );

        DECLARE @NewAppointmentId BIGINT = SCOPE_IDENTITY();

        IF @StartedLocalTx = 1 COMMIT TRANSACTION;

        SELECT @NewAppointmentId AS AppointmentId, @AppointmentCode AS AppointmentCode,
               @SlotDate AS AppointmentDate, @StartTime AS StartTime, @EndTime AS EndTime;
    END TRY
    BEGIN CATCH
        IF @StartedLocalTx = 1 AND @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH
END;
GO

-- 8. Harden usp_ConsumeRateLimit transaction & race handling (AUD-025)
CREATE OR ALTER PROCEDURE dbo.usp_ConsumeRateLimit
    @BucketKey      VARCHAR(180),
    @MaxRequests    INT,
    @WindowSeconds  INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @MaxRequests <= 0 OR @WindowSeconds <= 0
    BEGIN
        SELECT CAST(1 AS BIT) AS Allowed, @MaxRequests AS Remaining, 0 AS RetryAfterSeconds;
        RETURN;
    END

    DECLARE @Now DATETIME2(3) = SYSUTCDATETIME();
    DECLARE @NewExpires DATETIME2(3) = DATEADD(SECOND, @WindowSeconds, @Now);
    DECLARE @Allowed BIT = 0;
    DECLARE @Remaining INT = 0;
    DECLARE @RetryAfter INT = 0;
    DECLARE @StartedLocalTx BIT = 0;

    IF @@TRANCOUNT = 0
    BEGIN
        SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
        BEGIN TRANSACTION;
        SET @StartedLocalTx = 1;
    END

    BEGIN TRY
        DELETE TOP (25) FROM dbo.RateLimitBuckets WITH (READPAST)
        WHERE ExpiresAtUtc < @Now AND BucketKey <> @BucketKey;

        DECLARE @CurrCount INT = NULL;
        DECLARE @CurrExpires DATETIME2(3) = NULL;

        SELECT
            @CurrCount = RequestCount,
            @CurrExpires = ExpiresAtUtc
        FROM dbo.RateLimitBuckets WITH (UPDLOCK, HOLDLOCK)
        WHERE BucketKey = @BucketKey;

        IF @CurrExpires IS NULL OR @CurrExpires <= @Now
        BEGIN
            IF @CurrExpires IS NULL
            BEGIN
                INSERT INTO dbo.RateLimitBuckets (BucketKey, WindowStartUtc, ExpiresAtUtc, RequestCount)
                VALUES (@BucketKey, @Now, @NewExpires, 1);
            END
            ELSE
            BEGIN
                UPDATE dbo.RateLimitBuckets
                SET WindowStartUtc = @Now,
                    ExpiresAtUtc = @NewExpires,
                    RequestCount = 1
                WHERE BucketKey = @BucketKey;
            END

            SET @Allowed = 1;
            SET @Remaining = CASE WHEN @MaxRequests > 1 THEN @MaxRequests - 1 ELSE 0 END;
            SET @RetryAfter = 0;
        END
        ELSE IF @CurrCount < @MaxRequests
        BEGIN
            UPDATE dbo.RateLimitBuckets
            SET RequestCount = RequestCount + 1
            WHERE BucketKey = @BucketKey;

            SET @Allowed = 1;
            SET @Remaining = @MaxRequests - (@CurrCount + 1);
            SET @RetryAfter = 0;
        END
        ELSE
        BEGIN
            SET @Allowed = 0;
            SET @Remaining = 0;
            SET @RetryAfter = DATEDIFF(SECOND, @Now, @CurrExpires);
            IF @RetryAfter < 1 SET @RetryAfter = 1;
        END

        IF @StartedLocalTx = 1 COMMIT TRANSACTION;
        SELECT @Allowed AS Allowed, @Remaining AS Remaining, @RetryAfter AS RetryAfterSeconds;
    END TRY
    BEGIN CATCH
        IF @StartedLocalTx = 1 AND @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH
END;
GO

-- 9. Enforce least-privilege DML on boutique_app & protect immutable audit/financial tables (AUD-001)
IF EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'boutique_app')
BEGIN
    IF IS_ROLEMEMBER(N'db_datawriter', N'boutique_app') = 1
    BEGIN
        ALTER ROLE [db_datawriter] DROP MEMBER [boutique_app];
    END
    REVOKE VIEW DEFINITION ON SCHEMA::[dbo] FROM [boutique_app];
    GRANT EXECUTE ON SCHEMA::[dbo] TO [boutique_app];

    -- Append-only audit & financial/operational history tables
    GRANT INSERT ON dbo.AuditLogs TO [boutique_app];
    GRANT INSERT ON dbo.OrderStatusHistory TO [boutique_app];
    GRANT INSERT ON dbo.StockMovements TO [boutique_app];
    GRANT INSERT ON dbo.InventoryAdjustments TO [boutique_app];
    GRANT INSERT ON dbo.DesignRequestHistory TO [boutique_app];
    GRANT INSERT ON dbo.MeasurementHistory TO [boutique_app];
    GRANT INSERT ON dbo.QuotationApprovals TO [boutique_app];
    GRANT INSERT ON dbo.CouponUsage TO [boutique_app];

    DENY UPDATE, DELETE ON dbo.AuditLogs TO [boutique_app];
    DENY UPDATE, DELETE ON dbo.OrderStatusHistory TO [boutique_app];
    DENY UPDATE, DELETE ON dbo.StockMovements TO [boutique_app];
    DENY UPDATE, DELETE ON dbo.InventoryAdjustments TO [boutique_app];
    DENY UPDATE, DELETE ON dbo.DesignRequestHistory TO [boutique_app];
    DENY UPDATE, DELETE ON dbo.MeasurementHistory TO [boutique_app];
    DENY UPDATE, DELETE ON dbo.QuotationApprovals TO [boutique_app];
    DENY UPDATE, DELETE ON dbo.CouponUsage TO [boutique_app];
    DENY INSERT, UPDATE, DELETE ON dbo.SchemaMigrations TO [boutique_app];
    DENY INSERT, UPDATE, DELETE ON dbo.Roles TO [boutique_app];
    DENY INSERT, UPDATE, DELETE ON dbo.Permissions TO [boutique_app];
    DENY INSERT, UPDATE, DELETE ON dbo.RolePermissions TO [boutique_app];

    -- Operational tables
    GRANT INSERT, UPDATE ON dbo.Users TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.CustomerProfiles TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.StaffProfiles TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Sessions TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.AuthChallenges TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.MeasurementProfiles TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.MeasurementConfirmations TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Products TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.ProductVariants TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.ProductImages TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.ServicePricing TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.InventoryItems TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.InventoryVariants TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.MaterialReservations TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.DesignRequests TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.DesignAttachments TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.DesignComments TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Quotations TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.QuotationItems TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.AvailabilitySlots TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Appointments TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Coupons TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Orders TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.OrderItems TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.ProductionAssignments TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.PickupRecords TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Payments TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.PaymentTransactions TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.PaymentWebhookEvents TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Refunds TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Carts TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Wishlists TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Notifications TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.NotificationPreferences TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.ContentPages TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Reviews TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.BusinessSettings TO [boutique_app];

    GRANT INSERT, UPDATE, DELETE ON dbo.CartItems TO [boutique_app];
    GRANT INSERT, UPDATE, DELETE ON dbo.WishlistItems TO [boutique_app];
    GRANT INSERT, UPDATE, DELETE ON dbo.UserRoles TO [boutique_app];
    GRANT INSERT, UPDATE, DELETE ON dbo.MeasurementEntries TO [boutique_app];
    GRANT INSERT, UPDATE, DELETE ON dbo.RateLimitBuckets TO [boutique_app];

    DENY DELETE ON dbo.Orders TO [boutique_app];
    DENY DELETE ON dbo.OrderItems TO [boutique_app];
    DENY DELETE ON dbo.Payments TO [boutique_app];
    DENY DELETE ON dbo.PaymentTransactions TO [boutique_app];
    DENY DELETE ON dbo.PaymentWebhookEvents TO [boutique_app];
    DENY DELETE ON dbo.Refunds TO [boutique_app];
    DENY DELETE ON dbo.Users TO [boutique_app];
    DENY DELETE ON dbo.CustomerProfiles TO [boutique_app];
    DENY DELETE ON dbo.StaffProfiles TO [boutique_app];
END
GO
