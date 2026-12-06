"""Xcode projects as the checks read them (Dec 6, integrations). Xcode saves a project as text: the targets, their
files, build phases, packages and build settings in MyApp.xcodeproj/project.pbxproj (an old-style OpenStep plist,
sometimes an XML plist), each shared scheme in xcshareddata/xcschemes/<name>.xcscheme (XML), and Info.plist /
.entitlements as XML plists. Swift code and Package.swift are code: the checks read them raw, with no view.

A pattern could already search the raw project.pbxproj, but it names every file, phase and setting by a 24-hex object
id. project_view() writes it out once more, resolved:

    project MyApp.xcodeproj
    target MyApp (application)
    MyApp: product MyApp.app
    MyApp: source ContentView.swift
    MyApp: resource Assets.xcassets
    MyApp: framework StoreKit.framework
    MyApp: package dependency swift-algorithms
    MyApp: package product Algorithms
    MyApp: run script Run SwiftLint
    target MyAppTests (unit tests)
    MyAppTests: depends on MyApp
    package swift-algorithms: https://github.com/apple/swift-algorithms (upToNextMajorVersion 1.2.0)
    group Views: ContentView.swift, DetailView.swift
    MyApp Debug: PRODUCT_BUNDLE_IDENTIFIER = com.example.MyApp
    MyApp Debug: IPHONEOS_DEPLOYMENT_TARGET = 17.0
    MyApp Debug: DEVELOPMENT_TEAM set
    project Debug: SDKROOT = iphoneos

A target's `<target> <config>: KEY = value` lines are its effective settings (the project's, overridden by the
target's own); every setting is written out except the signing identity (DEVELOPMENT_TEAM, CODE_SIGN_IDENTITY,
PROVISIONING_PROFILE*), which reads only `KEY set`. Xcode 16 folders (PBXFileSystemSynchronizedRootGroup) list no
files in the project: their files are read from disk (`MyApp: folder MyApp`, then `MyApp: source X.swift`).

scheme_view() reads a .xcscheme: `scheme MyApp: build MyApp, test MyAppTests, run configuration Debug`, then one
line each (`scheme MyApp: build MyApp`, `scheme MyApp: test MyAppTests`, `scheme MyApp: run MyApp`,
`scheme MyApp: run configuration Debug`, `scheme MyApp: archive configuration Release`,
`scheme MyApp: run argument -UITestMode`, `scheme MyApp: run environment API_TOKEN set`: never a variable's value).
plist_view() reads Info.plist / .entitlements as `key = value` lines (`UIBackgroundModes = [audio, fetch]`,
`NSAppTransportSecurity.NSAllowsArbitraryLoads = false`).

read_view(path) is what the evaluator appends after the raw text (with_view): the raw file first, then
"# miyagi view", then the view. Pure, stdlib only, never raises.
"""
from __future__ import annotations

import os
import plistlib
import re
import xml.etree.ElementTree as ET
from pathlib import Path

XCODE_EXTS = (".pbxproj", ".xcscheme", ".plist", ".entitlements")
MAX_BYTES = 8 * 1024 * 1024
MAX_DEPTH = 64
MAX_VIEW_CHARS = 512 * 1024
MAX_DISK_FILES = 2000  # files listed from one synchronized folder
VIEW_MARK = "# miyagi view"

PRODUCT_TYPES = {
    "com.apple.product-type.application": "application",
    "com.apple.product-type.application.on-demand-install-capable": "app clip",
    "com.apple.product-type.application.watchapp2": "watch app",
    "com.apple.product-type.application.watchapp2-container": "watch app container",
    "com.apple.product-type.bundle.unit-test": "unit tests",
    "com.apple.product-type.bundle.ui-testing": "ui tests",
    "com.apple.product-type.framework": "framework",
    "com.apple.product-type.framework.static": "static framework",
    "com.apple.product-type.library.static": "static library",
    "com.apple.product-type.library.dynamic": "dynamic library",
    "com.apple.product-type.tool": "command line tool",
    "com.apple.product-type.app-extension": "app extension",
    "com.apple.product-type.extensionkit-extension": "extension",
    "com.apple.product-type.xpc-service": "xpc service",
    "com.apple.product-type.bundle": "bundle",
    "com.apple.product-type.app-extension.messages-sticker-pack": "sticker pack",
}
_SECRET_SETTINGS = re.compile(r"^(DEVELOPMENT_TEAM|CODE_SIGN_IDENTITY|PROVISIONING_PROFILE|PROVISIONING_PROFILE_SPECIFIER)"
                              r"(\[.*\])?$")
