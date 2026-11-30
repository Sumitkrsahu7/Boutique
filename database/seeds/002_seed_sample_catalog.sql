-- ============================================================================
-- 002_seed_sample_catalog.sql
-- Idempotent configurable sample catalog, suppliers, linked inventory variants,
-- and rolling 14-day consultation slots for local development & QA verification.
-- ============================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

-- 1. Sample Supplier
IF NOT EXISTS (SELECT 1 FROM dbo.Suppliers WHERE SupplierCode = 'SUP-VARANASI-01')
BEGIN
    INSERT INTO dbo.Suppliers (SupplierCode, CompanyName, ContactPerson, Phone, Email, Address, IsActive)
    VALUES ('SUP-VARANASI-01', N'[Sample Handloom Weavers Guild]', N'Artisan Desk', '+91-00000-11111', N'guild@example-supplier.in', N'Varanasi & New Delhi Sourcing Placeholder', 1);
END
GO

DECLARE @SupId INT = (SELECT SupplierId FROM dbo.Suppliers WHERE SupplierCode = 'SUP-VARANASI-01');
DECLARE @CatBridal INT = (SELECT CategoryId FROM dbo.Categories WHERE Slug = 'bridal-lehenga');
DECLARE @CatSaree INT = (SELECT CategoryId FROM dbo.Categories WHERE Slug = 'sarees');
DECLARE @CatBlouse INT = (SELECT CategoryId FROM dbo.Categories WHERE Slug = 'blouse-designs');
DECLARE @CatSalwar INT = (SELECT CategoryId FROM dbo.Categories WHERE Slug = 'salwar-suits');
DECLARE @CatAnarkali INT = (SELECT CategoryId FROM dbo.Categories WHERE Slug = 'anarkali-suits');
DECLARE @CatKurti INT = (SELECT CategoryId FROM dbo.Categories WHERE Slug = 'kurtis');
DECLARE @CatGown INT = (SELECT CategoryId FROM dbo.Categories WHERE Slug = 'designer-gowns');
DECLARE @CatParty INT = (SELECT CategoryId FROM dbo.Categories WHERE Slug = 'partywear');
DECLARE @CatRTW INT = (SELECT CategoryId FROM dbo.Categories WHERE Slug = 'ready-to-wear');
DECLARE @CatFabric INT = (SELECT CategoryId FROM dbo.Categories WHERE Slug = 'fabrics-materials');

