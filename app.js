const APP_VERSION = "v3.3.0";

const DEFAULT_SCHEMA = [
    {
        name: "تفتيش مصائد الدهون (Grease Traps)",
        fields: [
            { id: "trap_status", label: "حالة المصيدة الفنية", type: "select", options: ["سليمة وتعمل بكفاءة", "تحتاج تنظيف عاجل", "تآكل / كسر بالهيكل", "لا توجد مصيدة"] },
            { id: "grease_level", label: "نسبة تراكم الدهون (%)", type: "number" },
            { id: "cleaning_log", label: "يتوفر سجل صيانة ونظافة دوري", type: "checkbox" }
        ]
    },
    {
        name: "فحص شبكات الصرف الصحي والمناهل",
        fields: [
            { id: "mh_number", label: "رقم المنهول / الخط", type: "text" },
            { id: "flow_status", label: "حالة الجريان", type: "select", options: ["جريان طبيعي", "بطء / ترسيبات", "انسداد / طفح"] },
            { id: "cover_ok", label: "غطاء المنهول سليم ومحكم", type: "checkbox" }
        ]
    },
    {
        name: "تقييم محطات الضخ والمعالجة",
        fields: [
            { id: "pumps_active", label: "عدد المضخات العاملة", type: "number" },
            { id: "odor_control", label: "حالة التشغيل والنظافة العامة", type: "select", options: ["ممتازة", "مقبولة", "تحتاج تدخل صيانة"] },
            { id: "safety_ok", label: "تتوفر وسائل السلامة واللوحات", type: "checkbox" }
        ]
    },
    {
        name: "معاينة موقع عام",
        fields: [
            { id: "work_type", label: "نوع المعاينة", type: "text" },
            { id: "action_needed", label: "الإجراء المطلوب", type: "select", options: ["لا يوجد إجراء", "متابعة دورية", "إشعار مقاول / منشأة"] }
        ]
    }
];

let schema = [];
let records = [];
let branding = { headerImg: "", footerImg: "", refDoc: null };
let db = null;

let currentPhotos = [];
let currentAttachment = null;
let activeModalRecordId = null;
let editingRecordId = null;

let map = null, pickMarker = null, recordsLayer = null, isSatellite = false;
let streetTile, satTile;

function applyVersionLabels() {
    const topBadge = document.getElementById("appVersionBadge");
    const tplVer = document.getElementById("templateTabVersion");
    const printVer = document.getElementById("printVersionText");
    if (topBadge) topBadge.textContent = APP_VERSION;
    if (tplVer) tplVer.textContent = `الإصدار: ${APP_VERSION}`;
    if (printVer) printVer.textContent = `نموذج قياسي موحد — ${APP_VERSION}`;
}

function initDB() {
    return new Promise((resolve) => {
        if (!window.indexedDB) return resolve(null);
        const req = indexedDB.open("FieldGISProDB_V3", 1);
        req.onupgradeneeded = (e) => {
            const database = e.target.result;
            if (!database.objectStoreNames.contains("records")) database.createObjectStore("records", { keyPath: "id" });
            if (!database.objectStoreNames.contains("meta")) database.createObjectStore("meta", { keyPath: "key" });
        };
        req.onsuccess = (e) => { db = e.target.result; resolve(db); };
        req.onerror = () => resolve(null);
    });
}

async function loadAllData() {
    try {
        const savedSchema = JSON.parse(localStorage.getItem("fgis_schema_v3") || "null");
        schema = Array.isArray(savedSchema) && savedSchema.length ? savedSchema : JSON.parse(JSON.stringify(DEFAULT_SCHEMA));
    } catch (_) {
        schema = JSON.parse(JSON.stringify(DEFAULT_SCHEMA));
    }

    await initDB();
    if (db) {
        records = await new Promise((resolve) => {
            const tx = db.transaction("records", "readonly");
            const req = tx.objectStore("records").getAll();
            req.onsuccess = () => resolve((req.result || []).sort((a, b) => b.timestamp - a.timestamp));
            req.onerror = () => resolve([]);
        });

        const savedBranding = await new Promise((resolve) => {
            const tx = db.transaction("meta", "readonly");
            const req = tx.objectStore("meta").get("branding");
            req.onsuccess = () => resolve(req.result ? req.result.value : null);
            req.onerror = () => resolve(null);
        });
        if (savedBranding) branding = { ...branding, ...savedBranding };
    } else {
        try { records = JSON.parse(localStorage.getItem("fgis_records_v3") || "[]"); } catch (_) { records = []; }
    }
}

async function persistRecord(rec) {
    if (db) {
        await new Promise((resolve) => {
            const tx = db.transaction("records", "readwrite");
            tx.objectStore("records").put(rec);
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
        });
    }
    try {
        const lite = records.map(r => ({ ...r, photos: [], attachment: null }));
        localStorage.setItem("fgis_records_v3", JSON.stringify(lite));
    } catch (_) {}
}

async function removeRecordFromDB(id) {
    if (db) {
        await new Promise((resolve) => {
            const tx = db.transaction("records", "readwrite");
            tx.objectStore("records").delete(id);
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
        });
    }
    records = records.filter(r => r.id !== id);
    try {
        const lite = records.map(r => ({ ...r, photos: [], attachment: null }));
        localStorage.setItem("fgis_records_v3", JSON.stringify(lite));
    } catch (_) {}
}

async function saveBranding() {
    if (db) {
        await new Promise((resolve) => {
            const tx = db.transaction("meta", "readwrite");
            tx.objectStore("meta").put({ key: "branding", value: branding });
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
        });
    }
    renderBrandingUI();
}

function saveSchema() {
    try { localStorage.setItem("fgis_schema_v3", JSON.stringify(schema)); } catch (_) {}
}

// ربط التفعيل التلقائي لعلامة الصح عند الكتابة أو التغيير
function bindAutoCheck(inputEl, checkEl) {
    if (!inputEl || !checkEl) return;
    const sync = () => {
        if (inputEl.type === "checkbox") {
            checkEl.checked = inputEl.checked;
        } else {
            checkEl.checked = String(inputEl.value || "").trim().length > 0;
        }
    };
    inputEl.addEventListener("input", sync);
    inputEl.addEventListener("change", sync);
}

