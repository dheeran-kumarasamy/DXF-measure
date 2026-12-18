"""Seed TN PWD Schedule of Rates 2025-2026 reference data (equivalent to seedSOR.ts)."""
from __future__ import annotations

import psycopg

from planohub.core.config import load_env_once
from planohub.core.db import resolve_connect_kwargs, resolve_database_url

LABOUR_RESOURCES = [
    ("L-0001", "I", "Skilled Labour", "Mason – First Class", "Day", 992),
    ("L-0002", "I", "Skilled Labour", "Mason – Second Class", "Day", 917),
    ("L-0003", "I", "Skilled Labour", "Carpenter – First Class", "Day", 992),
    ("L-0004", "I", "Skilled Labour", "Carpenter – Second Class", "Day", 917),
    ("L-0005", "I", "Skilled Labour", "Painter – First Class", "Day", 992),
    ("L-0006", "I", "Skilled Labour", "Painter – Second Class", "Day", 917),
    ("L-0007", "I", "Skilled Labour", "Plumber – First Class", "Day", 992),
    ("L-0008", "I", "Skilled Labour", "Plumber – Second Class", "Day", 917),
    ("L-0009", "I", "Skilled Labour", "Electrician – First Class", "Day", 992),
    ("L-0010", "I", "Skilled Labour", "Electrician – Second Class", "Day", 917),
    ("L-0011", "I", "Skilled Labour", "Welder", "Day", 962),
    ("L-0012", "I", "Skilled Labour", "Blacksmith", "Day", 917),
    ("L-0013", "I", "Skilled Labour", "Barbender", "Day", 992),
    ("L-0014", "I", "Skilled Labour", "Tiler / Marble Layer", "Day", 992),
    ("L-0015", "I", "Skilled Labour", "Stone cutter", "Day", 917),
    ("L-0016", "I", "Skilled Labour", "Scaffolder", "Day", 917),
    ("L-0017", "I", "Skilled Labour", "Fitter", "Day", 962),
    ("L-0018", "I", "Skilled Labour", "Crane Operator", "Day", 1050),
    ("L-0019", "I", "Skilled Labour", "Pile Driver Operator", "Day", 1050),
    ("L-0020", "I", "Skilled Labour", "Mixer Operator", "Day", 962),
    ("L-0021", "I", "Semi-Skilled Labour", "Mazdoor – Semi-skilled", "Day", 765),
    ("L-0022", "I", "Unskilled Labour", "Mazdoor – Unskilled", "Day", 706),
    ("L-0023", "I", "Unskilled Labour", "Coolie – Male", "Day", 706),
    ("L-0024", "I", "Unskilled Labour", "Coolie – Female", "Day", 706),
    ("L-0025", "I", "Unskilled Labour", "Bhisti / Water Carrier", "Day", 706),
    ("L-0026", "I", "Unskilled Labour", "Chowkidar / Watchman", "Day", 706),
    ("L-0027", "I", "Head Load", "Head Load – Bricks (per 1000)", "1000 Nos", 450),
    ("L-0028", "I", "Head Load", "Head Load – Sand per Cu.m", "Cu.m", 180),
    ("L-0029", "I", "Head Load", "Head Load – Cement per bag", "Bag (50kg)", 15),
    ("L-0030", "I", "Head Load", "Head Load – Steel per Tonne", "Tonne", 350),
    ("L-0031", "I", "Skilled Labour", "Pump Operator", "Day", 917),
    ("L-0032", "I", "Skilled Labour", "Roller Driver", "Day", 962),
    ("L-0033", "I", "Skilled Labour", "Excavator Operator", "Day", 1050),
    ("L-0034", "I", "Skilled Labour", "Dozer Operator", "Day", 1050),
    ("L-0035", "I", "Skilled Labour", "Grader Operator", "Day", 1050),
    ("L-0036", "I", "Semi-Skilled Labour", "Helper / Mate", "Day", 765),
    ("L-0037", "I", "Skilled Labour", "Glazier", "Day", 917),
    ("L-0038", "I", "Skilled Labour", "Polisher", "Day", 917),
    ("L-0039", "I", "Skilled Labour", "Aluminium Fabricator", "Day", 992),
    ("L-0040", "I", "Skilled Labour", "Waterproofing Applicator", "Day", 992),
]

