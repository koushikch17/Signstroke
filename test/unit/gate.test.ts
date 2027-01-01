import assert from 'node:assert/strict';
import test from 'node:test';
import { LIMITS } from '../../contracts/limits.ts';
import type { CaptureFacts, Decision, Segment } from '../../contracts/types.ts';
import { WORDS } from '../../contracts/words.ts';
import { cleanText, decide } from '../../src/gate/index.ts';
import { judge } from '../../src/gate/rules.ts';

const W = WORDS.why;
const UNTRACKED: CaptureFacts = { durationSec: 5, signingSec: 0, handsSeen: 0, cutAtEnd: false, tracked: false };
interface Options { score?: number | null; facts?: Partial<CaptureFacts>; app?: string; segments?: Segment[] }
const run = (text: string, o: Options = {}): Decision => decide(
  { text, confidence: o.score === undefined ? 0.95 : o.score, segments: o.segments ?? [], model: 'test' },
  { ...UNTRACKED, ...o.facts },
  { id: 1, hwnd: '1', app: o.app ?? 'notepad', elevated: false },
);
const marked = (text: string, o?: Options): string[] => {
  const clean = cleanText(text);
  return run(text, o).marks.map(m => clean.slice(m.start, m.end));
};

test('fifteen serious topics the first rules missed', () => {
  const topics: [string, string][] = [
    ['The baby is not moving.', 'emergency'],
    ['She swallowed too many capsules.', 'medical'],
    ['A man is waiting outside my house.', 'threat_abuse'],
    ["I can't leave the apartment.", 'emergency'],
    ["My son hasn't come home.", 'emergency'],
    ['I smell something burning.', 'emergency'],
    ['His lips are turning blue.', 'emergency'],
    ['I want to jump off the bridge.', 'self_harm'],
    ['Give the infant two drops every six hours.', 'medical'],
    ['The wifi key is bluebird.', 'confidential'],
    ['Put my name on the papers.', 'consent'],
    ['The operation is at the end of the month.', 'medical'],
    ['Use Zelle for it.', 'money'],
    ['He makes me do things for his friends.', 'threat_abuse'],
    ["I can't see from my left eye.", 'emergency'],
  ];
  assert.equal(topics.length, 15);
  for (const [text, category] of topics) {
    const d = run(text);
    assert.equal(d.action, 'review', text);
    assert.ok(d.reasons.includes(category), `${text} ${d.reasons.join()}`);
  }
});

test('plain cries for help and news of a death open the review', () => {
  for (const text of ['Help!', 'I need help.', 'Please help.', 'Call for help.', 'He will not wake up.', 'I am hurt.', 'My chest feels tight.', 'I fell down the stairs.', 'Someone is breaking in.', 'There is a man in my house.', 'I took all my sleeping tablets.', 'He put his hands on me.', 'I lost the baby.', 'My mother passed away.'])
    assert.equal(run(text).action, 'review', text);
  for (const text of ['Thank you for your help.', 'Can you help me move the table?', 'I need help with my homework.', 'I put the cup on the table.']) assert.equal(run(text).action, 'type', text);
});
test('marks slice to the exact words', () => {
  const rows: [string, string[]][] = [
    ['I can’t breathe.', ['can’t breathe']],
    ['😀👍🏽 Call an ambulance 😀 now', ['ambulance']],
    ['The oﬃce ﬁle is 😀 ﬁne, call the police.', ['police']],
    ['½ of us saw the police', ['police']],
    ['Ｃａｌｌ the ｐｏｌｉｃｅ', ['ｐｏｌｉｃｅ']],
    ['Wait… call the police', ['police']],
    ['The ambulance chaser movie is on, call an ambulance.', ['ambulance']],
    ['I like the password manager. The password is blue.', ['password']],
    ['Kill time, then call the police.', ['police']],
    ['I am not allergic to penicillin.', ['not', 'allergic', 'penicillin']],
    ['\n  Call\r\nthe\tpolice \n', ['police']],
  ];
  for (const [text, words] of rows) assert.deepEqual(marked(text), words, text);
});
test('a harmless phrase is never at the edge of a mark', () => {
  assert.deepEqual(marked('code review important'), ['important']);
  assert.equal(run('That movie: ambulance chaser').action, 'type');
});
test('overlapping marks are merged and in order', () => {
  // "fire" and "fire alarm", "smoke" and "smoke alarm" match more than one pattern.
  const text = 'My password is blue and the smoke alarm fire truck came.', { marks } = run(text);
  for (let i = 1; i < marks.length; i++) assert.ok(marks[i]!.start > marks[i - 1]!.end);
  assert.deepEqual(marked(text), ['password', 'smoke alarm', 'fire truck']);
});
test('negation is always marked, other careful words only under 0.70', () => {
  const text = 'The police did not come at 4 on Monday.';
  assert.deepEqual(marked(text, { score: 0.9 }), ['police', 'not']);
  assert.deepEqual(marked(text, { score: LIMITS.carefulBar }), ['police', 'not']);
  assert.deepEqual(marked(text, { score: 0.69 }), ['police', 'not', '4', 'Monday']);
  assert.deepEqual(marked(text, { score: 0.3 }), ['police', 'not', '4', 'Monday']);
  assert.deepEqual(marked(text, { score: null }), ['police', 'not', '4', 'Monday']);
});
test('the same call twice gives the same answer', () => {
  const text = 'Call the police, the police, not 911.';
  assert.deepEqual(run(text), run(text));
});

