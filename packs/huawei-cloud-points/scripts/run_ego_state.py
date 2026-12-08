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

URL_RE = re.compile(r'''(?:https?|chrome-error)://[^\s"'<>`]+''', re.IGNORECASE)
STATE_PREFIX = 'STATE_JSON:'
STATE_STATUSES = ('ok', 'network_offline', 'missing_space', 'needs_control', 'unknown_error', 'not_logged_in', 'security_blocked')


def _sanitize_log_text(text: str) -> str:
    """Keep only URL protocol, host and path; redact bearer secrets."""
    def strip_url(match: re.Match[str]) -> str:
        base = re.split(r'[?#]', match[0], maxsplit=1)[0]
        return re.sub(r'^([^:]+://)[^/]*@', r'\1', base)

    cleaned = URL_RE.sub(strip_url, str(text or ''))
    return re.sub(r'Bearer\s+[A-Za-z0-9\-._~+/]+=*', 'Bearer [REDACTED]', cleaned, flags=re.IGNORECASE)


def _reject_json_constant(_: str) -> None:
    raise ValueError('non-JSON constant')


def _unique_json_object(pairs: list[tuple[str, object]]) -> dict[str, object]:
    value = {}
    for key, item in pairs:
        if key in value:
            raise ValueError('duplicate JSON field')
        value[key] = item
    return value


def _read_state(stdout: str) -> dict[str, object]:
    rows = [line[len(STATE_PREFIX):] for line in stdout.split('\n') if line.startswith(STATE_PREFIX)]
    if len(rows) != 1:
        raise ValueError('expected one state record')
    value = json.loads(rows[0], parse_constant=_reject_json_constant, object_pairs_hook=_unique_json_object)
    if not isinstance(value, dict) or value.get('status') not in STATE_STATUSES:
        raise ValueError('invalid state object or status')
    if any(not isinstance(value.get(key), bool) for key in ('loggedIn', 'allCompleted')):
        raise ValueError('missing or invalid completion flags')
    optional_flags = ('dailyAllCompleted', 'weeklyAllCompleted', 'networkError', 'needsControl', 'singleSpaceFallback', 'signed')
    if any(key in value and not isinstance(value[key], bool) for key in optional_flags):
        raise ValueError('invalid optional state flag')
    return value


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


def _assemble_script() -> str:
    root = Path(__file__).parent
    sources = (
        'lib/privacy-and-safety.mjs',
        'lib/task-space-lock.mjs',
        'lib/cards-and-scroll.mjs',
        'read_daily_state.mjs',
    )
    return '\n'.join((root / source).read_text(encoding='utf-8') for source in sources)


def main(argv: list[str] | None = None) -> int:
    _, unknown = parse_args(argv)
    if unknown:
        print('[PREFLIGHT:WARN] ignoring unrecognized args', file=sys.stderr)

    cli = find_ego_cli()
    if not cli:
        print('[PREFLIGHT:MISSING_CLI] ego-browser unavailable', file=sys.stderr)
        return 1

    try:
        script = _assemble_script()
    except (OSError, UnicodeError):
        print('[PREFLIGHT:ERROR] unable to read probe sources', file=sys.stderr)
        return 6

    try:
        proc = subprocess.run(
            [cli, 'nodejs'],
            input=script,
            text=True,
            encoding='utf-8',
            capture_output=True,
            timeout=120,
            env=os.environ.copy(),
        )
    except (OSError, UnicodeError, subprocess.TimeoutExpired):
        print('[PREFLIGHT:ERROR] unable to read probe process output', file=sys.stderr)
        return 6
    if proc.returncode:
        stderr = '\n'.join(line for line in proc.stderr.split('\n') if not line.startswith(STATE_PREFIX))
        stdout = '\n'.join(line for line in proc.stdout.split('\n') if not line.startswith(STATE_PREFIX))
        combined = stderr + '\n' + stdout
        if NETWORK_ERR_RE.search(combined):
            print('[PREFLIGHT:NETWORK_OFFLINE] 断网/网络异常：\n' + _sanitize_log_text(combined)[-1200:], file=sys.stderr)
            return 2
        print(_sanitize_log_text(stderr)[-1200:], file=sys.stderr)
        return proc.returncode

    try:
        value = _read_state(proc.stdout + '\n' + proc.stderr)
        output = (json.dumps(value, ensure_ascii=False, allow_nan=False) + '\n').encode('utf-8')
    except (ValueError, RecursionError):
        print('[PREFLIGHT:ERROR] expected one valid STATE_JSON record in probe output', file=sys.stderr)
        return 6
    sys.stdout.buffer.write(output)

    status = value.get('status')
    if status == 'security_blocked':
        print('[PREFLIGHT:SECURITY_BLOCKED] 安检未通过', file=sys.stderr)
        return 7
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