function startApp() {
    applyVersionLabels();
    bindUIEvents();
    renderTemplateSelectors();
    renderDynamicFormFields();
    renderBuilderFields();
    renderBrandingUI();
    renderRecordsList();
    updateHeaderStats();

    loadAllData().then(() => {
        renderTemplateSelectors();
        renderDynamicFormFields();
        renderBuilderFields();
        renderBrandingUI();
        renderRecordsList();
        updateHeaderStats();
    });
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startApp);
} else {
    startApp();
}

function bindUIEvents() {
    document.querySelectorAll(".nav-btn").forEach(btn => {
        btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });
    document.getElementById("btnLocate").addEventListener("click", getCurrentLocation);
    document.getElementById("btnOpenMap").addEventListener("click", () => switchTab("map"));
    document.getElementById("btnToggleLayer").addEventListener("click", toggleMapLayer);
    document.getElementById("templateSelect").addEventListener("change", renderDynamicFormFields);
    document.getElementById("photoInput").addEventListener("change", handlePhotosForensicStamp);
    document.getElementById("attachmentInput").addEventListener("change", handleAttachmentUpload);
    document.getElementById("inspectionForm").addEventListener("submit", handleSaveRecord);

    // التفعيل التلقائي للصح في الحقول الأساسية
    bindAutoCheck(document.getElementById("templateSelect"), document.getElementById("chk_template"));
    bindAutoCheck(document.getElementById("siteName"), document.getElementById("chk_siteName"));
    bindAutoCheck(document.getElementById("statusSelect"), document.getElementById("chk_status"));
    bindAutoCheck(document.getElementById("inspectorName"), document.getElementById("chk_inspector"));
    bindAutoCheck(document.getElementById("contractorName"), document.getElementById("chk_contractor"));
    bindAutoCheck(document.getElementById("notes"), document.getElementById("chk_notes"));

    document.getElementById("searchRecordsInput").addEventListener("input", renderRecordsList);
    document.getElementById("filterStatusSelect").addEventListener("change", renderRecordsList);
    document.getElementById("btnExportCSV").addEventListener("click", exportCSV);
    document.getElementById("btnBackupJSON").addEventListener("click", backupJSON);

    document.getElementById("headerImgInput").addEventListener("change", (e) => readImageToBranding(e, "headerImg"));
    document.getElementById("footerImgInput").addEventListener("change", (e) => readImageToBranding(e, "footerImg"));
    document.getElementById("companyRefDocInput").addEventListener("change", handleCompanyRefDoc);
    document.getElementById("btnDownloadRefDoc").addEventListener("click", downloadCompanyRefDoc);
    document.getElementById("btnClearBranding").addEventListener("click", clearBranding);

    document.getElementById("btnAddTemplate").addEventListener("click", addNewTemplate);
    document.getElementById("builderTemplateSelect").addEventListener("change", renderBuilderFields);
    document.getElementById("newFieldType").addEventListener("change", (e) => {
        document.getElementById("newFieldOptions").classList.toggle("hidden", e.target.value !== "select");
    });
    document.getElementById("btnAddField").addEventListener("click", addCustomField);
    document.getElementById("restoreJsonInput").addEventListener("change", restoreJSON);

    document.getElementById("btnDownloadCleanPDF").addEventListener("click", downloadCleanPDF);
    document.getElementById("btnExportWord").addEventListener("click", exportRecordTrueDocx);
    document.getElementById("btnCloseReportModal").addEventListener("click", closeReportModal);
    document.getElementById("btnEditFromModal").addEventListener("click", () => {
        if (activeModalRecordId) {
            const id = activeModalRecordId;
            closeReportModal();
            openEditModal(id);
        }
    });
    document.getElementById("editRecordForm").addEventListener("submit", handleSaveEdit);
    document.getElementById("btnCancelEdit").addEventListener("click", closeEditModal);
}

function switchTab(tabId) {
    document.querySelectorAll(".tab-content").forEach(el => el.classList.remove("active"));
    const target = document.getElementById("tab-" + tabId);
    if (target) target.classList.add("active");

    document.querySelectorAll(".nav-btn").forEach(btn => {
        const active = btn.dataset.tab === tabId;
        btn.classList.toggle("text-emerald-600", active);
        btn.classList.toggle("font-bold", active);
        btn.classList.toggle("text-slate-400", !active);
    });

    if (tabId === "map") setTimeout(initOrRefreshMap, 150);
}

function updateHeaderStats() {
    document.getElementById("recordCountBadge").textContent = `${records.length} سجل`;
    document.getElementById("previewReportId").textContent = generateNextReportId();
}

function generateNextReportId() {
    return `QRENV2026-${String(records.length + 1).padStart(3, "0")}`;
}

function readImageToBranding(e, key) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
        branding[key] = ev.target.result;
        await saveBranding();
        alert(key === "headerImg" ? "تم حفظ صورة الترويسة" : "تم حفظ صورة التذييل");
    };
    reader.readAsDataURL(file);
}

async function handleCompanyRefDoc(e) {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) return alert("الحد الأقصى للملف 10 ميجابايت");
    const reader = new FileReader();
    reader.onload = async (ev) => {
        branding.refDoc = { name: file.name, type: file.type, data: ev.target.result };

        if (typeof JSZip !== "undefined" && file.name.toLowerCase().endsWith(".docx")) {
            try {
                const base64 = ev.target.result.split(",")[1];
                const zip = await JSZip.loadAsync(base64, { base64: true });
                const mediaFiles = Object.keys(zip.files).filter(p => p.startsWith("word/media/") && /\.(png|jpg|jpeg)$/i.test(p)).sort();
                if (mediaFiles.length >= 1 && !branding.headerImg) {
                    const b64H = await zip.files[mediaFiles[0]].async("base64");
                    const extH = mediaFiles[0].split(".").pop().toLowerCase();
                    branding.headerImg = `data:image/${extH === "jpg" ? "jpeg" : extH};base64,${b64H}`;
                }
                if (mediaFiles.length >= 2 && !branding.footerImg) {
                    const lastM = mediaFiles[mediaFiles.length - 1];
                    const b64F = await zip.files[lastM].async("base64");
                    const extF = lastM.split(".").pop().toLowerCase();
                    branding.footerImg = `data:image/${extF === "jpg" ? "jpeg" : extF};base64,${b64F}`;
                }
            } catch (_) {}
        }

        await saveBranding();
        alert("تم حفظ قالب ملف Word الأصلي وتفعيله للتصدير والـ PDF بنجاح");
    };
    reader.readAsDataURL(file);
}

