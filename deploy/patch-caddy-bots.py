#!/usr/bin/env python3
"""
Автообнаружение и подключение сервиса Telegram-бота / Trade-in бота к Caddy iCase CRM.
Используется из deploy/deploy.sh при выкладке релиза:
  1. Нейтрализует внешние /telegram-price-bot/nav.js и /telegram-price-bot/nav.css (200 пустой ответ),
     а старые HTML-адреса /telegram-price-bot/ и /telegram-price-bot/tradein перенаправляет в нативные разделы CRM.
  2. Находит живой Python-сервис бота (по предыдущему Caddyfile, systemd-юнитам, локальным портам 127.0.0.1
     или Docker-контейнерам), при необходимости поднимает локальный TCP-мост для контейнера icase-caddy
     и проксирует /telegram-price-bot/api/* напрямую в сервис бота.
  3. Активирует конкурентное ценообразование (competitive: true, undercut: 500) в JSON-конфиге бота, если оно выключено.
"""

from __future__ import annotations

import argparse
import glob
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

SKIP_PORTS = {22, 80, 443, 3000, 4090, 5432, 6543, 8000, 14091, 18090, 18091}
BRIDGE_PORT = 14091
BRIDGE_CONTAINER = "icase-tg-bot-bridge"


def is_bot_json_payload(body: str) -> bool:
    try:
        parsed = json.loads(body)
    except Exception:
        return False
    if not isinstance(parsed, dict):
        return False
    bot_keys = {"settings", "status", "rows", "source", "target", "sources", "source_status", "rules"}
    return bool(bot_keys.intersection(parsed.keys()))


def probe_http(base_url: str) -> bool | None:
    """
    Проверяет, отвечает ли на base_url сервис telegram-price-bot.
    Возвращает:
      True  — сервис отвечает на корневых путях (/api/..., нужен strip_prefix /telegram-price-bot)
      False — сервис отвечает с префиксом (/telegram-price-bot/api/..., strip_prefix не нужен)
      None  — на этом порту не сервис бота
    """
    checks = [
        ("/api/tradein/status", True),
        ("/api/status", True),
        ("/telegram-price-bot/api/tradein/status", False),
        ("/telegram-price-bot/api/status", False),
        ("/nav.js", True),
        ("/telegram-price-bot/nav.js", False),
    ]
    for path, strip_prefix in checks:
        req = urllib.request.Request(base_url + path, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=0.8) as resp:
                code = resp.getcode()
                ctype = (resp.headers.get("Content-Type") or "").lower()
                body = resp.read(8192).decode("utf-8", errors="ignore")
                if path.endswith("/nav.js") and code == 200 and (
                    "icase-bot-menu" in body or "telegram-price-bot" in body
                ):
                    return strip_prefix
                if "/api/" in path and code == 200 and "json" in ctype and is_bot_json_payload(body):
                    return strip_prefix
        except urllib.error.HTTPError as exc:
            if "/api/" in path and exc.code in (401, 403):
                try:
                    err_body = exc.read(1024).decode("utf-8", errors="ignore")
                except Exception:
                    err_body = ""
                low = err_body.lower()
                if "<!doctype" not in low and "<html" not in low:
                    return strip_prefix
        except Exception:
            continue
    return None


def list_candidate_ports_from_systemd() -> list[int]:
    ports: list[int] = []
    unit_globs = [
        "/etc/systemd/system/*bot*.service",
        "/etc/systemd/system/*tradein*.service",
        "/etc/systemd/system/*price*.service",
        "/etc/systemd/system/*icase*.service",
        "/lib/systemd/system/*bot*.service",
    ]
    for pat in unit_globs:
        for unit_file in glob.glob(pat):
            try:
                txt = Path(unit_file).read_text(encoding="utf-8", errors="ignore")
            except Exception:
                continue
            for m in re.finditer(r"(?:--port|-p|PORT=|:)\s*(\d{2,5})\b", txt):
                p = int(m.group(1))
                if 81 <= p <= 65535 and p not in SKIP_PORTS and p not in ports:
                    ports.append(p)
    return ports


def list_local_listening_ports() -> list[int]:
    prioritized = list_candidate_ports_from_systemd()
    discovered: set[int] = set()
    for proc_file in ("/proc/net/tcp", "/proc/net/tcp6"):
        p = Path(proc_file)
        if not p.exists():
            continue
        for line in p.read_text(encoding="utf-8", errors="ignore").splitlines()[1:]:
            parts = line.split()
            if len(parts) < 4 or parts[3] != "0A":
                continue
            try:
                port = int(parts[1].split(":")[1], 16)
                if port not in SKIP_PORTS and 81 <= port <= 65535:
                    discovered.add(port)
            except Exception:
                continue
    ordered = [pt for pt in prioritized if pt in discovered or pt > 0]
    for pt in sorted(discovered):
        if pt not in ordered:
            ordered.append(pt)
    return ordered