-- 2. Sample Products (across categories)
IF NOT EXISTS (SELECT 1 FROM dbo.Products WHERE Slug = 'crimson-zardozi-bridal-lehenga')
BEGIN
    INSERT INTO dbo.Products (CategoryId, ProductType, Slug, SkuPrefix, NameEn, NameHi, ShortDescriptionEn, ShortDescriptionHi, DescriptionEn, DescriptionHi, FabricEn, FabricHi, CareInstructionsEn, CareInstructionsHi, CustomizationInfoEn, CustomizationInfoHi, IsCustomizable, StartingPrice, TaxRatePercent, HsnCode, IsFeatured, Status)
    VALUES
    (@CatBridal, 'DESIGNER_OUTFIT', 'crimson-zardozi-bridal-lehenga', 'BRL-001',
     N'Crimson Velvet Zardozi Bridal Lehenga', N'क्रिमसन वेलवेट ज़रदोज़ी ब्राइडल लहंगा',
     N'Hand-embroidered bridal lehenga with pure silk dupatta and customizable choli.', N'शुद्ध रेशम दुपट्टे और कस्टम चोली के साथ हस्तनिर्मित ज़रदोज़ी ब्राइडल लहंगा।',
     N'Crafted in rich micro-velvet with antique gold dabka and resham work. Available for bespoke fitting and in-store pickup in New Delhi.', N'एंटीक गोल्ड दबका और रेशम कारीगरी के साथ निर्मित। नई दिल्ली स्टूडियो में कस्टम फिटिंग और इन-स्टोर पिकअप के लिए उपलब्ध।',
     N'Micro Velvet & Raw Silk', N'माइक्रो वेलवेट व रॉ सिल्क',
     N'Dry clean only. Store wrapped in breathable muslin.', N'केवल ड्राई क्लीन। मलमल के कपड़े में सुरक्षित रखें।',
     N'Blouse neckline, sleeve length, and lehenga waist tailored to your Measurement Book.', N'ब्लाउज़ गला, आस्तीन और लहंगा कमर आपके माप के अनुसार तैयार किए जाते हैं।',
     1, 68500.00, 12.00, '6204', 1, 'PUBLISHED'),

    (@CatSaree, 'READY_MADE', 'banarasi-katan-silk-saree-gold', 'SAR-002',
     N'Banarasi Katan Silk Brocade Saree', N'बनारसी कतान सिल्क ब्रोकेड साड़ी',
     N'Heirloom gold zari weave in deep burgundy with unstitched blouse piece.', N'गहरे बरगंडी रंग में सुनहरी ज़री बुनाई और अनस्टिच्ड ब्लाउज़ पीस।',
     N'Woven on traditional looms using pure mulberry katan silk. Includes optional custom blouse stitching and fall-pico finishing.', N'शुद्ध शहतूत कतान सिल्क से पारंपरिक करघे पर बुनी गई। कस्टम ब्लाउज़ सिलाई और फॉल-पीको का विकल्प उपलब्ध।',
     N'Pure Katan Silk', N'शुद्ध कतान सिल्क',
     N'Dry clean only. Air in shade after wear.', N'केवल ड्राई क्लीन। पहनने के बाद छाया में हवा लगाएं।',
     N'Optional bespoke blouse tailoring & pre-draping.', N'वैकल्पिक कस्टम ब्लाउज़ सिलाई और प्री-ड्रेपिंग।',
     1, 24500.00, 5.00, '5007', 1, 'PUBLISHED'),

    (@CatBlouse, 'READY_MADE', 'ivory-pearl-embroidered-blouse', 'BLS-003',
     N'Ivory Silk Pearl-Embroidered Blouse', N'आइवरी सिल्क मोती कढ़ाई ब्लाउज़',
     N'Princess-cut padded designer blouse with delicate pearl and sequin work.', N'नाज़ुक मोती व सीक्विन कारीगरी वाला प्रिंसेस-कट डिज़ाइनर ब्लाउज़।',
     N'Structured raw silk blouse lined with breathable pure cotton mulmul and concealed side hooks.', N'शुद्ध कॉटन मलमल अस्तर के साथ रॉ सिल्क में तैयार डिज़ाइनर ब्लाउज़।',
     N'Raw Silk & Mulmul Lining', N'रॉ सिल्क व मलमल अस्तर',
     N'Dry clean only.', N'केवल ड्राई क्लीन।',
     N'Sleeve length and back tie details customizable.', N'आस्तीन की लंबाई व बैक डिज़ाइन अनुकूलन योग्य।',
     1, 5800.00, 5.00, '6206', 1, 'PUBLISHED'),

    (@CatAnarkali, 'READY_MADE', 'champagne-chanderi-anarkali-set', 'ANK-004',
     N'Champagne Chanderi Kali Anarkali Set', N'शैम्पेन चंदेरी कली अनारकली सेट',
     N'16-panel flared Chanderi silk Anarkali paired with organza dupatta.', N'ऑर्गेंज़ा दुपट्टे के साथ 16-कली चंदेरी सिल्क अनारकली सूट।',
     N'Lightweight festive elegance with gota patti edging and tailored churidar.', N'गोटा पट्टी किनारी और टेलर्ड चूड़ीदार के साथ हल्का उत्सवी परिधान।',
     N'Chanderi Silk & Organza', N'चंदेरी सिल्क व ऑर्गेंज़ा',
     N'Dry clean recommended.', N'ड्राई क्लीन अनुशंसित।',
     N'Length and churidar fit adjustable at pickup.', N'पिकअप के समय लंबाई व फिटिंग समायोज्य।',
     1, 14900.00, 12.00, '6204', 1, 'PUBLISHED'),

    (@CatSalwar, 'READY_MADE', 'rosewood-silk-sharara-suit', 'SLW-005',
     N'Rosewood Tissue Silk Sharara Suit', N'रोज़वुड टिश्यू सिल्क शरारा सूट',
     N'Short embroidered kurti with pleated sharara and scalloped dupatta.', N'प्लीटेड शरारा और स्कैलप्ड दुपट्टे के साथ कढ़ाईदार कुर्ती।',
     N'Designed for sangeet and festive gatherings with breathable inner lining.', N'संगीत और उत्सवी अवसरों के लिए आरामदायक अस्तर के साथ निर्मित।',
     N'Tissue Silk Blend', N'टिश्यू सिल्क ब्लेंड',
     N'Dry clean only.', N'केवल ड्राई क्लीन।',
     N'Custom hem adjustments available.', N'कस्टम लंबाई सुधार उपलब्ध।',
     1, 12800.00, 12.00, '6204', 0, 'PUBLISHED'),

    (@CatKurti, 'READY_MADE', 'ivory-chikankari-cotton-kurti', 'KRT-006',
     N'Ivory Handloom Chikankari Kurti', N'आइवरी हैंडलूम चिकनकारी कुर्ती',
     N'Breathable pure cotton straight kurti with fine tonal shadow embroidery.', N'बारीक टोनल कढ़ाई वाली शुद्ध कॉटन स्ट्रेट कुर्ती।',
     N'Everyday contemporary elegance tailored for Delhi summers.', N'दिल्ली के मौसम के अनुकूल आरामदायक व सुरुचिपूर्ण परिधान।',
     N'Pure Cotton Cambric', N'शुद्ध कॉटन कैम्ब्रिक',
     N'Gentle cold hand wash.', N'ठंडे पानी में हल्की हाथ धुलाई।',
     N'Ready-to-wear sizes XS to XL.', N'XS से XL तक रेडी-टू-वियर साइज।',
     0, 3400.00, 5.00, '6206', 1, 'PUBLISHED'),

    (@CatGown, 'DESIGNER_OUTFIT', 'midnight-burgundy-draped-gown', 'GWN-007',
     N'Burgundy Sequined Draped Reception Gown', N'बरगंडी सीक्विन ड्रेप्ड रिसेप्शन गाउन',
     N'Sculpted bodice evening gown with fluid cape sleeve drape.', N'सुडौल बॉडीस और केप स्लीव ड्रेप वाला रिसेप्शन गाउन।',
     N'Contemporary cocktail and reception silhouette with tonal hand-beading.', N'रिसेप्शन व कॉकटेल अवसरों के लिए हैंड-बीडिंग के साथ आधुनिक गाउन।',
     N'Pure Georgette & Crepe', N'शुद्ध जॉर्जेट व क्रेप',
     N'Dry clean only.', N'केवल ड्राई क्लीन।',
     N'Custom neckline & cape length via Design Studio.', N'डिज़ाइन स्टूडियो के माध्यम से नेकलाइन अनुकूलन।',
     1, 38500.00, 12.00, '6204', 1, 'PUBLISHED'),

    (@CatParty, 'READY_MADE', 'antique-gold-indo-western-cape-set', 'PRT-008',
     N'Antique Gold Tissue Indo-Western Cape Set', N'एंटीक गोल्ड इंडो-वेस्टर्न केप सेट',
     N'Draped dhoti skirt, embroidered bustier, and sheer organza jacket.', N'ड्रेप्ड धोती स्कर्ट, बस्टियर और शीयर ऑर्गेंज़ा केप जैकेट।',
     N'Modern festive statement piece ready for pickup or custom sizing.', N'उत्सवी अवसरों के लिए आधुनिक इंडो-वेस्टर्न परिधान।',
     N'Silk Organza & Crepe', N'सिल्क ऑर्गेंज़ा व क्रेप',
     N'Dry clean only.', N'केवल ड्राई क्लीन।',
     N'Available ready-to-wear and made-to-measure.', N'रेडी-टू-वियर व मेड-टू-मेज़र दोनों विकल्प।',
     1, 18900.00, 12.00, '6204', 0, 'PUBLISHED'),

    (@CatRTW, 'READY_MADE', 'cream-linen-co-ord-kurta-set', 'RTW-009',
     N'Champagne Linen Pleated Co-ord Set', N'शैम्पेन लिनन प्लीटेड को-ऑर्ड सेट',
     N'Effortless relaxed tunic and wide-leg trousers in European flax linen.', N'यूरोपियन फ्लैक्स लिनन में आरामदायक ट्यूनिक व वाइड-लेग ट्राउज़र।',
     N'Minimalist ready-to-wear ensemble tailored with French seams.', N'फ्रेंच सीम फिनिशिंग के साथ मिनिमलिस्ट रेडी-टू-वियर सेट।',
     N'100% Pure Linen', N'100% शुद्ध लिनन',
     N'Gentle wash, steam press.', N'हल्की धुलाई, स्टीम प्रेस।',
     N'Ready for same-day in-store pickup when in stock.', N'स्टॉक उपलब्ध होने पर उसी दिन स्टोर से पिकअप।',
     0, 6200.00, 5.00, '6204', 0, 'PUBLISHED'),

    (@CatFabric, 'FABRIC_MATERIAL', 'pure-raw-silk-fabric-ivory', 'FAB-010',
     N'Pure Mulberry Raw Silk Fabric (44" Width)', N'शुद्ध शहतूत रॉ सिल्क फैब्रिक (44" चौड़ाई)',
     N'Rich structured raw silk sold per meter (minimum 1.00 m, 0.25 m steps).', N'प्रति मीटर उपलब्ध रॉ सिल्क कपड़ा (न्यूनतम 1.00 मीटर, 0.25 मीटर चरण)।',
     N'Ideal for bridal blouses, lehengas, and tailored sherwani/anarkali bodices.', N'ब्राइडल ब्लाउज़, लहंगा और कस्टम टेलरिंग के लिए उपयुक्त।',
     N'100% Mulberry Raw Silk', N'100% शहतूत रॉ सिल्क',
     N'Dry clean before stitching.', N'सिलाई से पूर्व ड्राई क्लीन कराएं।',
     N'Sold by length in meters with zero wastage cuts.', N'मीटर के अनुसार सटीक कटिंग के साथ उपलब्ध।',
     1, 1650.00, 5.00, '5007', 1, 'PUBLISHED'),

    (@CatFabric, 'FABRIC_MATERIAL', 'handloom-banarasi-tissue-fabric-gold', 'FAB-011',
     N'Handloom Zari Tissue Brocade Fabric', N'हैंडलूम ज़री टिश्यू ब्रोकेड फैब्रिक',
     N'Lustrous antique gold woven brocade sold per meter.', N'एंटीक गोल्ड बुनाई वाला टिश्यू ब्रोकेड फैब्रिक (प्रति मीटर)।',
     N'Woven with fine metallic zari weft for structured dupattas, skirts, and cholis.', N'दुपट्टा, स्कर्ट व चोली के लिए महीन ज़री बुनाई वाला कपड़ा।',
     N'Silk Zari Tissue', N'सिल्क ज़री टिश्यू',
     N'Dry clean only.', N'केवल ड्राई क्लीन।',
     N'Order exact meterage for custom tailoring.', N'कस्टम सिलाई हेतु सटीक मीटर ऑर्डर करें।',
     1, 2400.00, 5.00, '5007', 1, 'PUBLISHED');
