import { Menu } from 'electron';

export function installAppMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'Excalix',
      submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'quit' }]
    },
    {
      label: 'File',
      submenu: [
        { label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: () => {} },
        { label: 'Save Session', accelerator: 'CmdOrCtrl+S', click: () => {} },
        { type: 'separator' },
        { role: 'close' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
