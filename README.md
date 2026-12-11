# Roofing Operations Capstone

> This repository is a sanitized portfolio version of a capstone project originally developed for a roofing materials business. Confidential business information and production infrastructure details have been removed. Screenshots and sample records use fictional data.

A roofing operations app for material estimates, quotations, inventory, and point-of-sale payments. It uses Next.js, Prisma, and Supabase Auth and Postgres.

## Screenshots

### Dashboard

![Dashboard with daily sales, the quotation workflow, outstanding balances, and recent transactions](docs/screenshots/dashboard.png)

<details>
<summary>Estimator, quotations, inventory, point of sale, and analytics</summary>

### Project Estimator

![Roofing measurements, product selection, and a calculated estimate total](docs/screenshots/estimator.png)

### Quotations

![Quotation lifecycle with draft counts and sample quotations awaiting review or ready for sale](docs/screenshots/quotations.png)

### Inventory

![Material catalog showing supplier orders, stock levels, and low-stock alerts](docs/screenshots/inventory.png)

### Point of Sale

![Product catalog alongside a customer basket with payment controls](docs/screenshots/point-of-sale.png)

### Analytics

![Sales totals, outstanding balances, and charts comparing sales across periods and categories](docs/screenshots/analytics.png)

</details>

<details>
<summary>User management and audit log</summary>

### User Management

![Account setup and a fictional staff list showing Owner, Administrator, and Employee roles](docs/screenshots/user-management.png)

### Audit Log

![Business activity log with fictional stock adjustments, quotation events, and sale records](docs/screenshots/audit-log.png)

</details>

## Local setup

### 1. Install dependencies

Use Node.js 24, the version used in CI, and npm. Run these commands from the repository root:

```sh
npm ci
```

Installation generates the Prisma client. To regenerate it later, run `npx prisma generate`.

### 2. Configure a development Supabase project

Create a separate Supabase project for local development or a demo. Copy [`.env.example`](.env.example) to `.env` and fill in the values for that project.

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Postgres URL the application uses at runtime. Use the transaction pooler on port `6543` with the options in `.env.example`. |
| `DIRECT_URL` | Session pooler URL on port `5432`, or a direct Postgres connection. Prisma migrations and the account setup commands prefer this URL. |
| `NEXT_PUBLIC_SUPABASE_URL` | The project API URL. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | The project's publishable key. |
| `SUPABASE_SECRET_KEY` | The project's secret key for server-side account administration. |
| `AUTH_SESSION_ROLLOUT_AT` | Leave empty for a fresh setup. When upgrading an existing deployment that needs legacy Employee sessions to carry over, use a fixed UTC cutover timestamp. |

Copy the database host and username from the Supabase **Connect** dialog and URL-encode special characters in the database password. Keep the server keys and database URLs in ignored environment files. Prisma and the account commands read `.env`. If you use `.env.local`, check for overrides so Next.js and the commands all point to the same development project. [Supabase connection options](https://supabase.com/docs/guides/database/connecting-to-postgres)

### 3. Apply the database migrations

Confirm that `DIRECT_URL` points to the new project. Use a migration login with permission to create application objects and install triggers on the Supabase Auth tables. Use a separate, restricted database login for a deployed app's runtime connection.

```sh
npx prisma migrate deploy
npx prisma migrate status
```

### 4. Configure Supabase Auth and email

1. Enable the **Email** provider and keep **Confirm email** enabled. Accounts are provisioned by the bootstrap command or by staff in **Users**. Disable public sign-ups in the Supabase project.
2. In **Authentication → URL Configuration**, set the **Site URL** to `http://localhost:3000` and add `http://localhost:3000/**` to the redirect allow list. Use the port you actually run locally. Password recovery and email changes both return through `/auth/callback`.
3. In **Email Templates**, copy [`magic-link.html`](supabase/templates/magic-link.html) into **Magic Link**. The template uses `{{ .Token }}` to send the code requested by the app. Set the email OTP length to **6 digits** and email expiration to **900 seconds**. Use custom SMTP to send codes and links to recipients outside your Supabase project team. [Supabase email templates](https://supabase.com/docs/guides/auth/auth-email-templates) · [SMTP setup](https://supabase.com/docs/guides/auth/auth-smtp)
4. Use [`recovery.html`](supabase/templates/recovery.html) for **Reset Password** and [`email-change.html`](supabase/templates/email-change.html) for **Change Email Address**. Turn off **Secure email change** to match the app's confirmation flow. The user enters their current password in the app and confirms from the new inbox. To send a security notice to the old inbox, enable **Email Address Changed** and use [`email-changed-notification.html`](supabase/templates/email-changed-notification.html). Open recovery and email-change links in the browser where the request was made.

If the dashboard lacks the OTP length or expiration setting, use the repository's [email setup script](scripts/configure-login-email.mjs). Set a Supabase Management API token as `SUPABASE_ACCESS_TOKEN` in your environment and replace `YOUR_PROJECT_REF` with your development project reference. Omit `--apply` to check the current settings first.

```sh
node --env-file=.env scripts/configure-login-email.mjs --project-ref=YOUR_PROJECT_REF --apply
node --env-file=.env scripts/configure-login-email.mjs --project-ref=YOUR_PROJECT_REF --recovery-only --apply
```

### 5. Create the first account and sign in

Bootstrap the first **Administrator** with a demo inbox that can receive Supabase mail. Replace both example arguments with your inbox and a strong, unique password.

```sh
npm run bootstrap:admin -- you@example.com 'YOUR_DEMO_PASSWORD'
npm run dev
```

Use this command for initial setup. It can reset the password for an existing account and refuses to change the current Owner's password or role.

Open [http://localhost:3000/login](http://localhost:3000/login), enter the password, and complete the emailed verification code. Open **Users** to confirm the Administrator role.

### 6. Set up the first Owner

The **Owner** is the highest application role. Pass the bootstrapped Administrator's email and your development Supabase project reference to the promotion command. Both connection URLs must point to that project.

```sh
npm run promote:owner -- --email=you@example.com --project-ref=YOUR_PROJECT_REF --dry-run
```

Confirm that the dry run shows the intended account and project. The project must have no existing Owner and the account must be an enabled Administrator. Once every app using that database runs code that supports the Owner role, apply the promotion:

```sh
npm run promote:owner -- --email=you@example.com --project-ref=YOUR_PROJECT_REF --apply
```

Sign in again and open **Users**. The account should show **Owner** and have access to **Ownership settings**. Future transfers use **Users → Ownership settings → Transfer ownership**. The recipient must be an eligible Administrator who has previously signed in. After transfer, the former Owner becomes an Administrator.

## Roles

| Role | Access |
| --- | --- |
| **Owner** | Highest authority, with one Owner per database. Manages Administrator and Employee accounts, changes roles, and transfers ownership. |
| **Administrator** | Creates and manages Employee accounts. Also manages the catalog and business settings and has access to Analytics. |
| **Employee** | Uses operational features such as Inventory, Estimator, Quotations, and Point of Sale. |

Owners and Administrators use a password followed by an emailed code. Employees use password sign-in.

## Try the app

In **Inventory**, choose **Add material** and create a sample product. A fresh catalog starts empty. Use fictional prices and customer details when testing the estimator, quotations, and checkout. Use **Help** in the app for workflow instructions.

## Deploy

Set the runtime environment variables on your hosting platform and configure the deployed site and callback URLs in Supabase Auth. Review and apply pending Prisma migrations to the intended database before deploying the app. Use an isolated Supabase project for a public demo.
