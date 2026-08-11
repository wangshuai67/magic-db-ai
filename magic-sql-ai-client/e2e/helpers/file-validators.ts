import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import Papa from 'papaparse'
import JSZip from 'jszip'
import * as XLSX from 'xlsx'
import { DOMParser as XmlDomParser } from '@xmldom/xmldom'
import { parseHTML } from 'linkedom'
import type { Page } from '@playwright/test'

export async function readUtf8File(filePath: string): Promise<string> {
  const buffer = await fs.readFile(filePath)
  const text = buffer.toString('utf8')
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

export async function parseCsvFile(filePath: string): Promise<Record<string, string | null>[]> {
  const text = await readUtf8File(filePath)
  const parsed = Papa.parse<Record<string, string | null>>(text, {
    header: true,
    skipEmptyLines: 'greedy',
    dynamicTyping: false,
  })
  if (parsed.errors.length) {
    const detail = parsed.errors.map(error => `row=${error.row ?? '?'} ${error.message}`).join('; ')
    throw new Error(`CSV 解析失败: ${detail}`)
  }
  return parsed.data
}

export async function parseJsonFile<T = unknown>(filePath: string): Promise<T> {
  return JSON.parse(await readUtf8File(filePath)) as T
}

export async function parseXlsxFile(filePath: string): Promise<Record<string, unknown>[]> {
  const workbook = XLSX.read(await fs.readFile(filePath), { type: 'buffer', cellDates: true })
  const firstSheet = workbook.SheetNames[0]
  if (!firstSheet) throw new Error('XLSX 不包含工作表')
  return XLSX.utils.sheet_to_json(workbook.Sheets[firstSheet], { defval: null, raw: true })
}

export async function parseZipFile(filePath: string): Promise<Map<string, Buffer>> {
  const zip = await JSZip.loadAsync(await fs.readFile(filePath))
  const files = new Map<string, Buffer>()
  for (const [name, entry] of Object.entries(zip.files)) {
    if (!entry.dir) files.set(name, await entry.async('nodebuffer'))
  }
  if (!files.size) throw new Error('ZIP 中没有文件')
  return files
}

export async function parseHtmlFile(filePath: string): Promise<Document> {
  const { document } = parseHTML(await readUtf8File(filePath))
  if (!document.documentElement) throw new Error('HTML 缺少根节点')
  return document
}

export async function parseSvgFile(filePath: string): Promise<Document> {
  const text = await readUtf8File(filePath)
  const document = new XmlDomParser().parseFromString(text, 'image/svg+xml')
  const parserErrors = document.getElementsByTagName('parsererror')
  if (parserErrors.length) throw new Error(`SVG XML 解析失败: ${parserErrors[0].textContent}`)
  const root = document.documentElement
  if (!root || root.tagName.toLowerCase() !== 'svg') throw new Error('文件根节点不是 SVG')
  return document
}

export async function validateSqlFile(filePath: string, expectedObjects: string[] = []): Promise<string> {
  const text = await readUtf8File(filePath)
  if (!text.trim()) throw new Error('SQL 文件为空')
  for (const objectName of expectedObjects) {
    if (!text.includes(objectName)) throw new Error(`SQL 文件缺少对象名: ${objectName}`)
  }
  return text
}

export async function validateMarkdownFile(filePath: string, expectedTexts: string[] = []): Promise<string> {
  const text = await readUtf8File(filePath)
  if (!/^#{1,6}\s+.+/m.test(text)) throw new Error('Markdown 缺少标题')
  for (const expected of expectedTexts) {
    if (!text.includes(expected)) throw new Error(`Markdown 缺少内容: ${expected}`)
  }
  return text
}

export async function renderSvgToPng(page: Page, svgFilePath: string, outputPath?: string): Promise<Buffer> {
  const svg = await readUtf8File(svgFilePath)
  const encoded = Buffer.from(svg).toString('base64')
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.setContent(`<style>html,body{margin:0;background:white}img{display:block;max-width:none}</style><img id="svg" src="data:image/svg+xml;base64,${encoded}">`)
  const image = page.locator('#svg')
  await image.waitFor({ state: 'visible' })
  const pixelStats = await image.evaluate(async element => {
    const img = element as HTMLImageElement
    if (!img.complete) {
      await new Promise<void>((resolve, reject) => {
        img.addEventListener('load', () => resolve(), { once: true })
        img.addEventListener('error', () => reject(new Error('SVG 图片解码失败')), { once: true })
      })
    }
    if (typeof img.decode === 'function') await img.decode()
    const width = Math.max(1, Math.min(256, img.naturalWidth))
    const height = Math.max(1, Math.min(256, img.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('浏览器无法创建 Canvas 2D 上下文')
    context.drawImage(img, 0, 0, width, height)
    const pixels = context.getImageData(0, 0, width, height).data
    const colors = new Set<number>()
    let opaquePixels = 0
    for (let index = 0; index < pixels.length; index += 4) {
      const alpha = pixels[index + 3]
      if (alpha === 0) continue
      opaquePixels += 1
      colors.add((pixels[index] << 24) | (pixels[index + 1] << 16) | (pixels[index + 2] << 8) | alpha)
      if (colors.size > 8) break
    }
    return { naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight, opaquePixels, uniqueColors: colors.size }
  })
  if (pixelStats.naturalWidth < 2 || pixelStats.naturalHeight < 2) throw new Error('SVG 渲染尺寸为空')
  if (!pixelStats.opaquePixels || pixelStats.uniqueColors < 2) {
    throw new Error('SVG 渲染结果为空白：opaque=' + pixelStats.opaquePixels + ', colors=' + pixelStats.uniqueColors)
  }
  const buffer = await image.screenshot({ path: outputPath ? path.resolve(outputPath) : undefined })
  if (buffer.length < 100) throw new Error('SVG 渲染结果文件异常')
  return buffer
}
