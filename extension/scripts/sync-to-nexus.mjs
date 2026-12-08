#!/usr/bin/env node
/**
 * Heyang Relay MV3 (禾杨星桥插件) - Pure Extension Artifact Sync Script
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 * License: MIT (100% Clean-Room Original Implementation)
 *
 * Mirrors the clean, loadable MV3 extension files from:
 *   Source: E:\禾杨推流工坊\extension
 *   Target: E:\号池工作台\nexus-matrix\apps\extension
 * Excludes dev/test scripts so the target directory can be directly passed to `--load-extension`.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SOURCE_DIR = path.resolve(__dirname, '..');
export const TARGET_DIR = path.resolve('E:\\号池工作台\\nexus-matrix\\apps\\extension');

const EXCLUDED_TOP_LEVEL = new Set([
  'scripts',
  'tests',
  'node_modules',
  'package.json',
  'package-lock.json',
  '.git',
  '.DS_Store',
  'Thumbs.db',
]);

export function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function collectExtensionFiles(rootDir, relBase = '') {
  const results = [];
  if (!fs.existsSync(rootDir)) return results;
  const entries = fs.readdirSync(rootDir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const relPath = relBase ? `${relBase}/${entry.name}` : entry.name;
    const topName = relPath.split('/')[0];
    if (EXCLUDED_TOP_LEVEL.has(topName)) continue;
    if (entry.name.endsWith('.tmp') || entry.name.endsWith('.bak')) continue;

    const fullPath = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectExtensionFiles(fullPath, relPath));
    } else if (entry.isFile()) {
      results.push(relPath);
    }
  }
  return results;
}

export function syncExtensionToNexus({ sourceDir = SOURCE_DIR, targetDir = TARGET_DIR, checkOnly = false } = {}) {
  const sourceFiles = collectExtensionFiles(sourceDir);
  if (sourceFiles.length === 0) {
    throw new Error(`No extension files found in ${sourceDir}`);
  }

  if (checkOnly) {
    const targetFiles = collectExtensionFiles(targetDir);
    const diffs = [];
    const srcSet = new Set(sourceFiles);
    const tgtSet = new Set(targetFiles);

    for (const rel of sourceFiles) {
      if (!tgtSet.has(rel)) {
        diffs.push({ file: rel, issue: 'MISSING_IN_TARGET' });
        continue;
      }
      const srcHash = sha256File(path.join(sourceDir, rel));
      const tgtHash = sha256File(path.join(targetDir, rel));
      if (srcHash !== tgtHash) {
        diffs.push({ file: rel, issue: 'SHA256_MISMATCH', srcHash, tgtHash });
      }
    }
    for (const rel of targetFiles) {
      if (!srcSet.has(rel)) {
        diffs.push({ file: rel, issue: 'EXTRA_IN_TARGET' });
      }
    }
    return {
      ok: diffs.length === 0,
      checkedCount: sourceFiles.length,
      diffs,
      sourceDir,
      targetDir,
    };
  }

  fs.mkdirSync(targetDir, { recursive: true });

  // Remove stale files in target that are no longer in clean source list
  const existingTarget = collectExtensionFiles(targetDir);
  const srcSet = new Set(sourceFiles);
  for (const rel of existingTarget) {
    if (!srcSet.has(rel)) {
      const stalePath = path.join(targetDir, rel);
      fs.rmSync(stalePath, { force: true });
    }
  }

  const synced = [];
  for (const rel of sourceFiles) {
    const srcPath = path.join(sourceDir, rel);
    const dstPath = path.join(targetDir, rel);
    fs.mkdirSync(path.dirname(dstPath), { recursive: true });
    fs.copyFileSync(srcPath, dstPath);

    const srcHash = sha256File(srcPath);
    const dstHash = sha256File(dstPath);
    if (srcHash !== dstHash) {
      throw new Error(`SHA-256 verification failed after copying ${rel}`);
    }
    synced.push({ file: rel, sha256: dstHash, bytes: fs.statSync(dstPath).size });
  }

  return {
    ok: true,
    syncedCount: synced.length,
    files: synced,
    sourceDir,
    targetDir,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const checkOnly = process.argv.includes('--check');
  const result = syncExtensionToNexus({ checkOnly });
  if (checkOnly) {
    if (!result.ok) {
      console.error('[heyang-relay] sync check FAILED:', JSON.stringify(result.diffs, null, 2));
      process.exit(1);
    }
    console.log(`[heyang-relay] sync check PASS: ${result.checkedCount} files SHA-256 identical.`);
  } else {
    console.log(`[heyang-relay] synced ${result.syncedCount} clean MV3 files -> ${result.targetDir}`);
    for (const item of result.files) {
      console.log(`  OK  ${item.sha256.slice(0, 12)}  ${item.file} (${item.bytes} B)`);
    }
  }
}
