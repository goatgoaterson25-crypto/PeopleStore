# PeopleStore Deployment

## Architecture

- `backend/` is the Express API.
- `web/public/` contains the static frontend.
- PostgreSQL stores users and app records.
- APK files are stored under `UPLOAD_DIR`.
- Docker Compose runs PostgreSQL, API, and frontend locally.
- Railway currently builds the backend using `railway.json`.

## Local Docker Compose

1. Copy `.env.example` to `.env`.
2. Replace both placeholders with strong random secrets.
3. Start with `docker compose up --build -d`.
4. Check `curl http://localhost:4000/health`.
5. Open `http://localhost:3000`.

Use a hexadecimal database password. Never commit `.env`.

## Railway API deployment

Configure the API service with:

- `DATABASE_URL`: PostgreSQL connection string.
- `JWT_SECRET`: random secret of at least 32 characters.
- `NODE_ENV`: `production`.
- `UPLOAD_DIR`: `/data/apks`.

Attach a persistent Railway volume at `/data`. Without it, uploaded APK files can be lost on restart or redeployment.

The backend Dockerfile runs `prisma db push` at startup. Back up the database before deploying schema changes.

Check `https://YOUR-API-DOMAIN/health` after deployment. Expected response: `{"ok":true,"service":"peoplestore-api"}`.

## Frontend deployment

Deploy `web/public/` as a static site, or use `web/Dockerfile`.

The frontend currently defaults to `https://peoplestore-production.up.railway.app`. If your API has another public domain, set `window.PEOPLESTORE_API_URL` before `web/public/config.js` loads.

## Admin account

Set `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` securely when running the seed script. The password must be at least 16 characters. Run `npm run db:seed` from the backend environment. Never commit admin credentials.

## Release checks

- Confirm the API health endpoint responds.
- Test registration and login.
- Test developer app creation.
- Test APK upload and admin approval.
- Test approved APK downloads.
- Confirm the persistent volume retains uploaded files.
