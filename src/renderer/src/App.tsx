import { AlertTriangle, Loader2 } from 'lucide-react'
import { FormEvent, startTransition, useEffect, useMemo, useRef, useState } from 'react'
import { Alert } from '@renderer/components/ui/alert'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@renderer/components/ui/card'
import { Checkbox } from '@renderer/components/ui/checkbox'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { Select } from '@renderer/components/ui/select'
import { Separator } from '@renderer/components/ui/separator'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow
} from '@renderer/components/ui/table'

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

type SortBy = 'accountNumber' | 'name' | 'denomination' | 'nextPaymentDate'
type ActiveView = 'accounts' | 'reports'
type ThemeMode = 'dark' | 'light'
type PaymentBatch = {
  id: number
  accounts: AccountRow[]
  total: number
}

function parseDenominationToNumber(denomination: string): number {
  const cleaned = denomination.replace(/[^0-9.]/g, '')
  const parsed = Number.parseFloat(cleaned)
  return Number.isFinite(parsed) ? parsed : 0
}

function parseNextPaymentDate(dateText: string): number {
  const trimmed = dateText.trim()
  const [dayText, monthText, yearText] = trimmed.split('-')
  if (!dayText || !monthText || !yearText) return 0
  const monthMap: Record<string, number> = {
    Jan: 0,
    Feb: 1,
    Mar: 2,
    Apr: 3,
    May: 4,
    Jun: 5,
    Jul: 6,
    Aug: 7,
    Sep: 8,
    Oct: 9,
    Nov: 10,
    Dec: 11
  }
  const day = Number.parseInt(dayText, 10)
  const year = Number.parseInt(yearText, 10)
  const month = monthMap[monthText]
  if (!Number.isFinite(day) || !Number.isFinite(year) || month === undefined) return 0
  return new Date(year, month, day).getTime()
}

function parsePaymentDateParts(
  dateText: string
): { day: number; month: number; year: number } | null {
  const trimmed = dateText.trim()
  const [dayText, monthText, yearText] = trimmed.split('-')
  if (!dayText || !monthText || !yearText) return null
  const monthMap: Record<string, number> = {
    Jan: 0,
    Feb: 1,
    Mar: 2,
    Apr: 3,
    May: 4,
    Jun: 5,
    Jul: 6,
    Aug: 7,
    Sep: 8,
    Oct: 9,
    Nov: 10,
    Dec: 11
  }
  const day = Number.parseInt(dayText, 10)
  const year = Number.parseInt(yearText, 10)
  const month = monthMap[monthText]
  if (!Number.isFinite(day) || !Number.isFinite(year) || month === undefined) return null
  return { day, month, year }
}

function parseReportCreatedAt(dateText: string): number {
  const trimmed = dateText.trim()
  const match = trimmed.match(
    /^(\d{1,2})-([A-Za-z]{3})-(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})\s+(AM|PM)$/i
  )
  if (!match) return 0

  const [, dayText, monthText, yearText, hourText, minuteText, secondText, meridiem] = match
  const monthMap: Record<string, number> = {
    Jan: 0,
    Feb: 1,
    Mar: 2,
    Apr: 3,
    May: 4,
    Jun: 5,
    Jul: 6,
    Aug: 7,
    Sep: 8,
    Oct: 9,
    Nov: 10,
    Dec: 11
  }
  const day = Number.parseInt(dayText, 10)
  const month = monthMap[monthText]
  const year = Number.parseInt(yearText, 10)
  let hours = Number.parseInt(hourText, 10)
  const minutes = Number.parseInt(minuteText, 10)
  const seconds = Number.parseInt(secondText, 10)

  if (
    !Number.isFinite(day) ||
    month === undefined ||
    !Number.isFinite(year) ||
    !Number.isFinite(hours) ||
    !Number.isFinite(minutes) ||
    !Number.isFinite(seconds)
  ) {
    return 0
  }

  const normalizedMeridiem = meridiem.toUpperCase()
  if (normalizedMeridiem === 'PM' && hours < 12) hours += 12
  if (normalizedMeridiem === 'AM' && hours === 12) hours = 0

  return new Date(year, month, day, hours, minutes, seconds).getTime()
}

function fuzzyMatch(query: string, value: string): boolean {
  const q = query.trim().toLowerCase()
  const target = value.toLowerCase()
  if (q.length === 0) return true
  if (target.includes(q)) return true
  let qi = 0
  for (let i = 0; i < target.length && qi < q.length; i++) {
    if (target[i] === q[qi]) qi += 1
  }
  return qi === q.length
}

function formatAmount(value: number): string {
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(value)
}

function buildBatches(rows: AccountRow[], maxBatchTotal: number): {
  batches: PaymentBatch[]
  unbatchable: AccountRow[]
} {
  const ordered = [...rows].sort((a, b) => parseNextPaymentDate(a.nextPaymentDate) - parseNextPaymentDate(b.nextPaymentDate))
  const batches: PaymentBatch[] = []
  const unbatchable: AccountRow[] = []
  let current: AccountRow[] = []
  let currentTotal = 0

  const flushCurrent = (): void => {
    if (current.length === 0) return
    batches.push({
      id: batches.length + 1,
      accounts: current,
      total: currentTotal
    })
    current = []
    currentTotal = 0
  }

  ordered.forEach((row) => {
    const amount = parseDenominationToNumber(row.denomination)
    if (amount > maxBatchTotal) {
      unbatchable.push(row)
      return
    }
    if (currentTotal + amount > maxBatchTotal) {
      flushCurrent()
    }
    current.push(row)
    currentTotal += amount
  })
  flushCurrent()
  return { batches, unbatchable }
}

function createRequestId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

type HelpLang = 'en' | 'kn' | 'hi' | 'te' | 'ta' | 'mr'

