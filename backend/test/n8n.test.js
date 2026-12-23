const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '../../n8n/workflows');
const routes = new Set(require('../src/routes/webhooks').stack.filter((l) => l.route?.methods.post).map((l) => l.route.path));

test('every n8n workflow is connected and calls an existing endpoint with the secret', () => {
  const files = fs.readdirSync(dir);
  assert.equal(files.length, 17);
  for (const file of files) {
    const { nodes, connections } = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    const names = new Set(nodes.map((n) => n.name));
    for (const [from, { main }] of Object.entries(connections)) {
      assert.ok(names.has(from), file);
      for (const { node } of main.flat()) assert.ok(names.has(node), file);
    }
    const calls = nodes.filter((n) => n.type.endsWith('.httpRequest'));
    assert.ok(calls.length > 0, file);
    for (const { parameters: p } of calls) {
      assert.equal(p.method, 'POST', `${file}: n8n defaults to GET`);
      assert.ok(routes.has(p.url.split('/api/webhooks')[1]), `${file}: ${p.url}`);
      assert.equal(p.headerParameters.parameters[0].name, 'X-Webhook-Secret', file);
    }
  }
});