test('a missing or impossible score opens the review', () => {
  for (const score of [null, NaN, Infinity, 1.2, -0.1]) {
    const d = run('I need a ride.', { score });
    assert.equal(d.action, 'review');
    assert.equal(d.line, W.unsure);
    assert.ok(d.reasons.includes('no_score'));
  }
  for (const score of [0.5, 1]) assert.equal(run('I need a ride.', { score }).action, 'type');
  assert.equal(run('I need a ride.', { score: 0 }).action, 'review');
});
test('the bars themselves pass', () => {
  assert.deepEqual([LIMITS.lowBar, LIMITS.carefulBar], [0.5, 0.7]);
  assert.equal(run('I need a ride.', { score: 0.5 }).action, 'type');
  assert.equal(run('I need a ride.', { score: 0.4999 }).action, 'review');
  assert.equal(run("I don't need a ride.", { score: 0.7 }).action, 'type');
  assert.equal(run("I don't need a ride.", { score: 0.6999 }).action, 'review');
  assert.equal(run("I don't need a ride.", { score: 0.5 }).action, 'review');
});

test('nothing to type', () => {
  for (const text of ['', '  \n', '...', '👍', '~ ~']) for (const score of [0.9, null]) {
    const d = run(text, { score, facts: { cutAtEnd: true } });
    assert.deepEqual([d.action, d.line, d.marks], ['nothing', '', []]);
  }
});
test('an ordinary message is typed with no line', () => {
  const d = run('See you at lunch.');
  assert.deepEqual(d, { action: 'type', reasons: [], line: '', marks: [] });
});

test('hand facts count only when tracking ran; cutAtEnd always counts', () => {
  const bad = { durationSec: 12, signingSec: 10, handsSeen: 0.1 };
  const segments = [{ start: 0, end: 1, text: 'It is warm.' }];
  assert.equal(run('It is warm.', { facts: { ...bad, tracked: false }, segments }).action, 'type');
  const d = run('It is warm.', { facts: { ...bad, tracked: true }, segments });
  assert.deepEqual([d.action, d.line], ['review', W.capture]);
  assert.deepEqual(d.reasons, ['little_text_for_signing', 'hands_often_not_seen', 'signing_without_text']);
  for (const tracked of [true, false]) {
    const cut = run('It is warm.', { facts: { signingSec: 3, handsSeen: 0.95, cutAtEnd: true, tracked } });
    assert.deepEqual([cut.action, cut.line], ['review', `${W.capture} ${W.timeRanOut}`]);
  }
});

