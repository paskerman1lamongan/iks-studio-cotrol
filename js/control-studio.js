// js/control-studio.js
import {
  auth,
  db,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  setDoc,
  deleteDoc,
  query,
  orderBy,
  serverTimestamp
} from "./firebase-config.js";
import { validateImageFile, compressImageFile } from "./image-compressor.js";
import { parseVideoSource } from "./video-perser.js";

let currentUser = null;
let queueItems = [];

const loggedOutBar = document.getElementById("loggedOutBar");
const loggedInBar = document.getElementById("loggedInBar");
const userBadge = document.getElementById("userBadge");
const globalStatusBanner = document.getElementById("globalStatusBanner");
const queueList = document.getElementById("queueList");
const queueCount = document.getElementById("queueCount");
const fileInput = document.getElementById("fileInput");
const dropzone = document.getElementById("dropzone");

function setGlobalStatus(msg, type = "neutral") {
  if (!globalStatusBanner) return;
  const statusTextEl = document.getElementById("statusText");
  if (statusTextEl) {
    statusTextEl.textContent = msg;
  } else {
    globalStatusBanner.textContent = msg;
  }
  globalStatusBanner.style.borderLeftColor =
    type === "ok" ? "var(--ok)" : type === "err" ? "var(--err)" : "var(--primary)";
  globalStatusBanner.style.color =
    type === "ok" ? "var(--ok)" : type === "err" ? "var(--err)" : "var(--text)";
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatSize(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function withTimeout(promise, ms = 15000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("Waktu habis saat menghubungi Firestore. Periksa koneksi & Firestore Rules."));
    }, ms);
    promise
      .then((v) => {
        clearTimeout(timer);
        resolve(v);
      })
      .catch((e) => {
        clearTimeout(timer);
        reject(e);
      });
  });
}

function requireAuth() {
  if (!currentUser) {
    setGlobalStatus("Akses ditolak: silakan login sebagai pengurus di pojok kanan atas.", "err");
    return false;
  }
  return true;
}

function pickFileInput(ids) {
  for (const id of ids) {
    const el = document.getElementById(id);
    if (el && el.files && el.files[0]) {
      return el.files[0];
    }
  }
  return null;
}

async function processOptionalImageFile(file) {
  if (!file) return "";
  const check = validateImageFile(file);
  if (check.valid === false || check.ok === false) {
    throw new Error(check.reason || "File gambar tidak valid.");
  }
  return await compressImageFile(file);
}

function compressLogoDataUrl(file, maxSize = 360, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Gagal membaca file logo."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Format file logo tidak valid."));
      img.onload = () => {
        const ratio = Math.min(maxSize / img.width, maxSize / img.height, 1);
        const width = Math.max(1, Math.round(img.width * ratio));
        const height = Math.max(1, Math.round(img.height * ratio));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(reader.result);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const mimeType = file.type === "image/png" ? "image/png" : "image/jpeg";
        resolve(canvas.toDataURL(mimeType, quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function normalizeVideoParsed(raw, fallbackUrl = "") {
  const watchUrl = raw?.watchUrl || raw?.url || fallbackUrl || "";
  if (!watchUrl) {
    return {
      valid: false,
      reason: raw?.reason || "Masukkan tautan video YouTube atau Google Drive yang valid."
    };
  }
  const provider = raw?.provider || "video";
  return {
    valid: true,
    provider,
    label: raw?.label || provider,
    watchUrl,
    embedUrl: raw?.embedUrl || watchUrl,
    thumbnail: raw?.thumbnail || ""
  };
}

/* =========================================================
   NAVIGASI TAB UTAMA
========================================================= */
document.querySelectorAll(".nav-tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const targetId = btn.dataset.section;
    document.querySelectorAll(".nav-tab-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    document.querySelectorAll(".cms-section").forEach((sec) => {
      sec.classList.toggle("active", sec.id === targetId);
    });
  });
});

