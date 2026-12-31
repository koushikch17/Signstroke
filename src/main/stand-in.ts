// Only for the Mac test version without a server address: tools/fake-server.mjs inside the app, on 127.0.0.1 and a free port.
// It keeps no clip, calls nobody, and always answers with the same made-up sentence. tools/build.mjs leaves it out of the Windows app.
import normal from '../../contracts/fixtures/normal.json';
import { startFake } from '../../tools/fake-server.mjs';

export const standIn = async (): Promise<string> => (await startFake({ port: 0, replies: { normal } })).url;
