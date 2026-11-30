const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  vm = require("node:vm");
const root = path.resolve(__dirname, "..");
test("all web JavaScript and inline HTML scripts parse", () => {
  for (const name of fs.readdirSync(root)) {
    if (name.endsWith(".js"))
      new vm.Script(fs.readFileSync(path.join(root, name), "utf8"), {
        filename: name,
      });
    if (name.endsWith(".html")) {
      const html = fs.readFileSync(path.join(root, name), "utf8");
      for (const m of html.matchAll(
        /<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g,
      ))
        new vm.Script("(async()=>{" + m[1] + "})()", { filename: name });
    }
  }
});
test("all live script, stylesheet and navigation references resolve", () => {
  for (const name of [
    "index.html",
    "financial-forecast.html",
    "surplus.html",
  ]) {
    const html = fs.readFileSync(path.join(root, name), "utf8");
    for (const m of html.matchAll(/(?:src|href)="([^"#]+)"/g)) {
      if (/^(https?:|blob:)/.test(m[1])) continue;
      const target = m[1].split("?")[0];
      if (!target) continue;
      assert.ok(fs.existsSync(path.join(root, target)), name + ": " + target);
    }
  }
});
test("live pages do not invoke obsolete automatic migration or parallel forecast engines", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  for (const old of [
    "finance-meeting-migration.js",
    "meeting-reconcile.js",
    "forecast-engine.js",
    "finance-forecast.js",
    "obligation-forecast-v1.js",
  ])
    assert.ok(!html.includes('src="' + old));
  assert.ok(html.includes("accounting-engine.js?v=3"));
});

test("account confirmation display matches saved funding status with halalas and partial transfers", () => {
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, "accounting-engine.js"), "utf8"), context);
  const source = fs.readFileSync(path.join(root, "actual-v1.js"), "utf8");
  const display = source.slice(source.indexOf("  function isAccountConfirmed(a)"), source.indexOf("  function bankGroups()"));
  context.window.Accounting = context.Accounting;
  context.period = "2026-12";
  context.data = {
    accounts: [{ id: "bills" }],
    budget: [0.1, 0.2].map((amount, i) => ({ id: String(i), month: "2026-12", bankAccountId: "bills", amount })),
    moves: [], priorFunding: { "2026-12": { bills: 0.3 } }
  };
  vm.runInContext(display, context);
  assert.equal(vm.runInContext('isAccountConfirmed(data.accounts[0])', context), true);
  context.data.priorFunding["2026-12"].bills = 0.1;
  assert.equal(vm.runInContext('isAccountConfirmed(data.accounts[0])', context), false);
  context.data.moves = [{ id: "transfer", kind: "transfer", amount: 0.2, posted: true }];
  context.data.fundingLinks = [{ month: "2026-12", accountId: "bills", moveId: "transfer" }];
  assert.equal(vm.runInContext('isAccountConfirmed(data.accounts[0])', context), true);
  context.period = "2027-01";
  assert.equal(vm.runInContext('isAccountConfirmed(data.accounts[0])', context), false);
});

test("funding summary preserves previous confirmation after a new allocation", () => {
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, "accounting-engine.js"), "utf8"), context);
  context.window.Accounting = context.Accounting;
  context.period = "2026-12";
  context.data = { accounts: [{id:"main"}], budget: [{id:"base",month:"2026-12",bankAccountId:"main",amount:100}], moves: [], priorFunding: {"2026-12":{main:100}} };
  const source = fs.readFileSync(path.join(root, "actual-v1.js"), "utf8");
  vm.runInContext(source.slice(source.indexOf("  function fundingSummary(accounts)"), source.indexOf("  function bankGroups()")), context);
  const summary = () => JSON.parse(vm.runInContext('JSON.stringify(fundingSummary(data.accounts))', context));
  assert.deepEqual(summary(), {planned:100,funded:100,rest:0});
  context.data.budget.push({id:"extra",month:"2026-12",bankAccountId:"main",amount:10});
  assert.deepEqual(summary(), {planned:110,funded:100,rest:10});
  context.data.budget.pop();
  assert.deepEqual(summary(), {planned:100,funded:100,rest:0});
  assert.equal(context.data.moves.length, 0);
});

