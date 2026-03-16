import { ElectronAPI } from '@electron-toolkit/preload'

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

type CancelRequestResponse =
  | { ok: true; message: string }
  | { ok: false; message: string }

interface DOPAPI {
  startLogin: (agentId: string, password: string, requestId?: string) => Promise<LoginStartResponse>
  refetchCaptcha: (requestId?: string) => Promise<RefetchCaptchaResponse>
  recognizeCaptcha: (captchaBase64: string) => Promise<RecognizeCaptchaResponse>
  submitCaptcha: (captcha: string, requestId?: string) => Promise<LoginSubmitResponse>
  getCachedWorkspaceData: () => Promise<CachedWorkspaceResponse>
  getAccounts: (requestId?: string) => Promise<AccountsResponse>
  getReports: (requestId?: string) => Promise<ReportsResponse>
  createReportPdfs: (referenceIds: string[]) => Promise<CreateReportPdfsResponse>
  paySelected: (accountNumbers: string[], requestId?: string) => Promise<PaySelectedResponse>
  updateAslaas: (
    accountNumber: string,
    aslaasNumber: string,
    requestId?: string
  ) => Promise<UpdateAslaasResponse>
  updateSelectedAslaasRandom: (
    accountNumbers: string[],
    requestId?: string
  ) => Promise<BulkUpdateAslaasResponse>
  getSavedCredentials: () => Promise<SavedCredentialsResponse>
  resetState: () => Promise<ResetStateResponse>
  cancelRequest: (requestId: string) => Promise<CancelRequestResponse>
  onProgress: (callback: (data: { label: string }) => void) => () => void
}

declare global {
  interface Window {
    electron: ElectronAPI
    api: {
      dop: DOPAPI
    }
  }
}
