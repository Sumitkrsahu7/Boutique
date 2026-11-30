-- ============================================================================
-- 001_seed_core_data.sql
-- Idempotent seed script for system roles, permissions, configurable business
-- settings placeholders, bilingual categories, services, hours, templates,
-- and legal/CMS pages.
-- ============================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

-- 1. Roles
MERGE dbo.Roles AS target
USING (VALUES
    ('SUPER_ADMIN', N'Super Admin',  N'सुपर एडमिन',        1, N'Full owner access across settings, staff, finances, and audit logs'),
    ('MANAGER',     N'Manager',      N'प्रबंधक',            1, N'Boutique operations, orders, appointments, inventory, and pickup verification'),
    ('DESIGNER',    N'Designer',     N'डिज़ाइनर',           1, N'Custom Design Studio, proposals, quotations, and measurement verification'),
    ('TAILOR',      N'Tailor / Production', N'दर्ज़ी / उत्पादन', 1, N'Assigned stitching, embroidery, and quality check stages'),
    ('ACCOUNTANT',  N'Accountant',   N'लेखाकार',            1, N'Payments, GST reconciliation, financial reports, and refund approvals')
) AS src (Code, NameEn, NameHi, IsSystemRole, Description)
ON target.Code = src.Code
WHEN MATCHED AND (target.NameHi IS NULL OR target.NameHi LIKE N'%à¤%' OR target.NameHi LIKE N'%à¥%') THEN
    UPDATE SET target.NameHi = src.NameHi
WHEN NOT MATCHED THEN
    INSERT (Code, NameEn, NameHi, IsSystemRole, Description)
    VALUES (src.Code, src.NameEn, src.NameHi, src.IsSystemRole, src.Description);
GO

-- 2. Permissions
MERGE dbo.Permissions AS target
USING (VALUES
    ('dashboard.view',          'dashboard',       N'View admin dashboard KPIs'),
    ('orders.read',             'orders',          N'View orders and production status'),
    ('orders.update_status',    'orders',          N'Update order status stages'),
    ('orders.assign_production','orders',          N'Assign tailors and designers to orders'),
    ('pickup.verify',           'pickup',          N'Verify in-store pickup and issue digital receipts'),
    ('customers.read',          'customers',       N'View customer profiles'),
    ('customers.write',         'customers',       N'Create or edit customer profiles'),
    ('measurements.read',       'measurements',    N'View private customer measurement books'),
    ('measurements.write',      'measurements',    N'Edit measurement sheets'),
    ('measurements.verify',     'measurements',    N'Mark measurements verified by designer'),
    ('design_requests.read',    'design_studio',   N'View custom design requests and private attachments'),
    ('design_requests.respond', 'design_studio',   N'Respond to design requests and upload proposals'),
    ('quotations.read',         'quotations',      N'View itemized quotations'),
    ('quotations.write',        'quotations',      N'Create, update, and send quotations'),
    ('appointments.read',       'appointments',    N'View consultation appointments'),
    ('appointments.manage',     'appointments',    N'Manage slots, hours, holidays, and meeting links'),
    ('products.read',           'catalog',         N'View products and categories'),
    ('products.write',          'catalog',         N'Manage products, variants, categories, and service pricing'),
    ('inventory.read',          'inventory',       N'View product, fabric, and material inventory'),
    ('inventory.write',         'inventory',       N'Adjust stock and manage suppliers'),
    ('payments.read',           'payments',        N'View payments and Razorpay transaction records'),
    ('payments.record_offline', 'payments',        N'Record verified in-store remaining balance payments'),
    ('refunds.request',         'refunds',         N'Initiate refund requests'),
    ('refunds.approve',         'refunds',         N'Approve and execute refunds'),
    ('coupons.manage',          'marketing',       N'Manage discount coupons'),
    ('cms.manage',              'cms',             N'Manage content pages, FAQs, media, and reviews'),
    ('reports.read',            'reports',         N'View and export revenue, GST, and operations reports'),
    ('staff.manage',            'staff',           N'Manage staff accounts and revoke sessions'),
    ('roles.manage',            'staff',           N'Assign roles and edit role permissions'),
    ('settings.manage',         'settings',        N'Edit business settings, advance percentages, and tax config'),
    ('audit_logs.read',         'audit',           N'Inspect security and admin audit logs')
) AS src (Code, Module, Description)
ON target.Code = src.Code
WHEN NOT MATCHED THEN
    INSERT (Code, Module, Description) VALUES (src.Code, src.Module, src.Description);