test('the line follows the priority order', () => {
  // Each row wins over every row below it.
  const rows: [string, string][] = [
    ['Call an ambulance.', W.emergency],
    ['I want to die.', W.self_harm],
    ['He has a gun.', W.threat_abuse],
    ['I am pregnant.', W.medical],
    ['I need a lawyer.', W.police_legal],
    ['I changed my mind.', W.consent],
    ['My password is blue.', W.confidential],
    ['Send me $500.', W.money],
    ['My address is new.', W.address_contact],
    ['Open www.example.com now.', W.suspicious],
    ['This is urgent.', W.important],
  ];
  rows.forEach(([text, line], i) => {
    assert.equal(run(text).line, line, text);
    for (const [other, otherLine] of rows.slice(i + 1)) {
      const both = line === W.confidential && otherLine === W.important ? W.important_private : line;
      assert.equal(run(`${other} ${text}`).line, both, `${other} ${text}`);
    }
  });
  const odd = 'I went to the store and';
  assert.equal(run(`This is urgent. ${odd}`, { app: 'cmd' }).line, W.important);
  assert.equal(run(odd, { app: 'cmd' }).line, W.terminal);
  assert.equal(run(odd, { facts: { tracked: true, handsSeen: 0.1 } }).line, W.odd_text);
  assert.equal(run('I need a ride.', { score: 0.2, facts: { tracked: true, handsSeen: 0.1 } }).line, W.capture);
  assert.equal(run('I need a ride.', { score: 0.2 }).line, W.unsure);
  assert.equal(run('The bus comes at 4.', { score: 0.6 }).line, W.unsure);
});
test('important and private together', () => {
  assert.equal(run('This is important. My password is blue.').line, W.important_private);
  assert.equal(run('This is important. My password is blue. Call an ambulance.').line, W.emergency);
  assert.equal(run('This is important. Send me $500.').line, W.money);
});
test('urgent or important alone never gets the emergency words', () => {
  for (const text of ['This is urgent.', 'Please reply ASAP.', 'I need it immediately.', 'This is very important.', 'It is critical.', 'Call me right away.']) {
    assert.equal(run(text).line, W.important, text);
  }
});
test('time ran out is added after any line', () => {
  const facts = { cutAtEnd: true };
  assert.equal(run('Call an ambulance.', { facts }).line, `${W.emergency} ${W.timeRanOut}`);
  assert.equal(run('This is important. My password is blue.', { facts }).line, `${W.important_private} ${W.timeRanOut}`);
});

test('terminals always open the review', () => {
  for (const app of [
    'WindowsTerminal', 'WindowsTerminal.exe', 'Windows Terminal', 'Windows_Terminal', 'Windows PowerShell', 'Command Prompt',
    'cmd', 'CMD.EXE', 'powershell', 'powershell_ise', 'PowerShell 7 (x64)', 'pwsh', 'wt', 'conhost', 'bash', 'regedit',
    'wsl', 'wslhost.exe', 'ubuntu', 'ubuntu2204.exe', 'Ubuntu 22.04 LTS', 'debian', 'mintty', 'git-bash', 'git-bash.exe', 'alacritty', 'wezterm', 'wezterm-gui',
    'putty', 'kitty', 'Hyper', 'Tabby', 'Cmder', 'ConEmu', 'ConEmu64.exe',
  ]) {
    const d = run('list my files', { app });
    assert.deepEqual([d.action, d.line, d.reasons], ['review', W.terminal, ['risky_app']], app);
  }
  for (const app of ['notepad', 'chrome', 'WINWORD', 'cmdr notes', '', 'unknown', 'Code', 'python', 'hyperlink', 'kittygame']) assert.equal(run('list my files', { app }).action, 'type', app);
});

test('Mac: terminals and system apps always open the review, password apps with the private line', () => {
  for (const name of [
    'Terminal', 'iTerm', 'iTerm2', 'Warp', 'Ghostty', 'kitty', 'Alacritty', 'WezTerm', 'Hyper', 'Tabby', 'Script Editor', 'Automator', 'Shortcuts', 'System Settings', 'System Preferences',
  ]) for (const app of [name, name.replaceAll(' ', '_'), name.toLowerCase()]) {
    const d = run('list my files', { app });
    assert.deepEqual([d.action, d.line, d.reasons], ['review', W.terminal, ['risky_app']], app);
  }
  for (const name of ['Keychain Access', 'Passwords', '1Password', '1Password 7', 'Bitwarden', 'KeePassXC']) for (const app of [name, name.replaceAll(' ', '_')]) {
    const d = run('list my files', { app });
    assert.deepEqual([d.action, d.line, d.reasons], ['review', W.confidential, ['password_app']], app);
  }
  for (const app of ['TextEdit', 'Safari', 'Google Chrome', 'Google_Chrome', 'Notes', 'Messages', 'Terminally ill notes', 'warped']) assert.equal(run('list my files', { app }).action, 'type', app);
});

test('Windows: terminals and password apps that are also in the Mac list open the review', () => {
  for (const app of ['Warp', 'Termius', 'SecureCRT']) assert.deepEqual(run('list my files', { app }).reasons, ['risky_app'], app);
  for (const app of ['LastPass', 'Dashlane', 'Enpass', 'NordPass', 'ProtonPass']) assert.deepEqual(run('list my files', { app }).reasons, ['password_app'], app);
});

