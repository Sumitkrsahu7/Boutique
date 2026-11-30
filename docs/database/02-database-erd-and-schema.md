# Milestone 1 — Microsoft SQL Server Database ERD & Schema Design

> **Engine:** Microsoft SQL Server Developer Edition (2022/2025 locally) · Azure SQL Database / Licensed SQL Server (Production)  
> **Schema:** `dbo`  
> **Timestamps:** Stored in UTC using `DATETIME2(3)` defaulting to `SYSUTCDATETIME()`  
> **Multilingual Text:** Stored in `NVARCHAR` for full English & Hindi (Devanagari) Unicode fidelity  
> **Monetary Values:** Stored exclusively in `DECIMAL(12, 2)` (never `FLOAT` or `REAL`)  
> **Stock Quantities:** Stored in `DECIMAL(12, 3)` to support pieces and fractional fabric meters (`0.250 m`)  

---

## 1. Entity-Relationship Diagrams (Mermaid `erDiagram`)

### 1.1 Identity, RBAC, Sessions & Measurements

```mermaid
erDiagram
    Users ||--o| CustomerProfiles : "has customer profile"
    Users ||--o| StaffProfiles : "has staff profile"
    Users ||--o{ Sessions : "owns active sessions"
    Users ||--o{ AuthChallenges : "receives OTP or token"
    Users ||--o{ UserRoles : "assigned roles"
    Roles ||--o{ UserRoles : "granted to users"
    Roles ||--o{ RolePermissions : "has permissions"
    Permissions ||--o{ RolePermissions : "belongs to roles"
    Users ||--o{ AuditLogs : "actor"

    CustomerProfiles ||--o{ MeasurementProfiles : "owns garment profiles"
    MeasurementProfiles ||--o{ MeasurementEntries : "contains dimensions"
    MeasurementProfiles ||--o{ MeasurementHistory : "immutable snapshots"
    MeasurementProfiles ||--o{ MeasurementConfirmations : "verified and confirmed"
    StaffProfiles ||--o{ MeasurementConfirmations : "designer verified"
```

### 1.2 Catalogue, Services, Inventory & E-Commerce

```mermaid
erDiagram
    Categories ||--o{ Categories : "parent category"
    Categories ||--o{ Products : "categorizes"
    Products ||--o{ ProductVariants : "has variants"
    Products ||--o{ ProductImages : "has optimized images"
    Categories ||--o{ Services : "tailoring category"
    Services ||--o{ ServicePricing : "pricing tiers"
    Suppliers ||--o{ InventoryItems : "supplies"
    Products ||--o| InventoryItems : "tracks ready-made or fabric"
    InventoryItems ||--o{ InventoryVariants : "stock variants"
    ProductVariants ||--o| InventoryVariants : "1-to-1 stock link"
    InventoryVariants ||--o{ StockMovements : "ledger movements"
    InventoryVariants ||--o{ MaterialReservations : "order reservations"
    InventoryVariants ||--o{ InventoryAdjustments : "manual corrections"

    CustomerProfiles ||--o| Carts : "active cart"
    Carts ||--o{ CartItems : "items"
    CustomerProfiles ||--o| Wishlists : "wishlist"
    Wishlists ||--o{ WishlistItems : "saved products"
    Coupons ||--o{ CouponUsage : "redeemed"
```

### 1.3 Custom Design Studio, Quotations, Appointments, Orders, Payments & Pickup

```mermaid
erDiagram
    CustomerProfiles ||--o{ DesignRequests : "submits bespoke request"
    StaffProfiles ||--o{ DesignRequests : "assigned designer"
    DesignRequests ||--o{ DesignAttachments : "private sketches and photos"
    DesignRequests ||--o{ DesignComments : "designer-customer Q and A"
    DesignRequests ||--o{ DesignRequestHistory : "audit trail"
    DesignRequests ||--o{ Quotations : "receives itemized quotes"
    Quotations ||--o{ QuotationItems : "line items"
    Quotations ||--o{ QuotationApprovals : "approve reject revise"

    CustomerProfiles ||--o{ Appointments : "books consultation"
    StaffProfiles ||--o{ Appointments : "assigned consultant"
    StaffProfiles ||--o{ StaffAvailability : "weekly schedule"
    AvailabilitySlots ||--o{ Appointments : "slot reservation"

    CustomerProfiles ||--o{ Orders : "places order"
    Quotations ||--o| Orders : "converts to order"
    Orders ||--o{ OrderItems : "line items"
    Orders ||--o{ OrderStatusHistory : "17-state history"
    Orders ||--o{ ProductionAssignments : "assigned tailor or designer"
    Orders ||--o| PickupRecords : "in-store pickup verification"
    Orders ||--o{ MaterialReservations : "locks inventory"

    Orders ||--o{ Payments : "payment summary"
    Payments ||--o{ PaymentTransactions : "gateway attempts"
    PaymentWebhookEvents ||--o{ PaymentTransactions : "idempotent webhook ref"
    Payments ||--o{ Refunds : "authorized refunds"
```

---

## 2. Complete SQL Server Table Specifications (57 Tables)

### Domain A: Authentication, Users, Staff & RBAC (10 Tables)

1. **`dbo.Users`**
   - `UserId BIGINT IDENTITY(1,1) PRIMARY KEY`
   - `PublicId UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() UNIQUE`
   - `UserType VARCHAR(20) NOT NULL CHECK (UserType IN ('CUSTOMER', 'STAFF'))`
   - `Email NVARCHAR(254) NULL` (Filtered `UNIQUE` index `WHERE Email IS NOT NULL`)
   - `EmailVerified BIT NOT NULL DEFAULT 0`
   - `MobileE164 VARCHAR(20) NULL` (Filtered `UNIQUE` index `WHERE MobileE164 IS NOT NULL`)
   - `MobileVerified BIT NOT NULL DEFAULT 0`
   - `PasswordHash NVARCHAR(512) NULL`
   - `PreferredLocale VARCHAR(5) NOT NULL DEFAULT 'en' CHECK (PreferredLocale IN ('en', 'hi'))`
   - `Status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE', 'LOCKED', 'DEACTIVATED', 'DELETED'))`
   - `FailedLoginAttempts INT NOT NULL DEFAULT 0`
   - `LockedUntilUtc DATETIME2(3) NULL`
   - `LastLoginAtUtc DATETIME2(3) NULL`
   - `ConsentAcceptedAtUtc DATETIME2(3) NULL`
   - `CreatedAtUtc DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()`
   - `UpdatedAtUtc DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()`

2. **`dbo.CustomerProfiles`**
   - `CustomerProfileId BIGINT IDENTITY(1,1) PRIMARY KEY`
   - `UserId BIGINT NOT NULL UNIQUE FOREIGN KEY REFERENCES dbo.Users(UserId)`
   - `FullName NVARCHAR(150) NOT NULL`
   - `PreferredCommunication VARCHAR(20) NOT NULL DEFAULT 'WHATSAPP' CHECK (PreferredCommunication IN ('WHATSAPP', 'SMS', 'EMAIL'))`
   - `Notes NVARCHAR(1000) NULL`
   - `CreatedAtUtc / UpdatedAtUtc DATETIME2(3)`

