"""A learner in real LibreOffice Calc (live test helper, run with a Python that has `uno`, e.g. /usr/bin/python3):
open the workbook miyagi made, do one lesson step's typing, save it in place in its own format.

    python3 lo_learner.py <workbook> <step: headers|formulas> <port>
"""
import os
import subprocess
import sys
import time

import uno
from com.sun.star.beans import PropertyValue

FILTERS = {".xlsx": "Calc MS Excel 2007 XML", ".xlsm": "Calc MS Excel 2007 VBA XML", ".ods": "calc8"}


def prop(n, v):
    p = PropertyValue()
    p.Name, p.Value = n, v
    return p


def main(path: str, step: str, port: str) -> None:
    profile = f"file:///tmp/miyagi-lo-profile-{port}"
    proc = subprocess.Popen(["soffice", "--headless", "--invisible", "--norestore", "--nologo", f"-env:UserInstallation={profile}",
                             f"--accept=socket,host=127.0.0.1,port={port};urp;"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        ctx = None
        for _ in range(120):
            try:
                local = uno.getComponentContext()
                res = local.ServiceManager.createInstanceWithContext("com.sun.star.bridge.UnoUrlResolver", local)
                ctx = res.resolve(f"uno:socket,host=127.0.0.1,port={port};urp;StarOffice.ComponentContext")
                break
            except Exception:  # noqa: BLE001 - not listening yet
                time.sleep(0.25)
        desk = ctx.ServiceManager.createInstanceWithContext("com.sun.star.frame.Desktop", ctx)
        doc = desk.loadComponentFromURL(uno.systemPathToFileUrl(os.path.abspath(path)), "_blank", 0, (prop("Hidden", True),))
        if doc is None:
            sys.exit(f"LibreOffice could not open {path}")
        sh = doc.Sheets.getByIndex(0)
        if step == "headers":
            for c, v in enumerate(("Item", "Category", "Planned", "Actual")):
                sh.getCellByPosition(c, 0).String = v
            for r, (item, cat, plan, actual) in enumerate((("Rent", "Home", 1200, 1200), ("Food", "Living", 300, 287.5),
                                                           ("Bus pass", "Travel", 60, 64)), 1):
                sh.getCellByPosition(0, r).String = item
                sh.getCellByPosition(1, r).String = cat
                sh.getCellByPosition(2, r).Value = plan
                sh.getCellByPosition(3, r).Value = actual
        elif step == "formulas":
            sh.getCellByPosition(4, 0).String = "Difference"
            for r in range(1, 4):
                sh.getCellByPosition(4, r).Formula = f"=C{r + 1}-D{r + 1}"
            sh.getCellByPosition(4, 4).Formula = "=SUM(E2:E4)"
        doc.calculateAll()
        doc.storeToURL(uno.systemPathToFileUrl(os.path.abspath(path)), (prop("FilterName", FILTERS[os.path.splitext(path)[1].lower()]),))
        doc.close(True)
        try:
            desk.terminate()
        except Exception:  # noqa: BLE001 - the office already went
            pass
    finally:
        try:
            proc.wait(timeout=30)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    main(*sys.argv[1:4])