/* =========================================================
   AUTENTIKASI PENGURUS
========================================================= */
onAuthStateChanged(auth, (user) => {
  currentUser = user;
  if (loggedOutBar) loggedOutBar.style.display = user ? "none" : "flex";
  if (loggedInBar) loggedInBar.style.display = user ? "flex" : "none";

  if (user) {
    if (userBadge) userBadge.textContent = `Login: ${user.email}`;
    setGlobalStatus("Akun pengurus aktif. Seluruh fitur pengelolaan website utama siap digunakan.", "ok");
    loadAllManagedData();
  } else {
    setGlobalStatus("Silakan login akun pengurus untuk mengelola konten website utama Pasker MAN 1 Lamongan.");
  }
});

document.getElementById("loginBtn")?.addEventListener("click", async () => {
  const email = document.getElementById("loginEmail")?.value.trim() || "";
  const pass = document.getElementById("loginPass")?.value || "";
  if (!email || !pass) {
    setGlobalStatus("Isi email dan sandi akun pengurus.", "err");
    return;
  }
  try {
    setGlobalStatus("Memverifikasi akun pengurus...");
    await signInWithEmailAndPassword(auth, email, pass);
    const passInput = document.getElementById("loginPass");
    if (passInput) passInput.value = "";
  } catch (err) {
    setGlobalStatus(`Login gagal: ${err?.code || "periksa email/sandi"}.`, "err");
  }
});

document.getElementById("logoutBtn")?.addEventListener("click", async () => {
  await signOut(auth);
});

/* =========================================================
   1. GALERI (UPLOAD & HAPUS)
========================================================= */
function renderQueue() {
  if (!queueCount || !queueList) return;
  queueCount.textContent = String(queueItems.length);
  if (!queueItems.length) {
    queueList.innerHTML = `<p class="queue-empty">Belum ada foto atau video dalam antrean.</p>`;
    return;
  }

  queueList.innerHTML = queueItems
    .map((item) => {
      const fillClass = item.state === "done" ? "done" : item.state === "err" ? "err" : "";
      const statusText =
        item.state === "done"
          ? "100% • Published"
          : item.state === "uploading"
          ? `Uploading... ${item.progress}%`
          : item.state === "err"
          ? item.errorMsg || "Gagal"
          : "Ready to publish";

      const isVideo = item.mediaType === "video";
      const pill = `<span class="media-pill ${isVideo ? "video" : ""}">${isVideo ? "Video" : "Foto"}</span>`;
      const subMeta = isVideo ? item.videoInfo.label : formatSize(item.file.size);

      return `
        <div class="queue-item" data-id="${escapeHtml(item.id)}">
          <img src="${escapeHtml(item.previewUrl)}" alt="${escapeHtml(item.displayName)}" class="queue-thumb" />
          <div>
            <div class="queue-name">${pill}${escapeHtml(item.displayName)}</div>
            <div class="queue-meta">${escapeHtml(subMeta)} &bull; ${escapeHtml(statusText)}</div>
            <div class="progress-track">
              <div class="progress-fill ${fillClass}" style="width:${item.progress}%"></div>
            </div>
          </div>
          <button type="button" class="btn-remove" data-remove="${escapeHtml(item.id)}">Hapus</button>
        </div>
      `;
    })
    .join("");
}

function addFilesToQueue(fileList) {
  const files = Array.from(fileList || []);
  for (const file of files) {
    const check = validateImageFile(file);
    if (check.valid === false || check.ok === false) {
      setGlobalStatus(check.reason || "File gambar tidak valid.", "err");
      continue;
    }
    queueItems.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      mediaType: "photo",
      file,
      displayName: file.name,
      previewUrl: URL.createObjectURL(file),
      progress: 0,
      state: "ready",
      errorMsg: ""
    });
  }
  renderQueue();
}

document.querySelectorAll(".mode-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    const mode = tab.dataset.mode;
    document.querySelectorAll(".mode-tab").forEach((t) => t.classList.remove("active"));
    tab.classList.add("active");
    const photoPane = document.getElementById("photoModePane");
    const videoPane = document.getElementById("videoModePane");
    if (photoPane) photoPane.style.display = mode === "photo" ? "block" : "none";
    if (videoPane) videoPane.style.display = mode === "video" ? "block" : "none";
  });
});

