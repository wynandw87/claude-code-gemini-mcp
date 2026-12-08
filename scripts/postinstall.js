#!/usr/bin/env node

/**
 * Prints setup instructions after install. Runs from two hooks:
 *   - postinstall: for installs of the packaged module (npm -g, npx, git deps),
 *     where dist/ already exists.
 *   - postprepare (--after-build): for `npm install` inside a clone, where
 *     postinstall runs *before* prepare builds dist/, so the message has to
 *     wait until after the build.
 * It is informational only and must never fail the install.
 */

import { fileURLToPath } from 'url';
import { dirname, join, resolve } from 'path';
import { existsSync } from 'fs';

try {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const afterBuild = process.argv.includes('--after-build');
  // A clone being installed in place: npm runs the hooks with INIT_CWD set to
  // the directory `npm install` was run from.
  const isCheckout =
    existsSync(join(root, 'src', 'index.ts')) &&
    !!process.env.INIT_CWD &&
    resolve(process.env.INIT_CWD) === root;

  // Print exactly once per install: in a checkout after the build, elsewhere
  // from postinstall. (prepare also runs on `npm pack`; stay quiet there.)
  if (afterBuild ? isCheckout && process.env.npm_command === 'install' : !isCheckout) {
    printInstructions(root);
  }
} catch {
  // Never let a banner break an install.
}

function printInstructions(root) {
  const distPath = join(root, 'dist', 'index.js').replace(/\\/g, '/');
  const isGlobal = process.env.npm_config_global === 'true';
  const command = isGlobal ? 'gemini-mcp-server' : `node "${distPath}"`;

  console.log('\n✅ Gemini MCP Server installed successfully!\n');

  if (!existsSync(distPath)) {
    console.log('⚠️  Build output not found. Run: npm run build\n');
    return;
  }

  console.log('To use it with Claude Code in every project, run:');
  console.log(`  claude mcp add -s user gemini -e GEMINI_API_KEY="your-key" -- ${command}\n`);
  if (!isGlobal) {
    console.log('Or use the automated installer (reads GEMINI_API_KEY from your environment):');
    console.log('  npm run install:claude\n');
  }
  console.log('📖 Get your Gemini API key from: https://aistudio.google.com/apikey\n');
  console.log('📚 For more information, see README.md\n');
}
