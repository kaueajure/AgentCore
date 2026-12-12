export const stylesheet = `
:root {
  color-scheme: light;
  --background: #f5f7fa;
  --surface: #fff;
  --ink: #17263a;
  --muted: #526378;
  --line: #dbe3ed;
  --accent: #2859d8;
  --accent-dark: #2348ae;
  --green: #126b4b;
  --rail: #101d33;
  font-family: "Segoe UI", system-ui, sans-serif;
  line-height: 1.5;
  color: var(--ink);
  background: var(--background);
}
* { box-sizing: border-box; }
body { margin: 0; display: grid; grid-template-columns: 220px minmax(0, 1fr); min-height: 100vh; }
body, h1, h2, p, dl, dd { margin: 0; }
a { color: var(--accent-dark); text-decoration: none; }
a:hover { text-decoration: underline; }
:focus-visible { outline: 3px solid #628afb; outline-offset: 3px; }
.skip { position: fixed; z-index: 2; top: 10px; left: 10px; padding: 9px 14px; background: var(--surface); transform: translateY(-200%); }
.skip:focus { transform: none; }
.rail { background: var(--rail); color: #f2f6fc; padding: 26px 18px 20px; position: sticky; top: 0; min-height: 100vh; height: fit-content; }
.brand { display: flex; align-items: center; gap: 11px; margin: 0 10px 39px; font-size: 19px; font-weight: 750; color: inherit; }
.brand:hover { text-decoration: none; }
.logo { width: 30px; height: 30px; background: #3d68ef; border-radius: 8px; display: flex; gap: 3px; justify-content: center; align-items: center; }
.logo i { width: 3px; background: white; border-radius: 2px; height: 9px; }
.logo i:nth-child(2) { height: 15px; }
.logo i:nth-child(3) { height: 12px; }
.rail nav { display: grid; gap: 6px; }
.rail nav a { display: flex; align-items: center; gap: 12px; border-radius: 8px; padding: 10px 12px; color: #c5d1e2; font-weight: 620; font-size: 14px; }
.rail nav a span { font-size: 20px; line-height: 1; width: 18px; text-align: center; }
.rail nav a:hover { background: #1b2c48; text-decoration: none; }
.rail nav a[aria-current] { color: #fff; background: #253a60; box-shadow: inset 3px 0 #7b9bfd; }
.rail-foot { position: absolute; bottom: 23px; left: 26px; color: #bacbe3; font-size: 12px; display: flex; gap: 8px; align-items: center; }
.rail-foot span { width: 8px; height: 8px; border-radius: 50%; background: #71d7aa; }
.shell { min-width: 0; }
.top { min-height: 62px; border-bottom: 1px solid var(--line); background: var(--surface); padding: 10px clamp(16px, 4vw, 48px); display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 13px; }
.project { min-width: 0; display: flex; gap: 10px; color: var(--muted); align-items: center; }
.project > span { flex: none; }
.project strong { color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.read-only { font-size: 12px; font-weight: 650; color: var(--muted); border: 1px solid var(--line); padding: 4px 9px; border-radius: 6px; white-space: nowrap; }
main { max-width: 1340px; margin: 0 auto; padding: 31px clamp(16px, 4vw, 48px) 45px; }
.page-head { display: flex; align-items: end; justify-content: space-between; gap: 16px; margin-bottom: 25px; }
h1 { color: #12223a; font-size: clamp(29px, 3vw, 40px); line-height: 1.13; font-weight: 760; letter-spacing: -.045em; }
.page-head p { color: var(--muted); font-size: 14px; margin-top: 7px; }
.button { border: 1px solid #ccd8e7; background: var(--surface); color: var(--ink); border-radius: 7px; padding: 9px 13px; font-size: 13px; font-weight: 650; white-space: nowrap; }
.button:hover { background: #edf3ff; text-decoration: none; }
.run-context { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; font-size: 14px; margin-bottom: 12px; }
time { color: var(--muted); font-size: 12px; }
.run-context time { margin-left: auto; }
.tag { font-size: 11px; font-weight: 700; display: inline-block; letter-spacing: .01em; padding: 3px 7px; border-radius: 5px; background: #eef2f8; color: #3d526c; }
.good { background: #e5f6ed; color: #155c45; }
.choices { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 12px; }
.choices a { padding: 6px 10px; border-radius: 6px; background: white; border: 1px solid var(--line); font-size: 13px; }
.choices a[aria-current] { background: #eaf0ff; border-color: #adc2fd; font-weight: 700; }
.metrics { display: grid; grid-template-columns: 1.15fr 1fr 1fr; gap: 12px; margin-bottom: 18px; }
.metric, .panel { background: var(--surface); border: 1px solid var(--line); border-radius: 10px; min-width: 0; }
.metric { padding: 15px 16px; display: flex; flex-direction: column; min-height: 126px; }
.metric.primary { border-color: #b5c6fb; background: #edf2ff; }
.metric.primary:hover { border-color: #628afb; background: #e6eeff; text-decoration: none; }
.metric.primary:hover h2 { text-decoration: underline; }
.metric h2 { font-size: 13px; color: #435673; font-weight: 660; margin-bottom: 8px; }
.metric strong { font-size: clamp(20px, 2.4vw, 27px); line-height: 1.1; letter-spacing: -.035em; font-weight: 750; margin-bottom: 8px; overflow-wrap: anywhere; }
.metric.primary strong { font-size: clamp(29px, 3vw, 38px); color: #2244ad; }
.metric strong small { font-size: .57em; letter-spacing: 0; }
.metric p { font-size: 12px; line-height: 1.4; color: var(--muted); margin-top: auto; }
.comparison { display: grid; grid-template-columns: 1.7fr 1fr; gap: 12px; margin-bottom: 18px; }
.chart, .verification, .empty { padding: 15px 16px; }
.panel-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 3px 12px; margin-bottom: 12px; }
.panel h2 { font-size: 15px; font-weight: 730; }
.panel-head span, .muted, .verification p, .empty p { color: var(--muted); font-size: 12px; }
.bar { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 4px 12px; margin: 7px 0; font-size: 12px; }
.bar strong { font-variant-numeric: tabular-nums; }
meter { grid-column: 1 / -1; width: 100%; height: 13px; appearance: none; background: #e9eef7; border-radius: 4px; overflow: hidden; }
meter::-webkit-meter-bar { background: #e9eef7; border: 0; border-radius: 4px; }
meter::-webkit-meter-optimum-value { background: #8a9bb3; }
.filtered meter::-webkit-meter-optimum-value { background: var(--accent); }
meter::-moz-meter-bar { background: #8a9bb3; }
.filtered meter::-moz-meter-bar { background: var(--accent); }
.verification dl { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 10px; }
dt { color: var(--muted); font-size: 12px; } dd { font-weight: 700; font-size: 19px; font-variant-numeric: tabular-nums; }
.tools, .history { margin-bottom: 18px; }
.tools .panel-head, .history .panel-head { padding: 14px 16px 0; }
.scroll { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; min-width: 480px; text-align: left; font-size: 13px; }
thead { background: #f5f8fc; color: #435773; font-size: 11px; }
td, th { padding: 8px 14px; border-top: 1px solid #e5ebf3; vertical-align: top; }
th:first-child { padding-left: 16px; }
.numeric { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.sub { display: block; color: var(--muted); font-weight: 400; font-size: 11px; line-height: 1.35; margin-top: 2px; overflow-wrap: anywhere; }
.history ul { list-style: none; margin: 0; padding: 0; }
.history li a { border-top: 1px solid #e5ebf3; display: grid; grid-template-columns: minmax(0, 1fr) auto 18px; gap: 10px; align-items: center; color: var(--ink); padding: 9px 16px; font-size: 13px; }
.history li a[aria-current] { background: #f0f4ff; box-shadow: inset 3px 0 #628afb; }
.history li a:hover { background: #eaf0ff; text-decoration: none; }
.history small, .session-label span { display: block; font-size: 11px; font-family: Consolas, monospace; color: var(--muted); overflow-wrap: anywhere; }
.pager { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 10px 16px; font-size: 12px; color: var(--muted); }
.empty { padding: 22px; }
.empty p { margin: 5px 0 10px; font-size: 13px; }
code { display: inline-block; background: #edf2fa; padding: 4px 7px; color: #2348ae; overflow-wrap: anywhere; font-size: 12px; }
.session-list { display: grid; gap: 9px; }
.session summary { list-style: none; display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, .65fr) minmax(0, .65fr) auto 15px; gap: 12px; align-items: center; padding: 13px 16px; cursor: pointer; font-size: 14px; }
.session summary::-webkit-details-marker { display: none; }
.session summary::after { content: '+'; justify-self: end; color: var(--accent-dark); font-size: 18px; }
.session[open] summary::after { content: '−'; }
.session summary:hover, .session[open] summary { background: #f0f4ff; border-radius: 9px; }
.session summary small { display: block; font-size: 11px; color: var(--muted); }
.session dl { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; border-top: 1px solid var(--line); padding: 12px 16px 4px; }
.session dd { font-size: 14px; }
.session p { padding: 5px 16px 12px; overflow-wrap: anywhere; }
@media (max-width: 950px) { body { grid-template-columns: 164px minmax(0, 1fr); } .rail { padding-inline: 11px; } }
@media (max-width: 720px) {
  body { display: block; }
  .rail { position: static; min-height: auto; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 12px 16px; }
  .brand { margin: 0; font-size: 16px; gap: 7px; }
  .logo { width: 24px; height: 24px; }
  .rail nav { display: flex; gap: 3px; }
  .rail nav a { font-size: 12px; min-height: 42px; padding: 8px 9px; gap: 4px; }
  .rail nav a span { display: none; }
  .rail-foot { display: none; }
  .top { min-height: 44px; }
  main { padding-top: 23px; }
  .metrics { grid-template-columns: 1fr 1fr; }
  .metric.primary { grid-column: 1 / -1; }
  .comparison { grid-template-columns: 1fr; }
  .page-head { align-items: start; }
}
@media (max-width: 460px) {
  .run-context time { margin-left: 0; }
  .history li a { grid-template-columns: minmax(0, 1fr) auto; }
  .history li a time { grid-row: 2; }
  .history li a span[aria-hidden] { grid-row: 1 / 3; grid-column: 2; }
  .session summary { grid-template-columns: 1fr 1fr 15px; gap: 7px; }
  .session-label { grid-column: 1 / -1; }
  .session summary time { grid-column: 1 / 3; }
  .session dl { grid-template-columns: 1fr 1fr; }
}
`;