GO

-- 3. RolePermissions Matrix
INSERT INTO dbo.RolePermissions (RoleId, PermissionId)
SELECT r.RoleId, p.PermissionId
FROM dbo.Roles r
INNER JOIN dbo.Permissions p ON (
    r.Code = 'SUPER_ADMIN'
    OR (r.Code = 'MANAGER' AND p.Code IN (
        'dashboard.view','orders.read','orders.update_status','orders.assign_production','pickup.verify',
        'customers.read','customers.write','measurements.read','measurements.write',
        'design_requests.read','design_requests.respond','quotations.read','quotations.write',
        'appointments.read','appointments.manage','products.read','products.write',
        'inventory.read','inventory.write','payments.read','payments.record_offline',
        'refunds.request','coupons.manage','cms.manage','reports.read'
    ))
    OR (r.Code = 'DESIGNER' AND p.Code IN (
        'dashboard.view','orders.read','orders.update_status','orders.assign_production',
        'customers.read','measurements.read','measurements.write','measurements.verify',
        'design_requests.read','design_requests.respond','quotations.read','quotations.write',
        'appointments.read','appointments.manage','products.read','inventory.read'
    ))
    OR (r.Code = 'TAILOR' AND p.Code IN (
        'dashboard.view','orders.read','orders.update_status','measurements.read','design_requests.read','inventory.read'
    ))
    OR (r.Code = 'ACCOUNTANT' AND p.Code IN (
        'dashboard.view','orders.read','orders.update_status','customers.read','quotations.read',
        'products.read','inventory.read','payments.read','payments.record_offline',
        'refunds.request','refunds.approve','reports.read','audit_logs.read'
    ))
)
WHERE NOT EXISTS (
    SELECT 1 FROM dbo.RolePermissions rp WHERE rp.RoleId = r.RoleId AND rp.PermissionId = p.PermissionId
);
GO

-- 4. Configurable Business Settings Placeholder (Singleton ID = 1)
IF NOT EXISTS (SELECT 1 FROM dbo.BusinessSettings WHERE SettingId = 1)
BEGIN
    INSERT INTO dbo.BusinessSettings (
        SettingId, BrandNameEn, BrandNameHi, LogoUrl, TaglineEn, TaglineHi,
        AddressEn, AddressHi, City, Phone, WhatsAppNumber, SupportEmail, Gstin,
        Timezone, DefaultAdvancePercent, ReadyMadeAdvancePercent, FabricAdvancePercent, GstMode,
        SocialLinksJson, AnnouncementBarEn, AnnouncementBarHi
    )
    VALUES (
        1,
        N'[Atelier Brand Name]',
        N'[एटेलियर ब्रांड नाम]',
        NULL,
        N'Bespoke Indian Bridal Couture & Custom Tailoring Studio',
        N'विशिष्ट भारतीय ब्राइडल कॉउचर एवं कस्टम टेलरिंग स्टूडियो',
        N'[Boutique Street Address], New Delhi, Delhi - [PIN], India',
        N'[बुटीक पता], नई दिल्ली - [पिन], भारत',
        N'New Delhi, India',
        '+91-00000-00000',
        '+91-00000-00000',
        N'concierge@example-boutique.in',
        NULL,
        'Asia/Kolkata',
        15.00,
        25.00,
        25.00,
        'INCLUSIVE',
        N'{"instagram":"","pinterest":"","youtube":""}',
        N'In-Store Pickup Only · New Delhi Studio · Book Private Bridal & Custom Consultations',
        N'केवल बुटीक से पिकअप · नई दिल्ली स्टूडियो · निजी ब्राइडल व कस्टम परामर्श बुक करें'
    );
