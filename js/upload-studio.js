// js/upload-studio.js
import {
  db,
  collection,
  getDocs,
  addDoc,
  deleteDoc,
  doc,
  query,
  orderBy,
  serverTimestamp
} from "./firebase-config.js";
import { validateImageFile, compressImageFile } from "./image-compressor.js";
import { parseVideoSource } from "./video-parser.js";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function createGalleryQueueManager() {
  let queue = [];

  function renderQueue() {
    const queueList = document.getElementById("queueList");
    const queueCount = document.getElementById("queueCount");
    if (queueCount) queueCount.textContent = String(queue.length);
    if (!queueList) return;

    if (queue.length === 0) {
      queueList.innerHTML = `<p class="queue-empty">Belum ada foto atau video dalam antrean.</p>`;
      return;
    }

    queueList.innerHTML = queue
      .map(
        (item, idx) => `
          <div class="queue-item" style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 12px;border:1px solid #e2e8f0;border-radius:10px;background:#fff;">
            <div style="min-width:0;">
              <strong style="font-size:0.82rem;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(item.name)}</strong>
              <span style="font-size:0.74rem;color:#64748b;">
                ${item.kind === "video" ? `Video (${escapeHtml(item.provider)})` : `Foto (${Math.max(1, Math.round((item.file?.size || 0) / 1024))} KB • siap kompres)`}
              </span>
            </div>
            <button type="button" class="btn btn-ghost btn-xs" data-remove-queue="${idx}">Batal</button>
          </div>
        `
      )
      .join("");

    queueList.querySelectorAll("[data-remove-queue]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const index = Number(btn.getAttribute("data-remove-queue"));
        if (!Number.isNaN(index)) {
          queue.splice(index, 1);
          renderQueue();
        }
      });
    });
  }

  function addFiles(files) {
    for (const file of Array.from(files || [])) {
      const check = validateImageFile(file);
      if (!check.ok) {
        alert(check.reason);
        continue;
      }
      queue.push({
        kind: "photo",
        file,
        name: file.name
      });
    }
    renderQueue();
  }

  function addVideoFromUrl(rawUrl) {
    const parsed = parseVideoSource(rawUrl);
    if (!parsed.watchUrl) {
      alert("Masukkan tautan video YouTube, YouTube Shorts, atau Google Drive yang valid.");
      return false;
    }
    queue.push({
      kind: "video",
      provider: parsed.provider,
      name: parsed.watchUrl,
      url: parsed.watchUrl,
      embedUrl: parsed.embedUrl
    });
    renderQueue();
    return true;
  }

  function clearQueue() {
    queue = [];
    renderQueue();
  }

  function getItems() {
    return queue.slice();
  }

  return {
    renderQueue,
    addFiles,
    addVideoFromUrl,
    clearQueue,
    getItems
  };
}

export function initUploadStudioUI(queueManager) {
  const modeTabs = document.querySelectorAll(".mode-tab");
  const photoPane = document.getElementById("photoModePane");
  const videoPane = document.getElementById("videoModePane");
  const dropzone = document.getElementById("dropzone");
  const fileInput = document.getElementById("fileInput");
  const browseBtn = document.getElementById("browseBtn");
  const browseLink = document.getElementById("browseLink");
  const clearQueueBtn = document.getElementById("clearQueueBtn");
  const addVideoBtn = document.getElementById("addVideoQueueBtn");
  const videoUrlInput = document.getElementById("videoUrlInput");

  modeTabs.forEach((tab) => {
    if (tab.dataset.uploadBound) return;
    tab.dataset.uploadBound = "true";
    tab.addEventListener("click", () => {
      const mode = tab.getAttribute("data-mode");
      modeTabs.forEach((t) => t.classList.toggle("active", t === tab));
      if (photoPane) photoPane.style.display = mode === "photo" ? "" : "none";
      if (videoPane) videoPane.style.display = mode === "video" ? "" : "none";
    });
  });

  if (browseBtn && !browseBtn.dataset.uploadBound) {
    browseBtn.dataset.uploadBound = "true";
    browseBtn.addEventListener("click", () => fileInput?.click());
  }

  if (browseLink && !browseLink.dataset.uploadBound) {
    browseLink.dataset.uploadBound = "true";
    browseLink.addEventListener("click", () => fileInput?.click());
  }

  if (fileInput && !fileInput.dataset.uploadBound) {
    fileInput.dataset.uploadBound = "true";
    fileInput.addEventListener("change", () => {
      if (fileInput.files && fileInput.files.length > 0) {
        queueManager.addFiles(fileInput.files);
      }
      fileInput.value = "";
    });
  }

  if (dropzone && !dropzone.dataset.uploadBound) {
    dropzone.dataset.uploadBound = "true";
    ["dragenter", "dragover"].forEach((ev) => {
      dropzone.addEventListener(ev, (e) => {
        e.preventDefault();
        dropzone.classList.add("dragover");
      });
    });
    ["dragleave", "drop"].forEach((ev) => {
      dropzone.addEventListener(ev, (e) => {
        e.preventDefault();
        dropzone.classList.remove("dragover");
      });
    });
    dropzone.addEventListener("drop", (e) => {
      if (e.dataTransfer?.files) {
        queueManager.addFiles(e.dataTransfer.files);
      }
    });
  }

  if (addVideoBtn && !addVideoBtn.dataset.uploadBound) {
    addVideoBtn.dataset.uploadBound = "true";
    addVideoBtn.addEventListener("click", () => {
      const added = queueManager.addVideoFromUrl(videoUrlInput?.value || "");
      if (added && videoUrlInput) {
        videoUrlInput.value = "";
      }
    });
  }

  if (clearQueueBtn && !clearQueueBtn.dataset.uploadBound) {
    clearQueueBtn.dataset.uploadBound = "true";
    clearQueueBtn.addEventListener("click", () => queueManager.clearQueue());
  }

  queueManager.renderQueue();
}