document.getElementById("addVideoQueueBtn")?.addEventListener("click", () => {
  const urlInput = document.getElementById("videoUrlInput");
  const titleInput = document.getElementById("batchTitle");
  const rawUrl = urlInput?.value || "";
  const parsed = normalizeVideoParsed(parseVideoSource(rawUrl), rawUrl.trim());

  if (!parsed.valid) {
    setGlobalStatus(parsed.reason, "err");
    return;
  }

  const labelTitle = titleInput?.value.trim() || `Video Kegiatan (${parsed.label})`;
  queueItems.push({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    mediaType: "video",
    videoInfo: parsed,
    displayName: labelTitle,
    previewUrl: parsed.thumbnail,
    progress: 0,
    state: "ready",
    errorMsg: ""
  });

  if (urlInput) urlInput.value = "";
  setGlobalStatus("Tautan video ditambahkan ke antrean.", "ok");
  renderQueue();
});

document.getElementById("browseBtn")?.addEventListener("click", () => fileInput?.click());
document.getElementById("browseLink")?.addEventListener("click", () => fileInput?.click());
fileInput?.addEventListener("change", (e) => {
  addFilesToQueue(e.target.files);
  fileInput.value = "";
});

["dragenter", "dragover"].forEach((ev) => {
  dropzone?.addEventListener(ev, (e) => {
    e.preventDefault();
    dropzone.classList.add("dragover");
  });
});
["dragleave", "drop"].forEach((ev) => {
  dropzone?.addEventListener(ev, (e) => {
    e.preventDefault();
    dropzone.classList.remove("dragover");
  });
});
dropzone?.addEventListener("drop", (e) => addFilesToQueue(e.dataTransfer?.files));

queueList?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-remove]");
  if (!btn) return;
  queueItems = queueItems.filter((item) => item.id !== btn.getAttribute("data-remove"));
  renderQueue();
});

document.getElementById("clearQueueBtn")?.addEventListener("click", () => {
  queueItems = [];
  renderQueue();
});

document.getElementById("resetSettingsBtn")?.addEventListener("click", () => {
  document.getElementById("publishForm")?.reset();
});

document.getElementById("publishForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!requireAuth()) return;
  if (!queueItems.length) {
    setGlobalStatus("Tambahkan minimal satu foto atau tautan video ke antrean.", "err");
    return;
  }

  const category = document.getElementById("targetCategory")?.value || "Latihan Rutin";
  const customTitle = document.getElementById("batchTitle")?.value.trim() || "";
  const caption = document.getElementById("batchCaption")?.value.trim() || "";
  const visible = Boolean(document.getElementById("publicVisible")?.checked);
  const publishBtn = document.getElementById("publishBtn");
  if (publishBtn) publishBtn.disabled = true;

  let successCount = 0;
  const dateStr = new Date().toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric"
  });

  for (let i = 0; i < queueItems.length; i++) {
    const item = queueItems[i];
    if (item.state === "done") {
      successCount++;
      continue;
    }

    item.state = "uploading";
    item.progress = 40;
    renderQueue();

    try {
      const baseName = item.displayName.replace(/\.[^.]+$/, "").replace(/;/g, " ");
      const title =
        queueItems.length === 1 && customTitle
          ? customTitle
          : customTitle
          ? `${customTitle} (${i + 1})`
          : baseName;

      if (item.mediaType === "video") {
        await withTimeout(
          addDoc(collection(db, "gallery"), {
            mediaType: "video",
            title,
            category,
            caption,
            visible,
            date: dateStr,
            image: item.videoInfo.thumbnail,
            videoProvider: item.videoInfo.provider,
            videoEmbedUrl: item.videoInfo.embedUrl,
            videoWatchUrl: item.videoInfo.watchUrl,
            uploadedBy: currentUser.email || "pengurus",
            createdAt: serverTimestamp()
          })
        );
      } else {
        const compressed = await compressImageFile(item.file);
        item.progress = 75;
        renderQueue();
        await withTimeout(
          addDoc(collection(db, "gallery"), {
            mediaType: "photo",
            title,
            category,
            caption,
            visible,
            date: dateStr,
            image: compressed,
            uploadedBy: currentUser.email || "pengurus",
            createdAt: serverTimestamp()
          })
        );
      }

      item.progress = 100;
      item.state = "done";
      successCount++;
    } catch (err) {
      item.state = "err";
      item.progress = 100;
      item.errorMsg = err?.message || "Gagal upload";
      setGlobalStatus(item.errorMsg, "err");
    }
    renderQueue();
  }

  if (publishBtn) publishBtn.disabled = false;
  if (successCount > 0) {
    setGlobalStatus(`Berhasil mempublikasikan ${successCount} media ke galeri website utama.`, "ok");
    await loadGalleryItems();
  }
});