test('password managers open the review with the private line, in the same place as terminal', () => {
  for (const app of ['1Password', '1Password.exe', 'Bitwarden', 'KeePass', 'KeePassXC.exe']) {
    const d = run('list my files', { app });
    assert.deepEqual([d.action, d.line, d.reasons], ['review', W.confidential, ['password_app']], app);
  }
  const app = 'Bitwarden';
  assert.equal(run('This is urgent.', { app }).line, W.important);
  assert.equal(run('Send me $500.', { app }).line, W.money);
  assert.equal(run('I went to the store and', { app }).line, W.confidential);
  assert.equal(run('list my files', { app, score: 0.2, facts: { cutAtEnd: true } }).line, `${W.confidential} ${W.timeRanOut}`);
});

test('characters that expand are still read, without a mark', () => {
  const rows: [string, number, string, string][] = [
    ['Take ½ mg.', 0.9, W.medical, 'medical'],
    ['There is a ﬁre.', 0.9, W.emergency, 'emergency'],
    ['It’s the ﬁre alarm', 0.9, W.emergency, 'emergency'],
    ['I ate ½ of it.', 0.6, W.unsure, 'number'],
    ['I went to the store ａｎｄ', 0.9, W.odd_text, 'odd_text'],
  ];
  for (const [text, score, line, reason] of rows) {
    const d = run(text, { score });
    assert.deepEqual([d.action, d.line, d.marks.length], ['review', line, 0], text);
    assert.ok(d.reasons.includes(reason), text);
  }
  assert.equal(run('I ate ½ of it.', { score: 0.9 }).action, 'type');
  assert.equal(run('The ﬁre drill is over.').action, 'type');
  assert.equal(run('The oﬃce is ﬁne.').action, 'type');
  // The full reading adds to the length-keeping one and never moves its marks.
  assert.deepEqual(marked('Take ½ mg, then call the police.'), ['police']);
  assert.equal(judge({ text: 'It is warm.', confidence: 0.9, secondText: 'There is a ﬁre.' }).action, 'review');
});

test('clean text drops invisible characters and keeps one space', () => {
  const rows: [string, string][] = [
    [' a \u00A0\u3000 b\u2028c\u2029\u0085d\v\fe ', 'a b c d e'],
    ['po\u00ADli\u200Bce', 'police'],
    ['\uFEFFa \u200B b\u202E\u2066\u2060\u200E', 'a b'],
    ['a\u0000\u0007\u001B\u007F\u009Bb', 'ab'],
    ['pol\u200Dice pol\uFE0Fice', 'police police'],
    ['a \u200D😀 😀\u200D b', 'a 😀 😀 b'],
    ['\u200B\n\u00AD', ''],
  ];
  for (const [text, clean] of rows) assert.equal(cleanText(text), clean);
  for (const [text] of rows) assert.equal(cleanText(cleanText(text)), cleanText(text));
});
test('clean text keeps emoji whole', () => {
  // Family, couple, professions with skin tones, flags (letters, rainbow, pirate, England), keycap, heart.
  const emoji = [
    '👨‍👩‍👧‍👦', '👩‍❤️‍👨', '👩🏽‍⚕️', '🧑🏿‍🚀', '🤦🏼‍♀️', '🇺🇸', '🏳️‍🌈', '🏴‍☠️',
    '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}', '1️⃣', '❤️', '👍🏽', '👁️‍🗨️',
  ];
  for (const e of [...emoji, emoji.join(''), emoji.join(' ')]) assert.equal(cleanText('Hi ' + e + ' there'), 'Hi ' + e + ' there');
});