export function initGalleryPublisher(queueManager, userEmail = "") {
  const publishForm = document.getElementById("publishForm");
  const resetSettingsBtn = document.getElementById("resetSettingsBtn");
  const refreshGalleryBtn = document.getElementById("refreshGalleryBtn");
  const managedGalleryList = document.getElementById("managedGalleryList");

  async function loadGallery() {
    if (!managedGalleryList) return;
    try {
      const q = query(collection(db, "gallery"), orderBy("createdAt", "desc"));
      const snap = await getDocs(q);

      if (snap.empty) {
        managedGalleryList.innerHTML = `<p class="queue-empty">Belum ada item galeri terpublikasi di Firestore.</p>`;
        return;
      }

      const cards = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        cards.push(`
          <div class="managed-card">
            ${
              d.kind === "video"
                ? `<div style="padding:12px;border-radius:10px;background:#f0f9ff;font-size:0.78rem;font-weight:700;word-break:break-all;">▶ ${escapeHtml(d.url || "")}</div>`
                : `<img src="${d.imageData || ""}" alt="${escapeHtml(d.title || "Galeri")}" style="width:100%;height:130px;object-fit:cover;border-radius:10px;" />`
            }
            <div style="margin-top:8px;">
              <strong style="font-size:0.84rem;display:block;">${escapeHtml(d.title || "Dokumentasi")}</strong>
              <span style="font-size:0.74rem;color:#64748b;">
                ${escapeHtml(d.category || "Latihan Rutin")} ${d.visible === false ? "• Disembunyikan" : "• Tampil"}
              </span>
            </div>
            <div style="margin-top:8px;text-align:right;">
              <button type="button" class="btn btn-ghost btn-xs" data-del-gallery="${docSnap.id}">Hapus</button>
            </div>
          </div>
        `);
      });

      managedGalleryList.innerHTML = cards.join("");
      managedGalleryList.querySelectorAll("[data-del-gallery]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const id = btn.getAttribute("data-del-gallery");
          if (!id) return;
          await deleteDoc(doc(db, "gallery", id));
          await loadGallery();
        });
      });
    } catch (err) {
      console.error("Gagal memuat galeri:", err);
      managedGalleryList.innerHTML = `<p class="queue-empty">Gagal memuat galeri. Periksa Firestore Rules.</p>`;
    }
  }

  if (resetSettingsBtn && !resetSettingsBtn.dataset.uploadBound) {
    resetSettingsBtn.dataset.uploadBound = "true";
    resetSettingsBtn.addEventListener("click", () => {
      publishForm?.reset();
      queueManager.clearQueue();
    });
  }

  if (publishForm && !publishForm.dataset.uploadBound) {
    publishForm.dataset.uploadBound = "true";
    publishForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const items = queueManager.getItems();
      if (items.length === 0) {
        alert("Tambahkan minimal satu foto atau video ke antrean terlebih dahulu.");
        return;
      }

      const category = document.getElementById("targetCategory")?.value || "Latihan Rutin";
      const baseTitle = (document.getElementById("batchTitle")?.value || "").trim();
      const caption = (document.getElementById("batchCaption")?.value || "").trim();
      const visible = Boolean(document.getElementById("publicVisible")?.checked);
      const publishBtn = document.getElementById("publishBtn");

      if (publishBtn) {
        publishBtn.disabled = true;
        publishBtn.textContent = "Mengunggah...";
      }

      try {
        for (const item of items) {
          const title = baseTitle || item.name.replace(/\.[^/.]+$/, "");
          if (item.kind === "video") {
            await addDoc(collection(db, "gallery"), {
              kind: "video",
              provider: item.provider,
              title,
              url: item.url,
              embedUrl: item.embedUrl,
              category,
              caption,
              visible,
              createdAt: serverTimestamp(),
              createdBy: userEmail
            });
          } else {
            const imageData = await compressImageFile(item.file);
            await addDoc(collection(db, "gallery"), {
              kind: "photo",
              title,
              imageData,
              category,
              caption,
              visible,
              createdAt: serverTimestamp(),
              createdBy: userEmail
            });
          }
        }

        queueManager.clearQueue();
        publishForm.reset();
        await loadGallery();
        alert("Item galeri berhasil disimpan ke Firestore.");
      } catch (err) {
        console.error("Gagal mengunggah galeri:", err);
        alert("Gagal mengunggah item galeri. Periksa status login dan Firestore Rules.");
      } finally {
        if (publishBtn) {
          publishBtn.disabled = false;
          publishBtn.textContent = "Upload ke Website Utama";
        }
      }
    });
  }

  if (refreshGalleryBtn && !refreshGalleryBtn.dataset.uploadBound) {
    refreshGalleryBtn.dataset.uploadBound = "true";
    refreshGalleryBtn.addEventListener("click", loadGallery);
  }

  return loadGallery();
}