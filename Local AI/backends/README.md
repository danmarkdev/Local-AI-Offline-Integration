# Dan AI local backend

The backend uses Python 3.9 or newer and its standard library. It serves the frontend, checks Ollama, starts Ollama when available, and proxies local model requests.

Live Server remains supported and connects directly to Ollama. Use the backend address below to enable the local backend bridge.

From the project folder on Linux or macOS, run:

```bash
python3 backends/server.py
```

On Windows, run:

```powershell
py backends/server.py
```

Open the address printed in the terminal. Press `Ctrl+C` in that terminal to stop the backend. Ollama may continue running in the background.