END
ELSE
BEGIN
    UPDATE dbo.BusinessSettings
    SET BrandNameHi = CASE WHEN BrandNameHi LIKE N'%à¤%' OR BrandNameHi LIKE N'%à¥%' THEN N'[एटेलियर ब्रांड नाम]' ELSE BrandNameHi END,
        TaglineHi = CASE WHEN TaglineHi LIKE N'%à¤%' OR TaglineHi LIKE N'%à¥%' THEN N'विशिष्ट भारतीय ब्राइडल कॉउचर एवं कस्टम टेलरिंग स्टूडियो' ELSE TaglineHi END,
        AddressHi = CASE WHEN AddressHi LIKE N'%à¤%' OR AddressHi LIKE N'%à¥%' THEN N'[बुटीक पता], नई दिल्ली - [पिन], भारत' ELSE AddressHi END,
        AnnouncementBarEn = CASE WHEN AnnouncementBarEn LIKE N'%Â%' OR AnnouncementBarEn LIKE N'%â%' THEN N'In-Store Pickup Only · New Delhi Studio · Book Private Bridal & Custom Consultations' ELSE AnnouncementBarEn END,
        AnnouncementBarHi = CASE WHEN AnnouncementBarHi LIKE N'%à¤%' OR AnnouncementBarHi LIKE N'%à¥%' THEN N'केवल बुटीक से पिकअप · नई दिल्ली स्टूडियो · निजी ब्राइडल व कस्टम परामर्श बुक करें' ELSE AnnouncementBarHi END
    WHERE SettingId = 1
      AND (
        BrandNameHi LIKE N'%à¤%' OR TaglineHi LIKE N'%à¤%' OR AddressHi LIKE N'%à¤%' OR AnnouncementBarHi LIKE N'%à¤%'
        OR AnnouncementBarEn LIKE N'%Â%' OR AnnouncementBarEn LIKE N'%â%'
      );
END
GO

-- 5. Business Hours (Monday-Saturday 11:00-20:00, Sunday Closed)
MERGE dbo.BusinessHours AS target
USING (VALUES
    (0, 1, NULL, NULL, 45),
    (1, 0, CAST('11:00:00' AS TIME(0)), CAST('20:00:00' AS TIME(0)), 45),
    (2, 0, CAST('11:00:00' AS TIME(0)), CAST('20:00:00' AS TIME(0)), 45),
    (3, 0, CAST('11:00:00' AS TIME(0)), CAST('20:00:00' AS TIME(0)), 45),
    (4, 0, CAST('11:00:00' AS TIME(0)), CAST('20:00:00' AS TIME(0)), 45),
    (5, 0, CAST('11:00:00' AS TIME(0)), CAST('20:00:00' AS TIME(0)), 45),
    (6, 0, CAST('11:00:00' AS TIME(0)), CAST('20:00:00' AS TIME(0)), 45)
) AS src (DayOfWeek, IsClosed, OpenTime, CloseTime, SlotDurationMinutes)
ON target.DayOfWeek = src.DayOfWeek
WHEN NOT MATCHED THEN
    INSERT (DayOfWeek, IsClosed, OpenTime, CloseTime, SlotDurationMinutes)
    VALUES (src.DayOfWeek, src.IsClosed, src.OpenTime, src.CloseTime, src.SlotDurationMinutes);
GO

-- 6. Categories (All Specification Categories)
MERGE dbo.Categories AS target
USING (VALUES
    ('bridal-lehenga',     'GARMENT', N'Bridal Lehenga',      N'ब्राइडल लहंगा',       1),
    ('sarees',             'GARMENT', N'Sarees',              N'साड़ियाँ',             2),
    ('blouse-designs',     'GARMENT', N'Blouse Designs',      N'ब्लाउज़ डिज़ाइन',      3),
    ('salwar-suits',       'GARMENT', N'Salwar Suits',        N'सलवार सूट',           4),
    ('anarkali-suits',     'GARMENT', N'Anarkali Suits',      N'अनारकली सूट',         5),
    ('kurtis',             'GARMENT', N'Kurtis',              N'कुर्तियाँ',             6),
    ('designer-gowns',     'GARMENT', N'Designer Gowns',      N'डिज़ाइनर गाउन',        7),
    ('partywear',          'GARMENT', N'Partywear',           N'पार्टी वियर',         8),
    ('ready-to-wear',      'GARMENT', N'Ready-to-Wear',       N'रेडी-टू-वियर',        9),
    ('fabrics-materials',  'FABRIC',  N'Fabrics & Materials', N'फैब्रिक एवं सामग्री',   10),
    ('custom-tailoring',   'SERVICE', N'Custom Tailoring',    N'कस्टम टेलरिंग',       11)
) AS src (Slug, CategoryType, NameEn, NameHi, DisplayOrder)
ON target.Slug = src.Slug
WHEN MATCHED AND (target.NameHi IS NULL OR target.NameHi LIKE N'%à¤%' OR target.NameHi LIKE N'%à¥%') THEN
    UPDATE SET target.NameHi = src.NameHi
