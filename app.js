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
let db = null;
let currentPhotoDataUrl = "";
let currentAttachment = null;
let map = null, pickMarker = null, recordsLayer = null, isSatellite = false;
let streetTile, satTile;

// تهيئة قاعدة بيانات IndexedDB بسعة كبيرة
function initDB() {
    return new Promise((resolve) => {
        if (!window.indexedDB) return resolve(null);
        const req = indexedDB.open("FieldGISProDB", 1);
        req.onupgradeneeded = (e) => {
            const database = e.target.result;
            if (!database.objectStoreNames.contains("records")) {
                database.createObjectStore("records", { keyPath: "id" });
            }
        };
        req.onsuccess = (e) => {
            db = e.target.result;
            resolve(db);
        };
        req.onerror = () => resolve(null);
    });
}

async function loadAllData() {
    try {
        const savedSchema = JSON.parse(localStorage.getItem("fgis_schema_v2") || "null");
        schema = Array.isArray(savedSchema) && savedSchema.length ? savedSchema : JSON.parse(JSON.stringify(DEFAULT_SCHEMA));
    } catch (_) {
        schema = JSON.parse(JSON.stringify(DEFAULT_SCHEMA));
    }

    await initDB();
    if (db) {
        records = await new Promise((resolve) => {
            const tx = db.transaction("records", "readonly");
            const store = tx.objectStore("records");
            const req = store.getAll();
            req.onsuccess = () => resolve((req.result || []).sort((a, b) => b.timestamp - a.timestamp));
            req.onerror = () => resolve([]);
        });
    } else {
        try {
            records = JSON.parse(localStorage.getItem("fgis_records_v2") || "[]");
        } catch (_) { records = []; }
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
        const lite = records.map(r => ({ ...r, photo: "", attachment: null }));
        localStorage.setItem("fgis_records_v2", JSON.stringify(lite));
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
        const lite = records.map(r => ({ ...r, photo: "", attachment: null }));
        localStorage.setItem("fgis_records_v2", JSON.stringify(lite));
    } catch (_) {}
}

function saveSchema() {
    try { localStorage.setItem("fgis_schema_v2", JSON.stringify(schema)); } catch (_) {}
}

document.addEventListener("DOMContentLoaded", async () => {
    await loadAllData();
    bindUIEvents();
    renderTemplateSelectors();
    renderDynamicFormFields();
    renderBuilderFields();
    renderRecordsList();
    updateHeaderStats();
    updateNetworkBadge();
});

function updateNetworkBadge() {
    const badge = document.getElementById("netStatusBadge");
    if (!badge) return;
    badge.textContent = navigator.onLine ? "متصل • Offline Ready" : "وضع عدم الاتصال (Offline)";
}
window.addEventListener("online", updateNetworkBadge);
window.addEventListener("offline", updateNetworkBadge);

function bindUIEvents() {
    document.querySelectorAll(".nav-btn").forEach(btn => {
        btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });
    document.getElementById("btnLocate").addEventListener("click", getCurrentLocation);
    document.getElementById("btnOpenMap").addEventListener("click", () => switchTab("map"));
    document.getElementById("btnToggleLayer").addEventListener("click", toggleMapLayer);
    document.getElementById("templateSelect").addEventListener("change", renderDynamicFormFields);
    document.getElementById("photoInput").addEventListener("change", handlePhotoWatermark);
    document.getElementById("attachmentInput").addEventListener("change", handleAttachmentUpload);
    document.getElementById("inspectionForm").addEventListener("submit", handleSaveRecord);

    document.getElementById("searchRecordsInput").addEventListener("input", renderRecordsList);
    document.getElementById("filterStatusSelect").addEventListener("change", renderRecordsList);
    document.getElementById("btnExportCSV").addEventListener("click", exportCSV);
    document.getElementById("btnBackupJSON").addEventListener("click", backupJSON);

    document.getElementById("btnAddTemplate").addEventListener("click", addNewTemplate);
    document.getElementById("builderTemplateSelect").addEventListener("change", renderBuilderFields);
    document.getElementById("newFieldType").addEventListener("change", (e) => {
        document.getElementById("newFieldOptions").classList.toggle("hidden", e.target.value !== "select");
    });
    document.getElementById("btnAddField").addEventListener("click", addCustomField);
    document.getElementById("restoreJsonInput").addEventListener("change", restoreJSON);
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
    const num = records.length + 1;
    return `QRENV2026-${String(num).padStart(3, "0")}`;
}

