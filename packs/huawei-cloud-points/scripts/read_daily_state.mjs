// 固定只读检查：不领取、不选择模型、不创建空间。
// 启动器先载入 lib，再运行本文件；网页内容经 UNTRUSTED_WEB_DATA 边界输出。
const runDailyProbe = async (browser, env) => {
  const accountId = String(env.HUAWEI_ACCOUNT_ID || '').trim();
  const spaceName = String(env.HUAWEI_SPACE_NAME || '').trim();
  const skipWait = /^(1|true|yes)$/i.test(String(env.HUAWEI_PREFLIGHT_SKIP_WAIT || '').trim());
  const waitForProbe = (page) => probeCards.humanWait(page, skipWait);
  const { sanitizeUrl, sanitizeText, wrapUntrustedSource } = probeSafety;
  const { listTaskSpaces, ...spaceAccess } = browser;
  const { candidates, usedSingleSpaceFallback, singleSpaceFallbackNotice, missingIssue } =
    probeSpaces.selectSpaces(await listTaskSpaces(), spaceName);
  const state = {
    loggedIn: false,
    needsControl: false,
    status: 'ok',
    networkError: false,
    points: null,
    signed: false,
    cards: {},
    recentDetail: '',
    dailyAllCompleted: false,
    weeklyAllCompleted: false,
    allCompleted: false,
    spaceId: '',
    page: '',
    issue: '',
    singleSpaceFallback: usedSingleSpaceFallback,
    notice: singleSpaceFallbackNotice,
    securityCheck: probeSafety.initialSecurityCheck(env),
  };

  if (!candidates.length) {
    state.status = 'missing_space';
    state.issue = sanitizeText(missingIssue);
  } else {
    if (usedSingleSpaceFallback) console.error('[PREFLIGHT:SINGLE_SPACE_FALLBACK] ' + singleSpaceFallbackNotice);
    const { locked, failure } = await probeSpaces.lockPointsSpace(candidates, {
      ...spaceAccess, accountId, inspect: probeCards.extractInPage, waitForProbe, sanitizeText, sanitizeUrl,
    });
    if (locked) {
      const collected = await probeCards.readCards(locked, { accountId, waitForProbe, sanitizeText, wrapUntrustedSource });
      state.securityCheck = await probeSafety.checkOptionalJudgeApi(collected.excerpt, env);
      if (state.securityCheck.enabled && state.securityCheck.verdict !== 'safe') {
        state.status = 'security_blocked';
        state.spaceId = collected.state.spaceId; // 留给调用方关停环境；不再输出卡片与明细。
        state.issue = '安检未通过';
      } else {
        Object.assign(state, collected.state);
      }
    } else {
      Object.assign(state, failure, { issue: sanitizeText(failure.issue) });
    }
  }
  state.page = sanitizeText(state.page);
  return probeSafety.buildWhitelistedState(state);
};

const env = typeof process !== 'undefined' ? process.env : {};
const testHooks = globalThis.__HUAWEI_PREFLIGHT_TEST_HOOKS__;
if (testHooks) {
  Object.assign(testHooks, {
    DAILY: probeCards.DAILY,
    WEEKLY: probeCards.WEEKLY,
    OUTPUT_WHITELIST: probeSafety.OUTPUT_WHITELIST,
    sanitizeUrl: probeSafety.sanitizeUrl,
    sanitizeText: probeSafety.sanitizeText,
    wrapUntrustedSource: probeSafety.wrapUntrustedSource,
    isCardDone: probeCards.isCardDone,
    sampleHeavyTailWaitMs: probeCards.sampleHeavyTailWaitMs,
    computeClickPoint: probeCards.computeClickPoint,
    rankCandidateSpaces: probeSpaces.rankCandidateSpaces,
    checkOptionalJudgeApi: (excerpt) => probeSafety.checkOptionalJudgeApi(excerpt, env),
  });
}

if (!testHooks?.onlyExport) {
  const state = await runDailyProbe({
    listTaskSpaces,
    claimTaskSpace: typeof claimTaskSpace === 'function' ? claimTaskSpace : undefined,
    takeOverTaskSpace: typeof takeOverTaskSpace === 'function' ? takeOverTaskSpace : undefined,
    taskSpace,
  }, env);
  console.log('STATE_JSON:' + JSON.stringify(state));
}
