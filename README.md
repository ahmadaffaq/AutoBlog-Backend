# AutoBlog — Backend API

Express + TypeScript API for AutoBlog. Database: Supabase Postgres (Prisma). Files: Supabase Storage.
Scheduling is built in (no n8n / Redis). The frontend lives in a separate repository.

## Run locally

```bash
npm install
cp .env.example .env        # fill in Supabase URLs and secrets
npx prisma migrate deploy   # create tables in Supabase
npm run dev                 # http://localhost:3001  (health: /health)
```

## Scripts

| Command             | What it does                          |
| ------------------- | ------------------------------------- |
| `npm run dev`       | Start with hot reload                 |
| `npm run build`     | Generate Prisma client + compile TS   |
| `npm start`         | Run the compiled server               |
| `npm run db:deploy` | Apply migrations                      |
| `npm run db:migrate`| Create a new migration                |

## Deploy (Railway / Render)

Deploy this repo with the included `Dockerfile` (it runs migrations on start). Health check path: `/health`.
Set every variable from `.env.example`, with `NODE_ENV=production` and `WEB_URL` = your frontend URL.
Run one always-on instance: the scheduler lives inside the API process.
