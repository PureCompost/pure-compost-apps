// Dependency-free ISO week checks against the actual NIR Tracker script.
// Run from the repository root: TZ=Australia/Adelaide node --test nir-tracker/tests/iso-week.cjs
process.env.TZ = "Australia/Adelaide";
const {test, beforeEach} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
const RealDate = Date;

let app, elements, now, storage;

function makeEl(id){
  return {
    id,
    value: "",
    textContent: "",
    innerHTML: "",
    readOnly: false,
    tagName: id === "weekNumberInput" || id === "historyBatch" || id === "manualBatch" ? (id.includes("Batch") ? "SELECT" : "INPUT") : "DIV",
    classList: {toggle(){}, add(){}, remove(){}, contains(){ return false; }},
    parentElement: {classList: {toggle(){}}},
    options: [],
    appendChild(child){ this.options.push(child); },
    addEventListener(){},
    insertAdjacentHTML(_position, html){ this.innerHTML += html; }
  };
}

function installApp(isoDate){
  now = new RealDate(isoDate + "T09:00:00+10:30");
  class Clock extends RealDate {
    constructor(...args){ super(...(args.length ? args : [now.getTime()])); }
    static now(){ return now.getTime(); }
  }
  elements = {};
  for(const [,id] of html.matchAll(/id="([^"]+)"/g)) elements[id] = makeEl(id);
  storage = {};
  const localStorage = {
    getItem: key => (key in storage ? storage[key] : null),
    setItem: (key, value) => { storage[key] = String(value); },
    removeItem: key => { delete storage[key]; }
  };
  const document = {
    activeElement: null,
    body: {appendChild(){}},
    getElementById(id){
      assert.ok(elements[id], "Missing HTML element " + id);
      return elements[id];
    },
    createElement(tag){
      if(tag === "script"){
        const scriptEl = {src:"", onerror:null, remove(){}};
        queueMicrotask(() => { if(scriptEl.onerror) scriptEl.onerror(); });
        return scriptEl;
      }
      return makeEl(tag);
    },
    createTextNode(text){ return {textContent:text}; },
    querySelectorAll(){ return []; },
    addEventListener(){}
  };
  app = vm.createContext({
    Date: Clock,
    document,
    window: {addEventListener(){}, location:{reload(){}}},
    localStorage,
    navigator: {},
    console,
    setTimeout,
    clearTimeout,
    setInterval(){ return 0; },
    URL: {createObjectURL(){ return "blob:test"; }, revokeObjectURL(){}},
    Blob: function(){},
    CSS: {escape: value => String(value)},
    alert(){}
  });
  vm.runInContext(script, app);
  app.apiGet = (_params, callback) => callback({status:"error"});
}

beforeEach(() => {
  installApp("2026-12-29");
});

function ctx(expr){
  return vm.runInContext(expr, app);
}

function batchNameForFriday(isoDate){
  const friday = new RealDate(isoDate + "T00:00:00");
  const parts = app.isoWeekPartsFromDate(friday);
  return parts.year + "-" + String(parts.week).padStart(2, "0");
}

test("ISO sequence is 2026-52, then 2026-53 on Fri 01/01/2027, then 2027-01 on Fri 08/01/2027", () => {
  assert.equal(app.weeksInBatchYear(2026), 53);
  assert.equal(batchNameForFriday("2026-12-25"), "2026-52");
  assert.equal(batchNameForFriday("2027-01-01"), "2026-53");
  assert.equal(batchNameForFriday("2027-01-08"), "2027-01");
  assert.equal(app.formatDateISOLocal(app.batchStartDate("2026-52")), "2026-12-25");
  assert.equal(app.formatDateISOLocal(app.batchStartDate("2026-53")), "2027-01-01");
  assert.equal(app.formatDateISOLocal(app.batchStartDate("2027-01")), "2027-01-08");
  assert.equal(app.batchNameFromOffset(app.batchOffsetFromName("2026-52")), "2026-52");
  assert.equal(app.batchNameFromOffset(app.batchOffsetFromName("2026-53")), "2026-53");
  assert.equal(app.batchNameFromOffset(app.batchOffsetFromName("2027-01")), "2027-01");
});

test("current week on 29/12/2026 is ISO week 53 / 2026-53", () => {
  assert.equal(app.actualWeekNumber(), 53);
  assert.equal(app.batchNameFromOffset(app.actualWeekOffset()), "2026-53");
});

test("current week on 01/01/2027 is ISO week 53 / 2026-53", () => {
  installApp("2027-01-01");
  assert.equal(app.actualWeekNumber(), 53);
  assert.equal(app.batchNameFromOffset(app.actualWeekOffset()), "2026-53");
});

test("ISO week counts hold for years with and without week 53", () => {
  assert.equal(app.weeksInBatchYear(2015), 53);
  assert.equal(app.weeksInBatchYear(2020), 53);
  assert.equal(app.weeksInBatchYear(2021), 52);
  assert.equal(app.weeksInBatchYear(2026), 53);
  assert.equal(app.weeksInBatchYear(2027), 52);
  assert.equal(app.weeksInBatchYear(2028), 52);
  assert.equal(app.weeksInBatchYear(2032), 53);

  const cases = [
    ["2016-01-01", "2015-53"],
    ["2016-01-08", "2016-01"],
    ["2020-12-25", "2020-52"],
    ["2021-01-01", "2020-53"],
    ["2021-01-08", "2021-01"],
    ["2027-12-31", "2027-52"],
    ["2028-01-07", "2028-01"],
    ["2028-12-29", "2028-52"],
    ["2032-12-31", "2032-53"],
    ["2033-01-07", "2033-01"]
  ];
  for(const [friday, expected] of cases){
    assert.equal(batchNameForFriday(friday), expected, friday);
    assert.equal(app.formatDateISOLocal(app.batchStartDate(expected)), friday, friday);
  }
});

test("offset to batch round trip holds across ISO year boundaries", () => {
  const names = [
    "2015-53", "2016-01",
    "2020-52", "2020-53", "2021-01",
    "2026-18", "2026-52", "2026-53", "2027-01", "2027-52",
    "2028-01", "2028-52", "2032-53", "2033-01"
  ];
  for(const name of names){
    const offset = app.batchOffsetFromName(name);
    assert.equal(app.batchNameFromOffset(offset), name, name);
    assert.equal(app.batchOffsetFromName(app.batchNameFromOffset(offset)), offset, name);
  }

  for(let offset = -80; offset <= 80; offset++){
    const name = app.batchNameFromOffset(offset);
    assert.equal(app.batchOffsetFromName(name), offset, "offset " + offset + " -> " + name);
  }
});

test("version constant and cache name are present and easy to bump", () => {
  assert.equal(ctx("APP_VERSION"), "1.1.0");
  assert.match(html, /id="appVersion"/);
  assert.match(html, /Bump APP_VERSION here and CACHE_NAME in service-worker.js together/);
  const sw = fs.readFileSync(path.join(__dirname, "../service-worker.js"), "utf8");
  assert.match(sw, /pure-compost-nir-v8/);
  assert.match(sw, /Bump CACHE_NAME here and APP_VERSION in index.html together/);
});