_SOURCE_EXTS = (".swift", ".m", ".mm", ".c", ".cc", ".cpp", ".cxx", ".metal", ".xcdatamodeld", ".xcdatamodel",
                ".intentdefinition", ".mlmodel", ".mlpackage", ".docc", ".s")
_SKIP_EXTS = (".h", ".hpp", ".pch", ".modulemap", ".xcconfig", ".entitlements")
_UNQUOTED = re.compile(r"[A-Za-z0-9_$+/:.\-]")


def is_xcode(path: str | os.PathLike) -> bool:
    return os.fspath(path).lower().endswith(XCODE_EXTS)


# --- old-style (OpenStep) plists ---------------------------------------------------------------------------------------

class _Parser:
    def __init__(self, text: str):
        self.s, self.i = text, 0

    def ws(self) -> None:
        s, n = self.s, len(self.s)
        while self.i < n:
            c = s[self.i]
            if c in " \t\r\n﻿":
                self.i += 1
            elif s.startswith("/*", self.i):
                j = s.find("*/", self.i + 2)
                self.i = n if j < 0 else j + 2
            elif s.startswith("//", self.i):
                j = s.find("\n", self.i)
                self.i = n if j < 0 else j + 1
            else:
                break

    def value(self, depth: int = 0):
        if depth > MAX_DEPTH:
            raise ValueError("too deep")
        self.ws()
        c = self.s[self.i]
        if c == "{":
            self.i += 1
            d: dict = {}
            while True:
                self.ws()
                if self.s[self.i] == "}":
                    self.i += 1
                    return d
                k = self.string()
                self.ws()
                if self.s[self.i] != "=":
                    raise ValueError(f"= expected at {self.i}")
                self.i += 1
                d[k] = self.value(depth + 1)
                self.ws()
                if self.s[self.i] == ";":
                    self.i += 1
        if c == "(":
            self.i += 1
            lst: list = []
            while True:
                self.ws()
                if self.s[self.i] == ")":
                    self.i += 1
                    return lst
                lst.append(self.value(depth + 1))
                self.ws()
                if self.s[self.i] == ",":
                    self.i += 1
        if c == "<":
            j = self.s.index(">", self.i)
            hexs = re.sub(r"\s", "", self.s[self.i + 1:j])
            self.i = j + 1
            return bytes.fromhex(hexs) if len(hexs) % 2 == 0 and re.fullmatch(r"[0-9A-Fa-f]*", hexs) else hexs
        return self.string()

    def string(self) -> str:
        self.ws()
        s, i = self.s, self.i
        if s[i] == '"':
            out: list[str] = []
            i += 1
            while s[i] != '"':
                if s[i] == "\\":
                    i += 1
                    e = s[i]
                    if e in "01234567":
                        m = re.match(r"[0-7]{1,3}", s[i:])
                        out.append(chr(int(m.group(0), 8)))
                        i += len(m.group(0))
                        continue
                    if e == "U":
                        h = s[i + 1:i + 5]
                        try:
                            out.append(chr(int(h, 16)))
                            i += 5
                            continue
                        except ValueError:
                            pass
                    out.append({"n": "\n", "t": "\t", "r": "\r", "a": "\a", "b": "\b", "f": "\f",
                                "v": "\v"}.get(e, e))
                    i += 1
                    continue
                out.append(s[i])
                i += 1
            self.i = i + 1
            return "".join(out)
        j = i
        while j < len(s) and _UNQUOTED.match(s[j]):
            j += 1
        if j == i:
            raise ValueError(f"unexpected {s[i]!r} at {i}")
        self.i = j
        return s[i:j]


def parse_plist(text: str):
    """An OpenStep (old-style ASCII) plist, or an XML plist, as dicts / lists / strings. None when it is neither."""
    t = text.lstrip("﻿ \t\r\n")
    if t.startswith("<?xml") or t.startswith("<plist") or t.startswith("<!DOCTYPE"):
        try:
            return plistlib.loads(t.encode("utf-8"))
        except Exception:  # noqa: BLE001 - plistlib raises several kinds on a broken file
            return None
    try:
        return _Parser(text).value()
    except (IndexError, ValueError, AttributeError, RecursionError):
        return None


# --- project.pbxproj ---------------------------------------------------------------------------------------------------

def _name(obj: dict | None) -> str:
    if not isinstance(obj, dict):
        return "?"
    n = obj.get("name") or obj.get("path") or obj.get("productName")
    return os.path.basename(str(n).rstrip("/")) or str(n) if n else "?"


