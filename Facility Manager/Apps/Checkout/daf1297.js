/* =========================================================
   DAF 1297 — TEMPORARY ISSUE RECEIPT (patron equipment checkout)
   Eagle Fitness Center · vanilla ES5 (old iPad Safari safe)

   Loaded after checkout.html's main script. It wraps four of that page's
   global functions so checkout.html itself only needs a <link> and a <script>:
     submitCheckout        – Patron tab: opens the DAF 1297 first; the signed
                             form is sent with the normal checkoutCreate.
     postCheckout          – attaches the signed form to checkoutCreate, and
                             reads the saved-receipt index from checkoutList.
     renderGroup           – adds "View DAF 1297" to open patron cards.
     renderReturnedCheckout– adds "View DAF 1297" to returned patron items.
     renderGroupItem       – adds an EMPTY "Received by initials" box (typed by hand,
                             never pre-filled) beside Return on open
                             patron items that have a 1297; postCheckout sends them
                             with checkoutReturn. They print in the form's last column.
   Backend: Checkout.js (tab "DAF 1297"), action checkoutDaf1297Get.
========================================================= */
(function () {
    "use strict";
    if (typeof submitCheckout !== "function" || typeof postCheckout !== "function") return;

    var MAX_LINES = 11;
    var INITIALS_HEAD = "RETURN RECEIVED BY (INITIALS)";
    var ACK_TEXT = "I acknowledge receipt of and responsibility IAW DAFI 23-111 for the items described below and will return them by the return date indicated.";
    var SIG_W = 400, SIG_H = 100;          // stored signature size (small PNG)
    var SIG_MAX_CHARS = 45000;              // stays under the 50,000-char cell limit
    var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    var origSubmit = submitCheckout;
    var origPost = postCheckout;
    var origRenderGroup = typeof renderGroup === "function" ? renderGroup : null;
    var origRenderItem = typeof renderGroupItem === "function" ? renderGroupItem : null;
    var origRenderReturned = typeof renderReturnedCheckout === "function" ? renderReturnedCheckout : null;

    var receiptIndex = {};   // batchId -> {id, dateOfIssue, ...}
    var pending = null;      // daf1297 payload to attach to the next patron checkoutCreate
    var fill = null;         // current fill-in state
    var strokes = [];        // signature strokes in pad CSS pixels
    var padSize = { w: 0, h: 0 };
    var overlay, pad;

    /* ---------------- small helpers ---------------- */
    function el(tag, cls, text) {
        var n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text != null) n.textContent = text;
        return n;
    }
    function trim(v) { return String(v == null ? "" : v).replace(/^\s+|\s+$/g, ""); }
    function p2(n) { return (n < 10 ? "0" : "") + n; }
    function isoDay(d) { return d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate()); }
    function showDay(s) {
        var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ""));
        if (!m) return String(s || "");
        return parseInt(m[3], 10) + " " + MONTHS[parseInt(m[2], 10) - 1] + " " + m[1];
    }
    function unitToUi(unit) {
        var u = trim(unit).toLowerCase();
        var map = { each: "EA", ea: "EA", pair: "PR", pr: "PR", set: "SE", box: "BX", pack: "PG", pkg: "PG", package: "PG", roll: "RO", bottle: "BT", case: "CS", kit: "KT", dozen: "DZ" };
        if (map[u]) return map[u];
        return u ? u.substring(0, 2).toUpperCase() : "EA";
    }
    function staffName(id) {
        var list = typeof checkoutStaff !== "undefined" && checkoutStaff ? checkoutStaff : [];
        var i;
        for (i = 0; i < list.length; i++) if (String(list[i].id) === String(id)) return list[i].name || "";
        return "";
    }
    function digits(v) { return String(v || "").replace(/[^0-9]/g, ""); }
    function phoneOk10(v) { var d = digits(v); return d.length === 10 || (d.length === 11 && d.charAt(0) === "1"); }
    function setMsg(text, good) {
        var n = document.getElementById("d97Msg");
        if (!n) return;
        n.textContent = text || "";
        n.className = good ? "d97-msg good" : "d97-msg";
    }

    /* ---------------- overlay shell ---------------- */
    function buildShell() {
        if (overlay) return;
        overlay = el("div");
        overlay.id = "daf1297Overlay";
        overlay.setAttribute("role", "dialog");
        overlay.setAttribute("aria-label", "DAF 1297 Temporary Issue Receipt");
        document.body.appendChild(overlay);

        pad = el("div");
        pad.id = "daf1297Pad";
        var box = el("div", "d97-pad-box");
        box.appendChild(el("h3", "", "ISSUED TO: SIGNATURE"));
        box.appendChild(el("p", "", "Sign with your finger (or the mouse) inside the box."));
        var wrap = el("div", "d97-pad-wrap");
        var canvas = el("canvas");
        canvas.id = "d97PadCanvas";
        wrap.appendChild(canvas);
        wrap.appendChild(el("div", "d97-pad-line"));
        box.appendChild(wrap);
        var actions = el("div", "d97-pad-actions");
        var clear = el("button", "", "Clear"); clear.type = "button"; clear.id = "d97PadClear";
        var cancel = el("button", "", "Cancel"); cancel.type = "button"; cancel.id = "d97PadCancel";
        var done = el("button", "primary", "Done"); done.type = "button"; done.id = "d97PadDone";
        actions.appendChild(clear); actions.appendChild(cancel); actions.appendChild(done);
        box.appendChild(actions);
        pad.appendChild(box);
        document.body.appendChild(pad);
        clear.onclick = function () { strokes = []; redrawPad(); };
        cancel.onclick = function () { closePad(false); };
        done.onclick = function () { closePad(true); };
        bindPad(canvas);
    }
    function openOverlay() {
        buildShell();
        overlay.className = "open";
        document.body.classList.add("daf1297-open");
        overlay.scrollTop = 0;
    }
    function closeOverlay() {
        if (!overlay) return;
        overlay.className = "";
        document.body.classList.remove("daf1297-open");
        document.body.classList.remove("daf1297-printing");
        while (overlay.firstChild) overlay.removeChild(overlay.firstChild);
        fill = null;
    }
    function toolbar(title, buttons) {
        var bar = el("div", "d97-toolbar");
        var row = el("div", "d97-toolbar-row");
        row.appendChild(el("div", "d97-title", title));
        var i;
        for (i = 0; i < buttons.length; i++) {
            var b = el("button", "d97-btn" + (buttons[i].primary ? " primary" : ""), buttons[i].text);
            b.type = "button";
            if (buttons[i].id) b.id = buttons[i].id;
            b.onclick = buttons[i].onclick;
            row.appendChild(b);
        }
        bar.appendChild(row);
        var msg = el("div", "d97-msg");
        msg.id = "d97Msg";
        msg.setAttribute("role", "status");
        bar.appendChild(msg);
        return bar;
    }

    /* ---------------- the form (shared by fill + saved view) ----------------
       data: {issuedTo, dutyPhone, issuedByName, orgnAcctNo, dateOfIssue, returnDate,
              signature, items:[{stockNumber, description, ui, qty}]}
       inputs (fill mode only): map of field name -> element to place in the box   */
    function buildForm(data, inputs) {
        inputs = inputs || {};
        var f = el("div", "f1297");
        var top = el("table", "f1297-top");
        var cg = el("colgroup");
        var widths = ["52%", "16%", "16%", "16%"];
        var i;
        for (i = 0; i < widths.length; i++) { var c = el("col"); c.style.width = widths[i]; cg.appendChild(c); }
        top.appendChild(cg);
        var tb = el("tbody");

        var r0 = el("tr");
        var ack = el("td", "f1297-ack", ACK_TEXT);
        ack.colSpan = 4;
        r0.appendChild(ack);
        tb.appendChild(r0);

        function cell(label, key, value, cls, span, labelNode) {
            var td = el("td", cls || "");
            if (span) td.colSpan = span;
            td.appendChild(labelNode || el("span", "lbl", label));
            if (inputs[key]) td.appendChild(inputs[key]);
            else td.appendChild(el("span", "val", value || ""));
            return td;
        }

        var r1 = el("tr", "f1297-r1");
        var sigTd = el("td", inputs.signature ? "patron-fill" : "");
        var sigCell = el("div", "f1297-sigcell");
        sigCell.appendChild(el("span", "lbl", "ISSUED TO: SIGNATURE"));
        var sigBox = inputs.signature || el("div", "f1297-sigbox");
        if (!inputs.signature && data.signature) {
            var img = el("img"); img.alt = "Signature"; img.src = data.signature; sigBox.appendChild(img);
        }
        sigCell.appendChild(sigBox);
        sigTd.appendChild(sigCell);
        r1.appendChild(sigTd);
        r1.appendChild(cell("DUTY PHONE", "dutyPhone", data.dutyPhone, inputs.dutyPhone ? "patron-fill" : ""));
        r1.appendChild(cell("ISSUED BY", "issuedBy", data.issuedByName, inputs.issuedBy ? "staff-fill" : "", 2));
        tb.appendChild(r1);

        var r2 = el("tr", "f1297-r2");
        var nameLbl = el("span", "lbl", "ISSUED TO: NAME, GRADE, ORGN ");
        nameLbl.appendChild(el("i", "", "(Type or print)"));
        r2.appendChild(cell("", "issuedTo", data.issuedTo, inputs.issuedTo ? "patron-fill" : "", 0, nameLbl));
        r2.appendChild(cell("ORGN ACCT NO.", "orgnAcctNo", data.orgnAcctNo, inputs.orgnAcctNo ? "staff-fill" : ""));
        r2.appendChild(cell("DATE OF ISSUE", "dateOfIssue", showDay(data.dateOfIssue), inputs.dateOfIssue ? "staff-fill" : ""));
        r2.appendChild(cell("RETURN DATE", "returnDate", showDay(data.returnDate), inputs.returnDate ? "staff-fill" : ""));
        tb.appendChild(r2);
        top.appendChild(tb);
        f.appendChild(top);

        var items = el("table", "f1297-items");
        var cg2 = el("colgroup");
        var w2 = ["20%", "55%", "6%", "6%", "13%"];
        for (i = 0; i < w2.length; i++) { var c2 = el("col"); c2.style.width = w2[i]; cg2.appendChild(c2); }
        items.appendChild(cg2);
        var thead = el("thead");
        var hr = el("tr");
        var heads = ["STOCK NUMBER", "DESCRIPTION OF ITEM", "U/I", "QNTY", INITIALS_HEAD];
        for (i = 0; i < heads.length; i++) hr.appendChild(el("th", "", heads[i]));
        thead.appendChild(hr);
        items.appendChild(thead);
        var body = el("tbody");
        var list = data.items || [];
        for (i = 0; i < MAX_LINES; i++) {
            var line = list[i];
            var tr = el("tr");
            var rowInputs = inputs.lines && inputs.lines[i] ? inputs.lines[i] : null;
            var tdS = el("td", rowInputs ? "staff-fill" : "");
            if (rowInputs) tdS.appendChild(rowInputs.stockNumber); else tdS.textContent = line ? (line.stockNumber || "") : "";
            var tdD = el("td", "", line ? (line.description || "") : "");
            var tdU = el("td", "c" + (rowInputs ? " staff-fill" : ""));
            if (rowInputs) tdU.appendChild(rowInputs.ui); else tdU.textContent = line ? (line.ui || "") : "";
            var tdQ = el("td", "c", line ? String(line.qty == null ? "" : line.qty) : "");
            // Receiver's initials on return: blank until the item comes back (or for a hand-initialed paper copy).
            var tdI = el("td", "c ini", line && line.returnInitials ? String(line.returnInitials) : "");
            tr.appendChild(tdS); tr.appendChild(tdD); tr.appendChild(tdU); tr.appendChild(tdQ); tr.appendChild(tdI);
            body.appendChild(tr);
        }
        items.appendChild(body);
        f.appendChild(items);

        var foot = el("div", "f1297-foot");
        var l = el("div", "l");
        l.appendChild(el("b", "", "DAF 1297, 20260323"));
        l.appendChild(el("br"));
        l.appendChild(document.createTextNode("Prescribed by: DAFMAN23-300"));
        foot.appendChild(l);
        foot.appendChild(el("div", "m", "PREVIOUS EDITION WILL BE USED."));
        foot.appendChild(el("div", "r", "TEMPORARY ISSUE RECEIPT"));
        f.appendChild(foot);
        return f;
    }

    /* ---------------- fill-in view ---------------- */
    function input(type, cls, value, attrs) {
        var n = el("input", "fld" + (cls ? " " + cls : ""));
        n.type = type;
        n.value = value || "";
        n.setAttribute("autocomplete", "off");
        var k;
        for (k in attrs) if (attrs.hasOwnProperty(k)) n.setAttribute(k, attrs[k]);
        return n;
    }
    function selectedLines(items) {
        var out = [];
        var i;
        for (i = 0; i < items.length; i++) {
            var it = typeof findListedItem === "function" ? findListedItem(items[i].itemId) : null;
            out.push({
                itemId: items[i].itemId,
                description: it ? it.name : "Item",
                ui: unitToUi(it ? it.unit : "Each"),
                qty: items[i].qty,
                stockNumber: it && it.stockNumber ? String(it.stockNumber) : ""
            });
        }
        return out;
    }
    function openFill(items) {
        var today = new Date();
        var tomorrow = new Date(today.getTime() + 24 * 3600000);
        var issuerSel = document.getElementById("checkoutIssuer");
        var issuerId = issuerSel ? issuerSel.value : "";
        if (!issuerId && typeof checkoutMe !== "undefined" && checkoutMe) issuerId = String(checkoutMe.id || "");
        var lines = selectedLines(items);
        strokes = [];
        fill = { lines: lines, signature: "" };

        var inputs = {};
        inputs.issuedTo = input("text", "", trim((document.getElementById("checkoutPatronName") || {}).value), { maxlength: "80", placeholder: "e.g. SSgt Jane Doe, 707 FSS", id: "d97Name" });
        inputs.dutyPhone = input("tel", "", trim((document.getElementById("checkoutPatronPhone") || {}).value), { maxlength: "20", placeholder: "(301) 555-1234", id: "d97Phone" });
        var sel = el("select", "fld");
        sel.id = "d97IssuedBy";
        var list = typeof checkoutStaff !== "undefined" && checkoutStaff ? checkoutStaff : [];
        var o0 = el("option", "", "Choose staff"); o0.value = ""; sel.appendChild(o0);
        var i;
        for (i = 0; i < list.length; i++) { var o = el("option", "", list[i].name || "Staff member"); o.value = String(list[i].id); sel.appendChild(o); }
        sel.value = issuerId;
        if (sel.value !== issuerId) sel.value = "";
        inputs.issuedBy = sel;
        inputs.orgnAcctNo = input("text", "", "", { maxlength: "30", placeholder: "Optional", id: "d97Acct" });
        inputs.dateOfIssue = input("date", "", isoDay(today), { id: "d97Issue" });
        inputs.returnDate = input("date", "", isoDay(tomorrow), { id: "d97Return" });
        inputs.lines = [];
        for (i = 0; i < lines.length; i++) {
            inputs.lines.push({
                stockNumber: input("text", "d97-stock", lines[i].stockNumber, { maxlength: "24", "aria-label": "Stock number, line " + (i + 1) }),
                ui: input("text", "c d97-ui", lines[i].ui, { maxlength: "4", "aria-label": "U/I, line " + (i + 1) })
            });
        }
        var sigBox = el("div", "f1297-sigbox");
        sigBox.id = "d97SigBox";
        sigBox.setAttribute("role", "button");
        sigBox.setAttribute("tabindex", "0");
        sigBox.setAttribute("aria-label", "Tap to sign");
        sigBox.onclick = openPad;
        sigBox.appendChild(el("div", "d97-tap", "Tap to sign"));
        inputs.signature = sigBox;

        openOverlay();
        while (overlay.firstChild) overlay.removeChild(overlay.firstChild);
        overlay.appendChild(toolbar("DAF 1297 · Temporary Issue Receipt", [
            { text: "Cancel", onclick: function () { pending = null; closeOverlay(); } },
            { text: "Sign and check out", primary: true, id: "d97Submit", onclick: submitFill }
        ]));
        var guide = el("div", "d97-guide");
        guide.appendChild(document.createTextNode("Patron: fill in the yellow boxes and tap the signature box to sign."));
        guide.appendChild(el("span", "d97-key patron"));
        guide.appendChild(document.createTextNode("Patron"));
        guide.appendChild(el("span", "d97-key staff"));
        guide.appendChild(document.createTextNode("Staff (stock number and U/I fill from Inventory and can be changed; Orgn Acct No., dates, Issued By). The last column is initialed by whoever receives the items back."));
        overlay.appendChild(guide);
        var page = el("div", "d97-page");
        page.appendChild(buildForm({ items: lines }, inputs));
        overlay.appendChild(page);
        fill.inputs = inputs;
    }
    function setSigPreview(dataUrl) {
        var box = document.getElementById("d97SigBox");
        if (!box) return;
        while (box.firstChild) box.removeChild(box.firstChild);
        if (dataUrl) {
            var img = el("img"); img.alt = "Signature"; img.src = dataUrl; box.appendChild(img);
        } else box.appendChild(el("div", "d97-tap", "Tap to sign"));
    }
    function submitFill() {
        if (!fill) return;
        var inp = fill.inputs;
        var name = trim(inp.issuedTo.value).replace(/\s+/g, " ");
        var phone = trim(inp.dutyPhone.value);
        var issuedBy = inp.issuedBy.value;
        var acct = trim(inp.orgnAcctNo.value);
        var doi = trim(inp.dateOfIssue.value);
        var ret = trim(inp.returnDate.value);
        if (name.length < 2) { setMsg("Patron: enter your name, grade and organization."); inp.issuedTo.focus(); return; }
        if (/[0-9]{6,}/.test(name)) { setMsg("Do not enter an ID number. Name, grade and organization only."); return; }
        if (!phoneOk10(phone)) { setMsg("Patron: enter a 10-digit duty phone number."); inp.dutyPhone.focus(); return; }
        if (!fill.signature) { setMsg("Patron: tap the signature box and sign."); return; }
        if (!issuedBy) { setMsg("Staff: choose who issued the items."); return; }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(doi)) { setMsg("Staff: enter the date of issue."); return; }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(ret)) { setMsg("Staff: enter the return date."); return; }
        if (ret < doi) { setMsg("The return date cannot be before the date of issue."); return; }
        if (/[<>]/.test(acct)) { setMsg("Orgn Acct No. cannot contain < or >."); return; }
        var lines = [];
        var i;
        for (i = 0; i < fill.lines.length; i++) {
            var sn = trim(inp.lines[i].stockNumber.value);
            var ui = trim(inp.lines[i].ui.value).toUpperCase();
            if (/[<>]/.test(sn + ui)) { setMsg("Stock number and U/I cannot contain < or >."); return; }
            lines.push({ stockNumber: sn, ui: ui });
        }
        // Hand the patron fields to the normal checkout form, then submit it.
        document.getElementById("checkoutPatronName").value = name;
        document.getElementById("checkoutPatronPhone").value = phone;
        var issuerSel = document.getElementById("checkoutIssuer");
        if (issuerSel) issuerSel.value = issuedBy;
        pending = { orgnAcctNo: acct, dateOfIssue: doi, returnDate: ret, signature: fill.signature, lines: lines };
        fill.preview = { issuedTo: name, dutyPhone: phone, issuedByName: staffName(issuedBy), orgnAcctNo: acct, dateOfIssue: doi, returnDate: ret, signature: fill.signature };
        setMsg("Saving...", true);
        var btn = document.getElementById("d97Submit");
        if (btn) btn.disabled = true;
        origSubmit();
        // The page's own checks failed before anything was sent.
        if (typeof checkoutBusy !== "undefined" && !checkoutBusy) {
            pending = null;
            if (btn) btn.disabled = false;
            var pageMsg = document.getElementById("checkoutMessage");
            setMsg((pageMsg && pageMsg.textContent) || "Could not save the checkout.");
        }
    }

    /* ---------------- signature pad ---------------- */
    function padCanvas() { return document.getElementById("d97PadCanvas"); }
    function sizePad() {
        var c = padCanvas();
        var w = c.parentNode.clientWidth || 600;
        var h = Math.round(w / 4);
        if (h < 120) h = 120;
        var ratio = window.devicePixelRatio || 1;
        padSize.w = w; padSize.h = h;
        c.style.height = h + "px";
        c.width = Math.round(w * ratio);
        c.height = Math.round(h * ratio);
        var ctx = c.getContext("2d");
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    }
    function drawStrokes(ctx, scaleX, scaleY, width) {
        ctx.lineWidth = width;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.strokeStyle = "#000";
        ctx.fillStyle = "#000";
        var s, p;
        for (s = 0; s < strokes.length; s++) {
            var pts = strokes[s];
            if (!pts.length) continue;
            if (pts.length === 1) {
                ctx.beginPath();
                ctx.arc(pts[0].x * scaleX, pts[0].y * scaleY, width / 2, 0, Math.PI * 2);
                ctx.fill();
                continue;
            }
            ctx.beginPath();
            ctx.moveTo(pts[0].x * scaleX, pts[0].y * scaleY);
            for (p = 1; p < pts.length; p++) ctx.lineTo(pts[p].x * scaleX, pts[p].y * scaleY);
            ctx.stroke();
        }
    }
    function redrawPad() {
        var c = padCanvas();
        var ctx = c.getContext("2d");
        ctx.clearRect(0, 0, padSize.w, padSize.h);
        drawStrokes(ctx, 1, 1, 3);
    }
    function bindPad(c) {
        var drawing = false;
        function pt(clientX, clientY) {
            var r = c.getBoundingClientRect();
            return { x: Math.round((clientX - r.left) * 10) / 10, y: Math.round((clientY - r.top) * 10) / 10 };
        }
        function start(x, y) { drawing = true; strokes.push([pt(x, y)]); redrawPad(); }
        function move(x, y) {
            if (!drawing) return;
            var s = strokes[strokes.length - 1];
            var q = pt(x, y), last = s[s.length - 1];
            if (Math.abs(q.x - last.x) + Math.abs(q.y - last.y) < 1.5) return;
            s.push(q);
            var ctx = c.getContext("2d");
            ctx.lineWidth = 3; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#000";
            ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(q.x, q.y); ctx.stroke();
        }
        function end() { drawing = false; }
        if (window.PointerEvent) {
            c.addEventListener("pointerdown", function (e) { e.preventDefault(); if (c.setPointerCapture) { try { c.setPointerCapture(e.pointerId); } catch (ignore) {} } start(e.clientX, e.clientY); });
            c.addEventListener("pointermove", function (e) { if (drawing) e.preventDefault(); move(e.clientX, e.clientY); });
            c.addEventListener("pointerup", end);
            c.addEventListener("pointercancel", end);
        } else {
            // iPad Safari before 13 has no Pointer Events.
            c.addEventListener("touchstart", function (e) { e.preventDefault(); var t = e.changedTouches[0]; start(t.clientX, t.clientY); }, false);
            c.addEventListener("touchmove", function (e) { e.preventDefault(); var t = e.changedTouches[0]; move(t.clientX, t.clientY); }, false);
            c.addEventListener("touchend", function (e) { e.preventDefault(); end(); }, false);
            c.addEventListener("touchcancel", end, false);
            c.addEventListener("mousedown", function (e) { e.preventDefault(); start(e.clientX, e.clientY); }, false);
            c.addEventListener("mousemove", function (e) { move(e.clientX, e.clientY); }, false);
            window.addEventListener("mouseup", end, false);
        }
    }
    var savedStrokes = [];
    function openPad() {
        buildShell();
        savedStrokes = strokes.slice(0);
        pad.className = "open";
        sizePad();
        redrawPad();
    }
    function exportSignature() {
        var out = document.createElement("canvas");
        out.width = SIG_W; out.height = SIG_H;
        var ctx = out.getContext("2d");
        // Crop to the drawn area so the signature fills the box on the form.
        var minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9, s, p;
        for (s = 0; s < strokes.length; s++) for (p = 0; p < strokes[s].length; p++) {
            var q = strokes[s][p];
            if (q.x < minX) minX = q.x; if (q.y < minY) minY = q.y;
            if (q.x > maxX) maxX = q.x; if (q.y > maxY) maxY = q.y;
        }
        var pad0 = 8;
        minX -= pad0; minY -= pad0; maxX += pad0; maxY += pad0;
        var bw = Math.max(maxX - minX, 40), bh = Math.max(maxY - minY, 10);
        var scale = Math.min(SIG_W / bw, SIG_H / bh);
        var offX = (SIG_W - bw * scale) / 2 - minX * scale;
        var offY = (SIG_H - bh * scale) / 2 - minY * scale;
        ctx.setTransform(1, 0, 0, 1, offX, offY);
        drawStrokes(ctx, scale, scale, Math.max(1.6, Math.min(3, 3 * scale)));
        var url = out.toDataURL("image/png");
        if (url.length > SIG_MAX_CHARS) {
            var small = document.createElement("canvas");
            small.width = 240; small.height = 60;
            small.getContext("2d").drawImage(out, 0, 0, 240, 60);
            url = small.toDataURL("image/png");
        }
        return url.length > SIG_MAX_CHARS ? "" : url;
    }
    function closePad(keep) {
        pad.className = "";
        if (!keep) { strokes = savedStrokes; return; }
        if (!fill) return;
        if (!strokes.length) { fill.signature = ""; setSigPreview(""); return; }
        fill.signature = exportSignature();
        if (!fill.signature) setMsg("The signature could not be saved. Clear it and sign again.");
        else setMsg("");
        setSigPreview(fill.signature);
    }

    /* ---------------- saved view / print ---------------- */
    function openSaved(receipt) {
        openOverlay();
        while (overlay.firstChild) overlay.removeChild(overlay.firstChild);
        overlay.appendChild(toolbar("DAF 1297 · " + (receipt.id || ""), [
            { text: "Print", primary: true, id: "d97Print", onclick: function () {
                document.body.classList.add("daf1297-printing");
                window.print();
                setTimeout(function () { document.body.classList.remove("daf1297-printing"); }, 1000);
            } },
            { text: "Close", id: "d97Close", onclick: closeOverlay }
        ]));
        var page = el("div", "d97-page");
        page.appendChild(buildForm(receipt, null));
        overlay.appendChild(page);
    }
    function viewReceipt(query) {
        openOverlay();
        while (overlay.firstChild) overlay.removeChild(overlay.firstChild);
        overlay.appendChild(toolbar("DAF 1297", [{ text: "Close", onclick: closeOverlay }]));
        setMsg("Loading...", true);
        var payload = { action: "checkoutDaf1297Get" };
        if (query.receiptId) payload.receiptId = query.receiptId;
        if (query.batchId) payload.batchId = query.batchId;
        origPost(payload).then(function (data) {
            if (!data || !data.success || !data.receipt) { setMsg((data && data.message) || "Could not load the DAF 1297."); return; }
            openSaved(data.receipt);
        }).catch(function (error) {
            if (error && error.authFailed) { closeOverlay(); return; }
            setMsg("Viewing a DAF 1297 needs an internet connection.");
        });
    }
    function viewButton(batchId, label) {
        var b = el("button", "secondary-button d97-view-btn", label || "View DAF 1297");
        b.type = "button";
        b.setAttribute("data-d97-batch", batchId);
        b.onclick = function () { viewReceipt({ batchId: this.getAttribute("data-d97-batch") }); };
        return b;
    }

    /* ---------------- receiver initials on return ---------------- */
    function initialsBox(checkoutId) {
        var wrapBox = el("span", "d97-ini-wrap");
        var lab = el("label", "d97-ini-label", "Received by initials");
        var id = "d97Ini-" + checkoutId;
        lab.setAttribute("for", id);
        var inp = el("input", "d97-ini-input");
        inp.type = "text";
        inp.id = id;
        inp.value = "";                       // always starts empty: the receiver types their own initials
        inp.setAttribute("placeholder", "Initials");
        inp.setAttribute("maxlength", "4");
        inp.setAttribute("autocomplete", "off");
        inp.setAttribute("autocapitalize", "characters");
        inp.setAttribute("aria-label", "Initials of the staff member receiving this item back");
        inp.setAttribute("data-d97-initials-for", checkoutId);
        wrapBox.appendChild(lab);
        wrapBox.appendChild(inp);
        return wrapBox;
    }
    // Reads the initials boxes for a checkoutReturn payload. Returns {map, any} or {error}.
    function collectReturnInitials(payload) {
        var ids = payload.checkoutIds || (payload.checkoutId ? [payload.checkoutId] : []);
        var boxes = document.querySelectorAll("input[data-d97-initials-for]");
        var map = {}, any = false, i, j;
        for (i = 0; i < ids.length; i++) {
            for (j = 0; j < boxes.length; j++) {
                if (boxes[j].getAttribute("data-d97-initials-for") !== String(ids[i])) continue;
                var raw = trim(boxes[j].value).replace(/[\s.]/g, "");
                if (!raw) return { error: "Type your initials in the 'Received by initials' box for each item you are receiving back. They print on the DAF 1297." };
                if (!/^[A-Za-z]{1,4}$/.test(raw)) return { error: "Initials must be 1 to 4 letters." };
                map[String(ids[i])] = raw.toUpperCase();
                any = true;
            }
        }
        return { map: map, any: any };
    }

    /* ---------------- wrappers around checkout.html ---------------- */
    window.submitCheckout = function () {
        if (typeof checkoutMode === "undefined" || checkoutMode !== "PATRON") return origSubmit.apply(this, arguments);
        if ((typeof checkoutBusy !== "undefined" && checkoutBusy) || (typeof checkoutAuthorized !== "undefined" && !checkoutAuthorized)) return;
        if (typeof writesNeedServer === "function" && writesNeedServer()) return origSubmit.apply(this, arguments);
        var items = collectItems();
        if (items && items.error) { setCheckoutMessage(items.error); return; }
        if (!items || !items.length) { setCheckoutMessage("Each item needs a choice and a quantity of at least 1."); return; }
        if (items.length > MAX_LINES) { setCheckoutMessage("A DAF 1297 holds " + MAX_LINES + " items. Remove some and check out the rest separately."); return; }
        setCheckoutMessage("");
        openFill(items);
    };

    window.postCheckout = function (payload) {
        if (payload && payload.action === "checkoutReturn") {
            var ini = collectReturnInitials(payload);
            if (ini.error) return Promise.resolve({ success: false, message: ini.error });
            if (ini.any) {
                payload.initialsById = ini.map;
            }
        }
        var attach = !!(pending && payload && payload.action === "checkoutCreate" && payload.kind === "PATRON");
        if (attach) payload.daf1297 = pending;
        var p = origPost(payload);
        if (payload && payload.action === "checkoutList") {
            p.then(function (data) {
                if (!data || !data.success) return;
                receiptIndex = {};
                var list = data.daf1297 || [];
                var i;
                for (i = 0; i < list.length; i++) if (list[i] && list[i].batchId) receiptIndex[list[i].batchId] = list[i];
            }, function () {});
        }
        if (attach) {
            var sent = pending;
            p.then(function (data) {
                pending = null;
                var btn = document.getElementById("d97Submit");
                if (!data || !data.success) {
                    if (btn) btn.disabled = false;
                    setMsg((data && data.message) || "Could not save the checkout.");
                    return;
                }
                var name = document.getElementById("checkoutPatronName");
                var phone = document.getElementById("checkoutPatronPhone");
                if (name) name.value = "";
                if (phone) phone.value = "";
                if (data.daf1297Id) {
                    viewReceipt({ receiptId: data.daf1297Id });
                } else {
                    closeOverlay();
                    setCheckoutMessage("Checked out, but the server did not save a DAF 1297. Its backend may need the new version deployed.");
                }
                sent = null;
            }, function (error) {
                pending = null;
                var btn = document.getElementById("d97Submit");
                if (btn) btn.disabled = false;
                if (error && error.authFailed) { closeOverlay(); return; }
                setMsg("Checkout needs an internet connection. Nothing was saved.");
            });
        }
        return p;
    };

    if (origRenderGroup) {
        window.renderGroup = function (group) {
            var card = origRenderGroup.apply(this, arguments);
            if (!card || !group || group.kind !== "PATRON") return card;
            var seen = {}, batches = [], i;
            var items = group.items || [];
            for (i = 0; i < items.length; i++) {
                var b = items[i].batchId;
                if (b && receiptIndex[b] && !seen[b]) { seen[b] = true; batches.push(receiptIndex[b]); }
            }
            var last = card.lastChild;
            for (i = 0; i < batches.length; i++) {
                var label = batches.length > 1 ? "View DAF 1297 (" + showDay(batches[i].dateOfIssue) + ")" : "View DAF 1297";
                card.insertBefore(viewButton(batches[i].batchId, label), last);
            }
            return card;
        };
    }
    if (origRenderItem) {
        window.renderGroupItem = function (row) {
            var line = origRenderItem.apply(this, arguments);
            if (!line || !row || row.kind !== "PATRON" || !row.batchId || !receiptIndex[row.batchId]) return line;
            var controls = line.getElementsByClassName("checkout-return")[0];
            if (!controls) return line;   // nothing left to return on this line
            var btn = controls.getElementsByClassName("return-button")[0];
            controls.className += " d97-has-ini";
            var box = initialsBox(String(row.id));
            if (btn) controls.insertBefore(box, btn); else controls.appendChild(box);
            return line;
        };
    }
    if (origRenderReturned) {
        window.renderReturnedCheckout = function (row) {
            var card = origRenderReturned.apply(this, arguments);
            if (card && row && row.kind === "PATRON" && row.batchId && receiptIndex[row.batchId]) card.appendChild(viewButton(row.batchId));
            return card;
        };
    }

    // Tell staff what the Patron button now does.
    var wrap = document.getElementById("checkoutPatronWrap");
    if (wrap) {
        var note = el("p", "checkout-meta", "Check out opens the DAF 1297 (Temporary Issue Receipt). The patron types their name, grade, organization and duty phone and signs it; you add stock numbers and dates. Name and phone above are optional here.");
        note.id = "d97PatronNote";
        wrap.appendChild(note);
    }

    // For tests and other scripts.
    window.EFCDaf1297 = { open: openFill, view: viewReceipt, showSaved: openSaved, maxLines: MAX_LINES };
})();
