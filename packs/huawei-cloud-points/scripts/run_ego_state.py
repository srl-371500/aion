from pathlib import Path
import argparse
import json
import os
import re
import shutil
import subprocess
import sys

NETWORK_ERR_RE = re.compile(
    r'ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_REFUSED|'
    r'ERR_CONNECTION_RESET|ERR_CONNECTION_ABORTED|ERR_CONNECTION_CLOSED|'
    r'ERR_CONNECTION_TIMED_OUT|ERR_TIMED_OUT|ERR_NETWORK_CHANGED|'
    r'ERR_PROXY_CONNECTION_FAILED|ERR_TUNNEL_CONNECTION_FAILED|ERR_ADDRESS_UNREACHABLE|'
    r'DNS_PROBE_FINISHED|net::ERR_|chrome-error://|ENOTFOUND|ECONNREFUSED|'
    r'ETIMEDOUT|EAI_AGAIN|未连接到互联网|无法访问此网站|无法访问此页面|检查网络连接|Timeout',
    re.IGNORECASE,
)

SENSITIVE_PARAM_RE = re.compile(
    r'([?&#])(token|sig|sign|signature|auth|authorization|ticket|code|state|nonce|session|session_id|sid|cookie|secret|key|api_key|apikey|pass|password|passwd|cred|credential|callback|redirect|redirect_uri|return|return_url|service|expires|st|access_token|refresh_token|id_token)=[^&#\s]*',
    re.IGNORECASE,
)


def _sanitize_log_text(text: str) -> str:
    """Strip sensitive query parameters and bearer secrets before stderr output."""
    cleaned = SENSITIVE_PARAM_RE.sub(r'\1\2=[REDACTED]', str(text or ''))
    cleaned = re.sub(r'Bearer\s+[A-Za-z0-9\-._~+/]+=*', 'Bearer [REDACTED]', cleaned, flags=re.IGNORECASE)
    return cleaned


def find_ego_cli() -> str | None:
    cli = os.environ.get('EGO_BROWSER_CLI') or shutil.which('ego-browser')
    if cli:
        return cli
    exe_name = 'ego-browser.exe' if os.name == 'nt' else 'ego-browser'
    candidate = Path.home() / '.local' / 'share' / 'ego' / 'active_version_dir' / exe_name
    if candidate.is_file():
        return str(candidate)
    return None


def parse_args(argv: list[str] | None = None) -> tuple[argparse.Namespace, list[str]]:
    """Parse supported CLI flags and return any unrecognized arguments harmlessly."""
    parser = argparse.ArgumentParser(
        prog='run_ego_state.py',
        description='Read-only Huawei Cloud Grow points state check via ego-browser.',
    )
    parser.add_argument(
        '--card-parser-v2',
        action='store_true',
        default=True,
        help='Use v2 card parser (enabled by default; kept for CLI compatibility).',
    )
    return parser.parse_known_args(argv)


def main(argv: list[str] | None = None) -> int:
    _, unknown = parse_args(argv)
    if unknown:
        print(
            f"[PREFLIGHT:WARN] ignoring unrecognized args: {' '.join(unknown)}",
            file=sys.stderr,
        )

    script = Path(__file__).with_name('read_daily_state.mjs')
    cli = find_ego_cli()
    if not cli:
        print('[PREFLIGHT:MISSING_CLI] ego-browser unavailable', file=sys.stderr)
        return 1

    proc = subprocess.run(
        [cli, 'nodejs'],
        input=script.read_text(encoding='utf-8'),
        text=True,
        encoding='utf-8',
        capture_output=True,
        timeout=120,
        env=os.environ.copy(),
    )
    if proc.returncode:
        combined = (proc.stderr or '') + '\n' + (proc.stdout or '')
        if NETWORK_ERR_RE.search(combined):
            print('[PREFLIGHT:NETWORK_OFFLINE] 断网/网络异常：\n' + _sanitize_log_text(combined[-1200:]), file=sys.stderr)
            return 2
        print(_sanitize_log_text(proc.stderr[-1200:]), file=sys.stderr)
        return proc.returncode

    rows = [
        line[len('STATE_JSON:'):]
        for line in (proc.stdout + '\n' + proc.stderr).splitlines()
        if line.startswith('STATE_JSON:')
    ]
    if len(rows) != 1:
        print('[PREFLIGHT:ERROR] expected one STATE_JSON record', file=sys.stderr)
        return 6

    value = json.loads(rows[0])
    assert isinstance(value['loggedIn'], bool) and isinstance(value['allCompleted'], bool)
    if 'dailyAllCompleted' in value:
        assert isinstance(value['dailyAllCompleted'], bool)
    if 'weeklyAllCompleted' in value:
        assert isinstance(value['weeklyAllCompleted'], bool)
    print(json.dumps(value, ensure_ascii=False))

    status = value.get('status')
    issue = _sanitize_log_text(str(value.get('issue') or ''))
    if status == 'network_offline' or value.get('networkError') is True:
        print(f'[PREFLIGHT:NETWORK_OFFLINE] 断网/网络异常：{issue}', file=sys.stderr)
        return 2
    if status == 'missing_space':
        print(f'[PREFLIGHT:MISSING_SPACE] 找不到华为云任务空间：{issue}', file=sys.stderr)
        return 4
    if status == 'needs_control' or value.get('needsControl') is True:
        print(f'[PREFLIGHT:NEEDS_CONTROL] 空间需要人工接管：{issue}', file=sys.stderr)
        return 5
    if status == 'unknown_error':
        print(f'[PREFLIGHT:ERROR] 预检失败：{issue}', file=sys.stderr)
        return 6
    if status == 'not_logged_in' or not value['loggedIn']:
        print(f'[PREFLIGHT:NOT_LOGGED_IN] 未登录：{issue}', file=sys.stderr)
        return 3
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