WHEN NOT MATCHED THEN
    INSERT (Slug, CategoryType, NameEn, NameHi, DisplayOrder, IsActive)
    VALUES (src.Slug, src.CategoryType, src.NameEn, src.NameHi, src.DisplayOrder, 1);
GO

-- 7. Services & Pricing (Explicitly respecting CUSTOM_QUOTATION = NULL BasePrice)
DECLARE @TailoringCatId INT = (SELECT CategoryId FROM dbo.Categories WHERE Slug = 'custom-tailoring');

MERGE dbo.Services AS target
USING (VALUES
    ('blouse-stitching',     'TAILORING',     'STARTING_FROM',    N'Blouse Stitching',         N'ब्लाउज़ सिलाई',           N'Tailored padded, princess-cut, or hand-embroidered designer blouses.', N'पैडेड, प्रिंसेस-कट या कढ़ाई वाले डिज़ाइनर ब्लाउज़ की सटीक सिलाई।', 4, 7),
    ('saree-customization',  'TAILORING',     'FIXED',            N'Saree Fall, Pico & Tassels', N'साड़ी फॉल, पीको व लटकन', N'Precision finishing, fall-pico, pre-draping, and handcrafted tassels.', N'साड़ी फॉल-पीको, प्री-ड्रेपिंग और हस्तनिर्मित लटकन फिनिशिंग।', 2, 4),
    ('salwar-suit-stitching','TAILORING',     'STARTING_FROM',    N'Salwar Suit Stitching',    N'सलवार सूट सिलाई',       N'Bespoke kurta, salwar, churidar, or sharara sets tailored to your book.', N'आपके माप के अनुसार सलवार, चूड़ीदार या शरारा सूट सिलाई।', 5, 10),
    ('kurti-stitching',      'TAILORING',     'FIXED',            N'Kurti Stitching',          N'कुर्ती सिलाई',           N'Everyday luxury and festive kurtis with clean seam finishes.', N'दैनिक एवं उत्सवी कुर्तियों की उत्कृष्ट सिलाई।', 4, 7),
    ('lehenga-stitching',    'TAILORING',     'STARTING_FROM',    N'Lehenga & Choli Stitching',N'लहंगा व चोली सिलाई',     N'Can-can layering, latkan finishing, and structured bridal cholis.', N'कैन-कैन लेयरिंग और ब्राइडल चोली के साथ लहंगा सिलाई।', 7, 14),
    ('gown-stitching',       'TAILORING',     'CUSTOM_QUOTATION', N'Designer Gown Tailoring',  N'डिज़ाइनर गाउन सिलाई',    N'Structured bodices, corsetry, and flowing drapes quoted after design review.', N'डिज़ाइन समीक्षा के बाद तैयार स्ट्रक्चर्ड गाउन सिलाई (कस्टम कोटेशन)।', 10, 21),
    ('custom-outfits',       'CUSTOM_OUTFIT', 'CUSTOM_QUOTATION', N'Custom Design Studio Outfit', N'कस्टम डिज़ाइन स्टूडियो पोशाक', N'One-of-a-kind bridal or occasion couture quoted item-by-item.', N'अद्वितीय ब्राइडल व विशेष अवसर परिधान (आइटम-वार कोटेशन)।', 21, 45),
    ('alterations',          'ALTERATION',    'STARTING_FROM',    N'Garment Alterations',      N'परिधान अल्टरेशन',        N'Size adjustments, silhouette reshaping, and bridal refits.', N'साइज समायोजन, फिटिंग सुधार एवं ब्राइडल री-फिटिंग।', 2, 5),
    ('repairs',              'REPAIR',        'CUSTOM_QUOTATION', N'Embroidery & Garment Repair', N'कढ़ाई व परिधान मरम्मत', N'Delicate zardozi restoration, zip replacement, and hem rescue quoted after inspection.', N'निरीक्षण के बाद नाज़ुक कढ़ाई व परिधान मरम्मत का कोटेशन।', 3, 10)
) AS src (Slug, ServiceGroup, PricingMode, NameEn, NameHi, DescriptionEn, DescriptionHi, EstimatedDaysMin, EstimatedDaysMax)
ON target.Slug = src.Slug
WHEN MATCHED AND (target.NameHi IS NULL OR target.NameHi LIKE N'%à¤%' OR target.NameHi LIKE N'%à¥%' OR target.DescriptionHi LIKE N'%à¤%' OR target.DescriptionHi LIKE N'%à¥%') THEN
    UPDATE SET target.NameHi = src.NameHi, target.DescriptionHi = src.DescriptionHi
