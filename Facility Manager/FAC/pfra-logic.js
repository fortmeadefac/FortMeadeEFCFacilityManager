/* PFRA walk-test and exemption math for the 707 FSS FAC calculator.
 *
 * Sources (do not invent standards):
 *   AFMAN 36-2905, Air Force Physical Fitness Readiness Program, 24 March 2026
 *   (supersedes DAFMAN 36-2905, 22 April 2022). Walk times: Table 3.1.
 *   Walk scoring: paras 3.6.2, 3.7.3, 3.10.1–3.10.2.
 *   Component weights and minimums: paras 3.1, 3.7.1, 3.7.4.
 *   Exemptions / who may assess: paras 3.9, 3.10.6, 4.1.1–4.1.2.2.
 *   Copy used: https://5thforcesupport.com/wp-content/uploads/2026/04/AFMAN-36-2905.pdf
 *   (unit-hosted copy of the official publication; e-publishing.af.mil returned 403
 *   from this environment). Title page: OPR AF/A1P, certified by SAF/MR, 116 pages.
 *
 * Composite when a component is not scored (a passed 2 km walk, or a component
 * exemption for a member authorized to assess, e.g. an ALC enduring restriction):
 *   AFMAN 36-2905, 3.7.3: if the member passes the walk, “the member will have a
 *   composite score calculated based on the assessed components in the same way
 *   the score will be calculated if the member were exempt from the
 *   cardiorespiratory component.”
 *   The 24 Mar 2026 rewrite does not reprint a worked arithmetic example. The
 *   method used here is the one in the superseded DAFMAN 36-2905, 22 April 2022,
 *   para 3.5.3: (points earned / points possible for the assessed components) × 100,
 *   e.g. (36.4 / 40) × 100 = 91. That is also the only way a walk or cardio-exempt
 *   assessment can reach the ≥ 75 composite required by para 3.1 (remaining
 *   components total at most 50 raw points).
 */
