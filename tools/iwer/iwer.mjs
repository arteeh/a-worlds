// One-shot IWER client. No MCP transport, browser automation driver or Ki config.
import { writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import {
  BrowserHub, createWsServer, createTabTracker, handleCall,
  TOOLS, inputSchemaOf, DEFAULT_HOST, DEFAULT_PORT
} from '@iwer/extension-bridge';

async function main([command = 'list', json, ...extra]) {
  if (command === 'list') {
    for (const t of TOOLS) console.log(t.mcpName, '-', t.title);
    return;
  }
  if (extra.length) throw Error('Expected one JSON argument or - for stdin');
  const tool = TOOLS.find(t => t.mcpName === command);
  if (!tool) throw Error('Unknown command. Run with list for available tools.');
  if (json === '--help') {
    console.log(tool.description, '\nParameters:', Object.keys(tool.inputShape).join(', ') || 'none');
    return;
  }
  let raw = json ?? '{}';
  if (json === '-') {
    raw = '';
    for await (const chunk of process.stdin.setEncoding('utf8')) {
      raw += chunk;
      if (raw.length > 16384) throw Error('Input exceeds 16K characters');
    }
  }
  if (raw.length > 16384) throw Error('Input exceeds 16K characters');
  const args = inputSchemaOf(tool).strict().parse(JSON.parse(raw));
  const hub = new BrowserHub();
  let server;
  try {
    server = await createWsServer({host: DEFAULT_HOST, port: DEFAULT_PORT, hub});
    console.error('Waiting for Immersive Web Emulator on 127.0.0.1:' + server.port);
    const deadline = Date.now() + 45000;
    while (!hub.browserCount) {
      if (Date.now() >= deadline) throw Error('No emulator connected. Enable IWE on one tab and check its bridge settings.');
      await delay(150);
    }
    if (hub.browserCount !== 1) throw Error('Connect just one emulator.');
    const reply = await handleCall(hub, createTabTracker(), tool, args);
    for (const item of reply.content) {
      if (item.type === 'image') {
        const path = 'iwer-' + Date.now() + '.' + (item.mimeType === 'image/png' ? 'png' : 'jpg');
        writeFileSync(path, Buffer.from(item.data, 'base64'), {flag: 'wx'});
        console.log(path);
      } else if (reply.isError) console.error(item.text);
      else console.log(item.text);
    }
    if (reply.isError) process.exitCode = 1;
  } finally {
    hub.close();
    await server?.close();
  }
}

main(process.argv.slice(2)).catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
