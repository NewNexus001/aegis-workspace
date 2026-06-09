import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    // Disable heavy sourcemaps to save RAM
    sourcemap: false,
    // Strict chunk splitting to avoid large bundles in memory
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ["react", "react-dom"],
          three: ["three"],
          motion: ["framer-motion"],
        },
      },
    },
    // Cap chunk size to prevent memory spikes
    chunkSizeWarningLimit: 300,
  },
  // Optimize for dev server on 4GB system
  optimizeDeps: {
    include: ["react", "react-dom", "three", "framer-motion", "canvas-confetti", "lucide-react"],
  },
});