MATERIAL_RESOURCES = [
    ("M-0001", "II", "Cement", "OPC 53-Grade Cement", "Bag (50kg)", 380, "2523"),
    ("M-0002", "II", "Cement", "PPC Cement", "Bag (50kg)", 350, "2523"),
    ("M-0003", "II", "Cement", "Sulphate Resistant Cement", "Bag (50kg)", 430, "2523"),
    ("M-0004", "II", "Cement", "White Cement", "Kg", 32, "2523"),
    ("M-0005", "II", "Sand & Aggregates", "River Sand (fine)", "Cu.m", 3200, "2505"),
    ("M-0006", "II", "Sand & Aggregates", "M-Sand (manufactured sand)", "Cu.m", 1800, "2505"),
    ("M-0007", "II", "Sand & Aggregates", "Coarse Aggregate 20mm", "Cu.m", 2200, "2517"),
    ("M-0008", "II", "Sand & Aggregates", "Coarse Aggregate 40mm", "Cu.m", 2000, "2517"),
    ("M-0009", "II", "Sand & Aggregates", "Coarse Aggregate 12mm", "Cu.m", 2400, "2517"),
    ("M-0010", "II", "Sand & Aggregates", "Stone Dust / Quarry Dust", "Cu.m", 900, "2517"),
    ("M-0011", "II", "Steel", "TMT Bar Fe-500D (8mm-32mm)", "Tonne", 65000, "7214"),
    ("M-0012", "II", "Steel", "TMT Bar Fe-500D (6mm)", "Tonne", 70000, "7214"),
    ("M-0013", "II", "Steel", "Structural Steel (Angles/Channels)", "Tonne", 72000, "7216"),
    ("M-0014", "II", "Steel", "MS Plate", "Tonne", 74000, "7208"),
    ("M-0015", "II", "Steel", "Binding Wire 18 SWG", "Kg", 80, "7217"),
    ("M-0016", "II", "Bricks & Blocks", "Clay Brick – First Class (23x11x7 cm)", "1000 Nos", 8500, "6901"),
    ("M-0017", "II", "Bricks & Blocks", "Clay Brick – Second Class", "1000 Nos", 6500, "6901"),
    ("M-0018", "II", "Bricks & Blocks", "Fly Ash Brick", "1000 Nos", 5500, "6815"),
    ("M-0019", "II", "Bricks & Blocks", "AAC Block (600x200x200 mm)", "Cu.m", 4200, "6810"),
    ("M-0020", "II", "Bricks & Blocks", "Hollow Concrete Block (40x20x20 cm)", "Nos", 48, "6810"),
    ("M-0021", "II", "Timber", "Teak Wood – First Quality", "Cu.m", 185000, "4403"),
    ("M-0022", "II", "Timber", "Country Wood (Vengai/Neem)", "Cu.m", 75000, "4403"),
    ("M-0023", "II", "Timber", "Plywood – 19mm BWR Grade", "Sq.m", 950, "4412"),
    ("M-0024", "II", "Timber", "Plywood – 12mm MR Grade", "Sq.m", 550, "4412"),
    ("M-0025", "II", "Timber", "Flush Door Shutter 35mm", "Sq.m", 1800, "4418"),
    ("M-0026", "II", "Water & Admixtures", "Water (clean, potable)", "KL (1000L)", 150, "2201"),
    ("M-0027", "II", "Water & Admixtures", "Superplasticizer (conplast SP430)", "Litre", 110, "3824"),
    ("M-0028", "II", "Water & Admixtures", "Retarder Admixture", "Kg", 95, "3824"),
    ("M-0029", "II", "Paints", "Cement Primer", "Litre", 160, "3209"),
    ("M-0030", "II", "Paints", "Acrylic Distemper", "Litre", 110, "3210"),
    ("M-0031", "II", "Paints", "Exterior Emulsion Paint", "Litre", 350, "3209"),
    ("M-0032", "II", "Paints", "Interior Emulsion Paint", "Litre", 280, "3209"),
    ("M-0033", "II", "Paints", "Enamel Paint", "Litre", 400, "3208"),
    ("M-0034", "II", "Paints", "Wood Primer", "Litre", 200, "3208"),
    ("M-0035", "II", "Paints", "Putty (wall)", "Kg", 28, "3214"),
    ("M-0036", "II", "Tiles & Flooring", "Ceramic Floor Tile (30x30 cm)", "Sq.m", 450, "6908"),
    ("M-0037", "II", "Tiles & Flooring", "Vitrified Tile (60x60 cm)", "Sq.m", 750, "6908"),
    ("M-0038", "II", "Tiles & Flooring", "Polished Granite (20mm)", "Sq.m", 1800, "6802"),
    ("M-0039", "II", "Tiles & Flooring", "Shahabad / Cuddapah Stone", "Sq.m", 650, "6802"),
    ("M-0040", "II", "Tiles & Flooring", "Marble Slab (20mm)", "Sq.m", 2200, "6802"),
    ("M-0041", "II", "Pipes & Fittings", "PVC Pipe 110mm SWR", "Rmt", 280, "3917"),
    ("M-0042", "II", "Pipes & Fittings", "PVC Pipe 75mm SWR", "Rmt", 180, "3917"),
    ("M-0043", "II", "Pipes & Fittings", "CPVC Pipe 25mm", "Rmt", 120, "3917"),
    ("M-0044", "II", "Pipes & Fittings", "GI Pipe 25mm Class B", "Rmt", 240, "7306"),
    ("M-0045", "II", "Pipes & Fittings", "CI Pipe 100mm", "Rmt", 800, "7303"),
    ("M-0046", "II", "Waterproofing", "Bitumen (80/100 grade)", "Kg", 65, "2713"),
    ("M-0047", "II", "Waterproofing", "APP Membrane (3mm)", "Sq.m", 210, "6807"),
    ("M-0048", "II", "Waterproofing", "Crystalline Waterproofing Compound", "Kg", 180, "3824"),
    ("M-0049", "II", "Electrical", "PVC Conduit 25mm", "Rmt", 28, "3917"),
    ("M-0050", "II", "Electrical", "Copper Wire 1.5 sq.mm FRLS", "Rmt", 18, "8544"),
    ("M-0051", "II", "Electrical", "Copper Wire 2.5 sq.mm FRLS", "Rmt", 28, "8544"),
    ("M-0052", "II", "Electrical", "Copper Wire 4.0 sq.mm FRLS", "Rmt", 45, "8544"),
    ("M-0053", "II", "Electrical", "MCB Single Pole 16A", "Nos", 320, "8536"),
    ("M-0054", "II", "Glass & Aluminium", "Float Glass 5mm", "Sq.m", 380, "7005"),
    ("M-0055", "II", "Glass & Aluminium", "Toughened Glass 12mm", "Sq.m", 1800, "7007"),
    ("M-0056", "II", "Glass & Aluminium", "Aluminium Section (for windows)", "Kg", 380, "7604"),
    ("M-0057", "II", "Miscellaneous", "Curing Compound", "Litre", 120, "3824"),
    ("M-0058", "II", "Miscellaneous", "Centering Shuttering (steel)", "Sq.m/day", 55, "7308"),
    ("M-0059", "II", "Miscellaneous", "Centering Shuttering (plywood)", "Sq.m/day", 40, "4412"),
    ("M-0060", "II", "Miscellaneous", "Scaffolding (steel pipe)", "Sq.m/day", 35, "7308"),
    ("M-0061", "II", "Lime & Mortar", "Lime – Fat (Shell)", "Cu.m", 6500, "2522"),
    ("M-0062", "II", "Lime & Mortar", "Lime – Hydraulic", "Cu.m", 7500, "2522"),
    ("M-0063", "II", "Lime & Mortar", "Surkhi (brick powder)", "Cu.m", 2500, "2530"),
    ("M-0064", "II", "Roofing", "Mangalore Tile", "1000 Nos", 12000, "6905"),
    ("M-0065", "II", "Roofing", "AC Sheet (Asbestos Cement)", "Sq.m", 320, "6811"),
    ("M-0066", "II", "Roofing", "GI Corrugated Sheet 0.5mm", "Sq.m", 450, "7210"),
    ("M-0067", "II", "Roofing", "Polycarbonate Sheet 2mm", "Sq.m", 550, "3920"),
    ("M-0068", "II", "Concrete", "Ready Mix Concrete M20", "Cu.m", 5200, "3824"),
    ("M-0069", "II", "Concrete", "Ready Mix Concrete M25", "Cu.m", 5600, "3824"),
    ("M-0070", "II", "Concrete", "Ready Mix Concrete M30", "Cu.m", 6200, "3824"),
    ("M-0071", "II", "Doors & Hardware", "MS Door Frame", "Kg", 85, "7308"),
    ("M-0072", "II", "Doors & Hardware", "Tower Bolt (200mm)", "Nos", 120, "8302"),
    ("M-0073", "II", "Doors & Hardware", "Door Handle (SS)", "Pair", 450, "8302"),
    ("M-0074", "II", "Doors & Hardware", "Hinges (100mm SS)", "Pair", 180, "8302"),
    ("M-0075", "II", "Doors & Hardware", "Mortice Lock", "Nos", 650, "8301"),
    ("M-0076", "II", "Sanitary", "WC – White Vitreous China (EWC)", "Nos", 4500, "6910"),
    ("M-0077", "II", "Sanitary", "Wash Basin – White (18x12)", "Nos", 1800, "6910"),
    ("M-0078", "II", "Sanitary", "CP Pillar Cock", "Nos", 650, "8481"),
    ("M-0079", "II", "Sanitary", "Cistern (PVC 10L)", "Nos", 800, "3922"),
    ("M-0080", "II", "Sanitary", "Stainless Steel Sink (24x18)", "Nos", 2500, "7324"),
]

