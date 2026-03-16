import { app, shell, BrowserWindow, ipcMain } from 'electron'
import { spawn } from 'node:child_process'
import { dirname, join } from 'path'
import { createRequire } from 'node:module'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import axios from 'axios'
axios.defaults.timeout = 45000
import fs from 'node:fs/promises'
import { JSDOM } from 'jsdom'
import { staticEntities } from './staticEntities'
import passwordEncryptor from './passwordEncryptor'

type LoginStartResponse =
  | { ok: true; captchaBase64: string }
  | { ok: false; message: string }

type RefetchCaptchaResponse =
  | { ok: true; captchaBase64: string }
  | { ok: false; message: string }

type RecognizeCaptchaResponse =
  | { ok: true; text: string }
  | { ok: false; message: string }

type LoginSubmitResponse =
  | { ok: true; message: string }
  | { ok: false; message: string }

type AccountRow = {
  serialNumber: number
  accountNumber: string
  name: string
  denomination: string
  monthsPaid: string
  nextPaymentDate: string
  aslaasNumber: string
  aslaasStatus: 'known' | 'unknown'
}

type AccountsResponse =
  | { ok: true; accounts: AccountRow[] }
  | { ok: false; message: string }

type ReportRow = {
  serialNumber: number
  accountNumber: string
  denomination: string
  numberOfInstallments: string
  rebateFee: string
  defaultFee: string
  aslaasNumber: string
  installmentStatus: string
  referenceNumber: string
  createdAt: string
}

type ReportsResponse =
  | { ok: true; reports: ReportRow[] }
  | { ok: false; message: string }

type CachedWorkspaceResponse = {
  accounts: AccountRow[]
  reports: ReportRow[]
}

type CreateReportPdfsResponse =
  | { ok: true; files: string[]; outputDir: string; message: string }
  | { ok: false; message: string }

type SavedCredentialsResponse = {
  agentId: string
  password: string
}

type ResetStateResponse = {
  ok: true
  message: string
}

type PaySelectedResponse =
  | { ok: true; message: string }
  | { ok: false; message: string }

type UpdateAslaasResponse =
  | { ok: true; message: string; accountNumber: string; aslaasNumber: string }
  | { ok: false; message: string }

type BulkUpdateAslaasResponse =
  | { ok: true; message: string; updates: Array<{ accountNumber: string; aslaasNumber: string }> }
  | { ok: false; message: string }

type LegacyState = 'DASHBOARD' | 'ACCOUNTS' | 'AGENT_LIST' | 'REPORTS' | 'ASLAAS_UPDATE'

type CancelRequestResponse =
  | { ok: true; message: string }
  | { ok: false; message: string }

let pendingLogin:
  | {
      agentId: string
      password: string
      encryptKey: string
      formURL: string
      captchaURL: string
      referer: string
    }
  | null = null

let activeSession:
  | {
      agentId: string
      referer: string
      lastPage: string
      state: LegacyState
    }
  | null = null

const activeRequestControllers = new Map<string, AbortController>()
let mainWindow: BrowserWindow | null = null

function sendProgress(label: string): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('dop:progress', { label })
  }
}

const require = createRequire(import.meta.url)
const pdfmake = require('pdfmake')
const tesseract = require('tesseract.js') as typeof import('tesseract.js')
const tesseractEng = require('@tesseract.js-data/eng') as {
  code: string
  gzip: boolean
  langPath: string
}
const latestAccountNameByNumber = new Map<string, string>()
let latestReportsSnapshot: ReportRow[] = []
let captchaOcrWorkerPromise: Promise<import('tesseract.js').Worker> | null = null

function bundledPdfAssetPath(...parts: string[]): string {
  const baseDir = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources')
  return join(baseDir, 'rd_printer', ...parts)
}

pdfmake.addFonts({
  Roboto: {
    normal: bundledPdfAssetPath('fonts', 'Manrope-Regular.ttf'),
    bold: bundledPdfAssetPath('fonts', 'Manrope-Bold.ttf'),
    italics: bundledPdfAssetPath('fonts', 'Manrope-Regular.ttf'),
    bolditalics: bundledPdfAssetPath('fonts', 'Manrope-Medium.ttf')
  }
})

function logStep(message: string): void {
  const ts = new Date().toISOString()
  console.log(`[DOP][${ts}] ${message}`)
}

async function getCaptchaOcrWorker(): Promise<import('tesseract.js').Worker> {
  if (!captchaOcrWorkerPromise) {
    captchaOcrWorkerPromise = (async () => {
      const worker = await tesseract.createWorker(tesseractEng.code, 1, {
        langPath: tesseractEng.langPath,
        gzip: tesseractEng.gzip,
        logger: () => {}
      })
      await worker.setParameters({
        tessedit_pageseg_mode: tesseract.PSM.SINGLE_WORD,
        tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
      })
      return worker
    })().catch((error) => {
      captchaOcrWorkerPromise = null
      throw error
    })
  }
  return captchaOcrWorkerPromise
}

function normalizeCaptchaText(value: string): string {
  return value.replace(/[^A-Za-z0-9]/g, '').trim()
}

function isAbortError(error: unknown): boolean {
  if (error instanceof Error) {
    const message = error.message.toLowerCase()
    return error.name === 'AbortError' || message.includes('canceled') || message.includes('aborted')
  }
  return false
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const abortErr = new Error('Request cancelled by user.')
    abortErr.name = 'AbortError'
    throw abortErr
  }
}

function startRequestController(requestId?: string): {
  signal?: AbortSignal
  cleanup: () => void
} {
  if (!requestId) {
    return { signal: undefined, cleanup: () => {} }
  }
  const controller = new AbortController()
  activeRequestControllers.set(requestId, controller)
  logStep(`Registered cancellable request id=${requestId}`)
  return {
    signal: controller.signal,
    cleanup: () => {
      if (activeRequestControllers.get(requestId) === controller) {
        activeRequestControllers.delete(requestId)
        logStep(`Cleaned request id=${requestId}`)
      }
    }
  }
}

function credentialsFilePath(): string {
  return join(app.getPath('userData'), 'dop_credentials.json')
}

function accountsCacheFilePath(): string {
  return join(app.getPath('userData'), 'dop_accounts_cache.json')
}

function reportsCacheFilePath(): string {
  return join(app.getPath('userData'), 'dop_reports_cache.json')
}

function isAccountRow(value: unknown): value is AccountRow {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return (
    typeof row.serialNumber === 'number' &&
    typeof row.accountNumber === 'string' &&
    typeof row.name === 'string' &&
    typeof row.denomination === 'string' &&
    typeof row.monthsPaid === 'string' &&
    typeof row.nextPaymentDate === 'string' &&
    typeof row.aslaasNumber === 'string' &&
    (row.aslaasStatus === 'known' || row.aslaasStatus === 'unknown')
  )
}

function isReportRow(value: unknown): value is ReportRow {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return (
    typeof row.serialNumber === 'number' &&
    typeof row.accountNumber === 'string' &&
    typeof row.denomination === 'string' &&
    typeof row.numberOfInstallments === 'string' &&
    typeof row.rebateFee === 'string' &&
    typeof row.defaultFee === 'string' &&
    typeof row.aslaasNumber === 'string' &&
    typeof row.installmentStatus === 'string' &&
    typeof row.referenceNumber === 'string' &&
    typeof row.createdAt === 'string'
  )
}

