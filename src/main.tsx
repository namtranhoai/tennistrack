import React from 'react'
import ReactDOM from 'react-dom/client'
import './index.css'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { loadLanguage } from './lib/i18n'

const queryClient = new QueryClient()

async function start() {
    // Texts are looked up while the app's modules load, so the language comes first.
    // If it cannot be fetched, the app still opens, in English.
    await loadLanguage().catch(err => console.error('Could not load the language', err))
    const { default: App } = await import('./App.tsx')
    ReactDOM.createRoot(document.getElementById('root')!).render(
        <React.StrictMode>
            <QueryClientProvider client={queryClient}>
                <App />
            </QueryClientProvider>
        </React.StrictMode>,
    )
}

void start()
