"""Python port of boq-base.calculator.ts — Imperial Residential BOQ Estimator."""
from __future__ import annotations

import math
from typing import Any, Literal

from pydantic import BaseModel, Field

FloorZone = Literal[
    "GroundFloor",
    "FirstFloor",
    "SecondFloor",
    "ThirdFloor",
    "Terrace",
    "OHT",
    "CompoundWall",
    "OuterFormation",
    "SepticTank",
    "Sump",
    "Elevation",
]

PART_A_ZONES = {"GroundFloor", "FirstFloor", "SecondFloor", "ThirdFloor", "Terrace", "OHT"}
PART_C_ZONES = {"CompoundWall", "OuterFormation", "SepticTank", "Sump", "Elevation"}

STEEL_UNIT_WEIGHT_KG_PER_M: dict[str, float] = {
    "dia8": 0.395,
    "dia10": 0.617,
    "dia12": 0.888,
    "dia16": 1.580,
    "dia20": 2.469,
    "dia25": 3.854,
    "dia32": 6.313,
}

DEFAULT_RATES: dict[str, float] = {
    # Earthwork
    "excavationUpTo5ft": 12.0,
    "excavationAbove5ft": 14.0,
    "backFilling": 8.0,
    "rampFormation": 44.0,
    "bringEarthFromOutside": 44.0,
    # PCC & Misc concrete
    "pcc148": 183.0,
    "msandCushion": 82.0,
    "surkhi": 150.0,
    "screedFlooring": 85.0,
    # RCC – Concrete (excl. steel & centering)
    "rccFooting": 196.0,
    "rccColumn_GF": 230.0,
    "rccColumn_FF": 244.0,
    "rccColumn_SF": 259.0,
    "rccColumn_TF": 275.0,
    "rccColumn_Terrace": 292.0,
    "rccColumn_OHT": 292.0,
    "rccColumn_Compound": 230.0,
    "rccPlinthBeam": 207.0,
    "rccSillLintel_GF": 230.0,
    "rccSillLintel_FF": 244.0,
    "rccSillLintel_SF": 259.0,
    "rccSillLintel_TF": 275.0,
    "rccSillLintel_Terrace": 292.0,
    "rccRoofBeam_GF": 207.0,
    "rccRoofBeam_FF": 219.5,
    "rccRoofBeam_SF": 233.0,
    "rccRoofBeam_TF": 247.0,
    "rccRoofBeam_Terrace": 262.0,
    "rccRoofSlab_GF": 207.0,
    "rccRoofSlab_FF": 219.5,
    "rccRoofSlab_SF": 233.0,
    "rccRoofSlab_TF": 247.0,
    "rccRoofSlab_Terrace": 262.0,
    "rccStaircase_GF": 230.0,
    "rccStaircase_FF": 244.0,
    "rccStaircase_SF": 259.0,
    "rccStaircase_TF": 275.0,
    "rccBaseSlab": 196.0,
    "rccRCWall": 230.0,
    "rccCoverSlab": 207.0,
    # Centering
    "centeringFooting": 70.0,
    "centeringColumn_GF": 70.0,
    "centeringColumn_FF": 75.0,
    "centeringColumn_SF": 80.0,
    "centeringColumn_TF": 85.0,
    "centeringColumn_Terrace": 90.0,
    "centeringPlinthBeam": 70.0,
    "centeringSillLintel": 75.0,
    "centeringRoofBeam": 75.0,
    "centeringRoofSlab": 75.0,
    "centeringStaircase": 105.0,
    "centeringBaseSlab": 70.0,
    "centeringRCWall": 70.0,
    "centeringCoverSlab": 70.0,
    # Steel
    "steelRate_GF": 90000.0,
    "steelRate_FF": 93000.0,
    "steelRate_SF": 95000.0,
    "steelRate_TF": 97000.0,
    "steelRate_Terrace": 99000.0,
    "steelRate_Compound": 91000.0,
    "steelRate_SumpSeptic": 91000.0,
    "steelRate_Elevation": 93000.0,
    # Masonry
    "brickWork9inch": 326.5,
    "brickWork4_5inch": 154.0,
    "brickOnEdge": 120.0,
    "rrMasonry": 153.0,
    # Plaster
    "exteriorPlaster": 67.0,
    "interiorPlaster": 58.0,
    "ceilingPlaster": 54.5,
    "beamColumnPlaster": 72.0,
    # Anti-termite
    "antiTermiteTreatment": 10.0,
    # Flooring
    "vitrifiedTiles": 220.0,
    "antiSkidTiles": 180.0,
    "granite": 280.0,
    "surchargeScreed": 85.0,
    # Painting
    "whiteWash": 6.0,
    "texturePutty": 50.0,
    "interiorEmulsion": 35.0,
    "exteriorApex": 25.0,
    # Waterproofing
    "terraceWaterproofing": 60.0,
    "bathroomWaterproofing": 75.0,
    "sumpWaterproofing": 90.0,
    # Fabrication
    "msGrill": 175.0,
    "msGate": 175.0,
    "balconyHandrail": 1800.0,
    "staircaseRailing": 1500.0,
    # Joinery
    "mainDoor": 35000.0,
    "internalDoor": 12000.0,
    "windows": 450.0,
    # Electrical
    "electricalPerPoint": 2500.0,
    "electricalLumpSumGF": 322080.0,
    # Plumbing
    "plumbingPerFixture": 15000.0,
    "plumbingLumpSumGF": 248880.0,
    # Misc
    "pestControl": 10.0,
    "elevationCladding": 120.0,
    "elevationWorksPerFloor": 5000.0,
    "frpManholecover2x2": 5200.0,
}


