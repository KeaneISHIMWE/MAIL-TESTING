require("dotenv").config();
const fs = require("fs");
const path = require("path");
const express = require("express");
const cors = require("cors");
const multer = require("multer");

const app = express();
const PORT = process.env.PORT || 3000;
const DIME_API_URL = process.env.DIME_API_URL || "https://mail.dime.rw/api/v1/messages";
const DIME_API_KEY = process.env.DIME_API_KEY || "";
/** Optional inbox that receives support tickets. Defaults to the submitter's email. */
const SUPPORT_TO_EMAIL = String(process.env.SUPPORT_TO_EMAIL || "").trim().toLowerCase();
const uploadsDir = path.join(__dirname, "uploads");

if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsDir),
  filename: (_req, file, cb) => {
    const safe = String(file.originalname || "photo")
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .slice(0, 80);
    cb(null, `${Date.now()}-${safe}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!file.mimetype.startsWith("image/")) {
      cb(new Error("Only image uploads are allowed."));
      return;
    }
    cb(null, true);
  },
});

/** @type {Map<string, { username: string, email: string, password: string, createdAt: string }>} */
const usersByEmail = new Map();

/** @type {Map<string, { otp: string, expiresAt: number, attempts: number, resetToken: string | null }>} */
const otpStore = new Map();

/** Short-lived tokens after OTP verify, used to set a new password */
/** @type {Map<string, { email: string, expiresAt: number }>} */
const resetTokens = new Map();

/** @type {Array<{ id: string, email: string, username: string, subject: string, category: string, message: string, photoUrl: string | null, status: string, createdAt: string }>} */
const supportTickets = [];

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));
app.use("/uploads", express.static(uploadsDir));

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function generateOtp() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function generateToken() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

function findUserByLogin(login) {
  const value = String(login || "").trim().toLowerCase();
  if (!value) return null;

  if (usersByEmail.has(value)) {
    return usersByEmail.get(value);
  }

  for (const user of usersByEmail.values()) {
    if (user.username.toLowerCase() === value) return user;
  }
  return null;
}

function maskEmail(email) {
  const [local, domain] = email.split("@");
  if (!local || !domain) return "***";
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${"*".repeat(Math.max(3, local.length - 2))}@${domain}`;
}

function truncateSubject(subject) {
  const value = String(subject || "").trim();
  return value.length <= 150 ? value : `${value.slice(0, 147)}...`;
}

/**
 * Send email via Dime Mail API: POST /api/v1/messages
 * @param {{
 *   to: string,
 *   cc?: string,
 *   bcc?: string,
 *   subject: string,
 *   text?: string,
 *   html?: string,
 *   attachments?: Array<{ filename: string, type: string, content: string }>,
 *   idempotencyKey?: string
 * }} opts
 */
async function sendDimeMessage({ to, cc, bcc, subject, text, html, attachments, idempotencyKey }) {
  if (!DIME_API_KEY) {
    throw new Error("DIME_API_KEY is not set. Add it to your .env file.");
  }

  if (!to || (!text && !html)) {
    throw new Error("Dime Mail send requires `to` and a body (`text` and/or `html`).");
  }

  const payload = {
    to,
    subject: truncateSubject(subject),
  };
  if (text) payload.text = text;
  if (html) payload.html = html;
  if (cc) payload.cc = cc;
  if (bcc) payload.bcc = bcc;
  if (attachments?.length) payload.attachments = attachments.slice(0, 5);

  const response = await fetch(DIME_API_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${DIME_API_KEY}`,
      "Content-Type": "application/json",
      "Idempotency-Key":
        idempotencyKey || `msg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    },
    body: JSON.stringify(payload),
  });

  const bodyText = await response.text();
  let data = null;
  try {
    data = bodyText ? JSON.parse(bodyText) : null;
  } catch {
    data = { raw: bodyText };
  }

  if (!response.ok) {
    const detail =
      (data && (data.error || data.message || data.detail)) ||
      bodyText ||
      response.statusText;
    const code = data && data.code ? ` (${data.code})` : "";
    const err = new Error(`Dime Mail API ${response.status}${code}: ${detail}`);
    err.status = response.status;
    err.data = data;
    throw err;
  }

  return data;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Build attachment payload from a multer file (base64).
 * @param {Express.Multer.File | undefined} file
 */
