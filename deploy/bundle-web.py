"""Собирает версионированную оболочку в каталоге готовящегося релиза."""
import json
from pathlib import Path
import re
from shutil import copyfile
import sys


SCRIPT = re.compile(r'^<script src="(js/[^"?#]+\.js)(?:\?[^"]*)?"></script>\n', re.MULTILINE)
STRICT = re.compile(r"""(?:\s+|//[^\n]*\n|/\*[\s\S]*?\*/)*(?:"use strict"|'use strict')\s*;""")
RUNTIME = re.compile(r"js/runtime-\d+-[A-Za-z0-9._-]+\.js")


def replace_once(pattern, replacement, text):
    text, count = re.subn(pattern, lambda _: replacement, text, flags=re.MULTILINE)
    if count != 1:
        raise ValueError(f"Ожидался один фрагмент шаблона {pattern}, найдено {count}")
    return text


def bundle_scripts(stage, paths, version):
    output = []
    sources = []
    number = 0

    def flush():
        nonlocal number
        if len(sources) == 1:
            output.append(sources[0][0])
        if len(sources) > 1:
            number += 1
            target = f"js/runtime-{number}-{version}.js"
            body = "\n;\n".join(f"// {path}\n{code}" for path, code in sources)
            (stage / target).write_text(body + "\n", encoding="utf-8")
            output.append(target)
        sources.clear()

    for path in paths:
        source = (stage / path).read_text(encoding="utf-8")
        if path == "js/config.js" or path.startswith("js/vendor/") or not STRICT.match(source):
            flush()
            output.append(path)
        else:
            sources.append((path, source))
    flush()
    return output


def keep_previous_bundles(stage, previous):
    if previous is None or not (previous / "index.html").is_file():
        return
    for path in SCRIPT.findall((previous / "index.html").read_text(encoding="utf-8")):
        if RUNTIME.fullmatch(path) and (previous / path).is_file() and not (stage / path).exists():
            copyfile(previous / path, stage / path)


def prepare(stage, version, previous=None):
    if not re.fullmatch(r"[A-Za-z0-9._-]{1,64}", version):
        raise ValueError("Недопустимая версия оболочки")

    index = stage / "index.html"
    html = index.read_text(encoding="utf-8")
    matches = list(SCRIPT.finditer(html))
    if not matches or any(html[a.end():b.start()].strip() for a, b in zip(matches, matches[1:])):
        raise ValueError("Ожидался непрерывный блок скриптов приложения")
    paths = [match[1] for match in matches]
    if paths[-1] != "js/app.js" or paths.count("js/config.js") != 1:
        raise ValueError("Блок должен содержать конфигурацию и завершаться запуском CRM")

    scripts = [f"{path}?v={version}" for path in bundle_scripts(stage, paths, version)]
    styles = f"styles.css?v={version}"
    tags = "".join(f'<script src="{src}"></script>\n' for src in scripts)
    html = html[:matches[0].start()] + tags + html[matches[-1].end():]
    html = replace_once(r'href="styles\.css(?:\?[^"]*)?"', f'href="{styles}"', html)

    worker = stage / "sw.js"
    sw = worker.read_text(encoding="utf-8")
    shell = re.search(r"^const SHELL=(\[.*\]);$", sw, re.MULTILINE)
    if not shell:
        raise ValueError("В service worker отсутствует перечень оболочки")
    replaced = {*paths, "styles.css"}
    assets = [asset for asset in json.loads(shell[1]) if asset.split("?")[0] not in replaced]
    assets.extend([styles, *scripts])
    cached = [styles, *(src for src in scripts if not src.startswith("js/config.js?"))]
    sw = replace_once(r'^const VER="[^"]+";$', f'const VER="icase-{version}";', sw)
    sw = replace_once(r"^const SHELL=.*;$", f"const SHELL={json.dumps(assets)};", sw)
    sw = replace_once(r"^const VERSIONED=.*;$", f"const VERSIONED=new Set({json.dumps(cached)});", sw)

    keep_previous_bundles(stage, previous)
    index.write_text(html, encoding="utf-8")
    worker.write_text(sw, encoding="utf-8")


if __name__ == "__main__":
    prepare(Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3]) if len(sys.argv) > 3 else None)