def _package_name(pkg: dict) -> str:
    url = str(pkg.get("repositoryURL") or pkg.get("relativePath") or pkg.get("path") or "")
    base = url.rstrip("/").rsplit("/", 1)[-1]
    return re.sub(r"\.git$", "", base) or "?"


def _setting(v) -> str:
    if isinstance(v, list):
        return " ".join(str(x) for x in v)
    return str(v)


def _classify(name: str) -> str | None:
    low = name.lower()
    if low.endswith(_SKIP_EXTS) or low == "info.plist":
        return None
    return "source" if low.endswith(_SOURCE_EXTS) else "resource"


def _disk_files(folder: Path, excluded: set[str]) -> list[tuple[str, str]]:
    """(kind, relative path) of what an Xcode 16 synchronized folder holds; a wrapper (.xcassets) is one item."""
    out: list[tuple[str, str]] = []
    try:
        if not folder.is_dir():
            return out
        for dirpath, dirnames, filenames in os.walk(folder):
            rel_dir = os.path.relpath(dirpath, folder)
            keep = []
            for d in sorted(dirnames):
                if d.startswith("."):
                    continue
                if os.path.splitext(d)[1]:  # Assets.xcassets, Model.xcdatamodeld, en.lproj: one item
                    rel = os.path.normpath(os.path.join(rel_dir, d)).replace(os.sep, "/")
                    if rel not in excluded and (kind := _classify(d)):
                        out.append((kind, rel))
                else:
                    keep.append(d)
            dirnames[:] = keep
            for f in sorted(filenames):
                if f.startswith("."):
                    continue
                rel = os.path.normpath(os.path.join(rel_dir, f)).replace(os.sep, "/")
                if rel not in excluded and (kind := _classify(f)):
                    out.append((kind, rel))
                if len(out) >= MAX_DISK_FILES:
                    return out
    except OSError:
        pass
    return out


