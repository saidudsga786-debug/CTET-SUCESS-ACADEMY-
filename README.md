# PrepPath CTET — production starter

This project is a full-stack starter for a CTET PYQ practice website. It includes:
- Student email/password sign-up and sign-in (Supabase Auth)
- Year/session/Paper I/Paper II question-bank catalogue
- Free and premium question-set access enforced by the server
- Admin-only question-set publishing and deletion API
- Official question-paper and final-answer-key references
- Server-side answer checking and saved attempt history
- Razorpay order creation and server-side signature verification
- PostgreSQL schema and row-level security starter policies

## Important status

This is a deployable starter, **not a hosted live service**. It needs your Supabase project, server environment variables, payment-gateway credentials, domain, deployment and testing. The sample UI uses browser prompts for the question flow; replace it with a polished React/Vue quiz interface before a public launch if desired.

## Setup

1. Install Node.js 20 or later.
2. Create a Supabase project.
3. In Supabase SQL Editor, run `supabase/schema.sql`.
4. Copy `.env.example` to `.env` and fill in the Supabase URL, anon key and service-role key. Never expose the service-role key in browser code.
5. In `public/index.html`, replace `REPLACE_WITH_SUPABASE_URL` and `REPLACE_WITH_SUPABASE_ANON_KEY`.
6. Install and run:
   ```bash
   npm install
   npm run dev
   ```
7. Open `http://localhost:3000`.
8. Create an account. In Supabase SQL Editor, promote the intended administrator:
   ```sql
   update public.profiles set role='admin'
   where id='PASTE_AUTH_USER_UUID_HERE';
   ```
9. Configure Razorpay test credentials in `.env`. Test checkout first. Use live payment credentials only after an adult/registered organization has completed the provider's required onboarding and compliance checks.
10. Deploy the Node server and database using HTTPS. Set `APP_URL`, configure allowed origins, backups, monitoring and a privacy policy/terms/refund policy.

## Question JSON format

Each question must have exactly four options. `answer` is a zero-based option index:
- 0 = A
- 1 = B
- 2 = C
- 3 = D

```json
[
  {
    "q": "Question text",
    "options": ["Option A", "Option B", "Option C", "Option D"],
    "answer": 1,
    "explanation": "Why option B is correct."
  }
]
```

## Security and launch checklist

- Keep `.env` out of Git and never publish the Supabase service-role key or Razorpay secret.
- Keep admin role changes restricted to a trusted adult/organization administrator.
- Enable Supabase email confirmation, strong password policy and abuse monitoring.
- Configure CORS, HTTPS, request logging, backups, privacy policy, terms, refund policy and support contact.
- Verify Razorpay payment webhooks and reconcile payments server-side before production. The sample verifies checkout signatures; add webhook handling and idempotency before accepting real payments.
- Add an explicit source record for every answer key (exam date, paper, set/code, final-key status). Check every answer against the official final key before publishing.
- Obtain permission or follow the applicable terms before republishing full question papers. Linking to official CBSE/CTET documents is safer than copying files without checking rights.
- Have an adult/registered organization own and operate payment accounts where provider rules or local law require it. Do not use a minor's personal account for payment-gateway onboarding.
