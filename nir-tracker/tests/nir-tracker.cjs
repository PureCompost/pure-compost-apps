// Dependency-free regression checks against the actual NIR Tracker script.
// Run from the repository root: TZ=Australia/Adelaide node --test nir-tracker/tests/nir-tracker.cjs
process.env.TZ = "Australia/Adelaide";
const {test, beforeEach} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
const RealDate = Date;

let app, elements, now, storage, apiCalls, apiImpl;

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
  apiCalls = [];
  apiImpl = (params, callback) => callback({status:"error"});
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
  app.apiGet = (params, callback) => {
    apiCalls.push({...params});
    apiImpl(params, callback);
  };
}

beforeEach(() => {
  installApp("2026-12-29");
});

function clearSaveTimers(){
  Object.keys(app.saveTimers || {}).forEach(key => {
    clearTimeout(app.saveTimers[key]);
    delete app.saveTimers[key];
  });
}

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

test("current week on 29/12/2026 is ISO week 53, not 2027-01", () => {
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

test("older-batch load keeps stored values", () => {
  apiImpl = (params, callback) => {
    if(params.action === "loadbatch" && params.Batch === "2026-13"){
      callback({
        status:"success",
        Batch:"2026-13",
        rows:[
          {Batch:"2026-13", Step:"BaleBreak", Reading1:77.6, Reading2:77.4, Reading3:""},
          {Batch:"2026-13", Step:"Load out", Reading1:63.1, Reading2:63.4, Reading3:62.8}
        ]
      });
      return;
    }
    callback({status:"error"});
  };

  assert.equal(app.isBatchLoaded("2026-13"), false);
  let loaded = false;
  app.loadBatchOnDemand("2026-13", () => { loaded = true; });
  assert.equal(loaded, true);
  assert.equal(apiCalls.some(call => call.action === "loadbatch" && call.Batch === "2026-13"), true);
  assert.equal(app.isBatchLoaded("2026-13"), true);
  assert.equal(app.getReading("2026-13", "BaleBreak", 1), "77.6");
  assert.equal(app.getReading("2026-13", "BaleBreak", 2), "77.4");
  assert.equal(app.getReading("2026-13", "Load out", 3), "62.8");
});

test("a single-field edit does not blank other stored fields", () => {
  ctx('latestBatchNames.add("2026-13")');
  ctx('readings[readingKey("2026-13", "BaleBreak", 1)] = "77.6"');
  ctx('readings[readingKey("2026-13", "BaleBreak", 2)] = "77.4"');
  ctx('storedReadings[readingKey("2026-13", "BaleBreak", 1)] = "77.6"');
  ctx('storedReadings[readingKey("2026-13", "BaleBreak", 2)] = "77.4"');

  // Simulate the old wipe: local state lost the second stored reading.
  ctx('delete readings[readingKey("2026-13", "BaleBreak", 2)]');
  app.handleReadingInput("2026-13", "BaleBreak", 1, "76.1");
  clearSaveTimers();

  apiImpl = (params, callback) => callback({status:"success"});
  app.saveLiveRow("2026-13", "BaleBreak");

  const save = apiCalls.find(call => call.action === "save");
  assert.ok(save, "expected a save call");
  assert.equal(save.Batch, "2026-13");
  assert.equal(save.Step, "BaleBreak");
  assert.equal(String(save.Reading1), "76.1");
  assert.equal(String(save.Reading2), "77.4");
  assert.equal(save.Reading3, "");
});

test("saving an unloaded older batch loads stored values before writing", () => {
  apiImpl = (params, callback) => {
    if(params.action === "loadbatch" && params.Batch === "2026-20"){
      callback({
        status:"success",
        rows:[{Batch:"2026-20", Step:"BaleBreak", Reading1:71.7, Reading2:71.3, Reading3:""}]
      });
      return;
    }
    callback({status:"success"});
  };

  app.handleReadingInput("2026-20", "BaleBreak", 1, "72.0");
  clearSaveTimers();
  app.saveLiveRow("2026-20", "BaleBreak");

  assert.equal(apiCalls[0].action, "loadbatch");
  const save = apiCalls.find(call => call.action === "save");
  assert.ok(save, "expected a save after the older batch loaded");
  assert.equal(String(save.Reading1), "72.0");
  assert.equal(String(save.Reading2), "71.3");
});

test("entering 0 still clears a value, and all-zero readings still delete the row", () => {
  ctx('latestBatchNames.add("2026-40")');
  ctx('readings[readingKey("2026-40", "BaleBreak", 1)] = "77.4"');
  ctx('readings[readingKey("2026-40", "BaleBreak", 2)] = "78.1"');
  ctx('storedReadings[readingKey("2026-40", "BaleBreak", 1)] = "77.4"');
  ctx('storedReadings[readingKey("2026-40", "BaleBreak", 2)] = "78.1"');

  apiImpl = (params, callback) => callback({status:"success"});
  app.handleReadingInput("2026-40", "BaleBreak", 1, "0");
  clearSaveTimers();
  app.saveLiveRow("2026-40", "BaleBreak");
  const save = apiCalls.find(call => call.action === "save");
  assert.ok(save, "a single 0 should save, not delete");
  assert.equal(String(save.Reading1), "0");
  assert.equal(String(save.Reading2), "78.1");

  apiCalls = [];
  app.handleReadingInput("2026-40", "BaleBreak", 2, "0");
  clearSaveTimers();
  app.saveLiveRow("2026-40", "BaleBreak");
  const del = apiCalls.find(call => call.action === "delete");
  assert.ok(del, "all-zero readings should delete the row");
  assert.equal(del.Batch, "2026-40");
  assert.equal(del.Step, "BaleBreak");
  assert.equal(apiCalls.some(call => call.action === "save"), false);
});

function seedLoadedBatch(batch, reading1, reading2){
  ctx(`latestBatchNames.add(${JSON.stringify(batch)})`);
  ctx(`readings[readingKey(${JSON.stringify(batch)}, "BaleBreak", 1)] = ${JSON.stringify(String(reading1))}`);
  ctx(`readings[readingKey(${JSON.stringify(batch)}, "BaleBreak", 2)] = ${JSON.stringify(String(reading2))}`);
  ctx(`storedReadings[readingKey(${JSON.stringify(batch)}, "BaleBreak", 1)] = ${JSON.stringify(String(reading1))}`);
  ctx(`storedReadings[readingKey(${JSON.stringify(batch)}, "BaleBreak", 2)] = ${JSON.stringify(String(reading2))}`);
}

function recentPayload(batch, reading1, reading2){
  return {
    status: "success",
    batches: [batch],
    rows: [{Batch: batch, Step: "BaleBreak", Reading1: reading1, Reading2: reading2, Reading3: ""}]
  };
}

test("refresh before save keeps 74.5 and sends 74.5", () => {
  seedLoadedBatch("2026-52", 70, 71);
  app.handleReadingInput("2026-52", "BaleBreak", 1, "74.5");
  clearSaveTimers();

  app.applyRecentRows(recentPayload("2026-52", 70, 71), Date.now());
  assert.equal(app.getReading("2026-52", "BaleBreak", 1), "74.5");
  assert.equal(app.getReading("2026-52", "BaleBreak", 2), "71");

  apiImpl = (params, callback) => callback({status:"success"});
  app.saveLiveRow("2026-52", "BaleBreak");
  const save = apiCalls.find(call => call.action === "save");
  assert.ok(save, "expected a save call");
  assert.equal(String(save.Reading1), "74.5");
  assert.equal(String(save.Reading2), "71");
  assert.equal(elements.status.textContent, "Saved live");
});

test("loadbatch before save keeps 74.5 and sends 74.5", () => {
  let finishLoad;
  apiImpl = (params, callback) => {
    if(params.action === "loadbatch" && params.Batch === "2026-52"){
      finishLoad = callback;
      return;
    }
    callback({status:"success"});
  };

  app.handleReadingInput("2026-52", "BaleBreak", 1, "74.5");
  clearSaveTimers();
  app.saveLiveRow("2026-52", "BaleBreak");
  assert.equal(typeof finishLoad, "function");

  app.applyRecentRows(recentPayload("2026-51", 76.7, 75.8), Date.now());
  finishLoad({
    status:"success",
    rows:[{Batch:"2026-52", Step:"BaleBreak", Reading1:70, Reading2:71, Reading3:""}]
  });

  assert.equal(app.getReading("2026-52", "BaleBreak", 1), "74.5");
  const save = apiCalls.find(call => call.action === "save");
  assert.ok(save, "expected a save after loadbatch");
  assert.equal(String(save.Reading1), "74.5");
  assert.equal(String(save.Reading2), "71");
  assert.equal(elements.status.textContent, "Saved live");
});

test("a failed save keeps the pending edit", () => {
  seedLoadedBatch("2026-52", 70, 71);
  app.handleReadingInput("2026-52", "BaleBreak", 1, "74.5");
  clearSaveTimers();

  apiImpl = (params, callback) => callback({status:"error"});
  app.saveLiveRow("2026-52", "BaleBreak");
  assert.equal(ctx('pendingEdits[readingKey("2026-52", "BaleBreak", 1)]'), "74.5");
  assert.equal(app.getReading("2026-52", "BaleBreak", 1), "74.5");
  assert.equal(elements.status.textContent, "Reading could not be saved");

  app.applyRecentRows(recentPayload("2026-52", 70, 71), Date.now());
  assert.equal(app.getReading("2026-52", "BaleBreak", 1), "74.5");
});

test("after success the pending edit is cleared and later server values show", () => {
  seedLoadedBatch("2026-52", 70, 71);
  app.handleReadingInput("2026-52", "BaleBreak", 1, "74.5");
  clearSaveTimers();

  apiImpl = (params, callback) => callback({status:"success"});
  app.saveLiveRow("2026-52", "BaleBreak");
  assert.equal(ctx('pendingEdits[readingKey("2026-52", "BaleBreak", 1)]'), undefined);
  assert.equal(elements.status.textContent, "Saved live");

  app.applyRecentRows(recentPayload("2026-52", 70, 71), ctx("Date.now()") - 5);
  assert.equal(app.getReading("2026-52", "BaleBreak", 1), "74.5");

  app.applyRecentRows(recentPayload("2026-52", 80, 71), ctx("Date.now()") + 5);
  assert.equal(app.getReading("2026-52", "BaleBreak", 1), "80");
  assert.equal(app.getReading("2026-52", "BaleBreak", 2), "71");
});

test("old loadrecent after save and another loadbatch keeps 74.5", () => {
  seedLoadedBatch("2026-52", 70, 71);
  const oldRecentStartedAt = ctx("Date.now()") - 20;

  app.handleReadingInput("2026-52", "BaleBreak", 1, "74.5");
  clearSaveTimers();
  apiImpl = (params, callback) => {
    if(params.action === "loadbatch" && params.Batch === "2026-13"){
      callback({
        status:"success",
        rows:[{Batch:"2026-13", Step:"BaleBreak", Reading1:77.6, Reading2:77.4, Reading3:""}]
      });
      return;
    }
    callback({status:"success"});
  };
  app.saveLiveRow("2026-52", "BaleBreak");
  assert.equal(app.getReading("2026-52", "BaleBreak", 1), "74.5");

  app.loadBatchOnDemand("2026-13", () => {});
  assert.equal(app.getReading("2026-13", "BaleBreak", 1), "77.6");

  app.applyRecentRows(recentPayload("2026-52", 70, 71), oldRecentStartedAt);
  assert.equal(app.getReading("2026-52", "BaleBreak", 1), "74.5");
  assert.equal(app.getReading("2026-52", "BaleBreak", 2), "71");

  apiCalls = [];
  app.handleReadingInput("2026-52", "BaleBreak", 2, "72");
  clearSaveTimers();
  app.saveLiveRow("2026-52", "BaleBreak");
  const save = apiCalls.find(call => call.action === "save");
  assert.ok(save, "expected the later Reading2 save");
  assert.equal(String(save.Reading1), "74.5");
  assert.equal(String(save.Reading2), "72");
  assert.equal(elements.status.textContent, "Saved live");
});

test("overlapping loadrecent calls keep the saved 74.5", () => {
  seedLoadedBatch("2026-52", 70, 71);
  const olderStartedAt = ctx("Date.now()") - 20;
  const newerStartedAt = ctx("Date.now()") - 10;

  app.handleReadingInput("2026-52", "BaleBreak", 1, "74.5");
  clearSaveTimers();
  apiImpl = (params, callback) => callback({status:"success"});
  app.saveLiveRow("2026-52", "BaleBreak");

  app.applyRecentRows(recentPayload("2026-52", 80, 71), newerStartedAt);
  assert.equal(app.getReading("2026-52", "BaleBreak", 1), "74.5");

  app.applyRecentRows(recentPayload("2026-52", 70, 71), olderStartedAt);
  assert.equal(app.getReading("2026-52", "BaleBreak", 1), "74.5");

  apiCalls = [];
  app.handleReadingInput("2026-52", "BaleBreak", 2, "72");
  clearSaveTimers();
  app.saveLiveRow("2026-52", "BaleBreak");
  const save = apiCalls.find(call => call.action === "save");
  assert.equal(String(save.Reading1), "74.5");
  assert.equal(String(save.Reading2), "72");
});

test("out-of-order save responses keep the newer 75", () => {
  seedLoadedBatch("2026-52", 70, 71);
  const held = [];
  apiImpl = (params, callback) => {
    if(params.action === "save") held.push({params, callback});
    else callback({status:"success"});
  };

  app.handleReadingInput("2026-52", "BaleBreak", 1, "74");
  clearSaveTimers();
  app.saveLiveRow("2026-52", "BaleBreak");
  assert.equal(held.length, 1);
  assert.equal(String(held[0].params.Reading1), "74");

  app.handleReadingInput("2026-52", "BaleBreak", 1, "75");
  clearSaveTimers();
  app.saveLiveRow("2026-52", "BaleBreak");
  assert.equal(held.length, 1, "second save waits until the first row save returns");

  held[0].callback({status:"success"});
  assert.equal(held.length, 2);
  assert.equal(String(held[1].params.Reading1), "75");

  held[1].callback({status:"success"});
  held[0].callback({status:"success"});

  assert.equal(app.getReading("2026-52", "BaleBreak", 1), "75");
  assert.equal(ctx('storedReadings[readingKey("2026-52", "BaleBreak", 1)]'), "75");
  assert.equal(elements.status.textContent, "Saved live");

  apiCalls = [];
  apiImpl = (params, callback) => callback({status:"success"});
  app.handleReadingInput("2026-52", "BaleBreak", 2, "72");
  clearSaveTimers();
  app.saveLiveRow("2026-52", "BaleBreak");
  const save = apiCalls.find(call => call.action === "save");
  assert.equal(String(save.Reading1), "75");
  assert.equal(String(save.Reading2), "72");
});

test("a newer edit pending when a save succeeds sends exactly one follow-up", () => {
  seedLoadedBatch("2026-52", 70, 71);
  const held = [];
  apiImpl = (params, callback) => {
    if(params.action === "save") held.push({params, callback});
    else callback({status:"success"});
  };

  app.handleReadingInput("2026-52", "BaleBreak", 1, "74");
  clearSaveTimers();
  app.saveLiveRow("2026-52", "BaleBreak");
  app.handleReadingInput("2026-52", "BaleBreak", 1, "75");
  assert.equal(held.length, 1);

  held[0].callback({status:"success"});
  assert.equal(held.length, 2, "exactly one follow-up save");
  assert.equal(String(held[1].params.Reading1), "75");
  assert.equal(Object.keys(app.saveTimers || {}).length, 0);

  held[1].callback({status:"success"});
  clearSaveTimers();
  assert.equal(held.length, 2);
  assert.equal(app.getReading("2026-52", "BaleBreak", 1), "75");
  assert.equal(elements.status.textContent, "Saved live");
});

test("version number is present and easy to bump", () => {
  assert.equal(ctx("APP_VERSION"), "1.1.0");
  assert.match(html, /id="appVersion"/);
  assert.match(html, /Bump APP_VERSION here and CACHE_NAME in service-worker.js together/);
  const sw = fs.readFileSync(path.join(__dirname, "../service-worker.js"), "utf8");
  assert.match(sw, /pure-compost-nir-v8/);
});
