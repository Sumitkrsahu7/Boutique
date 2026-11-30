-- ============================================================================
-- 003_shared_rate_limits_and_indexes.sql
-- 1. Shared SQL Server Rate Limit Store (supports multi-instance horizontal scaling
--    without introducing external Redis infrastructure).
-- 2. Missing nonclustered foreign-key indexes on high-cardinality child tables.
-- ============================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

IF OBJECT_ID(N'dbo.RateLimitBuckets', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.RateLimitBuckets (
        BucketKey      VARCHAR(180) NOT NULL PRIMARY KEY,
        WindowStartUtc DATETIME2(3) NOT NULL,
        ExpiresAtUtc   DATETIME2(3) NOT NULL,
        RequestCount   INT          NOT NULL,
        CONSTRAINT CK_RateLimitBuckets_Count CHECK (RequestCount >= 0)
    );
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_RateLimitBuckets_ExpiresAtUtc'
      AND object_id = OBJECT_ID(N'dbo.RateLimitBuckets')
)
BEGIN
    CREATE NONCLUSTERED INDEX IX_RateLimitBuckets_ExpiresAtUtc
        ON dbo.RateLimitBuckets (ExpiresAtUtc);
END
GO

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

    SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
    BEGIN TRANSACTION;

    -- Opportunistic bounded purge of expired buckets so table stays small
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

    COMMIT TRANSACTION;

    SELECT @Allowed AS Allowed, @Remaining AS Remaining, @RetryAfter AS RetryAfterSeconds;
END
GO

-- Ensure least-privilege runtime login can execute shared rate limit procedure
IF EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'boutique_app')
BEGIN
    GRANT EXECUTE ON OBJECT::dbo.usp_ConsumeRateLimit TO [boutique_app];
END
GO

-- High-value nonclustered foreign-key indexes to prevent child table scans at scale
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_OrderItems_OrderId' AND object_id = OBJECT_ID(N'dbo.OrderItems'))
    CREATE NONCLUSTERED INDEX IX_OrderItems_OrderId ON dbo.OrderItems (OrderId) INCLUDE (ProductVariantId, Quantity, LineTotal);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Payments_OrderId' AND object_id = OBJECT_ID(N'dbo.Payments'))
    CREATE NONCLUSTERED INDEX IX_Payments_OrderId ON dbo.Payments (OrderId, Status) INCLUDE (PaymentPurpose, ExpectedAmount, PaidAmount);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_PaymentTransactions_PaymentId' AND object_id = OBJECT_ID(N'dbo.PaymentTransactions'))
    CREATE NONCLUSTERED INDEX IX_PaymentTransactions_PaymentId ON dbo.PaymentTransactions (PaymentId, Status) INCLUDE (GatewayOrderId, GatewayPaymentId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_OrderStatusHistory_OrderId' AND object_id = OBJECT_ID(N'dbo.OrderStatusHistory'))
    CREATE NONCLUSTERED INDEX IX_OrderStatusHistory_OrderId ON dbo.OrderStatusHistory (OrderId, CreatedAtUtc DESC);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_DesignAttachments_DesignRequestId' AND object_id = OBJECT_ID(N'dbo.DesignAttachments'))
    CREATE NONCLUSTERED INDEX IX_DesignAttachments_DesignRequestId ON dbo.DesignAttachments (DesignRequestId, AttachmentKind);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_DesignComments_DesignRequestId' AND object_id = OBJECT_ID(N'dbo.DesignComments'))
    CREATE NONCLUSTERED INDEX IX_DesignComments_DesignRequestId ON dbo.DesignComments (DesignRequestId, CreatedAtUtc ASC);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ProductImages_ProductId' AND object_id = OBJECT_ID(N'dbo.ProductImages'))
    CREATE NONCLUSTERED INDEX IX_ProductImages_ProductId ON dbo.ProductImages (ProductId, IsPrimary DESC, DisplayOrder ASC);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_InventoryVariants_InventoryItemId' AND object_id = OBJECT_ID(N'dbo.InventoryVariants'))
    CREATE NONCLUSTERED INDEX IX_InventoryVariants_InventoryItemId ON dbo.InventoryVariants (InventoryItemId, ProductVariantId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_StockMovements_InventoryVariantId' AND object_id = OBJECT_ID(N'dbo.StockMovements'))
    CREATE NONCLUSTERED INDEX IX_StockMovements_InventoryVariantId ON dbo.StockMovements (InventoryVariantId, CreatedAtUtc DESC);
GO
