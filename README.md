<h1 align="center">Re::Source</h1>

<p align="center">
  <strong>From design package to supplier shortlist.</strong><br>
  Inspect an assembly, find suppliers for the exact part, and draft an enquiry your team can review.
</p>

<p align="center">
  <a href="https://resource-borbez2s-projects.vercel.app/"><strong>Open Re::Source on Vercel ↗</strong></a>
  &nbsp; · &nbsp;
  <a href="blueprint%20input/mechanica-input-package.zip">Download the sample assembly</a>
</p>

[![Re::Source Studio showing a selected turbofan blade and its sourcing requirements](docs/images/resource-assembly.jpg)](https://resource-borbez2s-projects.vercel.app/)

<p align="center">
  <a href="#source-a-turbofan-blade">Walkthrough</a> &nbsp; / &nbsp;
  <a href="#how-it-works">How it works</a> &nbsp; / &nbsp;
  <a href="#run-locally">Setup</a> &nbsp; / &nbsp;
  <a href="#deployment">Deployment</a>
</p>

## Source a turbofan blade

The [Mechanica ZIP](blueprint%20input/mechanica-input-package.zip) includes the model, parts list and requirements for a practice job. You can also start with your own package. The screenshots use a buyer-entered example supplier so you can follow the steps without a search key.

1. Open the ZIP with **Choose files**. Review the parts and documents before selecting **Confirm and open assembly**. The browser reads the 3D model locally and saves the manifest and requirements to the project.
2. Expand **Fan blades**, select **Fan blade 03** and choose **Change supplier**. Enter the quantity you need, the deadline, the delivery site and the buyer’s contact details.
3. Choose **Add a supplier** and enter a supplier name and source URL. If Linkup is configured, **Find suppliers** can also search the web. Open each source to see whether it covers the part and revision. Confirm price, availability and compliance directly with the supplier.
4. Choose **Select supplier** to prepare a request for quotation (RFQ). Check the part, delivery details and evidence requests. **Record review** saves your decision. Download the draft or open it in your email app and enter a verified address yourself. Re::Source never sends the email or places an order.

| Check the supplier | Review the RFQ |
| --- | --- |
| ![Buyer-entered supplier marked unverified, with a link to the source](docs/images/resource-shortlist.jpg) | ![Draft enquiry for three blades beside the review and download controls](docs/images/resource-rfq.jpg) |
| The workflow shows which steps ran and where evidence is missing. | The draft carries over the selected blade, revision and requested quantity. |

Open **Saved work** in the same browser to revisit your project. Use **Supplier quotes** to compare replies you receive against the enquiry.

<details>
<summary><strong>Working with your own specifications?</strong></summary>

Choose **Start with a specification** for text, structured BOMs and PDFs with a text layer. Review proposed parts, quantities and requirements against their source before starting research. An uploaded GLB supplies visual context when you have one. Scanned drawings may need transcription or OCR before upload, and automatic CAD reconstruction requires a separate provider.

After confirming the parts, select one to record a supplier page. A failed search leaves the error visible and preserves buyer-entered sources.

</details>

## How it works

| Stage | What Re::Source records |
| --- | --- |
| Intake | The manifest and requirements for a design package, or the uploaded specifications for a document project. Structured BOMs and text-layer PDFs can be processed without an AI provider. |
| Research | Independent jobs for selected parts, with source links and explicit evidence gaps. Linkup supplies live sources when configured. |
| Review | Supplier comparisons, buyer selections and versioned RFQ drafts. If a confirmed requirement changes, dependent results are invalidated. |
| Saved work | The reviewed documents, sources and drafts for this browser. Reopen the original ZIP to inspect the local geometry again. |

React, Vite and Three.js power the workspace. FastAPI handles intake and sourcing, and LangGraph runs the original recovery workflow. On Vercel, Postgres stores projects and checkpoints, private Blob stores uploaded originals, and Queues runs background jobs. [Architecture and API](architecture.md) · [API contract](interface.md)

## Run locally

Use Python **3.12**, [uv](https://docs.astral.sh/uv/) and Node.js **24 or 26**. You can record supplier pages and review drafts using SQLite and local workers without provider keys.

From `backend/`:

```sh
uv sync --locked
PYTHON_DOTENV_DISABLED=1 RS_DATABRICKS_ENABLED=0 RS_MODEL_ENABLED=0 \
  RS_COMPANIES_HOUSE_ENABLED=0 RS_DELTA_PROJECTION=0 \
  RS_TRACING=0 RS_PREWARM=0 uv run uvicorn recovery.api.app:app --reload --port 8000
```

From `frontend/`, in a second terminal:

```sh
npm ci
npm run dev
```

Open [localhost:5173](http://127.0.0.1:5173). Vite forwards API requests to port 8000.

<details>
<summary><strong>Tests and optional live providers</strong></summary>

Run `PYTHON_DOTENV_DISABLED=1 RS_SKIP_DATABRICKS=1 uv run pytest ../tests -q` from `backend/`. Run `npm test` and `npm run build` from `frontend/`. For browser tests, start both servers and run `npx playwright test` from `frontend/`.

To enable automatic research, remove `PYTHON_DOTENV_DISABLED=1` from the backend command, copy [`.env.example`](.env.example) to `.env` and set `LINKUP_API_KEY`. Restart the backend. Model-assisted extraction is optional and requires `OPENAI_API_KEY` and `RS_MODEL_ENABLED=1`. Set `RS_DATABRICKS_ENABLED=0`, `RS_DELTA_PROJECTION=0` and `RS_TRACING=0` for the Vercel provider configuration.

</details>

## Deployment

Vercel builds the Vite frontend and FastAPI backend from the repository root. Connect an unpooled Postgres database and a private Blob store to the project. The [deployment guide](deploy/vercel/README.md) covers environment variables, release checks and the legacy Databricks data.

## Hackathon and credits

Re::Source was built for the **Imperial AI Hackathon, November 2026**. The original submission used Databricks AI Functions, Unity Catalog, Lakebase and Delta, with Linkup for supplier discovery. [Original integration notes](https://github.com/Borbezzz/Re-Source/blob/cdb742a/README.md) · [Submission and verification](docs/submission/VERIFICATION.md)

The prepared turbofan is based on **Mechanica** by Pouyan Jahangiri. [Asset licences and credits](frontend/public/models/licenses/)