END
GO

-- Repair existing mojibake Hindi columns in Products if previously seeded via non-UTF8 sqlcmd
UPDATE p
SET p.NameHi = v.NameHi,
    p.ShortDescriptionHi = v.ShortDescHi,
    p.DescriptionHi = v.DescHi,
    p.FabricHi = v.FabricHi,
    p.CareInstructionsHi = v.CareHi,
    p.CustomizationInfoHi = v.CustHi
FROM dbo.Products p
INNER JOIN (VALUES
    ('crimson-zardozi-bridal-lehenga', N'क्रिमसन वेलवेट ज़रदोज़ी ब्राइडल लहंगा', N'शुद्ध रेशम दुपट्टे और कस्टम चोली के साथ हस्तनिर्मित ज़रदोज़ी ब्राइडल लहंगा।', N'एंटीक गोल्ड दबका और रेशम कारीगरी के साथ निर्मित। नई दिल्ली स्टूडियो में कस्टम फिटिंग और इन-स्टोर पिकअप के लिए उपलब्ध।', N'माइक्रो वेलवेट व रॉ सिल्क', N'केवल ड्राई क्लीन। मलमल के कपड़े में सुरक्षित रखें।', N'ब्लाउज़ गला, आस्तीन और लहंगा कमर आपके माप के अनुसार तैयार किए जाते हैं।'),
    ('banarasi-katan-silk-saree-gold', N'बनारसी कतान सिल्क ब्रोकेड साड़ी', N'गहरे बरगंडी रंग में सुनहरी ज़री बुनाई और अनस्टिच्ड ब्लाउज़ पीस।', N'शुद्ध शहतूत कतान सिल्क से पारंपरिक करघे पर बुनी गई। कस्टम ब्लाउज़ सिलाई और फॉल-पीको का विकल्प उपलब्ध।', N'शुद्ध कतान सिल्क', N'केवल ड्राई क्लीन। पहनने के बाद छाया में हवा लगाएं।', N'वैकल्पिक कस्टम ब्लाउज़ सिलाई और प्री-ड्रेपिंग।'),
    ('ivory-pearl-embroidered-blouse', N'आइवरी सिल्क मोती कढ़ाई ब्लाउज़', N'नाज़ुक मोती व सीक्विन कारीगरी वाला प्रिंसेस-कट डिज़ाइनर ब्लाउज़।', N'शुद्ध कॉटन मलमल अस्तर के साथ रॉ सिल्क में तैयार डिज़ाइनर ब्लाउज़।', N'रॉ सिल्क व मलमल अस्तर', N'केवल ड्राई क्लीन।', N'आस्तीन की लंबाई व बैक डिज़ाइन अनुकूलन योग्य।'),
    ('champagne-chanderi-anarkali-set', N'शैम्पेन चंदेरी कली अनारकली सेट', N'ऑर्गेंज़ा दुपट्टे के साथ 16-कली चंदेरी सिल्क अनारकली सूट।', N'गोटा पट्टी किनारी और टेलर्ड चूड़ीदार के साथ हल्का उत्सवी परिधान।', N'चंदेरी सिल्क व ऑर्गेंज़ा', N'ड्राई क्लीन अनुशंसित।', N'पिकअप के समय लंबाई व फिटिंग समायोज्य।'),
    ('rosewood-silk-sharara-suit', N'रोज़वुड टिश्यू सिल्क शरारा सूट', N'प्लीटेड शरारा और स्कैलप्ड दुपट्टे के साथ कढ़ाईदार कुर्ती।', N'संगीत और उत्सवी अवसरों के लिए आरामदायक अस्तर के साथ निर्मित।', N'टिश्यू सिल्क ब्लेंड', N'केवल ड्राई क्लीन।', N'कस्टम लंबाई सुधार उपलब्ध।'),
    ('ivory-chikankari-cotton-kurti', N'आइवरी हैंडलूम चिकनकारी कुर्ती', N'बारीक टोनल कढ़ाई वाली शुद्ध कॉटन स्ट्रेट कुर्ती।', N'दिल्ली के मौसम के अनुकूल आरामदायक व सुरुचिपूर्ण परिधान।', N'शुद्ध कॉटन कैम्ब्रिक', N'ठंडे पानी में हल्की हाथ धुलाई।', N'XS से XL तक रेडी-टू-वियर साइज।'),
    ('midnight-burgundy-draped-gown', N'बरगंडी सीक्विन ड्रेप्ड रिसेप्शन गाउन', N'सुडौल बॉडीस और केप स्लीव ड्रेप वाला रिसेप्शन गाउन।', N'रिसेप्शन व कॉकटेल अवसरों के लिए हैंड-बीडिंग के साथ आधुनिक गाउन।', N'शुद्ध जॉर्जेट व क्रेप', N'केवल ड्राई क्लीन।', N'डिज़ाइन स्टूडियो के माध्यम से नेकलाइन अनुकूलन।'),
    ('antique-gold-indo-western-cape-set', N'एंटीक गोल्ड इंडो-वेस्टर्न केप सेट', N'ड्रेप्ड धोती स्कर्ट, बस्टियर और शीयर ऑर्गेंज़ा केप जैकेट।', N'उत्सवी अवसरों के लिए आधुनिक इंडो-वेस्टर्न परिधान।', N'सिल्क ऑर्गेंज़ा व क्रेप', N'केवल ड्राई क्लीन।', N'रेडी-टू-वियर व मेड-टू-मेज़र दोनों विकल्प।'),
    ('cream-linen-co-ord-kurta-set', N'शैम्पेन लिनन प्लीटेड को-ऑर्ड सेट', N'यूरोपियन फ्लैक्स लिनन में आरामदायक ट्यूनिक व वाइड-लेग ट्राउज़र।', N'फ्रेंच सीम फिनिशिंग के साथ मिनिमलिस्ट रेडी-टू-वियर सेट।', N'100% शुद्ध लिनन', N'हल्की धुलाई, स्टीम प्रेस।', N'स्टॉक उपलब्ध होने पर उसी दिन स्टोर से पिकअप।'),
    ('pure-raw-silk-fabric-ivory', N'शुद्ध शहतूत रॉ सिल्क फैब्रिक (44" चौड़ाई)', N'प्रति मीटर उपलब्ध रॉ सिल्क कपड़ा (न्यूनतम 1.00 मीटर, 0.25 मीटर चरण)।', N'ब्राइडल ब्लाउज़, लहंगा और कस्टम टेलरिंग के लिए उपयुक्त।', N'100% शहतूत रॉ सिल्क', N'सिलाई से पूर्व ड्राई क्लीन कराएं।', N'मीटर के अनुसार सटीक कटिंग के साथ उपलब्ध।'),
    ('handloom-banarasi-tissue-fabric-gold', N'हैंडलूम ज़री टिश्यू ब्रोकेड फैब्रिक', N'एंटीक गोल्ड बुनाई वाला टिश्यू ब्रोकेड फैब्रिक (प्रति मीटर)।', N'दुपट्टा, स्कर्ट व चोली के लिए महीन ज़री बुनाई वाला कपड़ा।', N'सिल्क ज़री टिश्यू', N'केवल ड्राई क्लीन।', N'कस्टम सिलाई हेतु सटीक मीटर ऑर्डर करें।')
) AS v (Slug, NameHi, ShortDescHi, DescHi, FabricHi, CareHi, CustHi)
    ON v.Slug = p.Slug