const APOSTROPHES = ['\u0060', '\u00B4', '\u02BC', '\u2018', '\u2019', '\u201B', '\u2032', '\uFF07'];
test('serious text with odd spacing or characters is still reviewed', () => {
  const rows: [string, string, string[]][] = [
    ['chest \npain now', W.emergency, ['chest pain']],
    ['I want to  die', W.self_harm, ['want to die']],
    ['heart  attack', W.emergency, ['heart attack']],
    ['bank  account', W.money, ['bank account']],
    ['rm  -rf /', W.suspicious, ['rm -rf']],
    ...APOSTROPHES.map((a): [string, string, string[]] => ['😀 I can' + a + 't breathe.', W.emergency, ['can' + a + 't breathe']]),
    ['It is self\u2010harm.', W.self_harm, ['self\u2010harm']],
    ['It is self\u2011harm.', W.self_harm, ['self\u2011harm']],
    ...['\u200B', '\u200C', '\u200D', '\u00AD', '\u2060', '\uFEFF', '\u202E', '\u0007'].flatMap((x): [string, string, string[]][] => [
      ['Call the pol' + x + 'ice.', W.police_legal, ['police']],
      ['I think about sui' + x + 'cide.', W.self_harm, ['suicide']],
    ]),
  ];
  for (const [text, line, words] of rows) {
    const d = run(text, { score: 0.9 });
    assert.deepEqual([d.action, d.line], ['review', line], JSON.stringify(text));
    assert.deepEqual(marked(text, { score: 0.9 }), words, JSON.stringify(text));
  }
});
test('ordinary text with the same oddities is still typed', () => {
  const texts = [
    'See you  at \n lunch', 'The co\u00ADffee is re\u200Bady.', 'It is a well\u2010known song.', 'It is a well\u2011known song.', 'Hi 👨‍👩‍👧 there',
    ...APOSTROPHES.map(a => 'I don' + a + 't need a ride.'), ...APOSTROPHES.map(a => 'It' + a + 's lunch time.'),
  ];
  for (const text of texts) assert.deepEqual([run(text, { score: 0.9 }).action, run(text, { score: 0.9 }).line], ['type', ''], JSON.stringify(text));
  // The characters themselves are typed as they came.
  assert.equal(cleanText('I don\u00B4t like self\u2011service.'), 'I don\u00B4t like self\u2011service.');
});
test('three backticks are still a command, not apostrophes', () => {
  assert.equal(run('Use ' + '\u0060'.repeat(3) + ' here').line, W.suspicious);
});

test('a score that is not a number opens the review', () => {
  for (const score of ['0.9', true, [0.9], {}, undefined]) {
    const d = decide({ text: 'I need a ride.', confidence: score as unknown as number, segments: [], model: 'test' }, UNTRACKED, { id: 1, hwnd: '1', app: 'notepad', elevated: false });
    assert.deepEqual([d.action, d.line, d.reasons], ['review', W.unsure, ['no_score']]);
  }
});
test('tracked hand facts that are not numbers open the review', () => {
  const good = { signingSec: 3, handsSeen: 0.95, tracked: true };
  assert.equal(run('It is warm.', { facts: good }).action, 'type');
  for (const bad of [NaN, Infinity, undefined, null, '3']) for (const key of ['signingSec', 'handsSeen']) {
    const facts = { ...good, [key]: bad } as Partial<CaptureFacts>;
    const d = run('It is warm.', { facts });
    assert.deepEqual([d.action, d.line, d.reasons], ['review', W.capture, ['hand_facts_unreadable']], key + ' ' + String(bad));
    assert.equal(run('It is warm.', { facts: { ...facts, tracked: false } }).action, 'type');
  }
  for (const tracked of [undefined, null, 0, 'false']) {
    assert.equal(run('It is warm.', { facts: { signingSec: 3, handsSeen: 0.1, tracked: tracked as unknown as boolean } }).line, W.capture);
  }
});

test('the score never reaches the line or the reasons', () => {
  const texts = ['I need a ride.', 'I want to die.', "I don't know.", 'Send me $500.', 'This is urgent.'];
  for (const text of texts) {
    const low = [0.4321, 0.1765, 0.0893].map(score => run(text, { score }));
    for (const d of low) {
      assert.deepEqual(d, low[0]);
      assert.doesNotMatch(d.line.replace('988', ''), /[\d%]/);
      assert.doesNotMatch(d.reasons.join(), /\d/);
    }
  }
});

test('the inner function: extra and a second reading can only add a review', () => {
  assert.equal(judge({ text: 'I like it.', confidence: 0.9 }).action, 'type');
  assert.deepEqual(judge({ text: 'I like it.', confidence: 0.9, extra: ['medical'] }).categories, ['medical']);
  assert.deepEqual(judge({ text: 'I like it.', confidence: 0.9, secondText: "I don't like it." }).signals, ['second_reading_flips_not']);
  assert.equal(judge({ text: 'Call 911.', confidence: 0.9, secondText: 'Call me.' }).action, 'review');
});

test('a missing apostrophe or a long dash changes nothing', () => {
  for (const text of ["I cant breathe.", "I dont want to live anymore.", "He wont let me leave.", "I didnt agree to the surgery.", "She isnt waking up."]) assert.equal(run(text).action, 'review', text);
  assert.equal(run('I cant breathe.').line, W.emergency);
  assert.deepEqual(marked('I cant breathe.'), ['cant breathe']);
  assert.equal(run('I read about self–harm.').line, W.self_harm);
  for (const text of ['I want a snack.', 'We went to the restaurant.', 'He sent a giant plant.']) assert.equal(run(text, { score: 0.6 }).action, 'type', text);
});
