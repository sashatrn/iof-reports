import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig, setConfigPath } from "../config";
import { generateReportHtml, generateReportsHtml } from "../core/generate-report-html";
import { normalizeDiplomasConfig } from "../diplomas-config";
import { buildDiplomasHtml, teamDiplomaEntries } from "./diplomas-report";
import { buildSummaryTeamHtml } from "./summary-team-report";
import { buildSummaryTeamMembers } from "./summary-team-source";

const dirs: string[] = [];
afterEach(() => {
  setConfigPath(undefined);
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function config(input: object = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "diplomas-"));
  dirs.push(dir);
  const file = path.join(dir, "config.json");
  fs.writeFileSync(file, JSON.stringify(input));
  setConfigPath(file);
  return loadConfig();
}

const fixture = (name: string) => fs.readFileSync(path.resolve(__dirname, `../__fixtures__/${name}.xml`), "utf8");
const person = (name: string, place: number, time: number, status = "OK", score = 0) => `
  <PersonResult><Person><Name><Given></Given><Family>${name}</Family></Name></Person>
  <Organisation><Name>Школа</Name></Organisation><Result>
  <Position>${place}</Position><Time>${time}</Time><Status>${status}</Status>
  <Score type="Score">${score}</Score></Result></PersonResult>`;
const xml = (people: string) => `<ResultList><Event><StartTime><Date>2026-10-24</Date></StartTime></Event>
  <ClassResult><Class><Name>Ч5-6</Name></Class>${people}</ClassResult></ResultList>`;