async function loadGalleryItems() {
  const container = document.getElementById("managedGalleryList");
  if (!container) return;
  try {
    const q = query(collection(db, "gallery"), orderBy("createdAt", "desc"));
    const snap = await getDocs(q);
    if (snap.empty) {
      container.innerHTML = `<p class="queue-empty">Belum ada media di koleksi galeri.</p>`;
      return;
    }
    container.innerHTML = snap.docs
      .map((d) => {
        const data = d.data();
        return `
          <div class="managed-card">
            <img src="${data.image}" alt="${escapeHtml(data.title)}" />
            <div class="managed-card-body">
              <div class="managed-card-title">${escapeHtml(data.title)}</div>
              <div class="managed-card-meta">${escapeHtml(data.category)} &bull; ${escapeHtml(data.date || "")}</div>
              <button type="button" class="btn-remove" data-del-col="gallery" data-del-id="${escapeHtml(d.id)}">Hapus</button>
            </div>
          </div>
        `;
      })
      .join("");
  } catch (_) {
    container.innerHTML = `<p class="queue-empty">Gagal memuat daftar galeri.</p>`;
  }
}

/* =========================================================
   2. PRESTASI (achievements) + FOTO KETERANGAN
========================================================= */
document.getElementById("prestasiForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!requireAuth()) return;
  try {
    const photoFile = pickFileInput([
      "presImageFile",
      "prestasiImageFile",
      "presPhoto",
      "prestasiPhoto"
    ]);
    const image = await processOptionalImageFile(photoFile);

    await withTimeout(
      addDoc(collection(db, "achievements"), {
        category: document.getElementById("presCategory").value,
        year: document.getElementById("presYear").value.trim(),
        title: document.getElementById("presTitle").value.trim(),
        event: document.getElementById("presEvent").value.trim(),
        description: document.getElementById("presDesc").value.trim(),
        image,
        createdAt: serverTimestamp()
      })
    );
    e.target.reset();
    setGlobalStatus("Prestasi baru berhasil disimpan.", "ok");
    await loadPrestasiItems();
  } catch (err) {
    setGlobalStatus(`Gagal menyimpan prestasi: ${err.message}`, "err");
  }
});

async function loadPrestasiItems() {
  const container = document.getElementById("managedPrestasiList");
  if (!container) return;
  try {
    const q = query(collection(db, "achievements"), orderBy("createdAt", "desc"));
    const snap = await getDocs(q);
    if (snap.empty) {
      container.innerHTML = `<p class="queue-empty">Belum ada data prestasi di Firestore.</p>`;
      return;
    }
    container.innerHTML = snap.docs
      .map((d) => {
        const item = d.data();
        const thumb = item.image
          ? `<img src="${item.image}" alt="${escapeHtml(item.title)}" style="width:68px;height:52px;object-fit:cover;border-radius:8px;flex-shrink:0;" />`
          : "";
        return `
          <div class="managed-row" style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
            <div style="display:flex;align-items:center;gap:12px;min-width:0;">
              ${thumb}
              <div>
                <h4>${escapeHtml(item.title)} (${escapeHtml(item.year)})</h4>
                <p><strong>${escapeHtml(item.category)}</strong> &bull; ${escapeHtml(item.event)}</p>
              </div>
            </div>
            <button type="button" class="btn-remove" data-del-col="achievements" data-del-id="${escapeHtml(d.id)}">Hapus</button>
          </div>
        `;
      })
      .join("");
  } catch (_) {
    container.innerHTML = `<p class="queue-empty">Gagal memuat daftar prestasi.</p>`;
  }
}