def round2(n: float) -> float:
    """JS-parity Math.round(n * 100) / 100."""
    return math.floor(n * 100.0 + 0.5) / 100.0 if n >= 0 else -math.floor(-n * 100.0 + 0.5) / 100.0


class ExcavationQuantities(BaseModel):
    upTo5ft: float = 0.0
    above5ft: float | None = None


class RCCQuantities(BaseModel):
    footing: float | None = None
    column: float | None = None
    plinthBeam: float | None = None
    sillLintel: float | None = None
    roofBeam: float | None = None
    roofSlab: float | None = None
    staircase: float | None = None
    baseSlab: float | None = None
    rcWall: float | None = None
    coverSlab: float | None = None


class CenteringQuantities(BaseModel):
    footing: float | None = None
    column: float | None = None
    plinthBeam: float | None = None
    sillLintel: float | None = None
    roofBeam: float | None = None
    roofSlab: float | None = None
    staircase: float | None = None
    baseSlab: float | None = None
    rcWall: float | None = None
    coverSlab: float | None = None


class SteelByDiameter(BaseModel):
    dia8: float | None = None
    dia10: float | None = None
    dia12: float | None = None
    dia16: float | None = None
    dia20: float | None = None
    dia25: float | None = None
    dia32: float | None = None


class MasonryQuantities(BaseModel):
    nineInch: float | None = None
    fourPointFiveInch: float | None = None
    brickOnEdge: float | None = None


class PlasterQuantities(BaseModel):
    exteriorWalls: float | None = None
    interiorWalls: float | None = None
    ceiling: float | None = None
    beamColumn: float | None = None


class FlooringQuantities(BaseModel):
    vitrifiedTiles: float | None = None
    antiSkidTiles: float | None = None
    granite: float | None = None
    screed: float | None = None


class PaintingQuantities(BaseModel):
    whiteWash: float | None = None
    texturePutty: float | None = None
    interiorEmulsion: float | None = None
    exteriorApex: float | None = None


class WaterproofingQuantities(BaseModel):
    terraceWaterproofing: float | None = None
    bathroomWaterproofing: float | None = None
    sumpWaterproofing: float | None = None


class FabricationQuantities(BaseModel):
    msGrill: float | None = None
    msGate: float | None = None
    balconyHandrail: float | None = None
    staircaseRailing: float | None = None


class JoineryQuantities(BaseModel):
    mainDoor: float | None = None
    internalDoor: float | None = None
    windows: float | None = None


class ElectricalQuantities(BaseModel):
    totalPoints: float | None = None
    dbBoxes: float | None = None
    lumpSum: float | None = None


class PlumbingQuantities(BaseModel):
    totalFixtures: float | None = None
    pipeLength: float | None = None
    lumpSum: float | None = None