test("zero allocations show neutral for every account role", () => {
  const context = {window:{}};
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root,"accounting-engine.js"),"utf8"),context);
  context.window.Accounting=context.Accounting;context.period="2026-12";
  context.data={accounts:[],budget:[],moves:[]};
  const source=fs.readFileSync(path.join(root,"actual-v1.js"),"utf8");
  vm.runInContext(source.slice(source.indexOf("  function fundingDisplayState(a)"),source.indexOf("  function fundingSummary(accounts)")),context);
  for(const role of ["bank","cash","reserve","investment"]){
    context.data.accounts=[{id:"a",role}];
    context.data.budget=[{id:"zero",month:"2026-12",bankAccountId:"a",amount:0}];
    assert.equal(vm.runInContext('fundingDisplayState(data.accounts[0])',context),"neutral");
  }
  context.data.budget[0].amount=10;
  assert.equal(vm.runInContext('fundingDisplayState(data.accounts[0])',context),"pending");
  context.data.priorFunding={"2026-12":{a:10}};
  assert.equal(vm.runInContext('fundingDisplayState(data.accounts[0])',context),"confirmed");
});

test("SMS can be reposted after undo and is blocked again after repost", () => {
  const context={window:{FinanceImport:{normalize:x=>x.trim(),hash:x=>'hash-'+x},Accounting:{active:m=>m.posted!==false&&!m.importedHistory}}};
  vm.createContext(context);
  const source=fs.readFileSync(path.join(root,"actual-v1.js"),"utf8");
  const start=source.indexOf("  function isSameSms(raw, parsed) {");
  vm.runInContext(source.slice(start,source.indexOf("\n  function ",start+5)),context);
  context.data={moves:[{id:'old',raw:'purchase 25',posted:true,smsHashes:['hash-purchase 25']}],seenHashes:{'hash-purchase 25':1},voidedMoves:[]};
  const duplicate=()=>vm.runInContext('isSameSms("purchase 25",{hash:"hash-purchase 25"})',context);
  assert.equal(duplicate(),true);
  context.data.moves[0].posted=false;
  assert.equal(duplicate(),false);
  context.data.moves.push({id:'new',raw:'purchase 25',posted:true,smsHashes:['hash-purchase 25']});
  assert.equal(duplicate(),true);
  context.data.moves=[];context.data.voidedMoves=[{move:{raw:'purchase 25',smsHashes:['hash-purchase 25']}}];
  assert.equal(duplicate(),false);
  context.data.voidedMoves=[];
  assert.equal(duplicate(),true);
});

test("budget page totals only saved items in the selected month", () => {
  const source=fs.readFileSync(path.join(root,"actual-v1.js"),"utf8");
  const start=source.indexOf('    const items = data.budget.filter',source.indexOf('  function contentBudget()'));
  const code=source.slice(start,source.indexOf('    const saved =',start));
  const context={window:{}};vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root,'accounting-engine.js'),'utf8'),context);
  context.window.Accounting=context.Accounting;
  context.window.FinanceCore={month:()=>{throw Error('Forecast templates must not enter saved budget totals');}};
  context.data={budget:[{month:'2026-12',amount:100},{month:'2026-12',amount:0.25}]};
  context.period='2027-01';
  const evaluate=()=>vm.runInContext('(function(){'+code+'return planned;})()',context);
  assert.equal(evaluate(),0);
  context.data.budget.push({month:'2027-01',amount:20},{month:'2027-01',amount:0});
  assert.equal(evaluate(),20);
  context.period='2026-12';assert.equal(evaluate(),100.25);
});
