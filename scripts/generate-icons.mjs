import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const buildDir = join(root, 'build')
const svgPath = join(buildDir, 'icon.svg')
const iconsetDir = join(buildDir, 'icon.iconset')

const entries = [
  ['icon_16x16.png', 16],
  ['icon_16x16@2x.png', 32],
  ['icon_32x32.png', 32],
  ['icon_32x32@2x.png', 64],
  ['icon_128x128.png', 128],
  ['icon_128x128@2x.png', 256],
  ['icon_256x256.png', 256],
  ['icon_256x256@2x.png', 512],
  ['icon_512x512.png', 512],
  ['icon_512x512@2x.png', 1024]
]

const svg = readFileSync(svgPath)
const render = async (size, target) => {
  await sharp(svg, { density: 384 }).resize(size, size).png().toFile(target)
}

rmSync(iconsetDir, { recursive: true, force: true })
mkdirSync(iconsetDir, { recursive: true })

await render(1024, join(buildDir, 'icon.png'))
await render(512, join(buildDir, 'icon-512.png'))
await render(32, join(buildDir, 'icon-32.png'))
for (const [name, size] of entries) {
  await render(size, join(iconsetDir, name))
}

execFileSync('iconutil', ['-c', 'icns', iconsetDir, '-o', join(buildDir, 'icon.icns')], {
  stdio: 'inherit'
})

copyFileSync(svgPath, join(root, 'src/renderer/src/assets/logo.svg'))

console.log('Generated build/icon.png (1024), build/icon.icns, build/icon.iconset/*, build/icon-512.png, build/icon-32.png')