function downloadCompanyRefDoc() {
    if (!branding.refDoc) return;
    const a = document.createElement("a");
    a.href = branding.refDoc.data;
    a.download = branding.refDoc.name;
    a.click();
}

async function clearBranding() {
    if (!confirm("مسح قالب الشركة والترويسة والتذييل؟")) return;
    branding = { headerImg: "", footerImg: "", refDoc: null };
    await saveBranding();
}

function renderBrandingUI() {
    const hImg = document.getElementById("headerPreview");
    const fImg = document.getElementById("footerPreview");
    const docName = document.getElementById("companyRefDocName");
    const dlBtn = document.getElementById("btnDownloadRefDoc");

    if (branding.headerImg) { hImg.src = branding.headerImg; hImg.classList.remove("hidden"); } else { hImg.classList.add("hidden"); }
    if (branding.footerImg) { fImg.src = branding.footerImg; fImg.classList.remove("hidden"); } else { fImg.classList.add("hidden"); }
    if (branding.refDoc) { docName.textContent = `القالب النشط: ${branding.refDoc.name}`; dlBtn.classList.remove("hidden"); }
    else { docName.textContent = "لا يوجد قالب .docx مرفق"; dlBtn.classList.add("hidden"); }
}

function renderTemplateSelectors() {
    const mainSelect = document.getElementById("templateSelect");
    const builderSelect = document.getElementById("builderTemplateSelect");
    const list = document.getElementById("templatesList");

    const prevMain = mainSelect.value;
    const prevBuilder = builderSelect.value;

    mainSelect.innerHTML = "";
    builderSelect.innerHTML = "";
    list.innerHTML = "";

    schema.forEach((item, idx) => {
        const opt1 = document.createElement("option");
        opt1.value = item.name;
        opt1.textContent = item.name;
        mainSelect.appendChild(opt1);

        const opt2 = document.createElement("option");
        opt2.value = idx;
        opt2.textContent = item.name;
        builderSelect.appendChild(opt2);

        const li = document.createElement("li");
        li.className = "py-2.5 flex justify-between items-center";
        li.innerHTML = `<span class="font-medium">${item.name} <span class="text-[11px] text-slate-400">(${item.fields.length} حقول)</span></span>`;
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "text-rose-600 text-xs font-bold";
        delBtn.textContent = "حذف";
        delBtn.onclick = () => {
            if (schema.length <= 1) return alert("يجب إبقاء نموذج واحد على الأقل");
            schema.splice(idx, 1);
            saveSchema();
            renderTemplateSelectors();
            renderDynamicFormFields();
            renderBuilderFields();
        };
        li.appendChild(delBtn);
        list.appendChild(li);
    });

    if ([...mainSelect.options].some(o => o.value === prevMain)) mainSelect.value = prevMain;
    if ([...builderSelect.options].some(o => o.value === prevBuilder)) builderSelect.value = prevBuilder;
}

function renderDynamicFormFields() {
    const selectedName = document.getElementById("templateSelect").value;
    const tplObj = schema.find(s => s.name === selectedName) || schema[0];
    const container = document.getElementById("dynamicFieldsContainer");
    container.innerHTML = "";
    if (!tplObj || !tplObj.fields.length) return;

    const header = document.createElement("div");
    header.className = "text-[11px] font-bold text-emerald-700 bg-emerald-50 px-3 py-1.5 rounded-lg";
    header.textContent = `حقول الفورمة (${tplObj.fields.length}) — ضع/ألغِ علامة (✓) للتحكم بالظهور في التقرير:`;
    container.appendChild(header);

    tplObj.fields.forEach((field, fIdx) => {
        const wrap = document.createElement("div");
        wrap.className = "bg-slate-50/70 p-2.5 rounded-xl border border-slate-200/80";
        const chkId = `dyn_chk_${fIdx}`;
        const inpId = `dyn_inp_${fIdx}`;

        if (field.type === "checkbox") {
            wrap.innerHTML = `
                <div class="flex items-center justify-between">
                    <label class="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                        <input type="checkbox" id="${chkId}" class="w-4 h-4 accent-emerald-600 rounded" title="إظهار في التقرير">
                        <span>${field.label}</span>
                    </label>
                    <label class="flex items-center gap-1.5 text-xs font-semibold text-slate-600 bg-white px-2.5 py-1 rounded-lg border">
                        <input type="checkbox" id="${inpId}" data-dyn-label="${field.label}" data-dyn-type="checkbox" data-dyn-chk="${chkId}" class="w-4 h-4 accent-sky-600">
                        <span>نعم / متحقق</span>
                    </label>
                </div>
            `;
        } else if (field.type === "select") {
            const opts = (field.options || []).map(o => `<option value="${o}">${o}</option>`).join("");
            wrap.innerHTML = `
                <label class="flex items-center gap-2 text-xs font-bold text-slate-700 mb-1 cursor-pointer">
                    <input type="checkbox" id="${chkId}" checked class="w-4 h-4 accent-emerald-600 rounded">
                    <span>${field.label}</span>
                </label>
                <select id="${inpId}" data-dyn-label="${field.label}" data-dyn-type="select" data-dyn-chk="${chkId}" class="w-full bg-white border border-slate-300 rounded-lg p-2.5 text-xs font-semibold">${opts}</select>
            `;
        } else {
            wrap.innerHTML = `
                <label class="flex items-center gap-2 text-xs font-bold text-slate-700 mb-1 cursor-pointer">
                    <input type="checkbox" id="${chkId}" class="w-4 h-4 accent-emerald-600 rounded">
                    <span>${field.label}</span>
                </label>
                <input type="${field.type === "number" ? "number" : "text"}" step="any" id="${inpId}" data-dyn-label="${field.label}" data-dyn-type="${field.type}" data-dyn-chk="${chkId}" class="w-full bg-white border border-slate-300 rounded-lg p-2.5 text-xs">
            `;
        }
        container.appendChild(wrap);
        bindAutoCheck(document.getElementById(inpId), document.getElementById(chkId));
    });
}

function addNewTemplate() {
    const input = document.getElementById("newTemplateInput");
    const name = input.value.trim();
    if (!name) return;
    schema.push({ name, fields: [] });
    saveSchema();
    input.value = "";
    renderTemplateSelectors();
    renderDynamicFormFields();
    renderBuilderFields();
}

