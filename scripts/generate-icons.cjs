/* Genera los PNG de la PWA a partir del símbolo de Óbolos (assets/obolos-mark.png, glifo plateado con fondo transparente).
   Uso: npm run icons */
const { chromium } = require('playwright')
const fs = require('node:fs')
const path = require('node:path')

const mark = 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname, '..', 'assets', 'obolos-mark.png')).toString('base64')
// `scale`: ancho del glifo respecto al lado del icono. Los maskable dejan margen extra (zona segura del 80 %).
const html = (rounded, scale) =>
  `<style>html,body{margin:0;background:transparent}
  .t{width:100vw;height:100vh;background:#000;${rounded ? 'border-radius:22%;' : ''}display:grid;place-items:center}
  img{width:${scale * 100}vw;height:auto;display:block}</style><div class="t"><img src="${mark}"></div>`

const targets = [
  { file: 'public/icons/icon-192.png', size: 192, rounded: true, transparent: true, scale: 0.5 },
  { file: 'public/icons/icon-512.png', size: 512, rounded: true, transparent: true, scale: 0.5 },
  { file: 'public/icons/maskable-512.png', size: 512, rounded: false, transparent: false, scale: 0.42 },
  { file: 'src/app/apple-icon.png', size: 180, rounded: false, transparent: false, scale: 0.5 },
  { file: 'src/app/icon.png', size: 512, rounded: true, transparent: true, scale: 0.56 },
]

;(async () => {
  const browser = await chromium.launch()
  for (const t of targets) {
    const page = await browser.newPage({ viewport: { width: t.size, height: t.size } })
    await page.setContent(html(t.rounded, t.scale))
    const out = path.join(process.cwd(), t.file)
    fs.mkdirSync(path.dirname(out), { recursive: true })
    await page.screenshot({ path: out, omitBackground: t.transparent })
    await page.close()
    console.log('✓', t.file)
  }
  await browser.close()
})()
