const SESSION_KEY = "dimeUser";

const userLabel = document.getElementById("user-label");
const logoutBtn = document.getElementById("logout-btn");
const supportForm = document.getElementById("support-form");
const supportMsg = document.getElementById("support-msg");
const ticketsList = document.getElementById("tickets-list");
const refreshTickets = document.getElementById("refresh-tickets");
const photoInput = document.getElementById("photo-input");
const photoPreviewWrap = document.getElementById("photo-preview-wrap");
const photoPreview = document.getElementById("photo-preview");
const clearPhotoBtn = document.getElementById("clear-photo");

function getUser() {
  try {
    return JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null");
  } catch {
    return null;
  }
}

function requireAuth() {
  const user = getUser();
  if (!user?.email) {
    window.location.href = "/";
    return null;
  }
  userLabel.textContent = `${user.username} · ${user.email}`;
  return user;
}

function setMsg(el, text, type) {
  el.textContent = text || "";
  el.classList.remove("ok", "err");
  if (type) el.classList.add(type);
}

function setLoading(form, loading) {
  const btn = form.querySelector('button[type="submit"]');
  if (btn) {
    btn.disabled = loading;
    btn.dataset.label ??= btn.textContent;
    btn.textContent = loading ? "Please wait…" : btn.dataset.label;
  }
}

function formatTime(iso) {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

function clearPhoto() {
  photoInput.value = "";
  photoPreview.removeAttribute("src");
  photoPreviewWrap.classList.add("hidden");
}

function showPhotoPreview(file) {
  if (!file) {
    clearPhoto();
    return;
  }

  const url = URL.createObjectURL(file);
  photoPreview.src = url;
  photoPreviewWrap.classList.remove("hidden");
  photoPreview.onload = () => URL.revokeObjectURL(url);
}

async function loadTickets(email) {
  try {
    const res = await fetch(`/api/support?email=${encodeURIComponent(email)}`);
    const data = await res.json();
    if (!data.ok) {
      ticketsList.innerHTML = `<p class="empty err">Could not load requests.</p>`;
      return;
    }

    if (!data.tickets.length) {
      ticketsList.innerHTML = `<p class="empty">No support requests yet.</p>`;
      return;
    }

    ticketsList.innerHTML = data.tickets
      .map(
        (t) => `
        <article class="ticket">
          <div class="ticket-top">
            <strong>${escapeHtml(t.subject)}</strong>
            <span class="ticket-meta">${escapeHtml(t.category)} · ${formatTime(t.createdAt)}</span>
          </div>
          <p>${escapeHtml(t.message)}</p>
          ${
            t.photoUrl
              ? `<a class="ticket-photo-link" href="${escapeHtml(t.photoUrl)}" target="_blank" rel="noopener">
                   <img class="ticket-photo" src="${escapeHtml(t.photoUrl)}" alt="Attached photo for ${escapeHtml(t.subject)}" />
                 </a>`
              : ""
          }
          <p class="ticket-id">#${escapeHtml(t.id)} · ${escapeHtml(t.status)}</p>
        </article>
      `
      )
      .join("");
  } catch {
    ticketsList.innerHTML = `<p class="empty err">Network error loading requests.</p>`;
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const user = requireAuth();
if (user) {
  loadTickets(user.email);

  logoutBtn.addEventListener("click", () => {
    sessionStorage.removeItem(SESSION_KEY);
    window.location.href = "/";
  });

  refreshTickets.addEventListener("click", () => loadTickets(user.email));

  photoInput.addEventListener("change", () => {
    const file = photoInput.files?.[0];
    if (!file) {
      clearPhoto();
      return;
    }
    if (!file.type.startsWith("image/")) {
      setMsg(supportMsg, "Please choose an image file.", "err");
      clearPhoto();
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setMsg(supportMsg, "Photo must be 5MB or smaller.", "err");
      clearPhoto();
      return;
    }
    setMsg(supportMsg, "");
    showPhotoPreview(file);
  });

  clearPhotoBtn.addEventListener("click", () => {
    clearPhoto();
    setMsg(supportMsg, "");
  });

  supportForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    setMsg(supportMsg, "");
    setLoading(supportForm, true);

    const form = new FormData(supportForm);
    form.set("email", user.email);
    form.set("username", user.username);

    try {
      const res = await fetch("/api/support", {
        method: "POST",
        body: form,
      });
      const data = await res.json().catch(() => ({}));

      if (data.ok) {
        const mailed = data.mailedTo ? ` Email sent to ${data.mailedTo}.` : "";
        setMsg(
          supportMsg,
          data.message || `Support request submitted.${mailed}`,
          "ok"
        );
        supportForm.reset();
        clearPhoto();
        loadTickets(user.email);
      } else {
        setMsg(supportMsg, data.message || "Could not submit request.", "err");
      }
    } catch {
      setMsg(supportMsg, "Network error. Is the server running?", "err");
    } finally {
      setLoading(supportForm, false);
    }
  });
}
