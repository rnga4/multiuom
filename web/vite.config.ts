import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const api = "http://localhost:8113";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/auth": api,
      "/products": api,
      "/units": api,
      "/price-tiers": api,
      "/customers": api,
      "/sales": api,
      "/stock": api,
      "/receivables": api,
      "/users": api,
      "/suppliers": api,
      "/purchases": api,
      "/payables": api,
    },
  },
});
