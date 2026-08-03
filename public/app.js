const views = {
  register: document.getElementById("view-register"),
  login: document.getElementById("view-login"),
  forgot: document.getElementById("view-forgot"),
  otp: document.getElementById("view-otp"),
  reset: document.getElementById("view-reset"),
  result: document.getElementById("view-result"),
};

const registerForm = document.getElementById("register-form");
const loginForm = document.getElementById("login-form");
const forgotForm = document.getElementById("forgot-form");
const otpForm = document.getElementById("otp-form");
const resetForm = document.getElementById("reset-form");

const registerMsg = document.getElementById("register-msg");
const loginMsg = document.getElementById("login-msg");
const forgotMsg = document.getElementById("forgot-msg");
const forgotDebug = document.getElementById("forgot-debug");
const otpMsg = document.getElementById("otp-msg");
const resetMsg = document.getElementById("reset-msg");

function showView(name) {
  for (const [key, el] of Object.entries(views)) {
    el.classList.toggle("hidden", key !== name);
  }
}

function setMsg(el, text, type) {
  el.textContent = text || "";
  el.classList.remove("ok", "err");
  if (type) el.classList.add(type);
}

function clearMsg(...els) {
  for (const el of els) setMsg(el, "");
}

function setLoading(form, loading) {
  const btn = form.querySelector('button[type="submit"]');
  if (btn) {
    btn.disabled = loading;
    btn.dataset.label ??= btn.textContent;
    btn.textContent = loading ? "Please wait…" : btn.dataset.label;
  }
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

document.querySelectorAll("[data-go]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const target = btn.getAttribute("data-go");
    clearMsg(registerMsg, loginMsg, forgotMsg, otpMsg, resetMsg);
    forgotDebug.classList.add("hidden");
    forgotDebug.innerHTML = "";
    showView(target);
  });
});

registerForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  setMsg(registerMsg, "");
  setLoading(registerForm, true);

  const form = new FormData(registerForm);
  const username = String(form.get("username") || "").trim();
  const email = String(form.get("email") || "").trim();
  const password = String(form.get("password") || "");

  try {
    const { data } = await postJson("/api/register", { username, email, password });
    if (data.ok) {
      setMsg(registerMsg, data.message, "ok");
      loginForm.login.value = email;
      setTimeout(() => {
        setMsg(loginMsg, "Account created. Sign in to continue.", "ok");
        showView("login");
      }, 600);
    } else {
      setMsg(registerMsg, data.message || "Registration failed.", "err");
    }
  } catch {
    setMsg(registerMsg, "Network error. Is the server running?", "err");
  } finally {
    setLoading(registerForm, false);
  }
});

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  setMsg(loginMsg, "");
  setLoading(loginForm, true);

  const form = new FormData(loginForm);
  const login = String(form.get("login") || "").trim();
  const password = String(form.get("password") || "");

  try {
    const { data } = await postJson("/api/login", { login, password });
    if (data.ok) {
      sessionStorage.setItem(
        "dimeUser",
        JSON.stringify({
          username: data.user.username,
          email: data.user.email,
        })
      );
      setMsg(loginMsg, "Login successful. Redirecting…", "ok");
      window.location.href = "/support.html";
      return;
    }
    setMsg(loginMsg, data.message || "Login failed.", "err");
  } catch {
    setMsg(loginMsg, "Network error. Is the server running?", "err");
  } finally {
    setLoading(loginForm, false);
  }
});

forgotForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  setMsg(forgotMsg, "");
  forgotDebug.classList.add("hidden");
  forgotDebug.innerHTML = "";
  setLoading(forgotForm, true);

  const form = new FormData(forgotForm);
  const email = String(form.get("email") || "").trim();

  try {
    const { data } = await postJson("/api/forgot-password", { email });
    if (data.ok) {
      setMsg(forgotMsg, data.message, "ok");
      otpForm.email.value = email;

      if (data.debug) {
        const bits = [];
        if (data.debug.maskedEmail) {
          bits.push(`OTP sent via Dime Mail to: <strong>${data.debug.maskedEmail}</strong>`);
        }
        bits.push("Also check the server console for the OTP.");
        forgotDebug.innerHTML = bits.join("<br>");
        forgotDebug.classList.remove("hidden");
      }

      setTimeout(() => {
        setMsg(otpMsg, "");
        showView("otp");
      }, 700);
    } else {
      setMsg(forgotMsg, data.message || "Could not send OTP.", "err");
    }
  } catch {
    setMsg(forgotMsg, "Network error. Is the server running?", "err");
  } finally {
    setLoading(forgotForm, false);
  }
});

otpForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  setMsg(otpMsg, "");
  setLoading(otpForm, true);

  const form = new FormData(otpForm);
  const email = String(form.get("email") || "").trim();
  const otp = String(form.get("otp") || "").trim();

  try {
    const { data } = await postJson("/api/verify-otp", { email, otp });
    if (data.ok) {
      resetForm.resetToken.value = data.resetToken;
      setMsg(resetMsg, "");
      showView("reset");
    } else {
      setMsg(otpMsg, data.message || "Verification failed.", "err");
    }
  } catch {
    setMsg(otpMsg, "Network error. Is the server running?", "err");
  } finally {
    setLoading(otpForm, false);
  }
});

resetForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  setMsg(resetMsg, "");
  setLoading(resetForm, true);

  const form = new FormData(resetForm);
  const resetToken = String(form.get("resetToken") || "").trim();
  const password = String(form.get("password") || "");
  const confirm = String(form.get("confirm") || "");

  if (password !== confirm) {
    setMsg(resetMsg, "Passwords do not match.", "err");
    setLoading(resetForm, false);
    return;
  }

  try {
    const { data } = await postJson("/api/reset-password", { resetToken, password });
    if (data.ok) {
      showView("result");
    } else {
      setMsg(resetMsg, data.message || "Could not reset password.", "err");
    }
  } catch {
    setMsg(resetMsg, "Network error. Is the server running?", "err");
  } finally {
    setLoading(resetForm, false);
  }
});