function attachmentFromUpload(file) {
  if (!file) return null;
  return {
    filename: file.originalname || file.filename || "attachment",
    type: file.mimetype || "application/octet-stream",
    content: fs.readFileSync(file.path).toString("base64"),
  };
}

app.post("/api/register", (req, res) => {
  const username = String(req.body?.username || "").trim();
  const email = normalizeEmail(req.body?.email);
  const password = String(req.body?.password || "");

  if (!username || !email || !password) {
    return res.status(400).json({ ok: false, message: "Username, email, and password are required." });
  }

  if (!isValidEmail(email)) {
    return res.status(400).json({ ok: false, message: "Please enter a valid email address." });
  }

  if (password.length < 6) {
    return res.status(400).json({ ok: false, message: "Password must be at least 6 characters." });
  }

  if (usersByEmail.has(email)) {
    return res.status(409).json({ ok: false, message: "An account with this email already exists." });
  }

  for (const user of usersByEmail.values()) {
    if (user.username.toLowerCase() === username.toLowerCase()) {
      return res.status(409).json({ ok: false, message: "That username is already taken." });
    }
  }

  usersByEmail.set(email, {
    username,
    email,
    password,
    createdAt: new Date().toISOString(),
  });
  console.log(`[auth] Registered: ${username} <${email}>`);

  return res.status(201).json({
    ok: true,
    message: "Account created. You can sign in now.",
    user: { username, email },
  });
});

app.get("/api/db", (_req, res) => {
  const users = Array.from(usersByEmail.values()).map((u) => ({
    username: u.username,
    email: u.email,
    password: u.password,
    createdAt: u.createdAt || null,
  }));

  const otps = Array.from(otpStore.entries()).map(([email, entry]) => ({
    email,
    otp: entry.otp,
    attempts: entry.attempts,
    expiresAt: new Date(entry.expiresAt).toISOString(),
    expired: Date.now() > entry.expiresAt,
  }));

  const tokens = Array.from(resetTokens.entries()).map(([token, entry]) => ({
    token,
    email: entry.email,
    expiresAt: new Date(entry.expiresAt).toISOString(),
    expired: Date.now() > entry.expiresAt,
  }));

  return res.json({
    ok: true,
    storage: "in-memory",
    counts: {
      users: users.length,
      otps: otps.length,
      resetTokens: tokens.length,
    },
    users,
    otps,
    resetTokens: tokens,
  });
});

app.post("/api/login", (req, res) => {
  const { login, password } = req.body || {};

  if (!login || !password) {
    return res.status(400).json({ ok: false, message: "Email/username and password are required." });
  }

  const user = findUserByLogin(login);
  if (!user || user.password !== password) {
    return res.status(401).json({ ok: false, message: "Invalid credentials." });
  }

  return res.json({
    ok: true,
    message: "Login successful.",
    user: { username: user.username, email: user.email },
  });
});

app.post("/api/forgot-password", async (req, res) => {
  const email = normalizeEmail(req.body?.email);

  if (!email) {
    return res.status(400).json({ ok: false, message: "Email is required." });
  }

  if (!isValidEmail(email)) {
    return res.status(400).json({ ok: false, message: "Please enter a valid email address." });
  }

  const user = usersByEmail.get(email);

  // Same generic response whether registered or not
  if (!user) {
    return res.json({
      ok: true,
      message: "If that email is registered, an OTP was sent.",
    });
  }

  const otp = generateOtp();
  const expiresAt = Date.now() + 10 * 60 * 1000;
  otpStore.set(email, { otp, expiresAt, attempts: 0, resetToken: null });

  try {
    const text = `Hi ${user.username},\n\nYour OTP to reset your password is: ${otp}\n\nThis code expires in 10 minutes.\n\n— Dime Mail Testing`;

    const result = await sendDimeMessage({
      to: user.email,
      subject: "Your verification code",
      text,
      idempotencyKey: `otp-reset-${user.email}-${expiresAt}`,
    });

    console.log(`[mail] Password OTP for "${user.username}" → ${user.email}: ${otp}`);
    if (result) {
      console.log(`[mail] Dime response:`, result);
    }

    return res.json({
      ok: true,
      message: "If that email is registered, an OTP was sent.",
      debug: {
        maskedEmail: maskEmail(user.email),
        provider: "dime",
        otpInConsole: true,
      },
    });
  } catch (err) {
    console.error("[mail] Failed to send OTP via Dime Mail:", err.message || err);
    return res.status(500).json({
      ok: false,
      message: "Could not send OTP email. Check server logs / DIME_API_KEY.",
    });
  }
});