3. **`dbo.StaffProfiles`**
   - `StaffProfileId BIGINT IDENTITY(1,1) PRIMARY KEY`
   - `UserId BIGINT NOT NULL UNIQUE FOREIGN KEY REFERENCES dbo.Users(UserId)`
   - `EmployeeCode VARCHAR(30) NOT NULL UNIQUE`
   - `FullName NVARCHAR(150) NOT NULL`
   - `TitleEn NVARCHAR(100) NOT NULL`, `TitleHi NVARCHAR(100) NULL`
   - `Department VARCHAR(40) NOT NULL CHECK (Department IN ('MANAGEMENT', 'DESIGN', 'TAILORING', 'ACCOUNTS', 'OPERATIONS'))`
   - `MfaEnabled BIT NOT NULL DEFAULT 0`
   - `MfaSecretEncrypted NVARCHAR(512) NULL`
   - `IsActive BIT NOT NULL DEFAULT 1`
   - `CreatedAtUtc / UpdatedAtUtc DATETIME2(3)`

4. **`dbo.Roles`**
   - `RoleId INT IDENTITY(1,1) PRIMARY KEY`, `Code VARCHAR(40) NOT NULL UNIQUE`, `NameEn NVARCHAR(80) NOT NULL`, `NameHi NVARCHAR(80) NULL`, `IsSystemRole BIT NOT NULL DEFAULT 1`, `Description NVARCHAR(300) NULL`

5. **`dbo.Permissions`**
   - `PermissionId INT IDENTITY(1,1) PRIMARY KEY`, `Code VARCHAR(80) NOT NULL UNIQUE`, `Module VARCHAR(40) NOT NULL`, `Description NVARCHAR(250) NOT NULL`

6. **`dbo.RolePermissions`**
   - `RoleId INT NOT NULL FOREIGN KEY REFERENCES dbo.Roles(RoleId)`
   - `PermissionId INT NOT NULL FOREIGN KEY REFERENCES dbo.Permissions(PermissionId)`
   - `PRIMARY KEY (RoleId, PermissionId)`

7. **`dbo.UserRoles`**
   - `UserId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId)`
   - `RoleId INT NOT NULL FOREIGN KEY REFERENCES dbo.Roles(RoleId)`
   - `AssignedByUserId BIGINT NULL FOREIGN KEY REFERENCES dbo.Users(UserId)`
   - `AssignedAtUtc DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()`
   - `PRIMARY KEY (UserId, RoleId)`

8. **`dbo.Sessions`**
   - `SessionId UNIQUEIDENTIFIER NOT NULL PRIMARY KEY DEFAULT NEWID()`
   - `UserId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId)`
   - `TokenHash CHAR(64) NOT NULL UNIQUE` (SHA-256 hex of opaque session token)
   - `SessionScope VARCHAR(15) NOT NULL CHECK (SessionScope IN ('CUSTOMER', 'ADMIN'))`
   - `MfaVerified BIT NOT NULL DEFAULT 0`
   - `IpAddress VARCHAR(45) NULL`, `UserAgent NVARCHAR(500) NULL`
   - `ExpiresAtUtc DATETIME2(3) NOT NULL`, `RevokedAtUtc DATETIME2(3) NULL`, `CreatedAtUtc DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()`
   - Index: `IX_Sessions_User_Active (UserId, ExpiresAtUtc) WHERE RevokedAtUtc IS NULL`

9. **`dbo.AuthChallenges`** *(OTP, email verification & password recovery security)*
   - `ChallengeId BIGINT IDENTITY(1,1) PRIMARY KEY`
   - `UserId BIGINT NULL FOREIGN KEY REFERENCES dbo.Users(UserId)`
   - `Purpose VARCHAR(30) NOT NULL CHECK (Purpose IN ('LOGIN_OTP', 'REGISTER_OTP', 'EMAIL_VERIFY', 'ACCOUNT_RECOVERY'))`
   - `Identifier NVARCHAR(254) NOT NULL` (Mobile E.164 or normalized Email)
   - `CodeHash CHAR(64) NOT NULL` (HMAC-SHA256 with server secret — never plaintext OTP)
   - `Attempts INT NOT NULL DEFAULT 0 CHECK (Attempts <= MaxAttempts)`
   - `MaxAttempts INT NOT NULL DEFAULT 5`
   - `ResendCooldownUntilUtc DATETIME2(3) NOT NULL`
   - `ExpiresAtUtc DATETIME2(3) NOT NULL`
   - `ConsumedAtUtc DATETIME2(3) NULL`
   - `RequestIp VARCHAR(45) NULL`
   - `CreatedAtUtc DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()`

---

### Domain B: Customer Measurements (4 Tables)

10. **`dbo.MeasurementProfiles`**
    - `MeasurementProfileId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `CustomerProfileId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.CustomerProfiles(CustomerProfileId)`
    - `GarmentType VARCHAR(30) NOT NULL CHECK (GarmentType IN ('BLOUSE', 'LEHENGA', 'SALWAR_SUIT', 'KURTI', 'GOWN', 'OTHER'))`
    - `ProfileLabel NVARCHAR(100) NOT NULL` (e.g., `"Wedding Bridal Blouse"`)
    - `Unit VARCHAR(10) NOT NULL DEFAULT 'INCH' CHECK (Unit IN ('INCH', 'CM'))`
    - `CurrentVersion INT NOT NULL DEFAULT 1`
    - `Notes NVARCHAR(1000) NULL`
    - `MeasuredAtUtc DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()`
    - `IsArchived BIT NOT NULL DEFAULT 0`
    - `CreatedAtUtc / UpdatedAtUtc DATETIME2(3)`

11. **`dbo.MeasurementEntries`**
    - `MeasurementEntryId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `MeasurementProfileId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.MeasurementProfiles(MeasurementProfileId)`
    - `FieldKey VARCHAR(50) NOT NULL` (e.g., `bust`, `waist`, `shoulder`, `armhole`, `sleeve_length`, `lehenga_length`)
    - `FieldLabelEn NVARCHAR(80) NOT NULL`, `FieldLabelHi NVARCHAR(80) NULL`
    - `NumericValue DECIMAL(6, 2) NOT NULL CHECK (NumericValue > 0 AND NumericValue < 500)`
    - `Notes NVARCHAR(300) NULL`
    - `UNIQUE (MeasurementProfileId, FieldKey)`

12. **`dbo.MeasurementHistory`**
    - `MeasurementHistoryId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `MeasurementProfileId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.MeasurementProfiles(MeasurementProfileId)`
    - `VersionNumber INT NOT NULL`
    - `SnapshotJson NVARCHAR(MAX) NOT NULL` (Validated JSON via `CHECK (ISJSON(SnapshotJson) = 1)`)
    - `ChangeReason NVARCHAR(300) NULL`
    - `ChangedByUserId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId)`
    - `CreatedAtUtc DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()`
    - `UNIQUE (MeasurementProfileId, VersionNumber)`

13. **`dbo.MeasurementConfirmations`**
    - `MeasurementConfirmationId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `MeasurementProfileId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.MeasurementProfiles(MeasurementProfileId)`
    - `VersionNumber INT NOT NULL`
    - `DesignerVerifiedByStaffId BIGINT NULL FOREIGN KEY REFERENCES dbo.StaffProfiles(StaffProfileId)`
    - `DesignerVerifiedAtUtc DATETIME2(3) NULL`
    - `CustomerConfirmedByUserId BIGINT NULL FOREIGN KEY REFERENCES dbo.Users(UserId)`
    - `CustomerConfirmedAtUtc DATETIME2(3) NULL`
    - `Remarks NVARCHAR(500) NULL`