WORK_RATE_RESOURCES = [
    ("W-0001", "III", "Earthwork", "Earthwork Excavation in ordinary soil (manual)", "Cu.m", 200),
    ("W-0002", "III", "Earthwork", "Earthwork Excavation in hard soil (manual)", "Cu.m", 340),
    ("W-0003", "III", "Earthwork", "Earthwork Excavation in rock (blasting)", "Cu.m", 1200),
    ("W-0004", "III", "Earthwork", "Backfilling with excavated earth", "Cu.m", 120),
    ("W-0005", "III", "Earthwork", "Sand filling in foundation", "Cu.m", 180),
    ("W-0006", "III", "Concrete Work", "PCC 1:4:8 (Lime concrete)", "Cu.m", 4200),
    ("W-0007", "III", "Concrete Work", "PCC 1:3:6 (M10)", "Cu.m", 4800),
    ("W-0008", "III", "Concrete Work", "RCC M20 (1:1.5:3) – labour only", "Cu.m", 1200),
    ("W-0009", "III", "Concrete Work", "RCC M25 – labour only", "Cu.m", 1350),
    ("W-0010", "III", "Concrete Work", "RCC M30 – labour only", "Cu.m", 1500),
    ("W-0011", "III", "Masonry", "Brick masonry in CM 1:4 (first class brick)", "Cu.m", 5800),
    ("W-0012", "III", "Masonry", "Brick masonry in CM 1:6 (second class brick)", "Cu.m", 4600),
    ("W-0013", "III", "Masonry", "Random Rubble masonry in CM 1:6", "Cu.m", 3800),
    ("W-0014", "III", "Masonry", "AAC Block masonry in CM 1:6", "Cu.m", 5200),
    ("W-0015", "III", "Masonry", "Hollow Block masonry in CM 1:4", "Sq.m", 640),
    ("W-0016", "III", "Plastering", "Cement plaster 12mm thick CM 1:4", "Sq.m", 220),
    ("W-0017", "III", "Plastering", "Cement plaster 15mm thick CM 1:4", "Sq.m", 260),
    ("W-0018", "III", "Plastering", "Cement plaster 20mm thick CM 1:4", "Sq.m", 310),
    ("W-0019", "III", "Plastering", "Rough Cast Plaster (Pebble Dash)", "Sq.m", 350),
    ("W-0020", "III", "Flooring", "Cement Concrete Flooring 40mm thick (1:2:4)", "Sq.m", 380),
    ("W-0021", "III", "Flooring", "Ceramic Tile Flooring (laying only)", "Sq.m", 420),
    ("W-0022", "III", "Flooring", "Vitrified Tile Flooring (laying only)", "Sq.m", 480),
    ("W-0023", "III", "Flooring", "Granite Flooring (laying only)", "Sq.m", 550),
    ("W-0024", "III", "Flooring", "Marble Flooring (laying only)", "Sq.m", 580),
    ("W-0025", "III", "Painting", "White washing (2 coats)", "Sq.m", 28),
    ("W-0026", "III", "Painting", "Colour washing (2 coats)", "Sq.m", 35),
    ("W-0027", "III", "Painting", "Distempering (2 coats) with primer", "Sq.m", 75),
    ("W-0028", "III", "Painting", "Emulsion painting (2 coats) with primer & putty", "Sq.m", 120),
    ("W-0029", "III", "Painting", "Enamel painting (2 coats) on wood", "Sq.m", 140),
    ("W-0030", "III", "Painting", "Exterior Emulsion painting (2 coats)", "Sq.m", 135),
    ("W-0031", "III", "Steel Work", "Reinforcement steel cutting, bending & placing", "Tonne", 8500),
    ("W-0032", "III", "Steel Work", "Structural steel fabrication & erection", "Tonne", 15000),
    ("W-0033", "III", "Formwork", "Centering & shuttering (slab)", "Sq.m", 380),
    ("W-0034", "III", "Formwork", "Centering & shuttering (beam)", "Sq.m", 450),
    ("W-0035", "III", "Formwork", "Centering & shuttering (column)", "Sq.m", 480),
    ("W-0036", "III", "Formwork", "Centering & shuttering (staircase)", "Sq.m", 550),
    ("W-0037", "III", "Plumbing", "PVC pipe laying 110mm (including joints)", "Rmt", 180),
    ("W-0038", "III", "Plumbing", "CPVC pipe laying 25mm (including joints)", "Rmt", 120),
    ("W-0039", "III", "Plumbing", "WC installation (complete)", "Nos", 1800),
    ("W-0040", "III", "Plumbing", "Wash basin installation", "Nos", 800),
    ("W-0041", "III", "Waterproofing", "Bituminous waterproofing (2 coats)", "Sq.m", 250),
    ("W-0042", "III", "Waterproofing", "APP membrane waterproofing", "Sq.m", 380),
    ("W-0043", "III", "Electrical", "Concealed wiring per point", "Point", 850),
    ("W-0044", "III", "Electrical", "Surface wiring per point", "Point", 550),
    ("W-0045", "III", "Demolition", "Demolition of brick masonry", "Cu.m", 450),
    ("W-0046", "III", "Demolition", "Demolition of RCC", "Cu.m", 2200),
    ("W-0047", "III", "Demolition", "Dismantling of old plaster", "Sq.m", 55),
    ("W-0048", "III", "Roofing", "Mangalore Tile roofing (laying)", "Sq.m", 350),
    ("W-0049", "III", "Roofing", "GI Sheet roofing with purlins", "Sq.m", 650),
    ("W-0050", "III", "Roofing", "RCC roof slab waterproofing (complete)", "Sq.m", 480),
]

