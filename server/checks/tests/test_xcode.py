"""server.checks.xcode: an Xcode project's saved project.pbxproj, schemes and plists as the checks read them. The
fixtures in fixtures/xcode/ are hand-modelled on what Xcode 15 writes for a new SwiftUI iOS app (no Xcode here to save
them): an app and a unit-test target, a Swift package, groups, Debug / Release configurations and a shared scheme."""
from __future__ import annotations

import plistlib
import shutil
from pathlib import Path

import pytest

from server.checks import xcode

FIX = Path(__file__).parent / "fixtures" / "xcode"
PBXPROJ = FIX / "MyApp.xcodeproj" / "project.pbxproj"
SCHEME = FIX / "MyApp.xcodeproj" / "xcshareddata" / "xcschemes" / "MyApp.xcscheme"


def _registered() -> bool:
    try:
        from server.checks import app_files
    except ImportError:
        return False
    return "xcode" in getattr(app_files, "READERS", {})


def test_project_resolved():
    v = xcode.read_view(PBXPROJ).splitlines()
    assert v[0] == "project MyApp.xcodeproj"
    for want in [
        "project object version 60", "target MyApp (application)", "target MyAppTests (unit tests)",
        "MyApp: product MyApp.app", "MyApp: source ContentView.swift", "MyApp: source MyAppApp.swift",
        "MyApp: source DetailView.swift", "MyApp: resource Assets.xcassets", "MyApp: resource Preview Assets.xcassets",
        "MyApp: framework StoreKit.framework", "MyApp: framework Algorithms", "MyApp: package dependency swift-algorithms",
        "MyApp: package product Algorithms", "MyApp: run script Run SwiftLint", "MyAppTests: depends on MyApp",
        "MyAppTests: source MyAppTests.swift",
        "package swift-algorithms: https://github.com/apple/swift-algorithms (upToNextMajorVersion 1.2.0)",
        "group Views: ContentView.swift, DetailView.swift", "group Preview Content: Preview Assets.xcassets",
        "MyApp Debug: PRODUCT_BUNDLE_IDENTIFIER = com.example.MyApp",
        "MyApp Release: PRODUCT_BUNDLE_IDENTIFIER = com.example.MyApp",
        "MyAppTests Debug: PRODUCT_BUNDLE_IDENTIFIER = com.example.MyAppTests",
        "MyApp Debug: SWIFT_VERSION = 5.0", "MyApp Debug: IPHONEOS_DEPLOYMENT_TARGET = 17.0",
        "MyApp Debug: INFOPLIST_KEY_CFBundleDisplayName = My App",
        "MyApp Debug: INFOPLIST_KEY_NSCameraUsageDescription = Scan items with the camera.",
        "MyApp Debug: DEVELOPMENT_TEAM set", "MyApp Debug: SDKROOT = iphoneos",  # SDKROOT: the project's, inherited
        "MyApp Debug: LD_RUNPATH_SEARCH_PATHS = $(inherited) @executable_path/Frameworks",
        'MyApp Debug: DEVELOPMENT_ASSET_PATHS = "MyApp/Preview Content"',
        "project Debug: SDKROOT = iphoneos", "project Release: SWIFT_COMPILATION_MODE = wholemodule",
    ]:
        assert want in v, want
    assert not any("9XK2Q7ZP4L" in x for x in v)  # the team id is never written out
    assert not any("MyAppTests: source ContentView.swift" == x for x in v)


def test_scheme():
    v = xcode.read_view(SCHEME).splitlines()
    assert v[0] == "scheme MyApp: build MyApp, test MyAppTests, run configuration Debug"
    for want in ["scheme MyApp: build MyApp", "scheme MyApp: test MyAppTests", "scheme MyApp: run MyApp",
                 "scheme MyApp: run configuration Debug", "scheme MyApp: archive configuration Release",
                 "scheme MyApp: test configuration Debug", "scheme MyApp: run argument -UITestMode",
                 "scheme MyApp: run environment API_TOKEN set"]:
        assert want in v, want
    assert not any("sk-not-a-real-token" in x for x in v)


