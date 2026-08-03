# Dime Mail Testing

Small app for testing **register → login → support email** and **forgot password → OTP → reset**, using the [Dime Mail Client Mailbox API](https://mail.dime.rw).

## Flow

1. **Register** with username, email, and password
2. **Login** with email (or username) + password
3. **Support** → submit a request (optional photo) → emailed via Dime Mail
4. **Forgot password?** → OTP sent via Dime Mail → verify → set a new password

Users must register first. OTPs and support submissions only work for registered accounts.

## Setup

```bash
npm install
copy .env.example .env
```

Set your API key in `.env`:

```
DIME_API_KEY=dm_live_YOUR_KEY
```

Optional: set `SUPPORT_TO_EMAIL` to route tickets to a dedicated inbox. If unset, the ticket email goes to the submitter.

## Run

```bash
npm start
```

Open http://localhost:3000

Mail is sent server-side with:

```http
POST https://mail.dime.rw/api/v1/messages
Authorization: Bearer <DIME_API_KEY>
Content-Type: application/json
Idempotency-Key: …
```

- OTP: `Idempotency-Key: otp-reset-<email>-<expiresAt>`
- Support ticket: `Idempotency-Key: support-<ticketId>` (photo attached as base64 when present)

OTP codes are also printed in the server console for local testing.
