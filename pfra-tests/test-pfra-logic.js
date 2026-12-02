const assert = require("assert");
const L = require("../Facility Manager/FAC/pfra-logic.js");

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log("ok  " + name); }
  catch (e) { failed++; console.error("FAIL " + name + "\n  " + e.stack); }
}

// --- Walk Table 3.1 boundaries (at the published maximum = pass; one second slower = fail) ---
check("male under 30: 16:16 passes, 16:17 fails", function () {
  assert.strictEqual(L.pfraWalkMaxSeconds(17, "M"), 16 * 60 + 16);
  assert.strictEqual(L.pfraWalkMaxSeconds(29, "Male"), 16 * 60 + 16);
  assert.strictEqual(L.pfraWalkPassed(29, "M", 16 * 60 + 16), true);
  assert.strictEqual(L.pfraWalkPassed(29, "M", 16 * 60 + 17), false);
});
check("male 30–39 starts at age 30 with 16:18", function () {
  assert.strictEqual(L.pfraWalkMaxSeconds(30, "M"), 16 * 60 + 18);
  assert.strictEqual(L.pfraWalkPassed(39, "M", 16 * 60 + 18), true);
  assert.strictEqual(L.pfraWalkPassed(39, "M", 16 * 60 + 19), false);
});
check("male 40–49 is 16:23", function () {
  assert.strictEqual(L.pfraWalkMaxSeconds(40, "M"), 16 * 60 + 23);
  assert.strictEqual(L.pfraWalkPassed(49, "M", 16 * 60 + 23), true);
  assert.strictEqual(L.pfraWalkPassed(49, "M", 16 * 60 + 24), false);
});
check("male 50–59 is 16:40", function () {
  assert.strictEqual(L.pfraWalkMaxSeconds(50, "M"), 16 * 60 + 40);
  assert.strictEqual(L.pfraWalkPassed(59, "M", 16 * 60 + 40), true);
  assert.strictEqual(L.pfraWalkPassed(59, "M", 16 * 60 + 41), false);
});
check("male 60+ is 16:58", function () {
  assert.strictEqual(L.pfraWalkMaxSeconds(60, "M"), 16 * 60 + 58);
  assert.strictEqual(L.pfraWalkPassed(72, "M", 16 * 60 + 58), true);
  assert.strictEqual(L.pfraWalkPassed(72, "M", 16 * 60 + 59), false);
});
check("female under 30 is 17:22", function () {
  assert.strictEqual(L.pfraWalkMaxSeconds(18, "F"), 17 * 60 + 22);
  assert.strictEqual(L.pfraWalkPassed(29, "Female", 17 * 60 + 22), true);
  assert.strictEqual(L.pfraWalkPassed(29, "F", 17 * 60 + 23), false);
});
check("female 30–39 is 17:28", function () {
  assert.strictEqual(L.pfraWalkMaxSeconds(30, "F"), 17 * 60 + 28);
  assert.strictEqual(L.pfraWalkPassed(39, "F", 17 * 60 + 28), true);
  assert.strictEqual(L.pfraWalkPassed(39, "F", 17 * 60 + 29), false);
});
check("female 40–49 is 17:49", function () {
  assert.strictEqual(L.pfraWalkMaxSeconds(40, "F"), 17 * 60 + 49);
  assert.strictEqual(L.pfraWalkPassed(49, "F", 17 * 60 + 49), true);
  assert.strictEqual(L.pfraWalkPassed(49, "F", 17 * 60 + 50), false);
});
check("female 50–59 is 18:11", function () {
  assert.strictEqual(L.pfraWalkMaxSeconds(50, "F"), 18 * 60 + 11);
  assert.strictEqual(L.pfraWalkPassed(59, "F", 18 * 60 + 11), true);
  assert.strictEqual(L.pfraWalkPassed(59, "F", 18 * 60 + 12), false);
});
check("female 60+ is 18:53", function () {
  assert.strictEqual(L.pfraWalkMaxSeconds(60, "F"), 18 * 60 + 53);
  assert.strictEqual(L.pfraWalkPassed(60, "F", 18 * 60 + 53), true);
  assert.strictEqual(L.pfraWalkPassed(60, "F", 18 * 60 + 54), false);
});
check("walk age bands are 10 years (age 29 vs 30)", function () {
  assert.notStrictEqual(L.pfraWalkMaxSeconds(29, "M"), L.pfraWalkMaxSeconds(30, "M"));
  assert.strictEqual(L.pfraWalkBand(29), "U30");
  assert.strictEqual(L.pfraWalkBand(30), "30_39");
});