WHEN NOT MATCHED THEN
    INSERT (CategoryId, Slug, ServiceGroup, PricingMode, NameEn, NameHi, DescriptionEn, DescriptionHi, EstimatedDaysMin, EstimatedDaysMax, IsActive)
    VALUES (@TailoringCatId, src.Slug, src.ServiceGroup, src.PricingMode, src.NameEn, src.NameHi, src.DescriptionEn, src.DescriptionHi, src.EstimatedDaysMin, src.EstimatedDaysMax, 1);
GO

UPDATE sp
SET sp.TierLabelHi = v.TierLabelHi
FROM dbo.ServicePricing sp
INNER JOIN dbo.Services s ON s.ServiceId = sp.ServiceId
INNER JOIN (VALUES
    ('blouse-stitching',      'STANDARD', N'स्टैंडर्ड लाइन्ड ब्लाउज़ (प्रारंभिक मूल्य)'),
    ('saree-customization',   'STANDARD', N'फॉल, पीको व फिनिशिंग (निश्चित मूल्य)'),
    ('salwar-suit-stitching', 'STANDARD', N'लाइन्ड सलवार सूट (प्रारंभिक मूल्य)'),
    ('kurti-stitching',       'STANDARD', N'स्टैंडर्ड कुर्ती (निश्चित मूल्य)'),
    ('lehenga-stitching',     'STANDARD', N'लेयर्ड लहंगा-चोली (प्रारंभिक मूल्य)'),
    ('gown-stitching',        'QUOTED',   N'डिज़ाइन समीक्षा के बाद कस्टम कोटेशन'),
    ('custom-outfits',        'QUOTED',   N'आइटम-वार स्टूडियो कोटेशन'),
    ('alterations',           'STANDARD', N'बुनियादी फिटिंग सुधार (प्रारंभिक मूल्य)'),
    ('repairs',               'QUOTED',   N'निरीक्षण के बाद कस्टम कोटेशन')
) AS v (Slug, TierCode, TierLabelHi)
    ON v.Slug = s.Slug AND v.TierCode = sp.TierCode
WHERE sp.TierLabelHi IS NULL OR sp.TierLabelHi LIKE N'%à¤%' OR sp.TierLabelHi LIKE N'%à¥%';
GO