// إدارة النماذج والحقول الديناميكية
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
    header.textContent = `حقول الفورمة المخصصة (${tplObj.fields.length}):`;
    container.appendChild(header);

    tplObj.fields.forEach(field => {
        const wrap = document.createElement("div");
        wrap.className = "bg-slate-50/70 p-2.5 rounded-xl border border-slate-200/80";

        if (field.type === "checkbox") {
            wrap.innerHTML = `
                <label class="flex items-center gap-2.5 text-xs font-bold text-slate-700 cursor-pointer">
                    <input type="checkbox" data-dyn-label="${field.label}" data-dyn-type="checkbox" class="w-4 h-4 accent-emerald-600">
                    <span>${field.label}</span>
                </label>
            `;
        } else if (field.type === "select") {
            const opts = (field.options || []).map(o => `<option value="${o}">${o}</option>`).join("");
            wrap.innerHTML = `
                <label class="block text-xs font-bold text-slate-600 mb-1">${field.label}</label>
                <select data-dyn-label="${field.label}" data-dyn-type="select" class="w-full bg-white border border-slate-300 rounded-lg p-2.5 text-xs font-semibold">${opts}</select>
            `;
        } else {
            wrap.innerHTML = `
                <label class="block text-xs font-bold text-slate-600 mb-1">${field.label}</label>
                <input type="${field.type === "number" ? "number" : "text"}" step="any" data-dyn-label="${field.label}" data-dyn-type="${field.type}" class="w-full bg-white border border-slate-300 rounded-lg p-2.5 text-xs">
            `;
        }
        container.appendChild(wrap);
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
        list.innerHTML = `<li class="py-2 text-slate-400">لا توجد حقول مخصصة لهذا النموذج بعد</li>`;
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
    if (!label) return alert("اكتب عنوان الحقل أولاً");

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

// تحديد الموقع GPS
function getCurrentLocation() {
    const accEl = document.getElementById("gpsAcc");
    accEl.textContent = "جاري الرصد...";
    if (!navigator.geolocation) {
        accEl.textContent = "غير مدعوم";
        return;
    }
    navigator.geolocation.getCurrentPosition(
        (pos) => {
            document.getElementById("gpsLat").textContent = pos.coords.latitude.toFixed(6);
            document.getElementById("gpsLng").textContent = pos.coords.longitude.toFixed(6);
            accEl.textContent = `±${Math.round(pos.coords.accuracy)}m GPS`;
        },
        () => {
            accEl.textContent = "تعذر الرصد";
            alert("تأكد من تفعيل خدمات الموقع لمتصفح Safari من إعدادات الآيفون.");
        },
        { enableHighAccuracy: true, timeout: 12000 }
    );
}

// الخريطة التفاعلية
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
            switchTab("new");
        });
    }
    if (map) {
        map.invalidateSize();
        plotRecordsOnMap();
    }
}

function toggleMapLayer() {
    if (!map) return;
    if (isSatellite) {
        map.removeLayer(satTile);
        streetTile.addTo(map);
    } else {
        map.removeLayer(streetTile);
        satTile.addTo(map);
    }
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
            const circle = L.circleMarker([lat, lng], {
                radius: 9, fillColor: color, color: "#fff", weight: 2, fillOpacity: 0.9
            }).addTo(recordsLayer);
            circle.bindPopup(`<strong>${r.site}</strong><br>${r.id}<br>${r.status}`);
        }
    });
}

