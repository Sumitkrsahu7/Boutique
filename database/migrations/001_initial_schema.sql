-- ============================================================================
-- 001_initial_schema.sql
-- Complete normalized Microsoft SQL Server schema (62 tables)
-- Compatible with SQL Server 2022 Developer Edition & Azure SQL Database.
-- ============================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

-- 1. Migration Tracking
IF OBJECT_ID(N'dbo.SchemaMigrations', N'U') IS NULL
CREATE TABLE dbo.SchemaMigrations (
    MigrationId   VARCHAR(100) NOT NULL PRIMARY KEY,
    Checksum      CHAR(64)     NOT NULL,
    AppliedAtUtc  DATETIME2(3) NOT NULL CONSTRAINT DF_SchemaMigrations_Applied DEFAULT SYSUTCDATETIME()
);
GO

-- ============================================================================
-- DOMAIN A: AUTHENTICATION, USERS, STAFF & RBAC
-- ============================================================================

CREATE TABLE dbo.Users (
    UserId                BIGINT           IDENTITY(1,1) NOT NULL PRIMARY KEY,
    PublicId              UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_Users_PublicId DEFAULT NEWSEQUENTIALID() UNIQUE,
    UserType              VARCHAR(20)      NOT NULL CONSTRAINT CK_Users_Type CHECK (UserType IN ('CUSTOMER', 'STAFF')),
    Email                 NVARCHAR(254)    NULL,
    EmailVerified         BIT              NOT NULL CONSTRAINT DF_Users_EmailVerified DEFAULT 0,
    MobileE164            VARCHAR(20)      NULL,
    MobileVerified        BIT              NOT NULL CONSTRAINT DF_Users_MobileVerified DEFAULT 0,
    PasswordHash          NVARCHAR(512)    NULL,
    PreferredLocale       VARCHAR(5)       NOT NULL CONSTRAINT DF_Users_Locale DEFAULT 'en' CONSTRAINT CK_Users_Locale CHECK (PreferredLocale IN ('en', 'hi')),
    Status                VARCHAR(20)      NOT NULL CONSTRAINT DF_Users_Status DEFAULT 'ACTIVE' CONSTRAINT CK_Users_Status CHECK (Status IN ('ACTIVE', 'LOCKED', 'DEACTIVATED', 'DELETED')),
    FailedLoginAttempts   INT              NOT NULL CONSTRAINT DF_Users_FailedAttempts DEFAULT 0,
    LockedUntilUtc        DATETIME2(3)     NULL,
    LastLoginAtUtc        DATETIME2(3)     NULL,
    ConsentAcceptedAtUtc  DATETIME2(3)     NULL,
    CreatedAtUtc          DATETIME2(3)     NOT NULL CONSTRAINT DF_Users_Created DEFAULT SYSUTCDATETIME(),
    UpdatedAtUtc          DATETIME2(3)     NOT NULL CONSTRAINT DF_Users_Updated DEFAULT SYSUTCDATETIME()
);
GO
CREATE UNIQUE NONCLUSTERED INDEX UX_Users_Email ON dbo.Users(Email) WHERE Email IS NOT NULL;
CREATE UNIQUE NONCLUSTERED INDEX UX_Users_Mobile ON dbo.Users(MobileE164) WHERE MobileE164 IS NOT NULL;
GO

