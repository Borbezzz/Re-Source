# Deploy Re::Source to Vercel

The `resource` project in the `borbez2s-projects` team connects to `Borbezzz/Re-Source`. Vercel Services builds the Vite frontend and the FastAPI backend from the repository root. The Python service also registers the private `resource-jobs` subscriber. See [`vercel.json`](../../vercel.json), [`pyproject.toml`](../../pyproject.toml) and [`queue_worker.py`](../../queue_worker.py).

## Production storage and providers

| Setting | Purpose |
| --- | --- |
| `DATABASE_URL_UNPOOLED` | Direct Postgres connection from the Neon integration. The app also accepts `POSTGRES_URL_NON_POOLING` or an explicit `RS_OPERATIONAL_DB_URL` override. Use a direct endpoint so queue advisory locks stay bound to the same database session. |
| `BLOB_READ_WRITE_TOKEN` | Issued by the connected private Blob store. All access goes through the backend and application ownership checks. |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Optional model-assisted extraction and search planning. |
| `LINKUP_API_KEY` | Optional live supplier discovery. |
| `COMPANIES_HOUSE_API_KEY` | Optional legal-entity checks in the recovery workflow. |

Keep credentials in project environment settings. Vercel enables the public demo and the queued job backend by default. The app disables Databricks, Delta projection and MLflow tracing by default under Vercel. An explicit legacy deployment can still opt in. The app requires Postgres on Vercel and rejects SQLite fallback there. Preview environments need their own database and Blob settings to exercise the full workflow independently.

The API stores uploaded originals by SHA-256 in the private store before acknowledging them. On a cache miss, it validates the downloaded bytes against the recorded hash. The hosted per-file upload limit is 4 MB. A browser cookie scopes anonymous projects and uploads. Keep it to reopen work in the same browser.

The queue carries persisted job IDs. Postgres stores job state, revisions, events and LangGraph checkpoints. A session advisory lock serializes repeated deliveries for a job. The subscriber runs up to three deliveries at once, retries up to five attempts and has a 300-second function budget. EventSource reconnects using its last event ID when the response window ends.

## Verify and release

After installing Postgres and Blob for Production, deploy from the repository root:

```sh
vercel deploy --scope borbez2s-projects --project resource --prod --skip-domain
vercel inspect <deployment-url> --scope borbez2s-projects
```

Check for both Python functions. Open a fresh browser and verify the home page, `/api/v1/health`, the sample ZIP workflow, an uploaded file read, queued supplier research and the RFQ. Check that a second browser cannot retrieve the first visitor's uploads or project. Promote the verified deployment and repeat the health check on the production URL:

```sh
vercel promote <deployment-url> --scope borbez2s-projects
```

With the deployed origin accessible to Playwright, the verification suite can use the real browser cookie and API:

```sh
cd frontend
RESOURCE_BASE_URL=https://<verified-deployment>.vercel.app RESOURCE_VERIFY_PUBLIC=1 npx playwright test
```

## Legacy Databricks data

Connecting a new Postgres database and Blob store starts with empty operational state. Copying old visitor projects requires an authorized Lakebase export and its Unity Catalog upload files. Preserve visitor and project identifiers when restoring database rows, check the SHA-256 of each original before copying it into private Blob storage, and update the stored object references before switching traffic. The seed catalogue and prepared demo assets are in Git.

Historical Databricks hosting, AI Functions and evidence are documented in the [hackathon README](https://github.com/Borbezzz/Re-Source/blob/cdb742a/README.md) and [submission verification](../../docs/submission/VERIFICATION.md).

[Vercel Services](https://vercel.com/docs/services) · [Python queue consumers](https://vercel.com/kb/guide/python-and-vercel-queues) · [Private Blob](https://vercel.com/docs/vercel-blob/private-storage) · [Postgres integrations](https://vercel.com/docs/postgres)
