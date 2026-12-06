"""server.workspace.onshape_state: the learner's newest Onshape document as the checks read it. The API answers below are
modelled on Onshape's REST API documentation (documents list, elements, BTMFeature-134 features with featureStates,
parts, mass properties, variables, assembly definition with mate features); served by httpx.MockTransport. There is no
live test (it would need an Onshape account and API keys)."""
from __future__ import annotations

import logging
import time

import httpx
import pytest

from server.checks import evaluate_step
from server.checks.evaluator import RunContext
from server.workspace import connections
from server.workspace import onshape_state as os_

DID, WID = "a" * 24, "b" * 24
PS, ASM, DRW = "c" * 24, "d" * 24, "e" * 24
ACCESS, SECRET = "AKtestAccessKey0001", "SKtestSecretKeyVerySecret0001"


@pytest.fixture(autouse=True)
def _clean(tmp_path, monkeypatch):
    monkeypatch.setenv("MIYAGI_DOT_DIR", str(tmp_path / "home"))
    monkeypatch.setenv("TZ", "UTC")
    time.tzset()
    os_.reset()
    yield
    os_.reset()


def _connect():
    assert connections.set_("onshape", {"access_key": ACCESS, "secret_key": SECRET})


def _q(expr, value, pid, units="meter"):
    return {"type": 147, "typeName": "BTMParameterQuantity",
            "message": {"parameterId": pid, "expression": expr, "value": value, "units": units, "isInteger": False}}


def _enum(pid, value, enum_name):
    return {"type": 145, "typeName": "BTMParameterEnum",
            "message": {"parameterId": pid, "value": value, "enumName": enum_name, "namespace": ""}}


def _line(construction=False):
    return {"type": 155, "typeName": "BTMSketchCurveSegment",
            "message": {"entityId": "l", "isConstruction": construction,
                        "geometry": {"type": 117, "typeName": "BTCurveGeometryLine", "message": {"pntX": 0, "pntY": 0}}}}


CIRCLE = {"type": 4, "typeName": "BTMSketchCurve",
          "message": {"entityId": "c", "isConstruction": False,
                      "geometry": {"type": 115, "typeName": "BTCurveGeometryCircle", "message": {"radius": 0.005}}}}

DOCUMENTS = {"previous": None, "next": None, "href": "https://cad.onshape.com/api/v6/documents?...", "items": [
    {"id": DID, "name": "Phone stand", "modifiedAt": "2026-12-06T10:31:22.418+00:00", "trash": False,
     "defaultWorkspace": {"id": WID, "name": "Main", "href": "..."}, "owner": {"name": "learner"}},
    {"id": "f" * 24, "name": "Old bracket", "modifiedAt": "2026-11-01T09:00:00.000+00:00",
     "defaultWorkspace": {"id": "9" * 24, "name": "Main"}},
]}

ELEMENTS = [
    {"id": PS, "name": "Part Studio 1", "elementType": "PARTSTUDIO", "dataType": "onshape/partstudio",
     "microversionId": "1" * 24},
    {"id": ASM, "name": "Assembly 1", "elementType": "ASSEMBLY", "dataType": "onshape/assembly"},
    {"id": DRW, "name": "Drawing 1", "elementType": "APPLICATION", "dataType": "onshape-app/drawing"},
]