def test_plists():
    info = xcode.read_view(FIX / "MyApp" / "Info.plist").splitlines()
    assert {"NSAppTransportSecurity.NSAllowsArbitraryLoads = false", "UIBackgroundModes = [audio, fetch]",
            "CFBundleURLTypes[0].CFBundleURLSchemes = [myapp]"} <= set(info)
    ent = xcode.read_view(FIX / "MyApp" / "MyApp.entitlements").splitlines()
    assert {"com.apple.security.app-sandbox = true", "com.apple.developer.healthkit = true",
            "com.apple.developer.icloud-container-identifiers = [iCloud.com.example.MyApp]"} <= set(ent)
    # a binary plist (as Xcode may save one) reads the same
    assert "CFBundleName = Demo" in xcode.plist_view(plistlib.dumps({"CFBundleName": "Demo"}, fmt=plistlib.FMT_BINARY))


def test_xml_pbxproj_reads_the_same(tmp_path):
    parsed = xcode.parse_plist(PBXPROJ.read_text())
    (tmp_path / "MyApp.xcodeproj").mkdir()
    xml = tmp_path / "MyApp.xcodeproj" / "project.pbxproj"
    xml.write_bytes(plistlib.dumps(parsed))
    assert xml.read_text().startswith("<?xml")
    assert xcode.read_view(xml) == xcode.read_view(PBXPROJ)
    assert xcode.read_view(tmp_path / "MyApp.xcodeproj") == xcode.read_view(PBXPROJ)  # the bundle folder


def test_openstep_syntax():
    v = xcode.parse_plist('// !$*UTF8*$!\n{ a = "x \\"q\\" \\n\\t\\U00e9"; /* c */ b = ( 1, two, "3", ); '
                          'c = { d = e; }; // end\n f = <0aff>; g = "$(inherited)"; h = abc_1.2-x/y; }')
    assert v == {"a": 'x "q" \n\té', "b": ["1", "two", "3"], "c": {"d": "e"}, "f": b"\n\xff", "g": "$(inherited)", "h": "abc_1.2-x/y"}
    for bad in ["{ a = ", "{ a b }", "(", "", "{ a = (1, 2; }", "{" * 500]:
        assert xcode.parse_plist(bad) is None, bad


def test_synchronized_folders(tmp_path):
    """Xcode 16 (objectVersion 77): a folder in the project lists no files; they are read from disk."""
    (tmp_path / "Demo.xcodeproj").mkdir()
    src = tmp_path / "Demo"
    (src / "Assets.xcassets" / "AppIcon.appiconset").mkdir(parents=True)
    (src / "Views").mkdir()
    (src / "DemoApp.swift").write_text("import SwiftUI\n")
    (src / "Views" / "ContentView.swift").write_text("import SwiftUI\n")
    (src / "Info.plist").write_text("<plist/>")
    (src / "Secret.swift").write_text("// excluded\n")
    pbx = tmp_path / "Demo.xcodeproj" / "project.pbxproj"
    pbx.write_text('''// !$*UTF8*$!
{
	archiveVersion = 1;
	classes = {
	};
	objectVersion = 77;
	objects = {
		AA0000000000000000000001 = {isa = PBXFileSystemSynchronizedBuildFileExceptionSet; membershipExceptions = (Secret.swift, ); target = AA0000000000000000000005 /* Demo */; };
		AA0000000000000000000002 /* Demo */ = {isa = PBXFileSystemSynchronizedRootGroup; exceptions = (AA0000000000000000000001, ); path = Demo; sourceTree = "<group>"; };
		AA0000000000000000000003 = {isa = PBXGroup; children = (AA0000000000000000000002 /* Demo */, ); sourceTree = "<group>"; };
		AA0000000000000000000005 /* Demo */ = {isa = PBXNativeTarget; buildConfigurationList = AA0000000000000000000007; buildPhases = (); fileSystemSynchronizedGroups = (AA0000000000000000000002 /* Demo */, ); name = Demo; productName = Demo; productType = "com.apple.product-type.application"; };
		AA0000000000000000000006 /* Project object */ = {isa = PBXProject; mainGroup = AA0000000000000000000003; targets = (AA0000000000000000000005 /* Demo */, ); };
		AA0000000000000000000007 = {isa = XCConfigurationList; buildConfigurations = (AA0000000000000000000008 /* Debug */, ); };
		AA0000000000000000000008 /* Debug */ = {isa = XCBuildConfiguration; buildSettings = {MACOSX_DEPLOYMENT_TARGET = 15.0; DEVELOPMENT_TEAM = ""; }; name = Debug; };
	};
	rootObject = AA0000000000000000000006 /* Project object */;
}
''')
    v = xcode.read_view(pbx).splitlines()
    for want in ["target Demo (application)", "Demo: folder Demo", "Demo: source DemoApp.swift",
                 "Demo: source ContentView.swift", "Demo: resource Assets.xcassets", "folder Demo",
                 "Demo Debug: MACOSX_DEPLOYMENT_TARGET = 15.0", "Demo Debug: DEVELOPMENT_TEAM empty"]:
        assert want in v, want
    assert "Demo: source Secret.swift" not in v and not any("Info.plist" in x for x in v)
    assert not any("AppIcon" in x for x in v)  # inside a wrapper folder


