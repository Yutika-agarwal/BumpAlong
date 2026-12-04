// A stand-in for the Claude artifact runtime (window.claude) so the pilot build can run in a plain browser
// for tests. Data lives in localStorage, so two tabs on the same origin share it like two neighbors would.
(function () {
  const KEY = "fake-claude-db";
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch (e) { return {}; } };
  const write = (all) => { localStorage.setItem(KEY, JSON.stringify(all)); notify(); };
  const subs = [];
  const notify = () => subs.forEach((s) => s());
  window.addEventListener("storage", (e) => { if (e.key === KEY) notify(); });
  const doc = (path) => {
    const [c, id] = path.split("/");
    return {
      async get() { const d = (read()[c] || {})[id]; return { exists: !!d, id, data: () => d }; },
      async set(v) { const a = read(); (a[c] = a[c] || {})[id] = v; write(a); },
      async update(v) { const a = read(); if (!(a[c] || {})[id]) throw new Error("not found"); a[c][id] = { ...a[c][id], ...v }; write(a); },
      async delete() { const a = read(); if (a[c]) delete a[c][id]; write(a); },
    };
  };
  const db = {
    doc,
    collection(c) {
      return {
        onSnapshot(cb) {
          const fire = () => { const rows = read()[c] || {}; cb({ docs: Object.entries(rows).map(([id, d]) => ({ id, data: () => d })) }); };
          subs.push(() => setTimeout(fire, 0)); fire();
        },
      };
    },
  };
  const me = { id: sessionStorage.getItem("fake-user") || "user-" + Math.random().toString(36).slice(2, 8), name: sessionStorage.getItem("fake-name") || "Test Person" };
  window.claude = { use: async (what) => (what === "user" ? { id: async () => me.id, me: async () => me } : what === "db" ? db : null) };
})();