const HELP_CONTENT: Record<HelpLang, { label: string; steps: string[] }> = {
  en: {
    label: 'English',
    steps: [
      'Click Login to open the login panel. Enter your Agent ID and password, then click Fetch Captcha.',
      'A captcha image appears. OCR tries to auto-fill it — if it does, a red warning appears. Always verify before clicking Login.',
      'If the captcha is wrong, click Refetch Captcha to load a new one.',
      'After login, accounts are automatically fetched from the DOP server.',
      "Select accounts using the checkboxes. Use Due ≤ 15th or Due > 15th to quickly select this month's accounts by day cutoff. For a custom range, set the From and To dates and click Select in Range — this respects your active search and filters.",
      'Click Pay Selected to process payments. Accounts are paid in ascending due date order, in batches of max ₹20,000 each. Use Preview Batches to see the grouping before paying.',
      'To set an ASLAAS number, click Update ASLAAS on any row. For bulk random assignment, select accounts and click Random ASLAAS.',
      'Switch to the Reports/Lists tab to fetch installment reports. Select references and click Create And Send to generate PDFs and open Gmail.',
      'A status bar at the bottom shows the current server operation in real time — requests run one at a time and cannot be concurrent.',
      'Click Cancel Request to abort an ongoing operation, or HARD RESET to clear the session and start fresh.'
    ]
  },
  kn: {
    label: 'ಕನ್ನಡ',
    steps: [
      'ಲಾಗಿನ್ ಫಲಕ ತೆರೆಯಲು Login ಕ್ಲಿಕ್ ಮಾಡಿ. ನಿಮ್ಮ Agent ID ಮತ್ತು ಪಾಸ್‌ವರ್ಡ್ ನಮೂದಿಸಿ, ನಂತರ Fetch Captcha ಕ್ಲಿಕ್ ಮಾಡಿ.',
      'ಕ್ಯಾಪ್ಚಾ ಚಿತ್ರ ಕಾಣಿಸುತ್ತದೆ. OCR ಸ್ವಯಂ-ಭರ್ತಿ ಮಾಡಿದರೆ ಕೆಂಪು ಎಚ್ಚರಿಕೆ ತೋರಿಸುತ್ತದೆ — Login ಮೊದಲು ಪರಿಶೀಲಿಸಿ.',
      'ಕ್ಯಾಪ್ಚಾ ತಪ್ಪಾಗಿದ್ದರೆ ಹೊಸ ಕ್ಯಾಪ್ಚಾ ತರಲು Refetch Captcha ಕ್ಲಿಕ್ ಮಾಡಿ.',
      'ಲಾಗಿನ್ ನಂತರ DOP ಸರ್ವರ್‌ನಿಂದ ಖಾತೆಗಳು ಸ್ವಯಂಚಾಲಿತವಾಗಿ ಲೋಡ್ ಆಗುತ್ತವೆ.',
      'ಚೆಕ್‌ಬಾಕ್ಸ್ ಬಳಸಿ ಖಾತೆ ಆಯ್ಕೆ ಮಾಡಿ. ಈ ತಿಂಗಳಿನ ಖಾತೆಗಳಿಗೆ Due ≤ 15th ಅಥವಾ Due > 15th ಬಳಸಿ. ಕಸ್ಟಮ್ ವ್ಯಾಪ್ತಿಗೆ From ಮತ್ತು To ದಿನಾಂಕ ಹೊಂದಿಸಿ Select in Range ಕ್ಲಿಕ್ ಮಾಡಿ — ಇದು ಸಕ್ರಿಯ ಶೋಧ ಮತ್ತು ಫಿಲ್ಟರ್ ಗಣನೆಗೆ ತೆಗೆದುಕೊಳ್ಳುತ್ತದೆ.',
      'ಪಾವತಿ ಮಾಡಲು Pay Selected ಕ್ಲಿಕ್ ಮಾಡಿ. ಖಾತೆಗಳನ್ನು ದೇಯ ದಿನಾಂಕ ಕ್ರಮದಲ್ಲಿ ಗರಿಷ್ಠ ₹20,000 ಬ್ಯಾಚ್‌ಗಳಲ್ಲಿ ಪಾವತಿಸಲಾಗುತ್ತದೆ. Preview Batches ಬಳಸಿ ಮೊದಲು ಗುಂಪಾಗಿಸಿ ನೋಡಿ.',
      'ASLAAS ಸಂಖ್ಯೆ ನವೀಕರಿಸಲು ಯಾವುದೇ ಸಾಲಿನಲ್ಲಿ Update ASLAAS ಕ್ಲಿಕ್ ಮಾಡಿ. ಸಾಮೂಹಿಕ ಯಾದೃಚ್ಛಿಕಕ್ಕೆ Random ASLAAS ಬಳಸಿ.',
      'ಕಂತು ವರದಿ ಪಡೆಯಲು Reports/Lists ಟ್ಯಾಬ್‌ಗೆ ಹೋಗಿ. ಉಲ್ಲೇಖ ಆಯ್ಕೆ ಮಾಡಿ Create And Send ಕ್ಲಿಕ್ ಮಾಡಿ.',
      'ಕೆಳಭಾಗದ ಸ್ಥಿತಿ ಪಟ್ಟಿ ಪ್ರಸ್ತುತ ಸರ್ವರ್ ಕಾರ್ಯಾಚರಣೆ ತೋರಿಸುತ್ತದೆ — ವಿನಂತಿಗಳು ಒಂದೊಂದಾಗಿ ಮಾತ್ರ ನಡೆಯಬಹುದು.',
      'ನಡೆಯುತ್ತಿರುವ ಕಾರ್ಯಾಚರಣೆ ನಿಲ್ಲಿಸಲು Cancel Request ಕ್ಲಿಕ್ ಮಾಡಿ, ಸೆಷನ್ ಮುಚ್ಚಲು HARD RESET ಕ್ಲಿಕ್ ಮಾಡಿ.'
    ]
  },
  hi: {
    label: 'हिंदी',
    steps: [
      'लॉगिन पैनल खोलने के लिए Login क्लिक करें। Agent ID और पासवर्ड दर्ज करें, फिर Fetch Captcha क्लिक करें।',
      'कैप्चा छवि दिखेगी। OCR इसे स्वतः भरे तो लाल चेतावनी दिखती है — Login से पहले ज़रूर जाँचें।',
      'कैप्चा गलत हो तो नया पाने के लिए Refetch Captcha क्लिक करें।',
      'लॉगिन के बाद DOP सर्वर से खाते स्वचालित रूप से लोड होते हैं।',
      'चेकबॉक्स से खाते चुनें। इस महीने के खातों के लिए Due ≤ 15th या Due > 15th उपयोग करें। कस्टम रेंज के लिए From और To तारीख सेट कर Select in Range क्लिक करें — यह सक्रिय खोज और फ़िल्टर का ध्यान रखता है।',
      'भुगतान के लिए Pay Selected क्लिक करें। खाते देय तिथि के क्रम में अधिकतम ₹20,000 के बैचों में भुगतान किए जाते हैं। भुगतान से पहले Preview Batches से समूह देखें।',
      'ASLAAS नंबर के लिए किसी पंक्ति में Update ASLAAS क्लिक करें। बल्क यादृच्छिक के लिए Random ASLAAS उपयोग करें।',
      'किस्त रिपोर्ट के लिए Reports/Lists टैब पर जाएँ। संदर्भ चुनें और Create And Send क्लिक करें।',
      'नीचे का स्टेटस बार वर्तमान सर्वर ऑपरेशन दिखाता है — अनुरोध एक-एक करके ही चल सकते हैं।',
      'चल रही कार्रवाई रोकने के लिए Cancel Request, सत्र साफ़ करने के लिए HARD RESET क्लिक करें।'
    ]
  },
  te: {
    label: 'తెలుగు',
    steps: [
      'లాగిన్ ప్యానెల్ తెరవడానికి Login క్లిక్ చేయండి. Agent ID మరియు పాస్‌వర్డ్ నమోదు చేసి Fetch Captcha క్లిక్ చేయండి.',
      'కాప్చా చిత్రం కనిపిస్తుంది. OCR స్వయంగా పూరిస్తే ఎరుపు హెచ్చరిక వస్తుంది — Login ముందు తప్పనిసరిగా తనిఖీ చేయండి.',
      'కాప్చా తప్పు అయితే కొత్తది పొందడానికి Refetch Captcha క్లిక్ చేయండి.',
      'లాగిన్ తర్వాత DOP సర్వర్ నుండి ఖాతాలు స్వయంచాలకంగా లోడ్ అవుతాయి.',
      'చెక్‌బాక్స్‌లతో ఖాతాలు ఎంచుకోండి. ఈ నెల ఖాతాలకు Due ≤ 15th లేదా Due > 15th వాడండి. అనుకూల పరిధికి From మరియు To తేదీలు సెట్ చేసి Select in Range క్లిక్ చేయండి — ఇది చురుకైన శోధన మరియు ఫిల్టర్‌లను పాటిస్తుంది.',
      'చెల్లింపులకు Pay Selected క్లిక్ చేయండి. ఖాతాలు దేయ తేదీ వరుసలో గరిష్టంగా ₹20,000 బ్యాచ్‌లలో చెల్లించబడతాయి. చెల్లింపుకు ముందు Preview Batches తో సమూహాలు చూడండి.',
      'ASLAAS నంబర్‌కు ఏ వరుసలోనైనా Update ASLAAS క్లిక్ చేయండి. బల్క్ యాదృచ్ఛికానికి Random ASLAAS వాడండి.',
      'వాయిదా నివేదికలకు Reports/Lists ట్యాబ్‌కు వెళ్ళండి. రిఫరెన్స్‌లు ఎంచుకుని Create And Send క్లిక్ చేయండి.',
      'దిగువ స్థితి పట్టీ ప్రస్తుత సర్వర్ కార్యాచరణ చూపిస్తుంది — అభ్యర్థనలు ఒక్కొక్కటిగా మాత్రమే నడుస్తాయి.',
      'నడుస్తున్న కార్యాచరణను ఆపడానికి Cancel Request, సెషన్ క్లియర్ చేయడానికి HARD RESET క్లిక్ చేయండి.'
    ]
  },
  ta: {
    label: 'தமிழ்',
    steps: [
      'உள்நுழைவு பலகம் திறக்க Login கிளிக் செய்யுங்கள். Agent ID மற்றும் கடவுச்சொல் உள்ளிட்டு Fetch Captcha கிளிக் செய்யுங்கள்.',
      'கேப்ட்சா படம் தோன்றும். OCR தானாக நிரப்பினால் சிவப்பு எச்சரிக்கை காட்டும் — Login செய்முன் தவறாமல் சரிபார்க்கவும்.',
      'கேப்ட்சா தவறாக இருந்தால் புதியது பெற Refetch Captcha கிளிக் செய்யுங்கள்.',
      'உள்நுழைந்த பிறகு DOP சர்வரிலிருந்து கணக்குகள் தானாக ஏற்றப்படும்.',
      'சரிபெட்டிகளால் கணக்குகளை தேர்வு செய்யுங்கள். இந்த மாத கணக்குகளுக்கு Due ≤ 15th அல்லது Due > 15th பயன்படுத்தவும். தனிப்பயன் வரம்புக்கு From மற்றும் To தேதிகள் அமைத்து Select in Range கிளிக் செய்யுங்கள் — இது தற்போதைய தேடல் மற்றும் வடிகட்டிகளை கவனிக்கும்.',
      'கொடுப்பனவுகளுக்கு Pay Selected கிளிக் செய்யுங்கள். கணக்குகள் நிலுவை தேதி வரிசையில் அதிகபட்சம் ₹20,000 தொகுதிகளாக செலுத்தப்படும். முன்பு Preview Batches மூலம் குழுக்களை பார்க்கவும்.',
      'ASLAAS எண்ணுக்கு எந்த வரிசையிலும் Update ASLAAS கிளிக் செய்யுங்கள். மொத்த சீரற்றதுக்கு Random ASLAAS பயன்படுத்தவும்.',
      'தவணை அறிக்கைகளுக்கு Reports/Lists தாவலுக்கு மாறவும். குறிப்புகளை தேர்ந்தெடுத்து Create And Send கிளிக் செய்யுங்கள்.',
      'கீழே உள்ள நிலைப்பட்டி தற்போதைய சர்வர் செயல்பாட்டை காட்டும் — கோரிக்கைகள் ஒன்றன்பின் ஒன்றாக மட்டுமே இயங்கும்.',
      'நடந்துகொண்டிருக்கும் செயல்பாட்டை நிறுத்த Cancel Request, அமர்வை அழிக்க HARD RESET கிளிக் செய்யுங்கள்.'
    ]
  },
  mr: {
    label: 'मराठी',
    steps: [
      'लॉगिन पॅनेल उघडण्यासाठी Login क्लिक करा. Agent ID आणि पासवर्ड टाका, मग Fetch Captcha क्लिक करा.',
      'कॅप्चा चित्र दिसेल. OCR स्वयं-भरण करते तेव्हा लाल इशारा दिसतो — Login आधी तपासणे अनिवार्य आहे.',
      'कॅप्चा चुकीचा असल्यास नवीन मिळवण्यासाठी Refetch Captcha क्लिक करा.',
      'लॉगिन नंतर DOP सर्व्हरवरून खाती आपोआप लोड होतात.',
      'चेकबॉक्स वापरून खाती निवडा. या महिन्यातील खात्यांसाठी Due ≤ 15th किंवा Due > 15th वापरा. कस्टम श्रेणीसाठी From आणि To तारीख सेट करून Select in Range क्लिक करा — हे सक्रिय शोध आणि फिल्टर लक्षात घेते.',
      'पेमेंटसाठी Pay Selected क्लिक करा. खाती देय तारीख क्रमाने कमाल ₹20,000 च्या तुकड्यांमध्ये अदा केली जातात. आधी Preview Batches ने गटांची तपासणी करा.',
      'ASLAAS क्रमांकासाठी कोणत्याही रांगेत Update ASLAAS क्लिक करा. सामूहिक यादृच्छिकसाठी Random ASLAAS वापरा.',
      'हप्ता अहवालासाठी Reports/Lists टॅबवर जा. संदर्भ निवडा आणि Create And Send क्लिक करा.',
      'तळाशी स्टेटस बार सध्याची सर्व्हर क्रिया दाखवतो — विनंत्या एकावेळी एकच चालू शकतात.',
      'चालू कार्य थांबवण्यासाठी Cancel Request, सत्र साफ करण्यासाठी HARD RESET क्लिक करा.'
    ]
  }
}

