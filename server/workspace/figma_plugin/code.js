// miyagi for Figma: sends the layers of the current page to the miyagi app on this computer, so a lesson can check
// what the learner built. Plain JavaScript, no build step. Runs in Figma's plugin sandbox; ui.html does the network
// call (the sandbox has no fetch to localhost of its own, the UI iframe does, limited by manifest.json networkAccess).
//
// What is sent (see server/workspace/figma_state.py for how it is read): the file's name, the current page's name, the
// selected layer ids, and per layer: id, name, type, x, y, width, height, visible, opacity, fills / strokes (solid
// colour as hex + opacity, other paints by type only), stroke weight, corner radius, auto layout, sizing,
// constraints, a text layer's characters (first 500) + font + size, an instance's main component name. Nothing else,
// never other pages, never images.

var MAX_NODES = 2000;
var MAX_DEPTH = 30;
var MAX_TEXT = 500;
var DEBOUNCE_MS = 1000;

function get(node, key) {
  // Some properties throw or are missing on some node types (a GROUP has no constraints, a page has no x).
  try {
    return node[key];
  } catch (e) {
    return undefined;
  }
}

function isMixed(v) {
  return typeof v === "symbol" || (typeof figma !== "undefined" && v === figma.mixed);
}

function num(v) {
  if (typeof v !== "number" || !isFinite(v)) return null;
  return Math.round(v * 100) / 100;
}

function hex2(c) {
  var v = Math.round(Math.max(0, Math.min(1, c)) * 255).toString(16).toUpperCase();
  return v.length === 1 ? "0" + v : v;
}

function paints(list) {
  if (!list || isMixed(list) || !Array.isArray(list)) return [];
  var out = [];
  for (var i = 0; i < list.length && i < 8; i++) {
    var p = list[i];
    var item = { type: String(p.type || "SOLID"), opacity: num(p.opacity === undefined ? 1 : p.opacity), visible: p.visible !== false };
    if (p.type === "SOLID" && p.color) item.hex = "#" + hex2(p.color.r) + hex2(p.color.g) + hex2(p.color.b);
    out.push(item);
  }
  return out;
}

function cornerRadius(node) {
  var r = get(node, "cornerRadius");
  if (r === undefined) return null;
  if (isMixed(r)) {
    return [num(get(node, "topLeftRadius")) || 0, num(get(node, "topRightRadius")) || 0,
            num(get(node, "bottomRightRadius")) || 0, num(get(node, "bottomLeftRadius")) || 0];
  }
  return num(r);
}

function layout(node) {
  var mode = get(node, "layoutMode");
  if (!mode || mode === "NONE") return null;
  return {
    mode: mode,
    gap: num(get(node, "itemSpacing")),
    padding: [num(get(node, "paddingTop")) || 0, num(get(node, "paddingRight")) || 0,
              num(get(node, "paddingBottom")) || 0, num(get(node, "paddingLeft")) || 0],
    primaryAlign: get(node, "primaryAxisAlignItems") || "",
    counterAlign: get(node, "counterAxisAlignItems") || "",
    wrap: get(node, "layoutWrap") === "WRAP"
  };
}

async function component(node) {
  var main = null;
  try {
    main = typeof node.getMainComponentAsync === "function" ? await node.getMainComponentAsync() : node.mainComponent;
  } catch (e) {
    main = null;
  }
  if (!main) return null;
  var set = main.parent && main.parent.type === "COMPONENT_SET" ? main.parent : null;
  return { id: main.id, name: set ? set.name + "/" + main.name : main.name };
}

async function serialize(node, depth, state) {
  state.count++;
  var out = {
    id: node.id,
    name: String(node.name || ""),
    type: node.type,
    x: num(get(node, "x")) || 0,
    y: num(get(node, "y")) || 0,
    width: num(get(node, "width")) || 0,
    height: num(get(node, "height")) || 0,
    visible: get(node, "visible") !== false,
    opacity: num(get(node, "opacity") === undefined ? 1 : get(node, "opacity")),
    fills: paints(get(node, "fills")),
    strokes: paints(get(node, "strokes"))
  };
  var sw = get(node, "strokeWeight");
  out.strokeWeight = isMixed(sw) ? null : num(sw);
  out.cornerRadius = cornerRadius(node);
  var lay = layout(node);
  if (lay) out.layout = lay;
  var c = get(node, "constraints");
  if (c && c.horizontal) out.constraints = { h: c.horizontal, v: c.vertical };
  var sh = get(node, "layoutSizingHorizontal");
  var sv = get(node, "layoutSizingVertical");
  if (sh || sv) out.sizing = { h: sh || "", v: sv || "" };
  if (node.type === "TEXT") {
    var font = get(node, "fontName");
    var size = get(node, "fontSize");
    out.text = {
      characters: String(get(node, "characters") || "").slice(0, MAX_TEXT),
      family: font && !isMixed(font) ? font.family : null,
      style: font && !isMixed(font) ? font.style : null,
      size: isMixed(size) ? null : num(size)
    };
  }
  if (node.type === "INSTANCE") {
    var comp = await component(node);
    if (comp) {
      out.component = comp.name;
      out.componentId = comp.id;
    }
  }
  out.children = [];
  var kids = get(node, "children") || [];
  for (var i = 0; i < kids.length; i++) {
    if (state.count >= MAX_NODES || depth >= MAX_DEPTH) {
      state.truncated = true;
      break;
    }
    out.children.push(await serialize(kids[i], depth + 1, state));
  }
  return out;
}

async function snapshot() {
  var page = figma.currentPage;
  var state = { count: 0, truncated: false };
  var nodes = [];
  var kids = page.children || [];
  for (var i = 0; i < kids.length; i++) {
    if (state.count >= MAX_NODES) {
      state.truncated = true;
      break;
    }
    nodes.push(await serialize(kids[i], 1, state));
  }
  return {
    v: 1,
    file: String((figma.root && figma.root.name) || ""),
    page: String(page.name || ""),
    selection: (page.selection || []).slice(0, 50).map(function (n) { return n.id; }),
    truncated: state.truncated,
    count: state.count,
    nodes: nodes
  };
}

var timer = null;
var sending = false;
var again = false;

async function send() {
  if (sending) {
    again = true;
    return;
  }
  sending = true;
  try {
    figma.ui.postMessage({ type: "state", payload: await snapshot() });
  } catch (e) {
    figma.ui.postMessage({ type: "error", message: String((e && e.message) || e) });
  }
  sending = false;
  if (again) {
    again = false;
    schedule();
  }
}

function schedule() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(function () {
    timer = null;
    send();
  }, DEBOUNCE_MS);
}

var watched = null;

function watchPage() {
  // With documentAccess "dynamic-page", figma.on("documentchange") needs figma.loadAllPagesAsync() first (slow on big
  // files); the current page's own "nodechange" event covers what we send.
  if (watched && typeof watched.off === "function") watched.off("nodechange", schedule);
  watched = figma.currentPage;
  if (typeof watched.on === "function") watched.on("nodechange", schedule);
}

figma.showUI(__html__, { visible: true, width: 240, height: 120 });
figma.ui.onmessage = function (msg) {
  if (msg && msg.type === "resend") send();
};
watchPage();
figma.on("selectionchange", schedule);
figma.on("currentpagechange", function () {
  watchPage();
  schedule();
});
send();
