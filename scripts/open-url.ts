import { execFile } from 'node:child_process';
import { platform } from 'node:os';

/** Open a URL in the default browser without adding an extra dependency. */
export default async function open(url: string): Promise<void> {
  const os = platform();

  await new Promise<void>((resolve, reject) => {
    if (os === 'win32') {
      // rundll32 keeps '&' query params intact (unlike `cmd /c start`).
      execFile('rundll32', ['url.dll,FileProtocolHandler', url], { windowsHide: true }, (err) => {
        if (err) reject(err);
        else resolve();
      });
      return;
    }

    const command = os === 'darwin' ? 'open' : 'xdg-open';
    execFile(command, [url], (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}