function renderBuilderFields() {
    const idx = parseInt(document.getElementById("builderTemplateSelect").value || "0", 10);
    const tpl = schema[idx];
    const list = document.getElementById("builderFieldsList");
    list.innerHTML = "";
    if (!tpl) return;
    if (!tpl.fields.length) {
        list.innerHTML = `<li class="py-2 text-slate-400">لا توجد حقول مخصصة لهذا النموذج</li>`;
        return;
    }
    tpl.fields.forEach((f, fIdx) => {
        const li = document.createElement("li");
        li.className = "py-2 flex justify-between items-center";
        li.innerHTML = `<span><strong>${f.label}</strong> <span class="text-slate-400">[${f.type}]</span></span>`;
        const del = document.createElement("button");
        del.type = "button";
        del.className = "text-rose-600 font-bold";
        del.textContent = "إزالة";
        del.onclick = () => {
            tpl.fields.splice(fIdx, 1);
            saveSchema();
            renderTemplateSelectors();
            renderDynamicFormFields();
            renderBuilderFields();
        };
        li.appendChild(del);
        list.appendChild(li);
    });
}

function addCustomField() {
    const idx = parseInt(document.getElementById("builderTemplateSelect").value || "0", 10);
    const tpl = schema[idx];
    if (!tpl) return;
    const label = document.getElementById("newFieldLabel").value.trim();
    const type = document.getElementById("newFieldType").value;
    const rawOpts = document.getElementById("newFieldOptions").value;
    if (!label) return alert("اكتب عنوان الحقل");

    const fieldObj = { id: "f_" + Date.now(), label, type };
    if (type === "select") {
        fieldObj.options = rawOpts.split(",").map(s => s.trim()).filter(Boolean);
        if (!fieldObj.options.length) fieldObj.options = ["نعم", "لا"];
    }
    tpl.fields.push(fieldObj);
    saveSchema();
    document.getElementById("newFieldLabel").value = "";
    document.getElementById("newFieldOptions").value = "";
    renderTemplateSelectors();
    renderDynamicFormFields();
    renderBuilderFields();
}

function getCurrentLocation() {
    const accEl = document.getElementById("gpsAcc");
    accEl.textContent = "جاري الرصد...";
    if (!navigator.geolocation) { accEl.textContent = "غير مدعوم"; return; }
    navigator.geolocation.getCurrentPosition(
        (pos) => {
            document.getElementById("gpsLat").textContent = pos.coords.latitude.toFixed(6);
            document.getElementById("gpsLng").textContent = pos.coords.longitude.toFixed(6);
            accEl.textContent = `±${Math.round(pos.coords.accuracy)}m GPS`;
            document.getElementById("chk_gps").checked = true;
        },
        () => {
            accEl.textContent = "تعذر الرصد";
            alert("تأكد من تفعيل صلاحية الموقع لمتصفح Safari من إعدادات الآيفون.");
        },
        { enableHighAccuracy: true, timeout: 12000 }
    );
}

function initOrRefreshMap() {
    if (!map && typeof L !== "undefined") {
        map = L.map("map").setView([31.3318, 37.3428], 13);
        streetTile = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "© OSM" });
        satTile = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { attribution: "© Esri" });
        streetTile.addTo(map);
        recordsLayer = L.layerGroup().addTo(map);

        map.on("click", (e) => {
            const lat = e.latlng.lat.toFixed(6);
            const lng = e.latlng.lng.toFixed(6);
            if (pickMarker) map.removeLayer(pickMarker);
            pickMarker = L.marker([lat, lng]).addTo(map);
            document.getElementById("gpsLat").textContent = lat;
            document.getElementById("gpsLng").textContent = lng;
            document.getElementById("gpsAcc").textContent = "خريطة";
            document.getElementById("chk_gps").checked = true;
            switchTab("new");
        });
    }
    if (map) { map.invalidateSize(); plotRecordsOnMap(); }
}

function toggleMapLayer() {
    if (!map) return;
    if (isSatellite) { map.removeLayer(satTile); streetTile.addTo(map); }
    else { map.removeLayer(streetTile); satTile.addTo(map); }
    isSatellite = !isSatellite;
}

function plotRecordsOnMap() {
    if (!recordsLayer) return;
    recordsLayer.clearLayers();
    records.forEach(r => {
        const lat = parseFloat(r.lat);
        const lng = parseFloat(r.lng);
        if (!isNaN(lat) && !isNaN(lng)) {
            const color = r.status.includes("مطابق") ? "#10b981" : r.status.includes("مخالفة") ? "#f59e0b" : "#ef4444";
            const circle = L.circleMarker([lat, lng], { radius: 9, fillColor: color, color: "#fff", weight: 2, fillOpacity: 0.9 }).addTo(recordsLayer);
            circle.bindPopup(`<strong>${r.site}</strong><br>${r.id}<br>${r.status}`);
        }
    });
}

function computeVerificationCode(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
        const ch = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).toUpperCase().padStart(10, "0");
}

// رسم نص مقصوص تلقائياً ليتناسب مع عرض الصورة دون أي تداخل أو خروج عن الحواف
function drawFittedText(ctx, text, x, y, maxWidth, align) {
    ctx.textAlign = align;
    let out = String(text || "");
    if (ctx.measureText(out).width > maxWidth) {
        while (out.length > 4 && ctx.measureText(out + "...").width > maxWidth) {
            out = out.slice(0, -1);
        }
        out += "...";
    }
    ctx.fillText(out, x, y);
}