LOCATION_ZONES = [
    ("Normal / Plains", "normal", "Standard rate areas – all districts not listed under special zones", 0, 0, 0, 0, 0, ["Chennai", "Coimbatore", "Madurai", "Tiruchirappalli", "Salem", "Tirunelveli", "Erode", "Vellore", "Thoothukudi", "Thanjavur", "Dindigul", "Kanchipuram", "Cuddalore", "Villupuram", "Nagapattinam", "Sivagangai", "Ramanathapuram", "Karur", "Perambalur", "Ariyalur", "Pudukkottai", "Virudhunagar", "Theni", "Tiruppur", "Namakkal", "Dharmapuri", "Krishnagiri"], None),
    ("Hilly Areas – Nilgiris", "hilly", "15% extra on labour, 10% extra on materials for Nilgiris hill areas", 15, 10, 15, 25, 20, ["Nilgiris"], None),
    ("Hilly Areas – Kodaikanal / Yercaud", "hilly", "10% extra on labour for hill stations in Dindigul and Salem", 10, 5, 10, 15, 15, ["Dindigul", "Salem"], ["Kodaikanal", "Yercaud"]),
    ("Remote / Tribal Areas", "remote", "12% extra on labour, 8% materials for remote/tribal belt", 12, 8, 12, 20, 15, ["Dharmapuri", "Krishnagiri", "Tiruvannamalai"], ["Jawadhi Hills", "Yelagiri", "Kalrayan Hills"]),
    ("Coastal Areas", "coastal", "5% extra on materials (corrosion-prone), 3% conveyance for coastal regions", 0, 5, 0, 3, 0, ["Chennai", "Kanchipuram", "Nagapattinam", "Ramanathapuram", "Thoothukudi", "Cuddalore"], None),
    ("Chennai Metropolitan Area", "metro", "8% extra on labour for Chennai metro area due to higher living costs", 8, 0, 5, 0, 5, ["Chennai", "Kanchipuram", "Tiruvallur", "Chengalpattu"], None),
]

