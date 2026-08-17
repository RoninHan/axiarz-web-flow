// OpenPencil CLI 0.14 uses three Bun file helpers even when launched through its Node shebang.
// Provide only those helpers; keep the CLI in a separate Node 22 process.
const fs = require('fs');
const { pathToFileURL } = require('url');

globalThis.Bun = {
  file(file) {
    return { text: () => fs.promises.readFile(file, 'utf8') };
  },
  write(file, data) {
    return fs.promises.writeFile(file, data);
  },
};

const cli = process.env.TASKFLOW_OPENPENCIL_CLI;
if (!cli) {
  process.stderr.write('TASKFLOW_OPENPENCIL_CLI is required\n');
  process.exit(2);
}
import(pathToFileURL(cli).href).catch((error) => {
  process.stderr.write((error && error.stack) || String(error));
  process.exit(1);
});
