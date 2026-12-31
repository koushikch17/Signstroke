import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { Bridge } from '../../contracts/ipc.ts';

const bridge: Bridge = {
  call: (name, data) => ipcRenderer.invoke(name, data),
  on: (name, cb) => {
    const f = (_event: IpcRendererEvent, data: Parameters<typeof cb>[0]): void => cb(data);
    ipcRenderer.on(name, f);
    return () => { ipcRenderer.off(name, f); };
  },
};
contextBridge.exposeInMainWorld('signstroke', bridge);
