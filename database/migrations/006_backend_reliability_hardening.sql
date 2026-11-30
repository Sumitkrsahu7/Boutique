-- ============================================================================
-- 006_backend_reliability_hardening.sql
-- Phase 2: Concurrency, Global Lock Ordering, Payment/Webhook Reconciliation,
-- Refund Safety, Scheduled Maintenance Job Tracking & Least-Privilege Sync.
-- Safe & additive for existing databases.
-- ============================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

-- 1. Webhook durability & diagnostic columns on dbo.PaymentWebhookEvents
IF COL_LENGTH(N'dbo.PaymentWebhookEvents', N'AttemptCount') IS NULL
BEGIN
    ALTER TABLE dbo.PaymentWebhookEvents
        ADD AttemptCount INT NOT NULL CONSTRAINT DF_PWE_Attempts DEFAULT 1;
END
GO

IF COL_LENGTH(N'dbo.PaymentWebhookEvents', N'LastError') IS NULL
BEGIN
    ALTER TABLE dbo.PaymentWebhookEvents ADD LastError NVARCHAR(500) NULL;
END
GO

IF COL_LENGTH(N'dbo.PaymentWebhookEvents', N'GatewayOrderId') IS NULL
BEGIN
    ALTER TABLE dbo.PaymentWebhookEvents ADD GatewayOrderId VARCHAR(100) NULL;
END
GO

IF COL_LENGTH(N'dbo.PaymentWebhookEvents', N'GatewayPaymentId') IS NULL
BEGIN
    ALTER TABLE dbo.PaymentWebhookEvents ADD GatewayPaymentId VARCHAR(100) NULL;
END
GO

IF COL_LENGTH(N'dbo.PaymentWebhookEvents', N'GatewayRefundId') IS NULL
BEGIN
    ALTER TABLE dbo.PaymentWebhookEvents ADD GatewayRefundId VARCHAR(100) NULL;
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_PaymentWebhookEvents_Status'
      AND object_id = OBJECT_ID(N'dbo.PaymentWebhookEvents')
)
BEGIN
    CREATE NONCLUSTERED INDEX IX_PaymentWebhookEvents_Status
        ON dbo.PaymentWebhookEvents (ProcessingStatus, ReceivedAtUtc DESC)
        INCLUDE (ExternalEventId, EventType, AttemptCount, GatewayOrderId, GatewayPaymentId, GatewayRefundId);
END
GO

-- 2. Reconciliation queue for ambiguous / late / mismatched gateway states
IF OBJECT_ID(N'dbo.PaymentReconciliations', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.PaymentReconciliations (
        ReconciliationId  BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
        IssueType         VARCHAR(40)    NOT NULL CONSTRAINT CK_PRec_Type CHECK (IssueType IN (
            'LATE_CAPTURE_AFTER_EXPIRY',
            'LATE_CAPTURE_AFTER_CANCEL',
            'DUPLICATE_OR_EXCESS_CAPTURE',
            'AMOUNT_MISMATCH',
            'STUCK_REFUND',
            'REFUND_AMOUNT_MISMATCH',
            'UNKNOWN_GATEWAY_REFERENCE',
            'OTHER'
        )),
        OrderId           BIGINT         NULL FOREIGN KEY REFERENCES dbo.Orders(OrderId),
        PaymentId         BIGINT         NULL FOREIGN KEY REFERENCES dbo.Payments(PaymentId),
        RefundId          BIGINT         NULL FOREIGN KEY REFERENCES dbo.Refunds(RefundId),
        GatewayOrderId    VARCHAR(100)   NULL,
        GatewayPaymentId  VARCHAR(100)   NULL,
        GatewayRefundId   VARCHAR(100)   NULL,
        ExpectedAmount    DECIMAL(12, 2) NULL,
        GatewayAmount     DECIMAL(12, 2) NULL,
        InternalAmount    DECIMAL(12, 2) NULL,
        Status            VARCHAR(25)    NOT NULL CONSTRAINT DF_PRec_Status DEFAULT 'OPEN' CONSTRAINT CK_PRec_Status CHECK (Status IN (
            'OPEN', 'UNDER_REVIEW', 'RESOLVED_REFUNDED', 'RESOLVED_ADJUSTED', 'DISMISSED'
        )),
        RecommendedAction NVARCHAR(400)  NOT NULL,
        Notes             NVARCHAR(1000) NULL,
        ResolvedByStaffId BIGINT         NULL FOREIGN KEY REFERENCES dbo.StaffProfiles(StaffProfileId),
        CreatedAtUtc      DATETIME2(3)   NOT NULL CONSTRAINT DF_PRec_Created DEFAULT SYSUTCDATETIME(),
        UpdatedAtUtc      DATETIME2(3)   NOT NULL CONSTRAINT DF_PRec_Updated DEFAULT SYSUTCDATETIME(),
        ResolvedAtUtc     DATETIME2(3)   NULL
    );
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_PaymentReconciliations_Open'
      AND object_id = OBJECT_ID(N'dbo.PaymentReconciliations')
)
BEGIN
    CREATE NONCLUSTERED INDEX IX_PaymentReconciliations_Open
        ON dbo.PaymentReconciliations (Status, CreatedAtUtc DESC)
        INCLUDE (OrderId, PaymentId, RefundId, IssueType, GatewayPaymentId, GatewayRefundId);
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'UX_PaymentReconciliations_GwPay'
      AND object_id = OBJECT_ID(N'dbo.PaymentReconciliations')
)
BEGIN
    CREATE UNIQUE NONCLUSTERED INDEX UX_PaymentReconciliations_GwPay
        ON dbo.PaymentReconciliations (IssueType, GatewayPaymentId)
        WHERE GatewayPaymentId IS NOT NULL;
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'UX_PaymentReconciliations_GwRef'
      AND object_id = OBJECT_ID(N'dbo.PaymentReconciliations')
)
BEGIN
    CREATE UNIQUE NONCLUSTERED INDEX UX_PaymentReconciliations_GwRef
        ON dbo.PaymentReconciliations (IssueType, GatewayRefundId)
        WHERE GatewayRefundId IS NOT NULL;