CONVEYANCE_SLABS = [
    ("plains", "Sand / Earth / Gravel", 1.00, "Cu.m", 180, 250, 350, 500, 650, 40, 40),
    ("plains", "Cement (Bags)", 1.20, "Tonne", 220, 310, 420, 620, 800, 50, 50),
    ("plains", "Steel / Iron", 1.50, "Tonne", 300, 420, 580, 850, 1100, 60, 60),
    ("plains", "Bricks", 1.10, "1000 Nos", 450, 620, 850, 1200, 1550, 80, 80),
    ("plains", "Stone Aggregate (20mm/40mm)", 1.00, "Cu.m", 200, 280, 380, 550, 720, 45, 45),
    ("plains", "Timber / Wood", 1.30, "Cu.m", 350, 480, 650, 950, 1250, 70, 70),
    ("plains", "Pipes (PVC/GI/CI)", 1.20, "Tonne", 250, 350, 480, 700, 900, 55, 55),
    ("plains", "Tiles / Granite / Marble", 1.40, "Tonne", 280, 390, 540, 780, 1000, 65, 65),
    ("plains", "Miscellaneous / General", 1.00, "Tonne", 200, 280, 380, 550, 720, 50, 50),
    ("hills", "Sand / Earth / Gravel", 1.00, "Cu.m", 250, 350, 490, 700, 910, 55, 55),
    ("hills", "Cement (Bags)", 1.20, "Tonne", 310, 430, 590, 870, 1120, 70, 70),
    ("hills", "Steel / Iron", 1.50, "Tonne", 420, 590, 810, 1190, 1540, 85, 85),
    ("hills", "Bricks", 1.10, "1000 Nos", 630, 870, 1190, 1680, 2170, 110, 110),
    ("hills", "Stone Aggregate (20mm/40mm)", 1.00, "Cu.m", 280, 390, 530, 770, 1010, 60, 60),
    ("hills", "Timber / Wood", 1.30, "Cu.m", 490, 670, 910, 1330, 1750, 100, 100),
    ("hills", "Pipes (PVC/GI/CI)", 1.20, "Tonne", 350, 490, 670, 980, 1260, 75, 75),
    ("hills", "Tiles / Granite / Marble", 1.40, "Tonne", 390, 550, 760, 1090, 1400, 90, 90),
    ("hills", "Miscellaneous / General", 1.00, "Tonne", 280, 390, 530, 770, 1010, 70, 70),
]