function isSessionMissingMessage(message: string): boolean {
  return message.toLowerCase().includes('no authenticated session')
}

function App(): React.JSX.Element {
  const [activeView, setActiveView] = useState<ActiveView>('accounts')
  const [themeMode, setThemeMode] = useState<ThemeMode>('dark')
  const [agentId, setAgentId] = useState('')
  const [password, setPassword] = useState('')
  const [captcha, setCaptcha] = useState('')
  const [captchaBase64, setCaptchaBase64] = useState<string | null>(null)
  const [captchaOcrStatus, setCaptchaOcrStatus] = useState<'idle' | 'running' | 'done' | 'failed'>('idle')
  const [accounts, setAccounts] = useState<AccountRow[]>([])
  const [reports, setReports] = useState<ReportRow[]>([])
  const [selectedReportReferenceIds, setSelectedReportReferenceIds] = useState<string[]>([])
  const [accountsPerPage, setAccountsPerPage] = useState(25)
  const [currentPage, setCurrentPage] = useState(1)
  const [selectedAccountNumbers, setSelectedAccountNumbers] = useState<string[]>([])
  const [sortBy, setSortBy] = useState<SortBy>('accountNumber')
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc')
  const [searchQuery, setSearchQuery] = useState('')
  const [onlyCurrentMonth, setOnlyCurrentMonth] = useState(false)
  const [showOnlyBlankAslaas, setShowOnlyBlankAslaas] = useState(false)
  const [dueDateFrom, setDueDateFrom] = useState('')
  const [dueDateTo, setDueDateTo] = useState('')
  const [showBatchPreview, setShowBatchPreview] = useState(false)
  const [showLoginDialog, setShowLoginDialog] = useState(false)
  const [showAslaasDialog, setShowAslaasDialog] = useState(false)
  const [aslaasDialogAccount, setAslaasDialogAccount] = useState<AccountRow | null>(null)
  const [pendingAslaasNumber, setPendingAslaasNumber] = useState('')
  const [isCreatingReportPdfs, setIsCreatingReportPdfs] = useState(false)
  const [showHelpDialog, setShowHelpDialog] = useState(false)
  const [helpLanguage, setHelpLanguage] = useState<HelpLang>('en')
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [statusLabel, setStatusLabel] = useState('')
  const captchaOcrRequestRef = useRef(0)
  const captchaInputTouchedRef = useRef(false)
  const currentCaptchaValueRef = useRef('')

  useEffect(() => {
    let mounted = true
    const loadBootstrapData = async (): Promise<void> => {
      try {
        const [creds, cachedWorkspace] = await Promise.all([
          window.api.dop.getSavedCredentials(),
          window.api.dop.getCachedWorkspaceData()
        ])
        if (!mounted) return
        setAgentId(creds.agentId)
        setPassword(creds.password)
        setAccounts(cachedWorkspace.accounts)
        setReports(cachedWorkspace.reports)
        setActiveView(cachedWorkspace.accounts.length > 0 || cachedWorkspace.reports.length === 0 ? 'accounts' : 'reports')
      } catch {
        // Keep empty defaults if loading bootstrap data fails.
      }
    }
    void loadBootstrapData()
    return () => {
      mounted = false
    }
  }, [])

  useEffect(() => {
    try {
      const storedTheme = window.localStorage.getItem('dop-theme')
      if (storedTheme === 'light' || storedTheme === 'dark') {
        setThemeMode(storedTheme)
      }
    } catch {
      // Ignore local storage failures and keep the default theme.
    }
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = themeMode
    try {
      window.localStorage.setItem('dop-theme', themeMode)
    } catch {
      // Ignore local storage failures during theme persistence.
    }
  }, [themeMode])

  useEffect(() => {
    const unsubscribe = window.api.dop.onProgress(({ label }) => {
      setStatusLabel(label)
    })
    return unsubscribe
  }, [])

  useEffect(() => {
    if (!captchaBase64) {
      captchaOcrRequestRef.current += 1
      setCaptchaOcrStatus('idle')
      return
    }

    const requestId = captchaOcrRequestRef.current + 1
    captchaOcrRequestRef.current = requestId
    setCaptchaOcrStatus('running')

    void window.api.dop.recognizeCaptcha(captchaBase64)
      .then((response) => {
        if (captchaOcrRequestRef.current !== requestId) return
        if (!response.ok || !response.text) {
          setCaptchaOcrStatus('failed')
          return
        }
        startTransition(() => {
          if (!captchaInputTouchedRef.current || currentCaptchaValueRef.current.trim().length === 0) {
            setCaptcha(response.text)
            currentCaptchaValueRef.current = response.text
          }
          setCaptchaOcrStatus('done')
        })
      })
      .catch(() => {
        if (captchaOcrRequestRef.current !== requestId) return
        setCaptchaOcrStatus('failed')
      })
  }, [captchaBase64])

  const beginServerRequest = (requestIdPrefix: string): string => {
    const requestId = createRequestId(requestIdPrefix)
    setActiveRequestId(requestId)
    setIsLoading(true)
    return requestId
  }

  const finishServerRequest = (): void => {
    setActiveRequestId(null)
    setIsLoading(false)
    setStatusLabel('')
  }

  const loadAccounts = async (requestIdPrefix: string, label = 'Fetching account list from DOP server...'): Promise<boolean> => {
    const requestId = beginServerRequest(requestIdPrefix)
    setStatusLabel(label)
    try {
      const accountsResponse = await window.api.dop.getAccounts(requestId)
      if (!accountsResponse.ok) {
        if (isSessionMissingMessage(accountsResponse.message)) {
          setShowLoginDialog(true)
        }
        setMessage(accountsResponse.message)
        return false
      }
      setAccounts(accountsResponse.accounts)
      setCurrentPage(1)
      return true
    } finally {
      finishServerRequest()
    }
  }

  const startLogin = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    setMessage('')
    setCaptcha('')
    currentCaptchaValueRef.current = ''
    captchaInputTouchedRef.current = false
    const requestId = beginServerRequest('start-login')
    setStatusLabel('Fetching login page and captcha from DOP server...')

    try {
      const response = await window.api.dop.startLogin(agentId, password, requestId)
      if (!response.ok) {
        setCaptchaBase64(null)
        setMessage(response.message)
        return
      }
      setCaptchaBase64(response.captchaBase64)
      setShowLoginDialog(true)
      setMessage('Captcha fetched. Enter captcha and submit.')
    } catch {
      setCaptchaBase64(null)
      setMessage('Failed to fetch captcha.')
    } finally {
      finishServerRequest()
    }
  }

  const submitCaptcha = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    setMessage('')
    const requestId = beginServerRequest('submit-captcha')
    setStatusLabel('Authenticating with DOP server...')
    try {
      const response = await window.api.dop.submitCaptcha(captcha, requestId)
      if (!response.ok) {
        setMessage(response.message)
        return
      }
      setMessage('')
      setActiveView('accounts')
      setCaptcha('')
      currentCaptchaValueRef.current = ''
      setCaptchaBase64(null)
      captchaInputTouchedRef.current = false
      setShowLoginDialog(false)
      const loaded = await loadAccounts('get-accounts-login', 'Authenticated — fetching account list...')
      if (loaded) {
        setMessage('')
      }
      return
    } catch {
      setMessage('Authentication failed.')
    } finally {
      finishServerRequest()
    }
  }

  const refetchCaptcha = async (): Promise<void> => {
    setMessage('')
    const requestId = beginServerRequest('refetch-captcha')
    setStatusLabel('Fetching new captcha from DOP server...')
    try {
      const response = await window.api.dop.refetchCaptcha(requestId)
      if (!response.ok) {
        setMessage(response.message)
        return
      }
      setCaptcha('')
      currentCaptchaValueRef.current = ''
      captchaInputTouchedRef.current = false
      setCaptchaBase64(response.captchaBase64)
      setMessage('Captcha refreshed.')
    } catch {
      setMessage('Failed to refetch captcha.')
    } finally {
      finishServerRequest()
    }
  }

  const resetState = async (): Promise<void> => {
    const currentRequestId = activeRequestId
    setIsLoading(true)
    try {
      if (currentRequestId) {
        await window.api.dop.cancelRequest(currentRequestId)
      }
      const [response, cachedWorkspace] = await Promise.all([
        window.api.dop.resetState(),
        window.api.dop.getCachedWorkspaceData()
      ])
      setCaptchaBase64(null)
      setCaptcha('')
      currentCaptchaValueRef.current = ''
      captchaInputTouchedRef.current = false
      setActiveView(cachedWorkspace.accounts.length > 0 || cachedWorkspace.reports.length === 0 ? 'accounts' : 'reports')
      setCurrentPage(1)
      setAccounts(cachedWorkspace.accounts)
      setReports(cachedWorkspace.reports)
      setSelectedReportReferenceIds([])
      setSelectedAccountNumbers([])
      setSortBy('accountNumber')
      setSortDirection('asc')
      setSearchQuery('')
      setOnlyCurrentMonth(false)
      setShowOnlyBlankAslaas(false)
      setShowLoginDialog(false)
      setShowBatchPreview(false)
      setShowAslaasDialog(false)
      setAslaasDialogAccount(null)
      setPendingAslaasNumber('')
      setActiveRequestId(null)
      setMessage(response.message)
    } catch {
      setMessage('Failed to reset state.')
    } finally {
      finishServerRequest()
    }
  }

  const cancelActiveRequest = async (): Promise<void> => {
    if (!activeRequestId) {
      return
    }
    try {
      const response = await window.api.dop.cancelRequest(activeRequestId)
      setMessage(response.message)
    } catch {
      setMessage('Failed to send cancellation request.')
    }
  }

  const fetchReports = async (): Promise<void> => {
    setMessage('')
    const requestId = beginServerRequest('get-reports')
    setStatusLabel('Fetching installment reports from DOP server...')
    try {
      const response = await window.api.dop.getReports(requestId)
      if (!response.ok) {
        if (isSessionMissingMessage(response.message)) {
          setShowLoginDialog(true)
        }
        setMessage(response.message)
        return
      }
      setReports(response.reports)
      setSelectedReportReferenceIds([])
      setActiveView('reports')
      setMessage(`Fetched ${response.reports.length} report row(s).`)
    } catch {
      setMessage('Failed to fetch reports.')
    } finally {
      finishServerRequest()
    }
  }

  const accountNameByNumber = useMemo(() => {
    const entries = accounts.map((row) => [row.accountNumber, row.name] as const)
    return new Map(entries)
  }, [accounts])

  const groupedReports = useMemo(() => {
    const groups = new Map<string, ReportRow[]>()
    reports.forEach((row) => {
      const key = row.referenceNumber || 'Without Reference Number'
      const existing = groups.get(key)
      if (existing) {
        existing.push(row)
      } else {
        groups.set(key, [row])
      }
    })
    return Array.from(groups.entries())
      .map(([referenceNumber, rows]) => ({
        referenceNumber,
        rows,
        createdAt: rows[0]?.createdAt || '',
        createdAtTime: parseReportCreatedAt(rows[0]?.createdAt || ''),
        totalAmount: rows.reduce((sum, row) => sum + parseDenominationToNumber(row.denomination), 0)
      }))
      .sort((a, b) => {
        if (b.createdAtTime !== a.createdAtTime) {
          return b.createdAtTime - a.createdAtTime
        }
        return b.referenceNumber.localeCompare(a.referenceNumber)
      })
  }, [reports])

  const now = new Date()
  const currentMonth = now.getMonth()
  const currentYear = now.getFullYear()
  const filteredAccounts = accounts.filter((row) => {
    const haystack = `${row.name} ${row.accountNumber}`
    if (!fuzzyMatch(searchQuery, haystack)) return false
    if (onlyCurrentMonth) {
      const parts = parsePaymentDateParts(row.nextPaymentDate)
      if (!parts) return false
      if (parts.month !== currentMonth || parts.year !== currentYear) return false
    }
    if (showOnlyBlankAslaas && row.aslaasNumber.trim().length !== 0) return false
    return true
  })
  const sortedAccounts = [...filteredAccounts].sort((a, b) => {
    let left = 0
    let right = 0
    if (sortBy === 'accountNumber') {
      return sortDirection === 'asc'
        ? a.accountNumber.localeCompare(b.accountNumber)
        : b.accountNumber.localeCompare(a.accountNumber)
    }
    if (sortBy === 'name') {
      return sortDirection === 'asc' ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name)
    }
    if (sortBy === 'denomination') {
      left = parseDenominationToNumber(a.denomination)
      right = parseDenominationToNumber(b.denomination)
    } else {
      left = parseNextPaymentDate(a.nextPaymentDate)
      right = parseNextPaymentDate(b.nextPaymentDate)
    }
    return sortDirection === 'asc' ? left - right : right - left
  })
  const totalAccounts = sortedAccounts.length
  const totalPages = Math.max(1, Math.ceil(totalAccounts / accountsPerPage))
  const clampedCurrentPage = Math.min(currentPage, totalPages)
  const startIndex = (clampedCurrentPage - 1) * accountsPerPage
  const endIndex = startIndex + accountsPerPage
  const currentPageRows = sortedAccounts.slice(startIndex, endIndex)
  const selectedRowsForPreview = accounts.filter((row) => selectedAccountNumbers.includes(row.accountNumber))
  const { batches: previewBatches, unbatchable: previewUnbatchable } = buildBatches(
    selectedRowsForPreview,
    20000
  )
  const payableCurrentPageAccountNumbers = currentPageRows
    .filter((row) => !(row.aslaasStatus === 'known' && row.aslaasNumber.trim().length === 0))
    .map((row) => row.accountNumber)
  const currentPageAccountNumbers = currentPageRows.map((row) => row.accountNumber)
  const allCurrentPageSelected =
    payableCurrentPageAccountNumbers.length > 0 &&
    payableCurrentPageAccountNumbers.every((acNo) => selectedAccountNumbers.includes(acNo))

  const toggleReportReferenceSelection = (referenceId: string): void => {
    setSelectedReportReferenceIds((prev) =>
      prev.includes(referenceId) ? prev.filter((value) => value !== referenceId) : [...prev, referenceId]
    )
  }

  const createSelectedReportPdfs = async (): Promise<void> => {
    setMessage('')
    if (selectedReportReferenceIds.length === 0) {
      setMessage('Select at least one report reference number.')
      return
    }
    setIsCreatingReportPdfs(true)
    try {
      const response = await window.api.dop.createReportPdfs(selectedReportReferenceIds)
      if (!response.ok) {
        setMessage(response.message)
        return
      }
      setMessage(`${response.message} Saved in ${response.outputDir}`)
    } catch {
      setMessage('Failed to create report PDFs.')
    } finally {
      setIsCreatingReportPdfs(false)
    }
  }

  const toggleAccountSelection = (accountNumber: string): void => {
    setSelectedAccountNumbers((prev) =>
      prev.includes(accountNumber) ? prev.filter((acNo) => acNo !== accountNumber) : [...prev, accountNumber]
    )
  }

  const toggleCurrentPageSelection = (): void => {
    setSelectedAccountNumbers((prev) => {
      if (allCurrentPageSelected) {
        return prev.filter((acNo) => !currentPageAccountNumbers.includes(acNo))
      }
      const next = new Set(prev)
      payableCurrentPageAccountNumbers.forEach((acNo) => next.add(acNo))
      return Array.from(next)
    })
  }

  const paySelected = async (): Promise<void> => {
    setMessage('')
    const selectedRows = sortedAccounts.filter((row) => selectedAccountNumbers.includes(row.accountNumber))
    const blockedRows = selectedRows.filter(
      (row) => row.aslaasStatus === 'known' && row.aslaasNumber.trim().length === 0
    )
    if (blockedRows.length > 0) {
      setMessage('Some selected accounts are missing ASLAAS numbers. Update them before payment.')
      return
    }
    const accountNumbers = selectedRows.map((row) => row.accountNumber)
    if (accountNumbers.length === 0) {
      setMessage('Select at least one account to pay.')
      return
    }
    const paymentRequestId = beginServerRequest('pay-selected')
    setStatusLabel('Processing payment...')
    try {
      const response = await window.api.dop.paySelected(accountNumbers, paymentRequestId)
      if (response.ok) {
        setSelectedAccountNumbers([])
        const loaded = await loadAccounts('get-accounts-refresh', 'Payment done — refreshing account list...')
        if (loaded) {
          setMessage(response.message)
        }
        return
      }
      if (isSessionMissingMessage(response.message)) {
        setShowLoginDialog(true)
      }
      setMessage(response.message)
    } catch {
      setMessage('Payment request failed.')
    } finally {
      finishServerRequest()
    }
  }

  const selectByCurrentMonthDayCutoff = (operator: 'lte15' | 'gt15'): void => {
    const targets = filteredAccounts
      .filter((row) => {
        const parts = parsePaymentDateParts(row.nextPaymentDate)
        if (!parts) return false
        if (parts.month !== currentMonth || parts.year !== currentYear) return false
        if (row.aslaasStatus === 'known' && row.aslaasNumber.trim().length === 0) return false
        if (operator === 'lte15') return parts.day <= 15
        return parts.day > 15
      })
      .map((row) => row.accountNumber)
    setSelectedAccountNumbers((prev) => {
      const next = new Set(prev)
      targets.forEach((acNo) => next.add(acNo))
      return Array.from(next)
    })
    setMessage(
      operator === 'lte15'
        ? `Selected ${targets.length} account(s) with due date ≤ 15th of this month.`
        : `Selected ${targets.length} account(s) with due date > 15th of this month.`
    )
  }

  const selectByDueDateRange = (): void => {
    if (!dueDateFrom && !dueDateTo) {
      setMessage('Set at least one date to select by due date range.')
      return
    }
    const from = dueDateFrom ? new Date(dueDateFrom).getTime() : -Infinity
    const to = dueDateTo ? new Date(dueDateTo).getTime() : Infinity
    const targets = filteredAccounts
      .filter((row) => {
        if (row.aslaasStatus === 'known' && row.aslaasNumber.trim().length === 0) return false
        const ts = parseNextPaymentDate(row.nextPaymentDate)
        return ts >= from && ts <= to
      })
      .map((row) => row.accountNumber)
    setSelectedAccountNumbers((prev) => {
      const next = new Set(prev)
      targets.forEach((acNo) => next.add(acNo))
      return Array.from(next)
    })
    const rangeLabel = dueDateFrom && dueDateTo
        ? `${dueDateFrom} to ${dueDateTo}`
        : dueDateFrom
          ? `from ${dueDateFrom}`
          : `up to ${dueDateTo}`
    setMessage(`Selected ${targets.length} account(s) with due date ${rangeLabel}.`)
  }

  const updateSelectedAslaasRandom = async (): Promise<void> => {
    setMessage('')
    const selectedRows = sortedAccounts.filter((row) => selectedAccountNumbers.includes(row.accountNumber))
    const accountNumbers = selectedRows.map((row) => row.accountNumber)
    if (accountNumbers.length === 0) {
      setMessage('Select at least one account to update ASLAAS.')
      return
    }

    const requestId = beginServerRequest('update-selected-aslaas-random')
    setStatusLabel('Updating ASLAAS numbers on DOP server...')
    try {
      const response = await window.api.dop.updateSelectedAslaasRandom(accountNumbers, requestId)
      if (!response.ok) {
        if (isSessionMissingMessage(response.message)) {
          setShowLoginDialog(true)
        }
        setMessage(response.message)
        return
      }
      const updatedMap = new Map(
        response.updates.map((update) => [update.accountNumber, update.aslaasNumber] as const)
      )
      setAccounts((prev) =>
        prev.map((row) => {
          const aslaasNumber = updatedMap.get(row.accountNumber)
          if (!aslaasNumber) return row
          return {
            ...row,
            aslaasNumber,
            aslaasStatus: 'known'
          }
        })
      )
      setMessage(response.message)
    } catch {
      setMessage('Failed to update ASLAAS numbers for selected accounts.')
    } finally {
      finishServerRequest()
    }
  }

  const openAslaasDialog = (row: AccountRow): void => {
    setAslaasDialogAccount(row)
    setPendingAslaasNumber(row.aslaasNumber)
    setShowAslaasDialog(true)
  }

  const closeAslaasDialog = (): void => {
    setShowAslaasDialog(false)
    setAslaasDialogAccount(null)
    setPendingAslaasNumber('')
  }

  const submitAslaasUpdate = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (!aslaasDialogAccount) return
    const normalizedAslaasNumber = pendingAslaasNumber.trim()
    if (!/^\d{6}$/.test(normalizedAslaasNumber)) {
      setMessage('ASLAAS number must be a 6 digit number.')
      return
    }

    setMessage('')
    const requestId = beginServerRequest('update-aslaas')
    setStatusLabel('Updating ASLAAS number on DOP server...')
    try {
      const response = await window.api.dop.updateAslaas(
        aslaasDialogAccount.accountNumber,
        normalizedAslaasNumber,
        requestId
      )
      if (!response.ok) {
        if (isSessionMissingMessage(response.message)) {
          setShowLoginDialog(true)
        }
        setMessage(response.message)
        return
      }
      setAccounts((prev) =>
        prev.map((row) =>
          row.accountNumber === response.accountNumber
            ? {
                ...row,
                aslaasNumber: response.aslaasNumber,
                aslaasStatus: 'known'
              }
            : row
        )
      )
      closeAslaasDialog()
      setMessage(response.message)
    } catch {
      setMessage('Failed to update ASLAAS number.')
    } finally {
      finishServerRequest()
    }
  }

  return (
    <div className="flex min-h-screen w-full justify-center px-4 py-4">
      <main className="flex h-[calc(100vh-2rem)] w-full max-w-7xl flex-col gap-3 overflow-y-auto text-sm">
        <Card className="sticky top-0 z-20 border-[color:var(--app-border-strong)] bg-[color:var(--app-card-muted)]/95">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>EASY DOP</CardTitle>
              <CardDescription>
                {agentId ? `Agent ID: ${agentId}` : 'Session can expire anytime. Use Login to reconnect.'}
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                onClick={() => setShowHelpDialog(true)}
                type="button"
                title="How to use"
              >
                ? Help
              </Button>
              <Button
                variant={activeView === 'accounts' ? 'default' : 'secondary'}
                onClick={() => setActiveView('accounts')}
                type="button"
              >
                Accounts
              </Button>
              <Button
                variant={activeView === 'reports' ? 'default' : 'secondary'}
                onClick={() => setActiveView('reports')}
                type="button"
              >
                Reports/Lists
              </Button>
              <Button
                variant="outline"
                onClick={() => setThemeMode((current) => (current === 'dark' ? 'light' : 'dark'))}
                type="button"
              >
                {themeMode === 'dark' ? 'Light Mode' : 'Dark Mode'}
              </Button>
              <Button variant="default" disabled={isLoading} onClick={() => setShowLoginDialog(true)} type="button">
                Login
              </Button>
              <Button
                variant="outline"
                disabled={!activeRequestId}
                onClick={() => void cancelActiveRequest()}
                type="button"
              >
                Cancel Request
              </Button>
              <Button
                variant="destructive"
                onClick={() => void resetState()}
                type="button"
              >
                HARD RESET
              </Button>
            </div>
          </CardHeader>
        </Card>

        {activeView === 'accounts' ? (
          <>
            <Card>
              <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6">
                <div className="flex flex-wrap items-center gap-2 text-[color:var(--app-text-muted)]">
                  <Button
                    variant="outline"
                    disabled={isLoading}
                    onClick={() => void loadAccounts('get-accounts-refresh')}
                    type="button"
                  >
                    {isLoading ? 'Loading...' : 'Refresh Accounts'}
                  </Button>
                  <Button
                    disabled={isLoading}
                    onClick={() => void paySelected()}
                    type="button"
                  >
                    {isLoading ? 'Processing...' : `Pay Selected (${selectedAccountNumbers.length})`}
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={isLoading || selectedAccountNumbers.length === 0}
                    onClick={() => void updateSelectedAslaasRandom()}
                    type="button"
                  >
                    Random ASLAAS ({selectedAccountNumbers.length})
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={isLoading || selectedAccountNumbers.length === 0}
                    onClick={() => setShowBatchPreview(true)}
                    type="button"
                  >
                    Preview Batches
                  </Button>
                  <Button
                    variant="outline"
                    disabled={isLoading}
                    onClick={() => selectByCurrentMonthDayCutoff('lte15')}
                    type="button"
                  >
                    Due ≤ 15th
                  </Button>
                  <Button
                    variant="outline"
                    disabled={isLoading}
                    onClick={() => selectByCurrentMonthDayCutoff('gt15')}
                    type="button"
                  >
                    Due &gt; 15th
                  </Button>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="date"
                      value={dueDateFrom}
                      onChange={(e) => setDueDateFrom(e.target.value)}
                      className="h-10 rounded-lg border border-[color:var(--app-border)] bg-[color:var(--app-card-soft)] px-2 text-xs text-[color:var(--app-text)] focus:outline-none focus:ring-2 focus:ring-sky-500"
                    />
                    <span className="text-[color:var(--app-text-soft)]">→</span>
                    <input
                      type="date"
                      value={dueDateTo}
                      onChange={(e) => setDueDateTo(e.target.value)}
                      className="h-10 rounded-lg border border-[color:var(--app-border)] bg-[color:var(--app-card-soft)] px-2 text-xs text-[color:var(--app-text)] focus:outline-none focus:ring-2 focus:ring-sky-500"
                    />
                    <Button
                      variant="outline"
                      disabled={isLoading || (!dueDateFrom && !dueDateTo)}
                      onClick={() => selectByDueDateRange()}
                      type="button"
                    >
                      Select in Range
                    </Button>
                    {(dueDateFrom || dueDateTo) && (
                      <Button
                        variant="ghost"
                        type="button"
                        onClick={() => { setDueDateFrom(''); setDueDateTo('') }}
                      >
                        ✕
                      </Button>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    disabled={isLoading}
                    onClick={() => {
                      setSelectedAccountNumbers([])
                      setMessage('Selection cleared.')
                    }}
                    type="button"
                  >
                    Unselect All
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[color:var(--app-text-muted)]">
                  <Badge>Accounts per page</Badge>
                  <Select
                    value={accountsPerPage}
                    onChange={(e) => {
                      setAccountsPerPage(Number(e.target.value))
                      setCurrentPage(1)
                    }}
                  >
                    <option value={10}>10</option>
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                    <option value={150}>150</option>
                  </Select>
                  <Badge>Sort by</Badge>
                  <Select
                    value={sortBy}
                    onChange={(e) => {
                      setSortBy(e.target.value as SortBy)
                      setCurrentPage(1)
                    }}
                  >
                    <option value="accountNumber">Account Number</option>
                    <option value="name">Name</option>
                    <option value="denomination">Denomination</option>
                    <option value="nextPaymentDate">Next Payment Date</option>
                  </Select>
                  <Button
                    variant="secondary"
                    onClick={() => setSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'))}
                    type="button"
                  >
                    {sortDirection === 'asc' ? 'Asc' : 'Desc'}
                  </Button>
                  <Label className="flex items-center gap-2">
                    <Checkbox
                      checked={onlyCurrentMonth}
                      onChange={(e) => {
                        setOnlyCurrentMonth(e.target.checked)
                        setCurrentPage(1)
                      }}
                    />
                    <span>Only This Month</span>
                  </Label>
                  <Label className="flex items-center gap-2">
                    <Checkbox
                      checked={showOnlyBlankAslaas}
                      onChange={(e) => {
                        setShowOnlyBlankAslaas(e.target.checked)
                        setCurrentPage(1)
                      }}
                    />
                    <span>Only Blank ASLAAS</span>
                  </Label>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="pt-6">
                <Label className="flex flex-col gap-2">
                  <span>Search (name or account number)</span>
                  <Input
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value)
                      setCurrentPage(1)
                    }}
                    placeholder="Search names or account numbers ..."
                  />
                </Label>
              </CardContent>
            </Card>

            <Card className="overflow-hidden">
              <CardContent className="max-h-[65vh] overflow-auto p-0">
                <Table>
                  <TableHead className="sticky top-0 z-10 bg-[color:var(--app-card-strong)] shadow-[0_1px_0_0_var(--app-border)]">
                    <TableRow>
                      <TableHeaderCell>
                        <Checkbox
                          checked={allCurrentPageSelected}
                          disabled={payableCurrentPageAccountNumbers.length === 0}
                          onChange={() => toggleCurrentPageSelection()}
                        />
                      </TableHeaderCell>
                      <TableHeaderCell>#</TableHeaderCell>
                      <TableHeaderCell>Account Number</TableHeaderCell>
                      <TableHeaderCell>Name</TableHeaderCell>
                      <TableHeaderCell>Denomination</TableHeaderCell>
                      <TableHeaderCell>Months Paid</TableHeaderCell>
                      <TableHeaderCell>Next Payment Date</TableHeaderCell>
                      <TableHeaderCell>ASLAAS</TableHeaderCell>
                      <TableHeaderCell>Action</TableHeaderCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {currentPageRows.map((row) => (
                      <TableRow
                        key={`${row.accountNumber}-${row.serialNumber}`}
                        className="odd:bg-[color:var(--app-card)] even:bg-[color:var(--app-card-soft)]"
                      >
                        <TableCell>
                          <Checkbox
                            checked={selectedAccountNumbers.includes(row.accountNumber)}
                            disabled={row.aslaasStatus === 'known' && row.aslaasNumber.trim().length === 0}
                            onChange={() => toggleAccountSelection(row.accountNumber)}
                          />
                        </TableCell>
                        <TableCell>{row.serialNumber}</TableCell>
                        <TableCell>{row.accountNumber}</TableCell>
                        <TableCell>{row.name}</TableCell>
                        <TableCell>{row.denomination}</TableCell>
                        <TableCell>{row.monthsPaid}</TableCell>
                        <TableCell>{row.nextPaymentDate}</TableCell>
                        <TableCell>
                          {row.aslaasStatus === 'known'
                            ? row.aslaasNumber || 'Missing'
                            : 'Unknown'}
                        </TableCell>
                        <TableCell>
                          <Button
                            variant="secondary"
                            disabled={isLoading}
                            onClick={() => openAslaasDialog(row)}
                            type="button"
                          >
                            Update ASLAAS
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="flex flex-wrap items-center justify-between gap-2 pt-6 text-[color:var(--app-text)]">
                <p>
                  Total accounts: {totalAccounts} | Selected: {selectedAccountNumbers.length} | Page{' '}
                  {clampedCurrentPage} of {totalPages}
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    disabled={clampedCurrentPage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    type="button"
                  >
                    Previous
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={clampedCurrentPage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    type="button"
                  >
                    Next
                  </Button>
                </div>
              </CardContent>
            </Card>
          </>
        ) : (
          <>
            <Card>
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle>Recurring Deposit Reports</CardTitle>
                  <CardDescription>Grouped by list reference number from report print preview.</CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    disabled={isLoading}
                    onClick={() => void fetchReports()}
                    type="button"
                  >
                    {isLoading ? 'Fetching...' : 'Fetch Report'}
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={isCreatingReportPdfs || selectedReportReferenceIds.length === 0}
                    onClick={() => void createSelectedReportPdfs()}
                    type="button"
                  >
                    {isCreatingReportPdfs ? 'Working...' : `Create And Send (${selectedReportReferenceIds.length})`}
                  </Button>
                </div>
              </CardHeader>
            </Card>

            <Card>
              <CardContent className="pt-6">
                <p>
                  References: {groupedReports.length} | Selected: {selectedReportReferenceIds.length} | Rows: {reports.length}
                </p>
              </CardContent>
            </Card>

            <div className="flex flex-col gap-3">
              {groupedReports.map((group, index) => (
                <details
                  key={group.referenceNumber}
                  className="group rounded-xl border border-[color:var(--app-border)] bg-[color:var(--app-card)] text-[color:var(--app-text)]"
                  open={index === 0}
                >
                  <summary className="cursor-pointer list-none px-4 py-3 [&::-webkit-details-marker]:hidden">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="text-xs text-[color:var(--app-text-soft)] transition-transform group-open:rotate-90">
                          ▶
                        </span>
                        <Checkbox
                          checked={selectedReportReferenceIds.includes(group.referenceNumber)}
                          onChange={() => toggleReportReferenceSelection(group.referenceNumber)}
                          onClick={(event) => event.stopPropagation()}
                        />
                        <div className="flex min-w-0 flex-col">
                          <span className="truncate text-sm font-semibold tracking-[0.02em] text-[color:var(--app-text)]">
                            {group.referenceNumber}
                          </span>
                          <span className="text-xs text-[color:var(--app-text-soft)]">List reference number</span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[color:var(--app-text-muted)]">
                        <Badge>{group.rows.length} row(s)</Badge>
                        <span className="rounded-full border border-[color:var(--app-border)] bg-[color:var(--app-card-muted)] px-3 py-1 font-medium text-[color:var(--app-text-muted)]">
                          Total {formatAmount(group.totalAmount)}
                        </span>
                        <span className="rounded-full border border-[color:var(--app-border)] bg-[color:var(--app-card-muted)] px-3 py-1 text-[color:var(--app-text-soft)]">
                          Created {group.createdAt || 'Unavailable'}
                        </span>
                      </div>
                    </div>
                  </summary>
                  <div className="overflow-auto px-4 pb-4">
                    <Table className="text-xs">
                      <TableHead className="sticky top-0 z-10 bg-[color:var(--app-card-strong)] shadow-[0_1px_0_0_var(--app-border)]">
                        <TableRow>
                          <TableHeaderCell>#</TableHeaderCell>
                          <TableHeaderCell>Account</TableHeaderCell>
                          <TableHeaderCell>Denomination</TableHeaderCell>
                          <TableHeaderCell>Installments</TableHeaderCell>
                          <TableHeaderCell>Rebate</TableHeaderCell>
                          <TableHeaderCell>Default Fee</TableHeaderCell>
                          <TableHeaderCell>ASLAAS</TableHeaderCell>
                          <TableHeaderCell>Status</TableHeaderCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {group.rows.map((row) => (
                          <TableRow
                            key={`${group.referenceNumber}-${row.serialNumber}-${row.accountNumber}`}
                            className="odd:bg-[color:var(--app-card)] even:bg-[color:var(--app-card-soft)]"
                          >
                            <TableCell>{row.serialNumber}</TableCell>
                            <TableCell>
                              {accountNameByNumber.get(row.accountNumber)
                                ? `${accountNameByNumber.get(row.accountNumber)} (${row.accountNumber})`
                                : row.accountNumber}
                            </TableCell>
                            <TableCell>{row.denomination}</TableCell>
                            <TableCell>{row.numberOfInstallments}</TableCell>
                            <TableCell>{row.rebateFee}</TableCell>
                            <TableCell>{row.defaultFee}</TableCell>
                            <TableCell>{row.aslaasNumber}</TableCell>
                            <TableCell>{row.installmentStatus}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </details>
              ))}
              {reports.length === 0 ? (
                <Card className="border-dashed">
                  <CardContent className="p-6 text-center text-[color:var(--app-text-muted)]">
                    No report loaded yet. Use `Fetch Report`.
                  </CardContent>
                </Card>
              ) : null}
            </div>
          </>
        )}

        {message ? <Alert>{message}</Alert> : null}

        {isLoading && statusLabel ? (
          <div className="fixed bottom-0 left-0 right-0 z-40 border-t border-orange-400/25 bg-[color:var(--app-card-strong)] px-4 py-3 shadow-[0_-4px_32px_-8px_rgba(251,146,60,0.18)]">
            <div className="mx-auto flex max-w-7xl items-center gap-3">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-orange-400" />
              <span className="text-sm font-semibold text-[color:var(--app-text)]">{statusLabel}</span>
            </div>
          </div>
        ) : null}

        {showAslaasDialog && aslaasDialogAccount ? (
          <div className="fixed inset-0 z-50 flex items-start justify-center bg-[color:var(--app-overlay)] px-4 py-6 backdrop-blur-sm">
            <Card className="w-full max-w-lg border-[color:var(--app-border-strong)] bg-[color:var(--app-card-strong)] shadow-[0_24px_80px_-30px_rgba(15,23,42,0.95)]">
              <CardHeader className="flex flex-row items-start justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <CardTitle>Update ASLAAS</CardTitle>
                  <CardDescription>{aslaasDialogAccount.accountNumber}</CardDescription>
                </div>
                <Button variant="ghost" disabled={isLoading} onClick={closeAslaasDialog} type="button">
                  Close
                </Button>
              </CardHeader>
              <CardContent>
                <form className="flex flex-col gap-4" onSubmit={submitAslaasUpdate}>
                  <Label className="flex flex-col gap-2">
                    <span>New ASLAAS Number</span>
                    <Input
                      type="text"
                      inputMode="numeric"
                      pattern="\d{6}"
                      maxLength={6}
                      value={pendingAslaasNumber}
                      onChange={(e) => setPendingAslaasNumber(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      required
                    />
                  </Label>
                  <div className="flex justify-end">
                    <Button type="submit" disabled={isLoading}>
                      {isLoading ? 'Updating...' : 'Update'}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          </div>
        ) : null}

        {showBatchPreview ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[color:var(--app-overlay)] p-4">
            <Card className="max-h-[85vh] w-full max-w-3xl overflow-auto">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-semibold text-[color:var(--app-text)]">Payment Batch Preview</h2>
                <Button
                  variant="secondary"
                  onClick={() => setShowBatchPreview(false)}
                  type="button"
                >
                  Close
                </Button>
              </div>
              <p className="mb-3 text-sm text-[color:var(--app-text-muted)]">
                Selected: {selectedRowsForPreview.length} account(s) | Batches: {previewBatches.length}
              </p>

              <div className="flex flex-col gap-2">
                {previewBatches.map((batch) => (
                  <details
                    key={batch.id}
                    className="rounded-lg border border-[color:var(--app-border)] bg-[color:var(--app-card-muted)]"
                    open={batch.id === 1}
                  >
                    <summary className="cursor-pointer px-3 py-2">
                      #{batch.id} {batch.accounts.length} account(s) total {formatAmount(batch.total)}
                    </summary>
                    <div className="overflow-x-auto px-3 pb-3">
                      <Table className="text-xs">
                        <TableHead>
                          <TableRow className="text-[color:var(--app-text-muted)] hover:bg-transparent">
                            <TableHeaderCell className="py-1 pr-3">Account</TableHeaderCell>
                            <TableHeaderCell className="py-1 pr-3">Name</TableHeaderCell>
                            <TableHeaderCell className="py-1 pr-3">Denomination</TableHeaderCell>
                            <TableHeaderCell className="py-1 pr-3">Next Date</TableHeaderCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {batch.accounts.map((row) => (
                            <TableRow key={`${batch.id}-${row.accountNumber}`}>
                              <TableCell className="py-1 pr-3">{row.accountNumber}</TableCell>
                              <TableCell className="py-1 pr-3">{row.name}</TableCell>
                              <TableCell className="py-1 pr-3">{row.denomination}</TableCell>
                              <TableCell className="py-1 pr-3">{row.nextPaymentDate}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </details>
                ))}
              </div>

              {previewUnbatchable.length > 0 ? (
                <Alert className="mt-3 border-[color:var(--app-danger)] bg-[color:var(--app-danger-soft)] text-[color:var(--app-danger-text)]">
                  <p className="font-medium">Unbatchable (&gt; 20,000 denomination): {previewUnbatchable.length}</p>
                  <ul className="mt-1 list-disc pl-5">
                    {previewUnbatchable.map((row) => (
                      <li key={`unbatchable-${row.accountNumber}`}>
                        {row.accountNumber} - {row.name} - {row.denomination}
                      </li>
                    ))}
                  </ul>
                </Alert>
              ) : null}
            </Card>
          </div>
        ) : null}
      </main>

      {showLoginDialog ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-[color:var(--app-overlay)] px-4 py-6 backdrop-blur-sm">
          <Card className="mt-12 w-full max-w-lg border-[color:var(--app-border-strong)] bg-[color:var(--app-card-strong)] shadow-[0_24px_80px_-30px_rgba(15,23,42,0.95)] transition-transform duration-300 ease-out motion-safe:animate-[login-sheet_220ms_ease-out]">
            <CardHeader className="flex flex-row items-start justify-between gap-3">
              <div className="flex flex-col gap-1">
                <CardTitle>Login</CardTitle>
                <CardDescription>Reconnect without leaving the accounts workspace.</CardDescription>
              </div>
              <Button
                variant="ghost"
                disabled={isLoading}
                onClick={() => {
                  setShowLoginDialog(false)
                  setCaptcha('')
                  setCaptchaBase64(null)
                  currentCaptchaValueRef.current = ''
                  captchaInputTouchedRef.current = false
                }}
                type="button"
              >
                Close
              </Button>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <form className="flex flex-col gap-4" onSubmit={startLogin}>
                <Label className="flex flex-col gap-2">
                  <span>Agent ID</span>
                  <Input type="text" value={agentId} onChange={(e) => setAgentId(e.target.value)} required />
                </Label>
                <Label className="flex flex-col gap-2">
                  <span>Password</span>
                  <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
                </Label>
                <div className="flex justify-end">
                  <Button type="submit" disabled={isLoading}>
                    {isLoading ? 'Loading...' : captchaBase64 ? 'Refetch Captcha' : 'Fetch Captcha'}
                  </Button>
                </div>
              </form>

              {captchaBase64 ? (
                <>
                  <Separator />
                  <form className="flex flex-col gap-4" onSubmit={submitCaptcha}>
                    <div className="rounded-lg border border-[color:var(--app-border)] bg-[color:var(--app-card-muted)] p-3">
                      <img className="h-16 w-56 rounded border object-contain" src={captchaBase64} alt="captcha" />
                    </div>
                    <Label className="flex flex-col gap-2">
                      <span>Captcha</span>
                      <Input
                        type="text"
                        value={captcha}
                        onChange={(e) => {
                          captchaInputTouchedRef.current = true
                          currentCaptchaValueRef.current = e.target.value
                          setCaptcha(e.target.value)
                        }}
                        required
                      />
                    </Label>
                    {captchaOcrStatus === 'done' && (
                      <div className="flex items-center gap-2 rounded border border-red-500/30 bg-red-500/10 px-3 py-2">
                        <AlertTriangle className="h-4 w-4 shrink-0 text-red-500" />
                        <p className="text-sm font-semibold text-red-500">OCR prefilled captcha — verify before submitting</p>
                      </div>
                    )}
                    {captchaOcrStatus === 'running' && (
                      <div className="flex items-center gap-1.5">
                        <Loader2 className="h-3 w-3 animate-spin text-[color:var(--app-text-soft)]" />
                        <p className="text-xs text-[color:var(--app-text-soft)]">Recognizing captcha in background...</p>
                      </div>
                    )}
                    {captchaOcrStatus === 'failed' && (
                      <p className="text-xs text-[color:var(--app-text-soft)]">OCR could not recognize this captcha.</p>
                    )}
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button
                        variant="secondary"
                        type="button"
                        disabled={isLoading}
                        onClick={() => void refetchCaptcha()}
                      >
                        {isLoading ? 'Please wait...' : 'Refetch Captcha'}
                      </Button>
                      <Button type="submit" disabled={isLoading}>
                        {isLoading ? 'Authenticating...' : 'Login'}
                      </Button>
                    </div>
                  </form>
                </>
              ) : null}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {showHelpDialog ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-[color:var(--app-overlay)] px-4 py-6 backdrop-blur-sm">
          <Card className="mt-8 flex w-full max-w-2xl flex-col border-[color:var(--app-border-strong)] bg-[color:var(--app-card-strong)] shadow-[0_24px_80px_-30px_rgba(15,23,42,0.95)]" style={{ maxHeight: 'calc(100vh - 4rem)' }}>
            <CardHeader className="flex flex-row items-start justify-between gap-3 shrink-0">
              <div>
                <CardTitle>How to use EASY DOP</CardTitle>
                <CardDescription>Step-by-step usage guide</CardDescription>
              </div>
              <Button variant="ghost" onClick={() => setShowHelpDialog(false)} type="button">
                Close
              </Button>
            </CardHeader>

            <div className="flex shrink-0 flex-wrap gap-1.5 px-6 pb-3">
              {(Object.keys(HELP_CONTENT) as HelpLang[]).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => setHelpLanguage(lang)}
                  className={[
                    'rounded-md px-3 py-1 text-xs font-semibold transition-colors',
                    helpLanguage === lang
                      ? 'bg-[color:var(--app-primary)] text-[color:var(--app-primary-contrast)]'
                      : 'bg-[color:var(--app-secondary)] text-[color:var(--app-secondary-text)] hover:bg-[color:var(--app-secondary-hover)]'
                  ].join(' ')}
                >
                  {HELP_CONTENT[lang].label}
                </button>
              ))}
            </div>

            <CardContent className="overflow-y-auto">
              <ol className="flex flex-col gap-3">
                {HELP_CONTENT[helpLanguage].steps.map((step, i) => (
                  <li key={i} className="flex gap-3">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-orange-400/15 text-xs font-bold text-orange-400">
                      {i + 1}
                    </span>
                    <span className="leading-relaxed text-[color:var(--app-text)]">{step}</span>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </div>
      ) : null}
    </div>
  )
}

export default App