END
GO

-- 3. Scheduled maintenance job tracking & single-instance lock audit
IF OBJECT_ID(N'dbo.ScheduledJobRuns', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ScheduledJobRuns (
        JobRunId       BIGINT        IDENTITY(1,1) NOT NULL PRIMARY KEY,
        JobName        VARCHAR(60)   NOT NULL,
        TriggerSource  VARCHAR(30)   NOT NULL,
        Status         VARCHAR(25)   NOT NULL CONSTRAINT CK_SJR_Status CHECK (Status IN ('RUNNING', 'SUCCEEDED', 'SKIPPED_LOCKED', 'FAILED')),
        ProcessedCount INT           NOT NULL CONSTRAINT DF_SJR_Count DEFAULT 0,
        DurationMs     INT           NULL,
        ErrorMessage   NVARCHAR(500) NULL,
        CorrelationId  VARCHAR(64)   NULL,
        StartedAtUtc   DATETIME2(3)  NOT NULL CONSTRAINT DF_SJR_Start DEFAULT SYSUTCDATETIME(),
        CompletedAtUtc DATETIME2(3)  NULL
    );
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_ScheduledJobRuns_NameStarted'
      AND object_id = OBJECT_ID(N'dbo.ScheduledJobRuns')
)
BEGIN
    CREATE NONCLUSTERED INDEX IX_ScheduledJobRuns_NameStarted
        ON dbo.ScheduledJobRuns (JobName, StartedAtUtc DESC)
        INCLUDE (Status, ProcessedCount, DurationMs);
END
GO

