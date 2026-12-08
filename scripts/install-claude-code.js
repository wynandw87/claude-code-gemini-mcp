#!/usr/bin/env node

/**
 * Registers the Gemini MCP server with Claude Code at user scope, so the tools
 * are available in every project (the default local scope would tie them to
 * this repository's directory).
 */

import { fileURLToPath } from 'url';
import { dirname, join, resolve } from 'path';
import { existsSync } from 'fs';
import { execFileSync } from 'child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const serverPath = join(root, 'dist', 'index.js').replace(/\\/g, '/');
const apiKey = process.env.GEMINI_API_KEY;

// Arguments are passed as an array (no shell), so the key is never parsed by a
// shell, and errors are reported without echoing the command line, which would
// print the key.
function claude(args, options = {}) {
  return execFileSync('claude', args, {
    encoding: 'utf-8',
    shell: process.platform === 'win32', // claude is a .cmd shim on Windows
    ...options
  });
}

function redact(text) {
  return apiKey ? String(text).split(apiKey).join('***') : String(text);
}

console.log('🚀 Installing Gemini MCP Server for Claude Code\n');

try {
  claude(['--version'], { stdio: 'ignore' });
} catch {
  console.error('❌ Claude Code CLI not found. Install it first: https://claude.com/claude-code\n');
  process.exit(1);
}

if (!existsSync(serverPath)) {
  console.error('❌ Server build files not found. Run: npm run build\n');
  process.exit(1);
}

console.log('📍 Server location:', serverPath, '\n');

// `claude mcp get <name>` succeeds only if a server with exactly that name exists
// (a substring match on `claude mcp list` would also hit e.g. "gemini-image").
let exists = false;
try {
  claude(['mcp', 'get', 'gemini'], { stdio: 'ignore' });
  exists = true;
} catch {
  exists = false;
}

if (exists) {
  console.log('⚠️  A "gemini" MCP server is already configured in Claude Code.');
  console.log('   To reinstall, first run: claude mcp remove gemini -s user  (or the scope it was added at)\n');
  process.exit(0);
}

const args = ['mcp', 'add', '-s', 'user', 'gemini'];
if (apiKey) {
  console.log('🔑 Using GEMINI_API_KEY from the environment');
  args.push('-e', `GEMINI_API_KEY=${apiKey}`);
}
args.push('--', 'node', serverPath);

try {
  console.log('📦 Adding server to Claude Code (user scope)...');
  claude(args, { stdio: ['ignore', 'inherit', 'pipe'] });
  console.log('✅ Server added successfully!\n');
} catch (error) {
  console.error('❌ Installation failed:', redact(error.stderr || 'claude mcp add exited with an error'));
  console.error('\nManual installation:');
  console.error(`   claude mcp add -s user gemini -e GEMINI_API_KEY="YOUR_API_KEY" -- node "${serverPath}"\n`);
  process.exit(1);
}

if (!apiKey) {
  console.log('⚠️  GEMINI_API_KEY was not set, so the server was added without a key.');
  console.log('   Re-add it with your key:\n');
  console.log('   claude mcp remove gemini -s user');
  console.log(`   claude mcp add -s user gemini -e GEMINI_API_KEY="YOUR_API_KEY" -- node "${serverPath}"\n`);
  console.log('📖 Get your API key from: https://aistudio.google.com/apikey\n');
}

console.log('🎉 Installation complete! Restart Claude Code to use the Gemini MCP server.\n');