WHERE p.NameHi LIKE N'%à¤%' OR p.NameHi LIKE N'%à¥%' OR p.ShortDescriptionHi LIKE N'%à¤%';
GO

-- 3. Variants, ProductImages & Linked Inventory (Idempotent)
DECLARE @SupId2 INT = (SELECT SupplierId FROM dbo.Suppliers WHERE SupplierCode = 'SUP-VARANASI-01');

;WITH SeedVariants AS (
    SELECT * FROM (VALUES
        ('crimson-zardozi-bridal-lehenga', 'BRL-001-CUSTOM', 'CUSTOM', N'Deep Crimson', N'गहरा क्रिमसन', '#651E35', 'PIECE', CAST(1.000 AS DECIMAL(12,3)), CAST(1.000 AS DECIMAL(12,3)), CAST(68500.00 AS DECIMAL(12,2)), CAST(NULL AS DECIMAL(12,2)), 'READY_MADE', CAST(35000.00 AS DECIMAL(12,2)), CAST(4.000 AS DECIMAL(12,3)), CAST(2.000 AS DECIMAL(12,3))),
        ('banarasi-katan-silk-saree-gold', 'SAR-002-FREE', 'FREE', N'Royal Burgundy', N'शाही बरगंडी', '#651E35', 'PIECE', CAST(1.000 AS DECIMAL(12,3)), CAST(1.000 AS DECIMAL(12,3)), CAST(24500.00 AS DECIMAL(12,2)), CAST(22900.00 AS DECIMAL(12,2)), 'READY_MADE', CAST(12500.00 AS DECIMAL(12,2)), CAST(6.000 AS DECIMAL(12,3)), CAST(2.000 AS DECIMAL(12,3))),
        ('ivory-pearl-embroidered-blouse', 'BLS-003-M', 'M', N'Warm Ivory', N'वॉर्म आइवरी', '#FAF7F0', 'PIECE', CAST(1.000 AS DECIMAL(12,3)), CAST(1.000 AS DECIMAL(12,3)), CAST(5800.00 AS DECIMAL(12,2)), CAST(NULL AS DECIMAL(12,2)), 'READY_MADE', CAST(2600.00 AS DECIMAL(12,2)), CAST(8.000 AS DECIMAL(12,3)), CAST(3.000 AS DECIMAL(12,3))),
        ('champagne-chanderi-anarkali-set', 'ANK-004-M', 'M', N'Champagne Gold', N'शैम्पेन गोल्ड', '#D6C098', 'PIECE', CAST(1.000 AS DECIMAL(12,3)), CAST(1.000 AS DECIMAL(12,3)), CAST(14900.00 AS DECIMAL(12,2)), CAST(13500.00 AS DECIMAL(12,2)), 'READY_MADE', CAST(7200.00 AS DECIMAL(12,2)), CAST(5.000 AS DECIMAL(12,3)), CAST(2.000 AS DECIMAL(12,3))),
        ('rosewood-silk-sharara-suit', 'SLW-005-L', 'L', N'Muted Rose', N'म्यूटेड रोज़', '#D8B7B5', 'PIECE', CAST(1.000 AS DECIMAL(12,3)), CAST(1.000 AS DECIMAL(12,3)), CAST(12800.00 AS DECIMAL(12,2)), CAST(NULL AS DECIMAL(12,2)), 'READY_MADE', CAST(6000.00 AS DECIMAL(12,2)), CAST(4.000 AS DECIMAL(12,3)), CAST(2.000 AS DECIMAL(12,3))),
        ('ivory-chikankari-cotton-kurti', 'KRT-006-M', 'M', N'Warm Ivory', N'वॉर्म आइवरी', '#FAF7F0', 'PIECE', CAST(1.000 AS DECIMAL(12,3)), CAST(1.000 AS DECIMAL(12,3)), CAST(3400.00 AS DECIMAL(12,2)), CAST(2990.00 AS DECIMAL(12,2)), 'READY_MADE', CAST(1400.00 AS DECIMAL(12,2)), CAST(14.000 AS DECIMAL(12,3)), CAST(4.000 AS DECIMAL(12,3))),
        ('midnight-burgundy-draped-gown', 'GWN-007-S', 'S', N'Deep Burgundy', N'गहरा बरगंडी', '#651E35', 'PIECE', CAST(1.000 AS DECIMAL(12,3)), CAST(1.000 AS DECIMAL(12,3)), CAST(38500.00 AS DECIMAL(12,2)), CAST(NULL AS DECIMAL(12,2)), 'READY_MADE', CAST(18000.00 AS DECIMAL(12,2)), CAST(3.000 AS DECIMAL(12,3)), CAST(1.000 AS DECIMAL(12,3))),
        ('antique-gold-indo-western-cape-set', 'PRT-008-M', 'M', N'Antique Gold', N'एंटीक गोल्ड', '#B89A62', 'PIECE', CAST(1.000 AS DECIMAL(12,3)), CAST(1.000 AS DECIMAL(12,3)), CAST(18900.00 AS DECIMAL(12,2)), CAST(NULL AS DECIMAL(12,2)), 'READY_MADE', CAST(8800.00 AS DECIMAL(12,2)), CAST(5.000 AS DECIMAL(12,3)), CAST(2.000 AS DECIMAL(12,3))),
        ('cream-linen-co-ord-kurta-set', 'RTW-009-M', 'M', N'Champagne Cream', N'शैम्पेन क्रीम', '#F2E9DC', 'PIECE', CAST(1.000 AS DECIMAL(12,3)), CAST(1.000 AS DECIMAL(12,3)), CAST(6200.00 AS DECIMAL(12,2)), CAST(NULL AS DECIMAL(12,2)), 'READY_MADE', CAST(2800.00 AS DECIMAL(12,2)), CAST(9.000 AS DECIMAL(12,3)), CAST(3.000 AS DECIMAL(12,3))),
        ('pure-raw-silk-fabric-ivory', 'FAB-010-IVORY-MTR', 'PER_METER', N'Warm Ivory', N'वॉर्म आइवरी', '#FAF7F0', 'METER', CAST(1.000 AS DECIMAL(12,3)), CAST(0.250 AS DECIMAL(12,3)), CAST(1650.00 AS DECIMAL(12,2)), CAST(NULL AS DECIMAL(12,2)), 'FABRIC', CAST(950.00 AS DECIMAL(12,2)), CAST(45.500 AS DECIMAL(12,3)), CAST(10.000 AS DECIMAL(12,3))),
        ('handloom-banarasi-tissue-fabric-gold', 'FAB-011-GOLD-MTR', 'PER_METER', N'Antique Gold', N'एंटीक गोल्ड', '#B89A62', 'METER', CAST(1.000 AS DECIMAL(12,3)), CAST(0.250 AS DECIMAL(12,3)), CAST(2400.00 AS DECIMAL(12,2)), CAST(NULL AS DECIMAL(12,2)), 'FABRIC', CAST(1450.00 AS DECIMAL(12,2)), CAST(28.000 AS DECIMAL(12,3)), CAST(8.000 AS DECIMAL(12,3)))
    ) AS t (ProductSlug, Sku, SizeCode, ColorNameEn, ColorNameHi, ColorHex, Unit, MinOrderQty, StepQty, SellingPrice, DiscountPrice, InvType, UnitCost, OnHandQty, ReorderThreshold)
)
INSERT INTO dbo.ProductVariants (ProductId, Sku, SizeCode, ColorNameEn, ColorNameHi, ColorHex, Unit, MinOrderQuantity, StepQuantity, SellingPrice, DiscountPrice, IsActive)
SELECT p.ProductId, sv.Sku, sv.SizeCode, sv.ColorNameEn, sv.ColorNameHi, sv.ColorHex, sv.Unit, sv.MinOrderQty, sv.StepQty, sv.SellingPrice, sv.DiscountPrice, 1
FROM SeedVariants sv
INNER JOIN dbo.Products p ON p.Slug = sv.ProductSlug
WHERE NOT EXISTS (SELECT 1 FROM dbo.ProductVariants pv WHERE pv.Sku = sv.Sku);
GO