class FloorBOQ(BaseModel):
    zone: FloorZone
    builtUpArea: float
    excavation: ExcavationQuantities | None = None
    pcc: float | None = None
    msandCushion: float | None = None
    rcc: RCCQuantities | None = None
    centering: CenteringQuantities | None = None
    steel: SteelByDiameter | None = None
    masonry: MasonryQuantities | None = None
    antiTermite: float | None = None
    backFill: float | None = None
    plaster: PlasterQuantities | None = None
    surkhi: float | None = None
    flooring: FlooringQuantities | None = None
    painting: PaintingQuantities | None = None
    waterproofing: WaterproofingQuantities | None = None
    fabrication: FabricationQuantities | None = None
    joinery: JoineryQuantities | None = None
    electrical: ElectricalQuantities | None = None
    plumbing: PlumbingQuantities | None = None
    riverSandEscalation: float | None = None
    rrMasonry: float | None = None
    rampFormation: float | None = None
    rampPCC: float | None = None
    elevationCladding: float | None = None
    elevationWorks: float | None = None
    pestControl: float | None = None
    manholeCovers: float | None = None
    manholeUnitCost: float | None = None


class ProjectBOQ(BaseModel):
    projectName: str
    clientName: str
    contractor: str
    architect: str | None = None
    date: str
    totalBuiltUpArea: float
    floors: list[FloorBOQ] = Field(default_factory=list)


def calc_steel_weight_mt(steel: SteelByDiameter) -> float:
    total_kg = 0.0
    for dia, unit_wt in STEEL_UNIT_WEIGHT_KG_PER_M.items():
        metres = getattr(steel, dia, None)
        if metres:
            total_kg += metres * unit_wt
    return total_kg / 1000.0


def _li(sno: str, description: str, quantity: float, unit: str, rate: float) -> dict[str, Any]:
    return {
        "sno": sno,
        "description": description,
        "quantity": round2(quantity),
        "unit": unit,
        "rate": rate,
        "amount": round2(quantity * rate),
    }


def _zone_rate(zone: str, mapping: dict[str, str], default_key: str, rates: dict[str, float]) -> float:
    return rates[mapping.get(zone, default_key)]


