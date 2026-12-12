// The bridge still declares Zod 3. Exercise the CLI's actual schema API
// under the override without needing a browser or an open WebSocket.
import assert from 'node:assert/strict';
import test from 'node:test';
import { TOOLS, inputSchemaOf } from '@iwer/extension-bridge';

function schema(name) {
  return inputSchemaOf(TOOLS.find(tool => tool.mcpName === name)).strict();
}

test('every command rejects unknown arguments', () => {
  for (const tool of TOOLS) {
    const result = schema(tool.mcpName).safeParse({ unexpected: true });
    assert.ok(result.error?.issues.some(i => i.code === 'unrecognized_keys'), tool.mcpName);
  }
});

test('status and headset pose accept the documented arguments', () => {
  assert.deepEqual(schema('xr_get_session_status').parse({}), {});
  const pose = schema('xr_get_transform');
  assert.deepEqual(pose.parse({ device: 'headset' }), { device: 'headset' });
  assert.equal(pose.safeParse({}).success, false);
});

test('validate nested hand sequences and enforce a nonempty step list', () => {
  const sequence = schema('xr_run_sequence');
  const args = { device: 'hand-right', steps: [{ target: 'button', press: {} }], dryRun: true };
  assert.deepEqual(sequence.parse(args), args);
  assert.equal(sequence.safeParse({ ...args, steps: [] }).success, false);
});
