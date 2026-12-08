// 任务空间选择与探活；浏览器能力由调用方传入。
const probeSpaces = (() => {
  const isDedicatedPointsSpace = (s) => /积分|成长中心/i.test(String((s && s.name) || ''));
  const hasGrowTab = (s) => Array.isArray(s && s.recentTabTitles)
    && s.recentTabTitles.some((t) => /成长中心|grow\.developer\.huaweicloud\.com/i.test(String(t || '')));
  const isHuaweiSpace = (s) => /成长中心|grow|AI Agent|开发者空间|华为云|huaweicloud/i.test(String((s && s.name) || ''))
    || (Array.isArray(s && s.recentTabTitles)
      && s.recentTabTitles.some((t) => /成长中心|grow|AI Agent|开发者空间|华为云|huaweicloud/i.test(String(t || ''))));

  const ownershipRank = (s) => {
    const o = s && s.ownership;
    if (o === 'agent') return 3;
    if (o === 'agentDelegatedToUser') return 2;
    if (o === 'user') return 1;
    return 0;
  };

  const rankCandidateSpaces = (spaces, envSpaceName = '') => {
    const list = Array.isArray(spaces) ? spaces : [];
    const target = String(envSpaceName || '').trim();
    if (target) {
      const exact = list.filter((s) => s && s.name === target);
      const prefix = list.filter((s) => s && s.name !== target && s.name && s.name.startsWith(target));
      return [...exact, ...prefix];
    }

    const tier1 = list
      .filter((s) => s && isDedicatedPointsSpace(s))
      .sort((a, b) => {
        const pointsDiff = Number(/积分/i.test(String(b.name || ''))) - Number(/积分/i.test(String(a.name || '')));
        if (pointsDiff !== 0) return pointsDiff;
        const ownDiff = ownershipRank(b) - ownershipRank(a);
        if (ownDiff !== 0) return ownDiff;
        return Number(hasGrowTab(b)) - Number(hasGrowTab(a));
      });

    const tier2 = list
      .filter((s) => s && !isDedicatedPointsSpace(s) && isHuaweiSpace(s) && s.ownership !== 'user')
      .sort((a, b) => {
        const ownDiff = ownershipRank(b) - ownershipRank(a);
        if (ownDiff !== 0) return ownDiff;
        return Number(hasGrowTab(b)) - Number(hasGrowTab(a));
      });

    const combined = [...tier1, ...tier2];
    if (combined.length === 0 && list.length === 1 && list[0]) {
      return [{ ...list[0], _singleSpaceFallback: true, _originalOwnership: list[0].ownership }];
    }
    return combined;
  };

  const isNetworkErrorText = (text) => /ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_CONNECTION_ABORTED|ERR_CONNECTION_CLOSED|ERR_CONNECTION_TIMED_OUT|ERR_TIMED_OUT|ERR_NETWORK_CHANGED|ERR_PROXY_CONNECTION_FAILED|ERR_TUNNEL_CONNECTION_FAILED|ERR_ADDRESS_UNREACHABLE|DNS_PROBE_FINISHED|net::ERR_|chrome-error:\/\/|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|未连接到互联网|无法访问此网站|无法访问此页面|检查网络连接|TimeoutError|Timeout\s+\d+ms\s+exceeded/i.test(String(text || ''));
  const isLoginPageUrl = (url) => /auth\.huaweicloud\.com/i.test(String(url || ''));

  const selectSpaces = (spaces, spaceName) => {
    const candidates = rankCandidateSpaces(spaces, spaceName);
    const usedSingleSpaceFallback = candidates.length === 1 && Boolean(candidates[0]._singleSpaceFallback);
    const singleSpaceFallbackNotice = usedSingleSpaceFallback
      ? (candidates[0]._originalOwnership === 'user'
        ? '单空间回退提醒：浏览器仅剩唯一 1 个用户操控空间，已按单空间规则回退接管；如需隔离日常浏览，建议新建「华为云每日积分」专用空间。'
        : '单空间回退提醒：浏览器仅剩唯一 1 个非专用空间，已按单空间规则回退锁定；建议新建「华为云每日积分」专用空间。')
      : '';
    const skippedUserHuawei = !spaceName
      && Array.isArray(spaces)
      && spaces.some((s) => s && s.ownership === 'user' && !isDedicatedPointsSpace(s) && isHuaweiSpace(s));
    let missingIssue = '';
    if (!candidates.length) {
      missingIssue = spaceName
        ? `未找到名称匹配 "${spaceName}" 的 EGO 任务空间`
        : (skippedUserHuawei
          ? '未找到可用且已登录的华为云每日积分任务空间（已保护用户操控中的普通华为云窗口，不强抢、不自动新开空空间）'
          : '未找到包含华为云成长中心页面的 EGO 任务空间（可先在 EGO 中打开华为云页面，或设置 HUAWEI_SPACE_NAME）');
    }
    return { candidates, usedSingleSpaceFallback, singleSpaceFallbackNotice, missingIssue };
  };

  const lockPointsSpace = async (candidates, {
    taskSpace, claimTaskSpace, takeOverTaskSpace, accountId, inspect, waitForProbe, sanitizeText, sanitizeUrl,
  }) => {
    let locked = null;
    const failures = [];

    for (const cand of candidates) {
      if (cand.ownership === 'agentDelegatedToUser') {
        try {
          if (typeof takeOverTaskSpace !== 'function') {
            throw new Error('takeOverTaskSpace unavailable');
          }
          await takeOverTaskSpace(cand.id);
        } catch (e) {
          failures.push({
            priority: 2,
            status: 'needs_control',
            needsControl: true,
            networkError: false,
            spaceId: cand.id,
            page: '',
            issue: '接管空间失败：' + sanitizeText(String((e && e.message) || e)).slice(0, 200),
          });
          continue;
        }
      } else if (cand.ownership === 'user') {
        try {
          await claimTaskSpace(cand.id);
        } catch (e) {
          failures.push({
            priority: 2,
            status: 'needs_control',
            needsControl: true,
            networkError: false,
            spaceId: cand.id,
            page: '',
            issue: '接回空间失败：' + sanitizeText(String((e && e.message) || e)).slice(0, 200),
          });
          continue;
        }
      }

      const task = await taskSpace(cand.id);
      const tabs = await task.tabs();
      const t = tabs.find((tab) => (tab.url || '').includes('grow.developer.huaweicloud.com'))
        || tabs.find((tab) => (tab.url || '').includes('auth.huaweicloud.com'));
      const p = t
        ? (t.label ? task.page(t.label) : await task.adopt(t.page))
        : await task.newPage();

      let navError = null;
      try {
        await p.goto('https://grow.developer.huaweicloud.com/', { timeout: 30000 });
        await p.waitForFunction(() => {
          const txt = (document.body && document.body.innerText) || '';
          const href = String(location.href || '');
          return /^chrome-error:\/\//i.test(href)
            || /auth\.huaweicloud\.com/i.test(href)
            || txt.includes('每日签到')
            || /登录\/注册查看您的积分|请先登录|华为账号登录|密码登录|扫码登录/.test(txt)
            || /ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|未连接到互联网|无法访问此网站/.test(txt);
        }, undefined, { timeout: 20000 });

        await p.waitForFunction((accountId) => {
          const txt = (document.body && document.body.innerText) || '';
          const href = String(location.href || '');
          if (accountId && txt.includes(accountId)) return true;
          if (/auth\.huaweicloud\.com/i.test(href)) return true;
          const hasBiz = /已签到/.test(txt)
            || /(?:我的积分|可用积分|当前积分)\s*[:：]?\s*\d{1,7}/.test(txt)
            || /(?:^|[^\d+\-＋－])\d{1,7}\s*积分\s*[\r\n\s]*积分明细/.test(txt);
          if (hasBiz) return true;
          return /登录\/注册查看您的积分|请先登录|华为账号登录/.test(txt);
        }, accountId, { timeout: 20000 }).catch(() => {});
      } catch (e) {
        navError = e;
      }

      if (navError) {
        const errMsg = sanitizeText(String((navError && navError.message) || navError));
        let pageUrl = '';
        try { pageUrl = sanitizeUrl((typeof p.url === 'function' ? p.url() : '') || ''); } catch (_) {}
        if (isLoginPageUrl(pageUrl)) {
          failures.push({
            priority: 3,
            status: 'not_logged_in',
            needsControl: false,
            networkError: false,
            spaceId: cand.id,
            page: p.label || '',
            issue: '华为云账号未登录（位于登录页）：' + pageUrl,
          });
          continue;
        }
        if (isNetworkErrorText(errMsg) || /^chrome-error:\/\//i.test(pageUrl)) {
          failures.push({
            priority: 4,
            status: 'network_offline',
            needsControl: false,
            networkError: true,
            spaceId: cand.id,
            page: p.label || '',
            issue: '断网或网络异常（无法访问华为云成长中心）：' + errMsg.slice(0, 200),
          });
          break;
        }
        failures.push({
          priority: 1,
          status: 'unknown_error',
          needsControl: false,
          networkError: false,
          spaceId: cand.id,
          page: p.label || '',
          issue: '预检页面加载异常：' + errMsg.slice(0, 200),
        });
        continue;
      }

      await waitForProbe(p);
      const current = await p.evaluate(inspect, accountId);
      const safeUrl = sanitizeUrl(current && current.pageUrl);
      if (current && current.hasOfflinePage) {
        failures.push({
          priority: 4,
          status: 'network_offline',
          needsControl: false,
          networkError: true,
          spaceId: cand.id,
          page: p.label || '',
          issue: '断网或网络异常（浏览器错误页）：' + safeUrl,
        });
        break;
      }

      if (current && current.loggedIn) {
        locked = { cand, page: p, current };
        break;
      }

      if (current && (current.hasLoginPrompt || current.hasTaskUi)) {
        failures.push({
          priority: 3,
          status: 'not_logged_in',
          needsControl: false,
          networkError: false,
          spaceId: cand.id,
          page: p.label || '',
          issue: isLoginPageUrl(safeUrl)
            ? '华为云账号未登录（位于登录页）：' + safeUrl
            : '华为云账号未登录（未检测到有效积分或签到业务态）',
        });
      } else {
        failures.push({
          priority: 4,
          status: 'network_offline',
          needsControl: false,
          networkError: true,
          spaceId: cand.id,
          page: p.label || '',
          issue: '断网或页面未正常加载（未出现任务卡也未出现登录提示）：' + safeUrl,
        });
        break;
      }
    }

    if (locked) return { locked };
    failures.sort((a, b) => b.priority - a.priority);
    const bestFail = failures[0] || {
      status: 'not_logged_in',
      needsControl: false,
      networkError: false,
      spaceId: '',
      page: '',
      issue: '未检测到已登录的华为云任务空间',
    };
    return { failure: bestFail };
  };

  return { selectSpaces, rankCandidateSpaces, lockPointsSpace };
})();
