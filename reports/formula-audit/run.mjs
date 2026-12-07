// Report-only audit harness. No requests, database, website server or product edits.
import { readFile } from "node:fs/promises";
import ts from "typescript";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const registryFile = await read("../../src/lib/formulas/registry.ts");
const utilsFile = await read("../../src/lib/calc-utils.ts");
const fixtures = JSON.parse(await read("./fixtures.json"));
const typeErase = async (source) => {
  // These files are standalone aside from type-only imports. Fail if that changes.
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  });
  if (/^\s*import\b/m.test(outputText)) throw Error("Audit input gained a runtime import; update harness.");
  return import("data:text/javascript;base64," + Buffer.from(outputText).toString("base64"));
};
const { formulas, getFormulaById } = await typeErase(registryFile);
const { validateInputs, formatNum } = await typeErase(utilsFile);
const catalog = [...formulas, getFormulaById("fi_npv")];
const ids = catalog.map(f => f.id);
if (ids.length !== new Set(ids).size || ids.length !== Object.keys(fixtures).length ||
    ids.some(id => !Object.hasOwn(fixtures, id))) throw Error("Catalog and fixtures differ.");

const loc = new Map(registryFile.split("\n").flatMap((line, i) => {
  const match = /^    id: "([^"]+)", level: /.exec(line);
  return match ? [[match[1], i + 1]] : [];
}));
const errors = { invalidInput: "invalidInput", divByZero: "divByZero" };
const repr = v => typeof v==="number"&&!Number.isFinite(v) ? String(v)
  : v && typeof v==="object" ? Object.fromEntries(Object.entries(v).map(([k,x])=>[k,repr(x)])) : v;
function execute(f, inputs) {
  const v = validateInputs(f.vars, inputs, errors, f.chk);
  if (v.error) return { state: "rejected", error: v.error };
  const result = f.fn(v.parsed);
  const display = typeof result === "number" ? formatNum(result)
    : Object.fromEntries(Object.entries(result).map(([k, x]) => [k, formatNum(x)]));
  return { state: "returned", parsed: repr(v.parsed), output: repr(result), display };
}
const equal = (a, b) => {
  if (typeof b === "number") return typeof a === "number" &&
      Math.abs(a - b) <= 1e-10 * Math.max(1, Math.abs(b));
  if (b && typeof b === "object") return a && typeof a === "object" &&
      Object.keys(a).length === Object.keys(b).length &&
      Object.keys(b).every(k => Object.hasOwn(a, k) && equal(a[k], b[k]));
  return a === b;
};
function compareEdge(actual, expected) {
  if (expected === "reject") return actual.state === "rejected" ? "ok" : "gap";
  if (expected === "undefined-tan") return actual.output?.tan === "Infinity" ? "convention" : "gap";
  if (expected === "not-steps") return actual.output === undefined ? "not-checked" : "convention";
  if (expected === "same") return "not-applicable";
  return actual.state === "returned" && equal(actual.output, expected) ? "ok" : "gap";
}

const rows = catalog.map(f => {
  const sample = fixtures[f.id];
  const varIds=f.vars.map(v=>v.id);
  if (varIds.length!==new Set(varIds).size||!loc.has(f.id)||Object.keys(sample.inputs).sort().join()!==[...varIds].sort().join()) {
    throw Error("Invalid or incomplete fixture for " + f.id);
  }
  const nominal = execute(f, sample.inputs);
  const edgeInputs = { ...sample.inputs, ...sample.edge.patch };
  const edge = execute(f, edgeInputs);
  const missingLocales = ["th", "en", "jp", "ch", "ko"].flatMap(lang =>
    [!f.title[lang] && "title", !f.cat[lang] && "category",
      ...f.vars.filter(v=>!v.label[lang]).map(v=>"input:"+v.id),
      ...Object.entries(f.resultLabels??{}).filter(([,v])=>!v[lang]).map(([k])=>"result:"+k)]
      .filter(Boolean).map(x=>lang+":"+x));
  let blankRejected = null;
  if (varIds.length) {
    blankRejected = varIds.every(id => execute(f, { ...sample.inputs, [id]: "" }).state === "rejected");
  }
  return {
    id:f.id, line:loc.get(f.id), active:formulas.includes(f), level:f.level,
    title:f.title, category:f.cat, subject:f.subject, expression:f.fStr, unit:f.unit,
    fields:f.vars.map(v=>({id:v.id,title:v.label,unit:v.u??"",default:v.def??null})),
    guards:f.chk??[], resultKeys:f.multiResult??[], missingLocales, blankRejected,
    sample:{...sample, actual:nominal, ok: nominal.state==="returned"&&equal(nominal.output,sample.expected)},
    edge:{...sample.edge, inputs:edgeInputs, actual:edge, status:compareEdge(edge,sample.edge.expected)},
  };
});
const extra = [
  ["parser-junk", "geo_sq", {s:"abc"}],
  ["parser-fraction", "geo_sq", {s:"1/2"}],
  ["parser-thai-digits", "geo_sq", {s:"๒"}],
  ["parser-overflow", "geo_sq", {s:"1e309"}],
  ["negative-infinity-label", "ph_newton2", {m:"2",a:"-1e309"}],
  ["near-pole", "trig_sin", {deg:"89.99999999999"}],
  ["gini-cancel", "ps_gini", {A:"1",B:"-1"}],
  ["gini-upper-end", "ps_gini", {A:"1",B:"0"}],
  ["linear-indeterminate", "linear_eq", {a:"0",b:"0"}],
  ["npv-three-flows", "biz_npv", {c0:"1000",r:"10",c1:"440",c2:"484",c3:"532.4"}],
  ["compound-negative-frequency", "biz_compound_interest", {p:"1000",r:"10",n:"-1",t:"1"}],
  ["gpa-implausible", "ed_gpa", {totalGP:"90",totalCredits:"6"}],
  ["small-positive-display", "geo_sq", {s:"0.0001"}],
].map(([id, formulaId, inputs]) => ({
  id, formulaId, inputs, actual:execute(getFormulaById(formulaId), inputs),
}));
const quality = { total:rows.length, public:rows.filter(r=>r.active).length,
  nominalPassed:rows.filter(r=>r.sample.ok).length,
  groups:Object.fromEntries(["elementary","middleSchool","highSchool","university"].map(l=>[l,rows.filter(r=>r.active&&r.level===l).length])),
  edge:Object.fromEntries(["ok","gap","convention","not-applicable"].map(t=>[t,rows.filter(r=>r.edge.status===t).length])),
  blankChecked:rows.filter(r=>r.blankRejected!==null).length,
  blankPassed:rows.filter(r=>r.blankRejected).length,
  localeGaps:rows.filter(r=>r.missingLocales.length).length,
};
console.log(JSON.stringify({quality,rows,extra}, null, 2));
if (quality.nominalPassed!==quality.total) process.exitCode=1;
