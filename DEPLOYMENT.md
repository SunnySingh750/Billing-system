# Deploying Asfaaq Traders on Vercel

The app uses SQLite for local development and Neon Postgres for Vercel. Vercel's filesystem is temporary, so production data is stored in Neon. A new Neon database starts empty; the local SQLite database is not copied.

## 1. Create a Neon database

Create a Neon project and copy its pooled connection string (the hostname includes `-pooler`). Keep the connection string private.

## 2. Publish the project to a private GitHub repository

This workspace is not currently a Git repository. Create an empty private repository on GitHub, then use VS Code's **Source Control → Initialize Repository**, commit the project files, and publish the branch to that repository.

The root `.gitignore` excludes local SQLite files, backups, uploaded data, build output, `node_modules`, and `.env` files. Keep these exclusions in place; do not upload the local database or credentials.

## 3. Import the project into Vercel

Import this project with the repository root as the Vercel project root. The included `vercel.json` builds the frontend and backend, serves the SPA, and routes `/api/*` to the Express function.

## 4. Add Vercel environment variables

Add these in the Vercel project's **Settings → Environment Variables** for Production:

- `DATABASE_URL`: Neon pooled connection string.
- `JWT_SECRET`: a unique random secret of at least 32 characters.
- `INITIAL_OWNER_PASSWORD`: a unique password of at least 12 characters. Used only when the Neon database has no users.
- `INITIAL_OWNER_USERNAME`: optional; defaults to `admin`. Set this to your preferred login name if desired.
- `INITIAL_OWNER_NAME`: optional; defaults to `Asfaaq Traders Owner`.

Generate a private JWT secret locally with PowerShell:

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Do not commit these values or send them in chat. After setting the variables, redeploy the project.

## 5. Deploy and sign in

After saving the variables, redeploy from Vercel's **Deployments** page. On the first API request, the app initializes the Neon schema and seeds the owner account if the database has no users. Sign in with the configured owner username and password, then create staff accounts through the app if needed.

## Notes

- The hosted database is separate from the local SQLite database. Local products, invoices, and the local owner login are not automatically copied to Neon.
- The Settings backup downloads JSON in Neon mode; local SQLite mode continues to download a `.db` file.
- Logo uploads are stored in the database, not on Vercel's temporary filesystem.
- Free-tier limits and availability are set by Vercel and Neon and may change. Check each provider's current quotas before relying on it for business-critical data.