describe("universal diplomas", () => {
  it("keeps shared third-place teams and excludes fourth-place teams in the final summary", () => {
    config({ summaryTeam: { tieBreak: "counted-places" } });
    const organisations = ["А", "Б", "В", "Г", "Д"];
    const html = buildSummaryTeamHtml([{
      type: "individual",
      groups: [{ results: organisations.map((organisation, index) => ({
        organisation, points: [400, 300, 200, 200, 100][index],
      })) }],
      members: organisations.map((organisation) => ({ organisation, name: `Учасник${organisation}` })),
    }], new Date(2026, 10, 21), { diplomas: true });
    expect(html.match(/class="diploma-page"/g)).toHaveLength(4);
    expect(html.match(/class="field place">3<\/div>/g)).toHaveLength(2);
    expect(html).not.toContain("УчасникД");
  });

  it("maps military rosters to configured groups and respects team and class filters", () => {
    const settings = config({ individual: {
      teamResults: "grouped", teamFilterRegex: "^А$", classFilterRegex: "^Ч",
      classOrderGroups: [{ name: "ВВНЗ", classRegex: "ВВНЗ" }],
    } });
    const roster = buildSummaryTeamMembers([
      { name: "Перший", organisation: "А", className: "Ч ВВНЗ" },
      { name: "Другий", organisation: "А", className: "Ч Інші" },
      { name: "ІншаКоманда", organisation: "Б", className: "Ч ВВНЗ" },
      { name: "ІншаГрупа", organisation: "А", className: "Ж ВВНЗ" },
    ], "individual", settings);
    expect(roster).toEqual([
      { name: "Перший", organisation: "А", groupName: "ВВНЗ" },
      { name: "Другий", organisation: "А", groupName: "Загальний залік" },
    ]);
  });

  it("awards the entire roster from all disciplines using the final team place", () => {
    config({
      individual: { scoring: "side-by-side", teamResults: "side-by-side" },
      relay: { scoring: "side-by-side", teamResults: "grouped" },
      summaryTeam: { layout: "grouped", tieBreak: "counted-places" },
      "side-by-side": { ageGroups: [{ name: "Молодші", classRegex: "^Ч5-6$", individualResultCount: 1, relayResultCount: 1 }] },
    });
    const schoolPerson = (name: string, school: string, place: number, time: number, status = "OK") =>
      person(name, place, time, status).replace("<Name>Школа</Name>", `<Name>${school}</Name>`);
    const long = xml(schoolPerson("ОсобистийЛідер", "А", 1, 300)
      + schoolPerson("КоманднийЛідер", "Б", 2, 320)
      + schoolPerson("ПозаЗаліковоюКвотою", "Б", 20, 900)
      + schoolPerson("БезБалів", "Б", 0, 1000, "Disqualified"));
    const choice = xml(schoolPerson("ЛишеВибір", "Б", 1, 250)
      + schoolPerson("КоманднийЛідер", "Б", 2, 320)
      + schoolPerson("ДругийВид", "А", 3, 400)
      + schoolPerson("Повільний", "А", 4, 450));
    const relay = `<ResultList><ClassResult><Class><Name>Ч5-6</Name></Class><TeamResult>
      <Name>Б-1</Name><Organisation><Name>Б</Name></Organisation>
      <TeamMemberResult><Person><Name><Given></Given><Family>ЛишеЕстафета</Family></Name></Person>
      <Result><Time>400</Time><Status>OK</Status></Result></TeamMemberResult>
      <TeamMemberResult><Person><Name><Given></Given><Family>КоманднийЛідер</Family></Name></Person>
      <Result><Time>400</Time><Status>OK</Status></Result></TeamMemberResult>
      </TeamResult></ClassResult></ResultList>`;
    const report = generateReportHtml("", "summary-team", { diplomas: true, summaryTeamSeriesXmls: [
      { type: "individual", xml: long },
      { type: "side-by-side-rogaining", xml: choice },
      { type: "relay", xml: relay },
    ] });
    const pages = report.pdfHtml.split('class="diploma-page"').slice(1);
    expect(pages).toHaveLength(8);
    for (const name of ["КоманднийЛідер", "ПозаЗаліковоюКвотою", "БезБалів", "ЛишеВибір", "ЛишеЕстафета"]) {
      const matches = pages.filter((page) => page.includes(name));
      expect(matches, name).toHaveLength(1);
      expect(matches[0]).toContain('class="field place">1</div>');
      expect(matches[0]).toContain('class="field className">Молодші</div>');
    }
    expect(pages.find((page) => page.includes("ОсобистийЛідер"))).toContain('class="field place">2</div>');
    expect(report.itemCount).toBe(8);
  });

  it("includes reserves, deduplicates across disciplines, and keeps age groups separate", () => {
    config({
      individual: { scoring: "side-by-side", teamResults: "side-by-side" },
      summaryTeam: { layout: "grouped" },
      "side-by-side": { ageGroups: [
        { name: "Молодші", classRegex: "^Ч5-6$", individualResultCount: 1, relayResultCount: 1 },
        { name: "Старші", classRegex: "^Ч9-10$", individualResultCount: 1, relayResultCount: 1 },
      ] },
    });
    const input = xml(person("СпільнийУчасник", 1, 300)).replace("</ResultList>", `
      <ClassResult><Class><Name>Ч5-6 (запасні)</Name></Class>${person("Запасний", 0, 0, "Inactive")}</ClassResult>
      <ClassResult><Class><Name>Ч9-10</Name></Class>${person("Старший", 1, 300)}${person("СпільнийУчасник", 2, 320)}</ClassResult>
      </ResultList>`);
    const options = { diplomas: true, summaryTeamSeriesXmls: [
      { type: "individual" as const, xml: input },
      { type: "individual" as const, xml: input },
    ] };
    const report = generateReportHtml("", "summary-team", options);
    expect(report.itemCount).toBe(4);
    const pages = report.pdfHtml.split('class="diploma-page"').slice(1);
    expect(pages.filter((page) => page.includes("СпільнийУчасник"))).toHaveLength(2);
    expect(pages.find((page) => page.includes("Запасний"))).toContain('class="field className">Молодші</div>');
    expect(pages.find((page) => page.includes("Старший"))).toContain('class="field className">Старші</div>');
  });

  it("can still create one diploma per organisation for the team summary", () => {
    config({ individual: { scoring: "side-by-side", teamResults: "side-by-side" },
      diplomas: { teamMode: "team", fields: { teamName: { enabled: true } } } });
    const report = generateReportHtml("", "summary-team", { diplomas: true, summaryTeamSeriesXmls: [
      { type: "individual", xml: xml(person("Перший", 1, 300) + person("Другий", 2, 310)) },
    ] });
    expect(report.itemCount).toBe(1);
    expect(report.pdfHtml).toContain('class="field teamName">Школа</div>');
    expect(report.pdfHtml).not.toContain("Перший");
    expect(report.pdfHtml).not.toContain("Другий");
  });

  it("defaults to the bundled Shantell Sans font and hides the team name", () => {
    config();
    const report = generateReportHtml(xml(person("Призер", 1, 300)), "individual", { diplomas: true });
    expect(report.pdfHtml).toContain("font-family: Shantell Sans, sans-serif");
    expect(report.pdfHtml).toContain("data:font/ttf;base64,");
    expect(report.pdfHtml).not.toContain('class="field teamName"');
    expect(report.pdfHtml).not.toContain("Школа");
    expect(report.pdfHtml).toMatch(/class="field participantName">\s*Призер\s*<\/div>/);
  });

  it("uses protocol places, includes shared third places, and skips live results", () => {
    config();
    const input = xml(person("Перший", 1, 300) + person("Другий", 2, 310)
      + person("ТретійА", 3, 320) + person("ТретійБ", 3, 320)
      + person("Четвертий", 4, 330) + person("НаДистанції", 1, 100, "Active")
      + person("Знятий", 2, 200, "Disqualified"));
    const report = generateReportHtml(input, "individual", { diplomas: true });
    expect(report.itemCount).toBe(4);
    expect(report.pdfHtml).toContain("ТретійБ");
    expect(report.pdfHtml).not.toContain("Четвертий");
    expect(report.pdfHtml).not.toContain("НаДистанції");
    expect(report.pdfHtml).not.toContain("Знятий");
    expect(report.pdfHtml).not.toContain("Diploma template");
    expect(report.viewHtml).toBe(report.pdfHtml);
    expect(generateReportsHtml(input, "all", { diplomas: true })[0].pdfHtml).toBe(report.pdfHtml);
  });

  it("uses the choice protocol ranking instead of XML positions", () => {
    config();
    const input = xml(person("Повільний", 1, 600) + person("Швидкий", 4, 300)
      + person("Середній", 2, 400) + person("Четвертий", 3, 700)
      + person("Знятий", 1, 100, "Disqualified"));
    const report = generateReportHtml(input, "side-by-side-rogaining", { diplomas: true });
    expect(report.itemCount).toBe(3);
    expect(report.pdfHtml).toContain("Швидкий");
    expect(report.pdfHtml).not.toContain("Четвертий");
    expect(report.pdfHtml).not.toContain("Знятий");
  });

  it("uses individual rogaining scores and carries the organisation", () => {
    config({ diplomas: { fields: { teamName: { enabled: true } } } });
    const input = xml(person("Найкращий", 4, 500, "OK", 100)
      + person("Другий", 3, 400, "OK", 90) + person("Третій", 2, 300, "OK", 80)
      + person("Четвертий", 1, 200, "OK", 70));
    const report = generateReportHtml(input, "individual-rogaining", { diplomas: true });
    expect(report.itemCount).toBe(3);
    expect(report.pdfHtml).toContain("Найкращий");
    expect(report.pdfHtml).toContain("Школа");
    expect(report.pdfHtml).not.toContain("Четвертий");
  });

  it("sets independent coordinates for every field and can enable the team name", () => {
    config({ diplomas: {
      page: { width: 297, height: 210 },
      fontFamily: "Arial",
      fields: {
        participantName: { x: 24, y: 70, fontSize: 24 },
        teamName: { enabled: true, x: 50, y: 90 },
        place: { x: 40, y: 110 },
        className: { x: 150, y: 120 },
      },
    } });
    const report = generateReportHtml(xml(person("Призер", 1, 300)), "individual", { diplomas: true });
    expect(report.pdfHtml).toContain("size: 297mm 210mm");
    expect(report.pdfHtml).toContain("left: 24mm; bottom: 140mm; width: 178mm;");
    expect(report.pdfHtml).toContain("font-size: 24pt");
    expect(report.pdfHtml).toContain("left: 50mm; bottom: 120mm; width: 144mm;");
    expect(report.pdfHtml).toContain("left: 40mm; bottom: 100mm; width: 25mm;");
    expect(report.pdfHtml).toContain("left: 150mm; bottom: 90mm; width: 48mm;");
    expect(report.pdfHtml).toContain('class="field teamName">Школа</div>');
    expect(report.pdfHtml).not.toContain("data:font/ttf;base64,");
    expect(report.pdfHtml).toContain('class="field place">1</div>');
  });

  it("creates one diploma per team or per member, preserving punctuation and escaping HTML", () => {
    const settings = config({ diplomas: { fields: { teamName: { enabled: true } } } });
    const classes = [{ name: "Ч", teams: [{ place: 1, teamName: "A & B", members: ["Іван, Петро", "<Марко>"] }] }];
    let entries = teamDiplomaEntries(classes, settings);
    expect(entries).toHaveLength(2);
    const html = buildDiplomasHtml(entries, settings);
    expect(html).toContain("Іван, Петро");
    expect(html).toContain("&lt;Марко&gt;");
    expect(html).toContain("A &amp; B");
    settings.diplomas.teamMode = "team";
    entries = teamDiplomaEntries(classes, settings);
    expect(entries).toEqual([{ participantName: "", teamName: "A & B", className: "Ч", place: 1 }]);
  });

  it.each([
    ["relay", "relay"], ["team", "sample"], ["rogaining", "rogaining-test"],
    ["rogaining-diplomas", "rogaining-test"], ["rogaining-score", "rogaining-test"],
    ["rogaining-results", "rogaining-test"], ["rogaining-results-score", "rogaining-test"],
    ["rogaining-splits", "rogaining-test"], ["summary", "sample"], ["summary-team", "sample"],
  ] as const)("supports %s with its normal companion inputs", (type, name) => {
    config({ individual: { scoring: "side-by-side", teamResults: "side-by-side" } });
    const input = fixture(name);
    const report = generateReportHtml(input, type, {
      diplomas: true,
      bazaXml: "<UOFData />",
      courseDataXml: fixture("courses"),
      summarySeriesXmls: [{ type: "individual", xml: input }],
      summaryTeamSeriesXmls: [{ type: "individual", xml: input }],
    });
    expect(report.itemCount).toBeGreaterThan(0);
    expect(report.pdfHtml).toContain('class="diploma-page"');
    expect(report.pdfHtml).not.toContain("<table");
    const places = [...report.pdfHtml.matchAll(/class="field place">(\d+)<\/div>/g)].map((match) => Number(match[1]));
    expect(places).toHaveLength(report.itemCount);
    expect(places.every((place) => place >= 1 && place <= 3)).toBe(true);
  });

  it("uses identical coordinates for the legacy rogaining command", () => {
    config({ diplomas: { fields: { participantName: { y: 60 } } } });
    expect(generateReportHtml(fixture("rogaining-test"), "rogaining-diplomas").pdfHtml).toContain("bottom: 237mm");
  });
});

describe("diploma config validation", () => {
  it("ignores legacy fixed heights and allows a bottom anchor at the page edge", () => {
    const settings = normalizeDiplomasConfig({ fields: { place: { y: 297, height: 300 } } });
    expect(settings).toEqual(normalizeDiplomasConfig({ fields: { place: { y: 297 } } }));
    expect(settings.fields.place.y).toBe(297);
  });

  it.each([
    { page: { width: -1 } },
    { fields: { place: { x: "20" } } },
    { fields: { place: { width: 0 } } },
    { fields: { place: { y: 298 } } },
    { fields: { typo: {} } },
    { fields: { place: { enabled: "false" } } },
    { teamMode: "unknown" },
  ])("rejects invalid coordinates or settings: %j", (input) => {
    expect(() => normalizeDiplomasConfig(input)).toThrow();
  });
});