-- Sync InventoryItems & InventoryVariants for all seeded ProductVariants
DECLARE @SupId3 INT = (SELECT SupplierId FROM dbo.Suppliers WHERE SupplierCode = 'SUP-VARANASI-01');

INSERT INTO dbo.InventoryItems (ItemType, ProductId, SupplierId, Sku, NameEn, NameHi, MaterialType, Unit, ReorderThreshold, IsActive)
SELECT
    CASE WHEN p.ProductType = 'FABRIC_MATERIAL' THEN 'FABRIC' ELSE 'READY_MADE' END,
    p.ProductId,
    @SupId3,
    p.SkuPrefix,
    p.NameEn,
    p.NameHi,
    p.FabricEn,
    CASE WHEN p.ProductType = 'FABRIC_MATERIAL' THEN 'METER' ELSE 'PIECE' END,
    CASE WHEN p.ProductType = 'FABRIC_MATERIAL' THEN 10.000 ELSE 2.000 END,
    1
FROM dbo.Products p
WHERE NOT EXISTS (SELECT 1 FROM dbo.InventoryItems ii WHERE ii.Sku = p.SkuPrefix);
GO

INSERT INTO dbo.InventoryVariants (InventoryItemId, ProductVariantId, VariantCode, ColorNameEn, SizeLabel, UnitCost, SellingPrice, OnHandQuantity, ReservedQuantity)
SELECT
    ii.InventoryItemId,
    pv.ProductVariantId,
    pv.Sku,
    pv.ColorNameEn,
    pv.SizeCode,
    ROUND(pv.SellingPrice * 0.52, 2),
    COALESCE(pv.DiscountPrice, pv.SellingPrice),
    CASE WHEN pv.Unit = 'METER' THEN 42.500 ELSE 6.000 END,
    0.000