INSERT INTO dbo.ServicePricing (ServiceId, TierCode, TierLabelEn, TierLabelHi, BasePrice, TaxRatePercent, SacCode, IsActive)
SELECT s.ServiceId, v.TierCode, v.TierLabelEn, v.TierLabelHi, v.BasePrice, 5.00, '998822', 1
FROM dbo.Services s
INNER JOIN (VALUES
    ('blouse-stitching',      'STANDARD', N'Standard Lined Blouse (Starting Price)',  N'स्टैंडर्ड लाइन्ड ब्लाउज़ (प्रारंभिक मूल्य)', CAST(1800.00 AS DECIMAL(12,2))),
    ('saree-customization',   'STANDARD', N'Fall, Pico & Edge Finishing (Fixed)',     N'फॉल, पीको व फिनिशिंग (निश्चित मूल्य)',    CAST(650.00 AS DECIMAL(12,2))),
    ('salwar-suit-stitching', 'STANDARD', N'Lined Salwar Suit (Starting Price)',      N'लाइन्ड सलवार सूट (प्रारंभिक मूल्य)',       CAST(2400.00 AS DECIMAL(12,2))),
    ('kurti-stitching',       'STANDARD', N'Standard Tailored Kurti (Fixed)',         N'स्टैंडर्ड कुर्ती (निश्चित मूल्य)',        CAST(1200.00 AS DECIMAL(12,2))),
    ('lehenga-stitching',     'STANDARD', N'Layered Lehenga & Choli (Starting Price)',N'लेयर्ड लहंगा-चोली (प्रारंभिक मूल्य)',     CAST(4500.00 AS DECIMAL(12,2))),
    ('gown-stitching',        'QUOTED',   N'Custom Quotation Upon Design Review',     N'डिज़ाइन समीक्षा के बाद कस्टम कोटेशन',     NULL),
    ('custom-outfits',        'QUOTED',   N'Itemized Studio Quotation',               N'आइटम-वार स्टूडियो कोटेशन',               NULL),
    ('alterations',           'STANDARD', N'Basic Fitting Adjustment (Starting Price)', N'बुनियादी फिटिंग सुधार (प्रारंभिक मूल्य)', CAST(600.00 AS DECIMAL(12,2))),
    ('repairs',               'QUOTED',   N'Custom Quotation After Inspection',       N'निरीक्षण के बाद कस्टम कोटेशन',           NULL)
) AS v (Slug, TierCode, TierLabelEn, TierLabelHi, BasePrice)
    ON v.Slug = s.Slug
WHERE NOT EXISTS (
    SELECT 1 FROM dbo.ServicePricing sp WHERE sp.ServiceId = s.ServiceId AND sp.TierCode = v.TierCode
);
GO

-- 8. Bilingual Notification Templates
MERGE dbo.NotificationTemplates AS target
USING (VALUES
    ('ORDER_CONFIRMED',       'IN_APP',   N'Order Received: {{orderNumber}}', N'ऑर्डर प्राप्त: {{orderNumber}}', N'Your order {{orderNumber}} has been received for in-store pickup preparation.', N'आपका ऑर्डर {{orderNumber}} स्टोर से पिकअप तैयारी हेतु प्राप्त हो गया है।'),
    ('QUOTATION_SENT',        'IN_APP',   N'Quotation Ready: {{quotationCode}}', N'कोटेशन तैयार: {{quotationCode}}', N'Review your itemized custom quotation {{quotationCode}} in your account.', N'कृपया अपने खाते में कस्टम कोटेशन {{quotationCode}} की समीक्षा करें।'),
    ('READY_FOR_PICKUP',      'IN_APP',   N'Ready for Pickup: {{orderNumber}}', N'पिकअप हेतु तैयार: {{orderNumber}}', N'Your outfit is ready for collection. Pickup Ref: {{pickupRef}}.', N'आपकी पोशाक पिकअप के लिए तैयार है। पिकअप संदर्भ: {{pickupRef}}।'),
    ('APPOINTMENT_CONFIRMED', 'IN_APP',   N'Appointment Update: {{appointmentCode}}', N'अपॉइंटमेंट अपडेट: {{appointmentCode}}', N'Your consultation on {{date}} at {{time}} is confirmed.', N'आपका परामर्श {{date}} को {{time}} बजे सुनिश्चित हो गया है।')
) AS src (TemplateCode, Channel, SubjectEn, SubjectHi, BodyEn, BodyHi)
ON target.TemplateCode = src.TemplateCode
WHEN MATCHED AND (target.SubjectHi IS NULL OR target.SubjectHi LIKE N'%à¤%' OR target.SubjectHi LIKE N'%à¥%' OR target.BodyHi LIKE N'%à¤%' OR target.BodyHi LIKE N'%à¥%') THEN
    UPDATE SET target.SubjectHi = src.SubjectHi, target.BodyHi = src.BodyHi
WHEN NOT MATCHED THEN
    INSERT (TemplateCode, Channel, SubjectEn, SubjectHi, BodyEn, BodyHi, IsActive)
    VALUES (src.TemplateCode, src.Channel, src.SubjectEn, src.SubjectHi, src.BodyEn, src.BodyHi, 1);
