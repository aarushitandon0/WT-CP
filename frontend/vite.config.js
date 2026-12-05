import { defineConfig, loadEnv } from "vite";

// /api and /uploads go to the Express backend in both `npm run dev` and
// `npm run preview`, so the browser sees one origin and the httpOnly refresh
// cookie is first-party. Override the target with API_PROXY.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const target = env.API_PROXY || "http://localhost:4000";
  const proxy = {
    "/api": { target, changeOrigin: true },
    "/uploads": { target, changeOrigin: true },
  };
  return {
    server: { port: 5173, proxy },
    preview: { port: 4173, proxy },
  };
});