def get_caddy_gateway_ips() -> list[str]:
    ips: list[str] = []
    try:
        out = subprocess.check_output(
            [
                "docker",
                "inspect",
                "-f",
                "{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}",
                "icase-caddy",
            ],
            text=True,
            timeout=4,
        )
        for tok in out.split():
            tok = tok.strip()
            if tok and tok not in ips:
                ips.append(tok)
    except Exception:
        pass
    return ips


def caddy_can_reach(upstream: str, strip_prefix: bool) -> bool:
    for suffix in ("/api/tradein/status", "/api/status"):
        test_path = suffix if strip_prefix else f"/telegram-price-bot{suffix}"
        cmd = [
            "docker",
            "exec",
            "icase-caddy",
            "sh",
            "-c",
            f"wget -T 2 -S -O /dev/null http://{upstream}{test_path} 2>&1 || true",
        ]
        try:
            out = subprocess.check_output(cmd, text=True, timeout=4)
            if any(
                code in out
                for code in (
                    "HTTP/1.1 200",
                    "HTTP/1.1 401",
                    "HTTP/1.1 403",
                    "HTTP/1.0 200",
                    "HTTP/1.0 401",
                    "HTTP/1.0 403",
                )
            ):
                return True
        except Exception:
            continue
    return False


def allow_docker_bridge_port_in_iptables(port: int) -> None:
    """Разрешает трафик к локальному TCP-мосту только из внутренних сетей Docker (172.16.0.0/12), не открывая порт наружу."""
    check_cmd = [
        "iptables",
        "-C",
        "INPUT",
        "-s",
        "172.16.0.0/12",
        "-p",
        "tcp",
        "--dport",
        str(port),
        "-j",
        "ACCEPT",
    ]
    insert_cmd = [
        "iptables",
        "-I",
        "INPUT",
        "1",
        "-s",
        "172.16.0.0/12",
        "-p",
        "tcp",
        "--dport",
        str(port),
        "-j",
        "ACCEPT",
    ]
    try:
        res = subprocess.run(check_cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if res.returncode != 0:
            subprocess.run(insert_cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception:
        pass


def ensure_host_loopback_bridge(target_port: int, strip_prefix: bool) -> str:
    subprocess.run(
        ["docker", "rm", "-f", BRIDGE_CONTAINER],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    node_code = (
        "const net=require('net');"
        "const okIp=ip=>!ip||ip==='127.0.0.1'||ip==='::1'||"
        "/^(?:::ffff:)?(?:127\\.|172\\.(?:1[6-9]|2\\d|3[01])\\.|192\\.168\\.|10\\.)/.test(ip);"
        f"net.createServer(c=>{{if(!okIp(c.remoteAddress)){{c.destroy();return;}}"
        f"const u=net.connect({target_port},'127.0.0.1');"
        "c.pipe(u);u.pipe(c);c.on('error',()=>u.destroy());u.on('error',()=>c.destroy());})"
        f".listen({BRIDGE_PORT},'0.0.0.0');"
    )
    allow_docker_bridge_port_in_iptables(BRIDGE_PORT)
    res = subprocess.run(
        [
            "docker",
            "run",
            "-d",
            "--name",
            BRIDGE_CONTAINER,
            "--restart",
            "unless-stopped",
            "--network",
            "host",
            "node:20-alpine",
            "node",
            "-e",
            node_code,
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    if res.returncode == 0:
        time.sleep(0.4)
        candidates = [f"host.docker.internal:{BRIDGE_PORT}"] + [
            f"{gw}:{BRIDGE_PORT}" for gw in get_caddy_gateway_ips()
        ]
        for cand in candidates:
            if caddy_can_reach(cand, strip_prefix):
                return cand
        return candidates[0]
    return f"host.docker.internal:{target_port}"


def extract_upstream_from_caddy_text(txt: str) -> tuple[str, bool] | None:
    pattern = re.compile(
        r"(handle_path|handle)\s+/telegram-price-bot(?:/api/\*|\*)?\s*\{([^}]*)\}",
        re.DOTALL,
    )
    for m in pattern.finditer(txt):
        directive = m.group(1)
        block_body = m.group(2)
        rp = re.search(r"reverse_proxy\s+([^\s\{;#]+)", block_body)
        if not rp:
            continue
        upstream = rp.group(1).strip()
        strip = (directive == "handle_path") or ("strip_prefix /telegram-price-bot" in block_body)
        return upstream, strip
    return None


def discover_bot_upstream(prev_caddy_files: list[Path]) -> tuple[str | None, bool]:
    env_override = os.environ.get("ICASE_TG_BOT_UPSTREAM", "").strip()
    if env_override:
        env_strip = os.environ.get("ICASE_TG_BOT_STRIP_PREFIX", "1").strip() not in ("0", "false", "no")
        return env_override, env_strip

    # 1. Проверяем сохранённые копии Caddyfile
    extra_Paths = [
        Path("/etc/caddy/Caddyfile"),
        Path("/etc/caddy/Caddyfile.before-icase"),
        Path("/etc/caddy/icase.caddy"),
    ]
    for p in [*prev_caddy_files, *extra_Paths]:
        if not p or not p.exists():
            continue
        try:
            txt = p.read_text(encoding="utf-8", errors="ignore")
        except Exception:
            continue
        extracted = extract_upstream_from_caddy_text(txt)
        if not extracted:
            continue
        cand_up, cand_strip = extracted
        if cand_up.startswith("unix/"):
            return cand_up, cand_strip
        # Если в старом файле был 127.0.0.1:PORT (например из host Caddy), проверяем этот порт на хосте
        m_local = re.match(r"^(?:127\.0\.0\.1|localhost):(\d+)$", cand_up)
        if m_local:
            port = int(m_local.group(1))
            if probe_http(f"http://127.0.0.1:{port}") is not None:
                for host_cand in [f"host.docker.internal:{port}"] + [
                    f"{gw}:{port}" for gw in get_caddy_gateway_ips()
                ]:
                    if caddy_can_reach(host_cand, cand_strip):
                        return host_cand, cand_strip
                return ensure_host_loopback_bridge(port, cand_strip), cand_strip
        elif caddy_can_reach(cand_up, cand_strip):
            return cand_up, cand_strip

    # 2. Сканируем активные локальные TCP-порты на хосте
    for port in list_local_listening_ports():
        strip_res = probe_http(f"http://127.0.0.1:{port}")
        if strip_res is None:
            continue
        allow_docker_bridge_port_in_iptables(port)
        direct_candidates = [f"host.docker.internal:{port}"] + [
            f"{gw}:{port}" for gw in get_caddy_gateway_ips()
        ]
        for direct_up in direct_candidates:
            if caddy_can_reach(direct_up, strip_res):
                return direct_up, strip_res
        bridged_up = ensure_host_loopback_bridge(port, strip_res)
        return bridged_up, strip_res

    # 3. Проверяем запущенные Docker-контейнеры
    try:
        ps_out = subprocess.check_output(
            ["docker", "ps", "--format", "{{.Names}}"],
            text=True,
            timeout=4,
        ).splitlines()
        caddy_nets = subprocess.check_output(
            [
                "docker",
                "inspect",
                "-f",
                "{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}",
                "icase-caddy",
            ],
            text=True,
            timeout=4,
        ).split()
        for cname in ps_out:
            low_name = cname.lower()
            if cname in ("icase-price-monitor", BRIDGE_CONTAINER, "icase-caddy"):
                continue
            if not any(k in low_name for k in ("bot", "tradein", "price", "telegram", "tg")):
                continue
            for net in caddy_nets:
                if net != "bridge":
                    subprocess.run(
                        ["docker", "network", "connect", net, cname],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                    )
            for p_cand in (8000, 8080, 8081, 8090, 8091, 8765, 5000, 3000):
                if caddy_can_reach(f"{cname}:{p_cand}", True):
                    return f"{cname}:{p_cand}", True
                if caddy_can_reach(f"{cname}:{p_cand}", False):
                    return f"{cname}:{p_cand}", False
    except Exception:
        pass

    return None, True


def enable_competitive_pricing_in_bot_configs(search_roots: tuple[str, ...] = ("/opt", "/srv", "/var/lib", "/root")) -> int:
    updated_count = 0
    seen: set[str] = set()
    for root_dir in search_roots:
        if not os.path.isdir(root_dir):
            continue
        patterns = [
            f"{root_dir}/**/*bot*/**/*.json",
            f"{root_dir}/**/*tradein*/**/*.json",
            f"{root_dir}/**/*price*/**/*.json",
        ]
        for pat in patterns:
            for jf in glob.glob(pat, recursive=True):
                if jf in seen or "node_modules" in jf or "/releases/" in jf or "market-prices.json" in jf:
                    continue
                seen.add(jf)
                jp = Path(jf)
                try:
                    payload = json.loads(jp.read_text(encoding="utf-8"))
                except Exception:
                    continue
                if not isinstance(payload, dict):
                    continue
                if isinstance(payload.get("smart"), dict) and "competitive" in payload["smart"]:
                    if not payload["smart"].get("competitive"):
                        payload["smart"]["competitive"] = True
                        payload["smart"]["undercut"] = payload["smart"].get("undercut") or 500
                        jp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
                        updated_count += 1
                elif "competitive" in payload and "undercut" in payload and "rules" in payload:
                    if not payload.get("competitive"):
                        payload["competitive"] = True
                        payload["undercut"] = payload.get("undercut") or 500
                        jp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
                        updated_count += 1
    return updated_count


def render_patched_caddyfile(base_caddy_text: str, upstream: str | None, strip_prefix: bool) -> str:
    anchor = "\t@price_monitor path /api/market-prices* /price-monitor /price-monitor/*"
    if anchor not in base_caddy_text:
        return base_caddy_text

    lines = [
        "\t# Нативная интеграция Telegram-бота и Trade-in бота внутри iCase CRM",
        "\thandle /telegram-price-bot/nav.js {",
        '\t\theader Content-Type "application/javascript; charset=utf-8"',
        '\t\theader Cache-Control "no-store"',
        '\t\trespond "/* integrated into iCase CRM */" 200',
        "\t}",
        "\thandle /telegram-price-bot/nav.css {",
        '\t\theader Content-Type "text/css; charset=utf-8"',
        '\t\theader Cache-Control "no-store"',
        '\t\trespond "/* integrated into iCase CRM */" 200',
        "\t}",
        "\t@tg_tradein_legacy path /telegram-price-bot/tradein /telegram-price-bot/tradein/*",
        "\tredir @tg_tradein_legacy /#tradein-bot 302",
        "\t@tg_bot_legacy path /telegram-price-bot /telegram-price-bot/",
        "\tredir @tg_bot_legacy /#telegram-bot 302",
    ]

    if upstream:
        lines.append("\thandle /telegram-price-bot/api/* {")
        if strip_prefix:
            lines.append("\t\turi strip_prefix /telegram-price-bot")
        if upstream.startswith("unix/"):
            lines.append(f"\t\treverse_proxy {upstream}")
        else:
            lines.extend(
                [
                    f"\t\treverse_proxy {upstream} {{",
                    "\t\t\ttransport http {",
                    "\t\t\t\tread_timeout 90s",
                    "\t\t\t\twrite_timeout 90s",
                    "\t\t\t}",
                    "\t\t}",
                ]
            )
        lines.append("\t}")

    injected_block = "\n".join(lines) + "\n\n"
    return base_caddy_text.replace(anchor, injected_block + anchor, 1)


def main() -> int:
    parser = argparse.ArgumentParser(description="Patch Caddyfile with Telegram & Trade-in bot API proxy")
    parser.add_argument("base_caddy", help="Path to base deploy/Caddyfile")
    parser.add_argument("dest_caddy", help="Path to output Caddyfile")
    parser.add_argument("prev_caddy", nargs="?", default="", help="Optional path to previous Caddyfile backup")
    parser.add_argument("--upstream", default="", help="Explicit upstream override (for testing or manual pin)")
    parser.add_argument("--no-strip", action="store_true", help="Disable strip_prefix /telegram-price-bot")
    parser.add_argument("--skip-config-scan", action="store_true", help="Skip scanning /opt /srv JSON bot configs")
    args = parser.parse_args()

    base_path = Path(args.base_caddy)
    dest_path = Path(args.dest_caddy)
    prev_files = [Path(args.prev_caddy)] if args.prev_caddy else []

    if args.upstream:
        upstream: str | None = args.upstream.strip()
        strip_prefix = not args.no_strip
    else:
        upstream, strip_prefix = discover_bot_upstream(prev_files)

    if not args.skip_config_scan:
        enable_competitive_pricing_in_bot_configs()

    base_text = base_path.read_text(encoding="utf-8")
    patched_text = render_patched_caddyfile(base_text, upstream, strip_prefix)
    dest_path.write_text(patched_text, encoding="utf-8")

    if upstream:
        print(f"[icase] подключён прокси /telegram-price-bot/api/* -> {upstream} (strip={strip_prefix})")
    else:
        print("[icase] внешний Python-сервис /telegram-price-bot/api/* не обнаружен на хосте — применены правила редиректа в CRM")
    return 0


if __name__ == "__main__":
    sys.exit(main())
