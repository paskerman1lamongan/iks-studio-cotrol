// js/control-pendukung.js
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

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function initPendukungControl(listEl, formEl, refreshBtn, userEmail = "") {
  const nameInput = document.getElementById("mitraName");
  const fileInput = document.getElementById("mitraLogoFile");

  async function renderList() {
    if (!listEl) return;
    listEl.innerHTML = `<p class="queue-empty">Memuat data pendukung...</p>`;

    try {
      const q = query(collection(db, "pendukung"), orderBy("createdAt", "desc"));
      const snap = await getDocs(q);

      if (snap.empty) {
        listEl.innerHTML = `<p class="queue-empty">Belum ada logo pendukung tersimpan di Firestore.</p>`;
        return;
      }

      const cards = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        cards.push(`
          <div class="managed-card">
            ${
              d.imageData
                ? `<img src="${d.imageData}" alt="${escapeHtml(d.name || "Pendukung")}" style="width:100%;height:96px;object-fit:contain;background:#f8fafc;border-radius:10px;padding:8px;" />`
                : `<div style="height:96px;display:flex;align-items:center;justify-content:center;background:#f0f9ff;border-radius:10px;font-weight:800;color:#0369a1;">${escapeHtml(d.code || "IKS")}</div>`
            }
            <div style="margin-top:8px;display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <strong style="font-size:0.84rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(d.name || "Pendukung")}</strong>
              <button type="button" class="btn btn-ghost btn-xs" data-del-pendukung="${docSnap.id}">Hapus</button>
            </div>
          </div>
        `);
      });

      listEl.innerHTML = cards.join("");
      listEl.querySelectorAll("[data-del-pendukung]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const id = btn.getAttribute("data-del-pendukung");
          if (!id) return;
          await deleteDoc(doc(db, "pendukung", id));
          await renderList();
        });
      });
    } catch (err) {
      console.error("Gagal memuat pendukung:", err);
      listEl.innerHTML = `<p class="queue-empty">Gagal memuat data pendukung. Periksa Firestore Rules.</p>`;
    }
  }

  if (formEl && !formEl.dataset.bound) {
    formEl.dataset.bound = "true";
    formEl.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = (nameInput?.value || "").trim();
      const file = fileInput?.files && fileInput.files[0];
      if (!name || !file) return;

      const check = validateImageFile(file);
      if (!check.ok) {
        alert(check.reason);
        return;
      }

      const submitBtn = formEl.querySelector('button[type="submit"]');
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Menyimpan...";
      }

      try {
        const imageData = await compressImageFile(file, 420, 0.82);
        const code =
          name
            .split(/\s+/)
            .map((w) => w[0] || "")
            .join("")
            .toUpperCase()
            .slice(0, 4) || "IKS";

        await addDoc(collection(db, "pendukung"), {
          code,
          name,
          imageData,
          createdAt: serverTimestamp(),
          createdBy: userEmail
        });

        formEl.reset();
        await renderList();
        alert("Logo pendukung berhasil disimpan ke Firestore.");
      } catch (err) {
        console.error(err);
        alert("Gagal menyimpan logo pendukung.");
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = "Simpan & Tampilkan";
        }
      }
    });
  }

  if (refreshBtn && !refreshBtn.dataset.bound) {
    refreshBtn.dataset.bound = "true";
    refreshBtn.addEventListener("click", renderList);
  }

  return renderList();
}