def project_view(text: str, name: str = "", project_dir: str | os.PathLike | None = None) -> str:
    """project.pbxproj written out resolved (see the module doc). `name`: the .xcodeproj's name; `project_dir`: the
    folder that holds it (for Xcode 16 synchronized folders). "" when it is not a project."""
    root = parse_plist(text)
    if not isinstance(root, dict) or not isinstance(root.get("objects"), dict):
        return ""
    objs: dict = root["objects"]

    def get(oid) -> dict:
        o = objs.get(oid) if isinstance(oid, str) else None
        return o if isinstance(o, dict) else {}

    proj = get(root.get("rootObject"))
    lines: list[str] = [f"project {name}".rstrip()]
    if root.get("objectVersion"):
        lines.append(f"project object version {root['objectVersion']}")

    def configs(list_id) -> list[tuple[str, dict]]:
        out = []
        for cid in get(list_id).get("buildConfigurations") or []:
            c = get(cid)
            bs = c.get("buildSettings") if isinstance(c.get("buildSettings"), dict) else {}
            out.append((str(c.get("name") or "?"), bs))
        return out

    proj_cfgs = dict(configs(proj.get("buildConfigurationList")))
    target_names = {t: _name(get(t)) for t in proj.get("targets") or [] if isinstance(t, str)}

    def file_name(build_file: dict) -> str | None:
        if build_file.get("fileRef"):
            return _name(get(build_file["fileRef"]))
        if build_file.get("productRef"):
            return str(get(build_file["productRef"]).get("productName") or "?")
        return None

    groups_parent: dict[str, str] = {}
    for oid, o in objs.items():
        if isinstance(o, dict) and isinstance(o.get("children"), list):
            for c in o["children"]:
                if isinstance(c, str):
                    groups_parent[c] = oid

    for tid in proj.get("targets") or []:
        t = get(tid)
        tn = _name(t)
        kind = PRODUCT_TYPES.get(str(t.get("productType") or ""), str(t.get("productType") or "").rsplit(".", 1)[-1])
        if t.get("isa") == "PBXAggregateTarget":
            kind = "aggregate"
        elif t.get("isa") == "PBXLegacyTarget":
            kind = "external build"
        lines.append(f"target {tn} ({kind or 'target'})")
        if t.get("productReference"):
            lines.append(f"{tn}: product {_name(get(t['productReference']))}")
        for did in t.get("dependencies") or []:
            d = get(did)
            dn = target_names.get(d.get("target")) or str(d.get("name") or "") or str(
                get(d.get("targetProxy")).get("remoteInfo") or "?")
            lines.append(f"{tn}: depends on {dn}")
        for pid in t.get("buildPhases") or []:
            ph = get(pid)
            isa = ph.get("isa")
            files = [n for f in ph.get("files") or [] if (n := file_name(get(f)))]
            if isa == "PBXSourcesBuildPhase":
                lines += [f"{tn}: source {n}" for n in files]
            elif isa == "PBXResourcesBuildPhase":
                lines += [f"{tn}: resource {n}" for n in files]
            elif isa == "PBXFrameworksBuildPhase":
                lines += [f"{tn}: framework {n}" for n in files]
            elif isa == "PBXHeadersBuildPhase":
                lines += [f"{tn}: header {n}" for n in files]
            elif isa == "PBXCopyFilesBuildPhase":
                lines += [f"{tn}: copy {n}" for n in files]
            elif isa == "PBXShellScriptBuildPhase":
                lines.append(f"{tn}: run script {ph.get('name') or 'Run Script'}")
        for pdid in t.get("packageProductDependencies") or []:
            pd = get(pdid)
            pkg = get(pd.get("package"))
            if pkg:
                lines.append(f"{tn}: package dependency {_package_name(pkg)}")
            lines.append(f"{tn}: package product {pd.get('productName') or '?'}")
        for gid in t.get("fileSystemSynchronizedGroups") or []:
            g = get(gid)
            gpath = str(g.get("path") or g.get("name") or "")
            lines.append(f"{tn}: folder {gpath}")
            excluded: set[str] = set()
            for eid in g.get("exceptions") or []:
                e = get(eid)
                if e.get("target") in (None, tid):
                    excluded.update(str(x) for x in e.get("membershipExceptions") or [])
            if project_dir and gpath:
                parts = [gpath]
                cur = groups_parent.get(gid)
                while cur and len(parts) < 32:
                    p = get(cur).get("path")
                    if p:
                        parts.insert(0, str(p))
                    cur = groups_parent.get(cur)
                for kind_, rel in _disk_files(Path(project_dir).joinpath(*parts), excluded):
                    lines.append(f"{tn}: {kind_} {os.path.basename(rel)}")
        tcfgs = configs(t.get("buildConfigurationList"))
        for cname, bs in tcfgs:
            merged = {**(proj_cfgs.get(cname) or {}), **bs}
            for k in sorted(merged):
                if _SECRET_SETTINGS.match(k):
                    lines.append(f"{tn} {cname}: {k} set" if str(merged[k]).strip() else f"{tn} {cname}: {k} empty")
                else:
                    lines.append(f"{tn} {cname}: {k} = {_setting(merged[k])}")
    for pid in proj.get("packageReferences") or []:
        pkg = get(pid)
        if pkg.get("isa") == "XCLocalSwiftPackageReference":
            lines.append(f"package {_package_name(pkg)}: local {pkg.get('relativePath') or pkg.get('path') or ''}")
            continue
        req = pkg.get("requirement") if isinstance(pkg.get("requirement"), dict) else {}
        rule = " ".join(str(req[k]) for k in ("kind", "minimumVersion", "version", "branch", "revision",
                                              "maximumVersion") if req.get(k))
        lines.append(f"package {_package_name(pkg)}: {pkg.get('repositoryURL') or '?'}" + (f" ({rule})" if rule else ""))
    for oid, o in objs.items():
        if not isinstance(o, dict):
            continue
        if o.get("isa") in ("PBXGroup", "PBXVariantGroup") and (o.get("name") or o.get("path")):
            kids = [_name(get(c)) for c in o.get("children") or []]
            lines.append(f"group {_name(o)}: {', '.join(kids)}")
        elif o.get("isa") == "PBXFileSystemSynchronizedRootGroup":
            lines.append(f"folder {o.get('path') or o.get('name') or '?'}")
    for cname, bs in proj_cfgs.items():
        for k in sorted(bs):
            if _SECRET_SETTINGS.match(k):
                lines.append(f"project {cname}: {k} set")
            else:
                lines.append(f"project {cname}: {k} = {_setting(bs[k])}")
    out = "\n".join(lines)
    return out[:MAX_VIEW_CHARS]


# --- schemes and plists ------------------------------------------------------------------------------------------------

