(() => {
  const base = location.port === "8765" ? "" : "http://localhost:11434";
  window.OllamaAPI = {
    tags: () => fetch(`${base}/api/tags`),
    pull: model => fetch(`${base}/api/pull`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, stream: true })
    }),
    chat: (body, signal) => fetch(`${base}/api/chat`, {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    })
  };
})();