// بصمة توثيق احترافية نظيفة ومتناسبة مع أي مقاس صورة (طولية أو عرضية)
function handlePhotosForensicStamp(e) {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    files.forEach((file, idx) => {
        const reader = new FileReader();
        reader.onload = (ev) => {
            const img = new Image();
            img.onload = () => {
                const maxDim = 1200;
                const scale = Math.max(img.width, img.height) > maxDim ? maxDim / Math.max(img.width, img.height) : 1;
                const w = Math.round(img.width * scale);
                const h = Math.round(img.height * scale);

                // حساب حجم الخط بناءً على عرض الصورة الفعلي لمنع التداخل في الصور الطولية
                const baseFont = Math.max(12, Math.min(22, Math.round(w * 0.023)));
                const lineStep = Math.round(baseFont * 1.48);
                const footerH = lineStep * 4 + Math.round(baseFont * 1.1);

                const canvas = document.createElement("canvas");
                canvas.width = w;
                canvas.height = h + footerH;
                const ctx = canvas.getContext("2d");

                // رسم الصورة الأصلية كاملة بدون تغطية أجزائها السفلية
                ctx.drawImage(img, 0, 0, w, h);

                // خلفية لوحة التوثيق أسفل الصورة
                ctx.fillStyle = "#0f172a";
                ctx.fillRect(0, h, w, footerH);

                // شريط علوي أخضر فاصل
                ctx.fillStyle = "#10b981";
                ctx.fillRect(0, h, w, 4);

                const repId = generateNextReportId();
                const lat = document.getElementById("gpsLat").textContent;
                const lng = document.getElementById("gpsLng").textContent;
                const acc = document.getElementById("gpsAcc").textContent;
                const site = document.getElementById("siteName").value.trim() || "موقع ميداني";
                const status = document.getElementById("statusSelect").value;
                const inspector = document.getElementById("inspectorName").value.trim() || "م. عبدالسلام الشراري";
                const now = new Date();
                const gregStr = now.toLocaleString("en-GB");
                const hijriStr = now.toLocaleDateString("ar-SA-u-ca-islamic");
                const vHash = computeVerificationCode(`${repId}|${site}|${lat}|${lng}|${now.getTime()}|${idx}`);

                const pad = Math.max(14, Math.round(w * 0.025));
                const usableW = w - pad * 2;
                let curY = h + Math.round(baseFont * 1.35);

                // السطر 1: رقم التقرير + شارة التحقق الرقمية
                ctx.fillStyle = "#34d399";
                ctx.font = `bold ${baseFont}px monospace`;
                drawFittedText(ctx, `${repId}  •  ID:${vHash}`, w - pad, curY, usableW, "right");

                // السطر 2: الموقع وحالة المطابقة
                curY += lineStep;
                ctx.fillStyle = "#ffffff";
                ctx.font = `bold ${baseFont}px sans-serif`;
                drawFittedText(ctx, `الموقع: ${site} (${status})`, w - pad, curY, usableW, "right");

                // السطر 3: الإحداثيات الجغرافية
                curY += lineStep;
                ctx.fillStyle = "#38bdf8";
                ctx.font = `bold ${Math.round(baseFont * 0.92)}px monospace`;
                const gpsTxt = (lat && !lat.includes("-")) ? `GPS: ${lat}, ${lng} (${acc})` : "GPS: غير محدد";
                drawFittedText(ctx, gpsTxt, w - pad, curY, usableW, "right");

                // السطر 4: التاريخ والوقت + المفتش
                curY += lineStep;
                ctx.fillStyle = "#cbd5e1";
                ctx.font = `${Math.round(baseFont * 0.88)}px sans-serif`;
                drawFittedText(ctx, `${hijriStr} | ${gregStr} • ${inspector}`, w - pad, curY, usableW, "right");

                currentPhotos.push(canvas.toDataURL("image/jpeg", 0.86));
                renderNewPhotosPreview();
            };
            img.src = ev.target.result;
        };
        reader.readAsDataURL(file);
    });
}

function renderNewPhotosPreview() {
    const grid = document.getElementById("photosPreviewGrid");
    grid.innerHTML = "";
    currentPhotos.forEach((src, i) => {
        const card = document.createElement("div");
        card.className = "relative rounded-xl overflow-hidden border border-slate-300 bg-slate-900";
        card.innerHTML = `<img src="${src}" class="w-full max-h-64 object-contain mx-auto"><button type="button" class="absolute top-2 left-2 bg-rose-600 text-white text-[11px] font-bold px-2.5 py-1 rounded-lg shadow">حذف</button>`;
        card.querySelector("button").onclick = () => { currentPhotos.splice(i, 1); renderNewPhotosPreview(); };
        grid.appendChild(card);
    });
}

function handleAttachmentUpload(e) {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) return alert("الحد الأقصى للمرفق 6 ميجابايت");
    const reader = new FileReader();
    reader.onload = (ev) => {
        currentAttachment = { name: file.name, type: file.type, data: ev.target.result };
        const label = document.getElementById("attachmentName");
        label.textContent = `تم إرفاق: ${file.name}`;
        label.classList.remove("hidden");
    };
    reader.readAsDataURL(file);
}

async function handleSaveRecord(e) {
    e.preventDefault();
    const customAnswers = {};
    const customIncluded = {};

    document.querySelectorAll("[data-dyn-label]").forEach(el => {
        const lbl = el.dataset.dynLabel;
        const chkEl = document.getElementById(el.dataset.dynChk);
        const isChecked = chkEl ? chkEl.checked : true;
        customIncluded[lbl] = isChecked;
        customAnswers[lbl] = el.dataset.dynType === "checkbox" ? (el.checked ? "نعم" : "لا") : el.value;
    });

    const includedFields = {
        gps: document.getElementById("chk_gps").checked,
        template: document.getElementById("chk_template").checked,
        siteName: document.getElementById("chk_siteName").checked,
        status: document.getElementById("chk_status").checked,
        inspector: document.getElementById("chk_inspector").checked,
        contractor: document.getElementById("chk_contractor").checked,
        notes: document.getElementById("chk_notes").checked,
        custom: customIncluded
    };

    const rec = {
        id: generateNextReportId(),
        appVersion: APP_VERSION,
        timestamp: Date.now(),
        date: new Date().toLocaleString("ar-SA"),
        template: document.getElementById("templateSelect").value,
        site: document.getElementById("siteName").value.trim(),
        status: document.getElementById("statusSelect").value,
        inspector: document.getElementById("inspectorName").value.trim(),
        contractor: document.getElementById("contractorName").value.trim(),
        notes: document.getElementById("notes").value.trim(),
        lat: document.getElementById("gpsLat").textContent,
        lng: document.getElementById("gpsLng").textContent,
        acc: document.getElementById("gpsAcc").textContent,
        includedFields,
        customFields: customAnswers,
        photos: [...currentPhotos],
        attachment: currentAttachment
    };

    records.unshift(rec);
    await persistRecord(rec);

    document.getElementById("inspectionForm").reset();
    document.getElementById("inspectorName").value = "م. عبدالسلام محمد الشراري";
    document.getElementById("chk_template").checked = true;
    document.getElementById("chk_status").checked = true;
    document.getElementById("chk_inspector").checked = true;
    document.getElementById("chk_siteName").checked = false;
    document.getElementById("chk_contractor").checked = false;
    document.getElementById("chk_notes").checked = false;
    document.getElementById("chk_gps").checked = !document.getElementById("gpsLat").textContent.includes("-");

    currentPhotos = [];
    currentAttachment = null;
    document.getElementById("photosPreviewGrid").innerHTML = "";
    document.getElementById("attachmentName").classList.add("hidden");
    renderDynamicFormFields();

    renderRecordsList();
    updateHeaderStats();
    alert(`تم حفظ السجل بنجاح برقم: ${rec.id}`);
    switchTab("records");
}

