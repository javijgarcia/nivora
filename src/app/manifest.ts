import type { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'NIVORA · Finanzas personales',
    short_name: 'NIVORA',
    description: 'Tu dinero. Tu visión. Tu control.',
    lang: 'es',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#102B35',
    theme_color: '#102B35',
    categories: ['finance', 'productivity'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'Añadir movimiento', short_name: 'Añadir', url: '/add', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
    ],
  }
}
