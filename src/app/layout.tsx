import type { Metadata, Viewport } from 'next'
import { ThemeProvider } from 'next-themes'
import { PwaRegister } from '@/components/pwa-register'
import './globals.css'

export const metadata: Metadata = {
  title: { default: 'NIVORA', template: '%s · NIVORA' },
  description: 'Tu dinero. Tu visión. Tu control.',
  applicationName: 'NIVORA',
  appleWebApp: { capable: true, title: 'NIVORA', statusBarStyle: 'default' },
  formatDetection: { telephone: false },
  // App privada: que los buscadores no la indexen
  robots: { index: false, follow: false },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover', // necesario para env(safe-area-inset-*) en iPhone
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F4F7F5' },
    { media: '(prefers-color-scheme: dark)', color: '#0B1F26' },
  ],
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" suppressHydrationWarning>
      <body className="min-h-dvh antialiased">
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
          {children}
          <PwaRegister />
        </ThemeProvider>
      </body>
    </html>
  )
}