function renderRecordsList() {
    const query = (document.getElementById("searchRecordsInput").value || "").trim().toLowerCase();
    const statusFilter = document.getElementById("filterStatusSelect").value;
    const container = document.getElementById("recordsList");

    const filtered = records.filter(r => {
        const matchQuery = !query || r.site.toLowerCase().includes(query) || r.id.toLowerCase().includes(query) || r.template.toLowerCase().includes(query);
        const matchStatus = statusFilter === "ALL" || r.status === statusFilter;
        return matchQuery && matchStatus;
    });

    if (!filtered.length) {
        container.innerHTML = `<div class="bg-white p-6 rounded-2xl text-center text-xs text-slate-400">لا توجد سجلات مطابقة</div>`;
        return;
    }

    container.innerHTML = filtered.map(r => {
        const badgeColor = r.status.includes("مطابق") ? "bg-emerald-100 text-emerald-800" : r.status.includes("مخالفة") ? "bg-amber-100 text-amber-800" : "bg-rose-100 text-rose-800";
        const photoCount = (r.photos && r.photos.length) || 0;
        return `
            <div class="bg-white p-4 rounded-2xl shadow-sm border border-slate-200 space-y-2">
                <div class="flex justify-between items-center">
                    <span class="font-mono text-xs font-bold text-slate-700">${r.id}</span>
                    <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold ${badgeColor}">${r.status}</span>
                </div>
                <div class="font-bold text-sm text-slate-900">${r.site}</div>
                <div class="text-xs text-slate-500">${r.template} • ${r.date} • ${photoCount} صورة</div>
                <div class="flex justify-between items-center pt-2 border-t border-slate-100">
                    <span class="font-mono text-[11px] text-slate-400">${r.lat}, ${r.lng}</span>
                    <div class="flex gap-1.5">
                        <button type="button" onclick="openReportModal('${r.id}')" class="bg-sky-50 text-sky-700 px-2.5 py-1 rounded-lg text-xs font-bold">عرض / PDF</button>
                        <button type="button" onclick="openEditModal('${r.id}')" class="bg-amber-50 text-amber-700 px-2.5 py-1 rounded-lg text-xs font-bold">تعديل</button>
                        <button type="button" onclick="deleteRecord('${r.id}')" class="bg-rose-50 text-rose-600 px-2.5 py-1 rounded-lg text-xs font-bold">حذف</button>
                    </div>
                </div>
            </div>
        `;
    }).join("");
}

// بناء صفوف الجدول بناءً على الخانات المحددة بعلامة صح فقط
function getFilteredReportRows(r) {
    const inc = r.includedFields || { gps: true, template: true, siteName: true, status: true, inspector: true, contractor: true, notes: true, custom: {} };
    const rows = [
        ["رقم التقرير", r.id],
        ["تاريخ ووقت الرصد", r.date]
    ];
    if (inc.template !== false) rows.push(["النموذج / الفورمة", r.template]);
    if (inc.siteName !== false) rows.push(["اسم الموقع / المنشأة", r.site]);
    if (inc.status !== false) rows.push(["حالة المطابقة / التقييم", r.status]);
    if (inc.gps !== false) rows.push(["الإحداثيات الجغرافية", `Lat: ${r.lat} | Lng: ${r.lng} (${r.acc || "GPS"})`]);
    if (inc.inspector !== false) rows.push(["المهندس / المفتش", r.inspector || "-"]);
    if (inc.contractor !== false && r.contractor) rows.push(["المستلم / ممثل الجهة", r.contractor]);

    Object.entries(r.customFields || {}).forEach(([k, v]) => {
        const showCustom = !inc.custom || inc.custom[k] !== false;
        if (showCustom) rows.push([k, v || "-"]);
    });

    if (inc.notes !== false && r.notes) rows.push(["الملاحظات الفنية", r.notes]);
    return rows;
}

window.openReportModal = function(id) {
    const r = records.find(item => item.id === id);
    if (!r) return;
    activeModalRecordId = id;

    document.getElementById("modalReportId").textContent = r.id;
    document.getElementById("printVersionText").textContent = `نموذج قياسي موحد — ${r.appVersion || APP_VERSION}`;

    document.getElementById("printHeaderBox").innerHTML = branding.headerImg ? `<img src="${branding.headerImg}" class="w-full max-h-24 object-contain mx-auto border-b pb-2">` : "";
    document.getElementById("printFooterBox").innerHTML = branding.footerImg ? `<img src="${branding.footerImg}" class="w-full max-h-20 object-contain mx-auto border-t pt-2">` : "";

    const rows = getFilteredReportRows(r);
    document.getElementById("modalStandardTable").innerHTML = `<tbody>${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join("")}</tbody>`;

    const allPhotos = Array.isArray(r.photos) ? r.photos : [];
    const photosSection = document.getElementById("modalPhotosSection");
    if (allPhotos.length) {
        photosSection.innerHTML = `
            <h3 class="font-bold text-xs text-slate-800 border-b pb-1">الصور الميدانية الموثقة (${allPhotos.length})</h3>
            <div class="space-y-3 pt-1">
                ${allPhotos.map((src, idx) => `
                    <div class="photo-card-item border border-slate-300 rounded-xl p-2 bg-slate-50 text-center">
                        <img src="${src}" alt="صورة ${idx + 1}" class="print-photo-img rounded-lg object-contain mx-auto">
                        <span class="block text-[11px] font-bold text-slate-600 mt-1">صورة ميدانية موثقة رقم (${idx + 1})</span>
                    </div>
                `).join("")}
            </div>
        `;
    } else {
        photosSection.innerHTML = `<p class="text-xs text-slate-400">لا توجد صور مرفقة.</p>`;
    }

    const attachHtml = r.attachment ? `<div class="no-print bg-slate-50 p-2.5 rounded-lg border text-xs"><a href="${r.attachment.data}" download="${r.attachment.name}" class="text-sky-700 font-bold underline">تحميل المرفق: ${r.attachment.name}</a></div>` : "";
    const signHtml = `
        <div class="sign-block grid grid-cols-2 gap-4 pt-3 text-center text-xs">
            <div class="border border-slate-300 rounded-xl p-3">
                <span class="block text-slate-500 mb-5">توقيع المهندس / المفتش</span>
                <span class="font-bold text-slate-800">${r.inspector || ""}</span>
            </div>
            <div class="border border-slate-300 rounded-xl p-3">
                <span class="block text-slate-500 mb-5">توقيع المستلم / ممثل الموقع</span>
                <span class="font-bold text-slate-800">${r.contractor || ""}</span>
            </div>
        </div>
    `;

    document.getElementById("modalFooterExtras").innerHTML = attachHtml + signHtml;
    document.getElementById("reportModal").classList.remove("hidden");
};