FEATURES = {
    "btType": "BTFeatureListResponse-2457", "isComplete": True, "serializationVersion": "1.1.24",
    "features": [
        {"type": 134, "typeName": "BTMFeature", "message": {
            "featureType": "assignVariable", "featureId": "FV1", "name": "Variable 1", "suppressed": False,
            "parameters": [_enum("variableType", "LENGTH", "VariableType"),
                           {"type": 149, "typeName": "BTMParameterString",
                            "message": {"parameterId": "name", "value": "width"}},
                           _q("40 mm", 0.04, "lengthValue")]}},
        {"type": 151, "typeName": "BTMSketch", "message": {
            "featureType": "newSketch", "featureId": "FS1", "name": "Sketch 1", "suppressed": False,
            "parameters": [], "entities": [_line(), _line(), _line(), _line(), CIRCLE, _line(construction=True)],
            "constraints": [{"type": 2, "typeName": "BTMSketchConstraint", "message": {"constraintType": "HORIZONTAL"}}] * 6}},
        {"type": 134, "typeName": "BTMFeature", "message": {
            "featureType": "extrude", "featureId": "FE1", "name": "Extrude 1", "suppressed": False,
            "parameters": [_enum("bodyType", "SOLID", "ToolBodyType"), _enum("operationType", "NEW", "NewBodyOperationType"),
                           _enum("endBound", "BLIND", "BoundingType"), _q("#width", 0.04, "depth")]}},
        {"type": 134, "typeName": "BTMFeature", "message": {
            "featureType": "extrude", "featureId": "FE2", "name": "Extrude 2", "suppressed": False,
            "parameters": [_enum("operationType", "REMOVE", "NewBodyOperationType"),
                           _enum("endBound", "THROUGH_ALL", "BoundingType"), _q("25 mm", 0.025, "depth")]}},
        {"btType": "BTMFeature-134", "featureType": "fillet", "featureId": "FF1", "name": "Fillet 1", "suppressed": True,
         "parameters": [{"btType": "BTMParameterQuantity-147", "parameterId": "radius", "expression": "2 mm",
                         "value": 0.002, "units": "meter"}]},
    ],
    "featureStates": {
        "FE2": {"type": 1688, "typeName": "BTFeatureState", "message": {"featureStatus": "ERROR", "inactive": False}},
        "FE1": {"type": 1688, "typeName": "BTFeatureState", "message": {"featureStatus": "OK", "inactive": False}},
    },
}

PARTS = [{"name": "Base", "partId": "JHD", "bodyType": "solid", "isHidden": False, "elementId": PS,
          "appearance": {"color": {"red": 160, "green": 160, "blue": 160}, "opacity": 255, "isGenerated": False},
          "material": {"id": "ABS", "displayName": "ABS", "libraryName": "Onshape Material Library"}}]

MASS = {"microversionId": "1" * 24, "bodies": {
    "-all-": {"volume": [1.25e-05, 1.24e-05, 1.26e-05], "mass": [0.0131, 0.0130, 0.0132], "hasMass": True,
              "periphery": [0.004, 0.004, 0.004], "centroid": [0, 0, 0, 0, 0, 0]},
    "JHD": {"volume": [1.25e-05, 1.24e-05, 1.26e-05], "mass": [0.0131, 0.0130, 0.0132], "hasMass": True}}}

VARIABLES = [{"variableStudioReference": None, "variables": [
    {"name": "width", "type": "LENGTH", "description": "", "expression": "40 mm", "value": "0.04 meter"},
    {"name": "lip", "type": "LENGTH", "description": "", "expression": "3 mm", "value": "0.003 meter"}]}]

ASSEMBLY = {"rootAssembly": {
    "documentId": DID, "elementId": ASM, "fullConfiguration": "default",
    "instances": [
        {"id": "MI1", "name": "Base <1>", "type": "Part", "partId": "JHD", "documentId": DID, "elementId": PS,
         "suppressed": False, "isStandardContent": False},
        {"id": "MI2", "name": "Lid <1>", "type": "Assembly", "documentId": DID, "elementId": "0" * 24, "suppressed": False},
    ],
    "occurrences": [{"path": ["MI1"], "fixed": True, "hidden": False, "transform": [1] + [0] * 15},
                    {"path": ["MI2"], "fixed": False, "hidden": False}],
    "features": [
        {"id": "MF1", "featureType": "mate", "suppressed": False,
         "featureData": {"name": "Fastened 1", "mateType": "FASTENED", "matedEntities": []}},
        {"id": "MF2", "featureType": "mate", "suppressed": False,
         "featureData": {"name": "Revolute 1", "mateType": "REVOLUTE", "matedEntities": []}},
        {"id": "MC1", "featureType": "mateConnector", "suppressed": False, "featureData": {"name": "Mate connector 1"}},
    ],
    "patterns": []}, "subAssemblies": [], "parts": []}

ROUTES = {
    "/api/v6/documents": DOCUMENTS,
    f"/api/v6/documents/d/{DID}/w/{WID}/elements": ELEMENTS,
    f"/api/v6/partstudios/d/{DID}/w/{WID}/e/{PS}/features": FEATURES,
    f"/api/v6/parts/d/{DID}/w/{WID}/e/{PS}": PARTS,
    f"/api/v6/partstudios/d/{DID}/w/{WID}/e/{PS}/massproperties": MASS,
    f"/api/v6/variables/d/{DID}/w/{WID}/e/{PS}/variables": VARIABLES,
    f"/api/v6/assemblies/d/{DID}/w/{WID}/e/{ASM}": ASSEMBLY,
}