function syncLatestAccountNames(accounts: AccountRow[]): void {
  latestAccountNameByNumber.clear()
  accounts.forEach((account) => {
    latestAccountNameByNumber.set(account.accountNumber, account.name)
  })
}

function buildKnownAslaasMap(accounts: AccountRow[], reports: ReportRow[]): Map<string, string> {
  const knownAslaasByAccount = new Map<string, string>()
  accounts.forEach((account) => {
    const value = account.aslaasNumber.trim()
    if (value.length > 0) {
      knownAslaasByAccount.set(account.accountNumber, value)
    }
  })
  reports.forEach((report) => {
    const value = report.aslaasNumber.trim()
    if (value.length > 0) {
      knownAslaasByAccount.set(report.accountNumber, value)
    }
  })
  return knownAslaasByAccount
}

function applyKnownAslaasNumbers(
  accounts: AccountRow[],
  knownAslaasByAccount: Map<string, string>
): AccountRow[] {
  return accounts.map((account) => {
    const knownAslaasNumber = knownAslaasByAccount.get(account.accountNumber)?.trim() || ''
    if (knownAslaasNumber.length === 0) {
      return {
        ...account,
        aslaasNumber: '',
        aslaasStatus: 'unknown'
      }
    }
    return {
      ...account,
      aslaasNumber: knownAslaasNumber,
      aslaasStatus: 'known'
    }
  })
}

async function enrichAccountsWithKnownAslaas(accounts: AccountRow[]): Promise<AccountRow[]> {
  const [cachedAccounts, cachedReports] = await Promise.all([readCachedAccounts(), readCachedReports()])
  const knownAslaasByAccount = buildKnownAslaasMap(cachedAccounts, cachedReports)
  return applyKnownAslaasNumbers(accounts, knownAslaasByAccount)
}

async function readJsonArrayCache<T>(
  filePath: string,
  guard: (value: unknown) => value is T
): Promise<T[]> {
  try {
    const raw = await fs.readFile(filePath, 'utf-8')
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(guard)
  } catch {
    return []
  }
}

async function writeJsonArrayCache<T>(filePath: string, rows: T[]): Promise<void> {
  await fs.mkdir(dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, JSON.stringify(rows, null, 2), 'utf-8')
}

async function readCachedAccounts(): Promise<AccountRow[]> {
  return readJsonArrayCache(accountsCacheFilePath(), isAccountRow)
}

async function writeCachedAccounts(accounts: AccountRow[]): Promise<void> {
  await writeJsonArrayCache(accountsCacheFilePath(), accounts)
}

async function readCachedReports(): Promise<ReportRow[]> {
  return readJsonArrayCache(reportsCacheFilePath(), isReportRow)
}

async function writeCachedReports(reports: ReportRow[]): Promise<void> {
  await writeJsonArrayCache(reportsCacheFilePath(), reports)
}

async function readSavedCredentials(): Promise<SavedCredentialsResponse> {
  try {
    const raw = await fs.readFile(credentialsFilePath(), 'utf-8')
    const parsed = JSON.parse(raw) as Partial<SavedCredentialsResponse>
    return {
      agentId: typeof parsed.agentId === 'string' ? parsed.agentId : '',
      password: typeof parsed.password === 'string' ? parsed.password : ''
    }
  } catch {
    return { agentId: '', password: '' }
  }
}

async function writeSavedCredentials(agentId: string, password: string): Promise<void> {
  const filePath = credentialsFilePath()
  await fs.mkdir(dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, JSON.stringify({ agentId, password }, null, 2), 'utf-8')
}

async function saveCredentialsIfChanged(agentId: string, password: string): Promise<void> {
  const existing = await readSavedCredentials()
  if (existing.agentId === agentId && existing.password === password) {
    logStep('Credentials unchanged, skipping save')
    return
  }
  await writeSavedCredentials(agentId, password)
  logStep('Credentials changed, saved to userData JSON')
}

function toAbsoluteDopUrl(url: string): string {
  try {
    return new URL(url, staticEntities.baseUrl).toString()
  } catch {
    return `${staticEntities.baseUrl}${url}`
  }
}

function getCaptchaDataUrl(contentType: string | undefined, data: Buffer): string {
  const mimeType = contentType?.split(';')[0]?.trim() || 'image/jpeg'
  return `data:${mimeType};base64,${data.toString('base64')}`
}

function stringsAreNotEmpty(stringArray: string[], entityTypes: string[]): void {
  if (stringArray.length !== entityTypes.length) {
    throw new Error('Incorrect usage: stringArray and entityTypes should have same length')
  }
  stringArray.forEach((singleString, i) => {
    if (singleString.length === 0) {
      throw new Error(`${entityTypes[i]} cannot be empty.`)
    }
  })
}

function getFirstMatch(searchString: string, regex: RegExp): string {
  const matchArray = searchString.match(regex)
  if (matchArray) {
    return matchArray[1]
  }
  return ''
}

function getAttributeValueFromHTMLID(
  htmlString: string,
  id: string,
  attribute: string = 'href'
): string {
  const value = new JSDOM(htmlString).window.document.getElementById(id)?.getAttribute(attribute)
  if (!value) {
    throw new Error(`Could not find ${attribute} for element id: ${id}`)
  }
  return value
}

async function clickLinkAndAdvance(
  session: { referer: string; lastPage: string; state: LegacyState },
  htmlId: string,
  pageCheck: string,
  nextState: LegacyState,
  signal?: AbortSignal
): Promise<void> {
  assertNotAborted(signal)
  logStep(`Navigating from state=${session.state} using link id="${htmlId}"`)
  const href = getAttributeValueFromHTMLID(session.lastPage, htmlId, 'href')
  const fullUrl = toAbsoluteDopUrl(href)
  logStep(`GET ${fullUrl}`)
  const response = await axios.get<string>(fullUrl, {
    headers: {
      ...staticEntities.headers.genericRequest,
      Referer: session.referer
    },
    signal
  })
  if (!response.data.includes(pageCheck)) {
    logStep(`Navigation failed page-check="${pageCheck}"`)
    throw new Error(`Legacy navigation failed at "${htmlId}"`)
  }
  session.lastPage = response.data
  session.referer = fullUrl
  session.state = nextState
  logStep(`Navigation success -> state=${nextState}`)
}

function extractAccounts(printPreviewHtml: string): AccountRow[] {
  const doc = new JSDOM(printPreviewHtml).window.document
  const rows: AccountRow[] = []
  for (let i = 0; ; i++) {
    const accountNumber = doc
      .getElementById(`HREF_CustomAgentRDAccountFG.ACCOUNT_NUMBER_ALL_ARRAY[${i}]`)
      ?.textContent?.trim()
    const name = doc
      .getElementById(`HREF_CustomAgentRDAccountFG.ACCOUNT_NAME_ALL_ARRAY[${i}]`)
      ?.textContent?.trim()
    if (!accountNumber || !name) {
      break
    }
    const denomination =
      doc
        .getElementById(`HREF_CustomAgentRDAccountFG.DEPOSIT_AMOUNT_ALL_ARRAY[${i}]`)
        ?.textContent?.trim() || ''
    const monthsPaid =
      doc
        .getElementById(`HREF_CustomAgentRDAccountFG.MONTH_PAID_UPTO_ALL_ARRAY[${i}]`)
        ?.textContent?.trim() || ''
    const nextPaymentDate =
      doc
        .getElementById(`HREF_CustomAgentRDAccountFG.NEXT_RD_INSTALLMENT_DATE_ALL_ARRAY[${i}]`)
        ?.textContent?.trim() || ''
    rows.push({
      serialNumber: i + 1,
      accountNumber,
      name,
      denomination,
      monthsPaid,
      nextPaymentDate,
      aslaasNumber: '',
      aslaasStatus: 'unknown'
    })
  }
  return rows
}