window.closeReportModal = function() {
    document.getElementById("reportModal").classList.add("hidden");
    activeModalRecordId = null;
};

// توليد ملف PDF نظيف مباشرة بدون أي تذييل أو رابط موقع من المتصفح
async function downloadCleanPDF() {
    const r = records.find(item => item.id === activeModalRecordId);
    if (!r) return;

    if (typeof html2pdf === "undefined") {
        return window.print();
    }

    const element = document.getElementById("printArea");
    const opt = {
        margin: [10, 10, 10, 10],
        filename: `${r.id}_Report.pdf`,
        image: { type: "jpeg", quality: 0.95 },
        html2canvas: { scale: 2, useCORS: true, logging: false },
        jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
        pagebreak: { mode: ["avoid-all", "css", "legacy"] }
    };

    try {
        await html2pdf().set(opt).from(element).save();
    } catch (_) {
        window.print();
    }
}

window.openEditModal = function(id) {
    const r = records.find(item => item.id === id);
    if (!r) return;
    editingRecordId = id;

    document.getElementById("editRecordIdBadge").textContent = r.id;
    document.getElementById("editSiteName").value = r.site || "";
    document.getElementById("editStatusSelect").value = r.status || "مطابق للمواصفات";
    document.getElementById("editInspectorName").value = r.inspector || "";
    document.getElementById("editContractorName").value = r.contractor || "";
    document.getElementById("editNotes").value = r.notes || "";

    const dynBox = document.getElementById("editDynamicFieldsBox");
    dynBox.innerHTML = "";
    Object.entries(r.customFields || {}).forEach(([k, v]) => {
        dynBox.innerHTML += `<div><label class="block font-bold text-slate-600 mb-1">${k}</label><input type="text" data-edit-dyn="${k}" value="${v || ""}" class="w-full bg-slate-50 border border-slate-300 rounded-xl p-2 text-xs"></div>`;
    });

    document.getElementById("editModal").classList.remove("hidden");
};

window.closeEditModal = function() {
    document.getElementById("editModal").classList.add("hidden");
    editingRecordId = null;
};

async function handleSaveEdit(e) {
    e.preventDefault();
    if (!editingRecordId) return;
    const idx = records.findIndex(item => item.id === editingRecordId);
    if (idx === -1) return;

    const updatedCustom = { ...(records[idx].customFields || {}) };
    document.querySelectorAll("[data-edit-dyn]").forEach(inp => { updatedCustom[inp.dataset.editDyn] = inp.value; });

    records[idx] = {
        ...records[idx],
        site: document.getElementById("editSiteName").value.trim(),
        status: document.getElementById("editStatusSelect").value,
        inspector: document.getElementById("editInspectorName").value.trim(),
        contractor: document.getElementById("editContractorName").value.trim(),
        notes: document.getElementById("editNotes").value.trim(),
        customFields: updatedCustom
    };

    await persistRecord(records[idx]);
    renderRecordsList();
    plotRecordsOnMap();
    closeEditModal();
    alert("تم حفظ التعديلات");
}

window.deleteRecord = async function(id) {
    if (!confirm("حذف هذا السجل نهائياً؟")) return;
    await removeRecordFromDB(id);
    renderRecordsList();
    updateHeaderStats();
    plotRecordsOnMap();
};

