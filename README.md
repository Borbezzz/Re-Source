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

A fan blade needs replacing. You have the assembly, the part revision and a date the replacement needs to be on site. Use the prepared Mechanica package to follow the job from the 3D scene to a draft RFQ.

1. **Open the assembly.** Download the [sample ZIP](blueprint%20input/mechanica-input-package.zip). In Re::Source, choose **Add design package**, select the ZIP and choose **Confirm and open assembly**.
2. **Select the exact part.** Expand **Fan blades** and select **Fan blade 03**. Choose **Change supplier**, check the quantity and delivery date, then choose **Find suppliers**.
3. **Compare the evidence.** Open **Compare shortlist**. Expand **Evidence and qualification** on a candidate to see which checks passed and what needs a supplier response.
4. **Review the enquiry.** Choose **Select supplier**. Check the recipient, part, delivery details and requested documents. The demo uses sample offers, replies and receipts. It runs without sending real email or placing orders.

| Compare the shortlist | Review the draft RFQ |
| --- | --- |
| ![Supplier recommendations next to the sourcing agent's decision timeline](docs/images/resource-shortlist.jpg) | ![Draft enquiry for the selected blade with the buyer approval step waiting](docs/images/resource-rfq.jpg) |
| Check delivery fit and evidence for each site. | Review the exact package before approval. |

Use **Supplier quotes** to compare uploaded replies against the enquiry. Use **Inject disruption** on the demo shortlist to see the agent recheck a supplier when a delivery assumption changes.

<details>
<summary><strong>Working with your own specifications?</strong></summary>

The specification workflow accepts text, structured BOMs and PDFs with a text layer. Review proposed parts, quantities and requirements against their source before starting research. An uploaded GLB supplies visual context when you have one. Scanned drawings may need transcription or OCR before upload, and automatic CAD reconstruction requires a separate provider.

With Linkup configured, live research returns cited supplier leads. Public pages can help identify candidates, while stock, certification, lead time and price still need supplier evidence. [Demo and live workflows](docs/product-v2/DEMO-AND-LIVE.md)

</details>

## How it works

| Stage | What Re::Source records |
| --- | --- |
| Intake | The original upload, proposed parts and source references. Structured BOMs and text-layer PDFs can be processed without an AI provider. |
| Research | Independent jobs for selected parts, with source links and explicit evidence gaps. Linkup supplies live sources when configured. |
| Review | Supplier comparisons, buyer selections and versioned RFQ drafts. If a confirmed requirement changes, dependent results are invalidated. |
| Recovery | The original turbine scenario compares buy and make routes, checks evidence gates and re-evaluates affected decisions during a simulated disruption. |

React, Vite and Three.js power the workspace. FastAPI handles intake and sourcing, and LangGraph runs the original recovery workflow. On Vercel, Postgres stores projects and checkpoints, private Blob stores uploaded originals, and Queues runs background jobs. [Architecture and API](architecture.md) · [API contract](interface.md)

## Run locally

Use Python **3.12**, [uv](https://docs.astral.sh/uv/) and Node.js **26**. The prepared demo runs with SQLite and local workers without provider keys.

From `backend/`:

```sh
uv sync --locked
PYTHON_DOTENV_DISABLED=1 RS_DATABRICKS_ENABLED=0 RS_MODEL_ENABLED=0 \
  RS_LINKUP_ENABLED=0 RS_COMPANIES_HOUSE_ENABLED=0 RS_DELTA_PROJECTION=0 \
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

For connected development, copy [`.env.example`](.env.example) to `.env` and configure `OPENAI_API_KEY` for model-assisted extraction and `LINKUP_API_KEY` for live supplier research. Set `RS_DATABRICKS_ENABLED=0`, `RS_DELTA_PROJECTION=0` and `RS_TRACING=0` for the Vercel provider configuration.

</details>

## Deployment

Vercel builds the Vite frontend and FastAPI backend from the repository root. Connect an unpooled Postgres database and a private Blob store to the project. The [deployment guide](deploy/vercel/README.md) covers environment variables, release checks and the legacy Databricks data.

## Hackathon and credits

Re::Source was built for the **Imperial AI Hackathon, November 2026**. The original submission used Databricks AI Functions, Unity Catalog, Lakebase and Delta, with Linkup for supplier discovery. [Original integration notes](https://github.com/Borbezzz/Re-Source/blob/cdb742a/README.md) · [Submission and verification](docs/submission/VERIFICATION.md)

The prepared turbofan is based on **Mechanica** by Pouyan Jahangiri. [Asset licences and credits](frontend/public/models/licenses/)