-- 4. Operational & idempotency indexes (checked cleanly against existing rows)
IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_Payments_OrderStatusCreated'
      AND object_id = OBJECT_ID(N'dbo.Payments')
)
BEGIN
    CREATE NONCLUSTERED INDEX IX_Payments_OrderStatusCreated
        ON dbo.Payments (OrderId, Status, Gateway)
        INCLUDE (PaymentPurpose, ExpectedAmount, PaidAmount, CreatedAtUtc);
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_Refunds_PaymentStatus'
      AND object_id = OBJECT_ID(N'dbo.Refunds')
)
BEGIN
    CREATE NONCLUSTERED INDEX IX_Refunds_PaymentStatus
        ON dbo.Refunds (PaymentId, Status)
        INCLUDE (RefundAmount, OrderId, GatewayRefundId);
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_Refunds_StatusCreated'
      AND object_id = OBJECT_ID(N'dbo.Refunds')
)
BEGIN
    CREATE NONCLUSTERED INDEX IX_Refunds_StatusCreated
        ON dbo.Refunds (Status, CreatedAtUtc DESC)
        INCLUDE (PaymentId, OrderId, RefundAmount, GatewayRefundId);
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'UX_Refunds_GatewayRefundId'
      AND object_id = OBJECT_ID(N'dbo.Refunds')
)
AND NOT EXISTS (
    SELECT GatewayRefundId
    FROM dbo.Refunds
    WHERE GatewayRefundId IS NOT NULL
    GROUP BY GatewayRefundId
    HAVING COUNT(*) > 1
)
BEGIN
    CREATE UNIQUE NONCLUSTERED INDEX UX_Refunds_GatewayRefundId
        ON dbo.Refunds (GatewayRefundId)
        WHERE GatewayRefundId IS NOT NULL;
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'UX_PaymentTx_OneOrderPerPayment'
      AND object_id = OBJECT_ID(N'dbo.PaymentTransactions')
)
AND NOT EXISTS (
    SELECT PaymentId
    FROM dbo.PaymentTransactions
    WHERE GatewayOrderId IS NOT NULL
    GROUP BY PaymentId
    HAVING COUNT(*) > 1
)
BEGIN
    CREATE UNIQUE NONCLUSTERED INDEX UX_PaymentTx_OneOrderPerPayment
        ON dbo.PaymentTransactions (PaymentId)
        WHERE GatewayOrderId IS NOT NULL;
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'UX_MaterialReservations_ActiveItem'
      AND object_id = OBJECT_ID(N'dbo.MaterialReservations')
)
AND NOT EXISTS (
    SELECT OrderId, InventoryVariantId, OrderItemId
    FROM dbo.MaterialReservations
    WHERE Status = 'RESERVED' AND OrderItemId IS NOT NULL
    GROUP BY OrderId, InventoryVariantId, OrderItemId
    HAVING COUNT(*) > 1
)
BEGIN
    CREATE UNIQUE NONCLUSTERED INDEX UX_MaterialReservations_ActiveItem
        ON dbo.MaterialReservations (OrderId, InventoryVariantId, OrderItemId)
        WHERE Status = 'RESERVED' AND OrderItemId IS NOT NULL;
END
GO

-- 5. Enforce Global Lock Ordering in Inventory Stored Procedures:
--    Canonical order: InventoryVariants (ascending ID) BEFORE MaterialReservations (ascending ID).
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
        DECLARE @Available DECIMAL(12, 3);

        -- Global lock order step 1: always lock InventoryVariants before MaterialReservations
        SELECT @Available = iv.AvailableQuantity
        FROM dbo.InventoryVariants iv WITH (UPDLOCK, HOLDLOCK)
        WHERE iv.InventoryVariantId = @InventoryVariantId;

        IF @Available IS NULL
        BEGIN
            THROW 50003, N'INVENTORY_VARIANT_NOT_FOUND', 1;
        END

        -- Idempotency check AFTER locking InventoryVariants (only skip duplicate for same specific OrderItemId)
        IF @OrderItemId IS NOT NULL AND EXISTS (
            SELECT 1
            FROM dbo.MaterialReservations WITH (UPDLOCK, HOLDLOCK)
            WHERE OrderId = @OrderId
              AND InventoryVariantId = @InventoryVariantId
              AND OrderItemId = @OrderItemId
              AND Status = 'RESERVED'
        )
        BEGIN
            IF @StartedLocalTx = 1 COMMIT TRANSACTION;
            RETURN;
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

