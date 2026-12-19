/* Genera los PNG de la PWA a partir del símbolo NIVORA. Uso: npm run icons */
const { chromium } = require('playwright')
const fs = require('node:fs')
const path = require('node:path')

const MARK = '<path d="M150 372V140l212 232V140" fill="none" stroke="#67D6AD" stroke-width="46" stroke-linecap="round" stroke-linejoin="round"/>'
const svg = (rounded) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="100%" height="100%"><rect width="512" height="512" ${rounded ? 'rx="112"' : ''} fill="#102B35"/>${MARK}</svg>`

const targets = [
  { file: 'public/icons/icon-192.png', size: 192, rounded: true, transparent: true },
  { file: 'public/icons/icon-512.png', size: 512, rounded: true, transparent: true },
  { file: 'public/icons/maskable-512.png', size: 512, rounded: false, transparent: false },
  { file: 'src/app/apple-icon.png', size: 180, rounded: false, transparent: false },
]

;(async () => {
  const browser = await chromium.launch()
  for (const t of targets) {
    const page = await browser.newPage({ viewport: { width: t.size, height: t.size } })
    await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block}</style>${svg(t.rounded)}`)
    const out = path.join(process.cwd(), t.file)
    fs.mkdirSync(path.dirname(out), { recursive: true })
    await page.screenshot({ path: out, omitBackground: t.transparent })
    await page.close()
    console.log('✓', t.file)
  }
  await browser.close()
})()