GO

-- 9. Configurable Content Pages (Legal, About, FAQs, Home)
MERGE dbo.ContentPages AS target
USING (VALUES
    ('about-designer', N'About the Designer & Atelier', N'डिज़ाइनर एवं स्टूडियो परिचय',
     N'{"headline":"Crafted in New Delhi with Heritage Precision","sections":["Lead couturier and master karigar atelier biography configured from Admin Studio Settings."]}',
     N'{"headline":"नई दिल्ली में विरासती कारीगरी के साथ निर्मित","sections":["प्रमुख डिज़ाइनर एवं कुशल कारीगरों के बुटीक परिचय हेतु अनुभाग।"]}'),
    ('faqs', N'Frequently Asked Questions', N'सामान्य प्रश्न',
     N'{"items":[{"q":"Do you offer home delivery?","a":"Currently all ready-made, fabric, and custom orders are fulfilled via In-Store Pickup at our New Delhi studio."},{"q":"How does custom order advance payment work?","a":"Once you approve an itemized quotation, a 15% advance payment initiates production."}]}',
     N'{"items":[{"q":"क्या होम डिलीवरी उपलब्ध है?","a":"वर्तमान में सभी ऑर्डर केवल हमारे नई दिल्ली स्टूडियो से इन-स्टोर पिकअप द्वारा प्राप्त किए जाते हैं।"},{"q":"कस्टम ऑर्डर की अग्रिम राशि क्या है?","a":"कोटेशन स्वीकृत होने के बाद उत्पादन शुरू करने के लिए 15% अग्रिम भुगतान लागू होता है।"}]}'),
    ('privacy-policy', N'Privacy Policy', N'गोपनीयता नीति',
     N'{"notice":"Standard Privacy Policy subject to legal review. Customer measurements, contact details, and private sketches are protected under strict access control and Indian data protection standards."}',
     N'{"notice":"कानूनी समीक्षा के अधीन गोपनीयता नीति। ग्राहकों के माप, संपर्क विवरण और निजी स्केच सख्त सुरक्षा नियंत्रण में रखे जाते हैं।"}'),
    ('terms-and-conditions', N'Terms and Conditions', N'नियम एवं शर्तें',
     N'{"notice":"Standard Terms and Conditions subject to legal review under applicable Indian law. All orders are in-store pickup only."}',
     N'{"notice":"भारतीय कानून के अंतर्गत कानूनी समीक्षा के अधीन नियम एवं शर्तें। सभी ऑर्डर केवल इन-स्टोर पिकअप हेतु हैं।"}'),
    ('cancellation-refund-policy', N'Cancellation and Refund Policy', N'रद्दीकरण एवं रिफंड नीति',
     N'{"notice":"Default policy (subject to legal review): Customer-initiated cancellation of approved custom orders forfeits the 15% advance under accepted quotation terms. Boutique-initiated cancellations receive a full advance refund."}',
     N'{"notice":"मानक नीति (कानूनी समीक्षा के अधीन): स्वीकृत कस्टम ऑर्डर के ग्राहक-प्रेरित रद्दीकरण पर 15% अग्रिम राशि वापस नहीं होगी। बुटीक द्वारा रद्दीकरण पर पूर्ण अग्रिम राशि लौटाई जाएगी।"}')
) AS src (PageKey, TitleEn, TitleHi, BodyJsonEn, BodyJsonHi)
ON target.PageKey = src.PageKey
WHEN MATCHED AND (target.TitleHi IS NULL OR target.TitleHi LIKE N'%à¤%' OR target.TitleHi LIKE N'%à¥%' OR target.BodyJsonHi LIKE N'%à¤%' OR target.BodyJsonHi LIKE N'%à¥%') THEN
    UPDATE SET target.TitleHi = src.TitleHi, target.BodyJsonHi = src.BodyJsonHi
WHEN NOT MATCHED THEN
    INSERT (PageKey, TitleEn, TitleHi, BodyJsonEn, BodyJsonHi, IsPublished)
    VALUES (src.PageKey, src.TitleEn, src.TitleHi, src.BodyJsonEn, src.BodyJsonHi, 1);
GO