// معالجة الصورة وإضافة علامة مائية (GPS + تاريخ + رقم التقرير)
function handlePhotoWatermark(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
            const maxW = 1024;
            const scale = img.width > maxW ? maxW / img.width : 1;
            const w = Math.round(img.width * scale);
            const h = Math.round(img.height * scale);

            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0, w, h);

            // شريط العلامة المائية أسفل الصورة
            const barH = Math.max(54, Math.round(h * 0.09));
            ctx.fillStyle = "rgba(15, 23, 42, 0.82)";
            ctx.fillRect(0, h - barH, w, barH);

            const repId = generateNextReportId();
            const lat = document.getElementById("gpsLat").textContent;
            const lng = document.getElementById("gpsLng").textContent;
            const site = document.getElementById("siteName").value.trim() || "موقع ميداني";
            const nowStr = new Date().toLocaleString("en-GB");

            ctx.fillStyle = "#ffffff";
            ctx.font = `bold ${Math.max(13, Math.round(barH * 0.28))}px sans-serif`;
            ctx.textAlign = "right";
            ctx.fillText(`${repId} | ${site}`, w - 14, h - barH + Math.round(barH * 0.42));

            ctx.fillStyle = "#34d399";
            ctx.font = `${Math.max(11, Math.round(barH * 0.24))}px monospace`;
            ctx.fillText(`GPS: ${lat}, ${lng}  •  ${nowStr}`, w - 14, h - barH + Math.round(barH * 0.80));

            currentPhotoDataUrl = canvas.toDataURL("image/jpeg", 0.82);
            const preview = document.getElementById("photoPreview");
            preview.src = currentPhotoDataUrl;
            preview.classList.remove("hidden");
        };
        img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
}

// معالجة إرفاق ملف/نموذج داعم
function handleAttachmentUpload(e) {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
        alert("حجم المرفق كبير (الحد الأقصى 5 ميجابايت)");
        e.target.value = "";
        return;
    }
    const reader = new FileReader();
    reader.onload = (ev) => {
        currentAttachment = { name: file.name, type: file.type, data: ev.target.result };
        const label = document.getElementById("attachmentName");
        label.textContent = `تم إرفاق: ${file.name}`;
        label.classList.remove("hidden");
    };
    reader.readAsDataURL(file);
}

// حفظ السجل الكامل
async function handleSaveRecord(e) {
    e.preventDefault();
    const customAnswers = {};
    document.querySelectorAll("[data-dyn-label]").forEach(el => {
        const lbl = el.dataset.dynLabel;
        if (el.dataset.dynType === "checkbox") {
            customAnswers[lbl] = el.checked ? "نعم" : "لا";
        } else {
            customAnswers[lbl] = el.value;
        }
    });

    const rec = {
        id: generateNextReportId(),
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
        customFields: customAnswers,
        photo: currentPhotoDataUrl,
        attachment: currentAttachment
    };

    records.unshift(rec);
    await persistRecord(rec);

    // إعادة ضبط النموذج
    document.getElementById("inspectionForm").reset();
    document.getElementById("inspectorName").value = "م. عبدالسلام محمد الشراري";
    document.getElementById("photoPreview").classList.add("hidden");
    document.getElementById("attachmentName").classList.add("hidden");
    currentPhotoDataUrl = "";
    currentAttachment = null;
    renderDynamicFormFields();

    renderRecordsList();
    updateHeaderStats();
    alert(`تم حفظ السجل بنجاح برقم: ${rec.id}`);
    switchTab("records");
}