def scheme_view(text: str, name: str = "") -> str:
    """A .xcscheme in plain words (see the module doc). "" when it is not a scheme."""
    try:
        root = ET.fromstring(text.lstrip("﻿"))
    except ET.ParseError:
        return ""
    if root.tag != "Scheme":
        return ""
    sn = name[:-len(".xcscheme")] if name.endswith(".xcscheme") else (name or "?")

    def names(el) -> list[str]:
        return [str(b.get("BlueprintName") or b.get("BuildableName") or "?") for b in el.iter("BuildableReference")]

    build: list[str] = []
    if (ba := root.find("BuildAction")) is not None:
        build = names(ba)
    tests: list[str] = []
    if (ta := root.find("TestAction")) is not None:
        for tr in ta.iter("TestableReference"):
            if str(tr.get("skipped") or "NO") != "YES":
                tests += names(tr)
    run: list[str] = []
    la = root.find("LaunchAction")
    if la is not None:
        for r in list(la.iter("BuildableProductRunnable")) + list(la.iter("RemoteRunnable")):
            run += names(r)
    summary = [f"build {', '.join(build)}" if build else "", f"test {', '.join(tests)}" if tests else ""]
    if la is not None and la.get("buildConfiguration"):
        summary.append(f"run configuration {la.get('buildConfiguration')}")
    lines = [f"scheme {sn}: " + ", ".join(x for x in summary if x)]
    lines += [f"scheme {sn}: build {b}" for b in build]
    lines += [f"scheme {sn}: test {t}" for t in tests]
    lines += [f"scheme {sn}: run {r}" for r in run]
    for tag, word in (("TestAction", "test"), ("LaunchAction", "run"), ("ProfileAction", "profile"),
                      ("AnalyzeAction", "analyze"), ("ArchiveAction", "archive")):
        el = root.find(tag)
        if el is not None and el.get("buildConfiguration"):
            lines.append(f"scheme {sn}: {word} configuration {el.get('buildConfiguration')}")
    if la is not None:
        for a in la.iter("CommandLineArgument"):
            if str(a.get("isEnabled") or "YES") == "YES":
                lines.append(f"scheme {sn}: run argument {a.get('argument') or ''}")
        for e in la.iter("EnvironmentVariable"):
            if str(e.get("isEnabled") or "YES") == "YES":
                lines.append(f"scheme {sn}: run environment {e.get('key') or '?'} set")
    return "\n".join(lines)


def _flat(v, key: str, out: list[str], depth: int = 0) -> None:
    if len(out) > 5000 or depth > MAX_DEPTH:
        return
    if isinstance(v, dict):
        if not v and key:
            out.append(f"{key} = {{}}")
        for k, x in v.items():
            _flat(x, f"{key}.{k}" if key else str(k), out, depth + 1)
    elif isinstance(v, list):
        if all(not isinstance(x, (dict, list)) for x in v):
            out.append(f"{key} = [{', '.join(_scalar(x) for x in v)}]")
        else:
            for n, x in enumerate(v):
                _flat(x, f"{key}[{n}]", out, depth + 1)
    else:
        out.append(f"{key} = {_scalar(v)}")


def _scalar(v) -> str:
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, bytes):
        return f"<{len(v)} bytes>"
    if hasattr(v, "isoformat"):
        return v.isoformat()
    return str(v)


def plist_view(data: bytes | str) -> str:
    """An Info.plist / .entitlements (XML or binary) as `key = value` lines. "" when it is not a plist."""
    try:
        raw = data.encode("utf-8") if isinstance(data, str) else data
        obj = plistlib.loads(raw)
    except Exception:  # noqa: BLE001
        obj = parse_plist(data if isinstance(data, str) else data.decode("utf-8", "replace"))
    if not isinstance(obj, (dict, list)):
        return ""
    out: list[str] = []
    _flat(obj, "", out)
    return "\n".join(out)


def read_view(path: str | os.PathLike) -> str:
    """The resolved view of an Xcode file, "" when it is not one or can't be read. A .xcodeproj folder reads as its
    project.pbxproj."""
    try:
        p = Path(path)
        if p.suffix == ".xcodeproj" and p.is_dir():
            p = p / "project.pbxproj"
        if not is_xcode(p) or not p.is_file() or p.stat().st_size > MAX_BYTES:
            return ""
        low = p.name.lower()
        if low.endswith((".plist", ".entitlements")):
            return plist_view(p.read_bytes())[:MAX_VIEW_CHARS]
        text = p.read_text(encoding="utf-8", errors="replace")
        if low.endswith(".xcscheme"):
            return scheme_view(text, p.name)[:MAX_VIEW_CHARS]
        proj = p.parent.name if p.parent.name.endswith(".xcodeproj") else p.name
        return project_view(text, proj, p.parent.parent if p.parent.name.endswith(".xcodeproj") else None)
    except Exception:  # noqa: BLE001 - a check never fails on a file it could not read
        return ""


def with_view(path: str | os.PathLike, raw: str) -> str:
    """The text a check scans: the raw file, then the view (when there is one)."""
    view = read_view(path) if is_xcode(path) else ""
    return f"{raw}\n\n{VIEW_MARK}\n{view}\n" if view else raw