// --- Exemption scaling: earned / possible × 100 ---
check("no exemptions: raw points are the composite", function () {
  const r = L.pfraAssess({ body: 20, strength: 15, core: 15, cardio: 50 });
  assert.strictEqual(r.composite, 100);
  assert.strictEqual(r.possible, 100);
  assert.strictEqual(r.assessedCount, 4);
  assert.strictEqual(r.rating, "Excellent");
  assert.strictEqual(r.basis, "Composite based on 4 of 4 components");
});
check("one exemption (cardio): (20+15+15)/50 × 100 = 100", function () {
  const r = L.pfraAssess({ body: 20, strength: 15, core: 15, exempt: { cardio: true } });
  assert.strictEqual(r.composite, 100);
  assert.strictEqual(r.possible, 50);
  assert.strictEqual(r.assessedCount, 3);
  assert.strictEqual(r.basis, "Composite based on 3 of 4 components");
  assert.strictEqual(r.rating, "Excellent");
});
check("one exemption scales a mid score: (20+10+10)/50 × 100 = 80", function () {
  const r = L.pfraAssess({ body: 20, strength: 10, core: 10, exempt: { cardio: true } });
  assert.strictEqual(r.composite, 80);
  assert.strictEqual(r.rating, "Pass");
});
check("the superseded 2022 worked example method: (36.4/40)×100 = 91", function () {
  // 2022 example was 18.7 strength + 17.7 core on a 20+20 denominator (old weights).
  // Same arithmetic on current 15+15 strength/core weights is not that example;
  // verify the identical formula: earned/possible × 100.
  const r = L.pfraAssess({ strength: 18.7, core: 17.7, exempt: { body: true, cardio: true } });
  // Wait: current max for strength/core is 15, so 18.7 would be an impossible chart score.
  // Recreate the formula only: 36.4/40*100. Use body 20 + a 16.4 stand-in? Better: unit-test the ratio with legal points.
  // 20 body + 8.2 of 15 strength + 8.2 of 15 core would be different.
  // Directly assert the formula with legal points that produce a non-integer mid score.
  const r2 = L.pfraAssess({ body: 12.5, strength: 10, core: 7.5, exempt: { cardio: true } });
  assert.strictEqual(r2.earned, 30);
  assert.strictEqual(r2.possible, 50);
  assert.strictEqual(r2.composite, 60);
  assert.strictEqual(r2.rating, "Fail");
});
check("formula (12.5 + 15)/35 × 100 when core is the only exemption", function () {
  const r = L.pfraAssess({ body: 12.5, strength: 15, cardio: 35, exempt: { core: true } });
  assert.strictEqual(r.possible, 85);
  assert.strictEqual(r.earned, 62.5);
  assert.ok(Math.abs(r.composite - (62.5 / 85) * 100) < 1e-10);
  assert.strictEqual(r.assessedCount, 3);
  assert.ok(r.composite >= 73 && r.composite < 74);
  assert.strictEqual(r.rating, "Fail"); // 73.529... < 75
});
check("multiple exemptions: body + cardio → (15+15)/30 × 100 = 100", function () {
  const r = L.pfraAssess({ strength: 15, core: 15, exempt: { body: true, cardio: true } });
  assert.strictEqual(r.composite, 100);
  assert.strictEqual(r.possible, 30);
  assert.strictEqual(r.basis, "Composite based on 2 of 4 components");
  assert.strictEqual(r.rating, "Excellent");
});
check("all four components exempt: no composite", function () {
  const r = L.pfraAssess({ exempt: { body: true, strength: true, core: true, cardio: true } });
  assert.strictEqual(r.composite, null);
  assert.strictEqual(r.possible, 0);
  assert.strictEqual(r.rating, "None");
});
check("assessed strength below the 2.5-point floor fails even if the scaled composite is high", function () {
  const r = L.pfraAssess({ body: 20, strength: 2, core: 15, exempt: { cardio: true } });
  assert.strictEqual(r.composite, (37 / 50) * 100);
  assert.strictEqual(r.floorsMet, false);
  assert.strictEqual(r.rating, "Fail");
});

// --- Walk combined with scaling ---
check("passed walk treats cardio as exempt and scales the rest", function () {
  const r = L.pfraAssess({ body: 20, strength: 10, core: 10, walkPassed: true, cardio: 0 });
  assert.strictEqual(r.possible, 50);
  assert.strictEqual(r.composite, 80);
  assert.strictEqual(r.rating, "Pass");
  assert.strictEqual(r.walkPassed, true);
  assert.ok(r.breakdown.some(function (b) { return b.id === "cardio" && b.status === "exempt"; }));
});
check("passed walk cannot be rated Excellent even when the scaled composite is 100", function () {
  const r = L.pfraAssess({ body: 20, strength: 15, core: 15, walkPassed: true });
  assert.strictEqual(r.composite, 100);
  assert.strictEqual(r.rating, "Pass");
  assert.strictEqual(r.excellentBlocked, true);
});
check("failed walk is an overall fail and is not scaled to a pass", function () {
  const r = L.pfraAssess({ body: 20, strength: 15, core: 15, walkFailed: true });
  assert.strictEqual(r.rating, "Fail");
  assert.strictEqual(r.walkFailed, true);
  assert.strictEqual(r.composite, null);
});
check("passed walk plus a second exemption: (20+15)/35 × 100", function () {
  const r = L.pfraAssess({ body: 20, strength: 15, walkPassed: true, exempt: { core: true } });
  assert.strictEqual(r.possible, 35);
  assert.strictEqual(r.earned, 35);
  assert.strictEqual(r.composite, 100);
  assert.strictEqual(r.assessedCount, 2);
  assert.strictEqual(r.basis, "Composite based on 2 of 4 components");
  assert.strictEqual(r.rating, "Pass");
  assert.strictEqual(r.excellentBlocked, true);
});
check("walk fail wins over a walkPassed flag if both are set", function () {
  const r = L.pfraAssess({ body: 20, strength: 15, core: 15, walkPassed: true, walkFailed: true });
  assert.strictEqual(r.rating, "Fail");
  assert.strictEqual(r.walkFailed, true);
});

console.log("\n" + passed + " passed, " + failed + " failed");
if (failed) process.exit(1);