app.post("/api/verify-otp", (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const otp = String(req.body?.otp || "").trim();

  if (!email || !otp) {
    return res.status(400).json({ ok: false, message: "Email and OTP are required." });
  }

  const entry = otpStore.get(email);
  const user = usersByEmail.get(email);

  if (!entry || !user) {
    return res.status(400).json({ ok: false, message: "Invalid or expired OTP." });
  }

  if (Date.now() > entry.expiresAt) {
    otpStore.delete(email);
    return res.status(400).json({ ok: false, message: "OTP has expired. Request a new one." });
  }

  entry.attempts += 1;
  if (entry.attempts > 5) {
    otpStore.delete(email);
    return res.status(429).json({ ok: false, message: "Too many attempts. Request a new OTP." });
  }

  if (otp !== entry.otp) {
    return res.status(400).json({ ok: false, message: "Incorrect OTP." });
  }

  const resetToken = generateToken();
  entry.resetToken = resetToken;
  resetTokens.set(resetToken, { email, expiresAt: Date.now() + 10 * 60 * 1000 });
  otpStore.delete(email);

  return res.json({
    ok: true,
    message: "OTP verified. You can set a new password.",
    resetToken,
  });
});

app.post("/api/reset-password", (req, res) => {
  const resetToken = String(req.body?.resetToken || "").trim();
  const password = String(req.body?.password || "");

  if (!resetToken || !password) {
    return res.status(400).json({ ok: false, message: "Reset token and new password are required." });
  }

  if (password.length < 6) {
    return res.status(400).json({ ok: false, message: "Password must be at least 6 characters." });
  }

  const tokenEntry = resetTokens.get(resetToken);
  if (!tokenEntry) {
    return res.status(400).json({ ok: false, message: "Invalid or expired reset session. Request a new OTP." });
  }

  if (Date.now() > tokenEntry.expiresAt) {
    resetTokens.delete(resetToken);
    return res.status(400).json({ ok: false, message: "Reset session expired. Request a new OTP." });
  }

  const user = usersByEmail.get(tokenEntry.email);
  if (!user) {
    resetTokens.delete(resetToken);
    return res.status(400).json({ ok: false, message: "Account not found." });
  }

  user.password = password;
  resetTokens.delete(resetToken);
  console.log(`[auth] Password reset for ${user.email}`);

  return res.json({
    ok: true,
    message: "Password updated. You can sign in with your new password.",
  });
});