CREATE OR ALTER PROCEDURE dbo.sp_ReleaseInventoryForOrder
    @OrderId           BIGINT,
    @PerformedByUserId BIGINT,
    @ReleaseReason     NVARCHAR(300) = N'Order cancelled or reservation expired'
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
        -- Read distinct InventoryVariantIds touched by this order in ascending order and lock InventoryVariants first
        DECLARE @Variants TABLE (
            InventoryVariantId BIGINT NOT NULL PRIMARY KEY
        );
        INSERT INTO @Variants (InventoryVariantId)
        SELECT DISTINCT mr.InventoryVariantId
        FROM dbo.MaterialReservations mr
        WHERE mr.OrderId = @OrderId AND mr.Status = 'RESERVED';

        IF EXISTS (SELECT 1 FROM @Variants)
        BEGIN
            -- Lock InventoryVariants deterministically in ascending InventoryVariantId order
            DECLARE @LockedVar BIGINT;
            SELECT @LockedVar = iv.InventoryVariantId
            FROM dbo.InventoryVariants iv WITH (UPDLOCK, HOLDLOCK)
            INNER JOIN @Variants v ON v.InventoryVariantId = iv.InventoryVariantId
            ORDER BY iv.InventoryVariantId ASC;

            DECLARE @ToRelease TABLE (
                MaterialReservationId BIGINT,
                InventoryVariantId    BIGINT,
                ReservedQuantity      DECIMAL(12, 3)
            );

            INSERT INTO @ToRelease (MaterialReservationId, InventoryVariantId, ReservedQuantity)
            SELECT mr.MaterialReservationId, mr.InventoryVariantId, mr.ReservedQuantity
            FROM dbo.MaterialReservations mr WITH (UPDLOCK, HOLDLOCK)
            WHERE mr.OrderId = @OrderId
              AND mr.Status = 'RESERVED'
            ORDER BY mr.InventoryVariantId ASC, mr.MaterialReservationId ASC;

            IF EXISTS (SELECT 1 FROM @ToRelease)
            BEGIN
                ;WITH Agg AS (
                    SELECT InventoryVariantId, SUM(ReservedQuantity) AS TotalQty
                    FROM @ToRelease
                    GROUP BY InventoryVariantId
                )
                UPDATE iv
                SET iv.ReservedQuantity = iv.ReservedQuantity - a.TotalQty
                FROM dbo.InventoryVariants iv
                INNER JOIN Agg a ON a.InventoryVariantId = iv.InventoryVariantId
                WHERE iv.ReservedQuantity >= a.TotalQty;

                UPDATE mr
                SET mr.Status = 'RELEASED',
                    mr.UpdatedAtUtc = SYSUTCDATETIME()
                FROM dbo.MaterialReservations mr
                INNER JOIN @ToRelease r ON r.MaterialReservationId = mr.MaterialReservationId;

                INSERT INTO dbo.StockMovements
                    (InventoryVariantId, MovementType, QuantityDelta, ReferenceType, ReferenceId, PerformedByUserId, Notes)
                SELECT
                    r.InventoryVariantId,
                    'RELEASE',
                    r.ReservedQuantity,
                    'ORDER',
                    @OrderId,
                    @PerformedByUserId,
                    @ReleaseReason
                FROM @ToRelease r;
            END
        END

        IF @StartedLocalTx = 1 COMMIT TRANSACTION;
    END TRY
    BEGIN CATCH
        IF @StartedLocalTx = 1 AND @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH
END;
GO

