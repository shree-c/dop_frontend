export const staticEntities = {
  loginURL:
    'https://dopagent.indiapost.gov.in/corp/AuthenticationController' +
    '?FORMSGROUP_ID__=AuthenticationFG&__START_TRAN_FLAG__=Y&__FG_BUTTONS__' +
    '=LOAD&ACTION.LOAD' +
    '=Y&AuthenticationFG.LOGIN_FLAG=3&BANK_ID=DOP&AGENT_FLAG=Y',
  baseUrl: 'https://dopagent.indiapost.gov.in/corp/',
  headers: {
    login: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; rv:108.0) Gecko/20100101 Firefox/108.0',
      Accept:
        'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.5',
      'Content-Type': 'application/x-www-form-urlencoded',
      'Upgrade-Insecure-Requests': '1',
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Site': 'same-origin',
      'Sec-Fetch-User': '?1'
    },
    genericRequest: {
      Host: 'dopagent.indiapost.gov.in',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; rv:108.0) Gecko/20100101 Firefox/108.0',
      Accept:
        'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.5',
      'Accept-Encoding': 'gzip, deflate, br',
      'Content-Type': 'application/x-www-form-urlencoded',
      Origin: 'https://dopagent.indiapost.gov.in',
      DNT: '1',
      Connection: 'keep-alive',
      Cookie: 'txtReSzType=normal; tree1Selected=; tree1State=',
      'Upgrade-Insecure-Requests': '1',
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Site': 'same-origin',
      'Sec-Fetch-User': '?1'
    }
  },
  loginPostBody: {
    'AuthenticationFG.USER_PRINCIPAL': '',
    'AuthenticationFG.ACCESS_CODE': '',
    'AuthenticationFG.VERIFICATION_CODE': '',
    'Action.VALIDATE_RM_PLUS_CREDENTIALS_CATCHA_DISABLED': 'Log in',
    FG_BUTTONS__: 'VALIDATE_RM_PLUS_CREDENTIALS_CATCHA_DISABLED,CLEAR_VALUES',
    'AuthenticationFG.IS_FIRST_AUTHENTICATION': 'Y',
    FORMSGROUP_ID__: 'AuthenticationFG',
    'AuthenticationFG.REPORTTITLE': 'RMPlusAuthScreen',
    JS_ENABLED_FLAG: 'Y',
    CHECKBOX_NAMES__: '',
    Requestid: '1',
    'AuthenticationFG.__COLLAPSIBLE_IDS__': '|',
    __JS_ENCRYPT_KEY__: '',
    deviceDNA: '',
    executionTime: '1300',
    desc: '',
    mesc: 'mi=2;cd=200;id=50;mesc=264132;ldi=250;mesc=341170;ldi=200',
    dnaError: '',
    mescIterationCount: '2',
    isDNADone: 'true',
    arcotFlashCookie: '',
    DEVICE_ID: 'null',
    DEVICE_TYPE: 'DEVICEID.HTTP',
    MACHINE_FINGER_PRINT: ''
  } as Record<string, string>,
  regex: {
    formURL: /action ="(\S*)" /,
    encryptKey: /__' value='([\w,]*)'/,
    captchaURL: /src="(.*)" alt="Please/
  },
  printPreviewMappings: {
    reports: {
      'HREF_CustomAgentRDAccountFG.SAVED_ACCOUNT_NUMBER_ARRAY': 'Account number',
      'HREF_CustomAgentRDAccountFG.SAVED_RD_INSTALLMENT_AMOUNT_ARRAY': 'Denomination',
      'HREF_CustomAgentRDAccountFG.NO_OF_INSTALLMENT_ARRAY': 'Number of installments',
      'HREF_CustomAgentRDAccountFG.RD_REBATE_ARRAY': 'Rebate fee',
      'HREF_CustomAgentRDAccountFG.RD_DEFAUT_FEE_ARRAY': 'Default fee',
      'HREF_CustomAgentRDAccountFG.ASLAAS_NO_ARRAY': 'Aslaas number',
      'CustomAgentRDAccountFG.INSTALLMENT_STATUS_ARRAY': 'Installment status',
      'HREF_CustomAgentRDAccountFG.EBANKING_REF_NUMBER_ARRAY': 'Reference number',
      'HREF_CustomAgentRDAccountFG.LAST_CREATE_DATE_ARRAY': 'Created at'
    }
  }
}
