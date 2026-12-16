const path = require('path');
const { spawn } = require('child_process');

const polyfillPath = path.resolve(__dirname, 'node-polyfill.cjs').replace(/\\/g, '/');
require(polyfillPath);

const existingOpts = process.env.NODE_OPTIONS || '';
if (!existingOpts.includes('node-polyfill.cjs')) {
  process.env.NODE_OPTIONS = `${existingOpts} --require "${polyfillPath}"`.trim();
}

const cliPath = path.resolve(__dirname, '..', 'node_modules', 'expo', 'bin', 'cli');
const args = process.argv.slice(2);

const child = spawn(process.execPath, [cliPath, ...args], {
  stdio: 'inherit',
  env: process.env,
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