TEMPLATES = [
    ("RA-EW-001", "Earthwork Excavation in Ordinary Soil (Manual) – per Cu.m", "Earthwork", "Excavation", "Cu.m", 10, 15, 18, [("L-0022", 0.45, "Unskilled labour (digging)"), ("L-0021", 0.10, "Semi-skilled labour (levelling)")]),
    ("RA-EW-002", "Sand Filling in Foundation & Plinth – per Cu.m", "Earthwork", "Filling", "Cu.m", 10, 15, 18, [("M-0005", 1.25, "River sand with bulkage"), ("L-0022", 0.30, "Unskilled labour (spreading & compaction)"), ("M-0026", 0.05, "Water for compaction")]),
    ("RA-CC-001", "PCC 1:3:6 (M10) in Foundation – per Cu.m", "Concrete Work", "PCC", "Cu.m", 10, 15, 18, [("M-0001", 5.0, "OPC Cement (5 bags/Cu.m for 1:3:6)"), ("M-0005", 0.45, "Sand (fine aggregate)"), ("M-0008", 0.90, "Coarse aggregate 40mm"), ("M-0026", 0.18, "Water"), ("L-0001", 0.15, "Mason"), ("L-0022", 1.00, "Unskilled labour (mixing, placing)"), ("L-0021", 0.25, "Semi-skilled (vibrating, curing)")]),
    ("RA-CC-002", "RCC M20 (1:1.5:3) including Centering & Shuttering – per Cu.m", "Concrete Work", "RCC", "Cu.m", 10, 15, 18, [("M-0001", 8.0, "OPC 53 Grade Cement (8 bags for M20)"), ("M-0005", 0.45, "River sand / M-sand"), ("M-0007", 0.90, "Coarse aggregate 20mm"), ("M-0026", 0.20, "Water"), ("M-0058", 6.00, "Steel centering (6 sqm per cum avg)"), ("L-0001", 0.50, "Mason – First Class"), ("L-0013", 0.30, "Barbender"), ("L-0003", 0.20, "Carpenter (shuttering)"), ("L-0022", 2.00, "Unskilled labour"), ("L-0021", 0.50, "Semi-skilled (vibrating)")]),
    ("RA-BM-001", "Brick Masonry in CM 1:4 (First Class Brick) – per Cu.m", "Masonry", "Brick", "Cu.m", 10, 15, 18, [("M-0016", 0.50, "First class bricks (500 nos per Cu.m = 0.5 x 1000)"), ("M-0001", 1.90, "OPC Cement (for CM 1:4 mortar)"), ("M-0005", 0.27, "Sand for mortar"), ("M-0026", 0.06, "Water"), ("L-0001", 1.50, "Mason"), ("L-0022", 1.00, "Unskilled labour")]),
    ("RA-PL-001", "Cement Plaster 12mm thick CM 1:4 – per Sq.m", "Plastering", "Internal", "Sq.m", 10, 15, 18, [("M-0001", 0.10, "OPC Cement"), ("M-0005", 0.014, "Sand"), ("M-0026", 0.005, "Water"), ("L-0001", 0.12, "Mason"), ("L-0022", 0.06, "Unskilled labour")]),
]