class Api:
    def __init__(self, status=200, routes=None):
        self.status, self.routes, self.seen = status, routes or ROUTES, []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.seen.append(request)
        if self.status != 200:
            return httpx.Response(self.status, json={"message": "Unauthenticated API request", "status": self.status})
        body = self.routes.get(request.url.path)
        return httpx.Response(200, json=body) if body is not None else httpx.Response(404, json={"status": 404})

    def client(self) -> httpx.Client:
        return httpx.Client(transport=httpx.MockTransport(self))


def test_full_document_text():
    _connect()
    api = Api()
    t = os_.state_text(os_.snapshot(api.client())).splitlines()
    assert t[0] == "onshape: connected"
    assert t[1] == 'document "Phone stand" (modified 2026-12-06 10:31)'
    assert {'tab "Part Studio 1": part studio', 'tab "Assembly 1": assembly', 'tab "Drawing 1": drawing'} <= set(t)
    assert '"Part Studio 1" feature 1: variable "Variable 1" (assignVariable)' in t
    assert '"Part Studio 1" feature 2: sketch "Sketch 1" (newSketch), 4 lines, 1 circle, 1 construction, 6 constraints' in t
    assert '"Part Studio 1" feature 3: extrude "Extrude 1", new, depth #width (= 40 mm)' in t
    assert '"Part Studio 1" feature 4: extrude "Extrude 2", remove, through all, depth 25 mm, error' in t
    assert '"Part Studio 1" feature 5: fillet "Fillet 1", radius 2 mm, suppressed' in t  # the flat btType shape
    assert '"Part Studio 1" part "Base" color #A0A0A0, material ABS' in t
    assert '"Part Studio 1" volume 12500 mm^3' in t and '"Part Studio 1" mass 13.1 g' in t
    assert '"Part Studio 1" part "Base" volume 12500 mm^3' in t
    assert "variable #width = 40 mm" in t and "variable #lip = 3 mm" in t
    assert t.count("variable #width = 40 mm") == 1  # from /variables and the feature, once
    assert '"Assembly 1" instance "Base <1>": part, fixed' in t
    assert '"Assembly 1" instance "Lid <1>": sub-assembly' in t
    assert '"Assembly 1" mate "Fastened 1": fastened' in t and '"Assembly 1" mate "Revolute 1": revolute' in t
    assert not any("Mate connector" in ln for ln in t)
    # the requests: pinned host, Basic auth, the Accept header, the documented query strings
    first = api.seen[0]
    assert first.url.host == "cad.onshape.com" and first.url.scheme == "https"
    assert first.url.params["sortColumn"] == "modifiedAt" and first.url.params["sortOrder"] == "desc"
    assert first.headers["accept"] == os_.ACCEPT
    assert first.headers["authorization"] == httpx.BasicAuth(ACCESS, SECRET)._auth_header
    asm = next(r for r in api.seen if "/assemblies/" in r.url.path)
    assert asm.url.params["includeMateFeatures"] == "true"
    assert os_.status(api.client()) == {"connected": True, "error": None, "document": "Phone stand"}


def test_not_connected_and_no_documents():
    assert os_.state_text(os_.snapshot(Api().client())) == os_.NOT_CONNECTED + "\n"
    assert os_.status() == {"connected": False, "error": None, "document": None}
    _connect()
    os_.reset()
    api = Api(routes={"/api/v6/documents": {"items": []}})
    assert os_.state_text(os_.snapshot(api.client())) == "onshape: connected\nonshape: no documents yet\n"


def test_refused_keys():
    _connect()
    api = Api(status=401)
    snap = os_.snapshot(api.client())
    assert os_.state_text(snap) == "onshape: error the API keys were refused\n"
    assert os_.status(api.client()) == {"connected": False, "error": "the API keys were refused", "document": None}
    os_.reset()
    assert os_.snapshot(Api(status=429).client())["error"].startswith("Onshape is rate limiting")