/* =========================================================
   3. KEGIATAN (activities) + FOTO KETERANGAN
========================================================= */
document.getElementById("kegiatanForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!requireAuth()) return;
  try {
    const photoFile = pickFileInput([
      "kegImageFile",
      "kegiatanImageFile",
      "kegPhoto",
      "kegiatanPhoto"
    ]);
    const image = await processOptionalImageFile(photoFile);

    await withTimeout(
      addDoc(collection(db, "activities"), {
        category: document.getElementById("kegCategory").value,
        dateLabel: document.getElementById("kegDate").value.trim(),
        title: document.getElementById("kegTitle").value.trim(),
        timeLabel: document.getElementById("kegTime").value.trim(),
        location: document.getElementById("kegLocation").value.trim(),
        description: document.getElementById("kegDesc").value.trim(),
        image,
        createdAt: serverTimestamp()
      })
    );
    e.target.reset();
    setGlobalStatus("Agenda kegiatan berhasil disimpan.", "ok");
    await loadKegiatanItems();
  } catch (err) {
    setGlobalStatus(`Gagal menyimpan kegiatan: ${err.message}`, "err");
  }
});

async function loadKegiatanItems() {
  const container = document.getElementById("managedKegiatanList");
  if (!container) return;
  try {
    const q = query(collection(db, "activities"), orderBy("createdAt", "desc"));
    const snap = await getDocs(q);
    if (snap.empty) {
      container.innerHTML = `<p class="queue-empty">Belum ada jadwal kegiatan tersimpan.</p>`;
      return;
    }
    container.innerHTML = snap.docs
      .map((d) => {
        const item = d.data();
        const thumb = item.image
          ? `<img src="${item.image}" alt="${escapeHtml(item.title)}" style="width:68px;height:52px;object-fit:cover;border-radius:8px;flex-shrink:0;" />`
          : "";
        return `
          <div class="managed-row" style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
            <div style="display:flex;align-items:center;gap:12px;min-width:0;">
              ${thumb}
              <div>
                <h4>${escapeHtml(item.title)}</h4>
                <p>${escapeHtml(item.dateLabel)} &bull; ${escapeHtml(item.timeLabel)} &bull; ${escapeHtml(item.location)}</p>
              </div>
            </div>
            <button type="button" class="btn-remove" data-del-col="activities" data-del-id="${escapeHtml(d.id)}">Hapus</button>
          </div>
        `;
      })
      .join("");
  } catch (_) {
    container.innerHTML = `<p class="queue-empty">Gagal memuat daftar kegiatan.</p>`;
  }
}

/* =========================================================
   4. BERITA (news) + FOTO KETERANGAN
========================================================= */
document.getElementById("beritaForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!requireAuth()) return;
  const dateStr = new Date().toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric"
  });
  try {
    const photoFile = pickFileInput([
      "berImageFile",
      "beritaImageFile",
      "berPhoto",
      "beritaPhoto"
    ]);
    const image = await processOptionalImageFile(photoFile);

    await withTimeout(
      addDoc(collection(db, "news"), {
        category: document.getElementById("berCategory").value,
        author: document.getElementById("berAuthor").value.trim(),
        title: document.getElementById("berTitle").value.trim(),
        excerpt: document.getElementById("berExcerpt").value.trim(),
        content: document.getElementById("berContent").value.trim(),
        image,
        date: dateStr,
        createdAt: serverTimestamp()
      })
    );
    e.target.reset();
    const authorInput = document.getElementById("berAuthor");
    if (authorInput) authorInput.value = "Pengurus Sub Manela";
    setGlobalStatus("Berita baru berhasil dipublikasikan.", "ok");
    await loadBeritaItems();
  } catch (err) {
    setGlobalStatus(`Gagal mempublikasikan berita: ${err.message}`, "err");
  }
});

async function loadBeritaItems() {
  const container = document.getElementById("managedBeritaList");
  if (!container) return;
  try {
    const q = query(collection(db, "news"), orderBy("createdAt", "desc"));
    const snap = await getDocs(q);
    if (snap.empty) {
      container.innerHTML = `<p class="queue-empty">Belum ada berita tersimpan.</p>`;
      return;
    }
    container.innerHTML = snap.docs
      .map((d) => {
        const item = d.data();
        const thumb = item.image
          ? `<img src="${item.image}" alt="${escapeHtml(item.title)}" style="width:68px;height:52px;object-fit:cover;border-radius:8px;flex-shrink:0;" />`
          : "";
        return `
          <div class="managed-row" style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
            <div style="display:flex;align-items:center;gap:12px;min-width:0;">
              ${thumb}
              <div>
                <h4>${escapeHtml(item.title)}</h4>
                <p><strong>${escapeHtml(item.category)}</strong> &bull; ${escapeHtml(item.author)} &bull; ${escapeHtml(item.date || "")}</p>
              </div>
            </div>
            <button type="button" class="btn-remove" data-del-col="news" data-del-id="${escapeHtml(d.id)}">Hapus</button>
          </div>
        `;
      })
      .join("");
  } catch (_) {
    container.innerHTML = `<p class="queue-empty">Gagal memuat daftar berita.</p>`;
  }
}