function parseDenominationToNumber(denomination: string): number {
  const cleaned = denomination.replace(/[^0-9.]/g, '')
  const parsed = Number.parseFloat(cleaned)
  return Number.isFinite(parsed) ? parsed : 0
}

function parseNextPaymentDate(dateText: string): number {
  const [dayText, monthText, yearText] = dateText.trim().split('-')
  if (!dayText || !monthText || !yearText) return 0
  const monthMap: Record<string, number> = {
    Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
    Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11
  }
  const day = Number.parseInt(dayText, 10)
  const year = Number.parseInt(yearText, 10)
  const month = monthMap[monthText]
  if (!Number.isFinite(day) || !Number.isFinite(year) || month === undefined) return 0
  return new Date(year, month, day).getTime()
}

function reportPdfOutputDir(): string {
  return join(app.getPath('downloads'), 'dop-reports')
}

function uniqueReportPdfRequestDir(): string {
  return join(reportPdfOutputDir(), `request-${Date.now()}`)
}

function sanitizeFilePart(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9._-]/g, '_')
  return cleaned.length > 0 ? cleaned : 'report'
}

function formatNumberText(value: number): string {
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(value)
}

function normalizeText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : ''
}

async function readBundledAssetAsDataUrl(filePath: string, mimeType: string): Promise<string> {
  const bytes = await fs.readFile(filePath)
  return `data:${mimeType};base64,${bytes.toString('base64')}`
}

function crunchIndexedHtml(
  htmlString: string,
  idAndKeys: Record<string, string>
): Record<string, string>[] {
  const doc = new JSDOM(htmlString).window.document
  const rows: Record<string, string>[] = []
  for (let i = 0; ; i++) {
    const row: Record<string, string> = {}
    let shouldStop = false
    row.SerialNumber = String(i + 1)
    for (const [idPrefix, label] of Object.entries(idAndKeys)) {
      const constructedId = `${idPrefix}[${i}]`
      const text = doc.getElementById(constructedId)?.textContent?.trim() || ''
      row[label] = text
      if (!text) {
        shouldStop = true
        break
      }
    }
    if (shouldStop) {
      break
    }
    rows.push(row)
  }
  return rows
}

function extractReports(printPreviewHtml: string): ReportRow[] {
  const rawRows = crunchIndexedHtml(printPreviewHtml, staticEntities.printPreviewMappings.reports)
  return rawRows.map((row, index) => ({
    serialNumber: index + 1,
    accountNumber: normalizeText(row['Account number']),
    denomination: normalizeText(row['Denomination']),
    numberOfInstallments: normalizeText(row['Number of installments']),
    rebateFee: normalizeText(row['Rebate fee']),
    defaultFee: normalizeText(row['Default fee']),
    aslaasNumber: normalizeText(row['Aslaas number']),
    installmentStatus: normalizeText(row['Installment status']),
    referenceNumber: normalizeText(row['Reference number']),
    createdAt: normalizeText(row['Created at'])
  }))
}

function buildReportPdfDocument(referenceNumber: string, rows: ReportRow[], logoDataUrl?: string) {
  const createdAt = rows[0]?.createdAt || ''
  const totalAmount = formatNumberText(
    rows.reduce((sum, row) => sum + parseDenominationToNumber(row.denomination), 0)
  )
  const headerColumns = [
    ...(logoDataUrl
      ? [
          {
            image: logoDataUrl,
            width: 140,
            margin: 20
          }
        ]
      : []),
    {
      text: `Agent Id : DOP.${activeSession?.agentId || ''}\nList Reference No: ${referenceNumber}\nTotal Amount: ${totalAmount}\nCreated Time: ${createdAt}`,
      margin: 20,
      bold: true
    }
  ]
  return {
    content: [
      {
        columns: headerColumns
      },
      {
        table: {
          body: [
            [
              'Account Name',
              'Account No.',
              'Denomination',
              'Installments',
              'Rebate',
              'Default Fee',
              'Total Deposit amount'
            ],
            ...rows.map((row) => [
              latestAccountNameByNumber.get(row.accountNumber) || '',
              row.accountNumber,
              row.denomination,
              row.numberOfInstallments,
              row.rebateFee,
              row.defaultFee,
              row.denomination
            ])
          ]
        }
      },
      {
        text: `Total amount: ${totalAmount}`,
        margin: 20,
        bold: true
      }
    ]
  }
}

// pdfmake 0.3.x beta sets bufferSize = Number.MAX_SAFE_INTEGER and passes it to
// stream.read(), which Node.js rejects for exceeding the 1GiB limit. Bypass
// getBuffer() and collect chunks via 'data' events using getStream() instead.
async function collectPdfBuffer(pdf: { getStream(): Promise<NodeJS.ReadableStream & { end(): void }> }): Promise<Buffer> {
  const stream = await pdf.getStream()
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = []
    stream.on('data', (chunk: Buffer) => chunks.push(chunk))
    stream.on('end', () => resolve(Buffer.concat(chunks)))
    stream.on('error', reject)
    stream.end()
  })
}

async function createReportPdfsByReferenceIds(referenceIds: string[]): Promise<{
  files: string[]
  outputDir: string
}> {
  const selectedIds = Array.from(
    new Set(referenceIds.map((value) => value.trim()).filter((value) => value.length > 0))
  )
  if (selectedIds.length === 0) {
    throw new Error('No report reference IDs selected.')
  }
  if (latestReportsSnapshot.length === 0) {
    throw new Error('No fetched report data available. Fetch reports first.')
  }

  const groupedReports = new Map<string, ReportRow[]>()
  latestReportsSnapshot.forEach((row) => {
    const existing = groupedReports.get(row.referenceNumber)
    if (existing) {
      existing.push(row)
    } else {
      groupedReports.set(row.referenceNumber, [row])
    }
  })

  const outputDir = uniqueReportPdfRequestDir()
  await fs.mkdir(outputDir, { recursive: true })
  const generatedFiles: string[] = []
  let logoDataUrl: string | undefined

  try {
    logoDataUrl = await readBundledAssetAsDataUrl(bundledPdfAssetPath('logo.png'), 'image/png')
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown error'
    logStep(`Report PDF logo unavailable, continuing without logo: ${message}`)
  }

  for (let index = 0; index < selectedIds.length; index += 1) {
    const referenceId = selectedIds[index]
    const rows = groupedReports.get(referenceId)
    if (!rows || rows.length === 0) {
      throw new Error(`No fetched rows found for reference number ${referenceId}.`)
    }
    const pdf = pdfmake.createPdf(buildReportPdfDocument(referenceId, rows, logoDataUrl))
    const filePath = join(outputDir, `${Date.now()}-${sanitizeFilePart(referenceId)}-${index}.pdf`)
    const pdfBuffer = await collectPdfBuffer(pdf)
    await fs.writeFile(filePath, pdfBuffer)
    generatedFiles.push(filePath)
  }

  return { files: generatedFiles, outputDir }
}