CREATE TABLE dbo.CustomerProfiles (
    CustomerProfileId      BIGINT        IDENTITY(1,1) NOT NULL PRIMARY KEY,
    UserId                 BIGINT        NOT NULL UNIQUE FOREIGN KEY REFERENCES dbo.Users(UserId),
    FullName               NVARCHAR(150) NOT NULL,
    PreferredCommunication VARCHAR(20)   NOT NULL CONSTRAINT DF_Cust_Comm DEFAULT 'WHATSAPP' CONSTRAINT CK_Cust_Comm CHECK (PreferredCommunication IN ('WHATSAPP', 'SMS', 'EMAIL')),
    Notes                  NVARCHAR(1000) NULL,
    CreatedAtUtc           DATETIME2(3)  NOT NULL CONSTRAINT DF_Cust_Created DEFAULT SYSUTCDATETIME(),
    UpdatedAtUtc           DATETIME2(3)  NOT NULL CONSTRAINT DF_Cust_Updated DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE dbo.StaffProfiles (
    StaffProfileId     BIGINT        IDENTITY(1,1) NOT NULL PRIMARY KEY,
    UserId             BIGINT        NOT NULL UNIQUE FOREIGN KEY REFERENCES dbo.Users(UserId),
    EmployeeCode       VARCHAR(30)   NOT NULL UNIQUE,
    FullName           NVARCHAR(150) NOT NULL,
    TitleEn            NVARCHAR(100) NOT NULL,
    TitleHi            NVARCHAR(100) NULL,
    Department         VARCHAR(40)   NOT NULL CONSTRAINT CK_Staff_Dept CHECK (Department IN ('MANAGEMENT', 'DESIGN', 'TAILORING', 'ACCOUNTS', 'OPERATIONS')),
    MfaEnabled         BIT           NOT NULL CONSTRAINT DF_Staff_Mfa DEFAULT 0,
    MfaSecretEncrypted NVARCHAR(512) NULL,
    IsActive           BIT           NOT NULL CONSTRAINT DF_Staff_Active DEFAULT 1,
    CreatedAtUtc       DATETIME2(3)  NOT NULL CONSTRAINT DF_Staff_Created DEFAULT SYSUTCDATETIME(),
    UpdatedAtUtc       DATETIME2(3)  NOT NULL CONSTRAINT DF_Staff_Updated DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE dbo.Roles (
    RoleId       INT           IDENTITY(1,1) NOT NULL PRIMARY KEY,
    Code         VARCHAR(40)   NOT NULL UNIQUE,
    NameEn       NVARCHAR(80)  NOT NULL,
    NameHi       NVARCHAR(80)  NULL,
    IsSystemRole BIT           NOT NULL CONSTRAINT DF_Roles_Sys DEFAULT 1,
    Description  NVARCHAR(300) NULL
);
GO

CREATE TABLE dbo.Permissions (
    PermissionId INT           IDENTITY(1,1) NOT NULL PRIMARY KEY,
    Code         VARCHAR(80)   NOT NULL UNIQUE,
    Module       VARCHAR(40)   NOT NULL,
    Description  NVARCHAR(250) NOT NULL
);
GO

CREATE TABLE dbo.RolePermissions (
    RoleId       INT NOT NULL FOREIGN KEY REFERENCES dbo.Roles(RoleId),
    PermissionId INT NOT NULL FOREIGN KEY REFERENCES dbo.Permissions(PermissionId),
    CONSTRAINT PK_RolePermissions PRIMARY KEY (RoleId, PermissionId)
);
GO

CREATE TABLE dbo.UserRoles (
    UserId           BIGINT       NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    RoleId           INT          NOT NULL FOREIGN KEY REFERENCES dbo.Roles(RoleId),
    AssignedByUserId BIGINT       NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    AssignedAtUtc    DATETIME2(3) NOT NULL CONSTRAINT DF_UserRoles_Assigned DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_UserRoles PRIMARY KEY (UserId, RoleId)
);
GO

CREATE TABLE dbo.Sessions (
    SessionId    UNIQUEIDENTIFIER NOT NULL PRIMARY KEY CONSTRAINT DF_Sessions_Id DEFAULT NEWID(),
    UserId       BIGINT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    TokenHash    CHAR(64)         NOT NULL UNIQUE,
    SessionScope VARCHAR(15)      NOT NULL CONSTRAINT CK_Sessions_Scope CHECK (SessionScope IN ('CUSTOMER', 'ADMIN')),
    MfaVerified  BIT              NOT NULL CONSTRAINT DF_Sessions_Mfa DEFAULT 0,
    IpAddress    VARCHAR(45)      NULL,
    UserAgent    NVARCHAR(500)    NULL,
    ExpiresAtUtc DATETIME2(3)     NOT NULL,
    RevokedAtUtc DATETIME2(3)     NULL,
    CreatedAtUtc DATETIME2(3)     NOT NULL CONSTRAINT DF_Sessions_Created DEFAULT SYSUTCDATETIME()
);
GO
CREATE NONCLUSTERED INDEX IX_Sessions_UserActive ON dbo.Sessions(UserId, ExpiresAtUtc) WHERE RevokedAtUtc IS NULL;
GO

CREATE TABLE dbo.AuthChallenges (
    ChallengeId            BIGINT        IDENTITY(1,1) NOT NULL PRIMARY KEY,
    UserId                 BIGINT        NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Purpose                VARCHAR(30)   NOT NULL CONSTRAINT CK_AuthChallenges_Purpose CHECK (Purpose IN ('LOGIN_OTP', 'REGISTER_OTP', 'EMAIL_VERIFY', 'ACCOUNT_RECOVERY')),
    Identifier             NVARCHAR(254) NOT NULL,
    CodeHash               CHAR(64)      NOT NULL,
    Attempts               INT           NOT NULL CONSTRAINT DF_AuthChallenges_Attempts DEFAULT 0,
    MaxAttempts            INT           NOT NULL CONSTRAINT DF_AuthChallenges_MaxAttempts DEFAULT 5,
    ResendCooldownUntilUtc DATETIME2(3)  NOT NULL,
    ExpiresAtUtc           DATETIME2(3)  NOT NULL,
    ConsumedAtUtc          DATETIME2(3)  NULL,
    RequestIp              VARCHAR(45)   NULL,
    CreatedAtUtc           DATETIME2(3)  NOT NULL CONSTRAINT DF_AuthChallenges_Created DEFAULT SYSUTCDATETIME(),
    CONSTRAINT CK_AuthChallenges_Attempts CHECK (Attempts <= MaxAttempts)
);
GO
CREATE NONCLUSTERED INDEX IX_AuthChallenges_Lookup ON dbo.AuthChallenges(Identifier, Purpose, CreatedAtUtc DESC);
GO

-- ============================================================================
-- DOMAIN B: CUSTOMER MEASUREMENTS
-- ============================================================================

CREATE TABLE dbo.MeasurementProfiles (
    MeasurementProfileId BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    CustomerProfileId    BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.CustomerProfiles(CustomerProfileId),
    GarmentType          VARCHAR(30)    NOT NULL CONSTRAINT CK_Meas_Garment CHECK (GarmentType IN ('BLOUSE', 'LEHENGA', 'SALWAR_SUIT', 'KURTI', 'GOWN', 'OTHER')),
    ProfileLabel         NVARCHAR(100)  NOT NULL,
    Unit                 VARCHAR(10)    NOT NULL CONSTRAINT DF_Meas_Unit DEFAULT 'INCH' CONSTRAINT CK_Meas_Unit CHECK (Unit IN ('INCH', 'CM')),
    CurrentVersion       INT            NOT NULL CONSTRAINT DF_Meas_Version DEFAULT 1,
    Notes                NVARCHAR(1000) NULL,
    MeasuredAtUtc        DATETIME2(3)   NOT NULL CONSTRAINT DF_Meas_Measured DEFAULT SYSUTCDATETIME(),
    IsArchived           BIT            NOT NULL CONSTRAINT DF_Meas_Archived DEFAULT 0,
    CreatedAtUtc         DATETIME2(3)   NOT NULL CONSTRAINT DF_Meas_Created DEFAULT SYSUTCDATETIME(),
    UpdatedAtUtc         DATETIME2(3)   NOT NULL CONSTRAINT DF_Meas_Updated DEFAULT SYSUTCDATETIME()
);
GO
CREATE NONCLUSTERED INDEX IX_MeasurementProfiles_Customer ON dbo.MeasurementProfiles(CustomerProfileId, IsArchived);
GO

CREATE TABLE dbo.MeasurementEntries (
    MeasurementEntryId   BIGINT        IDENTITY(1,1) NOT NULL PRIMARY KEY,
    MeasurementProfileId BIGINT        NOT NULL FOREIGN KEY REFERENCES dbo.MeasurementProfiles(MeasurementProfileId),
    FieldKey             VARCHAR(50)   NOT NULL,
    FieldLabelEn         NVARCHAR(80)  NOT NULL,
    FieldLabelHi         NVARCHAR(80)  NULL,
    NumericValue         DECIMAL(6, 2) NOT NULL CONSTRAINT CK_MeasEntry_Val CHECK (NumericValue > 0 AND NumericValue < 500),
    Notes                NVARCHAR(300) NULL,
    CONSTRAINT UQ_MeasurementEntries_Field UNIQUE (MeasurementProfileId, FieldKey)
);
GO

CREATE TABLE dbo.MeasurementHistory (
    MeasurementHistoryId BIGINT        IDENTITY(1,1) NOT NULL PRIMARY KEY,
    MeasurementProfileId BIGINT        NOT NULL FOREIGN KEY REFERENCES dbo.MeasurementProfiles(MeasurementProfileId),
    VersionNumber        INT           NOT NULL,
    SnapshotJson         NVARCHAR(MAX) NOT NULL CONSTRAINT CK_MeasHist_Json CHECK (ISJSON(SnapshotJson) = 1),
    ChangeReason         NVARCHAR(300) NULL,
    ChangedByUserId      BIGINT        NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAtUtc         DATETIME2(3)  NOT NULL CONSTRAINT DF_MeasHist_Created DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_MeasurementHistory_Version UNIQUE (MeasurementProfileId, VersionNumber)
);
GO

CREATE TABLE dbo.MeasurementConfirmations (
    MeasurementConfirmationId BIGINT        IDENTITY(1,1) NOT NULL PRIMARY KEY,
    MeasurementProfileId      BIGINT        NOT NULL FOREIGN KEY REFERENCES dbo.MeasurementProfiles(MeasurementProfileId),
    VersionNumber             INT           NOT NULL,
    DesignerVerifiedByStaffId BIGINT        NULL FOREIGN KEY REFERENCES dbo.StaffProfiles(StaffProfileId),
    DesignerVerifiedAtUtc     DATETIME2(3)  NULL,
    CustomerConfirmedByUserId BIGINT        NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CustomerConfirmedAtUtc    DATETIME2(3)  NULL,
    Remarks                   NVARCHAR(500) NULL
);
GO

-- ============================================================================
-- DOMAIN C: PRODUCTS, CATEGORIES, SERVICES & SUPPLIERS
-- ============================================================================

CREATE TABLE dbo.Categories (
    CategoryId       INT            IDENTITY(1,1) NOT NULL PRIMARY KEY,
    ParentCategoryId INT            NULL FOREIGN KEY REFERENCES dbo.Categories(CategoryId),
    Slug             VARCHAR(120)   NOT NULL UNIQUE,
    CategoryType     VARCHAR(20)    NOT NULL CONSTRAINT CK_Cat_Type CHECK (CategoryType IN ('GARMENT', 'FABRIC', 'SERVICE')),
    NameEn           NVARCHAR(120)  NOT NULL,
    NameHi           NVARCHAR(120)  NOT NULL,
    DescriptionEn    NVARCHAR(1000) NULL,
    DescriptionHi    NVARCHAR(1000) NULL,
    SeoTitleEn       NVARCHAR(160)  NULL,
    SeoTitleHi       NVARCHAR(160)  NULL,
    SeoDescriptionEn NVARCHAR(320)  NULL,
    SeoDescriptionHi NVARCHAR(320)  NULL,
    HeroImageUrl     NVARCHAR(500)  NULL,
    DisplayOrder     INT            NOT NULL CONSTRAINT DF_Cat_Order DEFAULT 0,
    IsActive         BIT            NOT NULL CONSTRAINT DF_Cat_Active DEFAULT 1
);
GO

CREATE TABLE dbo.Suppliers (
    SupplierId    INT            IDENTITY(1,1) NOT NULL PRIMARY KEY,
    SupplierCode  VARCHAR(40)    NOT NULL UNIQUE,
    CompanyName   NVARCHAR(180)  NOT NULL,
    ContactPerson NVARCHAR(120)  NULL,
    Phone         VARCHAR(25)    NULL,
    Email         NVARCHAR(254)  NULL,
    Address       NVARCHAR(500)  NULL,
    GstNumber     VARCHAR(20)    NULL,
    Notes         NVARCHAR(1000) NULL,
    IsActive      BIT            NOT NULL CONSTRAINT DF_Supp_Active DEFAULT 1
);
GO

CREATE TABLE dbo.Products (
    ProductId             BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    CategoryId            INT            NOT NULL FOREIGN KEY REFERENCES dbo.Categories(CategoryId),
    ProductType           VARCHAR(20)    NOT NULL CONSTRAINT CK_Prod_Type CHECK (ProductType IN ('READY_MADE', 'DESIGNER_OUTFIT', 'FABRIC_MATERIAL')),
    Slug                  VARCHAR(160)   NOT NULL UNIQUE,
    SkuPrefix             VARCHAR(40)    NOT NULL UNIQUE,
    NameEn                NVARCHAR(200)  NOT NULL,
    NameHi                NVARCHAR(200)  NOT NULL,
    ShortDescriptionEn    NVARCHAR(400)  NULL,
    ShortDescriptionHi    NVARCHAR(400)  NULL,
    DescriptionEn         NVARCHAR(MAX)  NOT NULL,
    DescriptionHi         NVARCHAR(MAX)  NOT NULL,
    FabricEn              NVARCHAR(150)  NULL,
    FabricHi              NVARCHAR(150)  NULL,
    CareInstructionsEn    NVARCHAR(1000) NULL,
    CareInstructionsHi    NVARCHAR(1000) NULL,
    CustomizationInfoEn   NVARCHAR(1000) NULL,
    CustomizationInfoHi   NVARCHAR(1000) NULL,
    IsCustomizable        BIT            NOT NULL CONSTRAINT DF_Prod_Custom DEFAULT 0,
    StartingPrice         DECIMAL(12, 2) NOT NULL CONSTRAINT CK_Prod_Price CHECK (StartingPrice >= 0),
    TaxRatePercent        DECIMAL(5, 2)  NOT NULL CONSTRAINT DF_Prod_Tax DEFAULT 5.00 CONSTRAINT CK_Prod_Tax CHECK (TaxRatePercent >= 0 AND TaxRatePercent <= 28),
    HsnCode               VARCHAR(16)    NULL,
    SeoTitleEn            NVARCHAR(160)  NULL,
    SeoTitleHi            NVARCHAR(160)  NULL,
    SeoDescriptionEn      NVARCHAR(320)  NULL,
    SeoDescriptionHi      NVARCHAR(320)  NULL,
    IsFeatured            BIT            NOT NULL CONSTRAINT DF_Prod_Featured DEFAULT 0,
    Status                VARCHAR(20)    NOT NULL CONSTRAINT DF_Prod_Status DEFAULT 'DRAFT' CONSTRAINT CK_Prod_Status CHECK (Status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED')),
    CreatedAtUtc          DATETIME2(3)   NOT NULL CONSTRAINT DF_Prod_Created DEFAULT SYSUTCDATETIME(),
    UpdatedAtUtc          DATETIME2(3)   NOT NULL CONSTRAINT DF_Prod_Updated DEFAULT SYSUTCDATETIME()
);
GO
CREATE NONCLUSTERED INDEX IX_Products_Catalog ON dbo.Products(CategoryId, Status, IsFeatured, StartingPrice)
    INCLUDE (Slug, NameEn, NameHi, ProductType, FabricEn);
GO

CREATE TABLE dbo.ProductVariants (
    ProductVariantId BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    ProductId        BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.Products(ProductId),
    Sku              VARCHAR(60)    NOT NULL UNIQUE,
    SizeCode         VARCHAR(30)    NULL,
    ColorNameEn      NVARCHAR(60)   NOT NULL,
    ColorNameHi      NVARCHAR(60)   NULL,
    ColorHex         CHAR(7)        NULL,
    Unit             VARCHAR(20)    NOT NULL CONSTRAINT DF_PV_Unit DEFAULT 'PIECE' CONSTRAINT CK_PV_Unit CHECK (Unit IN ('PIECE', 'METER', 'ROLL', 'SET')),
    MinOrderQuantity DECIMAL(12, 3) NOT NULL CONSTRAINT DF_PV_MinQty DEFAULT 1.000 CONSTRAINT CK_PV_MinQty CHECK (MinOrderQuantity > 0),
    StepQuantity     DECIMAL(12, 3) NOT NULL CONSTRAINT DF_PV_StepQty DEFAULT 1.000 CONSTRAINT CK_PV_StepQty CHECK (StepQuantity > 0),
    SellingPrice     DECIMAL(12, 2) NOT NULL CONSTRAINT CK_PV_Price CHECK (SellingPrice >= 0),
    DiscountPrice    DECIMAL(12, 2) NULL CONSTRAINT CK_PV_Discount CHECK (DiscountPrice IS NULL OR DiscountPrice >= 0),
    IsActive         BIT            NOT NULL CONSTRAINT DF_PV_Active DEFAULT 1,
    CONSTRAINT CK_PV_DiscountLtePrice CHECK (DiscountPrice IS NULL OR DiscountPrice <= SellingPrice)
);
GO
CREATE NONCLUSTERED INDEX IX_ProductVariants_Product ON dbo.ProductVariants(ProductId, IsActive);
GO

CREATE TABLE dbo.ProductImages (
    ProductImageId   BIGINT        IDENTITY(1,1) NOT NULL PRIMARY KEY,
    ProductId        BIGINT        NOT NULL FOREIGN KEY REFERENCES dbo.Products(ProductId),
    ProductVariantId BIGINT        NULL FOREIGN KEY REFERENCES dbo.ProductVariants(ProductVariantId),
    ThumbnailUrl     NVARCHAR(500) NOT NULL,
    CardUrl          NVARCHAR(500) NOT NULL,
    DetailUrl        NVARCHAR(500) NOT NULL,
    Width            INT           NOT NULL CONSTRAINT CK_PI_Width CHECK (Width > 0),
    Height           INT           NOT NULL CONSTRAINT CK_PI_Height CHECK (Height > 0),
    AltTextEn        NVARCHAR(250) NOT NULL,
    AltTextHi        NVARCHAR(250) NULL,
    IsPrimary        BIT           NOT NULL CONSTRAINT DF_PI_Primary DEFAULT 0,
    DisplayOrder     INT           NOT NULL CONSTRAINT DF_PI_Order DEFAULT 0
);
GO

CREATE TABLE dbo.Services (
    ServiceId        INT            IDENTITY(1,1) NOT NULL PRIMARY KEY,
    CategoryId       INT            NOT NULL FOREIGN KEY REFERENCES dbo.Categories(CategoryId),
    Slug             VARCHAR(120)   NOT NULL UNIQUE,
    ServiceGroup     VARCHAR(30)    NOT NULL CONSTRAINT CK_Svc_Group CHECK (ServiceGroup IN ('TAILORING', 'CUSTOM_OUTFIT', 'ALTERATION', 'REPAIR')),
    PricingMode      VARCHAR(25)    NOT NULL CONSTRAINT CK_Svc_PricingMode CHECK (PricingMode IN ('FIXED', 'STARTING_FROM', 'CUSTOM_QUOTATION')),
    NameEn           NVARCHAR(150)  NOT NULL,
    NameHi           NVARCHAR(150)  NOT NULL,
    DescriptionEn    NVARCHAR(2000) NOT NULL,
    DescriptionHi    NVARCHAR(2000) NOT NULL,
    EstimatedDaysMin INT            NOT NULL CONSTRAINT DF_Svc_MinDays DEFAULT 3,
    EstimatedDaysMax INT            NOT NULL CONSTRAINT DF_Svc_MaxDays DEFAULT 14,
    IsActive         BIT            NOT NULL CONSTRAINT DF_Svc_Active DEFAULT 1
);
GO

CREATE TABLE dbo.ServicePricing (
    ServicePricingId INT            IDENTITY(1,1) NOT NULL PRIMARY KEY,
    ServiceId        INT            NOT NULL FOREIGN KEY REFERENCES dbo.Services(ServiceId),
    TierCode         VARCHAR(40)    NOT NULL,
    TierLabelEn      NVARCHAR(120)  NOT NULL,
    TierLabelHi      NVARCHAR(120)  NULL,
    BasePrice        DECIMAL(12, 2) NULL CONSTRAINT CK_SvcPrice_Val CHECK (BasePrice IS NULL OR BasePrice >= 0),
    TaxRatePercent   DECIMAL(5, 2)  NOT NULL CONSTRAINT DF_SvcPrice_Tax DEFAULT 5.00,
    SacCode          VARCHAR(16)    NULL,
    IsActive         BIT            NOT NULL CONSTRAINT DF_SvcPrice_Active DEFAULT 1,
    CONSTRAINT UQ_ServicePricing_Tier UNIQUE (ServiceId, TierCode)
);
GO

-- ============================================================================
-- DOMAIN H (PART 1): INVENTORY ITEMS & VARIANTS
-- ============================================================================

CREATE TABLE dbo.InventoryItems (
    InventoryItemId  BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    ItemType         VARCHAR(20)    NOT NULL CONSTRAINT CK_InvItem_Type CHECK (ItemType IN ('READY_MADE', 'FABRIC', 'MATERIAL')),
    ProductId        BIGINT         NULL FOREIGN KEY REFERENCES dbo.Products(ProductId),
    SupplierId       INT            NULL FOREIGN KEY REFERENCES dbo.Suppliers(SupplierId),
    Sku              VARCHAR(60)    NOT NULL UNIQUE,
    NameEn           NVARCHAR(200)  NOT NULL,
    NameHi           NVARCHAR(200)  NULL,
    MaterialType     NVARCHAR(80)   NULL,
    Unit             VARCHAR(20)    NOT NULL CONSTRAINT CK_InvItem_Unit CHECK (Unit IN ('PIECE', 'METER', 'ROLL', 'PACK', 'SET')),
    ReorderThreshold DECIMAL(12, 3) NOT NULL CONSTRAINT DF_InvItem_Reorder DEFAULT 5.000 CONSTRAINT CK_InvItem_Reorder CHECK (ReorderThreshold >= 0),
    IsActive         BIT            NOT NULL CONSTRAINT DF_InvItem_Active DEFAULT 1
);
GO

CREATE TABLE dbo.InventoryVariants (
    InventoryVariantId BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    InventoryItemId    BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.InventoryItems(InventoryItemId),
    ProductVariantId   BIGINT         NULL FOREIGN KEY REFERENCES dbo.ProductVariants(ProductVariantId),
    VariantCode        VARCHAR(60)    NOT NULL UNIQUE,
    ColorNameEn        NVARCHAR(60)   NULL,
    SizeLabel          NVARCHAR(30)   NULL,
    UnitCost           DECIMAL(12, 2) NOT NULL CONSTRAINT CK_InvVar_Cost CHECK (UnitCost >= 0),
    SellingPrice       DECIMAL(12, 2) NULL CONSTRAINT CK_InvVar_Sell CHECK (SellingPrice IS NULL OR SellingPrice >= 0),
    OnHandQuantity     DECIMAL(12, 3) NOT NULL CONSTRAINT DF_InvVar_OnHand DEFAULT 0 CONSTRAINT CK_InvVar_OnHand CHECK (OnHandQuantity >= 0),
    ReservedQuantity   DECIMAL(12, 3) NOT NULL CONSTRAINT DF_InvVar_Reserved DEFAULT 0 CONSTRAINT CK_InvVar_Reserved CHECK (ReservedQuantity >= 0),
    AvailableQuantity  AS (OnHandQuantity - ReservedQuantity) PERSISTED,
    RowVersion         ROWVERSION     NOT NULL,
    CONSTRAINT CK_InventoryVariants_NoNegativeAvailable CHECK (OnHandQuantity >= ReservedQuantity)
);
GO
CREATE UNIQUE NONCLUSTERED INDEX UX_InventoryVariants_ProductVariant
    ON dbo.InventoryVariants(ProductVariantId) WHERE ProductVariantId IS NOT NULL;
GO

-- ============================================================================
-- DOMAIN D: CUSTOM DESIGN STUDIO & QUOTATIONS
-- ============================================================================

CREATE TABLE dbo.DesignRequests (
    DesignRequestId        BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    RequestCode            VARCHAR(30)    NOT NULL UNIQUE,
    CustomerProfileId      BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.CustomerProfiles(CustomerProfileId),
    AssignedDesignerStaffId BIGINT        NULL FOREIGN KEY REFERENCES dbo.StaffProfiles(StaffProfileId),
    MeasurementProfileId   BIGINT         NULL FOREIGN KEY REFERENCES dbo.MeasurementProfiles(MeasurementProfileId),
    GarmentCategory        NVARCHAR(80)   NOT NULL,
    OutfitStyle            NVARCHAR(100)  NULL,
    Occasion               NVARCHAR(100)  NULL,
    PreferredFabric        NVARCHAR(150)  NULL,
    PreferredColor         NVARCHAR(100)  NULL,
    EmbroideryPreference   NVARCHAR(200)  NULL,
    EmbellishmentPreference NVARCHAR(200) NULL,
    DesignPreferencesJson  NVARCHAR(MAX)  NULL CONSTRAINT CK_DR_PrefJson CHECK (DesignPreferencesJson IS NULL OR ISJSON(DesignPreferencesJson) = 1),
    BudgetMin              DECIMAL(12, 2) NULL,
    BudgetMax              DECIMAL(12, 2) NULL,
    EventDate              DATE           NULL,
    TargetCompletionDate   DATE           NULL,
    SpecialInstructions    NVARCHAR(2000) NULL,
    Status                 VARCHAR(35)    NOT NULL CONSTRAINT CK_DR_Status CHECK (Status IN ('SUBMITTED', 'UNDER_REVIEW', 'QUESTIONS_ASKED', 'PROPOSAL_SHARED', 'QUOTED', 'APPROVED', 'REJECTED', 'REVISION_REQUESTED', 'CONVERTED_TO_ORDER', 'CANCELLED')),
    CreatedAtUtc           DATETIME2(3)   NOT NULL CONSTRAINT DF_DR_Created DEFAULT SYSUTCDATETIME(),
    UpdatedAtUtc           DATETIME2(3)   NOT NULL CONSTRAINT DF_DR_Updated DEFAULT SYSUTCDATETIME()
);
GO
CREATE NONCLUSTERED INDEX IX_DesignRequests_Customer ON dbo.DesignRequests(CustomerProfileId, CreatedAtUtc DESC);
GO

CREATE TABLE dbo.DesignAttachments (
    DesignAttachmentId       BIGINT        IDENTITY(1,1) NOT NULL PRIMARY KEY,
    DesignRequestId          BIGINT        NOT NULL FOREIGN KEY REFERENCES dbo.DesignRequests(DesignRequestId),
    UploadedByUserId         BIGINT        NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Visibility               VARCHAR(20)   NOT NULL CONSTRAINT DF_DA_Vis DEFAULT 'PRIVATE' CONSTRAINT CK_DA_Vis CHECK (Visibility IN ('PRIVATE', 'CUSTOMER_DESIGNER')),
    AttachmentKind           VARCHAR(30)   NOT NULL CONSTRAINT CK_DA_Kind CHECK (AttachmentKind IN ('CUSTOMER_REFERENCE', 'CUSTOMER_SKETCH', 'DESIGNER_PROPOSAL', 'FABRIC_SWATCH')),
    StorageProvider          VARCHAR(20)   NOT NULL,
    StorageKey               NVARCHAR(500) NOT NULL UNIQUE,
    OriginalFileNameSanitized NVARCHAR(255) NOT NULL,
    MimeType                 VARCHAR(100)  NOT NULL,
    FileSizeBytes            BIGINT        NOT NULL CONSTRAINT CK_DA_Size CHECK (FileSizeBytes > 0),
    Sha256Checksum           CHAR(64)      NOT NULL,
    ScanStatus               VARCHAR(20)   NOT NULL CONSTRAINT DF_DA_Scan DEFAULT 'CLEAN' CONSTRAINT CK_DA_Scan CHECK (ScanStatus IN ('PENDING', 'CLEAN', 'QUARANTINED')),
    CreatedAtUtc             DATETIME2(3)  NOT NULL CONSTRAINT DF_DA_Created DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE dbo.DesignComments (
    DesignCommentId BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    DesignRequestId BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.DesignRequests(DesignRequestId),
    AuthorUserId    BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Body            NVARCHAR(2000) NOT NULL,
    IsInternalNote  BIT            NOT NULL CONSTRAINT DF_DC_Internal DEFAULT 0,
    CreatedAtUtc    DATETIME2(3)   NOT NULL CONSTRAINT DF_DC_Created DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE dbo.DesignRequestHistory (
    HistoryId       BIGINT        IDENTITY(1,1) NOT NULL PRIMARY KEY,
    DesignRequestId BIGINT        NOT NULL FOREIGN KEY REFERENCES dbo.DesignRequests(DesignRequestId),
    FromStatus      VARCHAR(35)   NULL,
    ToStatus        VARCHAR(35)   NOT NULL,
    ActorUserId     BIGINT        NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Note            NVARCHAR(500) NULL,
    CreatedAtUtc    DATETIME2(3)  NOT NULL CONSTRAINT DF_DRH_Created DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE dbo.Quotations (
    QuotationId           BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    QuotationCode         VARCHAR(30)    NOT NULL UNIQUE,
    DesignRequestId       BIGINT         NULL FOREIGN KEY REFERENCES dbo.DesignRequests(DesignRequestId),
    CustomerProfileId     BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.CustomerProfiles(CustomerProfileId),
    PreparedByStaffId     BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.StaffProfiles(StaffProfileId),
    VersionNumber         INT            NOT NULL CONSTRAINT DF_Quo_Ver DEFAULT 1,
    SubtotalAmount        DECIMAL(12, 2) NOT NULL CONSTRAINT CK_Quo_Sub CHECK (SubtotalAmount >= 0),
    DiscountAmount        DECIMAL(12, 2) NOT NULL CONSTRAINT DF_Quo_Disc DEFAULT 0 CONSTRAINT CK_Quo_Disc CHECK (DiscountAmount >= 0),
    TaxAmount             DECIMAL(12, 2) NOT NULL CONSTRAINT DF_Quo_Tax DEFAULT 0 CONSTRAINT CK_Quo_Tax CHECK (TaxAmount >= 0),
    TotalAmount           DECIMAL(12, 2) NOT NULL CONSTRAINT CK_Quo_Total CHECK (TotalAmount >= 0),
    AdvancePercentage     DECIMAL(5, 2)  NOT NULL CONSTRAINT DF_Quo_AdvPct DEFAULT 15.00 CONSTRAINT CK_Quo_AdvPct CHECK (AdvancePercentage > 0 AND AdvancePercentage <= 100),
    RequiredAdvanceAmount DECIMAL(12, 2) NOT NULL CONSTRAINT CK_Quo_AdvAmt CHECK (RequiredAdvanceAmount >= 0),
    EstimatedDeliveryDays INT            NOT NULL CONSTRAINT CK_Quo_Days CHECK (EstimatedDeliveryDays > 0),
    ValidUntilUtc         DATETIME2(3)   NOT NULL,
    TermsSnapshot         NVARCHAR(2000) NOT NULL,
    Status                VARCHAR(25)    NOT NULL CONSTRAINT CK_Quo_Status CHECK (Status IN ('DRAFT', 'SENT', 'APPROVED', 'REJECTED', 'REVISION_REQUESTED', 'EXPIRED', 'CONVERTED')),
    CreatedAtUtc          DATETIME2(3)   NOT NULL CONSTRAINT DF_Quo_Created DEFAULT SYSUTCDATETIME(),
    UpdatedAtUtc          DATETIME2(3)   NOT NULL CONSTRAINT DF_Quo_Updated DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE dbo.QuotationItems (
    QuotationItemId BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    QuotationId     BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.Quotations(QuotationId),
    ItemType        VARCHAR(25)    NOT NULL CONSTRAINT CK_QI_Type CHECK (ItemType IN ('STITCHING', 'FABRIC', 'EMBROIDERY', 'EMBELLISHMENT', 'ACCESSORY', 'ALTERATION', 'OTHER')),
    TitleEn         NVARCHAR(200)  NOT NULL,
    TitleHi         NVARCHAR(200)  NULL,
    Description     NVARCHAR(1000) NULL,
    Quantity        DECIMAL(12, 3) NOT NULL CONSTRAINT CK_QI_Qty CHECK (Quantity > 0),
    Unit            VARCHAR(20)    NOT NULL,
    UnitPrice       DECIMAL(12, 2) NOT NULL CONSTRAINT CK_QI_Price CHECK (UnitPrice >= 0),
    TaxRatePercent  DECIMAL(5, 2)  NOT NULL CONSTRAINT DF_QI_TaxRate DEFAULT 5.00,
    TaxAmount       DECIMAL(12, 2) NOT NULL CONSTRAINT DF_QI_TaxAmt DEFAULT 0,
    LineTotal       DECIMAL(12, 2) NOT NULL CONSTRAINT CK_QI_Total CHECK (LineTotal >= 0)
);
GO

CREATE TABLE dbo.QuotationApprovals (
    QuotationApprovalId  BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    QuotationId          BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.Quotations(QuotationId),
    CustomerUserId       BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Decision             VARCHAR(25)    NOT NULL CONSTRAINT CK_QA_Decision CHECK (Decision IN ('APPROVED', 'REJECTED', 'REVISION_REQUESTED')),
    CustomerRemarks      NVARCHAR(1000) NULL,
    AcceptedAdvanceTerms BIT            NOT NULL CONSTRAINT DF_QA_Terms DEFAULT 0,
    IpAddress            VARCHAR(45)    NULL,
    DecidedAtUtc         DATETIME2(3)   NOT NULL CONSTRAINT DF_QA_Decided DEFAULT SYSUTCDATETIME()
);
GO

-- ============================================================================
-- DOMAIN E: APPOINTMENTS & CONCURRENCY SLOTS
-- ============================================================================

CREATE TABLE dbo.BusinessHours (
    BusinessHourId      INT     IDENTITY(1,1) NOT NULL PRIMARY KEY,
    DayOfWeek           TINYINT NOT NULL UNIQUE CONSTRAINT CK_BH_Dow CHECK (DayOfWeek BETWEEN 0 AND 6),
    IsClosed            BIT     NOT NULL CONSTRAINT DF_BH_Closed DEFAULT 0,
    OpenTime            TIME(0) NULL,
    CloseTime           TIME(0) NULL,
    SlotDurationMinutes INT     NOT NULL CONSTRAINT DF_BH_Slot DEFAULT 45 CONSTRAINT CK_BH_Slot CHECK (SlotDurationMinutes BETWEEN 15 AND 180)
);
GO

CREATE TABLE dbo.Holidays (
    HolidayId       INT           IDENTITY(1,1) NOT NULL PRIMARY KEY,
    HolidayDate     DATE          NOT NULL UNIQUE,
    TitleEn         NVARCHAR(120) NOT NULL,
    TitleHi         NVARCHAR(120) NULL,
    IsFullDayClosed BIT           NOT NULL CONSTRAINT DF_Hol_Full DEFAULT 1
);
GO

CREATE TABLE dbo.StaffAvailability (
    StaffAvailabilityId BIGINT  IDENTITY(1,1) NOT NULL PRIMARY KEY,
    StaffProfileId      BIGINT  NOT NULL FOREIGN KEY REFERENCES dbo.StaffProfiles(StaffProfileId),
    DayOfWeek           TINYINT NOT NULL CONSTRAINT CK_SA_Dow CHECK (DayOfWeek BETWEEN 0 AND 6),
    StartTime           TIME(0) NOT NULL,
    EndTime             TIME(0) NOT NULL,
    SupportsInStore     BIT     NOT NULL CONSTRAINT DF_SA_InStore DEFAULT 1,
    SupportsVideo       BIT     NOT NULL CONSTRAINT DF_SA_Video DEFAULT 1,
    CONSTRAINT CK_SA_Times CHECK (EndTime > StartTime)
);
GO

CREATE TABLE dbo.AvailabilitySlots (
    AvailabilitySlotId BIGINT      IDENTITY(1,1) NOT NULL PRIMARY KEY,
    SlotDate           DATE        NOT NULL,
    StartTime          TIME(0)     NOT NULL,
    EndTime            TIME(0)     NOT NULL,
    ConsultationMode   VARCHAR(15) NOT NULL CONSTRAINT CK_Slots_Mode CHECK (ConsultationMode IN ('IN_STORE', 'VIDEO')),
    StaffProfileId     BIGINT      NULL FOREIGN KEY REFERENCES dbo.StaffProfiles(StaffProfileId),
    MaxCapacity        INT         NOT NULL CONSTRAINT DF_Slots_MaxCap DEFAULT 1 CONSTRAINT CK_Slots_MaxCap CHECK (MaxCapacity >= 1),
    BookedCount        INT         NOT NULL CONSTRAINT DF_Slots_Booked DEFAULT 0 CONSTRAINT CK_Slots_Booked CHECK (BookedCount >= 0),
    IsBlocked          BIT         NOT NULL CONSTRAINT DF_Slots_Blocked DEFAULT 0,
    RowVersion         ROWVERSION  NOT NULL,
    CONSTRAINT CK_Slots_Times CHECK (EndTime > StartTime),
    CONSTRAINT CK_AvailabilitySlots_NoOverbook CHECK (BookedCount <= MaxCapacity)
);
GO
CREATE UNIQUE NONCLUSTERED INDEX UX_AvailabilitySlots_StaffSlot
    ON dbo.AvailabilitySlots(SlotDate, StartTime, ConsultationMode, StaffProfileId) WHERE StaffProfileId IS NOT NULL;
CREATE UNIQUE NONCLUSTERED INDEX UX_AvailabilitySlots_PoolSlot
    ON dbo.AvailabilitySlots(SlotDate, StartTime, ConsultationMode) WHERE StaffProfileId IS NULL;
GO

CREATE TABLE dbo.Appointments (
    AppointmentId      BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    AppointmentCode    VARCHAR(30)    NOT NULL UNIQUE,
    CustomerProfileId  BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.CustomerProfiles(CustomerProfileId),
    AvailabilitySlotId BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.AvailabilitySlots(AvailabilitySlotId),
    AssignedStaffId    BIGINT         NULL FOREIGN KEY REFERENCES dbo.StaffProfiles(StaffProfileId),
    ServiceId          INT            NULL FOREIGN KEY REFERENCES dbo.Services(ServiceId),
    ConsultationMode   VARCHAR(15)    NOT NULL CONSTRAINT CK_Apt_Mode CHECK (ConsultationMode IN ('IN_STORE', 'VIDEO')),
    AppointmentDate    DATE           NOT NULL,
    StartTime          TIME(0)        NOT NULL,
    EndTime            TIME(0)        NOT NULL,
    Status             VARCHAR(25)    NOT NULL CONSTRAINT CK_Apt_Status CHECK (Status IN ('PENDING', 'CONFIRMED', 'RESCHEDULED', 'COMPLETED', 'CANCELLED', 'NO_SHOW')),
    VideoProvider      VARCHAR(30)    NULL,
    MeetingJoinUrl     NVARCHAR(500)  NULL,
    MeetingExternalId  NVARCHAR(120)  NULL,
    CustomerNotes      NVARCHAR(1000) NULL,
    StaffNotes         NVARCHAR(1000) NULL,
    CreatedAtUtc       DATETIME2(3)   NOT NULL CONSTRAINT DF_Apt_Created DEFAULT SYSUTCDATETIME(),
    UpdatedAtUtc       DATETIME2(3)   NOT NULL CONSTRAINT DF_Apt_Updated DEFAULT SYSUTCDATETIME()
);
GO
CREATE UNIQUE NONCLUSTERED INDEX UX_Appointments_StaffSlotActive
    ON dbo.Appointments(AssignedStaffId, AppointmentDate, StartTime)
    WHERE AssignedStaffId IS NOT NULL AND Status IN ('PENDING', 'CONFIRMED', 'RESCHEDULED');
CREATE NONCLUSTERED INDEX IX_Appointments_Customer ON dbo.Appointments(CustomerProfileId, AppointmentDate DESC);
GO

-- ============================================================================
-- DOMAIN F & I (PART 1): COUPONS, ORDERS, PRODUCTION & PICKUP
-- ============================================================================

CREATE TABLE dbo.Coupons (
    CouponId          INT            IDENTITY(1,1) NOT NULL PRIMARY KEY,
    Code              VARCHAR(40)    NOT NULL UNIQUE,
    DiscountType      VARCHAR(15)    NOT NULL CONSTRAINT CK_Coupons_Type CHECK (DiscountType IN ('PERCENT', 'FLAT')),
    DiscountValue     DECIMAL(12, 2) NOT NULL CONSTRAINT CK_Coupons_Val CHECK (DiscountValue > 0),
    MinOrderAmount    DECIMAL(12, 2) NOT NULL CONSTRAINT DF_Coupons_Min DEFAULT 0,
    MaxDiscountAmount DECIMAL(12, 2) NULL,
    MaxTotalUses      INT            NULL,
    UsedCount         INT            NOT NULL CONSTRAINT DF_Coupons_Used DEFAULT 0,
    StartsAtUtc       DATETIME2(3)   NOT NULL,
    ExpiresAtUtc      DATETIME2(3)   NOT NULL,
    IsActive          BIT            NOT NULL CONSTRAINT DF_Coupons_Active DEFAULT 1
);
GO

CREATE TABLE dbo.Orders (
    OrderId               BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    OrderNumber           VARCHAR(30)    NOT NULL UNIQUE,
    CustomerProfileId     BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.CustomerProfiles(CustomerProfileId),
    QuotationId           BIGINT         NULL FOREIGN KEY REFERENCES dbo.Quotations(QuotationId),
    OrderChannel          VARCHAR(25)    NOT NULL CONSTRAINT CK_Ord_Channel CHECK (OrderChannel IN ('READY_MADE_CART', 'FABRIC_CART', 'QUOTATION_CUSTOM', 'SERVICE_BOOKING')),
    FulfillmentMethod     VARCHAR(20)    NOT NULL CONSTRAINT DF_Ord_Fulfill DEFAULT 'IN_STORE_PICKUP' CONSTRAINT CK_Ord_Fulfill CHECK (FulfillmentMethod = 'IN_STORE_PICKUP'),
    Status                VARCHAR(35)    NOT NULL CONSTRAINT CK_Ord_Status CHECK (Status IN (
        'ORDER_RECEIVED', 'AWAITING_APPROVAL', 'AWAITING_ADVANCE', 'PAYMENT_VERIFICATION',
        'DESIGN_REVIEW', 'DESIGN_APPROVED', 'MATERIAL_PREPARATION', 'STITCHING_IN_PROGRESS',
        'QUALITY_CHECK', 'READY_FOR_PICKUP', 'PICKED_UP', 'COMPLETED', 'ON_HOLD',
        'CANCELLATION_REQUESTED', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED'
    )),
    SubtotalAmount        DECIMAL(12, 2) NOT NULL CONSTRAINT CK_Ord_Sub CHECK (SubtotalAmount >= 0),
    DiscountAmount        DECIMAL(12, 2) NOT NULL CONSTRAINT DF_Ord_Disc DEFAULT 0,
    TaxAmount             DECIMAL(12, 2) NOT NULL CONSTRAINT DF_Ord_Tax DEFAULT 0,
    TotalAmount           DECIMAL(12, 2) NOT NULL CONSTRAINT CK_Ord_Total CHECK (TotalAmount >= 0),
    AdvancePolicyPercent  DECIMAL(5, 2)  NOT NULL,
    RequiredAdvanceAmount DECIMAL(12, 2) NOT NULL CONSTRAINT CK_Ord_ReqAdv CHECK (RequiredAdvanceAmount >= 0),
    PaidAmount            DECIMAL(12, 2) NOT NULL CONSTRAINT DF_Ord_Paid DEFAULT 0 CONSTRAINT CK_Ord_Paid CHECK (PaidAmount >= 0),
    RemainingBalance      AS (TotalAmount - PaidAmount) PERSISTED,
    CouponId              INT            NULL FOREIGN KEY REFERENCES dbo.Coupons(CouponId),
    CancellationReason    NVARCHAR(500)  NULL,
    CancelledByRole       VARCHAR(20)    NULL CONSTRAINT CK_Ord_CancelRole CHECK (CancelledByRole IS NULL OR CancelledByRole IN ('CUSTOMER', 'BOUTIQUE')),
    ExpectedReadyDate     DATE           NULL,
    CreatedAtUtc          DATETIME2(3)   NOT NULL CONSTRAINT DF_Ord_Created DEFAULT SYSUTCDATETIME(),
    UpdatedAtUtc          DATETIME2(3)   NOT NULL CONSTRAINT DF_Ord_Updated DEFAULT SYSUTCDATETIME()
);
GO
CREATE UNIQUE NONCLUSTERED INDEX UX_Orders_QuotationId ON dbo.Orders(QuotationId) WHERE QuotationId IS NOT NULL;
CREATE NONCLUSTERED INDEX IX_Orders_Customer ON dbo.Orders(CustomerProfileId, CreatedAtUtc DESC);
CREATE NONCLUSTERED INDEX IX_Orders_Status ON dbo.Orders(Status, CreatedAtUtc DESC);
GO

CREATE TABLE dbo.OrderItems (
    OrderItemId          BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    OrderId              BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.Orders(OrderId),
    ItemSourceType       VARCHAR(25)    NOT NULL CONSTRAINT CK_OI_Src CHECK (ItemSourceType IN ('PRODUCT_VARIANT', 'SERVICE', 'QUOTATION_ITEM')),
    ProductVariantId     BIGINT         NULL FOREIGN KEY REFERENCES dbo.ProductVariants(ProductVariantId),
    ServiceId            INT            NULL FOREIGN KEY REFERENCES dbo.Services(ServiceId),
    MeasurementProfileId BIGINT         NULL FOREIGN KEY REFERENCES dbo.MeasurementProfiles(MeasurementProfileId),
    TitleEn              NVARCHAR(200)  NOT NULL,
    TitleHi              NVARCHAR(200)  NULL,
    SkuSnapshot          VARCHAR(60)    NULL,
    Quantity             DECIMAL(12, 3) NOT NULL CONSTRAINT CK_OI_Qty CHECK (Quantity > 0),
    Unit                 VARCHAR(20)    NOT NULL,
    UnitPrice            DECIMAL(12, 2) NOT NULL,
    TaxRatePercent       DECIMAL(5, 2)  NOT NULL,
    TaxAmount            DECIMAL(12, 2) NOT NULL,
    LineTotal            DECIMAL(12, 2) NOT NULL,
    CustomizationNotes   NVARCHAR(1000) NULL
);
GO

CREATE TABLE dbo.OrderStatusHistory (
    OrderStatusHistoryId BIGINT        IDENTITY(1,1) NOT NULL PRIMARY KEY,
    OrderId              BIGINT        NOT NULL FOREIGN KEY REFERENCES dbo.Orders(OrderId),
    FromStatus           VARCHAR(35)   NULL,
    ToStatus             VARCHAR(35)   NOT NULL,
    ChangedByUserId      BIGINT        NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Remarks              NVARCHAR(500) NULL,
    CreatedAtUtc         DATETIME2(3)  NOT NULL CONSTRAINT DF_OSH_Created DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE dbo.ProductionAssignments (
    ProductionAssignmentId BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    OrderId                BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.Orders(OrderId),
    OrderItemId            BIGINT         NULL FOREIGN KEY REFERENCES dbo.OrderItems(OrderItemId),
    AssignedStaffId        BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.StaffProfiles(StaffProfileId),
    Stage                  VARCHAR(35)    NOT NULL CONSTRAINT CK_PA_Stage CHECK (Stage IN ('DESIGN_REVIEW', 'MATERIAL_PREP', 'CUTTING', 'STITCHING', 'EMBROIDERY', 'FINISHING', 'QUALITY_CHECK')),
    Status                 VARCHAR(25)    NOT NULL CONSTRAINT CK_PA_Status CHECK (Status IN ('ASSIGNED', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED')),
    DueDate                DATE           NULL,
    Notes                  NVARCHAR(1000) NULL,
    CompletedAtUtc         DATETIME2(3)   NULL
);
GO

CREATE TABLE dbo.PickupRecords (
    PickupRecordId          BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    OrderId                 BIGINT         NOT NULL UNIQUE FOREIGN KEY REFERENCES dbo.Orders(OrderId),
    PickupReference         VARCHAR(30)    NOT NULL UNIQUE,
    PickupCodeHash          CHAR(64)       NOT NULL,
    ScheduledCollectionDate DATE           NULL,
    AuthorizedPersonName    NVARCHAR(150)  NULL,
    AuthorizedPersonPhone   VARCHAR(20)    NULL,
    PickupInstructions      NVARCHAR(1000) NULL,
    BalanceSettledAtPickup  BIT            NOT NULL CONSTRAINT DF_PR_BalSettled DEFAULT 0,
    VerifiedByStaffId       BIGINT         NULL FOREIGN KEY REFERENCES dbo.StaffProfiles(StaffProfileId),
    PickedUpAtUtc           DATETIME2(3)   NULL,
    DigitalReceiptNumber    VARCHAR(40)    NULL
);
GO
CREATE UNIQUE NONCLUSTERED INDEX UX_PickupRecords_Receipt ON dbo.PickupRecords(DigitalReceiptNumber) WHERE DigitalReceiptNumber IS NOT NULL;
GO

CREATE TABLE dbo.CouponUsage (
    CouponUsageId     BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    CouponId          INT            NOT NULL FOREIGN KEY REFERENCES dbo.Coupons(CouponId),
    CustomerProfileId BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.CustomerProfiles(CustomerProfileId),
    OrderId           BIGINT         NOT NULL UNIQUE FOREIGN KEY REFERENCES dbo.Orders(OrderId),
    DiscountApplied   DECIMAL(12, 2) NOT NULL,
    UsedAtUtc         DATETIME2(3)   NOT NULL CONSTRAINT DF_CU_Used DEFAULT SYSUTCDATETIME()
);
GO

-- ============================================================================
-- DOMAIN H (PART 2): STOCK MOVEMENTS, RESERVATIONS & ADJUSTMENTS
-- ============================================================================

CREATE TABLE dbo.StockMovements (
    StockMovementId    BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    InventoryVariantId BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.InventoryVariants(InventoryVariantId),
    MovementType       VARCHAR(30)    NOT NULL CONSTRAINT CK_SM_Type CHECK (MovementType IN ('OPENING', 'PURCHASE_IN', 'RESERVE', 'RELEASE', 'SALE_DEDUCT', 'PRODUCTION_CONSUME', 'RETURN_IN', 'ADJUSTMENT')),
    QuantityDelta      DECIMAL(12, 3) NOT NULL,
    ReferenceType      VARCHAR(30)    NULL,
    ReferenceId        BIGINT         NULL,
    PerformedByUserId  BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Notes              NVARCHAR(500)  NULL,
    CreatedAtUtc       DATETIME2(3)   NOT NULL CONSTRAINT DF_SM_Created DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE dbo.MaterialReservations (
    MaterialReservationId BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    InventoryVariantId    BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.InventoryVariants(InventoryVariantId),
    OrderId               BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.Orders(OrderId),
    OrderItemId           BIGINT         NULL FOREIGN KEY REFERENCES dbo.OrderItems(OrderItemId),
    ReservedQuantity      DECIMAL(12, 3) NOT NULL CONSTRAINT CK_MR_Qty CHECK (ReservedQuantity > 0),
    Status                VARCHAR(20)    NOT NULL CONSTRAINT CK_MR_Status CHECK (Status IN ('RESERVED', 'CONSUMED', 'RELEASED', 'EXPIRED')),
    ExpiresAtUtc          DATETIME2(3)   NULL,
    CreatedAtUtc          DATETIME2(3)   NOT NULL CONSTRAINT DF_MR_Created DEFAULT SYSUTCDATETIME(),
    UpdatedAtUtc          DATETIME2(3)   NOT NULL CONSTRAINT DF_MR_Updated DEFAULT SYSUTCDATETIME()
);
GO
CREATE NONCLUSTERED INDEX IX_MaterialReservations_Order ON dbo.MaterialReservations(OrderId, Status);
GO

CREATE TABLE dbo.InventoryAdjustments (
    AdjustmentId       BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    InventoryVariantId BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.InventoryVariants(InventoryVariantId),
    AdjustedByStaffId  BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.StaffProfiles(StaffProfileId),
    QuantityDelta      DECIMAL(12, 3) NOT NULL,
    Reason             NVARCHAR(500)  NOT NULL,
    CreatedAtUtc       DATETIME2(3)   NOT NULL CONSTRAINT DF_IA_Created DEFAULT SYSUTCDATETIME()
);
GO

-- ============================================================================
-- DOMAIN G: PAYMENTS, TRANSACTIONS, WEBHOOKS & REFUNDS
-- ============================================================================

CREATE TABLE dbo.Payments (
    PaymentId      BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    OrderId        BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.Orders(OrderId),
    PaymentPurpose VARCHAR(25)    NOT NULL CONSTRAINT CK_Pay_Purpose CHECK (PaymentPurpose IN ('ADVANCE', 'REMAINING_BALANCE', 'FULL_PAYMENT')),
    Gateway        VARCHAR(30)    NOT NULL CONSTRAINT DF_Pay_GW DEFAULT 'RAZORPAY',
    Currency       CHAR(3)        NOT NULL CONSTRAINT DF_Pay_Curr DEFAULT 'INR',
    ExpectedAmount DECIMAL(12, 2) NOT NULL CONSTRAINT CK_Pay_Exp CHECK (ExpectedAmount > 0),
    PaidAmount     DECIMAL(12, 2) NOT NULL CONSTRAINT DF_Pay_Paid DEFAULT 0 CONSTRAINT CK_Pay_Paid CHECK (PaidAmount >= 0),
    Status         VARCHAR(25)    NOT NULL CONSTRAINT CK_Pay_Status CHECK (Status IN ('CREATED', 'PENDING', 'CAPTURED', 'FAILED', 'PARTIALLY_REFUNDED', 'REFUNDED')),
    IdempotencyKey VARCHAR(100)   NOT NULL UNIQUE,
    CreatedAtUtc   DATETIME2(3)   NOT NULL CONSTRAINT DF_Pay_Created DEFAULT SYSUTCDATETIME(),
    UpdatedAtUtc   DATETIME2(3)   NOT NULL CONSTRAINT DF_Pay_Updated DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE dbo.PaymentTransactions (
    PaymentTransactionId   BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    PaymentId              BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.Payments(PaymentId),
    GatewayOrderId         VARCHAR(100)   NULL,
    GatewayPaymentId       VARCHAR(100)   NULL,
    Method                 VARCHAR(40)    NULL,
    Amount                 DECIMAL(12, 2) NOT NULL CONSTRAINT CK_PT_Amt CHECK (Amount > 0),
    SignatureVerified      BIT            NOT NULL CONSTRAINT DF_PT_Sig DEFAULT 0,
    Status                 VARCHAR(25)    NOT NULL CONSTRAINT CK_PT_Status CHECK (Status IN ('CREATED', 'AUTHORIZED', 'CAPTURED', 'FAILED')),
    GatewayPayloadSanitized NVARCHAR(MAX) NULL CONSTRAINT CK_PT_Json CHECK (GatewayPayloadSanitized IS NULL OR ISJSON(GatewayPayloadSanitized) = 1),
    CreatedAtUtc           DATETIME2(3)   NOT NULL CONSTRAINT DF_PT_Created DEFAULT SYSUTCDATETIME()
);
GO
CREATE UNIQUE NONCLUSTERED INDEX UX_PaymentTx_GatewayOrderId ON dbo.PaymentTransactions(GatewayOrderId) WHERE GatewayOrderId IS NOT NULL;
CREATE UNIQUE NONCLUSTERED INDEX UX_PaymentTx_GatewayPaymentId ON dbo.PaymentTransactions(GatewayPaymentId) WHERE GatewayPaymentId IS NOT NULL;
GO

CREATE TABLE dbo.PaymentWebhookEvents (
    WebhookEventId   BIGINT        IDENTITY(1,1) NOT NULL PRIMARY KEY,
    Gateway          VARCHAR(30)   NOT NULL CONSTRAINT DF_PWE_GW DEFAULT 'RAZORPAY',
    ExternalEventId  VARCHAR(120)  NOT NULL UNIQUE,
    EventType        VARCHAR(80)   NOT NULL,
    SignatureValid   BIT           NOT NULL,
    ProcessingStatus VARCHAR(25)   NOT NULL CONSTRAINT CK_PWE_Status CHECK (ProcessingStatus IN ('RECEIVED', 'PROCESSED', 'DUPLICATE', 'FAILED')),
    PayloadJson      NVARCHAR(MAX) NOT NULL,
    ReceivedAtUtc    DATETIME2(3)  NOT NULL CONSTRAINT DF_PWE_Rec DEFAULT SYSUTCDATETIME(),
    ProcessedAtUtc   DATETIME2(3)  NULL
);
GO

CREATE TABLE dbo.Refunds (
    RefundId          BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    PaymentId         BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.Payments(PaymentId),
    OrderId           BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.Orders(OrderId),
    RequestedByUserId BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ApprovedByStaffId BIGINT         NULL FOREIGN KEY REFERENCES dbo.StaffProfiles(StaffProfileId),
    RefundAmount      DECIMAL(12, 2) NOT NULL CONSTRAINT CK_Ref_Amt CHECK (RefundAmount > 0),
    ReasonCode        VARCHAR(40)    NOT NULL CONSTRAINT CK_Ref_Reason CHECK (ReasonCode IN ('BOUTIQUE_CANCELLATION', 'LEGAL_EXCEPTION', 'DUPLICATE_CAPTURE', 'QUALITY_REMEDY', 'OTHER')),
    ReasonNotes       NVARCHAR(1000) NOT NULL,
    GatewayRefundId   VARCHAR(100)   NULL,
    Status            VARCHAR(25)    NOT NULL CONSTRAINT CK_Ref_Status CHECK (Status IN ('PENDING_APPROVAL', 'APPROVED', 'PROCESSING', 'REFUNDED', 'REJECTED', 'FAILED')),
    CreatedAtUtc      DATETIME2(3)   NOT NULL CONSTRAINT DF_Ref_Created DEFAULT SYSUTCDATETIME(),
    UpdatedAtUtc      DATETIME2(3)   NOT NULL CONSTRAINT DF_Ref_Updated DEFAULT SYSUTCDATETIME()
);
GO

-- ============================================================================
-- DOMAIN I (PART 2): CARTS & WISHLISTS
-- ============================================================================

CREATE TABLE dbo.Carts (
    CartId             BIGINT       IDENTITY(1,1) NOT NULL PRIMARY KEY,
    CustomerProfileId  BIGINT       NULL FOREIGN KEY REFERENCES dbo.CustomerProfiles(CustomerProfileId),
    GuestCartTokenHash CHAR(64)     NULL,
    UpdatedAtUtc       DATETIME2(3) NOT NULL CONSTRAINT DF_Carts_Updated DEFAULT SYSUTCDATETIME()
);
GO
CREATE UNIQUE NONCLUSTERED INDEX UX_Carts_Customer ON dbo.Carts(CustomerProfileId) WHERE CustomerProfileId IS NOT NULL;
CREATE UNIQUE NONCLUSTERED INDEX UX_Carts_GuestToken ON dbo.Carts(GuestCartTokenHash) WHERE GuestCartTokenHash IS NOT NULL;
GO

CREATE TABLE dbo.CartItems (
    CartItemId        BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    CartId            BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.Carts(CartId),
    ProductVariantId  BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.ProductVariants(ProductVariantId),
    Quantity          DECIMAL(12, 3) NOT NULL CONSTRAINT CK_CI_Qty CHECK (Quantity > 0),
    CustomizationNote NVARCHAR(500)  NULL,
    CONSTRAINT UQ_CartItems_Variant UNIQUE (CartId, ProductVariantId)
);
GO

CREATE TABLE dbo.Wishlists (
    WishlistId        BIGINT       IDENTITY(1,1) NOT NULL PRIMARY KEY,
    CustomerProfileId BIGINT       NOT NULL UNIQUE FOREIGN KEY REFERENCES dbo.CustomerProfiles(CustomerProfileId),
    CreatedAtUtc      DATETIME2(3) NOT NULL CONSTRAINT DF_Wish_Created DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE dbo.WishlistItems (
    WishlistItemId BIGINT       IDENTITY(1,1) NOT NULL PRIMARY KEY,
    WishlistId     BIGINT       NOT NULL FOREIGN KEY REFERENCES dbo.Wishlists(WishlistId),
    ProductId      BIGINT       NOT NULL FOREIGN KEY REFERENCES dbo.Products(ProductId),
    AddedAtUtc     DATETIME2(3) NOT NULL CONSTRAINT DF_WI_Added DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_WishlistItems_Prod UNIQUE (WishlistId, ProductId)
);
GO

-- ============================================================================
-- DOMAIN J: NOTIFICATIONS, CMS, MEDIA ASSETS & REVIEWS
-- ============================================================================

CREATE TABLE dbo.Notifications (
    NotificationId    BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    UserId            BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Channel           VARCHAR(20)    NOT NULL CONSTRAINT CK_Notif_Chan CHECK (Channel IN ('IN_APP', 'EMAIL', 'SMS', 'WHATSAPP')),
    TemplateCode      VARCHAR(60)    NOT NULL,
    TitleEn           NVARCHAR(200)  NOT NULL,
    TitleHi           NVARCHAR(200)  NULL,
    BodyEn            NVARCHAR(2000) NOT NULL,
    BodyHi            NVARCHAR(2000) NULL,
    Status            VARCHAR(25)    NOT NULL CONSTRAINT DF_Notif_Status DEFAULT 'QUEUED' CONSTRAINT CK_Notif_Status CHECK (Status IN ('QUEUED', 'SENT', 'FAILED', 'READ', 'UNCONFIGURED')),
    RetryCount        INT            NOT NULL CONSTRAINT DF_Notif_Retry DEFAULT 0,
    NextRetryAtUtc    DATETIME2(3)   NULL,
    ProviderMessageId VARCHAR(150)   NULL,
    ReadAtUtc         DATETIME2(3)   NULL,
    CreatedAtUtc      DATETIME2(3)   NOT NULL CONSTRAINT DF_Notif_Created DEFAULT SYSUTCDATETIME()
);
GO
CREATE NONCLUSTERED INDEX IX_Notifications_User ON dbo.Notifications(UserId, CreatedAtUtc DESC);
GO

CREATE TABLE dbo.NotificationPreferences (
    UserId          BIGINT NOT NULL PRIMARY KEY FOREIGN KEY REFERENCES dbo.Users(UserId),
    EmailEnabled    BIT    NOT NULL CONSTRAINT DF_NP_Email DEFAULT 1,
    SmsEnabled      BIT    NOT NULL CONSTRAINT DF_NP_Sms DEFAULT 1,
    WhatsAppEnabled BIT    NOT NULL CONSTRAINT DF_NP_WA DEFAULT 1,
    MarketingOptIn  BIT    NOT NULL CONSTRAINT DF_NP_Mkt DEFAULT 0
);
GO

CREATE TABLE dbo.NotificationTemplates (
    TemplateId   INT            IDENTITY(1,1) NOT NULL PRIMARY KEY,
    TemplateCode VARCHAR(60)    NOT NULL UNIQUE,
    Channel      VARCHAR(20)    NOT NULL CONSTRAINT CK_NT_Chan CHECK (Channel IN ('IN_APP', 'EMAIL', 'SMS', 'WHATSAPP')),
    SubjectEn    NVARCHAR(200)  NOT NULL,
    SubjectHi    NVARCHAR(200)  NOT NULL,
    BodyEn       NVARCHAR(2000) NOT NULL,
    BodyHi       NVARCHAR(2000) NOT NULL,
    IsActive     BIT            NOT NULL CONSTRAINT DF_NT_Active DEFAULT 1
);
GO

CREATE TABLE dbo.ContentPages (
    ContentPageId    INT           IDENTITY(1,1) NOT NULL PRIMARY KEY,
    PageKey          VARCHAR(80)   NOT NULL UNIQUE,
    TitleEn          NVARCHAR(200) NOT NULL,
    TitleHi          NVARCHAR(200) NOT NULL,
    BodyJsonEn       NVARCHAR(MAX) NOT NULL CONSTRAINT CK_CP_JsonEn CHECK (ISJSON(BodyJsonEn) = 1),
    BodyJsonHi       NVARCHAR(MAX) NOT NULL CONSTRAINT CK_CP_JsonHi CHECK (ISJSON(BodyJsonHi) = 1),
    SeoTitleEn       NVARCHAR(160) NULL,
    SeoTitleHi       NVARCHAR(160) NULL,
    SeoDescriptionEn NVARCHAR(320) NULL,
    SeoDescriptionHi NVARCHAR(320) NULL,
    IsPublished      BIT           NOT NULL CONSTRAINT DF_CP_Pub DEFAULT 1,
    UpdatedByStaffId BIGINT        NULL FOREIGN KEY REFERENCES dbo.StaffProfiles(StaffProfileId),
    UpdatedAtUtc     DATETIME2(3)  NOT NULL CONSTRAINT DF_CP_Updated DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE dbo.MediaAssets (
    MediaAssetId     BIGINT        IDENTITY(1,1) NOT NULL PRIMARY KEY,
    Visibility       VARCHAR(15)   NOT NULL CONSTRAINT CK_MA_Vis CHECK (Visibility IN ('PUBLIC', 'PRIVATE')),
    Folder           VARCHAR(60)   NOT NULL,
    OriginalUrl      NVARCHAR(500) NOT NULL,
    ThumbnailUrl     NVARCHAR(500) NULL,
    CardUrl          NVARCHAR(500) NULL,
    DetailUrl        NVARCHAR(500) NULL,
    MimeType         VARCHAR(100)  NOT NULL,
    Width            INT           NULL,
    Height           INT           NULL,
    AltTextEn        NVARCHAR(250) NULL,
    AltTextHi        NVARCHAR(250) NULL,
    UploadedByUserId BIGINT        NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAtUtc     DATETIME2(3)  NOT NULL CONSTRAINT DF_MA_Created DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE dbo.Reviews (
    ReviewId          BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
    CustomerProfileId BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.CustomerProfiles(CustomerProfileId),
    ProductId         BIGINT         NULL FOREIGN KEY REFERENCES dbo.Products(ProductId),
    OrderId           BIGINT         NULL FOREIGN KEY REFERENCES dbo.Orders(OrderId),
    Rating            TINYINT        NOT NULL CONSTRAINT CK_Rev_Rating CHECK (Rating BETWEEN 1 AND 5),
    Title             NVARCHAR(150)  NOT NULL,
    Body              NVARCHAR(1500) NOT NULL,
    ModerationStatus  VARCHAR(20)    NOT NULL CONSTRAINT DF_Rev_Mod DEFAULT 'PENDING' CONSTRAINT CK_Rev_Mod CHECK (ModerationStatus IN ('PENDING', 'APPROVED', 'HIDDEN')),
    VerifiedPurchase  BIT            NOT NULL CONSTRAINT DF_Rev_Ver DEFAULT 0,
    CreatedAtUtc      DATETIME2(3)   NOT NULL CONSTRAINT DF_Rev_Created DEFAULT SYSUTCDATETIME()
);
GO

-- ============================================================================
-- DOMAIN K: BUSINESS SETTINGS, SYSTEM CONFIG & AUDIT LOGS
-- ============================================================================

CREATE TABLE dbo.BusinessSettings (
    SettingId               INT            NOT NULL PRIMARY KEY CONSTRAINT DF_BS_Id DEFAULT 1 CONSTRAINT CK_BS_Singleton CHECK (SettingId = 1),
    BrandNameEn             NVARCHAR(150)  NOT NULL,
    BrandNameHi             NVARCHAR(150)  NOT NULL,
    LogoUrl                 NVARCHAR(500)  NULL,
    TaglineEn               NVARCHAR(250)  NULL,
    TaglineHi               NVARCHAR(250)  NULL,
    AddressEn               NVARCHAR(400)  NOT NULL,
    AddressHi               NVARCHAR(400)  NOT NULL,
    City                    NVARCHAR(100)  NOT NULL CONSTRAINT DF_BS_City DEFAULT N'New Delhi, India',
    Phone                   VARCHAR(30)    NOT NULL,
    WhatsAppNumber          VARCHAR(30)    NULL,
    SupportEmail            NVARCHAR(254)  NOT NULL,
    Gstin                   VARCHAR(20)    NULL,
    Timezone                VARCHAR(40)    NOT NULL CONSTRAINT DF_BS_TZ DEFAULT 'Asia/Kolkata',
    DefaultAdvancePercent   DECIMAL(5, 2)  NOT NULL CONSTRAINT DF_BS_Adv DEFAULT 15.00 CONSTRAINT CK_BS_Adv CHECK (DefaultAdvancePercent > 0 AND DefaultAdvancePercent <= 100),
    ReadyMadeAdvancePercent DECIMAL(5, 2)  NOT NULL CONSTRAINT DF_BS_RMAdv DEFAULT 25.00 CONSTRAINT CK_BS_RMAdv CHECK (ReadyMadeAdvancePercent > 0 AND ReadyMadeAdvancePercent <= 100),
    FabricAdvancePercent    DECIMAL(5, 2)  NOT NULL CONSTRAINT DF_BS_FabAdv DEFAULT 25.00 CONSTRAINT CK_BS_FabAdv CHECK (FabricAdvancePercent > 0 AND FabricAdvancePercent <= 100),
    GstMode                 VARCHAR(15)    NOT NULL CONSTRAINT DF_BS_Gst DEFAULT 'INCLUSIVE' CONSTRAINT CK_BS_Gst CHECK (GstMode IN ('INCLUSIVE', 'EXCLUSIVE')),
    SocialLinksJson         NVARCHAR(2000) NULL CONSTRAINT CK_BS_Soc CHECK (SocialLinksJson IS NULL OR ISJSON(SocialLinksJson) = 1),
    AnnouncementBarEn       NVARCHAR(300)  NULL,
    AnnouncementBarHi       NVARCHAR(300)  NULL,
    UpdatedAtUtc            DATETIME2(3)   NOT NULL CONSTRAINT DF_BS_Updated DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE dbo.SystemConfiguration (
    ConfigKey    VARCHAR(100)   NOT NULL PRIMARY KEY,
    ConfigValue  NVARCHAR(2000) NOT NULL,
    IsSecret     BIT            NOT NULL CONSTRAINT DF_SC_Secret DEFAULT 0,
    Description  NVARCHAR(400)  NULL,
    UpdatedAtUtc DATETIME2(3)   NOT NULL CONSTRAINT DF_SC_Updated DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE dbo.AuditLogs (
    AuditLogId    BIGINT           IDENTITY(1,1) NOT NULL PRIMARY KEY,
    ActorUserId   BIGINT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ActorRole     VARCHAR(40)      NULL,
    Action        VARCHAR(80)      NOT NULL,
    EntityType    VARCHAR(60)      NOT NULL,
    EntityId      NVARCHAR(80)     NULL,
    BeforeJson    NVARCHAR(MAX)    NULL,
    AfterJson     NVARCHAR(MAX)    NULL,
    IpAddress     VARCHAR(45)      NULL,
    CorrelationId UNIQUEIDENTIFIER NULL,
    CreatedAtUtc  DATETIME2(3)     NOT NULL CONSTRAINT DF_Audit_Created DEFAULT SYSUTCDATETIME()
);
GO
CREATE NONCLUSTERED INDEX IX_AuditLogs_Created ON dbo.AuditLogs(CreatedAtUtc DESC) INCLUDE (Action, EntityType, EntityId, ActorUserId);
GO
