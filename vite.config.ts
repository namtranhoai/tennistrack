import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

// https://vitejs.dev/config/
export default defineConfig({
    plugins: [react()],
    resolve: {
        alias: {
            "@": path.resolve(__dirname, "./src"),
        },
    },
    server: {
        // Local development: the API (server/) runs on port 3001
        proxy: {
            '/api': 'http://127.0.0.1:3001',
            '/uploads': 'http://127.0.0.1:3001',
        },
    },
})