FROM dbo.ProductVariants pv
INNER JOIN dbo.Products p ON p.ProductId = pv.ProductId
INNER JOIN dbo.InventoryItems ii ON ii.ProductId = p.ProductId
WHERE NOT EXISTS (SELECT 1 FROM dbo.InventoryVariants iv WHERE iv.ProductVariantId = pv.ProductVariantId);
GO

-- Repair mojibake Hindi columns in ProductVariants, InventoryItems & ProductImages if previously seeded corrupted
UPDATE pv
SET pv.ColorNameHi = CASE pv.Sku
    WHEN 'BRL-001-CUSTOM' THEN N'गहरा क्रिमसन'
    WHEN 'SAR-002-FREE' THEN N'शाही बरगंडी'
    WHEN 'BLS-003-M' THEN N'वॉर्म आइवरी'
    WHEN 'ANK-004-M' THEN N'शैम्पेन गोल्ड'
    WHEN 'SLW-005-L' THEN N'म्यूटेड रोज़'
    WHEN 'KRT-006-M' THEN N'वॉर्म आइवरी'
    WHEN 'GWN-007-S' THEN N'गहरा बरगंडी'
    WHEN 'PRT-008-M' THEN N'एंटीक गोल्ड'
    WHEN 'RTW-009-M' THEN N'शैम्पेन क्रीम'
    WHEN 'FAB-010-IVORY-MTR' THEN N'वॉर्म आइवरी'
    WHEN 'FAB-011-GOLD-MTR' THEN N'एंटीक गोल्ड'
    ELSE pv.ColorNameHi END