def estimate_floor(boq: FloorBOQ, rates: dict[str, float] | None = None) -> dict[str, Any]:
    r = {**DEFAULT_RATES, **(rates or {})}
    z = boq.zone

    civil: list[dict[str, Any]] = []
    centering: list[dict[str, Any]] = []
    steel_items: list[dict[str, Any]] = []
    masonry: list[dict[str, Any]] = []
    plaster: list[dict[str, Any]] = []
    flooring: list[dict[str, Any]] = []
    painting: list[dict[str, Any]] = []
    waterproofing: list[dict[str, Any]] = []
    fabrication: list[dict[str, Any]] = []
    joinery: list[dict[str, Any]] = []
    electrical: list[dict[str, Any]] = []
    plumbing: list[dict[str, Any]] = []
    misc: list[dict[str, Any]] = []

    sno = 1

    def next_sno() -> str:
        nonlocal sno
        val = str(sno)
        sno += 1
        return val

    col_rate = _zone_rate(
        z,
        {
            "GroundFloor": "rccColumn_GF",
            "FirstFloor": "rccColumn_FF",
            "SecondFloor": "rccColumn_SF",
            "ThirdFloor": "rccColumn_TF",
            "Terrace": "rccColumn_Terrace",
            "OHT": "rccColumn_Terrace",
            "CompoundWall": "rccColumn_Compound",
        },
        "rccColumn_GF",
        r,
    )
    sill_rate = _zone_rate(
        z,
        {
            "GroundFloor": "rccSillLintel_GF",
            "FirstFloor": "rccSillLintel_FF",
            "SecondFloor": "rccSillLintel_SF",
            "ThirdFloor": "rccSillLintel_TF",
        },
        "rccSillLintel_Terrace",
        r,
    )
    beam_rate = _zone_rate(
        z,
        {
            "GroundFloor": "rccRoofBeam_GF",
            "FirstFloor": "rccRoofBeam_FF",
            "SecondFloor": "rccRoofBeam_SF",
            "ThirdFloor": "rccRoofBeam_TF",
        },
        "rccRoofBeam_Terrace",
        r,
    )
    slab_rate = _zone_rate(
        z,
        {
            "GroundFloor": "rccRoofSlab_GF",
            "FirstFloor": "rccRoofSlab_FF",
            "SecondFloor": "rccRoofSlab_SF",
            "ThirdFloor": "rccRoofSlab_TF",
        },
        "rccRoofSlab_Terrace",
        r,
    )
    stair_rate = _zone_rate(
        z,
        {
            "GroundFloor": "rccStaircase_GF",
            "FirstFloor": "rccStaircase_FF",
            "SecondFloor": "rccStaircase_SF",
            "ThirdFloor": "rccStaircase_TF",
        },
        "rccStaircase_TF",
        r,
    )
    cent_col_rate = _zone_rate(
        z,
        {
            "GroundFloor": "centeringColumn_GF",
            "FirstFloor": "centeringColumn_FF",
            "SecondFloor": "centeringColumn_SF",
            "ThirdFloor": "centeringColumn_TF",
        },
        "centeringColumn_Terrace",
        r,
    )
    st_rate = _zone_rate(
        z,
        {
            "GroundFloor": "steelRate_GF",
            "FirstFloor": "steelRate_FF",
            "SecondFloor": "steelRate_SF",
            "ThirdFloor": "steelRate_TF",
            "Terrace": "steelRate_Terrace",
            "OHT": "steelRate_Terrace",
            "CompoundWall": "steelRate_Compound",
            "SepticTank": "steelRate_SumpSeptic",
            "Sump": "steelRate_SumpSeptic",
            "Elevation": "steelRate_Elevation",
        },
        "steelRate_GF",
        r,
    )

    # Excavation
    if boq.excavation:
        if boq.excavation.upTo5ft > 0:
            civil.append(
                _li(
                    next_sno(),
                    "Excavation in ordinary soils, upto 5'0\" depth",
                    boq.excavation.upTo5ft,
                    "Cft",
                    r["excavationUpTo5ft"],
                )
            )
        if (boq.excavation.above5ft or 0) > 0:
            civil.append(
                _li(
                    next_sno(),
                    "Excavation in ordinary soils, above 5'0\" depth",
                    boq.excavation.above5ft or 0,
                    "Cft",
                    r["excavationAbove5ft"],
                )
            )

    if (boq.pcc or 0) > 0:
        civil.append(
            _li(
                next_sno(),
                "PCC 1:4:8 using 40mm aggregate, 150mm layers, compacted",
                boq.pcc or 0,
                "Cft",
                r["pcc148"],
            )
        )

    if (boq.msandCushion or 0) > 0:
        civil.append(
            _li(
                next_sno(),
                "Supply and laying of M-sand as cushioning layer",
                boq.msandCushion or 0,
                "Cft",
                r["msandCushion"],
            )
        )

    if boq.rcc:
        rcc = boq.rcc
        rcc_specs = [
            (rcc.footing, "RCC 1:1.5:3 M20 – Footing (excl. steel & shuttering)", r["rccFooting"]),
            (rcc.column, f"RCC 1:1.5:3 M20 – Column (excl. steel & shuttering) [{z}]", col_rate),
            (rcc.plinthBeam, "RCC 1:1.5:3 M20 – Plinth Beam (excl. steel & shuttering)", r["rccPlinthBeam"]),
            (rcc.sillLintel, f"RCC 1:1.5:3 M20 – Sill & Lintel (excl. steel & shuttering) [{z}]", sill_rate),
            (rcc.roofBeam, f"RCC 1:1.5:3 M20 – Roof Beam (excl. steel & shuttering) [{z}]", beam_rate),
            (rcc.roofSlab, f"RCC 1:1.5:3 M20 – Roof Slab (excl. steel & shuttering) [{z}]", slab_rate),
            (rcc.staircase, f"RCC 1:1.5:3 M20 – Staircase (excl. steel & shuttering) [{z}]", stair_rate),
            (rcc.baseSlab, "RCC 1:1.5:3 M20 – Base Slab (Sump/Septic)", r["rccBaseSlab"]),
            (rcc.rcWall, "RCC 1:1.5:3 M20 – RC Wall (Sump/Septic)", r["rccRCWall"]),
            (rcc.coverSlab, "RCC 1:1.5:3 M20 – Cover Slab (Sump/Septic)", r["rccCoverSlab"]),
        ]
        for qty, desc, rate in rcc_specs:
            if (qty or 0) > 0:
                civil.append(_li(next_sno(), desc, qty or 0, "Cft", rate))

    if (boq.rrMasonry or 0) > 0:
        civil.append(
            _li(
                next_sno(),
                "RR Masonry using RR Stone in CM 1:7 – compound wall footing",
                boq.rrMasonry or 0,
                "Cft",
                r["rrMasonry"],
            )
        )

    if (boq.rampFormation or 0) > 0:
        civil.append(
            _li(next_sno(), "Ramp Formation", boq.rampFormation or 0, "Cft", r["rampFormation"])
        )
    if (boq.rampPCC or 0) > 0:
        civil.append(_li(next_sno(), "Ramp PCC 1:4:8", boq.rampPCC or 0, "Cft", r["pcc148"]))

    if (boq.backFill or 0) > 0:
        civil.append(
            _li(
                next_sno(),
                "Back filling in foundations incl. watering & compacting in 150mm layers",
                boq.backFill or 0,
                "Cft",
                r["backFilling"],
            )
        )

    if (boq.surkhi or 0) > 0:
        civil.append(
            _li(
                next_sno(),
                "Supply and laying of surkhi using brick bats",
                boq.surkhi or 0,
                "Cft",
                r["surkhi"],
            )
        )

    if boq.flooring and (boq.flooring.screed or 0) > 0:
        civil.append(
            _li(
                next_sno(),
                'Supply and laying of screed flooring 3" thick over PCC',
                boq.flooring.screed or 0,
                "Sft",
                r["screedFlooring"],
            )
        )

    if z == "OuterFormation" and (boq.backFill or 0) > 0 and civil:
        last = civil[-1]
        if "Back filling" in last["description"]:
            civil[-1] = _li(
                last["sno"],
                "Bringing selected earth from outside & backfilling in layers",
                boq.backFill or 0,
                "Cft",
                r["bringEarthFromOutside"],
            )

    if (boq.antiTermite or 0) > 0:
        civil.append(
            _li(
                next_sno(),
                "Pest control – Anti-termite treatment",
                boq.antiTermite or 0,
                "Sft",
                r["antiTermiteTreatment"],
            )
        )

    if (boq.pestControl or 0) > 0 and not (boq.antiTermite and boq.antiTermite == boq.pestControl):
        misc.append(
            _li(
                next_sno(),
                "Pest control treatment",
                boq.pestControl or 0,
                "Sft",
                r["antiTermiteTreatment"],
            )
        )

    if (boq.manholeCovers or 0) > 0:
        misc.append(
            _li(
                next_sno(),
                "Supply and fixing of 2'x2' FRP Manhole covers",
                boq.manholeCovers or 0,
                "Nos",
                boq.manholeUnitCost if boq.manholeUnitCost is not None else r["frpManholecover2x2"],
            )
        )

    if boq.centering:
        c = boq.centering
        cent_specs = [
            (c.footing, "Centering & deshuttering – Footing", r["centeringFooting"]),
            (c.column, f"Centering & deshuttering – Column [{z}]", cent_col_rate),
            (c.plinthBeam, "Centering & deshuttering – Plinth Beam", r["centeringPlinthBeam"]),
            (c.sillLintel, "Centering & deshuttering – Sill & Lintel", r["centeringSillLintel"]),
            (c.roofBeam, "Centering & deshuttering – Roof Beam", r["centeringRoofBeam"]),
            (c.roofSlab, "Centering & deshuttering – Roof Slab", r["centeringRoofSlab"]),
            (c.staircase, "Centering & deshuttering – Staircase", r["centeringStaircase"]),
            (c.baseSlab, "Centering & deshuttering – Base Slab", r["centeringBaseSlab"]),
            (c.rcWall, "Centering & deshuttering – RC Wall", r["centeringRCWall"]),
            (c.coverSlab, "Centering & deshuttering – Cover Slab", r["centeringCoverSlab"]),
        ]
        for qty, desc, rate in cent_specs:
            if (qty or 0) > 0:
                centering.append(_li(next_sno(), desc, qty or 0, "Sft", rate))

    if boq.steel:
        weight_mt = calc_steel_weight_mt(boq.steel)
        if weight_mt > 0:
            steel_items.append(
                _li(
                    next_sno(),
                    f"TOR Steel Fe-500 – supply, cut, bend, bind & fix in position [{z}]",
                    weight_mt,
                    "MT",
                    st_rate,
                )
            )

    if boq.masonry:
        m = boq.masonry
        if (m.nineInch or 0) > 0:
            masonry.append(
                _li(
                    next_sno(),
                    'Masonry CM 1:5, 9" thick – Wire-cut bricks incl. scaffolding & curing',
                    m.nineInch or 0,
                    "Cft",
                    r["brickWork9inch"],
                )
            )
        if (m.fourPointFiveInch or 0) > 0:
            masonry.append(
                _li(
                    next_sno(),
                    'Masonry CM 1:5, 4.5" thick – Wire-cut bricks incl. scaffolding & curing',
                    m.fourPointFiveInch or 0,
                    "Sft",
                    r["brickWork4_5inch"],
                )
            )
        if (m.brickOnEdge or 0) > 0:
            masonry.append(
                _li(
                    next_sno(),
                    'Brick on edge using fly-ash bricks CM 1:5, 9" thick (compound)',
                    m.brickOnEdge or 0,
                    "Rft",
                    r["brickOnEdge"],
                )
            )

    if boq.plaster:
        p = boq.plaster
        for qty, desc, key in [
            (p.exteriorWalls, "Plastering – exterior walls, CM 1:5, 20mm thick incl. mesh at joints", "exteriorPlaster"),
            (p.interiorWalls, "Plastering – interior walls, CM 1:5, 20mm thick", "interiorPlaster"),
            (p.ceiling, "Plastering – ceiling, CM 1:5, 20mm thick", "ceilingPlaster"),
            (p.beamColumn, "Plastering – exposed beams & columns, CM 1:5, 20mm thick", "beamColumnPlaster"),
        ]:
            if (qty or 0) > 0:
                plaster.append(_li(next_sno(), desc, qty or 0, "Sft", r[key]))

    if boq.flooring:
        f = boq.flooring
        for qty, desc, key in [
            (f.vitrifiedTiles, "Vitrified tile flooring – supply & fix incl. adhesive & grouting", "vitrifiedTiles"),
            (f.antiSkidTiles, "Anti-skid tile flooring (bathroom/utility) – supply & fix", "antiSkidTiles"),
            (f.granite, "Granite / natural stone flooring – supply & fix", "granite"),
        ]:
            if (qty or 0) > 0:
                flooring.append(_li(next_sno(), desc, qty or 0, "Sft", r[key]))

    if boq.painting:
        p = boq.painting
        for qty, desc, key in [
            (p.whiteWash, "White wash – 2 coats over plastered / concrete surface", "whiteWash"),
            (p.texturePutty, "Texture putty – supply & application", "texturePutty"),
            (p.interiorEmulsion, "Interior emulsion – 2 coats primer + 2 coats finish", "interiorEmulsion"),
            (p.exteriorApex, "Exterior apex ultima – 2 coats primer + 2 coats apex", "exteriorApex"),
        ]:
            if (qty or 0) > 0:
                painting.append(_li(next_sno(), desc, qty or 0, "Sft", r[key]))

    if boq.waterproofing:
        w = boq.waterproofing
        for qty, desc, key in [
            (w.terraceWaterproofing, "Waterproofing – terrace / roof slab (crystalline / membrane)", "terraceWaterproofing"),
            (w.bathroomWaterproofing, "Waterproofing – bathroom & wet areas", "bathroomWaterproofing"),
            (w.sumpWaterproofing, "Waterproofing – Sump (crystalline coating)", "sumpWaterproofing"),
        ]:
            if (qty or 0) > 0:
                waterproofing.append(_li(next_sno(), desc, qty or 0, "Sft", r[key]))

    if boq.fabrication:
        f = boq.fabrication
        for qty, desc, unit, key in [
            (f.msGrill, "MS grill – supply & fix incl. enamel paint", "Sft", "msGrill"),
            (f.msGate, "MS gate – supply & fix incl. enamel paint", "Kgs", "msGate"),
            (f.balconyHandrail, "Balcony handrail – SS / MS fabricated", "Rft", "balconyHandrail"),
            (f.staircaseRailing, "Staircase railing – SS / MS fabricated", "Rft", "staircaseRailing"),
        ]:
            if (qty or 0) > 0:
                fabrication.append(_li(next_sno(), desc, qty or 0, unit, r[key]))

    if boq.joinery:
        j = boq.joinery
        for qty, desc, unit, key in [
            (j.mainDoor, "Main door – teak / engineered wood frame & shutter incl. hardware", "Nos", "mainDoor"),
            (j.internalDoor, "Internal flush door – frame & shutter incl. hardware", "Nos", "internalDoor"),
            (j.windows, "UPVC / aluminium windows – supply & fix", "Sft", "windows"),
        ]:
            if (qty or 0) > 0:
                joinery.append(_li(next_sno(), desc, qty or 0, unit, r[key]))

    if boq.electrical:
        e = boq.electrical
        if e.lumpSum and e.lumpSum > 0:
            electrical.append(_li(next_sno(), "Electrical works with fittings (lump sum)", 1, "LS", e.lumpSum))
        elif (e.totalPoints or 0) > 0:
            electrical.append(
                _li(next_sno(), "Electrical wiring & fittings – per point", e.totalPoints or 0, "Nos", r["electricalPerPoint"])
            )

    if boq.plumbing:
        p = boq.plumbing
        if p.lumpSum and p.lumpSum > 0:
            plumbing.append(_li(next_sno(), "Plumbing works with fittings (lump sum)", 1, "LS", p.lumpSum))
        elif (p.totalFixtures or 0) > 0:
            plumbing.append(
                _li(next_sno(), "Plumbing – CPVC/UPVC piping & fixtures", p.totalFixtures or 0, "Nos", r["plumbingPerFixture"])
            )

    if (boq.elevationCladding or 0) > 0:
        misc.append(_li(next_sno(), "Elevation works – texture / cladding", boq.elevationCladding or 0, "Sft", r["elevationCladding"]))

    if (boq.riverSandEscalation or 0) > 0:
        misc.append(_li(next_sno(), "River sand escalation for plastering (Kerala river sand)", 1, "LS", boq.riverSandEscalation or 0))

    def sum_items(items: list[dict[str, Any]]) -> float:
        return sum(float(i["amount"]) for i in items)

    subtotal_civil = sum_items(civil) + sum_items(centering) + sum_items(steel_items) + sum_items(masonry) + sum_items(plaster)
    subtotal_flooring = sum_items(flooring)
    subtotal_painting = sum_items(painting)
    subtotal_fabrication = sum_items(fabrication)
    subtotal_joineries = sum_items(joinery)
    subtotal_electrical = sum_items(electrical)
    subtotal_plumbing = sum_items(plumbing)
    subtotal_waterproofing = sum_items(waterproofing)
    subtotal_misc = sum_items(misc)

    floor_total = round2(
        subtotal_civil
        + subtotal_flooring
        + subtotal_painting
        + subtotal_fabrication
        + subtotal_joineries
        + subtotal_electrical
        + subtotal_plumbing
        + subtotal_waterproofing
        + subtotal_misc
    )

    return {
        "zone": z,
        "builtUpArea": boq.builtUpArea,
        "civil": civil,
        "centering": centering,
        "steel": steel_items,
        "masonry": masonry,
        "plaster": plaster,
        "flooring": flooring,
        "painting": painting,
        "waterproofing": waterproofing,
        "fabrication": fabrication,
        "joinery": joinery,
        "electrical": electrical,
        "plumbing": plumbing,
        "misc": misc,
        "subtotalCivil": round2(subtotal_civil),
        "subtotalFlooring": round2(subtotal_flooring),
        "subtotalPainting": round2(subtotal_painting),
        "subtotalFabrication": round2(subtotal_fabrication),
        "subtotalJoineries": round2(subtotal_joineries),
        "subtotalElectrical": round2(subtotal_electrical),
        "subtotalPlumbing": round2(subtotal_plumbing),
        "subtotalWaterproofing": round2(subtotal_waterproofing),
        "subtotalMisc": round2(subtotal_misc),
        "floorTotal": floor_total,
    }