def test_unreachable():
    _connect()

    def boom(request):
        raise httpx.ConnectError("no route", request=request)

    snap = os_.snapshot(httpx.Client(transport=httpx.MockTransport(boom)))
    assert os_.state_text(snap) == "onshape: error cannot reach Onshape\n"


def test_non_pinned_host_refused(monkeypatch):
    _connect()
    monkeypatch.setattr(os_, "BASE", "https://evil.example.com/api/v6")
    api = Api()
    snap = os_.snapshot(api.client())
    assert api.seen == [] and snap["error"] == "refused a host other than cad.onshape.com"


def test_redirect_not_followed():
    _connect()
    seen = []

    def redirect(request):
        seen.append(request.url.host)
        return httpx.Response(302, headers={"Location": "https://evil.example.com/steal"})

    client = httpx.Client(transport=httpx.MockTransport(redirect), follow_redirects=True)
    snap = os_.snapshot(client)
    assert seen == ["cad.onshape.com"] and snap["error"] == "Onshape answered HTTP 302"


def test_best_effort_calls_may_fail():
    _connect()
    routes = {k: v for k, v in ROUTES.items() if not k.endswith(("massproperties", "/variables"))}
    t = os_.state_text(os_.snapshot(Api(routes=routes).client()))
    assert '"Part Studio 1" feature 3: extrude "Extrude 1"' in t and "volume" not in t
    assert "variable #width = 40 mm" in t  # still known from the #width variable feature


def test_throttle_and_deep_cache(monkeypatch):
    _connect()
    api = Api()
    clock = [100.0]
    monkeypatch.setattr(os_.time, "monotonic", lambda: clock[0])
    os_.snapshot(api.client())
    n = len(api.seen)
    assert n == 7  # documents, elements, 4 per part studio, 1 assembly
    os_.snapshot(api.client())
    assert len(api.seen) == n  # within 3 s: the cached snapshot
    clock[0] += os_.FETCH_EVERY_S + 0.5
    os_.snapshot(api.client())
    assert len(api.seen) == n + 1  # document unchanged: only the documents list is read again
    docs = {**DOCUMENTS, "items": [{**DOCUMENTS["items"][0], "modifiedAt": "2026-12-06T10:40:00.000+00:00"}]}
    api.routes = {**ROUTES, "/api/v6/documents": docs}
    clock[0] += os_.FETCH_EVERY_S + 0.5
    snap = os_.snapshot(api.client())
    assert len(api.seen) == 2 * n + 1 and snap["document"]["modified"] == "2026-12-06 10:40"


def test_refresh_off_on_and_keys_never_written(tmp_path, monkeypatch, caplog):
    caplog.set_level(logging.DEBUG)
    _connect()
    api = Api()
    monkeypatch.setattr(os_, "_make_client", api.client)
    f = tmp_path / os_.STATE_FILE
    assert os_.refresh(f) is False and not f.exists()  # off unless enabled
    os_.enable()
    assert os_.refresh(f) is True
    text = f.read_text()
    assert text == os_.state_text(os_.snapshot())
    assert os_.refresh(f) is False  # at most once a second per file
    os_.reset()
    os_.enable()
    api.status = 401
    assert os_.refresh(f) is True and f.read_text() == "onshape: error the API keys were refused\n"
    for blob in (text, f.read_text(), caplog.text):
        assert ACCESS not in blob and SECRET not in blob


def test_check_reads_the_state_file(tmp_path, monkeypatch):
    _connect()
    monkeypatch.setattr(os_, "_make_client", Api().client)
    os_.enable()
    os_.refresh(tmp_path / "onshape-state.txt")
    step = {"id": "s3", "checks": [
        {"id": "c1", "type": "file_contains", "file": "onshape-state.txt",
         "pattern": r'^"Part Studio 1" feature \d+: extrude "[^"]*", new, depth #width\b'},
        {"id": "c2", "type": "file_contains", "file": "onshape-state.txt",
         "pattern": r'^"Assembly 1" mate "[^"]*": revolute$'},
        {"id": "c3", "type": "file_contains", "file": "onshape-state.txt",
         "pattern": r'^"Part Studio 1" feature \d+: fillet "[^"]*", radius 2 mm$'},  # it is suppressed: fails
    ]}
    got = {r["checkId"]: r["status"] for r in evaluate_step(step, RunContext(workdir=str(tmp_path)))}
    assert got == {"c1": "pass", "c2": "pass", "c3": "fail"}