def test_with_view_and_predicates(tmp_path):
    raw = PBXPROJ.read_text()
    text = xcode.with_view(PBXPROJ, raw)
    assert text.startswith("// !$*UTF8*$!") and f"\n\n{xcode.VIEW_MARK}\nproject MyApp.xcodeproj\n" in text
    assert xcode.is_xcode("A.xcodeproj/project.pbxproj") and xcode.is_xcode("x/MyApp.xcscheme")
    assert xcode.is_xcode("Info.plist") and xcode.is_xcode("App.entitlements")
    assert not xcode.is_xcode("Package.swift") and not xcode.is_xcode("ContentView.swift")
    assert xcode.with_view("Package.swift", "// swift-tools-version:5.9") == "// swift-tools-version:5.9"
    for name, text in [("project.pbxproj", "{ objects = "), ("a.xcscheme", "<Scheme"), ("b.plist", "not a plist"),
                       ("c.xcscheme", "<NotAScheme/>"), ("project.pbxproj", "{ a = b; }")]:
        p = tmp_path / name
        p.write_text(text)
        assert xcode.read_view(p) == "" and xcode.with_view(p, text) == text, name
    assert xcode.read_view(tmp_path / "missing.pbxproj") == ""


def test_size_cap(tmp_path, monkeypatch):
    shutil.copytree(FIX / "MyApp.xcodeproj", tmp_path / "MyApp.xcodeproj")
    monkeypatch.setattr(xcode, "MAX_BYTES", 100)
    assert xcode.read_view(tmp_path / "MyApp.xcodeproj" / "project.pbxproj") == ""


# --- end to end: only once the evaluator reads Xcode files (server/checks/app_files.READERS) ---------------------------

@pytest.mark.skipif(not _registered(), reason="xcode is not registered in server.checks.app_files.READERS yet")
def test_checks_read_the_view(tmp_path):
    from server.checks import evaluate_step
    from server.checks.evaluator import RunContext
    shutil.copytree(FIX, tmp_path / "app")
    pbx = "MyApp.xcodeproj/project.pbxproj"
    step = {"id": "s1", "checks": [
        {"id": "c1", "type": "file_contains", "file": pbx, "pattern": r"^target MyAppTests \(unit tests\)$"},
        {"id": "c2", "type": "file_contains", "file": pbx, "pattern": r"^MyApp: source DetailView\.swift$"},
        {"id": "c3", "type": "file_contains", "file": pbx, "pattern": r"^MyApp: package dependency swift-algorithms$"},
        {"id": "c4", "type": "file_contains", "file": pbx,
         "pattern": r"^MyApp Debug: PRODUCT_BUNDLE_IDENTIFIER = com\.example\.MyApp$"},
        {"id": "c5", "type": "file_contains", "file": "MyApp.xcodeproj/xcshareddata/xcschemes/MyApp.xcscheme",
         "pattern": r"^scheme MyApp: test MyAppTests$"},
        {"id": "c6", "type": "file_contains", "file": "MyApp/Info.plist", "pattern": r"^UIBackgroundModes = \[.*audio"},
        {"id": "c7", "type": "file_contains", "file": pbx, "pattern": r"^MyApp: source SettingsView\.swift$"},
    ]}
    got = {r["checkId"]: r["status"] for r in evaluate_step(step, RunContext(workdir=str(tmp_path / "app")))}
    assert got == {"c1": "pass", "c2": "pass", "c3": "pass", "c4": "pass", "c5": "pass", "c6": "pass", "c7": "fail"}