(function (root) {
  "use strict";

  var PFRA_MAX = { body: 20, strength: 15, core: 15, cardio: 50 };
  var PFRA_FLOOR = { strength: 2.5, core: 2.5, cardio: 35 };

  /* Table 3.1. Walk Standards (2 Kilometer). Maximum time, minutes:seconds.
     Age bands are 10 years, unlike the 5-year bands on the point charts. */
  var WALK_MAX_SECONDS = {
    U30_M: 16 * 60 + 16,
    "30_39_M": 16 * 60 + 18,
    "40_49_M": 16 * 60 + 23,
    "50_59_M": 16 * 60 + 40,
    "60_PLUS_M": 16 * 60 + 58,
    U30_F: 17 * 60 + 22,
    "30_39_F": 17 * 60 + 28,
    "40_49_F": 17 * 60 + 49,
    "50_59_F": 18 * 60 + 11,
    "60_PLUS_F": 18 * 60 + 53
  };

  function walkBand(age) {
    var n = Number(age);
    if (!isFinite(n) || n < 0) return null;
    if (n < 30) return "U30";
    if (n < 40) return "30_39";
    if (n < 50) return "40_49";
    if (n < 60) return "50_59";
    return "60_PLUS";
  }

  function sexKey(sex) {
    var s = String(sex == null ? "" : sex).toUpperCase();
    if (s.charAt(0) === "M") return "M";
    if (s.charAt(0) === "F") return "F";
    return null;
  }

  function pfraWalkMaxSeconds(age, sex) {
    var b = walkBand(age);
    var sx = sexKey(sex);
    if (!b || !sx) return null;
    return WALK_MAX_SECONDS[b + "_" + sx];
  }

  function pfraWalkPassed(age, sex, seconds) {
    var max = pfraWalkMaxSeconds(age, sex);
    var sec = Number(seconds);
    if (max == null || !isFinite(sec) || sec < 0) return null;
    return sec <= max;
  }

  function pfraFmtMmss(seconds) {
    var sec = Math.round(Number(seconds));
    if (!isFinite(sec) || sec < 0) return "";
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return m + ":" + (s < 10 ? "0" : "") + s;
  }

  function hasNum(v) {
    return v != null && v !== "" && isFinite(Number(v));
  }

  /* opts: { body, strength, core, cardio, exempt:{body,strength,core,cardio}, walkPassed, walkFailed }
     Points are the chart scores already looked up by the page (0–max for that component). */
  function pfraAssess(opts) {
    opts = opts || {};
    var exIn = opts.exempt || {};
    var walkFailed = !!opts.walkFailed;
    var walkPassed = !!opts.walkPassed && !walkFailed;
    var ex = {
      body: !!exIn.body,
      strength: !!exIn.strength,
      core: !!exIn.core,
      cardio: !!exIn.cardio || walkPassed
    };

    var parts = [
      { id: "body", name: "Body composition", max: PFRA_MAX.body, pts: opts.body, floor: null },
      { id: "strength", name: "Muscular strength", max: PFRA_MAX.strength, pts: opts.strength, floor: PFRA_FLOOR.strength },
      { id: "core", name: "Core endurance", max: PFRA_MAX.core, pts: opts.core, floor: PFRA_FLOOR.core },
      { id: "cardio", name: "Cardiorespiratory", max: PFRA_MAX.cardio, pts: opts.cardio, floor: PFRA_FLOOR.cardio }
    ];

    var earned = 0;
    var possible = 0;
    var assessed = 0;
    var floorsMet = true;
    var missing = [];
    var breakdown = [];
    var i, p, pts, below;

    for (i = 0; i < parts.length; i++) {
      p = parts[i];
      if (ex[p.id]) {
        breakdown.push({ id: p.id, name: p.name, status: "exempt", pts: null, max: p.max });
        continue;
      }
      assessed += 1;
      possible += p.max;
      if (!hasNum(p.pts)) {
        missing.push(p.id);
        breakdown.push({ id: p.id, name: p.name, status: "missing", pts: null, max: p.max });
        continue;
      }
      pts = Number(p.pts);
      below = p.floor != null && pts < p.floor;
      if (below) floorsMet = false;
      earned += pts;
      breakdown.push({ id: p.id, name: p.name, status: "scored", pts: pts, max: p.max, belowFloor: below });
    }

    var out = {
      earned: earned,
      possible: possible,
      assessedCount: assessed,
      componentCount: 4,
      floorsMet: floorsMet,
      walkPassed: walkPassed,
      walkFailed: walkFailed,
      breakdown: breakdown,
      missing: missing,
      composite: null,
      rating: null,
      label: "",
      basis: "",
      excellentBlocked: false,
      notes: []
    };

    if (walkFailed) {
      out.rating = "Fail";
      out.label = "Fail";
      out.basis = "";
      out.notes.push("The 2-kilometer walk is pass or fail and awards no points. A time slower than the Table 3.1 maximum makes the PFRA Unsatisfactory (AFMAN 36-2905, 3.7.3).");
      return out;
    }

    if (possible <= 0) {
      out.rating = "None";
      out.label = "No composite";
      out.notes.push("No components were assessed, so there is no composite score. A composite is calculated only from the components actually assessed (AFMAN 36-2905, 3.7.3 and 3.9). Temporary AF Form 469 component exemptions place a member in PFRA Hold and they are not authorized to take an official PFRA (3.9, 3.10.6, 4.1.2), except members with an approved ALC or commander-approved enduring restriction, who assess the components they are medically cleared to perform (3.9, 4.1.2.1–4.1.2.2).");
      return out;
    }

    if (missing.length) {
      out.rating = "Incomplete";
      out.label = "Incomplete";
      return out;
    }

    out.composite = (earned / possible) * 100;
    out.basis = "Composite based on " + assessed + " of 4 components";

    if (!floorsMet) {
      out.rating = "Fail";
      out.label = "Fail";
      out.notes.push("Each assessed strength and core event must meet its 2.5-point minimum, and an assessed 2-mile run or HAMR must meet its 35-point minimum. Body composition has no minimum (AFMAN 36-2905, 3.1 and 3.7.1). Repetitions or times below the minimum score 0 points (3.7.4).");
    } else if (out.composite < 75) {
      out.rating = "Fail";
      out.label = "Fail";
    } else if (walkPassed) {
      out.rating = "Pass";
      out.label = "Pass";
      out.excellentBlocked = true;
      out.notes.push("The 2-kilometer walk awards no points and cannot apply to an Excellent PFRA score, even if the scaled composite is above 90 (AFMAN 36-2905, 3.7.3 and 3.10.1). Members who meet the walk standard are eligible for the Satisfactory category (3.10.2).");
    } else if (out.composite >= 90) {
      out.rating = "Excellent";
      out.label = "Excellent";
    } else {
      out.rating = "Pass";
      out.label = "Pass";
    }

    return out;
  }

  var api = {
    PFRA_MAX: PFRA_MAX,
    PFRA_FLOOR: PFRA_FLOOR,
    WALK_MAX_SECONDS: WALK_MAX_SECONDS,
    pfraWalkBand: walkBand,
    pfraWalkMaxSeconds: pfraWalkMaxSeconds,
    pfraWalkPassed: pfraWalkPassed,
    pfraFmtMmss: pfraFmtMmss,
    pfraAssess: pfraAssess
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.PfraLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