app.post("/api/support", (req, res) => {
  upload.single("photo")(req, res, async (err) => {
    if (err) {
      const message =
        err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE"
          ? "Photo must be 5MB or smaller."
          : err.message || "Could not upload photo.";
      return res.status(400).json({ ok: false, message });
    }

    const email = normalizeEmail(req.body?.email);
    const username = String(req.body?.username || "").trim();
    const subject = String(req.body?.subject || "").trim();
    const category = String(req.body?.category || "general").trim();
    const message = String(req.body?.message || "").trim();

    if (!email || !subject || !message) {
      return res.status(400).json({ ok: false, message: "Email, subject, and message are required." });
    }

    if (!isValidEmail(email)) {
      return res.status(400).json({ ok: false, message: "Please enter a valid email address." });
    }

    if (!usersByEmail.has(email)) {
      return res.status(401).json({ ok: false, message: "Please sign in with a registered account." });
    }

    const ticket = {
      id: `SUP-${String(supportTickets.length + 1).padStart(4, "0")}`,
      email,
      username: username || usersByEmail.get(email).username,
      subject,
      category,
      message,
      photoUrl: req.file ? `/uploads/${req.file.filename}` : null,
      status: "open",
      createdAt: new Date().toISOString(),
      mailId: null,
    };

    const notifyTarget = SUPPORT_TO_EMAIL || email;
    const attachment = attachmentFromUpload(req.file);
    const attachments = attachment ? [attachment] : undefined;

    const ticketText = [
      `Support ticket ${ticket.id}`,
      "",
      `From: ${ticket.username} <${ticket.email}>`,
      `Category: ${ticket.category}`,
      `Subject: ${ticket.subject}`,
      `Submitted: ${ticket.createdAt}`,
      "",
      "Message:",
      ticket.message,
      "",
      ticket.photoUrl ? `Photo attached: ${attachment?.filename || "yes"}` : "Photo: none",
      "",
      "— Dime Mail Testing",
    ].join("\n");

    const ticketHtml = `
      <h2>Support ticket ${escapeHtml(ticket.id)}</h2>
      <p><strong>From:</strong> ${escapeHtml(ticket.username)} &lt;${escapeHtml(ticket.email)}&gt;<br/>
      <strong>Category:</strong> ${escapeHtml(ticket.category)}<br/>
      <strong>Subject:</strong> ${escapeHtml(ticket.subject)}<br/>
      <strong>Submitted:</strong> ${escapeHtml(ticket.createdAt)}</p>
      <p><strong>Message</strong></p>
      <p>${escapeHtml(ticket.message).replaceAll("\n", "<br/>")}</p>
      <p>${ticket.photoUrl ? "A photo is attached to this email." : "No photo attached."}</p>
      <p>— Dime Mail Testing</p>
    `.trim();

    try {
      const result = await sendDimeMessage({
        to: notifyTarget,
        subject: `${ticket.id}: ${ticket.subject}`,
        text: ticketText,
        html: ticketHtml,
        attachments,
        idempotencyKey: `support-${ticket.id}`,
      });

      ticket.mailId = result?.id || null;
      console.log(
        `[support] ${ticket.id} from ${ticket.email}: ${ticket.subject}` +
          ` → mailed to ${notifyTarget}` +
          (ticket.mailId ? ` (eml: ${ticket.mailId})` : "") +
          (ticket.photoUrl ? ` (photo: ${ticket.photoUrl})` : "")
      );

      // Confirmation to the submitter when tickets go to a separate inbox
      if (SUPPORT_TO_EMAIL && SUPPORT_TO_EMAIL !== email) {
        await sendDimeMessage({
          to: email,
          subject: `We received your request (${ticket.id})`,
          text: [
            `Hi ${ticket.username},`,
            "",
            `We received your support request ${ticket.id}.`,
            `Subject: ${ticket.subject}`,
            `Category: ${ticket.category}`,
            "",
            "We'll follow up at this email address.",
            "",
            "— Dime Mail Testing",
          ].join("\n"),
          html: `
            <p>Hi ${escapeHtml(ticket.username)},</p>
            <p>We received your support request <strong>${escapeHtml(ticket.id)}</strong>.</p>
            <p><strong>Subject:</strong> ${escapeHtml(ticket.subject)}<br/>
            <strong>Category:</strong> ${escapeHtml(ticket.category)}</p>
            <p>We'll follow up at this email address.</p>
            <p>— Dime Mail Testing</p>
          `.trim(),
          idempotencyKey: `support-ack-${ticket.id}`,
        });
      }

      supportTickets.unshift(ticket);

      return res.status(201).json({
        ok: true,
        message: "Support request submitted and emailed via Dime Mail.",
        ticket,
        mailedTo: notifyTarget,
      });
    } catch (mailErr) {
      console.error("[support] Failed to send via Dime Mail:", mailErr.message || mailErr);
      return res.status(500).json({
        ok: false,
        message: "Could not send support email. Check server logs / DIME_API_KEY.",
      });
    }
  });
});

app.get("/api/support", (req, res) => {
  const email = normalizeEmail(req.query?.email);
  if (!email) {
    return res.status(400).json({ ok: false, message: "Email is required." });
  }

  const tickets = supportTickets.filter((t) => t.email === email);
  return res.json({ ok: true, tickets });
});

app.listen(PORT, () => {
  console.log(`\nDime Mail Testing → http://localhost:${PORT}`);
  console.log("Flow: Register → Login → Support page | Forgot password → OTP → Reset\n");
});