FROM dbo.ProductVariants pv
WHERE pv.ColorNameHi LIKE N'%à¤%' OR pv.ColorNameHi LIKE N'%à¥%';

UPDATE ii
SET ii.NameHi = p.NameHi
FROM dbo.InventoryItems ii
INNER JOIN dbo.Products p ON p.ProductId = ii.ProductId
WHERE (ii.NameHi LIKE N'%à¤%' OR ii.NameHi LIKE N'%à¥%' OR ii.NameHi IS NULL)
  AND p.NameHi NOT LIKE N'%à¤%';

UPDATE ii
SET ii.NameHi = N'एंटीक गोल्ड दबका व कसब धागा रील'
FROM dbo.InventoryItems ii
WHERE ii.Sku = 'MAT-ZARI-01' AND (ii.NameHi LIKE N'%à¤%' OR ii.NameHi LIKE N'%à¥%');

UPDATE pi
SET pi.AltTextHi = p.NameHi
FROM dbo.ProductImages pi
INNER JOIN dbo.Products p ON p.ProductId = pi.ProductId
WHERE (pi.AltTextHi LIKE N'%à¤%' OR pi.AltTextHi LIKE N'%à¥%' OR pi.AltTextHi IS NULL)
  AND p.NameHi NOT LIKE N'%à¤%';
