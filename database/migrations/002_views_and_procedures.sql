-- ============================================================================
-- 002_views_and_procedures.sql
-- Reporting Views (for Admin KPIs & SSMS inspection) + Concurrency-safe SPs.
-- Compatible with SQL Server 2022 Developer Edition & Azure SQL Database.
-- ============================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

-- ============================================================================
-- VIEWS
-- ============================================================================

CREATE OR ALTER VIEW dbo.vw_AdminDashboardSummary
AS
SELECT
    (SELECT COUNT(*) FROM dbo.Orders
     WHERE CAST(SWITCHOFFSET(TODATETIMEOFFSET(CreatedAtUtc, '+00:00'), '+05:30') AS DATE) =
           CAST(SWITCHOFFSET(TODATETIMEOFFSET(SYSUTCDATETIME(), '+00:00'), '+05:30') AS DATE)
       AND Status NOT IN ('CANCELLED', 'REFUNDED')) AS TodaysOrdersCount,

    (SELECT COUNT(*) FROM dbo.Orders
     WHERE YEAR(SWITCHOFFSET(TODATETIMEOFFSET(CreatedAtUtc, '+00:00'), '+05:30')) =
           YEAR(SWITCHOFFSET(TODATETIMEOFFSET(SYSUTCDATETIME(), '+00:00'), '+05:30'))
       AND MONTH(SWITCHOFFSET(TODATETIMEOFFSET(CreatedAtUtc, '+00:00'), '+05:30')) =
           MONTH(SWITCHOFFSET(TODATETIMEOFFSET(SYSUTCDATETIME(), '+00:00'), '+05:30'))
       AND Status NOT IN ('CANCELLED', 'REFUNDED')) AS MonthlyOrdersCount,

    (SELECT COALESCE(SUM(PaidAmount), CAST(0.00 AS DECIMAL(12,2))) FROM dbo.Payments
     WHERE Status IN ('CAPTURED', 'PARTIALLY_REFUNDED')) AS TotalCapturedRevenue,

    (SELECT COUNT(*) FROM dbo.Quotations WHERE Status = 'SENT') AS PendingQuotationsCount,

    (SELECT COUNT(*) FROM dbo.Orders WHERE Status = 'AWAITING_ADVANCE') AS PendingAdvancesCount,

    (SELECT COUNT(*) FROM dbo.Orders
     WHERE Status IN ('DESIGN_REVIEW', 'DESIGN_APPROVED', 'MATERIAL_PREPARATION', 'STITCHING_IN_PROGRESS', 'QUALITY_CHECK')) AS OrdersInProductionCount,

    (SELECT COUNT(*) FROM dbo.Orders WHERE Status = 'READY_FOR_PICKUP') AS ReadyForPickupCount,

    (SELECT COUNT(*) FROM dbo.Appointments
     WHERE AppointmentDate >= CAST(SWITCHOFFSET(TODATETIMEOFFSET(SYSUTCDATETIME(), '+00:00'), '+05:30') AS DATE)
       AND Status IN ('PENDING', 'CONFIRMED', 'RESCHEDULED')) AS UpcomingAppointmentsCount,

    (SELECT COUNT(*) FROM dbo.InventoryVariants iv
     INNER JOIN dbo.InventoryItems ii ON ii.InventoryItemId = iv.InventoryItemId
     WHERE ii.IsActive = 1 AND ii.ItemType = 'READY_MADE' AND iv.AvailableQuantity <= ii.ReorderThreshold) AS LowStockProductsCount,

    (SELECT COUNT(*) FROM dbo.InventoryVariants iv
     INNER JOIN dbo.InventoryItems ii ON ii.InventoryItemId = iv.InventoryItemId
     WHERE ii.IsActive = 1 AND ii.ItemType IN ('FABRIC', 'MATERIAL') AND iv.AvailableQuantity <= ii.ReorderThreshold) AS LowStockMaterialsCount;
GO

CREATE OR ALTER VIEW dbo.vw_LowStockInventory
AS
SELECT
    iv.InventoryVariantId,
    ii.InventoryItemId,
    ii.ItemType,
    ii.Sku,
    iv.VariantCode,
    ii.NameEn,
    ii.NameHi,
    iv.ColorNameEn,
    iv.SizeLabel,
    ii.Unit,
    iv.OnHandQuantity,
    iv.ReservedQuantity,
    iv.AvailableQuantity,
    ii.ReorderThreshold,
    s.CompanyName AS SupplierName,
    s.Phone AS SupplierPhone