PLINTH_RATES = [
    ("I-A", "RCC Framed – Reinforced Concrete", "Load-bearing walls or RCC frame, RCC roof", "RCC Slab", "Ground Floor", 24500, 2450, 1.5),
    ("I-B", "RCC Framed – with Mangalore Tile", "RCC frame with Mangalore tile roof", "Mangalore Tile", "Ground Floor", 21000, 2100, 1.5),
    ("II-A", "Load Bearing – RCC Roof", "Brick/stone load-bearing walls with RCC roof", "RCC Slab", "Ground Floor", 20500, 2050, 1.5),
    ("II-B", "Load Bearing – AC Sheet", "Brick/stone load-bearing walls with AC sheet roof", "AC Sheet", "Ground Floor", 16800, 1680, 2.0),
    ("II-C", "Load Bearing – Mangalore Tile", "Brick/stone walls with Mangalore tile roof", "Mangalore Tile", "Ground Floor", 17500, 1750, 2.0),
    ("III-A", "Semi-permanent – Tiled Roof", "Country brick walls with tiled roof", "Country Tile", "Ground Floor", 12000, 0, 3.0),
    ("III-B", "Semi-permanent – GI Sheet", "Brick walls with GI sheet roof", "GI Sheet", "Ground Floor", 13500, 0, 2.5),
    ("IV-A", "Temporary – Thatched", "Mud walls with thatched roof", "Thatch", "Ground Floor", 6500, 0, 5.0),
    ("IV-B", "Temporary – Tin Sheet", "Timber/bamboo frame with tin sheet", "Tin Sheet", "Ground Floor", 8000, 0, 4.0),
    ("I-A", "RCC Framed – Reinforced Concrete", "First floor and above", "RCC Slab", "First Floor+", 26950, 2695, 1.5),
    ("II-A", "Load Bearing – RCC Roof", "First floor and above", "RCC Slab", "First Floor+", 22550, 2255, 1.5),
]