CREATE OR ALTER PROCEDURE dbo.sp_ConsumeInventoryForOrder
    @OrderId           BIGINT,
    @PerformedByUserId BIGINT,
    @MovementType      VARCHAR(30) = 'SALE_DEDUCT',
    @ConsumeReason     NVARCHAR(300) = N'Consumed upon confirmed in-store pickup'
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @MovementType NOT IN ('SALE_DEDUCT', 'PRODUCTION_CONSUME')
    BEGIN
        THROW 50004, N'INVALID_CONSUME_MOVEMENT_TYPE', 1;
    END

    DECLARE @StartedLocalTx BIT = 0;
    IF @@TRANCOUNT = 0
    BEGIN
        SET TRANSACTION ISOLATION LEVEL SERIALIZABLE;
        BEGIN TRANSACTION;
        SET @StartedLocalTx = 1;
    END

    BEGIN TRY
        DECLARE @Variants TABLE (
            InventoryVariantId BIGINT NOT NULL PRIMARY KEY
        );
        INSERT INTO @Variants (InventoryVariantId)
        SELECT DISTINCT mr.InventoryVariantId
        FROM dbo.MaterialReservations mr
        WHERE mr.OrderId = @OrderId AND mr.Status = 'RESERVED';

        IF EXISTS (SELECT 1 FROM @Variants)
        BEGIN
            -- Global lock order step 1: lock InventoryVariants ascending BEFORE MaterialReservations
            DECLARE @LockedVar BIGINT;
            SELECT @LockedVar = iv.InventoryVariantId
            FROM dbo.InventoryVariants iv WITH (UPDLOCK, HOLDLOCK)
            INNER JOIN @Variants v ON v.InventoryVariantId = iv.InventoryVariantId
            ORDER BY iv.InventoryVariantId ASC;

            DECLARE @ToConsume TABLE (
                MaterialReservationId BIGINT,
                InventoryVariantId    BIGINT,
                ReservedQuantity      DECIMAL(12, 3)
            );

            INSERT INTO @ToConsume (MaterialReservationId, InventoryVariantId, ReservedQuantity)
            SELECT mr.MaterialReservationId, mr.InventoryVariantId, mr.ReservedQuantity
            FROM dbo.MaterialReservations mr WITH (UPDLOCK, HOLDLOCK)
            WHERE mr.OrderId = @OrderId
              AND mr.Status = 'RESERVED'
            ORDER BY mr.InventoryVariantId ASC, mr.MaterialReservationId ASC;

            IF EXISTS (SELECT 1 FROM @ToConsume)
            BEGIN
                ;WITH Agg AS (
                    SELECT InventoryVariantId, SUM(ReservedQuantity) AS TotalQty
                    FROM @ToConsume
                    GROUP BY InventoryVariantId
                )
                UPDATE iv
                SET iv.OnHandQuantity = iv.OnHandQuantity - a.TotalQty,
                    iv.ReservedQuantity = iv.ReservedQuantity - a.TotalQty
                FROM dbo.InventoryVariants iv
                INNER JOIN Agg a ON a.InventoryVariantId = iv.InventoryVariantId;

                UPDATE mr
                SET mr.Status = 'CONSUMED',
                    mr.UpdatedAtUtc = SYSUTCDATETIME()
                FROM dbo.MaterialReservations mr
                INNER JOIN @ToConsume c ON c.MaterialReservationId = mr.MaterialReservationId;

                INSERT INTO dbo.StockMovements
                    (InventoryVariantId, MovementType, QuantityDelta, ReferenceType, ReferenceId, PerformedByUserId, Notes)
                SELECT
                    c.InventoryVariantId,
                    @MovementType,
                    -c.ReservedQuantity,
                    'ORDER',
                    @OrderId,
                    @PerformedByUserId,
                    @ConsumeReason
                FROM @ToConsume c;
            END
        END

        IF @StartedLocalTx = 1 COMMIT TRANSACTION;
    END TRY
    BEGIN CATCH
        IF @StartedLocalTx = 1 AND @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH
END;
GO