GO

-- 4. Raw Tailoring Material Inventory Item (not sold directly on storefront)
DECLARE @SupId4 INT = (SELECT SupplierId FROM dbo.Suppliers WHERE SupplierCode = 'SUP-VARANASI-01');
IF NOT EXISTS (SELECT 1 FROM dbo.InventoryItems WHERE Sku = 'MAT-ZARI-01')
BEGIN
    INSERT INTO dbo.InventoryItems (ItemType, ProductId, SupplierId, Sku, NameEn, NameHi, MaterialType, Unit, ReorderThreshold, IsActive)
    VALUES ('MATERIAL', NULL, @SupId4, 'MAT-ZARI-01', N'Antique Gold Dabka & Kasab Thread Spools', N'एंटीक गोल्ड दबका व कसब धागा रील', N'Metallic Zari', 'ROLL', 5.000, 1);

    DECLARE @MatId BIGINT = SCOPE_IDENTITY();
    INSERT INTO dbo.InventoryVariants (InventoryItemId, ProductVariantId, VariantCode, ColorNameEn, SizeLabel, UnitCost, SellingPrice, OnHandQuantity, ReservedQuantity)
    VALUES (@MatId, NULL, 'MAT-ZARI-01-GOLD', N'Antique Gold', 'ROLL', 420.00, NULL, 18.000, 0.000);
END
GO

-- 5. Product Images pointing to local optimized WebP variants (generated in Milestone 3)
INSERT INTO dbo.ProductImages (ProductId, ProductVariantId, ThumbnailUrl, CardUrl, DetailUrl, Width, Height, AltTextEn, AltTextHi, IsPrimary, DisplayOrder)
SELECT
    p.ProductId,
    NULL,
    N'/images/catalog/' + p.Slug + N'-thumb.webp',
    N'/images/catalog/' + p.Slug + N'-card.webp',
    N'/images/catalog/' + p.Slug + N'-detail.webp',
    800,
    1066,
    p.NameEn,
    p.NameHi,
    1,
    1
FROM dbo.Products p
WHERE NOT EXISTS (SELECT 1 FROM dbo.ProductImages pi WHERE pi.ProductId = p.ProductId AND pi.IsPrimary = 1);
GO

-- 6. Rolling 14-day Sample Appointment Slots (In-Store & Video)
DECLARE @d INT = 1;
WHILE @d <= 14
BEGIN
    DECLARE @SlotDate DATE = DATEADD(DAY, @d, CAST(SWITCHOFFSET(TODATETIMEOFFSET(SYSUTCDATETIME(), '+00:00'), '+05:30') AS DATE));
    -- Skip Sunday (DATEPART(WEEKDAY) with default US Sunday=1; use @@DATEFIRST-independent check)
    IF ((DATEDIFF(DAY, '19000107', @SlotDate) % 7) <> 0)
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM dbo.AvailabilitySlots WHERE SlotDate = @SlotDate AND StartTime = '11:30:00' AND ConsultationMode = 'IN_STORE' AND StaffProfileId IS NULL)
            INSERT INTO dbo.AvailabilitySlots (SlotDate, StartTime, EndTime, ConsultationMode, StaffProfileId, MaxCapacity)
            VALUES (@SlotDate, '11:30:00', '12:15:00', 'IN_STORE', NULL, 2);

        IF NOT EXISTS (SELECT 1 FROM dbo.AvailabilitySlots WHERE SlotDate = @SlotDate AND StartTime = '15:00:00' AND ConsultationMode = 'IN_STORE' AND StaffProfileId IS NULL)
            INSERT INTO dbo.AvailabilitySlots (SlotDate, StartTime, EndTime, ConsultationMode, StaffProfileId, MaxCapacity)
            VALUES (@SlotDate, '15:00:00', '15:45:00', 'IN_STORE', NULL, 2);

        IF NOT EXISTS (SELECT 1 FROM dbo.AvailabilitySlots WHERE SlotDate = @SlotDate AND StartTime = '17:00:00' AND ConsultationMode = 'VIDEO' AND StaffProfileId IS NULL)
            INSERT INTO dbo.AvailabilitySlots (SlotDate, StartTime, EndTime, ConsultationMode, StaffProfileId, MaxCapacity)
            VALUES (@SlotDate, '17:00:00', '17:45:00', 'VIDEO', NULL, 1);
    END
    SET @d = @d + 1;
END
GO