/* =========================================================
   5. KONTAK & PENGATURAN UMUM (settings/general)
========================================================= */
async function loadGeneralSettings() {
  try {
    const snap = await getDoc(doc(db, "settings", "general"));
    if (!snap.exists()) {
      const emailEl = document.getElementById("setEmail");
      const waEl = document.getElementById("setWhatsapp");
      const igEl = document.getElementById("setInstagram");
      const ytEl = document.getElementById("setYoutube");
      const ttEl = document.getElementById("setTiktok");
      const fbEl = document.getElementById("setFacebook");
      const addrEl = document.getElementById("setAddress");
      const hoursEl = document.getElementById("setHours");
      const annEl = document.getElementById("setAnnouncementBar");
      if (emailEl) emailEl.value = "pasker.man1lamongan@sch.id";
      if (waEl) waEl.value = "";
      if (igEl) igEl.value = "";
      if (ytEl) ytEl.value = "";
      if (ttEl) ttEl.value = "";
      if (fbEl) fbEl.value = "";
      if (addrEl) addrEl.value = "Jl. Veteran No. 43, Lamongan, Jawa Timur";
      if (hoursEl) hoursEl.value = "";
      if (annEl) {
        annEl.value =
          "Selamat datang di profil IKS.PI SUB MAN 1 LAMONGAN • Jien Sho! • Keempat Penjuru Kita Mencari Saudara";
      }
      return;
    }
    const data = snap.data();
    const emailEl = document.getElementById("setEmail");
    const waEl = document.getElementById("setWhatsapp");
    const igEl = document.getElementById("setInstagram");
    const ytEl = document.getElementById("setYoutube");
    const ttEl = document.getElementById("setTiktok");
    const fbEl = document.getElementById("setFacebook");
    const addrEl = document.getElementById("setAddress");
    const hoursEl = document.getElementById("setHours");
    const annEl = document.getElementById("setAnnouncementBar");
    const recEl = document.getElementById("setRecruitmentOpen");
    if (emailEl) emailEl.value = data.email || "";
    if (waEl) waEl.value = data.whatsapp || "";
    if (igEl) igEl.value = data.instagram || "";
    if (ytEl) ytEl.value = data.youtube || "";
    if (ttEl) ttEl.value = data.tiktok || "";
    if (fbEl) fbEl.value = data.facebook || "";
    if (addrEl) addrEl.value = data.address || "";
    if (hoursEl) hoursEl.value = data.hours || "";
    if (annEl) annEl.value = data.announcement || "";
    if (recEl) recEl.checked = data.recruitmentOpen !== false;
  } catch (_) {
    // Biarkan nilai default jika belum ada dokumen settings/general
  }
}

document.getElementById("settingsForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!requireAuth()) return;
  try {
    await withTimeout(
      setDoc(
        doc(db, "settings", "general"),
        {
          email: document.getElementById("setEmail")?.value.trim() || "",
          whatsapp: document.getElementById("setWhatsapp")?.value.trim() || "",
          instagram: document.getElementById("setInstagram")?.value.trim() || "",
          youtube: document.getElementById("setYoutube")?.value.trim() || "",
          tiktok: document.getElementById("setTiktok")?.value.trim() || "",
          facebook: document.getElementById("setFacebook")?.value.trim() || "",
          address: document.getElementById("setAddress")?.value.trim() || "",
          hours: document.getElementById("setHours")?.value.trim() || "",
          announcement: document.getElementById("setAnnouncementBar")?.value.trim() || "",
          recruitmentOpen: Boolean(document.getElementById("setRecruitmentOpen")?.checked),
          updatedAt: serverTimestamp(),
          updatedBy: currentUser.email || "pengurus"
        },
        { merge: true }
      )
    );
    setGlobalStatus("Pengaturan kontak & informasi umum berhasil diperbarui.", "ok");
  } catch (err) {
    setGlobalStatus(`Gagal menyimpan pengaturan: ${err.message}`, "err");
  }
});

