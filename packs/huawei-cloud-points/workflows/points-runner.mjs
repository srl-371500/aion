import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DAILY, labels, safe } from './points-evidence.mjs';
import { pointsRound } from './points-round.mjs';
import { stopEnvironments } from './points-stop.mjs';

export { DAILY, WEEKLY } from './points-evidence.mjs';
export { pointsRound } from './points-round.mjs';

const pack = fileURLToPath(new URL('../', import.meta.url));
const modularProbe = join(pack, 'scripts', 'run_ego_state.py');
const sopFiles = { daily: 'docs/daily-sop.md', weekly: 'docs/weekly-sop.md' };
const ts = () => new Date().toISOString();
const dailyCards = join(pack, 'scripts', 'cards');
const driver = new URL('../../../driver/index.mjs', import.meta.url);
function checkCardInstallation() {
  const names = [...DAILY.map(({ id }) => `${id}.mjs`), 'runtime.mjs', 'page-view.mjs'];
  if (!names.every((name) => existsSync(join(dailyCards, name))) || !existsSync(driver)) {
    throw Error('公开包缺少五卡或配套驱动；未调用卡片');
  }
}
function exec(command, args, timeout, input) {
  const result = spawnSync(command, args, { timeout, input, encoding: 'utf8', windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
  return { exitCode: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '', error: result.error?.message };
}

function runPython(entry, args, timeout) {
  const python = process.env.PYTHON?.trim();
  if (!python) throw Error('未配置 PYTHON');
  return exec(python, ['-I', entry, ...args], timeout);
}

function readJson(text) { try { return JSON.parse(text); } catch { return undefined; } }
function atomic(path, value) {
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', 'utf8');
  renameSync(temporary, path);
}

async function main([operation, kind, id, sopFile, arg, response]) {
  if (!['start', 'advance', 'finish', 'settle'].includes(operation) || !Object.hasOwn(labels, kind) || !/^dwfrun-(?:[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})$/i.test(id ?? '')) throw Error('不支持的操作、周期或运行编号');
  if (sopFile !== sopFiles[kind]) throw Error('周期与包内 SOP 不匹配');
  const root = process.env.HUAWEI_PROJECT_ROOT?.trim();
  const replayRoot = join(root && isAbsolute(root) ? root : pack, '_tmp', 'workflow-runs');
  const rd = join(replayRoot, kind, id);
  const liveState = join(rd, 'state.json');
  const record = join(replayRoot, kind, `${id}.json`);
  if (operation === 'settle') {
    const saved = JSON.parse(readFileSync(record, 'utf8'));
    if (!saved.timing.published) {
      if (arg) {
        saved.publishError = safe(arg);
      } else {
        saved.timing.published = saved.timing.finished = ts();
        saved.timing.closingMs = Date.parse(saved.timing.finished) - Date.parse(saved.timing.tasksDone);
      }
      atomic(record, saved);
    }
    return { status: saved.timing.published ? saved.status : 'report_error', timing: saved.timing, record };
  }
  const previous = existsSync(liveState) ? JSON.parse(readFileSync(liveState, 'utf8')) : {};
  const mode = previous.mode ?? (arg === 'smoke' ? 'smoke' : 'live');
  const stepsUsed = () => existsSync(rd) ? readdirSync(rd, { withFileTypes: true }).filter((entry) => entry.isDirectory() && /^step-\d+$/.test(entry.name)).length : 0;
  let stepLimit = 100;
  if (operation === 'advance' && kind === 'daily') {
    checkCardInstallation();
    stepLimit = (await import(driver.href)).MAX_RUN_STEPS;
  }
  const round = pointsRound({ kind, mode, notes: response, sop: join(pack, sopFile), stepsUsed,
    available: () => Number.isInteger(stepLimit) && stepsUsed() < stepLimit,
    probe() {
      const probe = runPython(modularProbe, ['--card-parser-v2'], 128000);
      const state = readJson(probe.stdout);
      return { exitCode: probe.exitCode, state, error: probe.error || probe.stderr || (!state ? '预检未返回可解析的 JSON' : '') };
    },
    card(entry, before) {
      const command = [join(dailyCards, `${entry.id}.mjs`), '--space', String(before.spaceId), '--page', before.page, '--budget-dir', rd, '--driver', fileURLToPath(driver)];
      if (entry.casePath) command.push('--case-path', entry.casePath);
      const result = exec(process.execPath, command, 302000);
      const receipt = readJson(result.stdout);
      if (!receipt || receipt.card !== entry.id || result.exitCode !== receipt.exitCode) return { status: 'failed', detail: result.error || result.stderr || `退出 ${result.exitCode}，没有匹配的卡回执` };
      return receipt;
    },
    stopEnv(spaceId, ownedPages) {
      if (!Number.isSafeInteger(spaceId)) return stopEnvironments({}, { spaceId });
      const entrypoint = new URL('./points-stop.mjs', import.meta.url).href;
      const script = `const {stopEnvironments}=await import(${JSON.stringify(entrypoint)});\ntry { console.log('POINTS_STOP:'+JSON.stringify(await stopEnvironments({listTaskSpaces,taskSpace,claimTaskSpace,takeOverTaskSpace},${JSON.stringify({ spaceId, ownedPages })}))); } catch (error) { console.log('POINTS_STOP:'+JSON.stringify('未核实：'+error.message)); }`;
      const ego = exec(process.env.EGO_BROWSER_CLI || 'ego-browser', ['nodejs'], 48000, script);
      if (ego.exitCode !== 0) return `未核实：${ego.error || ego.stderr || `ego 退出 ${ego.exitCode}`}`;
      const item = `${ego.stdout}\n${ego.stderr}`.split(/\r?\n/).filter((line) => line.startsWith('POINTS_STOP:'));
      if (item.length !== 1) return '未核实：ego 未返回唯一的收尾回执。';
      return JSON.parse(item[0].slice('POINTS_STOP:'.length));
    },
    archive() {
      if (!root || !isAbsolute(root)) return '未配置可用的项目根目录，跳过冷备筛查。';
      const result = runPython(join(root, 'tools', 'cold_archive.py'), ['scan', '--json'], 55000);
      const candidates = readJson(result.stdout);
      return result.exitCode === 0 && Array.isArray(candidates) ? `只读筛查 ${candidates.length} 件候选，未移动；搬哪些须主人勾选。`
        : `筛查未完成：${result.error || result.stderr || `退出 ${result.exitCode}`}`;
    },
    activity() {
      if (!root || !isAbsolute(root)) return '未配置可用的项目根目录，跳过活动预查。';
      const day = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10).replaceAll('-', '');
      const path = join(root, '_tmp', 'activity_scan', `${day}.json`);
      const cached = existsSync(path) && readJson(readFileSync(path, 'utf8'));
      if (!cached || cached.error || cached.date !== day) return '无可用的今日缓存，未搜索或报名。';
      const verified = join(root, '_tmp', 'activity_scan', `${day}.verified.txt`);
      return existsSync(verified) ? `复用今日官方活动核查：\n${safe(readFileSync(verified, 'utf8'))}` : `今日缓存有 ${Number(cached.officialCount) || 0} 条官方候选，未另开搜索或报名。`;
    },
  });
  if (operation === 'finish') {
    if (existsSync(record)) return { ...JSON.parse(readFileSync(record, 'utf8')), record };
    const closing = await round.finish(previous, arg);
    mkdirSync(join(replayRoot, kind), { recursive: true });
    atomic(record, { id, kind, ...closing });
    if (existsSync(rd)) {
      for (const entry of readdirSync(rd, { withFileTypes: true })) {
        if (entry.isDirectory() && !entry.isSymbolicLink() && /^step-\d+$/.test(entry.name)) rmdirSync(join(rd, entry.name));
        if (entry.isFile() && ['state.json', 'state.json.tmp'].includes(entry.name)) unlinkSync(join(rd, entry.name));
      }
      if (readdirSync(rd).length === 0) rmdirSync(rd);
    }
    return { ...closing, record };
  }
  if (operation === 'start') {
    mkdirSync(rd, { recursive: true });
    if (existsSync(liveState)) return round.view(previous);
    const state = await round.start();
    // Keep preflight / the locked space available for cleanup even if dependencies are missing.
    atomic(liveState, state);
    if (kind === 'daily' && state.next) checkCardInstallation();
    return round.view(state);
  }
  if (!existsSync(liveState)) throw Error('当前运行没有预检状态');
  if (Number(arg) !== previous.step) return round.view(previous);
  await round.advance(previous, readJson(response));
  atomic(liveState, previous);
  return round.view(previous);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { console.log(JSON.stringify(await main(process.argv.slice(2)))); }
  catch (error) { console.error(safe(error)); process.exitCode = 1; }
}