def seed_sor(conninfo: str | None = None) -> None:
    load_env_once()
    db_url = conninfo or resolve_database_url()
    with psycopg.connect(db_url, **resolve_connect_kwargs(db_url)) as conn:
        with conn.transaction():
            sor = conn.execute(
                """
                INSERT INTO sor_versions (year, effective_from, effective_to, volume, department, is_active)
                VALUES ('2025-2026', '2025-04-01', '2026-03-31', 'I & II', 'TN PWD', true)
                ON CONFLICT DO NOTHING
                RETURNING id
                """
            ).fetchone()
            if not sor:
                sor = conn.execute(
                    "SELECT id FROM sor_versions WHERE year = '2025-2026' LIMIT 1"
                ).fetchone()
            sor_id = sor[0]

            all_res = [
                (sor_id, c, a, "labour", cat, n, u, r, None) for c, a, cat, n, u, r in LABOUR_RESOURCES
            ] + [
                (sor_id, c, a, "material", cat, n, u, r, h) for c, a, cat, n, u, r, h in MATERIAL_RESOURCES
            ] + [
                (sor_id, c, a, "work_rate", cat, n, u, r, None) for c, a, cat, n, u, r in WORK_RATE_RESOURCES
            ]
            with conn.cursor() as cur:
                cur.executemany(
                    """
                    INSERT INTO resources (sor_version_id, unique_code, annexure, type, category, name, unit, basic_rate, hsn_sac_code)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (sor_version_id, unique_code) DO UPDATE SET
                        basic_rate = EXCLUDED.basic_rate,
                        name = EXCLUDED.name,
                        category = EXCLUDED.category,
                        unit = EXCLUDED.unit,
                        hsn_sac_code = EXCLUDED.hsn_sac_code,
                        updated_at = NOW()
                    """,
                    all_res,
                )

            for z in LOCATION_ZONES:
                exists_z = conn.execute(
                    "SELECT 1 FROM location_zones WHERE sor_version_id = %s AND zone_name = %s LIMIT 1",
                    (sor_id, z[0]),
                ).fetchone()
                if not exists_z:
                    conn.execute(
                        """
                        INSERT INTO location_zones (
                            sor_version_id, zone_name, zone_type, description,
                            labour_extra_percent, material_extra_percent, works_extra_percent,
                            conveyance_extra_percent, head_load_extra_percent,
                            applicable_districts, applicable_areas
                        )
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                        """,
                        (sor_id, *z),
                    )

            for c in CONVEYANCE_SLABS:
                exists_c = conn.execute(
                    "SELECT 1 FROM conveyance_rate_slabs WHERE sor_version_id = %s AND terrain = %s AND material_group = %s LIMIT 1",
                    (sor_id, c[0], c[1]),
                ).fetchone()
                if not exists_c:
                    conn.execute(
                        """
                        INSERT INTO conveyance_rate_slabs (
                            sor_version_id, terrain, material_group, coefficient, unit,
                            rate_0_10km, rate_10_20km, rate_20_40km, rate_40_80km,
                            rate_above_80km, loading_charges, unloading_charges
                        )
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                        """,
                        (sor_id, *c),
                    )

            res_rows = conn.execute(
                "SELECT id, unique_code FROM resources WHERE sor_version_id = %s",
                (sor_id,),
            ).fetchall()
            res_map = {r[1]: r[0] for r in res_rows}

            for code, name, cat, sub, unit, ovh, prf, gst, items in TEMPLATES:
                tmpl = conn.execute(
                    """
                    INSERT INTO rate_templates (code, name, category, sub_category, unit, overhead_percent, profit_percent, gst_percent, is_system)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, true)
                    ON CONFLICT (code) DO UPDATE SET
                        name = EXCLUDED.name,
                        category = EXCLUDED.category,
                        sub_category = EXCLUDED.sub_category,
                        unit = EXCLUDED.unit,
                        overhead_percent = EXCLUDED.overhead_percent,
                        profit_percent = EXCLUDED.profit_percent,
                        gst_percent = EXCLUDED.gst_percent,
                        updated_at = NOW()
                    RETURNING id
                    """,
                    (code, name, cat, sub, unit, ovh, prf, gst),
                ).fetchone()
                tmpl_id = tmpl[0]
                conn.execute("DELETE FROM template_line_items WHERE template_id = %s", (tmpl_id,))
                for idx, (rc, coeff, desc) in enumerate(items, start=1):
                    rid = res_map.get(rc)
                    if not rid:
                        continue
                    conn.execute(
                        """
                        INSERT INTO template_line_items (template_id, resource_id, description, coefficient, sort_order)
                        VALUES (%s, %s, %s, %s, %s)
                        """,
                        (tmpl_id, rid, desc, coeff, idx),
                    )

            for p in PLINTH_RATES:
                exists_p = conn.execute(
                    "SELECT 1 FROM plinth_area_rates WHERE class_code = %s AND roof_type = %s AND floor = %s LIMIT 1",
                    (p[0], p[3], p[4]),
                ).fetchone()
                if not exists_p:
                    conn.execute(
                        """
                        INSERT INTO plinth_area_rates (
                            class_code, class_name, description, roof_type, floor,
                            rate, additional_floor_rate, depreciation_percent, effective_from
                        )
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, '2025-04-01')
                        """,
                        p,
                    )


if __name__ == "__main__":
    seed_sor()
    print("TN PWD SOR seed completed successfully!")
