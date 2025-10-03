# GitHub MCP → ChatGPT Bridge (Docker + Node + ngrok)

Connect **ChatGPT** to the **official GitHub MCP server** by running it in Docker and exposing it via a small **Node.js HTTP/SSE bridge** through **ngrok**.

---
> ⚠️ **Disclaimer: Experimental & Risky**
>
> This setup is **highly experimental**. It exposes a GitHub MCP server with your
> Personal Access Token (PAT) to ChatGPT via a local bridge and ngrok tunnel.
> 
> - Do **not** use in production.
> - Do **not** use a PAT with broad scopes (like full `repo`).
> - Assume all actions run with your PAT’s permissions.
> 
> Use this at your own risk!
> (3rd October 2025)
---

## 🚀 What You Get

- A running **GitHub MCP server** inside Docker  
- A **Node bridge** that talks NDJSON (stdio) to the container and SSE/HTTP to ChatGPT  
- An **ngrok HTTPS URL** that ChatGPT can consume as a custom MCP connector

> This README assumes you add a file named `bridge.mjs` (Node 18+) to this repo.  
> **Do not** paste the bridge code here; keep it in `bridge.mjs`.

---

## 0) Prerequisites

- **Windows 10/11** (PowerShell recommended; macOS/Linux also fine)
- **Docker Desktop** installed & running
- **Node.js** ≥ 18
- **ngrok** installed and authenticated  
  ```bash
  ngrok config add-authtoken <YOUR_NGROK_AUTHTOKEN>
  ```
- A **GitHub Personal Access Token (PAT)**

---

## 1) Create a GitHub PAT

1. GitHub → **Settings → Developer settings → Personal access tokens**  
2. Prefer **Fine-grained PAT**
3. Select repos you want ChatGPT to access
4. Minimum permissions:
   - **Contents:** Read
   - **Issues:** Read & write (if you want to create/update issues)
   - **Pull requests:** Read & write (if you want to manage PRs)
5. Set an expiration (30–90 days recommended) and save the token into your .env file.


## 🔑 Recommended PAT Permissions

When creating your GitHub PAT, follow the **principle of least privilege**.

- **Minimum for read-only access**:
  - Contents: Read
  - Metadata: Read

- **If you want to create issues**:
  - Issues: Read & write

- **If you want to manage pull requests**:
  - Pull requests: Read & write

- **Do NOT** grant:
  - Full `repo` (classic) scope
  - Admin permissions
  - Org-wide or workflow scopes, unless you fully understand the risks

> PATs should be **fine-grained**, scoped to specific repositories,
> with short expiry (30–90 days). Rotate often.

---

## 2) Install dependencies (for the bridge)

```bash
npm install
```

> The file `bridge.mjs` must exist at the repo root (not included in this README).

---

## 3) Run the Bridge

```bash
npm start
```

**Expected log:**
```
✅ Bridge running on http://127.0.0.1:8767/sse
🐳 time=... level=INFO msg="starting server" version=...
GitHub MCP Server running on stdio
```

- The bridge **spawns** the official image `ghcr.io/github/github-mcp-server` via `docker run -i --rm`
- Communication with the container is **NDJSON over stdio**
- HTTP/SSE is served on `http://127.0.0.1:8767/sse`

---

## 4) Expose with ngrok (HTTPS required by ChatGPT)

```bash
ngrok http http://127.0.0.1:8767
```

Copy the forwarding URL, e.g. (it will be different each time):
```
https://fluffy-panther-1234.ngrok-free.app
```

Your **MCP Server URL** for ChatGPT is:
```
https://fluffy-panther-1234.ngrok-free.app/sse
```

> Free ngrok subdomains change per run. If you restart ngrok, update the connector URL.

---

## 5) Add the Connector in ChatGPT

1. Open **Settings → Connectors**
2. Enable **Developer Mode**
3. **Add Connector**
   - **Name:** `github-mcp`  
   - **MCP Server URL:** `https://<your-ngrok-subdomain>.ngrok-free.app/sse`  
   - **Authentication**: None (No OAuth)
   - Trust it → **Create**

---

## 6) Smoke Tests (inside ChatGPT)

Try prompts like:

- **List tools**
  ```
  Use `github-mcp` and list its tools.
  ```
- **List repos**
  ```
  With `github-mcp`, list my repositories.
  ```
- **Open issues**
  ```
  With `github-mcp`, show open issues in <owner>/<repo>.
  ```
- **Recent PRs**
  ```
  With `github-mcp`, get the last 5 pull requests from <owner>/<repo>.
  ```

Watch the bridge logs for `➡️ Sent` (to container) and `⬅️ Recv` (from container).

---

## 7) Troubleshooting

- **Timeout on connector creation**
  - Ensure `bridge.mjs` is running and **no other client** is holding the `/sse` stream
  - Confirm ngrok is pointing to `http://127.0.0.1:8767` and you **included `/sse`** in the URL
  - Your PAT must be present in the environment before starting the bridge, and it must hold the proper permissions.

- **ngrok shows 404**
  - Missing path (`/sse`) or wrong port

- **No responses from container**
  - The bridge logs should show incoming `initialize` and a matching response. If not, restart the bridge and check Docker is healthy.

- **Token scopes**
  - For private repos and write actions, add only the scopes you need (least privilege). Rotate tokens regularly.

---

## 8) Security & Ops Notes

- **Single-tenant bridge**: supports one active SSE client at a time (sufficient for ChatGPT)
- **Secrets**: never paste PATs in chat; pass via environment variables
- **Lifecycle**: the container is started by the bridge and removed on exit (`--rm`)
- **Production**: This is not meant for production purposes.
- **Risk**: Use at your own risk!

---