---

### Domain C: Products, Categories, Services & Suppliers (7 Tables)

14. **`dbo.Categories`**
    - `CategoryId INT IDENTITY(1,1) PRIMARY KEY`
    - `ParentCategoryId INT NULL FOREIGN KEY REFERENCES dbo.Categories(CategoryId)`
    - `Slug VARCHAR(120) NOT NULL UNIQUE`
    - `CategoryType VARCHAR(20) NOT NULL CHECK (CategoryType IN ('GARMENT', 'FABRIC', 'SERVICE'))`
    - `NameEn NVARCHAR(120) NOT NULL`, `NameHi NVARCHAR(120) NOT NULL`
    - `DescriptionEn NVARCHAR(1000) NULL`, `DescriptionHi NVARCHAR(1000) NULL`
    - `SeoTitleEn NVARCHAR(160) NULL`, `SeoTitleHi NVARCHAR(160) NULL`
    - `SeoDescriptionEn NVARCHAR(320) NULL`, `SeoDescriptionHi NVARCHAR(320) NULL`
    - `HeroImageUrl NVARCHAR(500) NULL`
    - `DisplayOrder INT NOT NULL DEFAULT 0`, `IsActive BIT NOT NULL DEFAULT 1`

15. **`dbo.Products`**
    - `ProductId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `CategoryId INT NOT NULL FOREIGN KEY REFERENCES dbo.Categories(CategoryId)`
    - `ProductType VARCHAR(20) NOT NULL CHECK (ProductType IN ('READY_MADE', 'DESIGNER_OUTFIT', 'FABRIC_MATERIAL'))`
    - `Slug VARCHAR(160) NOT NULL UNIQUE`
    - `SkuPrefix VARCHAR(40) NOT NULL UNIQUE`
    - `NameEn NVARCHAR(200) NOT NULL`, `NameHi NVARCHAR(200) NOT NULL`
    - `ShortDescriptionEn NVARCHAR(400) NULL`, `ShortDescriptionHi NVARCHAR(400) NULL`
    - `DescriptionEn NVARCHAR(MAX) NOT NULL`, `DescriptionHi NVARCHAR(MAX) NOT NULL`
    - `FabricEn NVARCHAR(150) NULL`, `FabricHi NVARCHAR(150) NULL`
    - `CareInstructionsEn NVARCHAR(1000) NULL`, `CareInstructionsHi NVARCHAR(1000) NULL`
    - `CustomizationInfoEn NVARCHAR(1000) NULL`, `CustomizationInfoHi NVARCHAR(1000) NULL`
    - `IsCustomizable BIT NOT NULL DEFAULT 0`
    - `StartingPrice DECIMAL(12, 2) NOT NULL CHECK (StartingPrice >= 0)`
    - `TaxRatePercent DECIMAL(5, 2) NOT NULL DEFAULT 5.00 CHECK (TaxRatePercent >= 0 AND TaxRatePercent <= 28)`
    - `HsnCode VARCHAR(16) NULL`
    - `SeoTitleEn NVARCHAR(160) NULL`, `SeoTitleHi NVARCHAR(160) NULL`
    - `SeoDescriptionEn NVARCHAR(320) NULL`, `SeoDescriptionHi NVARCHAR(320) NULL`
    - `IsFeatured BIT NOT NULL DEFAULT 0`
    - `Status VARCHAR(20) NOT NULL DEFAULT 'DRAFT' CHECK (Status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED'))`
    - `CreatedAtUtc / UpdatedAtUtc DATETIME2(3)`
    - Indexes: `IX_Products_Catalog_Filter (CategoryId, Status, IsFeatured, StartingPrice)`

16. **`dbo.ProductVariants`**
    - `ProductVariantId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `ProductId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Products(ProductId)`
    - `Sku VARCHAR(60) NOT NULL UNIQUE`
    - `SizeCode VARCHAR(30) NULL` (`XS`, `S`, `M`, `L`, `XL`, `FREE`, `CUSTOM`, `PER_METER`)
    - `ColorNameEn NVARCHAR(60) NOT NULL`, `ColorNameHi NVARCHAR(60) NULL`, `ColorHex CHAR(7) NULL`
    - `Unit VARCHAR(20) NOT NULL DEFAULT 'PIECE' CHECK (Unit IN ('PIECE', 'METER', 'ROLL', 'SET'))`
    - `MinOrderQuantity DECIMAL(12, 3) NOT NULL DEFAULT 1.000 CHECK (MinOrderQuantity > 0)`
    - `StepQuantity DECIMAL(12, 3) NOT NULL DEFAULT 1.000 CHECK (StepQuantity > 0)`
    - `SellingPrice DECIMAL(12, 2) NOT NULL CHECK (SellingPrice >= 0)`
    - `DiscountPrice DECIMAL(12, 2) NULL CHECK (DiscountPrice IS NULL OR DiscountPrice >= 0)`
    - `CHECK (DiscountPrice IS NULL OR DiscountPrice <= SellingPrice)`
    - `IsActive BIT NOT NULL DEFAULT 1`

17. **`dbo.ProductImages`**
    - `ProductImageId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `ProductId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Products(ProductId)`
    - `ProductVariantId BIGINT NULL FOREIGN KEY REFERENCES dbo.ProductVariants(ProductVariantId)`
    - `ThumbnailUrl NVARCHAR(500) NOT NULL`
    - `CardUrl NVARCHAR(500) NOT NULL`
    - `DetailUrl NVARCHAR(500) NOT NULL`
    - `Width INT NOT NULL`, `Height INT NOT NULL`
    - `AltTextEn NVARCHAR(250) NOT NULL`, `AltTextHi NVARCHAR(250) NULL`
    - `IsPrimary BIT NOT NULL DEFAULT 0`, `DisplayOrder INT NOT NULL DEFAULT 0`

18. **`dbo.Services`**
    - `ServiceId INT IDENTITY(1,1) PRIMARY KEY`
    - `CategoryId INT NOT NULL FOREIGN KEY REFERENCES dbo.Categories(CategoryId)`
    - `Slug VARCHAR(120) NOT NULL UNIQUE`
    - `ServiceGroup VARCHAR(30) NOT NULL CHECK (ServiceGroup IN ('TAILORING', 'CUSTOM_OUTFIT', 'ALTERATION', 'REPAIR'))`
    - `PricingMode VARCHAR(25) NOT NULL CHECK (PricingMode IN ('FIXED', 'STARTING_FROM', 'CUSTOM_QUOTATION'))`
    - `NameEn NVARCHAR(150) NOT NULL`, `NameHi NVARCHAR(150) NOT NULL`
    - `DescriptionEn NVARCHAR(2000) NOT NULL`, `DescriptionHi NVARCHAR(2000) NOT NULL`
    - `EstimatedDaysMin INT NOT NULL DEFAULT 3`, `EstimatedDaysMax INT NOT NULL DEFAULT 14`
    - `IsActive BIT NOT NULL DEFAULT 1`

19. **`dbo.ServicePricing`**
    - `ServicePricingId INT IDENTITY(1,1) PRIMARY KEY`
    - `ServiceId INT NOT NULL FOREIGN KEY REFERENCES dbo.Services(ServiceId)`
    - `TierCode VARCHAR(40) NOT NULL`, `TierLabelEn NVARCHAR(120) NOT NULL`, `TierLabelHi NVARCHAR(120) NULL`
    - `BasePrice DECIMAL(12, 2) NULL` (`NULL` mandatory when `PricingMode = 'CUSTOM_QUOTATION'`)
    - `TaxRatePercent DECIMAL(5, 2) NOT NULL DEFAULT 5.00`
    - `SacCode VARCHAR(16) NULL`
    - `IsActive BIT NOT NULL DEFAULT 1`

20. **`dbo.Suppliers`**
    - `SupplierId INT IDENTITY(1,1) PRIMARY KEY`
    - `SupplierCode VARCHAR(40) NOT NULL UNIQUE`
    - `CompanyName NVARCHAR(180) NOT NULL`, `ContactPerson NVARCHAR(120) NULL`
    - `Phone VARCHAR(25) NULL`, `Email NVARCHAR(254) NULL`, `Address NVARCHAR(500) NULL`
    - `GstNumber VARCHAR(20) NULL`, `Notes NVARCHAR(1000) NULL`, `IsActive BIT NOT NULL DEFAULT 1`

---

### Domain D: Custom Design Studio & Quotations (7 Tables)

21. **`dbo.DesignRequests`**
    - `DesignRequestId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `RequestCode VARCHAR(30) NOT NULL UNIQUE` (e.g., `DR-2026-000142`)
    - `CustomerProfileId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.CustomerProfiles(CustomerProfileId)`
    - `AssignedDesignerStaffId BIGINT NULL FOREIGN KEY REFERENCES dbo.StaffProfiles(StaffProfileId)`
    - `MeasurementProfileId BIGINT NULL FOREIGN KEY REFERENCES dbo.MeasurementProfiles(MeasurementProfileId)`
    - `GarmentCategory NVARCHAR(80) NOT NULL`, `OutfitStyle NVARCHAR(100) NULL`, `Occasion NVARCHAR(100) NULL`
    - `PreferredFabric NVARCHAR(150) NULL`, `PreferredColor NVARCHAR(100) NULL`
    - `EmbroideryPreference NVARCHAR(200) NULL`, `EmbellishmentPreference NVARCHAR(200) NULL`
    - `DesignPreferencesJson NVARCHAR(MAX) NULL CHECK (DesignPreferencesJson IS NULL OR ISJSON(DesignPreferencesJson) = 1)`
    - `BudgetMin DECIMAL(12, 2) NULL`, `BudgetMax DECIMAL(12, 2) NULL`
    - `EventDate DATE NULL`, `TargetCompletionDate DATE NULL`
    - `SpecialInstructions NVARCHAR(2000) NULL`
    - `Status VARCHAR(35) NOT NULL CHECK (Status IN ('SUBMITTED', 'UNDER_REVIEW', 'QUESTIONS_ASKED', 'PROPOSAL_SHARED', 'QUOTED', 'APPROVED', 'REJECTED', 'REVISION_REQUESTED', 'CONVERTED_TO_ORDER', 'CANCELLED'))`
    - `CreatedAtUtc / UpdatedAtUtc DATETIME2(3)`

22. **`dbo.DesignAttachments`** *(Strict Private Media Access Control)*
    - `DesignAttachmentId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `DesignRequestId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.DesignRequests(DesignRequestId)`
    - `UploadedByUserId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId)`
    - `Visibility VARCHAR(20) NOT NULL DEFAULT 'PRIVATE' CHECK (Visibility IN ('PRIVATE', 'CUSTOMER_DESIGNER'))`
    - `AttachmentKind VARCHAR(30) NOT NULL CHECK (AttachmentKind IN ('CUSTOMER_REFERENCE', 'CUSTOMER_SKETCH', 'DESIGNER_PROPOSAL', 'FABRIC_SWATCH'))`
    - `StorageProvider VARCHAR(20) NOT NULL`, `StorageKey NVARCHAR(500) NOT NULL UNIQUE`
    - `OriginalFileNameSanitized NVARCHAR(255) NOT NULL`, `MimeType VARCHAR(100) NOT NULL`, `FileSizeBytes BIGINT NOT NULL`
    - `Sha256Checksum CHAR(64) NOT NULL`, `ScanStatus VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (ScanStatus IN ('PENDING', 'CLEAN', 'QUARANTINED'))`
    - `CreatedAtUtc DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()`

23. **`dbo.DesignComments`**
    - `DesignCommentId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `DesignRequestId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.DesignRequests(DesignRequestId)`
    - `AuthorUserId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId)`
    - `Body NVARCHAR(2000) NOT NULL`
    - `IsInternalNote BIT NOT NULL DEFAULT 0` (Hidden from customer if `1`)
    - `CreatedAtUtc DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()`

24. **`dbo.DesignRequestHistory`**
    - `HistoryId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `DesignRequestId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.DesignRequests(DesignRequestId)`
    - `FromStatus VARCHAR(35) NULL`, `ToStatus VARCHAR(35) NOT NULL`, `ActorUserId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId)`, `Note NVARCHAR(500) NULL`, `CreatedAtUtc DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()`