function escXml(str) {
    return String(str || "-").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// حقن التقرير والصور مباشرة داخل ملف Word (.docx) الأصلي للشركة مع الحفاظ 100% على الترويسة والتذييل
async function exportRecordTrueDocx() {
    const r = records.find(item => item.id === activeModalRecordId);
    if (!r) return;

    const rowsData = getFilteredReportRows(r);

    if (!branding.refDoc || !branding.refDoc.name.toLowerCase().endsWith(".docx") || typeof JSZip === "undefined") {
        alert("تنبيه: لم يتم إرفاق قالب Word (.docx) في تبويب النماذج؛ سيتم التصدير بالنسخة القياسية.");
        return exportFallbackDoc(r, rowsData);
    }

    try {
        const base64 = branding.refDoc.data.split(",")[1];
        const zip = await JSZip.loadAsync(base64, { base64: true });

        let docXml = await zip.file("word/document.xml").async("string");
        let relsXml = await zip.file("word/_rels/document.xml.rels").async("string");
        let contentTypesXml = await zip.file("[Content_Types].xml").async("string");

        if (!contentTypesXml.includes('Extension="jpg"')) {
            contentTypesXml = contentTypesXml.replace("</Types>", '<Default Extension="jpg" ContentType="image/jpeg"/></Types>');
            zip.file("[Content_Types].xml", contentTypesXml);
        }

        const makeRowXml = (label, val) => `
            <w:tr>
                <w:trPr><w:cantSplit/></w:trPr>
                <w:tc>
                    <w:tcPr><w:tcW w:w="2800" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/></w:tcPr>
                    <w:p><w:pPr><w:bidi/><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:b/><w:rtl/></w:rPr><w:t>${escXml(label)}</w:t></w:r></w:p>
                </w:tc>
                <w:tc>
                    <w:tcPr><w:tcW w:w="6400" w:type="dxa"/></w:tcPr>
                    <w:p><w:pPr><w:bidi/><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:rtl/></w:rPr><w:t>${escXml(val)}</w:t></w:r></w:p>
                </w:tc>
            </w:tr>
        `;

        const tableXml = `
            <w:p><w:pPr><w:bidi/><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="30"/><w:rtl/></w:rPr><w:t>تقرير رصد وتفتيش ميداني (${escXml(r.id)})</w:t></w:r></w:p>
            <w:tbl>
                <w:tblPr>
                    <w:bidiVisual/>
                    <w:tblW w:w="9200" w:type="dxa"/>
                    <w:tblBorders>
                        <w:top w:val="single" w:sz="6" w:space="0" w:color="94A3B8"/>
                        <w:left w:val="single" w:sz="6" w:space="0" w:color="94A3B8"/>
                        <w:bottom w:val="single" w:sz="6" w:space="0" w:color="94A3B8"/>
                        <w:right w:val="single" w:sz="6" w:space="0" w:color="94A3B8"/>
                        <w:insideH w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
                        <w:insideV w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
                    </w:tblBorders>
                </w:tblPr>
                ${rowsData.map(([k, v]) => makeRowXml(k, v)).join("")}
            </w:tbl>
        `;

        let photosXml = "";
        const allPhotos = Array.isArray(r.photos) ? r.photos : [];
        for (let i = 0; i < allPhotos.length; i++) {
            const pBase64 = allPhotos[i].split(",")[1];
            const mediaName = `field_evidence_${Date.now()}_${i}.jpg`;
            const rId = `rIdFieldImg${Date.now()}${i}`;
            zip.file(`word/media/${mediaName}`, pBase64, { base64: true });
            relsXml = relsXml.replace("</Relationships>", `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${mediaName}"/></Relationships>`);

            const cx = 5000000;
            const cy = 3600000;
            photosXml += `
                <w:p><w:pPr><w:keepNext/><w:bidi/><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:rtl/></w:rPr><w:t>صورة ميدانية موثقة رقم (${i + 1})</w:t></w:r></w:p>
                <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${100 + i}" name="Evidence_${i}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${100 + i}" name="${mediaName}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rId}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>
            `;
        }

        const signXml = `
            <w:p><w:pPr><w:bidi/><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:b/><w:rtl/></w:rPr><w:t>توقيع المهندس / المفتش: ${escXml(r.inspector || "")}          |          توقيع المستلم: ${escXml(r.contractor || "")}</w:t></w:r></w:p>
        `;

        const sectPrMatch = docXml.match(/<w:sectPr[\s\S]*?<\/w:sectPr>/);
        if (sectPrMatch) {
            docXml = docXml.replace(sectPrMatch[0], `${tableXml}${photosXml}${signXml}${sectPrMatch[0]}`);
        } else {
            docXml = docXml.replace("</w:body>", `${tableXml}${photosXml}${signXml}</w:body>`);
        }

        zip.file("word/document.xml", docXml);
        zip.file("word/_rels/document.xml.rels", relsXml);

        const outBlob = await zip.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(outBlob);
        a.download = `${r.id}_Official.docx`;
        a.click();
    } catch (err) {
        console.error(err);
        exportFallbackDoc(r, rowsData);
    }
}

function exportFallbackDoc(r, rowsData) {
    const rowsHtml = rowsData.map(([k, v]) => `<tr><th style="background:#f1f5f9;border:1px solid #94a3b8;padding:6px;text-align:right;width:30%">${k}</th><td style="border:1px solid #94a3b8;padding:6px;text-align:right">${v}</td></tr>`).join("");
    const allPhotos = Array.isArray(r.photos) ? r.photos : [];
    const photosHtml = allPhotos.map((src, i) => `<div style="margin:10px 0;text-align:center;"><img src="${src}" style="max-width:520px;height:auto;border:1px solid #cbd5e1;"><div style="font-size:11px;">صورة رقم (${i + 1})</div></div>`).join("");
    const headerHtml = branding.headerImg ? `<div style="text-align:center;margin-bottom:10px;"><img src="${branding.headerImg}" style="max-width:100%;max-height:90px;"></div>` : "";
    const footerHtml = branding.footerImg ? `<div style="text-align:center;margin-top:14px;"><img src="${branding.footerImg}" style="max-width:100%;max-height:80px;"></div>` : "";

    const htmlDoc = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"></head><body dir="rtl" style="font-family:Arial,sans-serif;">${headerHtml}<h2 style="text-align:center;">تقرير رصد ميداني — ${r.id}</h2><table style="width:100%;border-collapse:collapse;font-size:13px;">${rowsHtml}</table>${photosHtml}${footerHtml}</body></html>`;
    const blob = new Blob(["\ufeff", htmlDoc], { type: "application/msword" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${r.id}.doc`;
    a.click();
}

function exportCSV() {
    if (!records.length) return alert("لا توجد سجلات للتصدير");
    const dynamicKeys = new Set();
    records.forEach(r => Object.keys(r.customFields || {}).forEach(k => dynamicKeys.add(k)));
    const dynArr = Array.from(dynamicKeys);
    const headers = ["رقم التقرير", "التاريخ", "النموذج", "الموقع", "الحالة", "المهندس", "المستلم/المقاول", "خط العرض", "خط الطول", "ملاحظات", ...dynArr];
    let csv = "\uFEFF" + headers.map(h => `"${h}"`).join(",") + "\n";
    records.forEach(r => {
        const base = [r.id, r.date, r.template, r.site, r.status, r.inspector, r.contractor, r.lat, r.lng, r.notes];
        const dynVals = dynArr.map(k => (r.customFields && r.customFields[k]) ? r.customFields[k] : "");
        csv += [...base, ...dynVals].map(v => `"${String(v || "").replace(/"/g, '""')}"`).join(",") + "\n";
    });
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `FieldGIS_Reports_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
}

function backupJSON() {
    const payload = { version: APP_VERSION, exportedAt: new Date().toISOString(), schema, branding, records };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `FieldGIS_Backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
}

function restoreJSON(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
        try {
            const data = JSON.parse(ev.target.result);
            if (Array.isArray(data.schema)) { schema = data.schema; saveSchema(); }
            if (data.branding) { branding = { ...branding, ...data.branding }; await saveBranding(); }
            if (Array.isArray(data.records)) {
                for (const r of data.records) await persistRecord(r);
                await loadAllData();
            }
            renderTemplateSelectors(); renderDynamicFormFields(); renderBuilderFields();
            renderBrandingUI(); renderRecordsList(); updateHeaderStats();
            alert("تمت استعادة النسخة الاحتياطية بنجاح");
        } catch (_) { alert("ملف النسخة الاحتياطية غير صالح"); }
    };
    reader.readAsText(file);
}