FROM dbo.InventoryVariants iv
INNER JOIN dbo.InventoryItems ii ON ii.InventoryItemId = iv.InventoryItemId
LEFT JOIN dbo.Suppliers s ON s.SupplierId = ii.SupplierId
WHERE ii.IsActive = 1
  AND iv.AvailableQuantity <= ii.ReorderThreshold;
GO

CREATE OR ALTER VIEW dbo.vw_OrderFinancialSummary
AS
SELECT
    o.OrderId,
    o.OrderNumber,
    o.OrderChannel,
    o.Status,
    o.FulfillmentMethod,
    cp.CustomerProfileId,
    cp.FullName AS CustomerName,
    u.MobileE164,
    u.Email,
    o.TotalAmount,
    o.AdvancePolicyPercent,
    o.RequiredAdvanceAmount,
    o.PaidAmount,
    o.RemainingBalance,
    pr.PickupReference,
    pr.PickedUpAtUtc,
    o.CreatedAtUtc
FROM dbo.Orders o
INNER JOIN dbo.CustomerProfiles cp ON cp.CustomerProfileId = o.CustomerProfileId
INNER JOIN dbo.Users u ON u.UserId = cp.UserId
LEFT JOIN dbo.PickupRecords pr ON pr.OrderId = o.OrderId;
GO

-- ============================================================================
-- STORED PROCEDURES (CONCURRENCY-SAFE ATOMIC OPERATIONS)
-- ============================================================================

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
        DECLARE @ToRelease TABLE (
            MaterialReservationId BIGINT,
            InventoryVariantId    BIGINT,
            ReservedQuantity      DECIMAL(12, 3)
        );

        INSERT INTO @ToRelease (MaterialReservationId, InventoryVariantId, ReservedQuantity)
        SELECT mr.MaterialReservationId, mr.InventoryVariantId, mr.ReservedQuantity
        FROM dbo.MaterialReservations mr WITH (UPDLOCK, HOLDLOCK)
        WHERE mr.OrderId = @OrderId
          AND mr.Status = 'RESERVED';

        IF EXISTS (SELECT 1 FROM @ToRelease)
        BEGIN
            ;WITH Agg AS (
                SELECT InventoryVariantId, SUM(ReservedQuantity) AS TotalQty
                FROM @ToRelease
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

        IF @StartedLocalTx = 1 COMMIT TRANSACTION;
    END TRY
    BEGIN CATCH
        IF @StartedLocalTx = 1 AND @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH
END;
GO

CREATE OR ALTER PROCEDURE dbo.sp_BookAppointmentSlot
    @AppointmentCode   VARCHAR(30),
    @CustomerProfileId BIGINT,
    @AvailabilitySlotId BIGINT,
    @ServiceId         INT = NULL,
    @ConsultationMode  VARCHAR(15),
    @CustomerNotes     NVARCHAR(1000) = NULL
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
                @IsBlocked BIT;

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
           OR EXISTS (SELECT 1 FROM dbo.Holidays h WHERE h.HolidayDate = @SlotDate AND h.IsFullDayClosed = 1)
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

CREATE OR ALTER PROCEDURE dbo.sp_CancelAppointmentSlot
    @AppointmentId BIGINT,
    @StaffNotes    NVARCHAR(1000) = NULL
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
        DECLARE @SlotId BIGINT, @CurrentStatus VARCHAR(25);

        SELECT @SlotId = AvailabilitySlotId, @CurrentStatus = Status
        FROM dbo.Appointments WITH (UPDLOCK, HOLDLOCK)
        WHERE AppointmentId = @AppointmentId;

        IF @SlotId IS NULL
        BEGIN
            THROW 50005, N'APPOINTMENT_NOT_FOUND', 1;
        END

        IF @CurrentStatus IN ('PENDING', 'CONFIRMED', 'RESCHEDULED')
        BEGIN
            UPDATE dbo.Appointments
            SET Status = 'CANCELLED',
                StaffNotes = COALESCE(@StaffNotes, StaffNotes),
                UpdatedAtUtc = SYSUTCDATETIME()
            WHERE AppointmentId = @AppointmentId;

            UPDATE dbo.AvailabilitySlots
            SET BookedCount = CASE WHEN BookedCount > 0 THEN BookedCount - 1 ELSE 0 END
            WHERE AvailabilitySlotId = @SlotId;
        END

        IF @StartedLocalTx = 1 COMMIT TRANSACTION;
    END TRY
    BEGIN CATCH
        IF @StartedLocalTx = 1 AND @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH
END;
GO