def estimate_project(project: ProjectBOQ, rates: dict[str, float] | None = None) -> dict[str, Any]:
    r = {**DEFAULT_RATES, **(rates or {})}
    floor_estimates = [estimate_floor(f, r) for f in project.floors]

    part_a_floors = [f for f in floor_estimates if f["zone"] in PART_A_ZONES]
    part_c_floors = [f for f in floor_estimates if f["zone"] in PART_C_ZONES]

    part_a_civil = sum(f["subtotalCivil"] for f in part_a_floors)
    part_a_flooring = sum(f["subtotalFlooring"] for f in part_a_floors)
    part_a_painting = sum(
        p["amount"] for f in part_a_floors for p in f["painting"] if "white wash" in p["description"].lower()
    )
    part_a_fabrication = sum(
        i["amount"] for f in part_a_floors for i in f["fabrication"] if "grill" in i["description"].lower()
    )
    part_a_joineries = sum(f["subtotalJoineries"] for f in part_a_floors)
    part_a_electrical = sum(f["subtotalElectrical"] for f in part_a_floors)
    part_a_plumbing = sum(f["subtotalPlumbing"] for f in part_a_floors)
    part_a_river_sand = sum(
        m["amount"] for f in part_a_floors for m in f["misc"] if "river sand" in m["description"].lower()
    )

    part_a_total = round2(
        part_a_civil
        + part_a_flooring
        + part_a_painting
        + part_a_fabrication
        + part_a_joineries
        + part_a_electrical
        + part_a_plumbing
        + part_a_river_sand
    )

    part_b_painting = sum(
        p["amount"] for f in part_a_floors for p in f["painting"] if "white wash" not in p["description"].lower()
    )
    part_b_fabrication = sum(
        i["amount"] for f in part_a_floors for i in f["fabrication"] if "grill" not in i["description"].lower()
    )
    part_b_waterproofing = sum(f["subtotalWaterproofing"] for f in part_a_floors)
    part_b_balcony_handrails = sum(
        i["amount"]
        for f in part_a_floors
        for i in f["fabrication"]
        if "handrail" in i["description"].lower() or "balcony" in i["description"].lower()
    )
    part_b_elevation = sum(
        m["amount"] for f in part_a_floors for m in f["misc"] if "elevation" in m["description"].lower()
    )
    part_b_total = round2(part_b_painting + part_b_fabrication + part_b_waterproofing + part_b_elevation)

    part_c_civil = sum(f["subtotalCivil"] for f in part_c_floors)
    part_c_elevation = sum(
        m["amount"] for f in part_c_floors for m in f["misc"] if "elevation" in m["description"].lower()
    )
    part_c_fabrication = sum(f["subtotalFabrication"] for f in part_c_floors)
    part_c_waterproofing = sum(f["subtotalWaterproofing"] for f in part_c_floors)
    part_c_total = round2(part_c_civil + part_c_elevation + part_c_fabrication + part_c_waterproofing)

    grand_total = round2(part_a_total + part_b_total + part_c_total)
    bua = project.totalBuiltUpArea if project.totalBuiltUpArea > 0 else 1.0

    return {
        "projectName": project.projectName,
        "clientName": project.clientName,
        "contractor": project.contractor,
        "date": project.date,
        "totalBuiltUpArea": project.totalBuiltUpArea,
        "floorEstimates": floor_estimates,
        "partA": {
            "civil": round2(part_a_civil),
            "flooring": round2(part_a_flooring),
            "painting": round2(part_a_painting),
            "fabrication": round2(part_a_fabrication),
            "joineries": round2(part_a_joineries),
            "electrical": round2(part_a_electrical),
            "plumbing": round2(part_a_plumbing),
            "riverSandEscalation": round2(part_a_river_sand),
            "total": part_a_total,
            "ratePerSft": round2(part_a_total / bua),
        },
        "partB": {
            "painting": round2(part_b_painting),
            "fabrication": round2(part_b_fabrication),
            "waterproofing": round2(part_b_waterproofing),
            "balconyHandrails": round2(part_b_balcony_handrails),
            "elevationWorks": round2(part_b_elevation),
            "total": part_b_total,
            "ratePerSft": round2(part_b_total / bua),
        },
        "partC": {
            "civil": round2(part_c_civil),
            "elevation": round2(part_c_elevation),
            "fabrication": round2(part_c_fabrication),
            "waterproofing": round2(part_c_waterproofing),
            "total": part_c_total,
        },
        "grandTotal": grand_total,
        "grandTotalRatePerSft": round2(grand_total / bua),
    }


def format_inr(amount: float) -> str:
    return f"₹{amount:,.2f}"


def generate_report(est: dict[str, Any]) -> str:
    pa = est["partA"]
    pb = est["partB"]
    pc = est["partC"]
    lines = [
        f"Project: {est['projectName']} | Client: {est['clientName']} | Area: {est['totalBuiltUpArea']} Sft",
        f"Part A Total: {format_inr(pa['total'])} ({format_inr(pa['ratePerSft'])}/Sft)",
        f"Part B Total: {format_inr(pb['total'])} ({format_inr(pb['ratePerSft'])}/Sft)",
        f"Part C Total: {format_inr(pc['total'])}",
        f"GRAND TOTAL : {format_inr(est['grandTotal'])} ({format_inr(est['grandTotalRatePerSft'])}/Sft)",
    ]
    return "\n".join(lines)