25. **`dbo.Quotations`**
    - `QuotationId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `QuotationCode VARCHAR(30) NOT NULL UNIQUE` (e.g. `QT-2026-000089`)
    - `DesignRequestId BIGINT NULL FOREIGN KEY REFERENCES dbo.DesignRequests(DesignRequestId)`
    - `CustomerProfileId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.CustomerProfiles(CustomerProfileId)`
    - `PreparedByStaffId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.StaffProfiles(StaffProfileId)`
    - `VersionNumber INT NOT NULL DEFAULT 1`
    - `SubtotalAmount DECIMAL(12, 2) NOT NULL CHECK (SubtotalAmount >= 0)`
    - `DiscountAmount DECIMAL(12, 2) NOT NULL DEFAULT 0 CHECK (DiscountAmount >= 0)`
    - `TaxAmount DECIMAL(12, 2) NOT NULL DEFAULT 0 CHECK (TaxAmount >= 0)`
    - `TotalAmount DECIMAL(12, 2) NOT NULL CHECK (TotalAmount >= 0)`
    - `AdvancePercentage DECIMAL(5, 2) NOT NULL DEFAULT 15.00 CHECK (AdvancePercentage > 0 AND AdvancePercentage <= 100)`
    - `RequiredAdvanceAmount DECIMAL(12, 2) NOT NULL CHECK (RequiredAdvanceAmount >= 0)`
    - `EstimatedDeliveryDays INT NOT NULL CHECK (EstimatedDeliveryDays > 0)`
    - `ValidUntilUtc DATETIME2(3) NOT NULL`
    - `TermsSnapshot NVARCHAR(2000) NOT NULL`
    - `Status VARCHAR(25) NOT NULL CHECK (Status IN ('DRAFT', 'SENT', 'APPROVED', 'REJECTED', 'REVISION_REQUESTED', 'EXPIRED', 'CONVERTED'))`
    - `CreatedAtUtc / UpdatedAtUtc DATETIME2(3)`

26. **`dbo.QuotationItems`**
    - `QuotationItemId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `QuotationId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Quotations(QuotationId)`
    - `ItemType VARCHAR(25) NOT NULL CHECK (ItemType IN ('STITCHING', 'FABRIC', 'EMBROIDERY', 'EMBELLISHMENT', 'ACCESSORY', 'ALTERATION', 'OTHER'))`
    - `TitleEn NVARCHAR(200) NOT NULL`, `TitleHi NVARCHAR(200) NULL`
    - `Description NVARCHAR(1000) NULL`
    - `Quantity DECIMAL(12, 3) NOT NULL CHECK (Quantity > 0)`, `Unit VARCHAR(20) NOT NULL`
    - `UnitPrice DECIMAL(12, 2) NOT NULL CHECK (UnitPrice >= 0)`
    - `TaxRatePercent DECIMAL(5, 2) NOT NULL DEFAULT 5.00`
    - `TaxAmount DECIMAL(12, 2) NOT NULL DEFAULT 0`
    - `LineTotal DECIMAL(12, 2) NOT NULL CHECK (LineTotal >= 0)`