// عرض السجلات مع البحث والفلترة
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
        return `
            <div class="bg-white p-4 rounded-2xl shadow-sm border border-slate-200 space-y-2">
                <div class="flex justify-between items-center">
                    <span class="font-mono text-xs font-bold text-slate-700">${r.id}</span>
                    <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold ${badgeColor}">${r.status}</span>
                </div>
                <div class="font-bold text-sm text-slate-900">${r.site}</div>
                <div class="text-xs text-slate-500">${r.template} • ${r.date}</div>
                <div class="flex justify-between items-center pt-2 border-t border-slate-100">
                    <span class="font-mono text-[11px] text-slate-400">${r.lat}, ${r.lng}</span>
                    <div class="flex gap-2">
                        <button type="button" onclick="openReportModal('${r.id}')" class="bg-sky-50 text-sky-700 px-3 py-1 rounded-lg text-xs font-bold">عرض / PDF</button>
                        <button type="button" onclick="deleteRecord('${r.id}')" class="bg-rose-50 text-rose-600 px-2.5 py-1 rounded-lg text-xs font-bold">حذف</button>
                    </div>
                </div>
            </div>
        `;
    }).join("");
}

window.openReportModal = function(id) {
    const r = records.find(item => item.id === id);
    if (!r) return;
    document.getElementById("modalReportId").textContent = r.id;

    const customHtml = Object.entries(r.customFields || {}).map(([k, v]) => `
        <div class="flex justify-between py-1 border-b border-slate-100">
            <span class="text-slate-500">${k}:</span>
            <span class="font-bold text-slate-800">${v || "-"}</span>
        </div>
    `).join("");

    const photoHtml = r.photo ? `<div class="pt-2"><img src="${r.photo}" class="w-full rounded-xl border"></div>` : "";
    const attachHtml = r.attachment ? `<div class="pt-2"><a href="${r.attachment.data}" download="${r.attachment.name}" class="inline-block bg-slate-100 text-slate-800 px-3 py-1.5 rounded-lg font-bold">تحميل المرفق: ${r.attachment.name}</a></div>` : "";

    document.getElementById("modalBody").innerHTML = `
        <div class="grid grid-cols-2 gap-2 bg-slate-50 p-3 rounded-xl">
            <div><span class="text-slate-400 block">النموذج:</span><strong>${r.template}</strong></div>
            <div><span class="text-slate-400 block">التاريخ:</span><strong>${r.date}</strong></div>
            <div><span class="text-slate-400 block">الموقع:</span><strong>${r.site}</strong></div>
            <div><span class="text-slate-400 block">الحالة:</span><strong>${r.status}</strong></div>
            <div><span class="text-slate-400 block">المهندس:</span><strong>${r.inspector}</strong></div>
            <div><span class="text-slate-400 block">الإحداثيات:</span><strong class="font-mono">${r.lat}, ${r.lng}</strong></div>
        </div>
        <div class="space-y-1 pt-1">${customHtml}</div>
        ${r.notes ? `<div class="bg-amber-50/60 p-2.5 rounded-lg"><strong>ملاحظات:</strong> ${r.notes}</div>` : ""}
        ${photoHtml}
        ${attachHtml}
    `;
    document.getElementById("reportModal").classList.remove("hidden");
};

window.closeModal = function() {
    document.getElementById("reportModal").classList.add("hidden");
};

window.deleteRecord = async function(id) {
    if (!confirm("هل تريد حذف هذا السجل نهائياً؟")) return;
    await removeRecordFromDB(id);
    renderRecordsList();
    updateHeaderStats();
    plotRecordsOnMap();
};

// تصدير Excel CSV شامل الحقول الديناميكية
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

// نسخ احتياطي JSON
function backupJSON() {
    const payload = { exportedAt: new Date().toISOString(), schema, records };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `FieldGIS_Backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
}

// استعادة JSON
function restoreJSON(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
        try {
            const data = JSON.parse(ev.target.result);
            if (Array.isArray(data.schema)) {
                schema = data.schema;
                saveSchema();
            }
            if (Array.isArray(data.records)) {
                for (const r of data.records) {
                    await persistRecord(r);
                }
                await loadAllData();
            }
            renderTemplateSelectors();
            renderDynamicFormFields();
            renderBuilderFields();
            renderRecordsList();
            updateHeaderStats();
            alert("تمت استعادة النسخة الاحتياطية بنجاح");
        } catch (_) {
            alert("ملف النسخة الاحتياطية غير صالح");
        }
    };
    reader.readAsText(file);
}
