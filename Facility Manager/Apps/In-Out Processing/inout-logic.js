/* Member tracking date rules and staffing math. Pure functions, no DOM.
 * Works in old Safari (ES5) and in Node for tests.
 *
 * Dates are YYYY-MM-DD strings in Eastern time. Rules:
 *  - A member counts toward their work area from the incoming date through the
 *    day BEFORE the outbound date. No outbound date = stays counted.
 *  - Indoc days count as present (they have arrived).
 *  - Staff added from the staff list may have no incoming date: they count as
 *    already here. Anyone without sex or work area is "needs details" and is
 *    left out of every list except Needs details, and out of staffing counts.
 *  - Outbound date (Mai's rule): when Indoc Day 2 is set, the day before it,
 *    except Monday Indoc 2 uses the Friday before (minus 3 days). Auto, not
 *    typed. No Indoc Day 2: use the saved or typed outbound date (optional).
 *  - Status (first match wins):
 *      Departed      outbound date is today or earlier
 *      Incoming      today is before the incoming date
 *      Indoc         arrived, and an indoc day is today or later
 *      Leaving soon  outbound date within SOON_DAYS days
 *      On Station    everyone else who has arrived
 */
(function (root, factory) {
    if (typeof module === "object" && module.exports) module.exports = factory();
    else root.InOutLogic = factory();
})(this, function () {
    var SOON_DAYS = 30;
    var AREAS = ["FAC", "EFC AM", "EFC PM"];
    var SEXES = ["Male", "Female"];
    var WINDOWS = [30, 60, 90];

    function ok(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || "")); }
    function toUtc(s) {
        if (!ok(s)) return null;
        var p = s.split("-");
        return Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    }
    function fromUtc(t) {
        var d = new Date(t);
        var m = d.getUTCMonth() + 1, day = d.getUTCDate();
        return d.getUTCFullYear() + "-" + (m < 10 ? "0" : "") + m + "-" + (day < 10 ? "0" : "") + day;
    }
    /* YYYY-MM-DD -> local Date at local midnight, with NO UTC shift.
       (new Date("2026-12-09") would be UTC midnight = Dec 8 in Eastern time.) */
    function parseLocalYmd(s) {
        if (!ok(s)) return null;
        var p = s.split("-");
        var y = Number(p[0]), m = Number(p[1]), d = Number(p[2]);
        var date = new Date(y, m - 1, d);
        if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null;
        return date;
    }
    function validYmd(s) { return parseLocalYmd(s) !== null; }
    function weekday(s) { var t = toUtc(s); return t === null ? -1 : new Date(t).getUTCDay(); }
    /* Indoc Day 2 -> outbound: day before, or Friday before when Indoc 2 is a Monday. */
    function autoOutbound(s) {
        if (!validYmd(s)) return "";
        return addDays(s, weekday(s) === 1 ? -3 : -1);
    }
    /* Outbound date to show and count: computed from Indoc Day 2 when set, else the saved value. */
    function outboundFor(r) {
        if (!r) return "";
        if (validYmd(r.indocDay2)) return autoOutbound(r.indocDay2);
        return ok(r.outboundDate) ? r.outboundDate : "";
    }
    /* Copy of a record with outboundDate set by the rule; keeps the saved value as storedOutboundDate. */
    function normalize(r) {
        var out = {}, k;
        for (k in r) if (Object.prototype.hasOwnProperty.call(r, k)) out[k] = r[k];
        if (out.storedOutboundDate === undefined) out.storedOutboundDate = ok(r.outboundDate) ? r.outboundDate : "";
        out.outboundDate = outboundFor(r);
        return out;
    }
    function addDays(s, n) { var t = toUtc(s); return t === null ? "" : fromUtc(t + n * 86400000); }
    function daysBetween(a, b) {
        var x = toUtc(a), y = toUtc(b);
        if (x === null || y === null) return null;
        return Math.round((y - x) / 86400000);
    }
    function needsDetails(r) { return !r || !r.sex || !r.area; }
    function arrived(r, day) {
        if (ok(r.incomingDate)) return day >= r.incomingDate;
        return !!r.staffId;
    }
    function present(r, day) {
        if (!r || r.archived || needsDetails(r)) return false;
        if (!arrived(r, day)) return false;
        if (ok(r.outboundDate) && day >= r.outboundDate) return false;
        return true;
    }
    function nextIndoc(r, today) {
        if (ok(r.indocDay1) && r.indocDay1 >= today) return r.indocDay1;
        if (ok(r.indocDay2) && r.indocDay2 >= today) return r.indocDay2;
        return "";
    }
    function statusOf(r, today) {
        if (ok(r.outboundDate) && r.outboundDate <= today) return "DEPARTED";
        if (!arrived(r, today)) return "INCOMING";
        if (nextIndoc(r, today)) return "INDOC";
        if (ok(r.outboundDate) && daysBetween(today, r.outboundDate) <= SOON_DAYS) return "LEAVING";
        return "ONSTATION";
    }
    function count(records, area, sex, day) {
        var n = 0, i;
        for (i = 0; i < records.length; i++) {
            var r = records[i];
            if (r.area === area && r.sex === sex && present(r, day)) n++;
        }
        return n;
    }
    /* For each area and sex: count now, minimum, shortfall, and for 30/60/90 days
       the lowest count, the first day it reaches that low, and the first day below minimum. */
    function staffing(records, minimums, today) {
        var out = [], a, s, w, d;
        var horizon = WINDOWS[WINDOWS.length - 1];
        for (a = 0; a < AREAS.length; a++) {
            var area = AREAS[a];
            var mins = (minimums && minimums[area]) || {};
            var row = { area: area, total: 0, sexes: {} };
            for (s = 0; s < SEXES.length; s++) {
                var sex = SEXES[s];
                var min = Number(mins[sex === "Male" ? "male" : "female"]) || 0;
                var now = count(records, area, sex, today);
                var info = { now: now, min: min, short: Math.max(0, min - now), windows: {}, firstShort: "" };
                var low = now, lowDate = today;
                for (d = 0; d <= horizon; d++) {
                    var day = addDays(today, d);
                    var c = d === 0 ? now : count(records, area, sex, day);
                    if (c < low) { low = c; lowDate = day; }
                    if (!info.firstShort && min > 0 && c < min) info.firstShort = day;
                    for (w = 0; w < WINDOWS.length; w++) {
                        if (d === WINDOWS[w]) info.windows[WINDOWS[w]] = { low: low, date: lowDate, short: Math.max(0, min - low) };
                    }
                }
                row.sexes[sex] = info;
                row.total += now;
            }
            row.minTotal = row.sexes.Male.min + row.sexes.Female.min;
            out.push(row);
        }
        return out;
    }
    return {
        SOON_DAYS: SOON_DAYS, AREAS: AREAS, SEXES: SEXES, WINDOWS: WINDOWS,
        ok: ok, addDays: addDays, parseLocalYmd: parseLocalYmd, validYmd: validYmd, weekday: weekday,
        autoOutbound: autoOutbound, outboundFor: outboundFor, normalize: normalize, daysBetween: daysBetween, needsDetails: needsDetails,
        present: present, nextIndoc: nextIndoc, statusOf: statusOf,
        count: count, staffing: staffing
    };
});
