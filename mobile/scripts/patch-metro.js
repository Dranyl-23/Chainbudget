const fs = require('fs');
const path = require('path');

/**
 * patch-metro.js
 *
 * Preserves Metro 0.87+ package `exports` (`./private/*` is required by
 * React Native's release bundler `compose-source-maps.js` and `metro-symbolicate`)
 * while ensuring `./src/*` subpath imports continue resolving cleanly across
 * Node 22 (EAS Build) and Node 25 (local dev).
 */
const nodeModulesDir = path.resolve(__dirname, '..', 'node_modules');

if (fs.existsSync(nodeModulesDir)) {
  const dirs = fs.readdirSync(nodeModulesDir);
  for (const dir of dirs) {
    if (!dir.startsWith('metro')) continue;
    const pkgDir = path.join(nodeModulesDir, dir);
    const pkgPath = path.join(pkgDir, 'package.json');
    if (!fs.existsSync(pkgPath)) continue;

    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const hasSrcDir = fs.existsSync(path.join(pkgDir, 'src'));

      // Remove stale legacy `metro/private` shim created by previous patch-metro.js
      const stalePrivateDir = path.join(pkgDir, 'private');
      if (dir === 'metro' && fs.existsSync(stalePrivateDir)) {
        fs.rmSync(stalePrivateDir, { recursive: true, force: true });
      }

      if (!hasSrcDir) continue;

      const mainEntry =
        typeof pkg.main === 'string' && pkg.main.trim()
          ? pkg.main.startsWith('./')
            ? pkg.main
            : `./${pkg.main}`
          : './src/index.js';

      // Preserve existing official `exports` map on fresh installs (e.g. EAS Build),
      // and restore standard Metro `./private/*` + `./src/*` mappings if previously stripped.
      const existing =
        pkg.exports && typeof pkg.exports === 'object' && !Array.isArray(pkg.exports)
          ? { ...pkg.exports }
          : {
              '.': mainEntry,
              './package.json': './package.json',
            };

      let changed = !pkg.exports;
      const desired = {
        './private/*.js': './src/*.js',
        './private/*': './src/*.js',
        './src/*.js': './src/*.js',
        './src/*': './src/*.js',
      };

      for (const [key, target] of Object.entries(desired)) {
        if (!(key in existing)) {
          existing[key] = target;
          changed = true;
        }
      }

      if (changed) {
        pkg.exports = existing;
        fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
        console.log('Ensured exports for:', dir);
      }
    } catch (e) {
      console.error('Failed to patch', dir, e);
    }
  }
}

console.log('✨ Metro package exports verified!');