27. **`dbo.QuotationApprovals`**
    - `QuotationApprovalId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `QuotationId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Quotations(QuotationId)`
    - `CustomerUserId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId)`
    - `Decision VARCHAR(25) NOT NULL CHECK (Decision IN ('APPROVED', 'REJECTED', 'REVISION_REQUESTED'))`
    - `CustomerRemarks NVARCHAR(1000) NULL`
    - `AcceptedAdvanceTerms BIT NOT NULL DEFAULT 0`
    - `IpAddress VARCHAR(45) NULL`, `DecidedAtUtc DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()`

---

### Domain E: Appointments & Double-Booking Safeguards (5 Tables)

28. **`dbo.BusinessHours`**
    - `BusinessHourId INT IDENTITY(1,1) PRIMARY KEY`, `DayOfWeek TINYINT NOT NULL UNIQUE CHECK (DayOfWeek BETWEEN 0 AND 6)`, `IsClosed BIT NOT NULL DEFAULT 0`, `OpenTime TIME(0) NULL`, `CloseTime TIME(0) NULL`, `SlotDurationMinutes INT NOT NULL DEFAULT 45 CHECK (SlotDurationMinutes BETWEEN 15 AND 180)`

29. **`dbo.Holidays`**
    - `HolidayId INT IDENTITY(1,1) PRIMARY KEY`, `HolidayDate DATE NOT NULL UNIQUE`, `TitleEn NVARCHAR(120) NOT NULL`, `TitleHi NVARCHAR(120) NULL`, `IsFullDayClosed BIT NOT NULL DEFAULT 1`

30. **`dbo.StaffAvailability`**
    - `StaffAvailabilityId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `StaffProfileId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.StaffProfiles(StaffProfileId)`
    - `DayOfWeek TINYINT NOT NULL CHECK (DayOfWeek BETWEEN 0 AND 6)`
    - `StartTime TIME(0) NOT NULL`, `EndTime TIME(0) NOT NULL`, `SupportsInStore BIT NOT NULL DEFAULT 1`, `SupportsVideo BIT NOT NULL DEFAULT 1`
    - `CHECK (EndTime > StartTime)`

31. **`dbo.AvailabilitySlots`** *(Concurrency Gatekeeper Table)*
    - `AvailabilitySlotId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `SlotDate DATE NOT NULL`, `StartTime TIME(0) NOT NULL`, `EndTime TIME(0) NOT NULL`
    - `ConsultationMode VARCHAR(15) NOT NULL CHECK (ConsultationMode IN ('IN_STORE', 'VIDEO'))`
    - `StaffProfileId BIGINT NULL FOREIGN KEY REFERENCES dbo.StaffProfiles(StaffProfileId)`
    - `MaxCapacity INT NOT NULL DEFAULT 1 CHECK (MaxCapacity >= 1)`
    - `BookedCount INT NOT NULL DEFAULT 0 CHECK (BookedCount >= 0)`
    - `IsBlocked BIT NOT NULL DEFAULT 0`
    - `RowVersion ROWVERSION NOT NULL`
    - `CONSTRAINT CK_AvailabilitySlots_NoOverbook CHECK (BookedCount <= MaxCapacity)`
    - Filtered Unique Index ensuring no duplicate slot per staff/mode/date/time.

32. **`dbo.Appointments`**
    - `AppointmentId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `AppointmentCode VARCHAR(30) NOT NULL UNIQUE` (e.g., `APT-2026-000210`)
    - `CustomerProfileId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.CustomerProfiles(CustomerProfileId)`
    - `AvailabilitySlotId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.AvailabilitySlots(AvailabilitySlotId)`
    - `AssignedStaffId BIGINT NULL FOREIGN KEY REFERENCES dbo.StaffProfiles(StaffProfileId)`
    - `ServiceId INT NULL FOREIGN KEY REFERENCES dbo.Services(ServiceId)`
    - `ConsultationMode VARCHAR(15) NOT NULL CHECK (ConsultationMode IN ('IN_STORE', 'VIDEO'))`
    - `AppointmentDate DATE NOT NULL`, `StartTime TIME(0) NOT NULL`, `EndTime TIME(0) NOT NULL`
    - `Status VARCHAR(25) NOT NULL CHECK (Status IN ('PENDING', 'CONFIRMED', 'RESCHEDULED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'))`
    - `VideoProvider VARCHAR(30) NULL`, `MeetingJoinUrl NVARCHAR(500) NULL`, `MeetingExternalId NVARCHAR(120) NULL`
    - `CustomerNotes NVARCHAR(1000) NULL`, `StaffNotes NVARCHAR(1000) NULL`
    - `CreatedAtUtc / UpdatedAtUtc DATETIME2(3)`
    - **Database Double-Booking Prevention:** Filtered unique index `UX_Appointments_StaffSlotActive ON dbo.Appointments (AssignedStaffId, AppointmentDate, StartTime) WHERE AssignedStaffId IS NOT NULL AND Status IN ('PENDING', 'CONFIRMED', 'RESCHEDULED')` PLUS `CK_AvailabilitySlots_NoOverbook` checked under `SERIALIZABLE` / `UPDLOCK, HOLDLOCK`.

---

### Domain F: Orders, Production & In-Store Pickup (5 Tables)

