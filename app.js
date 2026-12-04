const DEFAULT_TEMPLATES = [
    "تفتيش مصائد الدهون",
    "فحص شبكات الصرف والمناهل",
    "تقييم محطات الضخ والمعالجة",
    "معاينة موقع عام"
];

let templates = [...DEFAULT_TEMPLATES];
let records = [];
let map, marker;

document.addEventListener("DOMContentLoaded", () => {
    try {
        const t = JSON.parse(localStorage.getItem("fgis_templates") || "null");
        if (Array.isArray(t) && t.length) templates = t;
        const r = JSON.parse(localStorage.getItem("fgis_records") || "null");
        if (Array.isArray(r)) records = r;
    } catch (_) {}

    renderTemplates();
    renderRecords();
    bindEvents();
});

function bindEvents() {
    document.querySelectorAll(".nav-btn").forEach(btn => {
        btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });
    document.getElementById("btnLocate").addEventListener("click", getCurrentLocation);
    document.getElementById("btnOpenMap").addEventListener("click", () => switchTab("map"));
    document.getElementById("btnAddTemplate").addEventListener("click", addTemplate);
    document.getElementById("btnExport").addEventListener("click", exportCSV);
    document.getElementById("inspectionForm").addEventListener("submit", saveRecord);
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

    if (tabId === "map") setTimeout(initMap, 150);
}

function renderTemplates() {
    const select = document.getElementById("templateSelect");
    const list = document.getElementById("templatesList");
    select.innerHTML = "";
    list.innerHTML = "";

    templates.forEach((tpl, i) => {
        const opt = document.createElement("option");
        opt.value = tpl;
        opt.textContent = tpl;
        select.appendChild(opt);

        const li = document.createElement("li");
        li.className = "py-2 flex justify-between items-center";
        li.textContent = tpl;
        const del = document.createElement("button");
        del.type = "button";
        del.className = "text-rose-500 text-xs font-bold";
        del.textContent = "حذف";
        del.onclick = () => deleteTemplate(i);
        li.appendChild(del);
        list.appendChild(li);
    });
}

function addTemplate() {
    const input = document.getElementById("newTemplateInput");
    const val = input.value.trim();
    if (!val) return;
    templates.push(val);
    try { localStorage.setItem("fgis_templates", JSON.stringify(templates)); } catch (_) {}
    input.value = "";
    renderTemplates();
}

function deleteTemplate(i) {
    if (templates.length <= 1) return;
    templates.splice(i, 1);
    try { localStorage.setItem("fgis_templates", JSON.stringify(templates)); } catch (_) {}
    renderTemplates();
}

function getCurrentLocation() {
    const accEl = document.getElementById("gpsAcc");
    accEl.textContent = "جاري الرصد...";
    if (!navigator.geolocation) {
        accEl.textContent = "غير مدعوم";
        return;
    }
    navigator.geolocation.getCurrentPosition(
        pos => {
            document.getElementById("gpsLat").textContent = pos.coords.latitude.toFixed(6);
            document.getElementById("gpsLng").textContent = pos.coords.longitude.toFixed(6);
            accEl.textContent = `±${Math.round(pos.coords.accuracy)}m`;
        },
        () => {
            accEl.textContent = "مرفوض";
            alert("فعّل صلاحية الموقع لمتصفح Safari من إعدادات الجهاز.");
        },
        { enableHighAccuracy: true, timeout: 10000 }
    );
}

function initMap() {
    if (!map && typeof L !== "undefined") {
        map = L.map("map").setView([31.3318, 37.3428], 13);
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
            attribution: "© OpenStreetMap"
        }).addTo(map);
        map.on("click", e => {
            const lat = e.latlng.lat.toFixed(6);
            const lng = e.latlng.lng.toFixed(6);
            if (marker) map.removeLayer(marker);
            marker = L.marker([lat, lng]).addTo(map);
            document.getElementById("gpsLat").textContent = lat;
            document.getElementById("gpsLng").textContent = lng;
            document.getElementById("gpsAcc").textContent = "خريطة";
            switchTab("new");
        });
    }
    if (map) map.invalidateSize();
}

function saveRecord(e) {
    e.preventDefault();
    const rec = {
        id: "QRENV2026-" + String(records.length + 1).padStart(3, "0"),
        date: new Date().toLocaleString("ar-SA"),
        template: document.getElementById("templateSelect").value,
        site: document.getElementById("siteName").value,
        status: document.getElementById("statusSelect").value,
        inspector: document.getElementById("inspectorName").value,
        notes: document.getElementById("notes").value,
        lat: document.getElementById("gpsLat").textContent,
        lng: document.getElementById("gpsLng").textContent
    };
    records.unshift(rec);
    try { localStorage.setItem("fgis_records", JSON.stringify(records)); } catch (_) {}
    document.getElementById("inspectionForm").reset();
    document.getElementById("inspectorName").value = "م. عبدالسلام محمد الشراري";
    renderRecords();
    alert("تم حفظ السجل: " + rec.id);
    switchTab("records");
}

function renderRecords() {
    document.getElementById("recordCountBadge").textContent = `${records.length} سجل`;
    const box = document.getElementById("recordsList");
    if (!records.length) {
        box.innerHTML = `<div class="bg-white p-6 rounded-2xl text-center text-xs text-slate-400">لا توجد سجلات بعد</div>`;
        return;
    }
    box.innerHTML = records.map(r => `
        <div class="bg-white p-3.5 rounded-2xl shadow-sm border border-slate-200 space-y-1">
            <div class="flex justify-between">
                <span class="font-mono text-xs font-bold text-emerald-700">${r.id}</span>
                <span class="text-[10px] text-slate-400">${r.date}</span>
            </div>
            <div class="font-bold text-sm">${r.site}</div>
            <div class="text-xs text-slate-500">${r.template} • ${r.status}</div>
            <div class="font-mono text-[11px] text-slate-400">${r.lat}, ${r.lng}</div>
        </div>
    `).join("");
}

function exportCSV() {
    if (!records.length) return alert("لا توجد سجلات للتصدير");
    let csv = "\uFEFFرقم التقرير,التاريخ,النموذج,الموقع,الحالة,المفتش,خط العرض,خط الطول,ملاحظات\n";
    records.forEach(r => {
        csv += `"${r.id}","${r.date}","${r.template}","${r.site}","${r.status}","${r.inspector}","${r.lat}","${r.lng}","${r.notes}"\n`;
    });
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "FieldGIS_Export.csv";
    a.click();
}