/* =========================================================
   6. LOGO MITRA BERGERAK (partners)
========================================================= */
document.getElementById("mitraForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!requireAuth()) return;

  const nameInput = document.getElementById("mitraName");
  const fileInputLogo = document.getElementById("mitraLogoFile");
  const name = nameInput?.value.trim() || "";
  const file = fileInputLogo?.files?.[0];

  if (!name || !file) {
    setGlobalStatus("Isi nama logo dan pilih file gambar terlebih dahulu.", "err");
    return;
  }

  const check = validateImageFile(file);
  if (check.valid === false || check.ok === false) {
    setGlobalStatus(check.reason || "File gambar tidak valid.", "err");
    return;
  }

  try {
    setGlobalStatus("Mengompres dan menyimpan logo...");
    const imageDataUrl = await compressLogoDataUrl(file);
    await withTimeout(
      addDoc(collection(db, "partners"), {
        name,
        image: imageDataUrl,
        createdAt: serverTimestamp()
      })
    );
    e.target.reset();
    setGlobalStatus(`Logo "${name}" berhasil ditambahkan ke barisan bergerak beranda.`, "ok");
    await loadMitraItems();
  } catch (err) {
    setGlobalStatus(`Gagal menyimpan logo: ${err.message}`, "err");
  }
});

async function loadMitraItems() {
  const container = document.getElementById("managedMitraList");
  if (!container) return;
  try {
    const q = query(collection(db, "partners"), orderBy("createdAt", "desc"));
    const snap = await getDocs(q);
    if (snap.empty) {
      container.innerHTML = `<p class="queue-empty">Belum ada logo mitra diunggah.</p>`;
      return;
    }
    container.innerHTML = snap.docs
      .map((d) => {
        const item = d.data();
        return `
          <div class="managed-card">
            <img src="${item.image}" alt="${escapeHtml(item.name)}" style="object-fit:contain;padding:12px;background:#ffffff;" />
            <div class="managed-card-body">
              <div class="managed-card-title">${escapeHtml(item.name)}</div>
              <button type="button" class="btn-remove" data-del-col="partners" data-del-id="${escapeHtml(d.id)}">Hapus</button>
            </div>
          </div>
        `;
      })
      .join("");
  } catch (_) {
    container.innerHTML = `<p class="queue-empty">Gagal memuat daftar logo mitra.</p>`;
  }
}

/* =========================================================
   HAPUS ITEM KOLEKSI & MUAT ULANG DATA
========================================================= */
document.addEventListener("click", async (e) => {
  const delBtn = e.target.closest("[data-del-col]");
  if (!delBtn) return;
  if (!requireAuth()) return;

  const colName = delBtn.getAttribute("data-del-col");
  const docId = delBtn.getAttribute("data-del-id");
  if (!colName || !docId) return;

  try {
    await withTimeout(deleteDoc(doc(db, colName, docId)));
    setGlobalStatus("Item berhasil dihapus.", "ok");
    if (colName === "gallery") await loadGalleryItems();
    if (colName === "achievements") await loadPrestasiItems();
    if (colName === "activities") await loadKegiatanItems();
    if (colName === "news") await loadBeritaItems();
    if (colName === "partners") await loadMitraItems();
  } catch (err) {
    setGlobalStatus(`Gagal menghapus item: ${err.message}`, "err");
  }
});

document.getElementById("refreshGalleryBtn")?.addEventListener("click", loadGalleryItems);
document.getElementById("refreshPrestasiBtn")?.addEventListener("click", loadPrestasiItems);
document.getElementById("refreshKegiatanBtn")?.addEventListener("click", loadKegiatanItems);
document.getElementById("refreshBeritaBtn")?.addEventListener("click", loadBeritaItems);
document.getElementById("refreshMitraBtn")?.addEventListener("click", loadMitraItems);

function loadAllManagedData() {
  loadGalleryItems();
  loadPrestasiItems();
  loadKegiatanItems();
  loadBeritaItems();
  loadGeneralSettings();
  loadMitraItems();
}

renderQueue();