async function openGmailCompose(): Promise<void> {
  const gmailComposeUrl = 'https://mail.google.com/mail/u/0/#inbox?compose=new'
  try {
    await shell.openExternal(gmailComposeUrl, { activate: true })
  } catch (error) {
    logStep(
      `openExternal for Gmail failed: ${error instanceof Error ? error.message : 'unknown error'}`
    )
  }

  if (process.platform === 'linux') {
    try {
      const child = spawn('xdg-open', [gmailComposeUrl], {
        detached: true,
        stdio: 'ignore'
      })
      child.unref()
    } catch (error) {
      logStep(`xdg-open fallback for Gmail failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    }
  }
}

function getFormData(htmlString: string): Record<string, string> {
  const doc = new JSDOM(htmlString).window.document
  const formElement = doc.getElementsByTagName('form')[0]
  if (!formElement) {
    throw new Error("Couldn't find form in HTML page")
  }
  const allInputs = doc.querySelectorAll('form input')
  if (!allInputs || allInputs.length === 0) {
    throw new Error("Couldn't find form inputs in HTML page")
  }
  const formData: Record<string, string> = {}
  allInputs.forEach((input) => {
    const name = input.getAttribute('name') || ''
    const value = input.getAttribute('value') || ''
    if (!name.startsWith('Action')) {
      formData[name] = value
    }
  })
  return formData
}

async function ensureAgentListState(session: {
  referer: string
  lastPage: string
  state: LegacyState
}, signal?: AbortSignal): Promise<void> {
  assertNotAborted(signal)
  if (session.state === 'REPORTS') {
    try {
      await clickLinkAndAdvance(session, 'Accounts', 'Agent Enquire & Update Screen', 'ACCOUNTS', signal)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error'
      logStep(`REPORTS -> ACCOUNTS direct navigation failed: ${message}`)
      await clickLinkAndAdvance(session, 'Dashboard', 'For Your Immediate Action', 'DASHBOARD', signal)
      await clickLinkAndAdvance(session, 'Accounts', 'Agent Enquire & Update Screen', 'ACCOUNTS', signal)
    }
  }
  if (session.state === 'ASLAAS_UPDATE') {
    await clickLinkAndAdvance(session, 'Accounts', 'Agent Enquire & Update Screen', 'ACCOUNTS', signal)
  }
  if (session.state === 'DASHBOARD') {
    await clickLinkAndAdvance(session, 'Accounts', 'Agent Enquire & Update Screen', 'ACCOUNTS', signal)
  }
  if (session.state === 'ACCOUNTS') {
    await clickLinkAndAdvance(
      session,
      'Agent Enquire & Update Screen',
      'Deposit Accounts List',
      'AGENT_LIST',
      signal
    )
  }
  if (session.state !== 'AGENT_LIST') {
    throw new Error(`Session is not in AGENT_LIST state. Current state=${session.state}`)
  }
}

async function fetchAccountsFromPrintPreview(session: {
  referer: string
  lastPage: string
  state: LegacyState
}, signal?: AbortSignal): Promise<AccountRow[]> {
  assertNotAborted(signal)
  await ensureAgentListState(session, signal)
  const printPreviewHref = getAttributeValueFromHTMLID(session.lastPage, 'HREF_printPreview', 'href')
  const printPreviewUrl = toAbsoluteDopUrl(printPreviewHref)
  logStep(`Fetching print preview: ${printPreviewUrl}`)
  const printResponse = await axios.get<string>(printPreviewUrl, {
    headers: {
      ...staticEntities.headers.genericRequest,
      Referer: session.referer
    },
    signal
  })
  if (!printResponse.data.includes('Deposit Accounts')) {
    throw new Error('Could not open account print preview page.')
  }
  const accounts = await enrichAccountsWithKnownAslaas(extractAccounts(printResponse.data))
  syncLatestAccountNames(accounts)
  logStep(`Extracted accounts count=${accounts.length}`)
  return accounts
}

async function ensureReportsState(session: {
  referer: string
  lastPage: string
  state: LegacyState
}, signal?: AbortSignal): Promise<void> {
  assertNotAborted(signal)
  if (session.state === 'DASHBOARD') {
    await clickLinkAndAdvance(session, 'Accounts', 'Agent Enquire & Update Screen', 'ACCOUNTS', signal)
  }
  if (session.state === 'ASLAAS_UPDATE') {
    await clickLinkAndAdvance(session, 'Accounts', 'Agent Enquire & Update Screen', 'ACCOUNTS', signal)
  }
  if (session.state === 'AGENT_LIST') {
    await clickLinkAndAdvance(session, 'Accounts', 'Agent Enquire & Update Screen', 'ACCOUNTS', signal)
  }
  if (session.state === 'ACCOUNTS') {
    await clickLinkAndAdvance(session, 'Reports', 'Recurring Deposit Installment Report', 'REPORTS', signal)
  }
  if (session.state !== 'REPORTS') {
    throw new Error(`Session is not in REPORTS state. Current state=${session.state}`)
  }
}

async function ensureAslaasUpdateState(session: {
  referer: string
  lastPage: string
  state: LegacyState
}, signal?: AbortSignal): Promise<void> {
  assertNotAborted(signal)
  if (session.state === 'REPORTS') {
    await clickLinkAndAdvance(session, 'Accounts', 'Agent Enquire & Update Screen', 'ACCOUNTS', signal)
  }
  if (session.state === 'AGENT_LIST') {
    await clickLinkAndAdvance(session, 'Accounts', 'Agent Enquire & Update Screen', 'ACCOUNTS', signal)
  }
  if (session.state === 'DASHBOARD') {
    await clickLinkAndAdvance(session, 'Accounts', 'Agent Enquire & Update Screen', 'ACCOUNTS', signal)
  }
  if (session.state === 'ACCOUNTS') {
    await clickLinkAndAdvance(
      session,
      'Update ASLAAS Number',
      'Link ASLAAS Number for RD Account',
      'ASLAAS_UPDATE',
      signal
    )
  }
  if (session.state !== 'ASLAAS_UPDATE') {
    throw new Error(`Session is not in ASLAAS_UPDATE state. Current state=${session.state}`)
  }
}

async function updateAslaasNumber(
  session: { referer: string; lastPage: string; state: LegacyState },
  accountNumber: string,
  aslaasNumber: string,
  signal?: AbortSignal
): Promise<void> {
  assertNotAborted(signal)
  await ensureAslaasUpdateState(session, signal)
  const entryPage = session.lastPage
  const entryReferer = session.referer
  const loadConfirmUrlPart = getFirstMatch(entryPage, staticEntities.regex.formURL)
  stringsAreNotEmpty([loadConfirmUrlPart], ['ASLAAS update form URL'])
  const loadConfirmUrl = toAbsoluteDopUrl(loadConfirmUrlPart)
  const loadConfirmBody = {
    ...getFormData(entryPage),
    'CustomAgentAslaasNoFG.RD_ACC_NO': accountNumber,
    'CustomAgentAslaasNoFG.ASLAAS_NO': aslaasNumber,
    'Action.LOAD_CONFIRM_PAGE': 'Continue',
    JS_ENABLED_FLAG: 'Y'
  }

  logStep(`Posting ASLAAS confirmation request for account=${accountNumber}`)
  const confirmResponse = await axios.post<string>(
    loadConfirmUrl,
    new URLSearchParams(loadConfirmBody).toString(),
    {
      headers: {
        ...staticEntities.headers.genericRequest,
        Referer: entryReferer
      },
      signal
    }
  )
  if (
    !/Preview Confirmation Details/i.test(confirmResponse.data) &&
    !/AddUpdateAslaasNoConfirmation/i.test(confirmResponse.data)
  ) {
    throw new Error('Could not open ASLAAS update confirmation page.')
  }

  const updateUrlPart = getFirstMatch(confirmResponse.data, staticEntities.regex.formURL)
  stringsAreNotEmpty([updateUrlPart], ['ASLAAS final update form URL'])
  const updateUrl = toAbsoluteDopUrl(updateUrlPart)
  const updateBody = {
    ...getFormData(confirmResponse.data),
    'Action.ADD_FIELD_SUBMIT': 'Add/Update',
    JS_ENABLED_FLAG: 'Y'
  }

  logStep(`Posting ASLAAS final update for account=${accountNumber}`)
  const updateResponse = await axios.post<string>(updateUrl, new URLSearchParams(updateBody).toString(), {
    headers: {
      ...staticEntities.headers.genericRequest,
      Referer: loadConfirmUrl
    },
    signal
  })
  if (
    !/Record Updated Successfully/i.test(updateResponse.data) ||
    !/Link ASLAAS Number for RD Account/i.test(updateResponse.data)
  ) {
    throw new Error('ASLAAS update failed.')
  }

  session.lastPage = updateResponse.data
  session.referer = updateUrl
  session.state = 'ASLAAS_UPDATE'
}

function createRandomAslaasNumber(usedNumbers: Set<string>): string {
  for (;;) {
    const next = String(100000 + Math.floor(Math.random() * 900000))
    if (!usedNumbers.has(next)) {
      usedNumbers.add(next)
      return next
    }
  }
}

async function fetchReportsFromPrintPreview(session: {
  referer: string
  lastPage: string
  state: LegacyState
}, signal?: AbortSignal): Promise<ReportRow[]> {
  assertNotAborted(signal)
  await ensureReportsState(session, signal)
  const printPreviewHref = getAttributeValueFromHTMLID(session.lastPage, 'HREF_printPreview', 'href')
  const printPreviewUrl = toAbsoluteDopUrl(printPreviewHref)
  logStep(`Fetching report print preview: ${printPreviewUrl}`)
  const printResponse = await axios.get<string>(printPreviewUrl, {
    headers: {
      ...staticEntities.headers.genericRequest,
      Referer: session.referer
    },
    signal
  })
  if (!/Recurring Deposit Installment Report/i.test(printResponse.data)) {
    throw new Error('Could not open report print preview page.')
  }
  const reports = extractReports(printResponse.data)
  latestReportsSnapshot = reports
  logStep(`Extracted report rows count=${reports.length}`)
  return reports
}

async function payOneBatchByIndices(
  session: { referer: string; lastPage: string; state: LegacyState },
  indices: number[],
  signal?: AbortSignal
): Promise<{ ok: true } | { ok: false; message: string }> {
  assertNotAborted(signal)
  await ensureAgentListState(session, signal)
  const agentListPage = session.lastPage
  const agentListReferer = session.referer
  const prepFormUrlPart = getFirstMatch(agentListPage, staticEntities.regex.formURL)
  stringsAreNotEmpty([prepFormUrlPart], ['Payment prep form URL'])
  const prepFormUrl = toAbsoluteDopUrl(prepFormUrlPart)
  logStep(`Payment prep form URL=${prepFormUrl}`)

  const existingFormData = getFormData(agentListPage)
  Object.keys(existingFormData).forEach((formKey) => {
    if (formKey.startsWith('CustomAgentRDAccountFG')) {
      delete existingFormData[formKey]
    }
  })
  const selectedKv: Record<string, string> = {}
  indices.forEach((idx) => {
    selectedKv[`CustomAgentRDAccountFG.SELECT_INDEX_ARRAY[${idx}]`] = String(idx)
  })

  const prepBody = {
    ...existingFormData,
    'CustomAgentRDAccountFG.PAY_MODE_SELECTED_FOR_TRN': 'C',
    'Action.SAVE_ACCOUNTS': 'Save',
    JS_ENABLED_FLAG: 'Y',
    ...selectedKv
  }
  logStep('Posting payment prep request (Action.SAVE_ACCOUNTS)')
  const prepResponse = await axios.post<string>(prepFormUrl, new URLSearchParams(prepBody).toString(), {
    headers: {
      ...staticEntities.headers.genericRequest,
      Referer: agentListReferer
    },
    signal
  })
  if (!prepResponse.data.includes('Pay All Saved Installments')) {
    logStep('Payment prep page did not contain expected marker')
    return { ok: false, message: 'Could not prepare selected accounts for payment.' }
  }
  logStep('Payment prep successful, got "Pay All Saved Installments" page')

  const payFormUrlPart = getFirstMatch(prepResponse.data, staticEntities.regex.formURL)
  stringsAreNotEmpty([payFormUrlPart], ['Final payment form URL'])
  const payFormUrl = toAbsoluteDopUrl(payFormUrlPart)
  const payFormData = getFormData(prepResponse.data)
  const payBody = {
    ...payFormData,
    'Action.PAY_ALL_SAVED_INSTALLMENTS': 'Pay All Saved Installments'
  }

  logStep('Posting final payment request (Action.PAY_ALL_SAVED_INSTALLMENTS)')
  const payResponse = await axios.post<string>(payFormUrl, new URLSearchParams(payBody).toString(), {
    headers: {
      ...staticEntities.headers.genericRequest,
      Referer: prepFormUrl
    },
    signal
  })
  if (!/Payment successful/i.test(payResponse.data)) {
    logStep('Final payment response missing success marker')
    return { ok: false, message: 'Payment request failed.' }
  }
  logStep('Payment successful for current batch')
  await returnToAccountsStateAfterPayment(session, payResponse.data, payFormUrl, signal)
  return { ok: true }
}

async function returnToAccountsStateAfterPayment(
  session: { referer: string; lastPage: string; state: LegacyState },
  paymentPageHtml: string,
  paymentPageUrl: string,
  signal?: AbortSignal
): Promise<void> {
  assertNotAborted(signal)
  session.lastPage = paymentPageHtml
  session.referer = paymentPageUrl

  if (
    paymentPageHtml.includes('Department of Post Agent Login : Deposit Accounts') ||
    paymentPageHtml.includes('View Saved Installments')
  ) {
    session.state = 'AGENT_LIST'
    logStep('Payment response already returned to Deposit Accounts list; reusing current page')
    return
  }

  logStep('Attempting to return session to ACCOUNTS state after payment')
  try {
    await clickLinkAndAdvance(session, 'Accounts', 'Agent Enquire & Update Screen', 'ACCOUNTS', signal)
    logStep('Returned to ACCOUNTS directly from payment page')
    return
  } catch (directError) {
    const directMessage = directError instanceof Error ? directError.message : 'unknown error'
    logStep(`Direct return to ACCOUNTS failed: ${directMessage}`)
  }

  logStep('Trying fallback route: payment page -> DASHBOARD -> ACCOUNTS')
  await clickLinkAndAdvance(session, 'Dashboard', 'For Your Immediate Action', 'DASHBOARD', signal)
  await clickLinkAndAdvance(session, 'Accounts', 'Agent Enquire & Update Screen', 'ACCOUNTS', signal)
  logStep('Returned to ACCOUNTS via DASHBOARD fallback')
}

function createWindow(): void {
  // Create the browser window.
  mainWindow = new BrowserWindow({
    title: 'EASY DOP',
    width: 900,
    height: 670,
    show: false,
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow!.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(() => {
  // Set app user model id for windows
  electronApp.setAppUserModelId('com.electron')

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // IPC test
  ipcMain.on('ping', () => console.log('pong'))

  ipcMain.handle(
    'dop:startLogin',
    async (
      _event,
      payload: { agentId: string; password: string; requestId?: string }
    ): Promise<LoginStartResponse> => {
      const requestId = payload.requestId
      const { signal, cleanup } = startRequestController(requestId)
      try {
        const agentId = payload.agentId?.trim() || ''
        const password = payload.password || ''
        logStep(`startLogin called for agentId="${agentId}"`)
        stringsAreNotEmpty([agentId, password], ['Agent ID', 'Password'])
        activeSession = null
        try {
          await saveCredentialsIfChanged(agentId, password)
        } catch (saveError) {
          const saveErrorMessage =
            saveError instanceof Error ? saveError.message : 'Unknown save error'
          logStep(`Failed to save credentials: ${saveErrorMessage}`)
        }

        logStep(`Fetching login page: ${staticEntities.loginURL}`)
        const loginPageResponse = await axios.get<string>(staticEntities.loginURL, {
          headers: {
            ...staticEntities.headers.genericRequest,
            Referer: staticEntities.baseUrl
          },
          signal
        })
        const loginPage = loginPageResponse.data
        logStep('Login page fetched')

        const captchaURL = getFirstMatch(loginPage, staticEntities.regex.captchaURL)
        const encryptKey = getFirstMatch(loginPage, staticEntities.regex.encryptKey)
        const formURL = getFirstMatch(loginPage, staticEntities.regex.formURL)
        stringsAreNotEmpty([captchaURL, encryptKey, formURL], ['Captcha URL', 'Encrypt Key', 'Form URL'])
        logStep(`Extracted formURL="${formURL}", captchaURL="${captchaURL}"`)

        logStep('Fetching captcha image')
        const captchaResponse = await axios.get(toAbsoluteDopUrl(captchaURL), {
          headers: {
            ...staticEntities.headers.genericRequest,
            Referer: staticEntities.loginURL
          },
          responseType: 'arraybuffer',
          signal
        })
        const captchaBuffer = Buffer.from(captchaResponse.data)
        logStep(`Captcha fetched, bytes=${captchaBuffer.length}`)

        pendingLogin = {
          agentId,
          password,
          encryptKey,
          formURL,
          captchaURL,
          referer: staticEntities.loginURL
        }

        return {
          ok: true,
          captchaBase64: getCaptchaDataUrl(captchaResponse.headers['content-type'], captchaBuffer)
        }
      } catch (error) {
        if (isAbortError(error)) {
          logStep('startLogin cancelled by user')
          pendingLogin = null
          return { ok: false, message: 'Request cancelled.' }
        }
        const message = error instanceof Error ? error.message : 'Failed to start login.'
        logStep(`startLogin failed: ${message}`)
        pendingLogin = null
        return { ok: false, message }
      } finally {
        cleanup()
      }
    }
  )

  ipcMain.handle(
    'dop:refetchCaptcha',
    async (_event, payload?: { requestId?: string }): Promise<RefetchCaptchaResponse> => {
      const requestId = payload?.requestId
      const { signal, cleanup } = startRequestController(requestId)
      try {
        if (!pendingLogin) {
          logStep('refetchCaptcha aborted: no pending login')
          return { ok: false, message: 'No pending login. Enter credentials first.' }
        }

        const { agentId, password } = pendingLogin
        logStep(`refetchCaptcha called for agentId="${agentId}"`)
        logStep(`Fetching login page: ${staticEntities.loginURL}`)
        const loginPageResponse = await axios.get<string>(staticEntities.loginURL, {
          headers: {
            ...staticEntities.headers.genericRequest,
            Referer: staticEntities.baseUrl
          },
          signal
        })
        const loginPage = loginPageResponse.data
        const captchaURL = getFirstMatch(loginPage, staticEntities.regex.captchaURL)
        const encryptKey = getFirstMatch(loginPage, staticEntities.regex.encryptKey)
        const formURL = getFirstMatch(loginPage, staticEntities.regex.formURL)
        stringsAreNotEmpty([captchaURL, encryptKey, formURL], ['Captcha URL', 'Encrypt Key', 'Form URL'])

        const captchaResponse = await axios.get(toAbsoluteDopUrl(captchaURL), {
          headers: {
            ...staticEntities.headers.genericRequest,
            Referer: staticEntities.loginURL
          },
          responseType: 'arraybuffer',
          signal
        })
        const captchaBuffer = Buffer.from(captchaResponse.data)

        pendingLogin = {
          agentId,
          password,
          encryptKey,
          formURL,
          captchaURL,
          referer: staticEntities.loginURL
        }
        logStep(`Refetched captcha, bytes=${captchaBuffer.length}`)
        return {
          ok: true,
          captchaBase64: getCaptchaDataUrl(captchaResponse.headers['content-type'], captchaBuffer)
        }
      } catch (error) {
        if (isAbortError(error)) {
          logStep('refetchCaptcha cancelled by user')
          return { ok: false, message: 'Request cancelled.' }
        }
        const message = error instanceof Error ? error.message : 'Failed to refetch captcha.'
        logStep(`refetchCaptcha failed: ${message}`)
        return { ok: false, message }
      } finally {
        cleanup()
      }
    }
  )

  ipcMain.handle(
    'dop:recognizeCaptcha',
    async (_event, payload: { captchaBase64: string }): Promise<RecognizeCaptchaResponse> => {
      try {
        const captchaBase64 = `${payload?.captchaBase64 || ''}`.trim()
        if (!captchaBase64) {
          return { ok: false, message: 'Captcha image unavailable.' }
        }
        const worker = await getCaptchaOcrWorker()
        const result = await worker.recognize(captchaBase64)
        return { ok: true, text: normalizeCaptchaText(result.data.text || '') }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Captcha OCR failed.'
        logStep(`recognizeCaptcha failed: ${message}`)
        return { ok: false, message }
      }
    }
  )

  ipcMain.handle(
    'dop:submitCaptcha',
    async (_event, payload: { captcha: string; requestId?: string }): Promise<LoginSubmitResponse> => {
      const requestId = payload.requestId
      const { signal, cleanup } = startRequestController(requestId)
      try {
        const captcha = payload.captcha?.trim() || ''
        logStep(`submitCaptcha called, captcha length=${captcha.length}`)
        stringsAreNotEmpty([captcha], ['Captcha'])
        if (!pendingLogin) {
          logStep('submitCaptcha aborted: no pending login')
          return { ok: false, message: 'No pending login. Start login again.' }
        }

        const { agentId, password, encryptKey, formURL, referer } = pendingLogin
        logStep(`Submitting auth form for agentId="${agentId}" to formURL="${formURL}"`)
        const postBody = { ...staticEntities.loginPostBody }
        postBody.__JS_ENCRYPT_KEY__ = encryptKey
        postBody['AuthenticationFG.USER_PRINCIPAL'] = agentId
        postBody['AuthenticationFG.ACCESS_CODE'] = passwordEncryptor(password, encryptKey)
        postBody['AuthenticationFG.VERIFICATION_CODE'] = captcha
        const afterLoginResponse = await axios.post<string>(
          `${staticEntities.baseUrl}${formURL}`,
          new URLSearchParams(postBody).toString(),
          {
            headers: {
              ...staticEntities.headers.login,
              Referer: referer
            },
            signal
          }
        )
        const afterLoginPage = afterLoginResponse.data

        const success = /For Your Immediate Action/i.test(afterLoginPage)
        if (!success) {
          logStep('Authentication response did not match expected dashboard marker')
          return { ok: false, message: 'Authentication failed. Check captcha or credentials.' }
        }

        logStep('Authentication successful, session initialized at DASHBOARD')
        activeSession = {
          agentId,
          referer: `${staticEntities.baseUrl}${formURL}`,
          lastPage: afterLoginPage,
          state: 'DASHBOARD'
        }
        pendingLogin = null
        return { ok: true, message: 'Authentication successful.' }
      } catch (error) {
        if (isAbortError(error)) {
          logStep('submitCaptcha cancelled by user')
          return { ok: false, message: 'Request cancelled.' }
        }
        const message = error instanceof Error ? error.message : 'Authentication failed.'
        logStep(`submitCaptcha failed: ${message}`)
        return { ok: false, message }
      } finally {
        cleanup()
      }
    }
  )

  ipcMain.handle(
    'dop:getCachedWorkspaceData',
    async (): Promise<CachedWorkspaceResponse> => {
      const [accounts, reports] = await Promise.all([readCachedAccounts(), readCachedReports()])
      syncLatestAccountNames(accounts)
      latestReportsSnapshot = reports
      logStep(`Loaded cached workspace data: accounts=${accounts.length}, reports=${reports.length}`)
      return { accounts, reports }
    }
  )

  ipcMain.handle(
    'dop:updateAslaas',
    async (
      _event,
      payload: { accountNumber: string; aslaasNumber: string; requestId?: string }
    ): Promise<UpdateAslaasResponse> => {
      const requestId = payload.requestId
      const { signal, cleanup } = startRequestController(requestId)
      try {
        logStep('updateAslaas called')
        const accountNumber = `${payload.accountNumber || ''}`.trim()
        const aslaasNumber = `${payload.aslaasNumber || ''}`.trim()
        stringsAreNotEmpty([accountNumber, aslaasNumber], ['Account number', 'ASLAAS number'])
        if (!/^\d{6}$/.test(aslaasNumber)) {
          return { ok: false, message: 'ASLAAS number must be a 6 digit number.' }
        }
        if (!activeSession) {
          return { ok: false, message: 'No authenticated session. Please login again.' }
        }

        await updateAslaasNumber(activeSession, accountNumber, aslaasNumber, signal)

        const cachedAccounts = await readCachedAccounts()
        const nextAccounts = cachedAccounts.map((account) =>
          account.accountNumber === accountNumber
            ? { ...account, aslaasNumber, aslaasStatus: 'known' as const }
            : account
        )
        await writeCachedAccounts(nextAccounts)
        syncLatestAccountNames(nextAccounts)

        return {
          ok: true,
          message: `ASLAAS updated for account ${accountNumber}.`,
          accountNumber,
          aslaasNumber
        }
      } catch (error) {
        if (isAbortError(error)) {
          return { ok: false, message: 'Request cancelled.' }
        }
        const message = error instanceof Error ? error.message : 'Failed to update ASLAAS number.'
        logStep(`updateAslaas failed: ${message}`)
        return { ok: false, message }
      } finally {
        cleanup()
      }
    }
  )

  ipcMain.handle(
    'dop:updateSelectedAslaasRandom',
    async (
      _event,
      payload: { accountNumbers: string[]; requestId?: string }
    ): Promise<BulkUpdateAslaasResponse> => {
      const requestId = payload.requestId
      const { signal, cleanup } = startRequestController(requestId)
      try {
        logStep('updateSelectedAslaasRandom called')
        const accountNumbers = Array.isArray(payload.accountNumbers)
          ? payload.accountNumbers.map((value) => `${value}`.trim()).filter((value) => value.length > 0)
          : []
        if (accountNumbers.length === 0) {
          return { ok: false, message: 'No accounts selected for ASLAAS update.' }
        }
        if (!activeSession) {
          return { ok: false, message: 'No authenticated session. Please login again.' }
        }

        const uniqueAccountNumbers = Array.from(new Set(accountNumbers))
        const usedNumbers = new Set<string>()
        const updates: Array<{ accountNumber: string; aslaasNumber: string }> = []

        for (let i = 0; i < uniqueAccountNumbers.length; i++) {
          assertNotAborted(signal)
          const accountNumber = uniqueAccountNumbers[i]
          const aslaasNumber = createRandomAslaasNumber(usedNumbers)
          sendProgress(`Updating ASLAAS ${i + 1} of ${uniqueAccountNumbers.length} (${accountNumber})...`)
          await updateAslaasNumber(activeSession, accountNumber, aslaasNumber, signal)
          updates.push({ accountNumber, aslaasNumber })
        }

        const nextAccounts = (await readCachedAccounts()).map((account) => {
          const updated = updates.find((entry) => entry.accountNumber === account.accountNumber)
          if (!updated) return account
          return {
            ...account,
            aslaasNumber: updated.aslaasNumber,
            aslaasStatus: 'known' as const
          }
        })
        await writeCachedAccounts(nextAccounts)
        syncLatestAccountNames(nextAccounts)

        return {
          ok: true,
          message: `Updated ASLAAS for ${updates.length} selected account(s).`,
          updates
        }
      } catch (error) {
        if (isAbortError(error)) {
          logStep('updateSelectedAslaasRandom cancelled by user')
          return { ok: false, message: 'Request cancelled.' }
        }
        const message =
          error instanceof Error ? error.message : 'Failed to update ASLAAS numbers for selected accounts.'
        logStep(`updateSelectedAslaasRandom failed: ${message}`)
        return { ok: false, message }
      } finally {
        cleanup()
      }
    }
  )

  ipcMain.handle(
    'dop:getAccounts',
    async (_event, payload?: { requestId?: string }): Promise<AccountsResponse> => {
      const requestId = payload?.requestId
      const { signal, cleanup } = startRequestController(requestId)
      try {
        logStep('getAccounts called')
        if (!activeSession) {
          logStep('getAccounts aborted: no active session')
          return { ok: false, message: 'No authenticated session. Please login again.' }
        }
        logStep(`Current session state=${activeSession.state}`)
        const accounts = await fetchAccountsFromPrintPreview(activeSession, signal)
        await writeCachedAccounts(accounts)
        logStep(`Cached accounts snapshot rows=${accounts.length}`)
        return {
          ok: true,
          accounts
        }
      } catch (error) {
        if (isAbortError(error)) {
          logStep('getAccounts cancelled by user')
          return { ok: false, message: 'Request cancelled.' }
        }
        const message = error instanceof Error ? error.message : 'Failed to fetch account names.'
        logStep(`getAccounts failed: ${message}`)
        return { ok: false, message }
      } finally {
        cleanup()
      }
    }
  )

  ipcMain.handle(
    'dop:getReports',
    async (_event, payload?: { requestId?: string }): Promise<ReportsResponse> => {
      const requestId = payload?.requestId
      const { signal, cleanup } = startRequestController(requestId)
      try {
        logStep('getReports called')
        if (!activeSession) {
          logStep('getReports aborted: no active session')
          return { ok: false, message: 'No authenticated session. Please login again.' }
        }
        logStep(`Current session state=${activeSession.state}`)
        const reports = await fetchReportsFromPrintPreview(activeSession, signal)
        await writeCachedReports(reports)
        logStep(`Cached reports snapshot rows=${reports.length}`)
        return {
          ok: true,
          reports
        }
      } catch (error) {
        if (isAbortError(error)) {
          logStep('getReports cancelled by user')
          return { ok: false, message: 'Request cancelled.' }
        }
        const message = error instanceof Error ? error.message : 'Failed to fetch reports.'
        logStep(`getReports failed: ${message}`)
        return { ok: false, message }
      } finally {
        cleanup()
      }
    }
  )

  ipcMain.handle(
    'dop:createReportPdfs',
    async (_event, payload: { referenceIds: string[] }): Promise<CreateReportPdfsResponse> => {
      try {
        logStep('createReportPdfs called')
        const referenceIds = Array.isArray(payload.referenceIds) ? payload.referenceIds : []
        const result = await createReportPdfsByReferenceIds(referenceIds)
        const openDirResult = await shell.openPath(result.outputDir)
        if (openDirResult) {
          logStep(`createReportPdfs openPath warning: ${openDirResult}`)
        }
        await openGmailCompose()
        return {
          ok: true,
          files: result.files,
          outputDir: result.outputDir,
          message: `Created ${result.files.length} PDF file(s).`
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to create report PDFs.'
        logStep(`createReportPdfs failed: ${message}`)
        return { ok: false, message }
      }
    }
  )

  ipcMain.handle(
    'dop:paySelected',
    async (_event, payload: { accountNumbers: string[]; requestId?: string }): Promise<PaySelectedResponse> => {
      const requestId = payload.requestId
      const { signal, cleanup } = startRequestController(requestId)
      try {
        logStep('paySelected called')
        const selectedAccountNumbers = Array.isArray(payload.accountNumbers)
          ? payload.accountNumbers.map((v) => `${v}`.trim()).filter((v) => v.length > 0)
          : []
        if (selectedAccountNumbers.length === 0) {
          logStep('paySelected aborted: no valid account numbers')
          return { ok: false, message: 'No accounts selected for payment.' }
        }
        if (!activeSession) {
          logStep('paySelected aborted: no active session')
          return { ok: false, message: 'No authenticated session. Please login again.' }
        }

        const MAX_BATCH_TOTAL = 20000
        const pendingNumbers = new Set(selectedAccountNumbers)
        const paidNumbers: string[] = []
        let batchNo = 0

        while (pendingNumbers.size > 0) {
          assertNotAborted(signal)
          sendProgress(`Refreshing account list (batch ${batchNo + 1})...`)
          const accounts = await fetchAccountsFromPrintPreview(activeSession, signal)
          const selectedRows = accounts
            .filter((row) => pendingNumbers.has(row.accountNumber))
            .sort((a, b) => parseNextPaymentDate(a.nextPaymentDate) - parseNextPaymentDate(b.nextPaymentDate))
          if (selectedRows.length === 0) {
            logStep('No pending selected accounts found in refreshed list; stopping loop')
            break
          }
          const blockedRows = selectedRows.filter(
            (row) => row.aslaasStatus === 'known' && row.aslaasNumber.trim().length === 0
          )
          if (blockedRows.length > 0) {
            return {
              ok: false,
              message: `ASLAAS number missing for ${blockedRows.length} selected account(s). Update them before payment.`
            }
          }

          const batchRows: AccountRow[] = []
          let batchTotal = 0
          for (const row of selectedRows) {
            const amount = parseDenominationToNumber(row.denomination)
            if (amount > MAX_BATCH_TOTAL) {
              return {
                ok: false,
                message: `Account ${row.accountNumber} denomination exceeds 20,000 and cannot be auto-batched.`
              }
            }
            if (batchTotal + amount > MAX_BATCH_TOTAL) {
              continue
            }
            batchRows.push(row)
            batchTotal += amount
          }

          if (batchRows.length === 0) {
            return { ok: false, message: 'Could not build a valid payment batch under 20,000.' }
          }

          batchNo += 1
          const batchIndices = batchRows.map((row) => row.serialNumber - 1)
          logStep(
            `Processing payment batch #${batchNo}, accounts=${batchRows.length}, total=${batchTotal.toFixed(2)}`
          )
          assertNotAborted(signal)
          sendProgress(`Paying batch #${batchNo} — ${batchRows.length} account(s), ₹${batchTotal.toFixed(2)}...`)
          const batchResult = await payOneBatchByIndices(activeSession, batchIndices, signal)
          if (!batchResult.ok) {
            return batchResult
          }
          batchRows.forEach((row) => {
            pendingNumbers.delete(row.accountNumber)
            paidNumbers.push(row.accountNumber)
          })
        }

        if (pendingNumbers.size > 0) {
          return {
            ok: true,
            message: `Payment completed for ${paidNumbers.length} accounts. ${pendingNumbers.size} accounts remain pending.`
          }
        }
        return {
          ok: true,
          message: `Payment successful for ${paidNumbers.length} account(s) in ${batchNo} batch(es).`
        }
      } catch (error) {
        if (isAbortError(error)) {
          logStep('paySelected cancelled by user')
          return { ok: false, message: 'Request cancelled.' }
        }
        const message = error instanceof Error ? error.message : 'Payment request failed.'
        logStep(`paySelected failed: ${message}`)
        return { ok: false, message }
      } finally {
        cleanup()
      }
    }
  )

  ipcMain.handle('dop:getSavedCredentials', async (): Promise<SavedCredentialsResponse> => {
    const creds = await readSavedCredentials()
    logStep(`Loaded saved credentials: agentId length=${creds.agentId.length}`)
    return creds
  })

  ipcMain.handle('dop:resetState', async (): Promise<ResetStateResponse> => {
    pendingLogin = null
    activeSession = null
    latestReportsSnapshot = []
    latestAccountNameByNumber.clear()
    logStep('State reset requested: pendingLogin and activeSession cleared')
    return { ok: true, message: 'State reset complete.' }
  })

  ipcMain.handle(
    'dop:cancelRequest',
    async (_event, payload: { requestId: string }): Promise<CancelRequestResponse> => {
      const requestId = payload?.requestId?.trim()
      if (!requestId) {
        return { ok: false, message: 'Invalid request id.' }
      }
      const controller = activeRequestControllers.get(requestId)
      if (!controller) {
        return { ok: false, message: 'No active request found for this id.' }
      }
      controller.abort()
      activeRequestControllers.delete(requestId)
      logStep(`Cancelled request id=${requestId}`)
      return { ok: true, message: 'Cancellation requested.' }
    }
  )

  createWindow()

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
