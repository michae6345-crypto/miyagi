// onboarding quiz (Dec 6): the first run's few quick questions, after consent and before permissions. Loaded last.
// It adds screens and changes none. The app is the source of truth: app/src/renderer/src/features/onboarding-quiz/
// (answers.ts has the questions, QUIZ_APPS and UPCOMING_APPS; keep this file in step when those change).
//   onboard-quiz-1 … -4    the four questions (what to learn, which apps, how new + what it's for, what to add next)
//   onboard-quiz-loading   "Setting up miyagi for you", what the answers did, about 1.6 s
//   onboard-quiz-blank     question 1 with nothing picked
// Tiles are options, so they are pastel (BRAND.md); a picked tile has an ink ring and an ink check, never green.
// Apps show their makers' real logos (assets/logos/<id>.svg; sources in app/…/onboarding-quiz/logos/SOURCES.md).
(() => {
  const ICON = {"code": "<path d=\"m18 16 4-4-4-4\"/><path d=\"m6 8-4 4 4 4\"/><path d=\"m14.5 4-5 16\"/>", "data": "<path d=\"M3 3v16a2 2 0 0 0 2 2h16\"/><path d=\"M18 17V9\"/><path d=\"M13 17V5\"/><path d=\"M8 17v-3\"/>", "ai": "<path d=\"M12 18V5\"/><path d=\"M15 13a4.17 4.17 0 01-3-4 4.17 4.17 0 01-3 4\"/><path d=\"M17.707 6.294A3 3 0 1012 5a3 3 0 10-5.707 1.294\"/><path d=\"M17.996 5.125a4 4 0 012.526 5.77\"/><path d=\"M18 18a4 4 0 002-7.465\"/><path d=\"M19.967 17.482a4 4 0 11-7.967.517 4 4 0 11-7.967-.517\"/><path d=\"M6 18a4 4 0 01-2-7.465\"/><path d=\"M6.004 5.125a4 4 0 00-2.526 5.77\"/>", "3d": "<path d=\"M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z\"/><path d=\"m3.3 7 8.7 5 8.7-5\"/><path d=\"M12 22V12\"/>", "cad": "<path d=\"m12.99 6.74 1.93 3.44\"/><path d=\"M19.136 12a10 10 0 0 1-14.271 0\"/><path d=\"m21 21-2.16-3.84\"/><path d=\"m3 21 8.02-14.26\"/><circle cx=\"12\" cy=\"5\" r=\"2\"/>", "sheets": "<path d=\"M3 9h18\"/><path d=\"M9 3v18\"/><rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"2\"/>", "design": "<path d=\"m18 13-.654-4.736a4 4 0 00-2.756-3.266l-9.163-2.9a2 2 0 00-2.017.493l-.82.819a2 2 0 00-.492 2.017l2.9 9.163a4 4 0 003.266 2.756L13 18\"/><path d=\"M18.648 12.352a1.205 1.205 0 011.704 0l1.296 1.296a1.205 1.205 0 010 1.704l-6.296 6.296a1.205 1.205 0 01-1.704 0l-1.296-1.296a1.205 1.205 0 010-1.704z\"/><path d=\"m3 3 6.586 6.586\"/><circle cx=\"11\" cy=\"11\" r=\"2\"/>", "games": "<line x1=\"6\" x2=\"10\" y1=\"11\" y2=\"11\"/><line x1=\"8\" x2=\"8\" y1=\"9\" y2=\"13\"/><line x1=\"15\" x2=\"15.01\" y1=\"12\" y2=\"12\"/><line x1=\"18\" x2=\"18.01\" y1=\"10\" y2=\"10\"/><path d=\"M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258-.007-.05-.011-.1-.017-.151A4 4 0 0 0 17.32 5z\"/>", "new": "<path d=\"M14 9.536V7a4 4 0 0 1 4-4h1.5a.5.5 0 0 1 .5.5V5a4 4 0 0 1-4 4 4 4 0 0 0-4 4c0 2 1 3 1 5a5 5 0 0 1-1 3\"/><path d=\"M4 9a5 5 0 0 1 8 4 5 5 0 0 1-8-4\"/><path d=\"M5 21h14\"/>", "dabbled": "<path d=\"M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z\"/><path d=\"M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z\"/><path d=\"M16 17h4\"/><path d=\"M4 13h4\"/>", "basics": "<path d=\"M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5\"/><path d=\"M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09\"/><path d=\"M9 12a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.4 22.4 0 0 1-4 2z\"/><path d=\"M9 12H4s.55-3.03 2-4c1.62-1.08 5 .05 5 .05\"/>", "school": "<path d=\"M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z\"/><path d=\"M22 10v6\"/><path d=\"M6 12.5V16a6 3 0 0 0 12 0v-3.5\"/>", "work": "<path d=\"M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16\"/><rect width=\"20\" height=\"14\" x=\"2\" y=\"6\" rx=\"2\"/>", "project": "<path d=\"m15 12-9.373 9.373a1 1 0 0 1-3.001-3L12 9\"/><path d=\"m18 15 4-4\"/><path d=\"m21.5 11.5-1.914-1.914A2 2 0 0 1 19 8.172v-.344a2 2 0 0 0-.586-1.414l-1.657-1.657A6 6 0 0 0 12.516 3H9l1.243 1.243A6 6 0 0 1 12 8.485V10l2 2h1.172a2 2 0 0 1 1.414.586L18.5 14.5\"/>", "fun": "<path d=\"M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5\"/>", "terminal": "<path d=\"m7 11 2-2-2-2\"/><path d=\"M11 13h4\"/><rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\" ry=\"2\"/>", "cube": "<path d=\"M10 22v-8\"/><path d=\"M2.336 8.89 10 14l11.715-7.029\"/><path d=\"M22 14a2 2 0 0 1-.971 1.715l-10 6a2 2 0 0 1-2.138-.05l-6-4A2 2 0 0 1 2 16v-6a2 2 0 0 1 .971-1.715l10-6a2 2 0 0 1 2.138.05l6 4A2 2 0 0 1 22 8z\"/>", "check": "<path d=\"M20 6 9 17l-5-5\"/>", "back": "<path d=\"m15 18-6-6 6-6\"/>"};
  const svg = (k, s = 18) => `<svg class="qic" viewBox="0 0 24 24" width="${s}" height="${s}">${ICON[k] || ICON.cube}</svg>`;
  const PNG = { onshape: 1 };
  const logo = id => `<img src="assets/logos/${id}.${PNG[id] ? 'png' : 'svg'}" alt="" width="17" height="17">`;
  const NOLOGO = { terminal: 'terminal' };

  const TOPICS = [['code', 'Coding', 'sky'], ['data', 'Data and charts', 'seafoam'], ['ai', 'AI', 'lilac'], ['3d', '3D', 'peach'], ['cad', 'CAD and 3D printing', 'sand'], ['sheets', 'Spreadsheets', 'seafoam'], ['design', 'Design', 'pink'], ['games', 'Games', 'sky']];
  const APPS = [['vscode', 'VS Code', 'sky'], ['jupyter', 'Jupyter', 'peach'], ['blender', 'Blender', 'peach'], ['freecad', 'FreeCAD', 'sand'], ['fusion', 'Fusion', 'pink'], ['excel', 'Excel', 'seafoam'], ['sheets', 'Sheets', 'seafoam'], ['figma', 'Figma', 'lilac'],
    ['unity', 'Unity', 'sky'], ['godot', 'Godot', 'sky'], ['xcode', 'Xcode', 'lilac'], ['arduino', 'Arduino', 'seafoam'], ['terminal', 'Terminal', 'sand'], ['docker', 'Docker', 'sky'], ['rstudio', 'RStudio', 'lilac'], ['onshape', 'Onshape', 'sand']];
  const LEVELS = [['new', 'Brand new', 'seafoam'], ['dabbled', 'I’ve dabbled', 'sky'], ['basics', 'I know the basics', 'lilac']];
  const WHYS = [['school', 'School', 'sky'], ['work', 'Work', 'sand'], ['project', 'A project', 'peach'], ['fun', 'For fun', 'pink']];
  const NEXT = [['photoshop', 'Photoshop', 'sky'], ['illustrator', 'Illustrator', 'peach'], ['premiere', 'Premiere Pro', 'lilac'], ['davinci', 'DaVinci', 'sand'], ['canva', 'Canva', 'seafoam'], ['powerpoint', 'PowerPoint', 'peach'],
    ['word', 'Word', 'sky'], ['notion', 'Notion', 'sand'], ['chrome', 'Chrome', 'sky'], ['unreal', 'Unreal Engine', 'lilac'], ['autocad', 'AutoCAD', 'pink'], ['solidworks', 'SolidWorks', 'sand']];
  const Q = [
    { t: 'What do you want to learn?', l: 'Pick as many as you like.', o: TOPICS, cols: 2, kind: 'tile', on: ['3d', 'cad'] },
    { t: 'Which apps do you use?', l: 'Or want to. Pick any.', o: APPS, cols: 4, kind: 'app', on: ['vscode', 'blender', 'freecad'] },
    { t: 'How new are you to this?', l: 'There’s no wrong answer.', o: LEVELS, cols: 1, kind: 'row', on: ['new'], also: { label: 'It’s for', o: WHYS, on: 'project' } },
    { t: 'What should we add next?', l: 'We’re adding apps. Vote for any.', o: NEXT, cols: 4, kind: 'app', on: ['photoshop', 'canva'] }
  ];
  const STRIP = ['Sign in', 'About you', 'Permissions', 'First lesson'];
  const frame = body => `<div class="flow qflow"><div class="lights"><i></i><i></i><i></i></div><div class="qbox">${body}</div>
    <div class="steps">${STRIP.map((t, i) => `<b class="${i === 1 ? 'on' : i < 1 ? 'done' : ''}">${i < 1 ? gk : ''}${t}</b>`).join('<i></i>')}</div></div>`;
  const check = on => `<span class="qck${on ? ' on' : ''}">${on ? svg('check', 11) : ''}</span>`;
  const tile = (q, [id, label, tone], on) => q.kind === 'app'
    ? `<div class="qt app ${tone}${on ? ' on' : ''}"><span class="qchip w">${NOLOGO[id] ? svg(NOLOGO[id], 15) : logo(id)}</span><b>${label}</b>${check(on)}</div>`
    : `<div class="qt ${q.kind} ${tone}${on ? ' on' : ''}"><span class="qchip">${svg(id)}</span><b>${label}</b>${check(on)}</div>`;
  const question = (n, blank) => {
    const q = Q[n - 1], on = blank ? [] : q.on;
    return frame(`<div class="qbar"><i style="width:${n / Q.length * 100}%"></i></div><h1>${q.t}</h1><p>${q.l}</p>
      <div class="qgrid" style="grid-template-columns:repeat(${q.cols},minmax(0,1fr))">${q.o.map(o => tile(q, o, on.includes(o[0]))).join('')}</div>
      ${q.also ? `<div class="qalso"><span>${q.also.label}</span><div>${q.also.o.map(([id, label, tone]) => `<b class="qchipr ${tone}${!blank && q.also.on === id ? ' on' : ''}">${svg(!blank && q.also.on === id ? 'check' : id, 14)}${label}</b>`).join('')}</div></div>` : ''}
      <button class="btn primary lg qgo">Continue</button>
      <div class="qquiet">${n > 1 ? `<span>${svg('back', 15)}Back</span>` : ''}<span>Skip</span></div>`);
  };
  const loading = () => frame(`<img src="${asset('tree-small')}" style="width:48px;height:48px"><h1>Setting up miyagi for you</h1>
    <div class="qbar" style="margin-top:20px"><i style="width:72%"></i></div>
    <ul class="qlines">${['Starting you on Intro to Blender', 'Pinning Blender and FreeCAD', 'Skipping VS Code setup'].map(t => `<li><span>${svg('check', 12)}</span>${t}</li>`).join('')}</ul>`);
  Object.assign(SCREENS, {
    'onboard-quiz': () => question(1), 'onboard-quiz-1': () => question(1), 'onboard-quiz-2': () => question(2), 'onboard-quiz-3': () => question(3),
    'onboard-quiz-4': () => question(4), 'onboard-quiz-blank': () => question(1, true), 'onboard-quiz-loading': loading
  });
  RENDER();
})();