-- 6. Hardened sp_ExpireStaleReservations with sp_getapplock & canonical lock ordering
CREATE OR ALTER PROCEDURE dbo.sp_ExpireStaleReservations
    @BatchSize      INT = 50,
    @SkipIfLocked   BIT = 0,
    @ProcessedCount INT = 0 OUTPUT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @ProcessedCount = 0;

    DECLARE @StartedLocalTx BIT = 0;
    IF @@TRANCOUNT = 0
    BEGIN
        SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
        BEGIN TRANSACTION;
        SET @StartedLocalTx = 1;
    END

    BEGIN TRY
        DECLARE @LockTimeoutMs INT = CASE WHEN @SkipIfLocked = 1 THEN 0 ELSE 5000 END;
        DECLARE @LockResult INT;

        EXEC @LockResult = sp_getapplock
            @Resource = N'Boutique_ExpireStaleReservations',
            @LockMode = N'Exclusive',
            @LockOwner = N'Transaction',
            @LockTimeout = @LockTimeoutMs;

        IF @LockResult < 0
        BEGIN
            IF @StartedLocalTx = 1 COMMIT TRANSACTION;
            RETURN;
        END

        DECLARE @NowUtc DATETIME2(3) = SYSUTCDATETIME();
        DECLARE @InFlightGraceUtc DATETIME2(3) = DATEADD(MINUTE, -5, @NowUtc);

        -- Identify expired unpaid orders without recent active gateway transactions
        DECLARE @CandidateOrders TABLE (
            OrderId        BIGINT NOT NULL PRIMARY KEY,
            CustomerUserId BIGINT NOT NULL,
            CouponId       INT    NULL
        );

        INSERT INTO @CandidateOrders (OrderId, CustomerUserId, CouponId)
        SELECT DISTINCT TOP (@BatchSize)
            o.OrderId,
            cp.UserId,
            o.CouponId
        FROM dbo.MaterialReservations mr
        INNER JOIN dbo.Orders o ON o.OrderId = mr.OrderId
        INNER JOIN dbo.CustomerProfiles cp ON cp.CustomerProfileId = o.CustomerProfileId
        WHERE mr.Status = 'RESERVED'
          AND mr.ExpiresAtUtc IS NOT NULL
          AND mr.ExpiresAtUtc < @NowUtc
          AND o.Status = 'AWAITING_ADVANCE'
          AND o.PaidAmount = 0
          AND NOT EXISTS (
              SELECT 1 FROM dbo.Payments p
              WHERE p.OrderId = o.OrderId
                AND (
                    p.Status IN ('CAPTURED', 'PARTIALLY_REFUNDED')
                    OR (p.Status = 'PENDING' AND p.UpdatedAtUtc >= @InFlightGraceUtc)
                    OR EXISTS (
                        SELECT 1 FROM dbo.PaymentTransactions pt
                        WHERE pt.PaymentId = p.PaymentId
                          AND pt.GatewayOrderId IS NOT NULL
                          AND pt.CreatedAtUtc >= @InFlightGraceUtc
                    )
                )
          )
        ORDER BY o.OrderId ASC;

        IF EXISTS (SELECT 1 FROM @CandidateOrders)
        BEGIN
            -- Canonical lock order:
            -- 1. Orders (ascending OrderId)
            -- 2. Coupons (ascending CouponId)
            -- 3. InventoryVariants (ascending InventoryVariantId)
            -- 4. MaterialReservations (ascending MaterialReservationId)
            DECLARE @LockedOrder BIGINT;
            SELECT @LockedOrder = o.OrderId
            FROM dbo.Orders o WITH (UPDLOCK, HOLDLOCK)
            INNER JOIN @CandidateOrders co ON co.OrderId = o.OrderId
            ORDER BY o.OrderId ASC;

            -- Filter strictly to orders still eligible after locking Orders
            DELETE co
            FROM @CandidateOrders co
            INNER JOIN dbo.Orders o ON o.OrderId = co.OrderId
            WHERE o.Status <> 'AWAITING_ADVANCE'
               OR o.PaidAmount > 0
               OR EXISTS (
                   SELECT 1 FROM dbo.Payments p WITH (UPDLOCK, HOLDLOCK)
                   WHERE p.OrderId = o.OrderId
                     AND (
                         p.Status IN ('CAPTURED', 'PARTIALLY_REFUNDED')
                         OR (p.Status = 'PENDING' AND p.UpdatedAtUtc >= @InFlightGraceUtc)
                         OR EXISTS (
                             SELECT 1 FROM dbo.PaymentTransactions pt
                             WHERE pt.PaymentId = p.PaymentId
                               AND pt.GatewayOrderId IS NOT NULL
                               AND pt.CreatedAtUtc >= @InFlightGraceUtc
                         )
                     )
               );

            IF EXISTS (SELECT 1 FROM @CandidateOrders)
            BEGIN
                DECLARE @VariantIds TABLE (InventoryVariantId BIGINT NOT NULL PRIMARY KEY);
                INSERT INTO @VariantIds (InventoryVariantId)
                SELECT DISTINCT mr.InventoryVariantId
                FROM dbo.MaterialReservations mr
                INNER JOIN @CandidateOrders co ON co.OrderId = mr.OrderId
                WHERE mr.Status = 'RESERVED';

                IF EXISTS (SELECT 1 FROM @VariantIds)
                BEGIN
                    DECLARE @LockedVar BIGINT;
                    SELECT @LockedVar = iv.InventoryVariantId
                    FROM dbo.InventoryVariants iv WITH (UPDLOCK, HOLDLOCK)
                    INNER JOIN @VariantIds v ON v.InventoryVariantId = iv.InventoryVariantId
                    ORDER BY iv.InventoryVariantId ASC;
                END

                DECLARE @ExpiredRes TABLE (
                    MaterialReservationId BIGINT NOT NULL PRIMARY KEY,
                    InventoryVariantId    BIGINT NOT NULL,
                    OrderId               BIGINT NOT NULL,
                    ReservedQuantity      DECIMAL(12, 3) NOT NULL,
                    CustomerUserId        BIGINT NOT NULL
                );

                INSERT INTO @ExpiredRes (MaterialReservationId, InventoryVariantId, OrderId, ReservedQuantity, CustomerUserId)
                SELECT
                    mr.MaterialReservationId,
                    mr.InventoryVariantId,
                    mr.OrderId,
                    mr.ReservedQuantity,
                    co.CustomerUserId
                FROM dbo.MaterialReservations mr WITH (UPDLOCK, HOLDLOCK)
                INNER JOIN @CandidateOrders co ON co.OrderId = mr.OrderId
                WHERE mr.Status = 'RESERVED'
                  AND mr.ExpiresAtUtc IS NOT NULL
                  AND mr.ExpiresAtUtc < @NowUtc
                ORDER BY mr.InventoryVariantId ASC, mr.MaterialReservationId ASC;

                IF EXISTS (SELECT 1 FROM @ExpiredRes)
                BEGIN
                    ;WITH Agg AS (
                        SELECT InventoryVariantId, SUM(ReservedQuantity) AS TotalQty
                        FROM @ExpiredRes
                        GROUP BY InventoryVariantId
                    )
                    UPDATE iv
                    SET iv.ReservedQuantity = iv.ReservedQuantity - a.TotalQty
                    FROM dbo.InventoryVariants iv
                    INNER JOIN Agg a ON a.InventoryVariantId = iv.InventoryVariantId
                    WHERE iv.ReservedQuantity >= a.TotalQty;

                    UPDATE mr
                    SET mr.Status = 'EXPIRED',
                        mr.UpdatedAtUtc = @NowUtc
                    FROM dbo.MaterialReservations mr
                    INNER JOIN @ExpiredRes e ON e.MaterialReservationId = mr.MaterialReservationId;

                    SELECT @ProcessedCount = COUNT(*) FROM @ExpiredRes;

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
                    FROM @ExpiredRes e;
                END

                -- Cancel eligible orders that have no active reservations remaining
                DECLARE @CancelledOrders TABLE (
                    OrderId        BIGINT NOT NULL PRIMARY KEY,
                    CustomerUserId BIGINT NOT NULL,
                    CouponId       INT    NULL
                );

                INSERT INTO @CancelledOrders (OrderId, CustomerUserId, CouponId)
                SELECT co.OrderId, co.CustomerUserId, co.CouponId
                FROM @CandidateOrders co
                WHERE NOT EXISTS (
                    SELECT 1 FROM dbo.MaterialReservations mr2
                    WHERE mr2.OrderId = co.OrderId AND mr2.Status = 'RESERVED'
                );

                UPDATE o
                SET o.Status = 'CANCELLED',
                    o.CancelledByRole = 'BOUTIQUE',
                    o.CancellationReason = N'Unpaid reservation expired',
                    o.UpdatedAtUtc = @NowUtc
                FROM dbo.Orders o
                INNER JOIN @CancelledOrders co ON co.OrderId = o.OrderId
                WHERE o.Status = 'AWAITING_ADVANCE' AND o.PaidAmount = 0;

                INSERT INTO dbo.OrderStatusHistory (OrderId, FromStatus, ToStatus, ChangedByUserId, Remarks)
                SELECT
                    co.OrderId,
                    'AWAITING_ADVANCE',
                    'CANCELLED',
                    co.CustomerUserId,
                    N'Order auto-cancelled upon reservation expiry'
                FROM @CancelledOrders co;

                ;WITH CouponRel AS (
                    SELECT CouponId, COUNT(*) AS Cnt
                    FROM @CancelledOrders
                    WHERE CouponId IS NOT NULL
                    GROUP BY CouponId
                )
                UPDATE c
                SET c.UsedCount = CASE WHEN c.UsedCount >= cr.Cnt THEN c.UsedCount - cr.Cnt ELSE 0 END
                FROM dbo.Coupons c
                INNER JOIN CouponRel cr ON cr.CouponId = c.CouponId;
            END
        END

        IF @StartedLocalTx = 1 COMMIT TRANSACTION;
    END TRY
    BEGIN CATCH
        IF @StartedLocalTx = 1 AND @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH
END;
GO

-- 7. Permissions for new operational tables under boutique_app
IF EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'boutique_app')
BEGIN
    IF IS_ROLEMEMBER(N'db_datareader', N'boutique_app') = 0
    BEGIN
        ALTER ROLE [db_datareader] ADD MEMBER [boutique_app];
    END
    GRANT EXECUTE ON SCHEMA::[dbo] TO [boutique_app];
    GRANT SELECT, INSERT, UPDATE ON dbo.PaymentReconciliations TO [boutique_app];
    GRANT SELECT, INSERT, UPDATE ON dbo.ScheduledJobRuns TO [boutique_app];
    DENY DELETE ON dbo.PaymentReconciliations TO [boutique_app];
    DENY DELETE ON dbo.ScheduledJobRuns TO [boutique_app];
    GRANT EXECUTE ON dbo.sp_ConsumeInventoryForOrder TO [boutique_app];
END
GO