33. **`dbo.Orders`**
    - `OrderId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `OrderNumber VARCHAR(30) NOT NULL UNIQUE` (e.g., `ORD-2026-000501`)
    - `CustomerProfileId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.CustomerProfiles(CustomerProfileId)`
    - `QuotationId BIGINT NULL FOREIGN KEY REFERENCES dbo.Quotations(QuotationId)` (Filtered `UNIQUE WHERE QuotationId IS NOT NULL`)
    - `OrderChannel VARCHAR(25) NOT NULL CHECK (OrderChannel IN ('READY_MADE_CART', 'FABRIC_CART', 'QUOTATION_CUSTOM', 'SERVICE_BOOKING'))`
    - `FulfillmentMethod VARCHAR(20) NOT NULL DEFAULT 'IN_STORE_PICKUP' CHECK (FulfillmentMethod = 'IN_STORE_PICKUP')` *(strictly pickup only)*
    - `Status VARCHAR(35) NOT NULL CHECK (Status IN ('ORDER_RECEIVED', 'AWAITING_APPROVAL', 'AWAITING_ADVANCE', 'PAYMENT_VERIFICATION', 'DESIGN_REVIEW', 'DESIGN_APPROVED', 'MATERIAL_PREPARATION', 'STITCHING_IN_PROGRESS', 'QUALITY_CHECK', 'READY_FOR_PICKUP', 'PICKED_UP', 'COMPLETED', 'ON_HOLD', 'CANCELLATION_REQUESTED', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED'))`
    - `SubtotalAmount DECIMAL(12, 2) NOT NULL`, `DiscountAmount DECIMAL(12, 2) NOT NULL DEFAULT 0`, `TaxAmount DECIMAL(12, 2) NOT NULL DEFAULT 0`, `TotalAmount DECIMAL(12, 2) NOT NULL`
    - `AdvancePolicyPercent DECIMAL(5, 2) NOT NULL`, `RequiredAdvanceAmount DECIMAL(12, 2) NOT NULL`, `PaidAmount DECIMAL(12, 2) NOT NULL DEFAULT 0`
    - `RemainingBalance AS (TotalAmount - PaidAmount) PERSISTED`
    - `CouponId INT NULL FOREIGN KEY REFERENCES dbo.Coupons(CouponId)`
    - `CancellationReason NVARCHAR(500) NULL`, `CancelledByRole VARCHAR(20) NULL CHECK (CancelledByRole IS NULL OR CancelledByRole IN ('CUSTOMER', 'BOUTIQUE'))`
    - `ExpectedReadyDate DATE NULL`
    - `CreatedAtUtc / UpdatedAtUtc DATETIME2(3)`
    - Indexes: `IX_Orders_Customer_Created (CustomerProfileId, CreatedAtUtc DESC)`, `IX_Orders_Status_Created (Status, CreatedAtUtc DESC)`

34. **`dbo.OrderItems`**
    - `OrderItemId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `OrderId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Orders(OrderId)`
    - `ItemSourceType VARCHAR(25) NOT NULL CHECK (ItemSourceType IN ('PRODUCT_VARIANT', 'SERVICE', 'QUOTATION_ITEM'))`
    - `ProductVariantId BIGINT NULL FOREIGN KEY REFERENCES dbo.ProductVariants(ProductVariantId)`
    - `ServiceId INT NULL FOREIGN KEY REFERENCES dbo.Services(ServiceId)`
    - `MeasurementProfileId BIGINT NULL FOREIGN KEY REFERENCES dbo.MeasurementProfiles(MeasurementProfileId)`
    - `TitleEn NVARCHAR(200) NOT NULL`, `TitleHi NVARCHAR(200) NULL`, `SkuSnapshot VARCHAR(60) NULL`
    - `Quantity DECIMAL(12, 3) NOT NULL CHECK (Quantity > 0)`, `Unit VARCHAR(20) NOT NULL`
    - `UnitPrice DECIMAL(12, 2) NOT NULL`, `TaxRatePercent DECIMAL(5, 2) NOT NULL`, `TaxAmount DECIMAL(12, 2) NOT NULL`, `LineTotal DECIMAL(12, 2) NOT NULL`
    - `CustomizationNotes NVARCHAR(1000) NULL`

35. **`dbo.OrderStatusHistory`**
    - `OrderStatusHistoryId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `OrderId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Orders(OrderId)`
    - `FromStatus VARCHAR(35) NULL`, `ToStatus VARCHAR(35) NOT NULL`
    - `ChangedByUserId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId)`
    - `Remarks NVARCHAR(500) NULL`, `CreatedAtUtc DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()`

36. **`dbo.ProductionAssignments`**
    - `ProductionAssignmentId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `OrderId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Orders(OrderId)`
    - `OrderItemId BIGINT NULL FOREIGN KEY REFERENCES dbo.OrderItems(OrderItemId)`
    - `AssignedStaffId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.StaffProfiles(StaffProfileId)`
    - `Stage VARCHAR(35) NOT NULL CHECK (Stage IN ('DESIGN_REVIEW', 'MATERIAL_PREP', 'CUTTING', 'STITCHING', 'EMBROIDERY', 'FINISHING', 'QUALITY_CHECK'))`
    - `Status VARCHAR(25) NOT NULL CHECK (Status IN ('ASSIGNED', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED'))`
    - `DueDate DATE NULL`, `Notes NVARCHAR(1000) NULL`, `CompletedAtUtc DATETIME2(3) NULL`

37. **`dbo.PickupRecords`**
    - `PickupRecordId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `OrderId BIGINT NOT NULL UNIQUE FOREIGN KEY REFERENCES dbo.Orders(OrderId)`
    - `PickupReference VARCHAR(30) NOT NULL UNIQUE` (e.g. `PKP-849201`)
    - `PickupCodeHash CHAR(64) NOT NULL` (Verification PIN handed to customer)
    - `ScheduledCollectionDate DATE NULL`
    - `AuthorizedPersonName NVARCHAR(150) NULL`, `AuthorizedPersonPhone VARCHAR(20) NULL`
    - `PickupInstructions NVARCHAR(1000) NULL`
    - `BalanceSettledAtPickup BIT NOT NULL DEFAULT 0`
    - `VerifiedByStaffId BIGINT NULL FOREIGN KEY REFERENCES dbo.StaffProfiles(StaffProfileId)`
    - `PickedUpAtUtc DATETIME2(3) NULL`
    - `DigitalReceiptNumber VARCHAR(40) NULL UNIQUE`

---

### Domain G: Payments, Transactions, Webhooks & Refunds (4 Tables)

38. **`dbo.Payments`**
    - `PaymentId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `OrderId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Orders(OrderId)`
    - `PaymentPurpose VARCHAR(25) NOT NULL CHECK (PaymentPurpose IN ('ADVANCE', 'REMAINING_BALANCE', 'FULL_PAYMENT'))`
    - `Gateway VARCHAR(30) NOT NULL DEFAULT 'RAZORPAY'`
    - `Currency CHAR(3) NOT NULL DEFAULT 'INR'`
    - `ExpectedAmount DECIMAL(12, 2) NOT NULL CHECK (ExpectedAmount > 0)`
    - `PaidAmount DECIMAL(12, 2) NOT NULL DEFAULT 0 CHECK (PaidAmount >= 0)`
    - `Status VARCHAR(25) NOT NULL CHECK (Status IN ('CREATED', 'PENDING', 'CAPTURED', 'FAILED', 'PARTIALLY_REFUNDED', 'REFUNDED'))`
    - `IdempotencyKey VARCHAR(100) NOT NULL UNIQUE`
    - `CreatedAtUtc / UpdatedAtUtc DATETIME2(3)`

39. **`dbo.PaymentTransactions`**
    - `PaymentTransactionId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `PaymentId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Payments(PaymentId)`
    - `GatewayOrderId VARCHAR(100) NULL` (Razorpay `order_...`, unique filtered)
    - `GatewayPaymentId VARCHAR(100) NULL` (Razorpay `pay_...`, unique filtered `WHERE GatewayPaymentId IS NOT NULL` — prevents duplicate processing!)
    - `Method VARCHAR(40) NULL` (`upi`, `card`, `netbanking`, `cash_in_store`)
    - `Amount DECIMAL(12, 2) NOT NULL CHECK (Amount > 0)`
    - `SignatureVerified BIT NOT NULL DEFAULT 0`
    - `Status VARCHAR(25) NOT NULL CHECK (Status IN ('CREATED', 'AUTHORIZED', 'CAPTURED', 'FAILED'))`
    - `GatewayPayloadSanitized NVARCHAR(MAX) NULL CHECK (GatewayPayloadSanitized IS NULL OR ISJSON(GatewayPayloadSanitized) = 1)` *(never stores card PAN/CVV)*
    - `CreatedAtUtc DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()`

40. **`dbo.PaymentWebhookEvents`**
    - `WebhookEventId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `Gateway VARCHAR(30) NOT NULL DEFAULT 'RAZORPAY'`
    - `ExternalEventId VARCHAR(120) NOT NULL UNIQUE` (`x-razorpay-event-id` — idempotency lock!)
    - `EventType VARCHAR(80) NOT NULL`
    - `SignatureValid BIT NOT NULL`
    - `ProcessingStatus VARCHAR(25) NOT NULL CHECK (ProcessingStatus IN ('RECEIVED', 'PROCESSED', 'DUPLICATE', 'FAILED'))`
    - `PayloadJson NVARCHAR(MAX) NOT NULL`
    - `ReceivedAtUtc DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()`, `ProcessedAtUtc DATETIME2(3) NULL`

41. **`dbo.Refunds`**
    - `RefundId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `PaymentId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Payments(PaymentId)`
    - `OrderId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Orders(OrderId)`
    - `RequestedByUserId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId)`
    - `ApprovedByStaffId BIGINT NULL FOREIGN KEY REFERENCES dbo.StaffProfiles(StaffProfileId)`
    - `RefundAmount DECIMAL(12, 2) NOT NULL CHECK (RefundAmount > 0)`
    - `ReasonCode VARCHAR(40) NOT NULL CHECK (ReasonCode IN ('BOUTIQUE_CANCELLATION', 'LEGAL_EXCEPTION', 'DUPLICATE_CAPTURE', 'QUALITY_REMEDY', 'OTHER'))`
    - `ReasonNotes NVARCHAR(1000) NOT NULL`
    - `GatewayRefundId VARCHAR(100) NULL`
    - `Status VARCHAR(25) NOT NULL CHECK (Status IN ('PENDING_APPROVAL', 'APPROVED', 'PROCESSING', 'REFUNDED', 'REJECTED', 'FAILED'))`
    - `CreatedAtUtc / UpdatedAtUtc DATETIME2(3)`

---

### Domain H: Inventory, Reservations & Stock Ledger (5 Tables)

42. **`dbo.InventoryItems`**
    - `InventoryItemId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `ItemType VARCHAR(20) NOT NULL CHECK (ItemType IN ('READY_MADE', 'FABRIC', 'MATERIAL'))`
    - `ProductId BIGINT NULL FOREIGN KEY REFERENCES dbo.Products(ProductId)`
    - `SupplierId INT NULL FOREIGN KEY REFERENCES dbo.Suppliers(SupplierId)`
    - `Sku VARCHAR(60) NOT NULL UNIQUE`
    - `NameEn NVARCHAR(200) NOT NULL`, `NameHi NVARCHAR(200) NULL`
    - `MaterialType NVARCHAR(80) NULL` (Silk, Zari, Thread, Lining)
    - `Unit VARCHAR(20) NOT NULL CHECK (Unit IN ('PIECE', 'METER', 'ROLL', 'PACK', 'SET'))`
    - `ReorderThreshold DECIMAL(12, 3) NOT NULL DEFAULT 5.000 CHECK (ReorderThreshold >= 0)`
    - `IsActive BIT NOT NULL DEFAULT 1`

43. **`dbo.InventoryVariants`**
    - `InventoryVariantId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `InventoryItemId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.InventoryItems(InventoryItemId)`
    - `ProductVariantId BIGINT NULL FOREIGN KEY REFERENCES dbo.ProductVariants(ProductVariantId)` (Filtered `UNIQUE WHERE ProductVariantId IS NOT NULL`)
    - `VariantCode VARCHAR(60) NOT NULL UNIQUE`
    - `ColorNameEn NVARCHAR(60) NULL`, `SizeLabel NVARCHAR(30) NULL`
    - `UnitCost DECIMAL(12, 2) NOT NULL CHECK (UnitCost >= 0)`
    - `SellingPrice DECIMAL(12, 2) NULL CHECK (SellingPrice IS NULL OR SellingPrice >= 0)`
    - `OnHandQuantity DECIMAL(12, 3) NOT NULL DEFAULT 0 CHECK (OnHandQuantity >= 0)`
    - `ReservedQuantity DECIMAL(12, 3) NOT NULL DEFAULT 0 CHECK (ReservedQuantity >= 0)`
    - `AvailableQuantity AS (OnHandQuantity - ReservedQuantity) PERSISTED`
    - `RowVersion ROWVERSION NOT NULL`
    - `CONSTRAINT CK_InventoryVariants_NoNegativeAvailable CHECK (OnHandQuantity >= ReservedQuantity)`

44. **`dbo.StockMovements`** *(Immutable Stock Ledger)*
    - `StockMovementId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `InventoryVariantId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.InventoryVariants(InventoryVariantId)`
    - `MovementType VARCHAR(30) NOT NULL CHECK (MovementType IN ('OPENING', 'PURCHASE_IN', 'RESERVE', 'RELEASE', 'SALE_DEDUCT', 'PRODUCTION_CONSUME', 'RETURN_IN', 'ADJUSTMENT'))`
    - `QuantityDelta DECIMAL(12, 3) NOT NULL`
    - `ReferenceType VARCHAR(30) NULL`, `ReferenceId BIGINT NULL`
    - `PerformedByUserId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId)`
    - `Notes NVARCHAR(500) NULL`, `CreatedAtUtc DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()`

45. **`dbo.MaterialReservations`**
    - `MaterialReservationId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `InventoryVariantId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.InventoryVariants(InventoryVariantId)`
    - `OrderId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.Orders(OrderId)`
    - `OrderItemId BIGINT NULL FOREIGN KEY REFERENCES dbo.OrderItems(OrderItemId)`
    - `ReservedQuantity DECIMAL(12, 3) NOT NULL CHECK (ReservedQuantity > 0)`
    - `Status VARCHAR(20) NOT NULL CHECK (Status IN ('RESERVED', 'CONSUMED', 'RELEASED', 'EXPIRED'))`
    - `ExpiresAtUtc DATETIME2(3) NULL`, `CreatedAtUtc / UpdatedAtUtc DATETIME2(3)`

46. **`dbo.InventoryAdjustments`**
    - `AdjustmentId BIGINT IDENTITY(1,1) PRIMARY KEY`
    - `InventoryVariantId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.InventoryVariants(InventoryVariantId)`
    - `AdjustedByStaffId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.StaffProfiles(StaffProfileId)`
    - `QuantityDelta DECIMAL(12, 3) NOT NULL`, `Reason NVARCHAR(500) NOT NULL`, `CreatedAtUtc DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()`

---

### Domain I: Carts, Wishlists & Coupons (6 Tables)

47. **`dbo.Carts`** — `CartId`, `CustomerProfileId` (unique nullable for signed-in), `GuestCartTokenHash` (filtered unique), `UpdatedAtUtc`.
48. **`dbo.CartItems`** — `CartItemId`, `CartId`, `ProductVariantId`, `Quantity DECIMAL(12,3) CHECK (Quantity > 0)`, `CustomizationNote NVARCHAR(500)`.
49. **`dbo.Wishlists`** — `WishlistId`, `CustomerProfileId` UNIQUE.
50. **`dbo.WishlistItems`** — `WishlistItemId`, `WishlistId`, `ProductId`, `UNIQUE (WishlistId, ProductId)`.
51. **`dbo.Coupons`** — `CouponId`, `Code VARCHAR(40) UNIQUE`, `DiscountType ('PERCENT' | 'FLAT')`, `DiscountValue DECIMAL(12,2)`, `MinOrderAmount DECIMAL(12,2)`, `MaxDiscountAmount DECIMAL(12,2) NULL`, `MaxTotalUses INT NULL`, `UsedCount INT DEFAULT 0`, `StartsAtUtc`, `ExpiresAtUtc`, `IsActive BIT`.
52. **`dbo.CouponUsage`** — `CouponUsageId`, `CouponId`, `CustomerProfileId`, `OrderId` UNIQUE, `DiscountApplied DECIMAL(12,2)`, `UsedAtUtc`.

---

### Domain J: Notifications, CMS, Media & Reviews (6 Tables)

53. **`dbo.Notifications`** — `NotificationId`, `UserId`, `Channel ('IN_APP'|'EMAIL'|'SMS'|'WHATSAPP')`, `TemplateCode`, `TitleEn`, `TitleHi`, `BodyEn`, `BodyHi`, `Status ('QUEUED'|'SENT'|'FAILED'|'READ')`, `RetryCount`, `NextRetryAtUtc`, `ProviderMessageId`, `ReadAtUtc`, `CreatedAtUtc`.
54. **`dbo.NotificationPreferences`** — `UserId` PK, `EmailEnabled`, `SmsEnabled`, `WhatsAppEnabled`, `MarketingOptIn`.
55. **`dbo.NotificationTemplates`** — `TemplateId`, `TemplateCode` UNIQUE, `Channel`, `SubjectEn`, `SubjectHi`, `BodyEn`, `BodyHi`, `IsActive`.
56. **`dbo.ContentPages`** — `ContentPageId`, `PageKey VARCHAR(80) UNIQUE` (`home`, `about-designer`, `faqs`, `privacy-policy`, `terms`, `cancellation-refund`), `TitleEn`, `TitleHi`, `BodyJsonEn`, `BodyJsonHi`, `SeoTitleEn`, `SeoTitleHi`, `SeoDescriptionEn`, `SeoDescriptionHi`, `IsPublished`, `UpdatedByStaffId`, `UpdatedAtUtc`.
57. **`dbo.MediaAssets`** — `MediaAssetId`, `Visibility ('PUBLIC'|'PRIVATE')`, `Folder`, `OriginalUrl`, `ThumbnailUrl`, `CardUrl`, `DetailUrl`, `MimeType`, `Width`, `Height`, `AltTextEn`, `AltTextHi`, `UploadedByUserId`, `CreatedAtUtc`.
58. **`dbo.Reviews`** — `ReviewId`, `CustomerProfileId`, `ProductId` nullable, `OrderId` nullable, `Rating TINYINT CHECK (Rating BETWEEN 1 AND 5)`, `Title NVARCHAR(150)`, `Body NVARCHAR(1500)`, `ModerationStatus ('PENDING'|'APPROVED'|'HIDDEN')`, `VerifiedPurchase BIT`, `CreatedAtUtc`.

---

### Domain K: Administration, Config, Audit & Migrations (4 Tables)

59. **`dbo.BusinessSettings`** — `SettingId INT PRIMARY KEY DEFAULT 1 CHECK (SettingId = 1)` (singleton pattern), `BrandNameEn`, `BrandNameHi`, `LogoUrl`, `TaglineEn`, `TaglineHi`, `AddressEn`, `AddressHi`, `City`, `Phone`, `WhatsAppNumber`, `SupportEmail`, `Gstin`, `Timezone ('Asia/Kolkata')`, `DefaultAdvancePercent DECIMAL(5,2) DEFAULT 15.00`, `ReadyMadeAdvancePercent DECIMAL(5,2) DEFAULT 25.00`, `FabricAdvancePercent DECIMAL(5,2) DEFAULT 25.00`, `GstMode ('INCLUSIVE'|'EXCLUSIVE') DEFAULT 'INCLUSIVE'`, `SocialLinksJson`, `AnnouncementBarEn`, `AnnouncementBarHi`, `UpdatedAtUtc`.
60. **`dbo.SystemConfiguration`** — `ConfigKey VARCHAR(100) PRIMARY KEY`, `ConfigValue NVARCHAR(2000)`, `IsSecret BIT`, `Description NVARCHAR(400)`, `UpdatedAtUtc`.
61. **`dbo.AuditLogs`** — `AuditLogId BIGINT IDENTITY(1,1) PRIMARY KEY`, `ActorUserId BIGINT NULL`, `ActorRole VARCHAR(40) NULL`, `Action VARCHAR(80) NOT NULL`, `EntityType VARCHAR(60) NOT NULL`, `EntityId NVARCHAR(80) NULL`, `BeforeJson NVARCHAR(MAX) NULL`, `AfterJson NVARCHAR(MAX) NULL`, `IpAddress VARCHAR(45) NULL`, `CorrelationId UNIQUEIDENTIFIER NULL`, `CreatedAtUtc DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()`.
62. **`dbo.SchemaMigrations`** — `MigrationId VARCHAR(100) PRIMARY KEY`, `Checksum CHAR(64) NOT NULL`, `AppliedAtUtc DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()`.

---

## 3. Views, Stored Procedures & Transaction Patterns

### Recommended Read Views (for SSMS Inspection & Admin Reporting)
- `dbo.vw_AdminDashboardSummary`: Real-time single-query metrics (today's orders, monthly revenue, pending quotations, pending advances, orders in production, ready for pickup, low-stock variants).
- `dbo.vw_LowStockInventory`: Variants where `AvailableQuantity <= ReorderThreshold` with supplier details.
- `dbo.vw_OrderFinancialSummary`: Joins `Orders`, `CustomerProfiles`, `Payments`, `Refunds`, and `PickupRecords`.

### Stored Procedures (Strictly Scoped Where Atomic DB Enforcement Adds Value)
- `dbo.sp_ReserveInventoryForOrder`: Executes inside `SERIALIZABLE` / `UPDLOCK, HOLDLOCK` checking `AvailableQuantity >= @Qty`, updates `ReservedQuantity`, inserts `MaterialReservations` + `StockMovements`, and raises error `50001` (`INSUFFICIENT_STOCK`) if violated.
- `dbo.sp_BookAppointmentSlot`: Locks `AvailabilitySlots WITH (UPDLOCK, HOLDLOCK)`, increments `BookedCount` (enforced by `CK_AvailabilitySlots_NoOverbook`), and inserts into `Appointments`.

### Production Portability (Azure SQL Database)
- No cross-database queries, no `xp_cmdshell`, no linked servers, no SQL Server Agent jobs required at DB layer.
- All timestamps use `SYSUTCDATETIME()`, and application logic converts to `Asia/Kolkata` (`IST`) at display boundaries.
