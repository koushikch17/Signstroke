// Stands in for keys.exe in helper.test.ts. Speaks the protocol at the top of native/keys.cs. Presses no keys.
// "begin" answers with its own arguments as the exe name, "retarget" with an accented one, cut inside a letter. The text "die" makes it exit without an answer.
import { createInterface } from 'node:readline';

const say = s => process.stdout.write(`${s}\r\n`);
let id = 0;
process.stdout.write('rea'); setTimeout(() => say('dy'), 30);
createInterface({ input: process.stdin }).on('line', line => {
  const [word, n, b64] = line.split(' ');
  if (word === 'begin') say(`start ${++id} 4242 ${process.argv.slice(2).join('+')} normal`);
  else if (word === 'listen') say(`listening ${++id}`);
  else if (word === 'retarget') {
    const all = Buffer.from(`target ${n} 77 Café_Zürich normal\r\n`), cut = all.indexOf(0xc3) + 1;
    process.stdout.write(all.subarray(0, cut)); setTimeout(() => process.stdout.write(all.subarray(cut)), 30);
  } else if (word === 'insert' || word === 'return') {
    const text = Buffer.from(b64, 'base64').toString('utf8');
    if (text === 'die') process.exit(3);
    say(`inserted ${n} ${text === 'Café 👋' ? 'ok' : 'error'}`);
  } else if (word === 'front') say('front ok');
}).on('close', () => process.exit(0));
